"""Detect burned-in (hard) subtitles and the screen region they occupy.

Samples N frames evenly (ffmpeg) into subtitles/frames/, runs Apple Vision OCR (ocrmac) on each,
keeps text boxes in the lower 45% (bottom band) and upper 15% (top band) of the frame, removes
static overlays (logos, watermarks, channel names: same text at the same place in many frames),
and decides that burned-in subtitles exist when changing text is present in >= --min-ratio of the
frames in a vertically consistent band. Region = robust union (5th/95th percentile extents) + padding.

Output: subtitles/burned_in_region.json (schema in docs/CONVENTIONS.md, plus extra diagnostic keys)
Frames stay in subtitles/frames/ so the visual-analyst can look at them.
"""

from __future__ import annotations

import json
import re
import shutil
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np

from _common import PipelineError, main_wrapper, make_parser, run, write_json

USAGE = ("tools/bin/py tools/pipeline/detect_burned_subs.py <JOB_ID> [--samples 60] [--min-ratio 0.25] "
         "[--languages en-US,ru-RU] [--pad 0.015] [--min-conf 0.5] [--any-alignment]")

BOTTOM_START = 0.55   # lower 45 %
TOP_END = 0.15        # upper 15 %


def norm_text(t):
    return re.sub(r"[^0-9a-z]+", "", t.lower())


def video_info(job):
    pj = job.path("source", "probe.json")
    if pj.exists():
        probe = json.loads(pj.read_text())
    else:
        r = run(["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams",
                 job.source_file()], "ffprobe")
        probe = json.loads(r.stdout)
    v = next((s for s in probe.get("streams", []) if s.get("codec_type") == "video"
              and not s.get("disposition", {}).get("attached_pic")), None)
    if not v:
        raise PipelineError("source has no video stream, nothing to OCR")
    dur = float(probe.get("format", {}).get("duration") or v.get("duration") or 0)
    if dur <= 0:
        raise PipelineError("could not read video duration")
    return dur, int(v["width"]), int(v["height"])


def extract_frames(job, src, times, out_dir):
    """Grab one frame per time. A frame that cannot be decoded (common near the very end of a file) is retried
    0.5 s earlier once, then skipped and logged, so one bad timestamp never fails the whole stage."""
    def grab(t, p):
        run(["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-ss", f"{t:.3f}", "-i", src,
             "-frames:v", "1", "-vf", "scale='min(1920,iw)':-2", "-q:v", "2", p], f"ffmpeg frame at {t:.2f}s")
        if not p.exists() or p.stat().st_size == 0:
            raise PipelineError(f"ffmpeg wrote no frame at {t:.2f}s")

    def one(i_t):
        i, t = i_t
        p = out_dir / f"f{i + 1:03d}_{t:09.2f}.jpg"
        for tt in (t, max(0.0, t - 0.5)):
            try:
                grab(tt, p)
                return tt, p
            except PipelineError:
                continue
        return None

    with ThreadPoolExecutor(max_workers=6) as ex:
        results = list(ex.map(one, enumerate(times)))
    shots = [r for r in results if r]
    skipped = [round(t, 2) for t, r in zip(times, results) if r is None]
    if skipped:
        job.log(f"Skipped {len(skipped)} undecodable frame(s) at {skipped}")
    if len(shots) < max(4, len(times) // 2):
        raise PipelineError(f"only {len(shots)} of {len(times)} frames could be extracted")
    return shots


def ocr_frame(path, langs):
    from ocrmac import ocrmac
    res = ocrmac.OCR(str(path), recognition_level="accurate", language_preference=langs).recognize()
    boxes = []
    for text, conf, (x, y, w, h) in res:
        top = 1.0 - y - h  # Vision origin is bottom-left
        boxes.append({"text": text, "conf": float(conf), "x0": x, "y0": top, "x1": x + w, "y1": top + h})
    return boxes


def band_of(b):
    cy = (b["y0"] + b["y1"]) / 2
    if cy >= BOTTOM_START:
        return "bottom"
    if cy <= TOP_END:
        return "top"
    return None


def subtitle_like(b, any_alignment):
    """Subtitles are horizontally centered (or very wide). Clocks, scores, logos usually are not."""
    if any_alignment:
        return True
    cx = (b["x0"] + b["x1"]) / 2
    w = b["x1"] - b["x0"]
    return abs(cx - 0.5) <= 0.15 or (w >= 0.4 and abs(cx - 0.5) <= 0.25)


def find_static(frames_boxes, n_frames):
    """Texts that repeat at the same place in >= 60% of frames (logos, watermarks, channel names)."""
    groups = {}
    for fi, boxes in enumerate(frames_boxes):
        for b in boxes:
            key = (norm_text(b["text"]), round((b["x0"] + b["x1"]) / 2, 1), round((b["y0"] + b["y1"]) / 2, 1))
            groups.setdefault(key, set()).add(fi)
    static = {k for k, fs in groups.items() if k[0] and len(fs) >= max(3, 0.6 * n_frames)}
    return static


def analyse_band(frames, band, static, min_ratio, pad, any_alignment=False):
    per_frame = []  # union box per frame
    texts = []
    for t, boxes in frames:
        bs = [b for b in boxes if band_of(b) == band and subtitle_like(b, any_alignment)
              and (norm_text(b["text"]), round((b["x0"] + b["x1"]) / 2, 1), round((b["y0"] + b["y1"]) / 2, 1)) not in static]
        if not bs:
            continue
        u = {"x0": min(b["x0"] for b in bs), "y0": min(b["y0"] for b in bs),
             "x1": max(b["x1"] for b in bs), "y1": max(b["y1"] for b in bs)}
        per_frame.append(u)
        texts.append({"t": round(t, 2), "text": " / ".join(b["text"] for b in sorted(bs, key=lambda b: b["y0"]))})
    n = len(frames)
    k = len(per_frame)
    res = {"band": band, "framesWithText": k, "ratio": round(k / n, 3) if n else 0.0, "texts": texts}
    if k == 0:
        res.update(detected=False, confidence=0.0, region=None)
        return res
    x0 = np.array([u["x0"] for u in per_frame]); x1 = np.array([u["x1"] for u in per_frame])
    y0 = np.array([u["y0"] for u in per_frame]); y1 = np.array([u["y1"] for u in per_frame])
    cy = (y0 + y1) / 2
    cx = (x0 + x1) / 2
    spread = float(np.percentile(cy, 75) - np.percentile(cy, 25)) if k >= 4 else float(np.ptp(cy))
    centered = float(np.median(np.abs(cx - 0.5)))
    distinct = len({norm_text(t["text"]) for t in texts})
    consistent = spread <= 0.08
    # static overlays were removed already; a single remaining text still counts (one long subtitle line)
    detected = res["ratio"] >= min_ratio and consistent
    rx0 = max(0.0, float(np.percentile(x0, 5)) - pad)
    rx1 = min(1.0, float(np.percentile(x1, 95)) + pad)
    ry0 = max(0.0, float(np.percentile(y0, 5)) - pad)
    ry1 = min(1.0, float(np.percentile(y1, 95)) + pad)
    region = {"x": round(rx0, 4), "y": round(ry0, 4), "w": round(rx1 - rx0, 4), "h": round(ry1 - ry0, 4)}
    conf = (0.6 * min(1.0, res["ratio"] / 0.6) + 0.25 * max(0.0, 1 - spread / 0.08)
            + 0.15 * max(0.0, 1 - centered / 0.25))
    res.update(detected=detected, confidence=round(conf if detected else 1 - min(1.0, res["ratio"] / min_ratio) * 0.5, 2),
               region=region, verticalSpread=round(spread, 3), centerOffset=round(centered, 3),
               distinctLines=distinct)
    return res


def main(job, args):
    src = job.source_file()
    dur, w, h = video_info(job)
    n = max(4, args.samples)
    last = max(0.0, dur - 0.4)  # stay clear of the very last frames, they often cannot be decoded
    times = [min(dur * (i + 0.5) / n, last) for i in range(n)]
    out_dir = job.path("subtitles", "frames")
    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True)
    langs = [s.strip() for s in args.languages.split(",")] if args.languages else None
    job.log(f"Sampling {n} frames from {w}x{h} {dur:.1f}s video into subtitles/frames/, "
            f"OCR=Apple Vision accurate, languages={langs or 'default'}")
    t0 = time.time()
    shots = extract_frames(job, src, times, out_dir)
    t1 = time.time()
    try:
        frames = [(t, [b for b in ocr_frame(p, langs) if b["conf"] >= args.min_conf
                       and len(norm_text(b["text"])) >= 2]) for t, p in shots]
    except ValueError as e:
        raise PipelineError(f"OCR setup error: {e}")
    t2 = time.time()
    job.log(f"Frames extracted in {t1 - t0:.1f}s, OCR in {t2 - t1:.1f}s")

    n = len(frames)  # frames actually checked (undecodable ones were skipped)
    static = find_static([b for _, b in frames], n)
    static_list = []
    for key in static:
        hits = [b for _, bs in frames for b in bs
                if (norm_text(b["text"]), round((b["x0"] + b["x1"]) / 2, 1), round((b["y0"] + b["y1"]) / 2, 1)) == key]
        static_list.append({"text": hits[0]["text"], "frames": len(hits),
                            "region": {"x": round(min(b["x0"] for b in hits), 4), "y": round(min(b["y0"] for b in hits), 4),
                                       "w": round(max(b["x1"] for b in hits) - min(b["x0"] for b in hits), 4),
                                       "h": round(max(b["y1"] for b in hits) - min(b["y0"] for b in hits), 4)}})
    if static_list:
        job.log("Ignored static overlays (logo/watermark): " + "; ".join(f"'{s['text']}' in {s['frames']} frames" for s in static_list))

    bands = {b: analyse_band(frames, b, static, args.min_ratio, args.pad, args.any_alignment) for b in ("bottom", "top")}
    hits = [b for b in bands.values() if b["detected"]]
    main_band = max(hits, key=lambda b: b["framesWithText"]) if hits else max(bands.values(), key=lambda b: b["framesWithText"])
    detected = bool(hits)
    out = {
        "detected": detected,
        "confidence": main_band["confidence"],
        "region": main_band["region"] if detected else None,
        "framesChecked": n,
        "framesWithText": main_band["framesWithText"],
        "band": main_band["band"] if detected else None,
        "method": "apple-vision-ocr (ocrmac)",
        "video": {"width": w, "height": h, "duration": round(dur, 3)},
        "diagnostics": {k: {kk: vv for kk, vv in v.items() if kk != "texts"} for k, v in bands.items()},
        "otherRegions": [{"band": b["band"], "region": b["region"], "confidence": b["confidence"]}
                         for b in hits if b is not main_band],
        "staticOverlays": static_list,
        "textSamples": main_band["texts"][:: max(1, len(main_band["texts"]) // 10)][:10],
    }
    write_json(job.path("subtitles", "burned_in_region.json"), out)
    if detected:
        r = out["region"]
        job.log(f"Burned-in subtitles DETECTED in {main_band['band']} band: {main_band['framesWithText']}/{n} frames, "
                f"region x={r['x']} y={r['y']} w={r['w']} h={r['h']}, confidence {out['confidence']} "
                f"-> subtitles/burned_in_region.json")
    else:
        job.log(f"No burned-in subtitles: best band {main_band['band']} had text in "
                f"{main_band['framesWithText']}/{n} frames (need >= {args.min_ratio:.0%}, consistent band) "
                f"-> subtitles/burned_in_region.json")


if __name__ == "__main__":
    ap = make_parser("detect_burned_subs", __doc__ + "\nUsage: " + USAGE)
    ap.add_argument("--samples", type=int, default=60, help="number of frames to sample evenly")
    ap.add_argument("--min-ratio", type=float, default=0.25, help="min share of frames with text to call it subtitles")
    ap.add_argument("--languages", default=None, help="Vision recognition languages, e.g. en-US,ru-RU,tr-TR")
    ap.add_argument("--min-conf", type=float, default=0.5, help="drop OCR boxes below this confidence")
    ap.add_argument("--any-alignment", action="store_true",
                    help="accept non-centered text as subtitles (left-aligned subs); default needs centered/wide boxes")
    ap.add_argument("--pad", type=float, default=0.015, help="normalized padding added around the region")
    main_wrapper(main, "visual-analyst", ap)
