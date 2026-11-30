"""Transcribe speech with mlx-whisper (Apple Silicon) using word timestamps.

Input (first that exists): audio/vocals_16k_mono.wav, audio/vocals.wav, audio/original_16k_mono.wav
Outputs (inside progress/<JOB_ID>/):
  transcript/whisper.raw.json   full mlx-whisper result
  transcript/segments.json      contract format (ids s0001.., speaker null, emotion null, words)
Default model: assets/settings.json "whisperModel" (fallback mlx-community/whisper-large-v3-turbo).
"""

from __future__ import annotations

import re
import time

from _common import PipelineError, main_wrapper, make_parser, settings, write_json

USAGE = ("tools/bin/py tools/pipeline/transcribe.py <JOB_ID> [--model REPO] [--language xx] "
         "[--max-segment 12] [--prompt TEXT] [--no-condition] [--silence-skip SEC] [--input original]")

DEFAULT_MODEL = "mlx-community/whisper-large-v3-turbo"


def r3(x):
    return round(float(x), 3)


def split_long(words, max_len):
    """Split a word list into chunks no longer than max_len seconds, at the best boundary."""
    if len(words) < 2 or words[-1]["end"] - words[0]["start"] <= max_len:
        return [words]
    n = len(words)
    best, best_score = None, -1e9
    t0, t1 = words[0]["start"], words[-1]["end"]
    for i in range(1, n):
        left, right = words[i - 1], words[i]
        mid_pen = abs((left["end"] - t0) - (t1 - right["start"])) / max(t1 - t0, 1e-6)
        w = left["w"].strip()
        score = 0.0
        if re.search(r"[.?!。！？]$", w):
            score += 3.0
        elif re.search(r"[,;:，、]$", w):
            score += 1.5
        score += min(right["start"] - left["end"], 1.0) * 2.0  # pause
        score -= mid_pen * 2.5
        if score > best_score:
            best, best_score = i, score
    return split_long(words[:best], max_len) + split_long(words[best:], max_len)


def main(job, args):
    st = settings()
    model = args.model or st.get("whisperModel") or DEFAULT_MODEL
    cands = {
        "vocals": ["vocals_16k_mono.wav", "vocals.wav"],
        "original": ["original_16k_mono.wav", "original.wav"],
    }
    order = cands["original"] if args.input == "original" else cands["vocals"] + cands["original"]
    audio = next((job.path("audio", c) for c in order if job.path("audio", c).exists()), None)
    if audio is None:
        raise PipelineError("no audio found (run extract_audio.py, ideally separate.py too)")
    if "vocals" not in audio.name:
        job.log("vocals stem not found, transcribing the original mix (music may hurt accuracy)")

    import mlx_whisper  # heavy import after arg checks

    job.log(f"Transcribing {job.rel(audio)} with {model} (language={args.language or 'auto'}, "
            f"condition_on_previous_text={not args.no_condition}, word_timestamps=on)")
    t0 = time.time()
    kw = dict(path_or_hf_repo=model, word_timestamps=True, verbose=None,
              condition_on_previous_text=not args.no_condition)
    if args.language:
        kw["language"] = args.language
    if args.prompt:
        kw["initial_prompt"] = args.prompt
    if args.silence_skip:
        kw["hallucination_silence_threshold"] = args.silence_skip
    try:
        result = mlx_whisper.transcribe(str(audio), **kw)
    except Exception as e:
        raise PipelineError(f"mlx-whisper failed: {type(e).__name__}: {e}")
    elapsed = time.time() - t0
    write_json(job.path("transcript", "whisper.raw.json"), {"model": model, "audio": job.rel(audio), **result})

    segs, dropped, splits = [], 0, 0
    for s in result.get("segments", []):
        words = [{"w": w["word"].strip(), "start": r3(w["start"]), "end": r3(w["end"]),
                  "_raw": w["word"]} for w in s.get("words", []) if w.get("word", "").strip()]
        if not words:
            if s.get("text", "").strip():
                segs.append({"start": r3(s["start"]), "end": r3(s["end"]), "text": s["text"].strip(), "words": []})
            else:
                dropped += 1
            continue
        chunks = split_long(words, args.max_segment)
        splits += len(chunks) - 1
        for ch in chunks:
            text = "".join(w["_raw"] for w in ch).strip()
            segs.append({"start": ch[0]["start"], "end": ch[-1]["end"], "text": text,
                         "words": [{k: w[k] for k in ("w", "start", "end")} for w in ch]})
    segs.sort(key=lambda s: s["start"])
    out = []
    for i, s in enumerate(segs, 1):
        out.append({"id": f"s{i:04d}", "start": s["start"], "end": s["end"], "speaker": None,
                    "text": s["text"], "emotion": None, "words": s["words"]})
    lang = result.get("language") or args.language
    write_json(job.path("transcript", "segments.json"), {"language": lang, "model": model, "segments": out})
    speech = sum(s["end"] - s["start"] for s in out)
    job.log(f"Transcribed in {elapsed:.1f}s: language={lang}, {len(out)} segments "
            f"({splits} split for >{args.max_segment}s, {dropped} empty dropped), {speech:.1f}s of speech "
            f"-> transcript/segments.json, transcript/whisper.raw.json")
    if not out:
        raise PipelineError("whisper returned no speech segments")


if __name__ == "__main__":
    ap = make_parser("transcribe", __doc__ + "\nUsage: " + USAGE)
    ap.add_argument("--model", default=None, help="HF repo of an MLX whisper model")
    ap.add_argument("--language", default=None, help="force source language code (en, ru, tr, ...)")
    ap.add_argument("--max-segment", type=float, default=12.0, help="split segments longer than this (s)")
    ap.add_argument("--prompt", default=None, help="initial prompt (names, spelling hints)")
    ap.add_argument("--no-condition", action="store_true",
                    help="condition_on_previous_text=False (use when whisper loops/repeats)")
    ap.add_argument("--silence-skip", type=float, default=None,
                    help="hallucination_silence_threshold in seconds (skip hallucinations in long silences)")
    ap.add_argument("--input", choices=["vocals", "original"], default="vocals")
    main_wrapper(main, "transcriber", ap)
