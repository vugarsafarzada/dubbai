"""Track burned-in (hard) subtitles over time: when each old caption is on screen and its exact box.

Runs after detect_burned_subs.py (needs subtitles/burned_in_region.json with detected=true).
Samples the caption band at --fps (default 10) with one ffmpeg pass (cropped to the band, so OCR is fast),
runs Apple Vision OCR on every sample, keeps subtitle-like text (centered or wide, not a static overlay),
and groups consecutive samples showing the same text into cues. Each cue gets the union box of its
samples plus a small padding, and start/end extended by half a sample period.

The render blurs ONLY these boxes, ONLY while the cue is visible (owner rule: no wide static blur).

Output: subtitles/burned_in_track.json
{ "fps": 10, "cues": [ { "start": 1.30, "end": 3.50, "box": {"x":..,"y":..,"w":..,"h":..}, "text": "..." } ] }
Boxes are normalized 0..1 to the full frame.
"""

from __future__ import annotations

import difflib
import shutil
import time

from _common import PipelineError, main_wrapper, make_parser, read_json, run, write_json
from detect_burned_subs import norm_text, ocr_frame, subtitle_like, video_info

USAGE = ("tools/bin/py tools/pipeline/track_burned_subs.py <JOB_ID> [--fps 10] [--hold 0.5] [--pad 0.012] "
         "[--band-margin 0.08] [--min-conf 0.45] [--languages en-US] [--any-alignment]")


def same_text(a: str, b: str) -> bool:
    if not a or not b:
        return False
    if a == b:
        return True
    return difflib.SequenceMatcher(None, a, b).ratio() >= 0.72


def main(job, args):
    reg = read_json(job.path("subtitles", "burned_in_region.json"))
    if not reg.get("detected"):
        write_json(job.path("subtitles", "burned_in_track.json"), {"fps": args.fps, "cues": [], "note": "no burned-in subtitles detected"})
        job.log("No burned-in subtitles detected, wrote empty subtitles/burned_in_track.json")
        return
    dur, w, h = video_info(job)
    r = reg["region"]
    # crop a generous horizontal band around the detected region (captions can be wider or shift a bit)
    y0 = max(0.0, r["y"] - args.band_margin)
    y1 = min(1.0, r["y"] + r["h"] + args.band_margin)
    cy, ch = int(y0 * h) // 2 * 2, max(2, int((y1 - y0) * h) // 2 * 2)
    static_texts = {norm_text(s["text"]) for s in reg.get("staticOverlays", [])}

    out_dir = job.path("tmp", "burned_track")
    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True)
    t0 = time.time()
    run(["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", job.source_file(),
         "-vf", f"fps={args.fps},crop={w}:{ch}:0:{cy}", "-q:v", "2", out_dir / "s%05d.jpg"], "ffmpeg band sampling")
    shots = sorted(out_dir.glob("s*.jpg"))
    if not shots:
        raise PipelineError("ffmpeg produced no band samples")
    job.log(f"Tracking burned-in captions: {len(shots)} samples at {args.fps} fps, band y={y0:.3f}..{y1:.3f}")
    langs = [s.strip() for s in args.languages.split(",")] if args.languages else None

    samples = []  # (t, text_norm, text_raw, box or None)
    for i, p in enumerate(shots):
        t = (i + 0.5) / args.fps  # ffmpeg fps filter picks the frame nearest to the middle of each period
        try:
            boxes = ocr_frame(p, langs)
        except ValueError as e:
            raise PipelineError(f"OCR setup error: {e}")
        keep = []
        for b in boxes:
            if b["conf"] < args.min_conf or len(norm_text(b["text"])) < 2 or norm_text(b["text"]) in static_texts:
                continue
            # crop coords -> full frame coords
            fb = {"text": b["text"], "x0": b["x0"], "x1": b["x1"],
                  "y0": (cy + b["y0"] * ch) / h, "y1": (cy + b["y1"] * ch) / h}
            if subtitle_like(fb, args.any_alignment):
                keep.append(fb)
        if keep:
            keep.sort(key=lambda b: (round(b["y0"], 2), b["x0"]))
            raw = " / ".join(b["text"] for b in keep)
            box = {"x0": min(b["x0"] for b in keep), "y0": min(b["y0"] for b in keep),
                   "x1": max(b["x1"] for b in keep), "y1": max(b["y1"] for b in keep)}
            samples.append((t, norm_text(raw), raw, box))
        else:
            samples.append((t, "", "", None))
    t1 = time.time()

    # group consecutive samples with the same text into cues; bridge single missed OCR samples
    cues = []
    cur = None
    gap = 0
    for t, tn, raw, box in samples:
        if box is not None and cur is not None and same_text(tn, cur["norm"]):
            cur["last"] = t
            cur["boxes"].append(box)
            gap = 0
            continue
        if box is None and cur is not None and gap < args.max_gap:
            gap += 1
            continue
        if cur is not None:
            cues.append(cur)
            cur = None
        gap = 0
        if box is not None:
            cur = {"first": t, "last": t, "norm": tn, "raw": raw, "boxes": [box]}
    if cur is not None:
        cues.append(cur)

    half = 0.5 / args.fps
    out = []
    for c in cues:
        bx = c["boxes"]
        x0 = max(0.0, min(b["x0"] for b in bx) - args.pad)
        y0b = max(0.0, min(b["y0"] for b in bx) - args.pad)
        x1 = min(1.0, max(b["x1"] for b in bx) + args.pad)
        y1b = min(1.0, max(b["y1"] for b in bx) + args.pad)
        out.append({
            "start": round(max(0.0, c["first"] - half), 3),
            "end": round(min(dur, c["last"] + half), 3),
            "box": {"x": round(x0, 4), "y": round(y0b, 4), "w": round(x1 - x0, 4), "h": round(y1b - y0b, 4)},
            "text": c["raw"],
            "samples": len(bx),
        })
    # optional flicker filter (default 1 keeps everything: word-by-word captions can be on screen for one sample only,
    # and an unblurred word is worse than a short extra blur)
    out = [c for c in out if c["samples"] >= args.min_samples] or out
    # bridge short gaps between consecutive cues: the blur stays on and only changes its box, so short words the OCR
    # missed between two detections never leak; real pauses (>= hold) still switch the blur off
    for a, b in zip(out, out[1:]):
        if 0 < b["start"] - a["end"] < args.hold:
            a["end"] = b["start"]
    covered = sum(c["end"] - c["start"] for c in out)
    write_json(job.path("subtitles", "burned_in_track.json"), {
        "fps": args.fps, "band": {"y0": round(y0, 4), "y1": round(y1, 4)}, "pad": args.pad,
        "video": {"width": w, "height": h, "duration": round(dur, 3)}, "cues": out,
    })
    shutil.rmtree(out_dir, ignore_errors=True)
    job.log(f"Burned-in caption track: {len(out)} cues, visible {covered:.1f}s of {dur:.1f}s, "
            f"OCR {t1 - t0:.1f}s -> subtitles/burned_in_track.json")


if __name__ == "__main__":
    ap = make_parser("track_burned_subs", __doc__ + "\nUsage: " + USAGE)
    ap.add_argument("--fps", type=float, default=10.0, help="samples per second (higher = tighter timing, slower)")
    ap.add_argument("--pad", type=float, default=0.012, help="normalized padding around each cue box")
    ap.add_argument("--band-margin", type=float, default=0.08, help="extra band height above/below the detected region")
    ap.add_argument("--min-conf", type=float, default=0.45, help="drop OCR boxes below this confidence")
    ap.add_argument("--max-gap", type=int, default=1, help="missed OCR samples bridged inside one cue")
    ap.add_argument("--min-samples", type=int, default=1, help="drop cues seen in fewer samples (OCR flicker)")
    ap.add_argument("--hold", type=float, default=0.5, help="gaps shorter than this between cues are bridged (blur stays on)")
    ap.add_argument("--languages", default=None, help="Vision recognition languages, e.g. en-US,tr-TR")
    ap.add_argument("--any-alignment", action="store_true", help="accept non-centered caption text")
    main_wrapper(main, "visual-analyst", ap)
