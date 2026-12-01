"""Audio mix for previews and as a fallback to the Remotion render, plus a clip fit report.

Subcommands:
  mix (default)  audio/ambient.wav (ambientDb) + audio/vocals.wav ducked (originalVocalsDuckDb while a dub
                 clip plays, originalVocalsGapDb between clips, 60 ms ramps; left out entirely when
                 kickoff.keepOriginalVoices is false, or with --no-original-vocals) + TTS clips
                 voices/tts/<segment id>.(mp3|wav) placed at the segment start
                 -> audio/dub_mix.wav (48 kHz stereo pcm_s16le, soft limited)
                 Clips longer than their slot get atempo (cap --max-tempo, default 1.15) unless --no-tempo.
  fit            report clips longer than their slot (slot = next segment start of any speaker minus this
                 start; last segment: until the end of the media) and the atempo factor needed
                 -> voices/fit_report.json, table on stdout. --strict fails (exit 1) if any clip is too long.
Segments/timing come from translation/translation.<lang>.json (lang: --lang, else job kickoff.targetLanguage,
else the only translation file). Levels default to assets/settings.json.
"""

from __future__ import annotations

import subprocess
import sys

import numpy as np

from _common import PipelineError, ffprobe_duration, main_wrapper, make_parser, read_json, settings, write_json

USAGE = ("tools/bin/py tools/pipeline/mix_audio.py <JOB_ID> [mix|fit] [--lang az] [--max-tempo 1.15] "
         "[--no-tempo] [--duck-db -20] [--gap-db -8] [--ambient-db 0] [--no-original-vocals] [--tts-db 0] [--out dub_mix.wav] [--strict]")

SR = 48000
RAMP = 0.06
BLOCK = SR * 10


def translation_file(job, lang):
    tdir = job.path("translation")
    if lang:
        p = tdir / f"translation.{lang}.json"
        if not p.exists():
            raise PipelineError(f"missing translation/translation.{lang}.json")
        return p
    k = (job.job_json().get("kickoff") or {}).get("targetLanguage")
    if k and (tdir / f"translation.{k}.json").exists():
        return tdir / f"translation.{k}.json"
    files = sorted(tdir.glob("translation.*.json"))
    if len(files) == 1:
        return files[0]
    if not files:
        raise PipelineError("no translation/translation.<lang>.json found")
    raise PipelineError(f"several translation files, pass --lang ({', '.join(f.name for f in files)})")


def find_clip(job, sid):
    for ext in ("wav", "mp3"):
        p = job.path("voices", "tts", f"{sid}.{ext}")
        if p.exists():
            return p
    return None


def media_duration(job):
    for p in (job.path("audio", "ambient.wav"), job.path("audio", "original.wav")):
        if p.exists():
            return ffprobe_duration(p)
    try:
        return ffprobe_duration(job.source_file())
    except PipelineError:
        return None


def fit_table(job, lang, max_tempo):
    tf = translation_file(job, lang)
    segs = sorted(read_json(tf).get("segments", []), key=lambda s: s["start"])
    if not segs:
        raise PipelineError(f"{tf.name} has no segments")
    total = media_duration(job)
    rows = []
    for i, s in enumerate(segs):
        nxt = segs[i + 1]["start"] if i + 1 < len(segs) else (total if total else s["end"] + 1.0)
        slot = max(0.05, nxt - s["start"])
        clip = find_clip(job, s["id"])
        row = {"id": s["id"], "speaker": s.get("speaker"), "start": s["start"], "slot": round(slot, 3),
               "clip": job.rel(clip) if clip else None, "clipSeconds": None, "ratio": None,
               "atempo": 1.0, "status": "missing"}
        if clip:
            d = ffprobe_duration(clip)
            ratio = d / slot
            row.update(clipSeconds=round(d, 3), ratio=round(ratio, 3))
            if ratio <= 1.0:
                row["status"] = "ok"
            elif ratio <= max_tempo:
                row.update(status="tempo", atempo=round(ratio, 3))
            else:
                row.update(status="too_long", atempo=max_tempo,
                           overflowSeconds=round(d / max_tempo - slot, 3))
        rows.append(row)
    return tf, rows, total


def cmd_fit(job, args):
    tf, rows, _ = fit_table(job, args.lang, args.max_tempo)
    print(f"{'id':7} {'spk':5} {'start':>7} {'slot':>6} {'clip':>6} {'ratio':>6}  status")
    for r in rows:
        print(f"{r['id']:7} {str(r['speaker'] or '-'):5} {r['start']:7.2f} {r['slot']:6.2f} "
              f"{(r['clipSeconds'] if r['clipSeconds'] is not None else float('nan')):6.2f} "
              f"{(r['ratio'] if r['ratio'] is not None else float('nan')):6.2f}  {r['status']}"
              + (f" (atempo {r['atempo']})" if r["status"] == "tempo" else "")
              + (f" (still {r['overflowSeconds']}s too long at {args.max_tempo}x: shorten the text)" if r["status"] == "too_long" else ""))
    counts = {k: sum(1 for r in rows if r["status"] == k) for k in ("ok", "tempo", "too_long", "missing")}
    write_json(job.path("voices", "fit_report.json"),
               {"translation": tf.name, "maxTempo": args.max_tempo, "counts": counts, "segments": rows})
    too_long = [r["id"] for r in rows if r["status"] == "too_long"]
    tempo = [f"{r['id']}x{r['atempo']}" for r in rows if r["status"] == "tempo"]
    job.log(f"Fit report ({tf.name}): ok={counts['ok']} tempo={counts['tempo']} too_long={counts['too_long']} "
            f"missing={counts['missing']}" + (f"; needs atempo: {', '.join(tempo)}" if tempo else "")
            + (f"; TOO LONG (shorten text and regenerate): {', '.join(too_long)}" if too_long else "")
            + " -> voices/fit_report.json")
    if args.strict and too_long:
        raise PipelineError(f"{len(too_long)} clip(s) too long even at {args.max_tempo}x: {', '.join(too_long)}")


def decode(path, tempo=1.0):
    af = ["-af", f"atempo={tempo:.4f}"] if abs(tempo - 1.0) > 1e-3 else []
    r = subprocess.run(["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-i", str(path), *af,
                        "-f", "f32le", "-ac", "2", "-ar", str(SR), "-"], capture_output=True)
    if r.returncode != 0:
        raise PipelineError(f"ffmpeg could not decode {path.name}: {r.stderr.decode()[-300:]}")
    return np.frombuffer(r.stdout, dtype=np.float32).reshape(-1, 2)


def db(x):
    return 10 ** (x / 20.0)


def soft_limit(x, knee=0.9):
    a = np.abs(x)
    over = a > knee
    n = int(over.sum())
    if n:
        x[over] = np.sign(x[over]) * (knee + (1 - knee) * np.tanh((a[over] - knee) / (1 - knee)))
    return x, n


def cmd_mix(job, args):
    import soundfile as sf

    st = settings()
    duck = args.duck_db if args.duck_db is not None else float(st.get("originalVocalsDuckDb", -20))
    gap = args.gap_db if args.gap_db is not None else float(st.get("originalVocalsGapDb", -8))
    amb_db = args.ambient_db if args.ambient_db is not None else float(st.get("ambientDb", 0))
    amb_p, voc_p = job.path("audio", "ambient.wav"), job.path("audio", "vocals.wav")
    if not amb_p.exists():
        raise PipelineError("audio/ambient.wav missing, run separate.py first")
    tf, rows, _ = fit_table(job, args.lang, args.max_tempo)
    placed = [r for r in rows if r["clip"]]
    missing = [r["id"] for r in rows if not r["clip"]]
    if not placed:
        raise PipelineError("no TTS clips found in voices/tts/ for this translation")
    job.log(f"Mixing {len(placed)} clips from {tf.name} (missing {len(missing)}), ambient {amb_db:+.0f} dB, "
            f"original vocals {duck:+.0f} dB under clips / {gap:+.0f} dB between, tts {args.tts_db:+.0f} dB, "
            f"tempo {'off' if args.no_tempo else f'auto (cap {args.max_tempo})'}")
    if missing:
        job.log(f"Missing TTS clips (original vocals stay at gap level there): {', '.join(missing[:30])}"
                + (" ..." if len(missing) > 30 else ""))

    clips = []  # (start_sample, path, tempo)
    adjusted, overflow = [], []
    for r in placed:
        tempo = 1.0 if args.no_tempo else float(r["atempo"])
        if tempo > 1.0:
            adjusted.append(f"{r['id']}x{tempo:.3f}")
        if r["status"] == "too_long":
            overflow.append(r["id"])
        clips.append([int(round(r["start"] * SR)), job.path(r["clip"]), tempo, None])
    clips.sort(key=lambda c: c[0])
    # need exact lengths for the duck envelope: decode once here, decode again lazily while mixing
    intervals = []
    for c in clips:
        a = decode(c[1], c[2])
        c[3] = len(a)
        intervals.append((c[0] / SR, (c[0] + len(a)) / SR))

    amb = sf.SoundFile(str(amb_p))
    keep = (job.job_json().get("kickoff") or {}).get("keepOriginalVoices") is not False and not args.no_original_vocals
    voc = sf.SoundFile(str(voc_p)) if keep and voc_p.exists() else None
    if amb.samplerate != SR or (voc and voc.samplerate != SR):
        raise PipelineError("ambient/vocals must be 48 kHz (re-run separate.py)")
    if not keep:
        job.log("Original voices off (kickoff keepOriginalVoices=false): mixing ambient + dub only")
    elif voc is None:
        job.log("audio/vocals.wav missing: mixing without original vocals")
    n_total = amb.frames
    out_p = job.path("audio", args.out)
    out = sf.SoundFile(str(out_p), "w", samplerate=SR, channels=2, subtype="PCM_16")
    amb_g = db(amb_db)
    tts_g = db(args.tts_db)
    limited, peak = 0, 0.0
    cache = {}
    iv = np.array(intervals) if intervals else np.zeros((0, 2))
    pos = 0
    while pos < n_total:
        n = min(BLOCK, n_total - pos)
        a = amb.read(n, dtype="float32", always_2d=True)
        if a.shape[1] == 1:
            a = np.repeat(a, 2, axis=1)
        mix = a[:, :2] * amb_g
        t = (pos + np.arange(n)) / SR
        if voc is not None:
            v = voc.read(n, dtype="float32", always_2d=True)
            if v.shape[1] == 1:
                v = np.repeat(v, 2, axis=1)
            if len(v) < n:
                v = np.pad(v, ((0, n - len(v)), (0, 0)))
            d = np.zeros(n, dtype=np.float32)
            t0, t1 = t[0], t[-1]
            for s, e in iv[(iv[:, 0] - RAMP <= t1) & (iv[:, 1] + RAMP >= t0)] if len(iv) else []:
                up = np.clip((t - (s - RAMP)) / RAMP, 0, 1)
                down = np.clip(((e + RAMP) - t) / RAMP, 0, 1)
                d = np.maximum(d, np.minimum(up, down))
            g = db(gap + (duck - gap) * d)[:, None]
            mix = mix + v[:, :2] * g
        for c in clips:
            s0, length = c[0], c[3]
            if s0 >= pos + n or s0 + length <= pos:
                if s0 + length <= pos:
                    cache.pop(id(c), None)
                continue
            if id(c) not in cache:
                cache[id(c)] = decode(c[1], c[2])
            clip = cache[id(c)]
            a0, a1 = max(pos, s0), min(pos + n, s0 + length)
            mix[a0 - pos:a1 - pos] += clip[a0 - s0:a1 - s0] * tts_g
        peak = max(peak, float(np.abs(mix).max()) if len(mix) else 0.0)
        mix, k = soft_limit(mix)
        limited += k
        out.write(mix)
        pos += n
    out.close()
    amb.close()
    if voc:
        voc.close()
    job.log(f"Wrote {job.rel(out_p)} ({n_total / SR:.1f}s). Peak before limiter {20 * np.log10(max(peak, 1e-9)):.1f} dBFS, "
            f"{limited} samples soft-limited"
            + (f"; atempo applied: {', '.join(adjusted)}" if adjusted else "")
            + (f"; still overlapping next segment (shorten text): {', '.join(overflow)}" if overflow else ""))


def main(job, args):
    (cmd_fit if args.command == "fit" else cmd_mix)(job, args)


if __name__ == "__main__":
    ap = make_parser("mix_audio", __doc__ + "\nUsage: " + USAGE)
    ap.add_argument("command", nargs="?", choices=["mix", "fit"], default="mix")
    ap.add_argument("--lang", default=None, help="target language of translation/translation.<lang>.json")
    ap.add_argument("--max-tempo", type=float, default=1.15, help="max atempo speed-up for long clips")
    ap.add_argument("--no-tempo", action="store_true", help="never time-stretch clips")
    ap.add_argument("--duck-db", type=float, default=None, help="original vocals level under clips")
    ap.add_argument("--gap-db", type=float, default=None, help="original vocals level between clips")
    ap.add_argument("--ambient-db", type=float, default=None, help="ambient level")
    ap.add_argument("--no-original-vocals", action="store_true", help="leave the original vocals out of the mix")
    ap.add_argument("--tts-db", type=float, default=0.0, help="dub clip level")
    ap.add_argument("--out", default="dub_mix.wav", help="output file name inside audio/")
    ap.add_argument("--strict", action="store_true", help="fit: exit 2 when a clip is too long even at max tempo")
    main_wrapper(main, "audio-engineer", ap)
