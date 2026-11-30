"""Blur coverage QA: OCR the caption band of a BLUR-ONLY render and list every time range where old text is still readable.

Render a blur-only video first: props.json copy with "subtitles": [] (and no on-screen text), e.g.
  python3 -c "import json;p=json.load(open('progress/<J>/render/props.json'));p['subtitles']=[];p['onscreenText']=[];json.dump(p,open('progress/<J>/tmp/props_blur_only.json','w'))"
  cd tools/remotion && npx remotion render src/index.ts DubbedVideo ../../progress/<J>/tmp/blur_only.mp4 --props=../../progress/<J>/tmp/props_blur_only.json --public-dir=../../progress/<J>/render/public --codec=h264 --crf=18
Then run this script on that video. Every printed range is a hole in subtitles/burned_in_track.json (old caption not
blurred there): patch the track (add or extend a cue with the caption's box), rebuild props, re-render, repeat until zero holes.

Samples the band at --fps (default 4) with one ffmpeg pass, Apple Vision OCR (same engine as detect_burned_subs.py).
A frame is "readable" when it has an OCR line with confidence >= --min-conf and >= --min-letters letters.
Default band: the track's boxes (min y - 0.03 .. max y+h + 0.03), else burned_in_region, else y 0.60..0.74.
Exit code 2 when holes exist, 0 when clean. Output: tmp/blur_coverage.json
"""

from __future__ import annotations

import re
import shutil

from _common import PipelineError, main_wrapper, make_parser, read_json, run, write_json
from detect_burned_subs import ocr_frame, video_info

USAGE = ("tools/bin/py tools/pipeline/check_blur_coverage.py <JOB_ID> --video <blur_only.mp4> "
         "[--fps 4] [--y0 0.60] [--y1 0.74] [--min-conf 0.4] [--min-letters 3]")


def default_band(job):
    tp = job.path("subtitles", "burned_in_track.json")
    try:
        cues = read_json(tp).get("cues", [])
        if cues:
            return (max(0.0, min(c["box"]["y"] for c in cues) - 0.03),
                    min(1.0, max(c["box"]["y"] + c["box"]["h"] for c in cues) + 0.03))
    except Exception:
        pass
    try:
        r = read_json(job.path("subtitles", "burned_in_region.json"))["region"]
        return r["y"], min(1.0, r["y"] + r["h"])
    except Exception:
        return 0.60, 0.74


def main(job, args):
    from pathlib import Path
    video = Path(args.video).resolve()
    if not video.exists():
        raise PipelineError(f"video not found: {video}")
    y0d, y1d = default_band(job)
    y0 = args.y0 if args.y0 is not None else y0d
    y1 = args.y1 if args.y1 is not None else y1d
    _, w, h = (None, None, None)
    probe = run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
                 "-of", "csv=p=0", video], "ffprobe").stdout.strip().split(",")
    w, h = int(probe[0]), int(probe[1])
    cy, ch = int(y0 * h) // 2 * 2, max(2, int((y1 - y0) * h) // 2 * 2)
    out_dir = job.path("tmp", "blur_coverage")
    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True)
    run(["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", video,
         "-vf", f"fps={args.fps},crop={w}:{ch}:0:{cy}", "-q:v", "2", out_dir / "s%05d.jpg"], "ffmpeg band sampling")
    shots = sorted(out_dir.glob("s*.jpg"))
    if not shots:
        raise PipelineError("ffmpeg produced no samples")
    langs = [s.strip() for s in args.languages.split(",")] if args.languages else None
    bad = []  # (time, text)
    for i, p in enumerate(shots):
        t = i / args.fps
        hits = [b for b in ocr_frame(p, langs)
                if b["conf"] >= args.min_conf and len(re.findall(r"[A-Za-z]", b["text"])) >= args.min_letters]
        if hits:
            bad.append((t, " / ".join(b["text"] for b in hits), p.name))
    # group consecutive samples into ranges
    holes = []
    step = 1.0 / args.fps
    for t, text, name in bad:
        if holes and t - holes[-1]["end"] <= step * 1.01:
            holes[-1]["end"] = t
            holes[-1]["texts"].append(text)
        else:
            holes.append({"start": t, "end": t, "texts": [text]})
    for hh in holes:
        hh["end"] = round(hh["end"] + step, 3)
        hh["start"] = round(hh["start"], 3)
    write_json(job.path("tmp", "blur_coverage.json"), {"video": str(video), "band": [round(y0, 4), round(y1, 4)],
                                                      "fps": args.fps, "samples": len(shots), "holes": holes})
    shutil.rmtree(out_dir, ignore_errors=True)
    print(f"checked {len(shots)} samples, band y {y0:.3f}..{y1:.3f}, holes: {len(holes)}")
    for hh in holes:
        print(f"  HOLE {hh['start']:.2f}-{hh['end']:.2f}s readable: {hh['texts'][0]!r}")
    job.log(f"Blur coverage check of {video.name}: {len(shots)} samples, {len(holes)} holes "
            + "; ".join(f"{hh['start']:.2f}-{hh['end']:.2f}" for hh in holes))
    if holes:
        raise SystemExit(2)


if __name__ == "__main__":
    ap = make_parser("check_blur_coverage", __doc__ + "\nUsage: " + USAGE)
    ap.add_argument("--video", required=True, help="blur-only render (subtitles: [])")
    ap.add_argument("--fps", type=float, default=4.0)
    ap.add_argument("--y0", type=float, default=None)
    ap.add_argument("--y1", type=float, default=None)
    ap.add_argument("--min-conf", type=float, default=0.4)
    ap.add_argument("--min-letters", type=int, default=3)
    ap.add_argument("--languages", default=None)
    main_wrapper(main, "remotion-engineer", ap)
