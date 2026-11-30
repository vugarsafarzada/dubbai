"""Subtitle safe area QA (owner rule 2026-12-01): every new subtitle cue must be fully visible and inside the safe area.

TikTok, Reels and Shorts cover the bottom ~20% of a vertical video (captions, buttons); YouTube covers the bottom ~10%
of a 16:9 video (controls). A cue drawn there, or cut by the frame edge, is a failed render.

For every cue in render/props.json: grab the frame at the cue midpoint of the RENDERED video, OCR it (Apple Vision),
find the OCR lines that belong to the cue text, and check:
  - found:  the cue text is readable on the frame (missing = drawn out of frame, cut, or hidden)
  - inside: the union box of those lines is inside the safe area (props.safeArea, else settings subtitleSafeArea).
            Only when the video has NO burned-in subtitles: with them (props.blurRegion) the new cue sits exactly on
            the old caption by rule, so only found/not cut is checked.
Cues with fewer than 4 letters are skipped (OCR is not reliable on them).

Writes render/qa/safe_area_<video stem>.json and prints every violation. Exit 3 when violations exist, 0 when clean.
Usage: tools/bin/py tools/pipeline/check_subtitle_safe_area.py <JOB_ID> --video output/<JOB_ID>/vN.mp4 [--tol 0.01]
"""

from __future__ import annotations

import difflib
import re
import shutil
import unicodedata
from pathlib import Path

from _common import PipelineError, main_wrapper, make_parser, read_json, run, write_json
from detect_burned_subs import ocr_frame

DEFAULTS = {"verticalBottomPct": 20, "verticalTopPct": 12, "verticalSidePct": 8,
            "landscapeBottomPct": 10, "landscapeTopPct": 8, "landscapeSidePct": 5}


def fold(t: str) -> str:
    """Lowercase letters only, accents folded (OCR often reads Azerbaijani letters as their base letter)."""
    t = t.replace("ə", "e").replace("Ə", "E").replace("ı", "i").replace("İ", "I")
    t = unicodedata.normalize("NFKD", t)
    # OCR reads the schwa as either "a" or "e": compare with both merged
    return "".join(ch for ch in t.lower() if ch.isalnum() and not unicodedata.combining(ch)).replace("a", "e")


def tokens(t: str) -> list[str]:
    return [w for w in (fold(x) for x in re.split(r"\s+", t)) if w]


def line_matches(line: str, cue_tokens: list[str]) -> bool:
    lt = tokens(line)
    if not lt or sum(len(w) for w in lt) < 3:
        return False
    hit = sum(1 for w in lt if any(difflib.SequenceMatcher(None, w, c).ratio() >= 0.75 for c in cue_tokens))
    return hit / len(lt) >= 0.6


def safe_area(props, settings, w, h):
    s = props.get("safeArea") or settings.get("subtitleSafeArea") or DEFAULTS
    if h > w:
        return s["verticalTopPct"] / 100, s["verticalBottomPct"] / 100, s["verticalSidePct"] / 100
    return s["landscapeTopPct"] / 100, s["landscapeBottomPct"] / 100, s["landscapeSidePct"] / 100


def main(job, args):
    video = Path(args.video).resolve()
    if not video.exists():
        raise PipelineError(f"video not found: {video}")
    props = read_json(job.path("render", "props.json"))
    root = Path(__file__).resolve().parents[2]
    settings = read_json(root / "assets" / "settings.json")
    probe = run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
                 "-of", "csv=p=0", video], "ffprobe").stdout.strip().split(",")
    w, h = int(probe[0]), int(probe[1])
    top, bottom, side = safe_area(props, settings, w, h)
    tol = args.tol
    on_old_caption = bool(props.get("blurRegion") or props.get("coverRegion"))
    cues = [c for c in props.get("subtitles", []) if len(fold(c.get("text", ""))) >= 4]
    shot_dir = job.path("tmp", "safe_area")
    if shot_dir.exists():
        shutil.rmtree(shot_dir)
    shot_dir.mkdir(parents=True)
    langs = [x.strip() for x in args.languages.split(",")] if args.languages else None
    results, violations = [], []
    for c in cues:
        ct = tokens(c["text"])
        hits = []
        # one OCR read can miss a visible cue (flake): retry at 3 more moments before calling it missing
        for frac in (0.5, 0.3, 0.7, 0.4):
            t = c["start"] + (c["end"] - c["start"]) * frac
            if frac == 0.5:
                t0 = t
            shot = shot_dir / f"{c['id']}.png"
            run(["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-ss", f"{t:.3f}", "-i", video,
                 "-frames:v", "1", shot], "ffmpeg frame grab")
            hits = [b for b in ocr_frame(shot, langs) if b["conf"] >= 0.3 and line_matches(b["text"], ct)]
            if hits:
                break
        if not hits:
            t = t0
        r = {"id": c["id"], "time": round(t, 3), "text": c["text"], "status": "ok"}
        if not hits:
            r["status"] = "missing"
            r["reason"] = "cue text not readable on the frame (out of frame, cut or hidden)"
        else:
            x0 = min(b["x0"] for b in hits); y0 = min(b["y0"] for b in hits)
            x1 = max(b["x1"] for b in hits); y1 = max(b["y1"] for b in hits)
            r["box"] = {"x0": round(x0, 4), "y0": round(y0, 4), "x1": round(x1, 4), "y1": round(y1, 4)}
            found = sum(len(fold(b["text"])) for b in hits) / max(1, len(fold(c["text"])))
            problems = []
            if on_old_caption:
                if y0 < -tol or y1 > 1 + tol or x0 < -tol or x1 > 1 + tol:
                    problems.append(f"box {x0:.3f},{y0:.3f}..{x1:.3f},{y1:.3f} leaves the frame")
            elif y1 > 1 - bottom + tol:
                problems.append(f"bottom edge {y1:.3f} below safe line {1 - bottom:.3f}")
            if not on_old_caption and y0 < top - tol:
                problems.append(f"top edge {y0:.3f} above safe line {top:.3f}")
            if not on_old_caption and (x0 < side - tol or x1 > 1 - side + tol):
                problems.append(f"side edges {x0:.3f}..{x1:.3f} outside {side:.3f}..{1 - side:.3f}")
            if found < 0.5:
                problems.append(f"only {found:.0%} of the cue text readable (cut off?)")
            if problems:
                r["status"] = "unsafe"
                r["reason"] = "; ".join(problems)
        if r["status"] != "ok":
            violations.append(r)
        results.append(r)
    shutil.rmtree(shot_dir, ignore_errors=True)
    out = job.path("render", "qa", f"safe_area_{video.stem}.json")
    out.parent.mkdir(parents=True, exist_ok=True)
    status = "fail" if violations else "pass"
    write_json(out, {"video": str(video), "status": status, "frame": [w, h], "onOldCaption": on_old_caption,
                     "safeArea": {"top": top, "bottom": bottom, "side": side}, "checked": len(results),
                     "skippedShort": len(props.get("subtitles", [])) - len(cues),
                     "violations": violations, "cues": results})
    if on_old_caption:
        print("burned-in subtitles: new cues sit on the old caption, safe area zone not applied (only visible / not cut)")
    print(f"safe area check {video.name}: {len(results)} cues, safe area top {top:.2f} bottom {bottom:.2f} "
          f"side {side:.2f}, violations: {len(violations)}")
    for v in violations:
        print(f"  {v['status'].upper()} {v['id']} @{v['time']:.2f}s {v['text']!r}: {v['reason']}")
    job.log(f"Subtitle safe area check of {video.name}: {status}, {len(results)} cues, {len(violations)} violations"
            + ("".join(f"; {v['id']}@{v['time']:.2f}s {v['status']}" for v in violations[:10])))
    if violations:
        raise SystemExit(3)


if __name__ == "__main__":
    ap = make_parser("check_subtitle_safe_area", __doc__)
    ap.add_argument("--video", required=True, help="rendered version (output/<JOB_ID>/vN.mp4)")
    ap.add_argument("--tol", type=float, default=0.01, help="tolerance, fraction of the frame")
    ap.add_argument("--languages", default=None, help="Vision language hints, e.g. tr-TR,en-US")
    main_wrapper(main, "remotion-engineer", ap)
