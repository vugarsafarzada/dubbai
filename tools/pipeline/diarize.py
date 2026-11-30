"""Speaker diarization: put a speaker id on every transcript segment.

Methods:
  pyannote  pyannote/speaker-diarization-3.1 (gated). Used when HF_TOKEN is in env or ROOT/.env.
  ecapa     fallback, no token: speechbrain/spkrec-ecapa-voxceleb embeddings per segment
            (per ~2 s word window for long segments) + agglomerative clustering (cosine).
Segments that contain a speaker change are split at word boundaries (ids are renumbered s0001..).

Input:  transcript/segments.json, audio/vocals_16k_mono.wav (fallback audio/original_16k_mono.wav)
Output: transcript/segments.json (speaker filled), transcript/speakers.json,
        transcript/speaker_samples/SPKn.wav (5 to 10 s clip per speaker, from vocals.wav)
"""

from __future__ import annotations

import os
import re
import time

import numpy as np

from _common import ROOT, PipelineError, main_wrapper, make_parser, read_json, write_json

USAGE = ("tools/bin/py tools/pipeline/diarize.py <JOB_ID> [--num-speakers N] [--method auto|pyannote|ecapa] "
         "[--threshold 0.7] [--min-speaker-seconds 1.5]")

SR = 16000
WEAK_UNIT = 0.8      # seconds; shorter units do not drive clustering, they join the nearest speaker
WIN_TARGET = 2.0     # seconds; word window length for long segments
PHRASE_MAX = 4.0     # seconds; longer phrases are cut into word windows
PAUSE_BREAK = 0.3    # seconds; a pause this long starts a new phrase unit
WEAK_MARGIN = 0.15   # a weak unit leaves its neighbours' speaker only if clearly closer to another
MIN_RUN = 0.6        # seconds; shorter speaker runs inside a segment are absorbed by neighbours


def hf_token():
    for k in ("HF_TOKEN", "HUGGINGFACE_TOKEN", "HUGGING_FACE_HUB_TOKEN"):
        if os.environ.get(k):
            return os.environ[k].strip()
    env = ROOT / ".env"
    if env.exists():
        for line in env.read_text().splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip().removeprefix("export ").strip()
            if k in ("HF_TOKEN", "HUGGINGFACE_TOKEN", "HUGGING_FACE_HUB_TOKEN"):
                v = v.strip().strip('"').strip("'")
                if v:
                    return v
    return None


def load_audio(job):
    import soundfile as sf
    for name in ("vocals_16k_mono.wav", "original_16k_mono.wav"):
        p = job.path("audio", name)
        if p.exists():
            a, sr = sf.read(str(p), dtype="float32", always_2d=False)
            if a.ndim > 1:
                a = a.mean(axis=1)
            if sr != SR:
                raise PipelineError(f"{name} is {sr} Hz, expected {SR}")
            return a, name
    raise PipelineError("no 16 kHz audio (run extract_audio.py / separate.py)")


# ---------------------------------------------------------------- labelling helpers

def word_list(seg):
    ws = seg.get("words") or []
    if ws:
        return ws
    return [{"w": seg["text"], "start": seg["start"], "end": seg["end"]}]


def smooth_runs(labels, words):
    """Absorb runs shorter than MIN_RUN into the longer neighbour. labels: list per word."""
    labels = list(labels)
    changed = True
    while changed:
        changed = False
        runs = []
        i = 0
        while i < len(labels):
            j = i
            while j + 1 < len(labels) and labels[j + 1] == labels[i]:
                j += 1
            runs.append((i, j))
            i = j + 1
        if len(runs) < 2:
            break
        for ri, (a, b) in enumerate(runs):
            dur = words[b]["end"] - words[a]["start"]
            if dur >= MIN_RUN:
                continue
            prev_run = runs[ri - 1] if ri > 0 else None
            next_run = runs[ri + 1] if ri + 1 < len(runs) else None
            def rdur(r):
                return words[r[1]]["end"] - words[r[0]]["start"] if r else -1
            tgt = prev_run if rdur(prev_run) >= rdur(next_run) else next_run
            for k in range(a, b + 1):
                labels[k] = labels[tgt[0]]
            changed = True
            break
    return labels


def apply_word_labels(segments, word_labels, joiner=" "):
    """word_labels[i] = list of labels per word of segments[i]. Returns new segments (split at changes)."""
    out, nsplit = [], 0
    for seg, labels in zip(segments, word_labels):
        words = word_list(seg)
        labels = smooth_runs(labels, words)
        pieces = []
        start = 0
        for k in range(1, len(labels) + 1):
            if k == len(labels) or labels[k] != labels[start]:
                pieces.append((start, k, labels[start]))
                start = k
        if len(pieces) == 1 or not seg.get("words"):
            out.append({**seg, "speaker": labels[0]})
            continue
        nsplit += 1
        for a, b, lab in pieces:
            ws = seg["words"][a:b]
            text = joiner.join(w["w"] for w in ws)
            out.append({**seg, "start": ws[0]["start"], "end": ws[-1]["end"], "text": text,
                        "speaker": lab, "words": ws})
    return out, nsplit


# ---------------------------------------------------------------- pyannote

def patch_pyannote_hub():
    """Make pyannote.audio 3.4 work with huggingface_hub 2.x and torch 2.8 (see tools/diarization/LESSONS.md)."""
    import importlib

    import huggingface_hub

    orig = huggingface_hub.hf_hub_download

    def hf_hub_download(*a, **kw):
        if "use_auth_token" in kw:
            tok = kw.pop("use_auth_token")
            kw.setdefault("token", tok)
        return orig(*a, **kw)

    # torch >= 2.6 loads checkpoints with weights_only=True; pyannote checkpoints pickle these classes
    import torch
    from torch.torch_version import TorchVersion
    from pyannote.audio.core.task import Problem, Resolution, Specifications
    torch.serialization.add_safe_globals([TorchVersion, Problem, Resolution, Specifications])

    for mod in ("pyannote.audio.core.pipeline", "pyannote.audio.core.model",
                "pyannote.audio.pipelines.speaker_verification"):
        m = importlib.import_module(mod)
        if hasattr(m, "hf_hub_download"):
            m.hf_hub_download = hf_hub_download


def run_pyannote(job, audio, segments, token, num_speakers):
    import torch
    from pyannote.audio import Pipeline

    patch_pyannote_hub()

    job.log("Loading pyannote/speaker-diarization-3.1")
    try:
        pipe = Pipeline.from_pretrained("pyannote/speaker-diarization-3.1", use_auth_token=token)
    except Exception as e:
        raise PipelineError(f"pyannote model load failed ({type(e).__name__}: {e}). "
                            "Accept the terms of pyannote/speaker-diarization-3.1 and pyannote/segmentation-3.0 on HF")
    if pipe is None:
        raise PipelineError("pyannote returned no pipeline: token invalid or model terms not accepted on HF")
    kw = {"num_speakers": num_speakers} if num_speakers else {}
    wav = {"waveform": torch.from_numpy(audio[None, :].copy()), "sample_rate": SR}
    diar = None
    for dev in ("mps", "cpu"):
        try:
            pipe.to(torch.device(dev))
            diar = pipe(wav, **kw)
            job.log(f"pyannote ran on {dev}")
            break
        except Exception as e:
            job.log(f"pyannote on {dev} failed: {type(e).__name__}: {e}")
    if diar is None:
        raise PipelineError("pyannote failed on mps and cpu")
    turns = [(t.start, t.end, lab) for t, _, lab in diar.itertracks(yield_label=True)]
    if not turns:
        raise PipelineError("pyannote found no speech turns")

    word_labels = []
    for seg in segments:
        labs = []
        for w in word_list(seg):
            best, best_ov = None, 0.0
            for a, b, lab in turns:
                ov = min(b, w["end"]) - max(a, w["start"])
                if ov > best_ov:
                    best, best_ov = lab, ov
            if best is None:  # word in a gap: nearest turn
                mid = (w["start"] + w["end"]) / 2
                best = min(turns, key=lambda t: min(abs(t[0] - mid), abs(t[1] - mid)))[2]
            labs.append(best)
        word_labels.append(labs)
    return word_labels, {"method": "pyannote", "model": "pyannote/speaker-diarization-3.1",
                         "turns": len(turns)}


# ---------------------------------------------------------------- ECAPA fallback

def phrases(words):
    """Break a word list at sentence punctuation or pauses; speaker changes nearly always land there."""
    out, cur = [], 0
    for k in range(len(words) - 1):
        gap = words[k + 1]["start"] - words[k]["end"]
        if re.search(r"[.?!]$", words[k]["w"]) or gap >= PAUSE_BREAK:
            out.append((cur, k + 1))
            cur = k + 1
    out.append((cur, len(words)))
    return out


def make_units(segments):
    """Return list of units: (seg_index, word_start_idx, word_end_idx_excl, t0, t1).

    Units are phrases (split at punctuation/pauses); phrases longer than PHRASE_MAX are cut into
    ~WIN_TARGET word windows. A short single-phrase segment is one unit.
    """
    units = []
    for si, seg in enumerate(segments):
        words = word_list(seg)
        for a, b in phrases(words):
            span = words[b - 1]["end"] - words[a]["start"]
            if span <= PHRASE_MAX or b - a < 2:
                units.append((si, a, b, words[a]["start"], words[b - 1]["end"]))
                continue
            groups, cur = [], a
            for k in range(a + 1, b + 1):
                if k == b or words[k - 1]["end"] - words[cur]["start"] >= WIN_TARGET:
                    groups.append((cur, k))
                    cur = k
            if len(groups) > 1 and words[groups[-1][1] - 1]["end"] - words[groups[-1][0]]["start"] < WIN_TARGET / 2:
                groups[-2:] = [(groups[-2][0], groups[-1][1])]
            for x, y in groups:
                units.append((si, x, y, words[x]["start"], words[y - 1]["end"]))
    return units


def run_ecapa(job, audio, segments, num_speakers, threshold, min_spk_sec):
    import torch
    from speechbrain.inference.speaker import EncoderClassifier
    from sklearn.cluster import AgglomerativeClustering

    savedir = ROOT / "tools" / "cache" / "speechbrain" / "spkrec-ecapa-voxceleb"
    job.log("Loading speechbrain/spkrec-ecapa-voxceleb (ECAPA embeddings + agglomerative clustering)")
    enc = EncoderClassifier.from_hparams(source="speechbrain/spkrec-ecapa-voxceleb", savedir=str(savedir),
                                         run_opts={"device": "cpu"})
    units = make_units(segments)
    embs = np.zeros((len(units), 192), dtype=np.float32)
    durs = np.array([u[4] - u[3] for u in units])
    with torch.no_grad():
        for i, (_, _, _, t0, t1) in enumerate(units):
            a = int(max(0, t0 - 0.05) * SR)
            b = int(min(len(audio) / SR, t1 + 0.05) * SR)
            chunk = audio[a:b]
            if len(chunk) < int(0.3 * SR):  # ECAPA needs some context: pad very short chunks by repetition
                reps = int(np.ceil(0.3 * SR / max(len(chunk), 1)))
                chunk = np.tile(chunk, reps) if len(chunk) else np.zeros(int(0.3 * SR), dtype=np.float32)
            e = enc.encode_batch(torch.from_numpy(chunk[None, :].copy())).squeeze().cpu().numpy()
            embs[i] = e / (np.linalg.norm(e) + 1e-9)

    strong = np.where(durs >= WEAK_UNIT)[0]
    if len(strong) < 2:
        strong = np.arange(len(units))
    info = {"method": "ecapa", "model": "speechbrain/spkrec-ecapa-voxceleb", "units": len(units),
            "strongUnits": int(len(strong)), "threshold": threshold}

    if len(strong) == 1 or num_speakers == 1:
        labels_strong = np.zeros(len(strong), dtype=int)
    else:
        k = min(num_speakers, len(strong)) if num_speakers else None
        cl = AgglomerativeClustering(n_clusters=k, distance_threshold=None if k else threshold,
                                     metric="cosine", linkage="average")
        labels_strong = cl.fit_predict(embs[strong])

    def centroids(lbls, idx):
        cs = {}
        for c in sorted(set(lbls)):
            m = embs[idx[lbls == c]].mean(axis=0)
            cs[c] = m / (np.linalg.norm(m) + 1e-9)
        return cs

    # merge tiny clusters (auto mode only) into the most similar cluster
    merged = []
    if not num_speakers:
        while True:
            cs = centroids(labels_strong, strong)
            if len(cs) < 2:
                break
            tot = {c: durs[strong[labels_strong == c]].sum() for c in cs}
            small = [c for c in cs if tot[c] < min_spk_sec]
            if not small:
                break
            c = min(small, key=lambda x: tot[x])
            other = max((o for o in cs if o != c), key=lambda o: float(cs[c] @ cs[o]))
            merged.append(f"{tot[c]:.1f}s cluster (sim {float(cs[c] @ cs[other]):.2f})")
            labels_strong[labels_strong == c] = other
    cs = centroids(labels_strong, strong)
    keys = list(cs)
    cmat = np.stack([cs[k] for k in keys])

    unit_label = np.empty(len(units), dtype=int)
    unit_label[strong] = labels_strong
    weak = np.setdiff1d(np.arange(len(units)), strong)
    strong_set = set(int(i) for i in strong)
    for i in weak:
        sims = cmat @ embs[i]
        best = keys[int(np.argmax(sims))]
        # prefer the speaker of strong neighbours in the same segment unless clearly different
        neigh = [j for j in (i - 1, i + 1) if 0 <= j < len(units) and j in strong_set and units[j][0] == units[i][0]]
        if neigh:
            nl = unit_label[neigh[0]]
            if best != nl and sims[keys.index(best)] - sims[keys.index(nl)] < WEAK_MARGIN:
                best = nl
        unit_label[i] = best

    # similarity report (helps tuning the threshold)
    if len(keys) > 1:
        sims = cmat @ cmat.T
        off = sims[~np.eye(len(keys), dtype=bool)]
        info["maxCentroidSimilarity"] = round(float(off.max()), 3)
    intra = [float(np.mean(embs[strong[labels_strong == c]] @ cs[c])) for c in keys]
    info["meanIntraSimilarity"] = round(float(np.mean(intra)), 3)
    info["mergedSmallClusters"] = merged

    word_labels = [None] * len(segments)
    for (si, a, b, _, _), lab in zip(units, unit_label):
        if word_labels[si] is None:
            word_labels[si] = [None] * len(word_list(segments[si]))
        for k in range(a, b):
            word_labels[si][k] = f"C{lab}"
    return word_labels, info


# ---------------------------------------------------------------- samples / main

def export_samples(job, segs_by_spk):
    import soundfile as sf
    src = job.path("audio", "vocals.wav")
    if not src.exists():
        src = job.path("audio", "original.wav")
    a, sr = sf.read(str(src), dtype="float32", always_2d=True)
    out_dir = job.path("transcript", "speaker_samples")
    out_dir.mkdir(parents=True, exist_ok=True)
    for old in out_dir.glob("SPK*.wav"):
        old.unlink()
    gap = np.zeros((int(0.3 * sr), a.shape[1]), dtype=np.float32)
    used = {}
    for spk, segs in segs_by_spk.items():
        chosen, tot = [], 0.0
        for s in sorted(segs, key=lambda s: s["end"] - s["start"], reverse=True):
            if tot >= 7.0:
                break
            chosen.append(s)
            tot += s["end"] - s["start"]
        chosen.sort(key=lambda s: s["start"])
        parts, acc = [], 0.0
        for s in chosen:
            d = min(s["end"] - s["start"], 10.0 - acc)
            if d <= 0.2:
                break
            parts += [a[int(s["start"] * sr):int((s["start"] + d) * sr)], gap]
            acc += d + 0.3
        clip = np.concatenate(parts[:-1]) if parts else gap
        peak = float(np.abs(clip).max()) or 1.0
        clip = clip * min(1.0, 0.9 / peak) if peak > 0.9 else clip
        sf.write(str(out_dir / f"{spk}.wav"), clip, sr, subtype="PCM_16")
        used[spk] = [s["id"] for s in chosen][:5]
    return used, src.name


def main(job, args):
    data = read_json(job.path("transcript", "segments.json"))
    segments = sorted(data.get("segments", []), key=lambda s: s["start"])
    if not segments:
        raise PipelineError("transcript/segments.json has no segments")
    audio, aname = load_audio(job)
    job.log(f"Diarizing {len(segments)} segments using audio/{aname}"
            + (f", num_speakers forced to {args.num_speakers}" if args.num_speakers else ", auto speaker count"))

    token = hf_token()
    method = args.method
    if method == "auto":
        method = "pyannote" if token else "ecapa"
        job.log(f"Method: {method} ({'HF_TOKEN found' if token else 'no HF_TOKEN in env or .env'})")
    t0 = time.time()
    info = None
    if method == "pyannote":
        if not token:
            raise PipelineError("--method pyannote needs HF_TOKEN (env or ROOT/.env)")
        try:
            word_labels, info = run_pyannote(job, audio, segments, token, args.num_speakers)
        except PipelineError as e:
            if args.method == "pyannote":
                raise
            job.log(f"pyannote unavailable ({e}); falling back to ECAPA clustering")
            method = "ecapa"
    if method == "ecapa":
        word_labels, info = run_ecapa(job, audio, segments, args.num_speakers, args.threshold,
                                      args.min_speaker_seconds)
    elapsed = time.time() - t0

    joiner = "" if (data.get("language") or "") in ("zh", "ja", "th", "lo", "my", "km", "yue") else " "
    new_segs, nsplit = apply_word_labels(segments, word_labels, joiner)
    new_segs.sort(key=lambda s: s["start"])
    # name speakers SPK1.. by first appearance
    names = {}
    for s in new_segs:
        if s["speaker"] not in names:
            names[s["speaker"]] = f"SPK{len(names) + 1}"
    old_ids = [s["id"] for s in segments]
    for i, s in enumerate(new_segs, 1):
        s["speaker"] = names[s["speaker"]]
        s["id"] = f"s{i:04d}"
    renumbered = [s["id"] for s in new_segs] != old_ids
    data["segments"] = new_segs
    data["diarization"] = {k: v for k, v in info.items() if k in ("method", "model", "threshold")}
    write_json(job.path("transcript", "segments.json"), data)

    by_spk = {}
    for s in new_segs:
        by_spk.setdefault(s["speaker"], []).append(s)
    samples, sample_src = export_samples(job, by_spk)
    speakers = []
    for spk, segs in by_spk.items():
        speakers.append({
            "id": spk, "label": None, "gender": None, "ageRange": None,
            "totalSeconds": round(sum(s["end"] - s["start"] for s in segs), 2),
            "segmentCount": len(segs),
            "firstStart": segs[0]["start"],
            "sampleSegments": samples[spk],
            "samplePath": f"transcript/speaker_samples/{spk}.wav",
        })
    write_json(job.path("transcript", "speakers.json"), {**info, "speakers": speakers})

    summary = ", ".join(f"{s['id']}={s['totalSeconds']}s/{s['segmentCount']}seg" for s in speakers)
    extra = ""
    if info.get("method") == "ecapa":
        extra = (f"; units={info['units']} (strong {info['strongUnits']}), threshold={info['threshold']}, "
                 f"intraSim={info.get('meanIntraSimilarity')}, maxCentroidSim={info.get('maxCentroidSimilarity', '-')}"
                 + (f", merged small clusters: {'; '.join(info['mergedSmallClusters'])}" if info["mergedSmallClusters"] else ""))
    job.log(f"Diarization ({info['method']}) in {elapsed:.1f}s: {len(speakers)} speakers [{summary}]{extra}")
    if nsplit:
        job.log(f"Split {nsplit} segments at speaker changes; segment ids renumbered s0001..s{len(new_segs):04d}")
    elif renumbered:
        job.log("Segment ids renumbered")
    job.log(f"Wrote transcript/segments.json (speaker filled), transcript/speakers.json, "
            f"transcript/speaker_samples/SPK*.wav (from audio/{sample_src}). label/gender/ageRange left null for the AI")


if __name__ == "__main__":
    ap = make_parser("diarize", __doc__ + "\nUsage: " + USAGE)
    ap.add_argument("--num-speakers", type=int, default=None, help="force speaker count")
    ap.add_argument("--method", choices=["auto", "pyannote", "ecapa"], default="auto")
    ap.add_argument("--threshold", type=float, default=0.7,
                    help="ECAPA cosine distance threshold for average linkage (higher = fewer speakers)")
    ap.add_argument("--min-speaker-seconds", type=float, default=1.5,
                    help="ECAPA auto mode: clusters with less speech are merged into the closest speaker")
    main_wrapper(main, "transcriber", ap)
