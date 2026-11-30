"""Find on-screen text that is NOT the speech subtitles (titles, captions, labels), when it is visible and where.

Used when the owner chose at kickoff to translate on-screen text: the render blurs each item's box while it is
visible and draws the translation on top (the translator fills the translations in).

Method:
1. One ffmpeg pass samples the full frame at --fps (default 4) into tmp/onscreen/ (deleted afterwards).
2. Apple Vision OCR (ocrmac, accurate) on every sample, boxes with conf >= --min-conf are kept.
3. Speech subtitles are excluded: boxes overlapping a cue of subtitles/burned_in_track.json active at that time
   (or with the same text near that time inside the caption band), or, without a track, boxes inside the detected
   subtitles/burned_in_region.json region.
4. Boxes -> lines (same sample, same row, adjacent) -> blocks (vertically adjacent lines with a similar alignment)
   -> items (blocks linked across consecutive samples when the text is similar and the boxes overlap; one missed
   sample is bridged).
5. Every item gets a kind (title, caption, label, watermark, scene) and a default translate flag, its padded union
   box, line count, alignment and estimated text color.

Output: onscreen/onscreen_text.json (contract in docs/CONVENTIONS.md, extra keys are diagnostics)
"""

from __future__ import annotations

import difflib
import re
import shutil
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor

import numpy as np

from _common import PipelineError, main_wrapper, make_parser, read_json, run, write_json
from detect_burned_subs import norm_text, ocr_frame, video_info

USAGE = ("tools/bin/py tools/pipeline/detect_onscreen_text.py <JOB_ID> [--fps 4] [--min-conf 0.45] "
         "[--languages en-US] [--pad 0.008] [--max-gap 1] [--min-overlay 1.0] [--merge-gap 3.0]")

WATERMARK_RE = re.compile(r"(^\s*[@©®])|www\.|https?:|\.(com|net|org|tv|io|me|co)\b|tiktok|instagram|youtube",
                          re.IGNORECASE)


# ---------------------------------------------------------------- geometry helpers (pixel boxes: x0, y0, x1, y1)

def area(b):
    return max(0.0, b["x1"] - b["x0"]) * max(0.0, b["y1"] - b["y0"])


def inter(a, b):
    return max(0.0, min(a["x1"], b["x1"]) - max(a["x0"], b["x0"])) * max(0.0, min(a["y1"], b["y1"]) - max(a["y0"], b["y0"]))


def iou(a, b):
    i = inter(a, b)
    u = area(a) + area(b) - i
    return i / u if u > 0 else 0.0


def contain(a, b):
    """Share of a that lies inside b."""
    aa = area(a)
    return inter(a, b) / aa if aa > 0 else 0.0


def union(boxes):
    return {"x0": min(b["x0"] for b in boxes), "y0": min(b["y0"] for b in boxes),
            "x1": max(b["x1"] for b in boxes), "y1": max(b["y1"] for b in boxes)}


def center(b):
    return (b["x0"] + b["x1"]) / 2, (b["y0"] + b["y1"]) / 2


def text_sim(a, b):
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    return difflib.SequenceMatcher(None, a, b).ratio()


# ---------------------------------------------------------------- speech subtitle exclusion

class SpeechFilter:
    def __init__(self, job, w, h, half):
        self.w, self.h, self.half = w, h, half
        self.cues, self.region, self.band = [], None, None
        track_p = job.path("subtitles", "burned_in_track.json")
        reg_p = job.path("subtitles", "burned_in_region.json")
        if track_p.exists():
            tr = read_json(track_p)
            for c in tr.get("cues", []):
                bx = c["box"]
                self.cues.append({"start": c["start"], "end": c["end"], "norm": norm_text(c.get("text", "")),
                                  "box": {"x0": bx["x"] * w, "y0": bx["y"] * h,
                                          "x1": (bx["x"] + bx["w"]) * w, "y1": (bx["y"] + bx["h"]) * h}})
            if tr.get("band"):
                self.band = (tr["band"]["y0"] * h, tr["band"]["y1"] * h)
            self.mode = f"track ({len(self.cues)} cues)"
        elif reg_p.exists() and read_json(reg_p).get("detected"):
            r = read_json(reg_p)["region"]
            m = 0.02
            self.region = {"x0": (r["x"] - m) * w, "y0": (r["y"] - m) * h,
                           "x1": (r["x"] + r["w"] + m) * w, "y1": (r["y"] + r["h"] + m) * h}
            self.mode = "region band (no track)"
        else:
            self.mode = "none (no burned-in subtitles known)"

    def is_speech(self, t, b):
        if self.region is not None:
            return contain(b, self.region) >= 0.5
        nb = norm_text(b["text"])
        cy = (b["y0"] + b["y1"]) / 2
        in_band = self.band is not None and self.band[0] <= cy <= self.band[1]
        for c in self.cues:
            if c["start"] - self.half <= t <= c["end"] + self.half:
                if iou(b, c["box"]) > 0.1 or contain(b, c["box"]) >= 0.5:
                    return True
            # word-by-word captions: OCR can see a word the tracker missed; same text close in time in the band
            if in_band and c["start"] - 1.0 <= t <= c["end"] + 1.0 and nb and (
                    text_sim(nb, c["norm"]) >= 0.7 or (len(nb) >= 3 and nb in c["norm"])):
                return True
        return False


# ---------------------------------------------------------------- grouping

def group_lines(boxes):
    """Boxes of one sample -> lines (same row, horizontally adjacent)."""
    lines = []
    for b in sorted(boxes, key=lambda b: (b["x0"])):
        bh = b["y1"] - b["y0"]
        for ln in lines:
            lh = ln["y1"] - ln["y0"]
            vov = min(ln["y1"], b["y1"]) - max(ln["y0"], b["y0"])
            gap = b["x0"] - ln["x1"]
            # Vision already returns whole lines; only join pieces split at a word gap (not text that just sits
            # on the same row, like packaging next to an overlay label)
            if vov >= 0.5 * min(lh, bh) and gap <= 0.6 * max(lh, bh):
                ln["parts"].append(b)
                ln.update(union([ln, b]))
                break
        else:
            lines.append({**{k: b[k] for k in ("x0", "y0", "x1", "y1")}, "parts": [b]})
    for ln in lines:
        ln["parts"].sort(key=lambda p: p["x0"])
        ln["text"] = " ".join(p["text"] for p in ln["parts"])
        ln["conf"] = float(np.mean([p["conf"] for p in ln["parts"]]))
    return sorted(lines, key=lambda l: l["y0"])


def aligned(a, b, w):
    ca, cb = center(a)[0], center(b)[0]
    return abs(ca - cb) <= 0.06 * w or abs(a["x0"] - b["x0"]) <= 0.04 * w or abs(a["x1"] - b["x1"]) <= 0.04 * w


LIST_MARKER_RE = re.compile(r"^\s*[0-9]{1,2}\s*[.,:)]?(\s|$)")


def group_blocks(lines, w):
    """Lines -> blocks (vertically adjacent lines with horizontal overlap and a similar alignment).
    A line that starts with a list marker ("2. Cow's Milk") always starts its own block: list rows are separate items."""
    blocks = []
    for ln in lines:  # sorted top to bottom
        lh = ln["y1"] - ln["y0"]
        best = None
        for bl in ([] if LIST_MARKER_RE.match(ln["text"]) else blocks):
            if LIST_MARKER_RE.match(bl["lines"][0]["text"]):
                continue  # list rows stay single-line blocks
            last = bl["lines"][-1]
            gap = ln["y0"] - last["y1"]
            hov = min(ln["x1"], bl["x1"]) - max(ln["x0"], bl["x0"])
            if gap <= 0.8 * max(lh, last["y1"] - last["y0"]) and hov > 0 and aligned(ln, last, w):
                best = bl
                break
        if best:
            best["lines"].append(ln)
            best.update(union([best, ln]))
        else:
            blocks.append({**{k: ln[k] for k in ("x0", "y0", "x1", "y1")}, "lines": [ln]})
    for bl in blocks:
        bl["text"] = " ".join(l["text"] for l in bl["lines"])
        bl["norm"] = norm_text(bl["text"])
        bl["conf"] = float(np.mean([l["conf"] for l in bl["lines"]]))
    return blocks


def link_items(samples, max_gap):
    """samples: list of (idx, t, blocks). Link blocks across samples into items."""
    items, active = [], []
    for idx, t, blocks in samples:
        active = [it for it in active if it["last"] >= idx - 1 - max_gap]
        pairs = []
        for bi, bl in enumerate(blocks):
            for it in active:
                if it["last"] == idx:
                    continue
                prev = it["obs"][-1]["block"]
                if inter(bl, prev) <= 0:
                    continue
                s = text_sim(bl["norm"], prev["norm"])
                # a line dropped out for one sample: the block is a part of the item's text at the same place
                if s < 0.7 and len(bl["norm"]) >= 3 and bl["norm"] in it["best_norm"] and contain(bl, it["box"]) >= 0.6:
                    s = 0.7
                # static overlays sit at the same place: a strong box overlap tolerates OCR misreads ("1." / "10")
                if s < 0.7 and iou(bl, prev) >= 0.6 and (s >= 0.4 or max(len(bl["norm"]), len(prev["norm"])) <= 3):
                    s = 0.7
                if s >= 0.7:
                    pairs.append((s + 0.1 * iou(bl, prev), bi, it))
        used_b, used_i = set(), set()
        for _, bi, it in sorted(pairs, key=lambda p: -p[0]):
            if bi in used_b or id(it) in used_i:
                continue
            used_b.add(bi); used_i.add(id(it))
            bl = blocks[bi]
            it["obs"].append({"idx": idx, "t": t, "block": bl})
            it["last"] = idx
            it["box"] = union([it["box"], bl])
            if len(bl["norm"]) > len(it["best_norm"]):
                it["best_norm"] = bl["norm"]
        for bi, bl in enumerate(blocks):
            if bi in used_b:
                continue
            it = {"obs": [{"idx": idx, "t": t, "block": bl}], "last": idx, "box": dict(union([bl])),
                  "best_norm": bl["norm"]}
            items.append(it)
            active.append(it)
    return items


# ---------------------------------------------------------------- picture area (letterbox / pillarbox detection)

def picture_area(grays, w, h):
    """Rows/columns whose pixels change over time are the picture; static rows at the edges are bars."""
    stack = np.stack(grays).astype(np.float32)  # n, gh, gw
    sd = stack.std(axis=0)
    gh, gw = sd.shape

    def span(profile, n):
        act = profile > 3.0  # gray levels; bars measured 0..1.5, static-camera picture rows >= 5
        best, cur = (0, 0), None
        gap = 0
        for i, a in enumerate(act):
            if a:
                if cur is None:
                    cur = [i, i]
                cur[1] = i
                gap = 0
            elif cur is not None:
                gap += 1
                if gap > 2:
                    if cur[1] - cur[0] > best[1] - best[0]:
                        best = tuple(cur)
                    cur, gap = None, 0
        if cur is not None and cur[1] - cur[0] > best[1] - best[0]:
            best = tuple(cur)
        if best[1] - best[0] + 1 < 0.3 * n:  # nearly static video: no reliable bars
            return 0, n
        return best[0], best[1] + 1

    # 90th percentile over the row: a static camera still has some moving part in every picture row,
    # a bar row (even with static title text in it) has none
    r0, r1 = span(np.percentile(sd, 90, axis=1), gh)
    c0, c1 = span(np.percentile(sd[r0:r1], 90, axis=0), gw)
    return {"x0": c0 / gw * w, "y0": r0 / gh * h, "x1": c1 / gw * w, "y1": r1 / gh * h}


# ---------------------------------------------------------------- color estimation

def kmeans(px, k, iters=12):
    lum = px @ np.array([0.299, 0.587, 0.114])
    order = np.argsort(lum)
    cent = np.array([px[order[int(q * (len(px) - 1))]] for q in np.linspace(0.05, 0.95, k)], dtype=np.float64)
    lab = np.zeros(len(px), dtype=int)
    for _ in range(iters):
        d = ((px[:, None, :] - cent[None, :, :]) ** 2).sum(axis=2)
        lab = d.argmin(axis=1)
        for j in range(k):
            m = lab == j
            if m.any():
                cent[j] = px[m].mean(axis=0)
    return cent, np.bincount(lab, minlength=k)


def line_color(img, b):
    """Text color of one OCR line box: drop the cluster closest to the surrounding border color, take the larger
    of the two remaining clusters (fill beats the thin outline and the anti-aliasing)."""
    H, W = img.shape[:2]
    x0, y0, x1, y1 = int(b["x0"]), int(b["y0"]), int(np.ceil(b["x1"])), int(np.ceil(b["y1"]))
    x0, y0, x1, y1 = max(0, x0), max(0, y0), min(W, x1), min(H, y1)
    if x1 - x0 < 3 or y1 - y0 < 3:
        return None
    inner = img[y0:y1, x0:x1].reshape(-1, 3).astype(np.float64)
    m = max(3, int(0.25 * (y1 - y0)))
    X0, Y0, X1, Y1 = max(0, x0 - m), max(0, y0 - m), min(W, x1 + m), min(H, y1 + m)
    ring = np.ones((Y1 - Y0, X1 - X0), bool)
    ring[y0 - Y0:y1 - Y0, x0 - X0:x1 - X0] = False
    border = img[Y0:Y1, X0:X1][ring].reshape(-1, 3).astype(np.float64)
    if len(inner) > 6000:
        inner = inner[np.random.default_rng(0).choice(len(inner), 6000, replace=False)]
    bg = np.median(border, axis=0) if len(border) else inner.mean(axis=0)
    cent, cnt = kmeans(inner, 3)
    drop = int(((cent - bg) ** 2).sum(axis=1).argmin())
    rest = [j for j in range(3) if j != drop and cnt[j] > 0]
    if not rest:
        return None
    lum = cent @ np.array([0.299, 0.587, 0.114])
    if len(rest) == 2 and min(lum[rest]) < 60 <= max(lum[rest]) and float(bg @ np.array([0.299, 0.587, 0.114])) >= 60:
        # light/colored text with a dark outline or shadow on a lighter background: the fill is the light cluster
        rest = [max(rest, key=lambda j: lum[j])]
    pick = max(rest, key=lambda j: cnt[j])
    return cent[pick]


def stable_text_color(imgs, b):
    """Overlay text stays still while the picture behind it moves: the pixels that do not change between samples
    are the glyphs (fill + outline). Two clusters: the fill is the more colorful one (higher chroma), or the lighter
    one when both are grey (white text with a black outline). None when the background is static too (bars) or too few samples."""
    if len(imgs) < 4:
        return None
    H, W = imgs[0].shape[:2]
    x0, y0 = max(0, int(b["x0"])), max(0, int(b["y0"]))
    x1, y1 = min(W, int(np.ceil(b["x1"]))), min(H, int(np.ceil(b["y1"])))
    if x1 - x0 < 3 or y1 - y0 < 3:
        return None
    st = np.stack([im[y0:y1, x0:x1] for im in imgs]).astype(np.float64)
    stable = st.std(axis=0).mean(axis=2) < 10
    frac = float(stable.mean())
    if not 0.1 <= frac <= 0.8:  # all stable: static background (bar); almost none: not a static overlay
        return None
    px = np.median(st, axis=0)[stable].reshape(-1, 3)
    if len(px) < 20:
        return None
    cent, cnt = kmeans(px, 2)
    chroma = cent.max(axis=1) - cent.min(axis=1)  # absolute chroma: a dark outline of the same hue loses
    if abs(chroma[0] - chroma[1]) > 40:
        return cent[int(chroma.argmax())]
    lum = cent @ np.array([0.299, 0.587, 0.114])
    return cent[int(lum.argmax())]


def to_hex(c):
    return "#" + "".join(f"{int(round(min(255, max(0, v)))):02x}" for v in c)


# ---------------------------------------------------------------- main

def main(job, args):
    out_dir = job.path("tmp", "onscreen")
    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True)
    try:
        detect(job, args, out_dir)
    finally:  # sampled frames are throwaway, also after a failure
        shutil.rmtree(out_dir, ignore_errors=True)


def detect(job, args, out_dir):
    from PIL import Image

    src = job.source_file()
    dur, w, h = video_info(job)
    langs = [s.strip() for s in args.languages.split(",")] if args.languages else None
    t0 = time.time()
    run(["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", src,
         "-vf", f"fps={args.fps}", "-q:v", "2", out_dir / "s%05d.jpg"], "ffmpeg frame sampling")
    shots = sorted(out_dir.glob("s*.jpg"))
    if not shots:
        raise PipelineError("ffmpeg produced no samples")
    half = 0.5 / args.fps
    times = [min(dur, (i + 0.5) / args.fps) for i in range(len(shots))]  # fps filter takes the frame mid-period
    job.log(f"On-screen text: {len(shots)} full-frame samples at {args.fps} fps from {w}x{h} {dur:.1f}s video, "
            f"OCR=Apple Vision accurate, languages={langs or 'default'}, min-conf {args.min_conf}")
    t1 = time.time()

    def ocr(p):
        try:
            return ocr_frame(p, langs)
        except ValueError as e:
            raise PipelineError(f"OCR setup error: {e}")

    with ThreadPoolExecutor(max_workers=4) as ex:
        raw = list(ex.map(ocr, shots))
    t2 = time.time()

    # images for color + picture area (small gray copies for the bar detection)
    grays = []
    for p in shots[:: max(1, len(shots) // 120)]:
        with Image.open(p) as im:
            grays.append(np.asarray(im.convert("L").resize((max(8, w // 8), max(8, h // 8)))))
    pic = picture_area(grays, w, h)
    has_bars = (pic["y0"] > 0.03 * h or pic["y1"] < 0.97 * h or pic["x0"] > 0.03 * w or pic["x1"] < 0.97 * w)

    speech = SpeechFilter(job, w, h, half)
    samples, n_speech, n_low = [], 0, 0
    for i, (t, boxes) in enumerate(zip(times, raw)):
        keep = []
        for b in boxes:
            if b["conf"] < args.min_conf or not norm_text(b["text"]):
                n_low += 1
                continue
            pb = {"text": b["text"], "conf": b["conf"], "x0": b["x0"] * w, "x1": b["x1"] * w,
                  "y0": b["y0"] * h, "y1": b["y1"] * h}
            if speech.is_speech(t, pb):
                n_speech += 1
                continue
            keep.append(pb)
        samples.append((i, t, group_blocks(group_lines(keep), w)))
    job.log(f"OCR {t2 - t1:.1f}s; speech subtitle filter: {speech.mode}, excluded {n_speech} boxes, "
            f"dropped {n_low} low-confidence/empty boxes; picture area x={pic['x0'] / w:.3f}..{pic['x1'] / w:.3f} "
            f"y={pic['y0'] / h:.3f}..{pic['y1'] / h:.3f}{' (bars found)' if has_bars else ' (no bars)'}")

    items = link_items(samples, args.max_gap)

    # merge items with the same text at the same place separated by a short gap (OCR misses > max-gap samples)
    def mode_norm(it):
        return Counter(o["block"]["norm"] for o in it["obs"]).most_common(1)[0][0]

    def good_box(it):  # union of the observations that show the item's main text (no merged neighbours)
        mn = mode_norm(it)
        return union([o["block"] for o in it["obs"] if text_sim(o["block"]["norm"], mn) >= 0.85] or [it["box"]])

    items.sort(key=lambda it: it["obs"][0]["idx"])
    merged = []
    for it in items:
        for m in merged:
            gap = (it["obs"][0]["idx"] - m["last"]) / args.fps
            if not (0 < gap <= args.merge_gap) or text_sim(mode_norm(it), mode_norm(m)) < 0.85:
                continue
            a, b = good_box(it), good_box(m)
            if iou(a, b) > 0.3 or contain(a, b) >= 0.7 or contain(b, a) >= 0.7:
                m["obs"].extend(it["obs"]); m["last"] = it["last"]; m["box"] = union([m["box"], it["box"]])
                break
        else:
            merged.append(it)

    images = {}

    def img_of(idx):
        if idx not in images:
            with Image.open(shots[idx]) as im:
                images[idx] = np.asarray(im.convert("RGB"))
        return images[idx]

    out = []
    for it in merged:
        obs = it["obs"]
        mn = mode_norm(it)
        good = [o for o in obs if text_sim(o["block"]["norm"], mn) >= 0.85] or obs
        # representative text: most common raw text among the observations with the mode text
        source = Counter(o["block"]["text"] for o in good if o["block"]["norm"] == mn).most_common(1)
        source = source[0][0] if source else good[0]["block"]["text"]
        start = max(0.0, obs[0]["t"] - half)
        end = dur if obs[-1]["idx"] == len(shots) - 1 else min(dur, obs[-1]["t"] + half)
        duration = end - start
        # union over the observations that show the item's text; with many samples a robust union (5th/95th
        # percentile of the edges) so a few samples where scene text was glued to the line do not inflate the box
        gb = [o["block"] for o in good]
        if len(gb) >= 10:
            box = {"x0": float(np.percentile([b["x0"] for b in gb], 5)), "y0": float(np.percentile([b["y0"] for b in gb], 5)),
                   "x1": float(np.percentile([b["x1"] for b in gb], 95)), "y1": float(np.percentile([b["y1"] for b in gb], 95))}
        else:
            box = union(gb)
        cs = np.array([center(o["block"]) for o in good]) / np.array([w, h])
        if len(cs) >= 5:
            move = float(max(np.percentile(cs[:, 0], 95) - np.percentile(cs[:, 0], 5),
                             np.percentile(cs[:, 1], 95) - np.percentile(cs[:, 1], 5)))
        else:
            move = float(max(np.ptp(cs[:, 0]), np.ptp(cs[:, 1])))
        lines = Counter(len(o["block"]["lines"]) for o in good).most_common(1)[0][0]
        rep = [o for o in good if len(o["block"]["lines"]) == lines]
        rep_o = rep[len(rep) // 2]
        rl = rep_o["block"]["lines"]
        # alignment: the edge (left/center/right) that varies least between lines; single line: position
        if len(rl) >= 2:
            spread = {"left": np.ptp([l["x0"] for l in rl]), "center": np.ptp([center(l)[0] for l in rl]),
                      "right": np.ptp([l["x1"] for l in rl])}
            align = min(spread, key=lambda k: (spread[k], k != "center"))
        else:
            cx = center(rl[0])[0] / w
            pcx = (pic["x0"] + pic["x1"]) / 2 / w
            align = "center" if abs(cx - 0.5) <= 0.06 or abs(cx - pcx) <= 0.06 else ("left" if cx < 0.5 else "right")
        # colors: per line over up to 8 representative samples spread over the item's lifetime
        pick = rep[:: max(1, len(rep) // 8)][:8]
        imgs = [img_of(o["idx"]) for o in pick]
        line_hex = []
        for li, ln in enumerate(rl):
            c = stable_text_color(imgs, ln)
            if c is None:
                cs_ = [line_color(im, o["block"]["lines"][li]) for im, o in zip(imgs, pick)
                       if len(o["block"]["lines"]) == len(rl)]
                cs_ = [c_ for c_ in cs_ if c_ is not None]
                c = np.median(np.array(cs_), axis=0) if cs_ else None
            line_hex.append(to_hex(c) if c is not None else None)
        main_li = max(range(len(rl)), key=lambda i: len(norm_text(rl[i]["text"])))
        color = line_hex[main_li] or next((c for c in line_hex if c), "#ffffff")

        bx = {"x": max(0.0, box["x0"] / w - args.pad), "y": max(0.0, box["y0"] / h - args.pad)}
        bx["w"] = min(1.0, box["x1"] / w + args.pad) - bx["x"]
        bx["h"] = min(1.0, box["y1"] / h + args.pad) - bx["y"]
        bcx, bcy = center(box)
        in_bar = has_bars and not (pic["y0"] <= bcy <= pic["y1"] and pic["x0"] <= bcx <= pic["x1"])
        hn = (box["y1"] - box["y0"]) / h / max(1, lines)
        conf = float(np.mean([o["block"]["conf"] for o in obs]))
        consistency = sum(text_sim(o["block"]["norm"], mn) >= 0.85 for o in obs) / len(obs)
        tol_x, tol_y = 0.012 * w, 0.006 * h
        # overlays are never cut off; text running into the left/right picture edge or a frame edge is scene text
        cut = (box["x0"] <= max(0.0, pic["x0"]) + tol_x or box["x1"] >= min(w, pic["x1"]) - tol_x
               or box["y0"] <= tol_y or box["y1"] >= h - tol_y)

        # corner: near a corner of the frame or of the picture area
        def near_corner(r):
            rx = (bcx - r["x0"]) / max(1.0, r["x1"] - r["x0"])
            ry = (bcy - r["y0"]) / max(1.0, r["y1"] - r["y0"])
            return (rx < 0.3 or rx > 0.7) and (ry < 0.15 or ry > 0.85)

        corner = near_corner({"x0": 0, "y0": 0, "x1": w, "y1": h}) or near_corner(pic)
        words = len(source.split())
        if WATERMARK_RE.search(source):
            kind, reason = "watermark", "handle/URL"
        elif corner and hn < 0.03 and words <= 2 and not in_bar and duration >= 0.3 * dur:
            kind, reason = "watermark", "small text in a corner"
        elif move > 0.03:
            kind, reason = "scene", f"moves {move:.1%} with the camera"
        elif duration < args.min_overlay:
            kind, reason = "scene", f"visible only {duration:.2f}s"
        elif cut and not in_bar:
            kind, reason = "scene", "cut off at the picture edge"
        elif len(obs) >= 3 and consistency < 0.6:  # real overlays read the same in >= 0.75 of samples
            kind, reason = "scene", f"unstable OCR read ({consistency:.0%} same text, conf {conf:.2f})"
        elif duration >= 0.6 * dur or in_bar:
            kind, reason = "title", ("in the letterbox bar" if in_bar else f"visible {duration / dur:.0%} of the video")
        elif words <= 3 and lines == 1:
            kind, reason = "label", "short stable overlay"
        else:
            kind, reason = "caption", "stable overlay text"
        translate = kind in ("title", "caption", "label")
        if translate and (re.fullmatch(r"[0-9]+", mn) or len(mn) <= 2):
            kind, translate = "label", False
            reason = "numbers only or 1-2 characters (list marker, price, OCR noise)"
        out.append({
            "id": "",
            "start": round(start, 3), "end": round(end, 3),
            "box": {k: round(v, 4) for k, v in bx.items()},
            "lines": lines, "align": align, "color": color,
            "source": source, "kind": kind, "translate": translate, "samples": len(obs),
            "reason": reason, "inBar": in_bar, "movement": round(move, 4),
            "conf": round(conf, 3), "consistency": round(consistency, 3),
            "lineDetails": [{"text": l["text"], "color": line_hex[i],
                             "box": {"x": round(l["x0"] / w, 4), "y": round(l["y0"] / h, 4),
                                     "w": round((l["x1"] - l["x0"]) / w, 4), "h": round((l["y1"] - l["y0"]) / h, 4)}}
                            for i, l in enumerate(rl)],
        })
    out.sort(key=lambda o: (o["start"], o["box"]["y"]))
    for i, o in enumerate(out):
        o["id"] = f"t{i + 1:03d}"

    write_json(job.path("onscreen", "onscreen_text.json"), {
        "fps": args.fps,
        "video": {"width": w, "height": h, "duration": round(dur, 3)},
        "pictureArea": {"x": round(pic["x0"] / w, 4), "y": round(pic["y0"] / h, 4),
                        "w": round((pic["x1"] - pic["x0"]) / w, 4), "h": round((pic["y1"] - pic["y0"]) / h, 4),
                        "bars": has_bars},
        "speechFilter": speech.mode, "excludedSpeechBoxes": n_speech,
        "method": "apple-vision-ocr (ocrmac), full frame",
        "items": out,
    })

    by_kind = Counter(o["kind"] for o in out)
    job.log(f"On-screen text: {len(out)} items (" + ", ".join(f"{k} {v}" for k, v in sorted(by_kind.items()))
            + f"), {sum(o['translate'] for o in out)} to translate, sampling+OCR {t2 - t0:.1f}s -> onscreen/onscreen_text.json")
    tr = [o for o in out if o["translate"]]
    if tr:
        job.log("To translate: " + "; ".join(f"{o['id']} {o['kind']} {o['start']:.1f}-{o['end']:.1f}s '{o['source']}'"
                                             for o in tr[:20]) + (" ..." if len(tr) > 20 else ""))


if __name__ == "__main__":
    ap = make_parser("detect_onscreen_text", __doc__ + "\nUsage: " + USAGE)
    ap.add_argument("--fps", type=float, default=4.0, help="full-frame samples per second")
    ap.add_argument("--min-conf", type=float, default=0.45, help="drop OCR boxes below this confidence")
    ap.add_argument("--languages", default=None, help="Vision recognition languages, e.g. en-US,ru-RU")
    ap.add_argument("--pad", type=float, default=0.008, help="normalized padding around each item box")
    ap.add_argument("--max-gap", type=int, default=1, help="missed OCR samples bridged inside one item")
    ap.add_argument("--min-overlay", type=float, default=1.0,
                    help="text visible for less than this (s) is treated as scene text (packaging flashing by)")
    ap.add_argument("--merge-gap", type=float, default=3.0,
                    help="items with the same text at the same place separated by less than this (s) are merged")
    main_wrapper(main, "visual-analyst", ap)
