"""Tighten blur boxes to the glyph pixels of the text they hide (old burned-in captions and on-screen text).

OCR boxes (Apple Vision) are line boxes: they include ascender/descender room and, after padding, can be twice as
tall as the letters. Blurred, that shows as a big smeared rectangle around and below the new subtitle (owner
feedback 2026-12-01). This step finds the real letters inside each box and shrinks the blur box to them.

Method (one ffmpeg pass, frames streamed as raw RGB at --fps, nothing written to disk):
1. Fill color: on-screen items use their detected `color`; burned-in cues get it estimated per frame (the k-means
   color that is common inside the box and rare in the ring around it, so white, yellow or colored captions work).
2. Per frame: pixels close to the fill color -> row profile -> text rows (rows clearly above the background rate;
   other text lines and nearby diacritics are kept) -> column profile inside those rows -> glyph box, padded by
   --outline (fraction of glyph height) for the outline, shadow and anti-aliasing. On-screen items are searched per
   OCR line (line box grown by half a line), so same-colored HUD dots above a label are not taken for letters.
3. Per cue/item: union of the frame glyph boxes (much taller/wider outlier frames dropped). When fewer than half of
   the frames give a plausible box the original box is kept (safe side: a bigger blur never leaks the old text).

Writes (idempotent, re-running starts again from the original OCR box):
- subtitles/burned_in_track.json: `box` tightened, the original kept in `ocrBox`, top level `"tight": true`.
- onscreen/onscreen_text*.json (all languages): `blurBox` per item (the blur uses it; `box` stays the text area
  for the translation), top level `"tight": true`.
"""

from __future__ import annotations

import glob
import subprocess
import time
from pathlib import Path

import numpy as np

from _common import PipelineError, main_wrapper, make_parser, read_json, write_json
from detect_burned_subs import video_info
from detect_onscreen_text import kmeans

USAGE = "tools/bin/py tools/pipeline/tighten_text_boxes.py <JOB_ID> [--fps 10] [--tol 70] [--outline 0.14] [--min-ok 0.5]"


def hex_rgb(s):
    s = (s or "").lstrip("#")
    if len(s) != 6:
        return None
    return np.array([int(s[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float32)


def robust_union(boxes):
    """Union of the frame boxes, without outliers that are much taller or wider than the typical frame (a frame where
    the word was not on screen yet and a same-colored background part was taken). Pop-in animations give SMALLER
    boxes, so dropping only the big outliers never cuts a letter that the typical frame shows."""
    ok = np.array(boxes, dtype=np.float64)[:, :4]
    if len(ok) >= 3:
        bw, bh = ok[:, 2] - ok[:, 0], ok[:, 3] - ok[:, 1]
        keep = (bw <= 1.25 * np.median(bw)) & (bh <= 1.25 * np.median(bh))
        ok = ok[keep]
    return (ok[:, 0].min(), ok[:, 1].min(), ok[:, 2].max(), ok[:, 3].max())


def runs(flags):
    """[(start, end_exclusive)] of consecutive True values."""
    out, start = [], None
    for i, f in enumerate(flags):
        if f and start is None:
            start = i
        elif not f and start is not None:
            out.append((start, i))
            start = None
    if start is not None:
        out.append((start, len(flags)))
    return out


def text_span(profile, thr, bridge, near):
    """Span (a, b) of the text along one axis of a letter-pixel profile.
    Runs above thr, gaps <= bridge merged. Kept: the heaviest run, every run that looks like another text line
    (at least half as high or 30% of its mass: 2-line captions), and small runs within near(main size) of a kept run
    (diacritics, dots of i). Returns (a, b, main_size) or None."""
    rs = []
    for a, b in runs(profile >= thr):
        if rs and a - rs[-1][1] <= bridge:
            rs[-1] = (rs[-1][0], b)
        else:
            rs.append((a, b))
    if not rs:
        return None
    mass = [float(profile[a:b].sum()) for a, b in rs]
    mi = int(np.argmax(mass))
    msz = rs[mi][1] - rs[mi][0]
    keep = {i for i, (a, b) in enumerate(rs) if (b - a) >= 0.5 * msz or mass[i] >= 0.3 * mass[mi]}
    g = near(msz)
    grown = True
    while grown:
        grown = False
        for i, (a, b) in enumerate(rs):
            if i in keep:
                continue
            if any(abs(a - rs[k][1]) <= g or abs(rs[k][0] - b) <= g for k in keep):
                keep.add(i)
                grown = True
    return min(rs[i][0] for i in keep), max(rs[i][1] for i in keep), msz


def dist2(px, c):
    return ((px - c) ** 2).sum(axis=-1)


def ring_pixels(img, x0, y0, x1, y1, r):
    H, W = img.shape[:2]
    X0, Y0, X1, Y1 = max(0, x0 - r), max(0, y0 - r), min(W, x1 + r), min(H, y1 + r)
    ring = np.ones((Y1 - Y0, X1 - X0), bool)
    ring[y0 - Y0:y1 - Y0, x0 - X0:x1 - X0] = False
    return img[Y0:Y1, X0:X1][ring].astype(np.float32)


def estimate_fill(img, box, tol):
    """Letter color inside box: the k-means color that is common inside the box and rare in the ring around it
    (background colors show up on both sides). Works for white, yellow or colored captions, outlined or not."""
    x0, y0, x1, y1 = box
    inner = img[y0:y1, x0:x1].reshape(-1, 3).astype(np.float32)
    ring = ring_pixels(img, x0, y0, x1, y1, max(4, int(0.3 * (y1 - y0))))
    rng = np.random.default_rng(0)
    if len(inner) > 5000:
        inner = inner[rng.choice(len(inner), 5000, replace=False)]
    if len(ring) > 5000:
        ring = ring[rng.choice(len(ring), 5000, replace=False)]
    if len(inner) < 50:
        return None
    cent, _ = kmeans(inner.astype(np.float64), 4)
    best, best_score = None, 0.0
    for c in cent.astype(np.float32):
        fi = float((dist2(inner, c) < tol * tol).mean())
        if fi < 0.04:
            continue
        fr = float((dist2(ring, c) < tol * tol).mean()) if len(ring) else 0.0
        score = fi / (fr + 0.02)
        if score > best_score:
            best, best_score = c, score
    return best if best_score >= 2.0 else None


def glyph_box(img, sb, tol, outline, fill=None):
    """Tight pixel box (x0, y0, x1, y1, touches_top_or_bottom) of the letters inside search box sb, or None.
    fill: known letter color (on-screen items), else estimated in this frame."""
    H, W = img.shape[:2]
    x0, y0 = max(0, int(sb[0])), max(0, int(sb[1]))
    x1, y1 = min(W, int(np.ceil(sb[2]))), min(H, int(np.ceil(sb[3])))
    bw, bh = x1 - x0, y1 - y0
    if bw < 6 or bh < 6:
        return None
    if fill is None:
        fill = estimate_fill(img, (x0, y0, x1, y1), tol)
    if fill is None:
        return None
    m = dist2(img[y0:y1, x0:x1].astype(np.float32), fill) < tol * tol
    if m.sum() < 20:
        return None
    rp = ring_pixels(img, x0, y0, x1, y1, max(4, int(0.3 * bh)))
    bg_rate = float((dist2(rp, fill) < tol * tol).mean()) if len(rp) else 0.0

    rows = m.sum(axis=1).astype(np.float32)
    rs = text_span(rows, max(2.0, 0.01 * bw, 2.5 * bg_rate * bw), 2, lambda sz: max(2, int(0.5 * sz)))
    if rs is None:
        return None
    ra, rb, _ = rs
    gh = rb - ra
    if gh < 0.15 * bh:
        return None
    cols = m[ra:rb].sum(axis=0).astype(np.float32)
    cs = text_span(cols, max(1.0, 2.5 * bg_rate * gh), max(3, int(1.2 * gh)), lambda sz: max(3, int(1.2 * gh)))
    if cs is None:
        return None
    ca, cb, _ = cs
    if cb - ca < 0.3 * gh:
        return None
    touches = ra <= 1 or rb >= bh - 1
    p = max(3, int(round(outline * gh)))
    return (max(0, x0 + ca - p), max(0, y0 + ra - p), min(W, x0 + cb + p), min(H, y0 + rb + p), touches)


def frames(job, fps, w, h):
    """Yield (t, rgb array) for every sample at fps (same timing as track_burned_subs: middle of each period)."""
    cmd = ["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-i", str(job.source_file()),
           "-vf", f"fps={fps}", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE)
    n = w * h * 3
    i = 0
    try:
        while True:
            buf = p.stdout.read(n)
            if len(buf) < n:
                break
            yield (i + 0.5) / fps, np.frombuffer(buf, np.uint8).reshape(h, w, 3)
            i += 1
    finally:
        p.stdout.close()
        p.wait()
    if p.returncode not in (0, None) and i == 0:
        raise PipelineError("ffmpeg frame decode failed")


def to_px(b, w, h):
    return (b["x"] * w, b["y"] * h, (b["x"] + b["w"]) * w, (b["y"] + b["h"]) * h)


def to_norm(pb, w, h):
    return {"x": round(pb[0] / w, 4), "y": round(pb[1] / h, 4),
            "w": round((pb[2] - pb[0]) / w, 4), "h": round((pb[3] - pb[1]) / h, 4)}


def search_areas(it, w, h):
    """On-screen item: one search area per OCR line (line box grown by half a line height up and down, item width),
    so HUD dots or scene details of the same color above/below the line are not taken for letters."""
    ib = to_px(it["box"], w, h)
    out = []
    for ln in it.get("lineDetails") or []:
        lb = to_px(ln["box"], w, h)
        lh = lb[3] - lb[1]
        a = (ib[0], max(ib[1], lb[1] - 0.5 * lh), ib[2], min(ib[3], lb[3] + 0.5 * lh))
        if a[3] - a[1] > 4:
            out.append(a)
    return out or [ib]


def frame_box(img, g, args):
    """Union of the glyph boxes of all search areas of a target in one frame, or None (no plausible letters)."""
    boxes = []
    for a in g["areas"]:
        gb = glyph_box(img, a, args.tol, args.outline, g["fill"])
        if gb is not None and gb[4] and a != g["search"]:
            gb = glyph_box(img, g["search"], args.tol, args.outline, g["fill"])  # letters run past the line area: whole box
        # plausibility: letters fill most of the line width; a sliver means the color guess was wrong
        if gb is None or (gb[2] - gb[0]) < 0.4 * (a[2] - a[0]):
            return None
        boxes.append(gb)
    return (min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes))


def main(job, args):
    _, w, h = video_info(job)
    targets = []  # dict(kind, ref, start, end, search (px), areas (px))

    track_file = job.path("subtitles", "burned_in_track.json")
    track = read_json(track_file) if track_file.exists() else None
    if track:
        for c in track.get("cues", []):
            src = c.get("ocrBox") or c["box"]
            c["ocrBox"] = src
            sp = to_px(src, w, h)
            targets.append({"kind": "cue", "ref": c, "start": c["start"], "end": c["end"], "search": sp, "areas": [sp], "fill": None})

    os_docs = {Path(f): read_json(Path(f)) for f in sorted(glob.glob(str(job.path("onscreen", "onscreen_text*.json"))))}
    os_items = {}
    if os_docs:
        base = os_docs.get(job.path("onscreen", "onscreen_text.json")) or next(iter(os_docs.values()))
        for it in base.get("items", []):
            if not it.get("translate"):
                continue  # only translated items are blurred
            tg = {"kind": "item", "ref": it, "start": it["start"], "end": it["end"],
                  "search": to_px(it["box"], w, h), "areas": search_areas(it, w, h),
                  "fill": hex_rgb(it.get("color"))}
            targets.append(tg)
            os_items[it["id"]] = tg
    if not targets:
        job.log("tighten_text_boxes: nothing to tighten (no burned_in_track.json cues, no translated on-screen items)")
        return

    t0 = time.time()
    order = sorted(targets, key=lambda g: g["start"])
    for g in targets:
        g["ok"], g["tried"] = [], 0
    for t, img in frames(job, args.fps, w, h):
        for g in order:
            if g["start"] > t:
                break
            if t >= g["end"]:
                continue
            g["tried"] += 1
            fb = frame_box(img, g, args)
            if fb is not None:
                g["ok"].append(fb)

    kept = shrunk = 0
    area_before = area_after = 0.0
    for g in targets:
        s = g["search"]
        area_before += (s[2] - s[0]) * (s[3] - s[1])
        if g["tried"] == 0 or len(g["ok"]) < args.min_ok * g["tried"]:
            nb = s
            kept += 1
        else:
            nb = robust_union(g["ok"])
            # never grow past the original box
            nb = (max(nb[0], s[0]), max(nb[1], s[1]), min(nb[2], s[2]), min(nb[3], s[3]))
            shrunk += 1
        area_after += (nb[2] - nb[0]) * (nb[3] - nb[1])
        if g["kind"] == "cue":
            g["ref"]["box"] = to_norm(nb, w, h)
        else:
            g["ref"]["blurBox"] = to_norm(nb, w, h)

    if track:
        track["tight"] = True
        write_json(track_file, track)
    for f, doc in os_docs.items():  # same blurBox in every language file (matched by id)
        for it in doc.get("items", []):
            tg = os_items.get(it.get("id"))
            if tg is not None and it.get("translate"):
                it["blurBox"] = tg["ref"]["blurBox"]
        doc["tight"] = True
        write_json(f, doc)
    ratio = area_after / area_before if area_before else 1.0
    job.log(f"Blur boxes tightened to glyphs: {shrunk} shrunk, {kept} kept as OCR box (too few plausible frames), "
            f"blur area {ratio:.0%} of before, {time.time() - t0:.1f}s -> "
            f"{'burned_in_track.json ' if track else ''}{len(os_docs)} onscreen file(s)")


if __name__ == "__main__":
    ap = make_parser("tighten_text_boxes", __doc__ + "\nUsage: " + USAGE)
    ap.add_argument("--fps", type=float, default=10.0, help="frames per second checked")
    ap.add_argument("--tol", type=float, default=70.0, help="RGB distance to the fill color counted as a letter pixel")
    ap.add_argument("--outline", type=float, default=0.14, help="padding around the letters, fraction of glyph height")
    ap.add_argument("--min-ok", type=float, default=0.5, help="min share of frames with a plausible glyph box")
    main_wrapper(main, "visual-analyst", ap)
