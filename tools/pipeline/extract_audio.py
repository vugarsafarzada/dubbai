"""Probe the job source and extract working audio.

Outputs (inside progress/<JOB_ID>/):
  source/probe.json              ffprobe -show_format -show_streams
  audio/original.wav             48 kHz stereo pcm_s16le (mix/render reference)
  audio/original_16k_mono.wav    16 kHz mono pcm_s16le (whisper / diarization)
"""

from __future__ import annotations

import json
import sys

from _common import PipelineError, main_wrapper, make_parser, run, write_json

USAGE = "tools/bin/py tools/pipeline/extract_audio.py <JOB_ID> [--audio-stream N]"


def main(job, args):
    src = job.source_file()
    job.log(f"Probing {job.rel(src)}")
    r = run(["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", src], "ffprobe")
    probe = json.loads(r.stdout)
    write_json(job.path("source", "probe.json"), probe)

    streams = probe.get("streams", [])
    v = next((s for s in streams if s.get("codec_type") == "video" and not s.get("disposition", {}).get("attached_pic")), None)
    audios = [s for s in streams if s.get("codec_type") == "audio"]
    dur = float(probe.get("format", {}).get("duration") or 0)
    if not audios:
        raise PipelineError("source has no audio stream, nothing to transcribe or dub")
    if args.audio_stream >= len(audios):
        raise PipelineError(f"--audio-stream {args.audio_stream} out of range (source has {len(audios)} audio streams)")
    a = audios[args.audio_stream]
    vdesc = "no video"
    if v:
        fps = v.get("avg_frame_rate", "0/1")
        try:
            num, den = fps.split("/")
            fps = f"{float(num) / float(den):.3f}".rstrip("0").rstrip(".")
        except Exception:
            pass
        vdesc = f"video {v.get('codec_name')} {v.get('width')}x{v.get('height')} @ {fps} fps"
    job.log(f"Probe: duration {dur:.2f}s, {vdesc}, audio {a.get('codec_name')} {a.get('sample_rate')} Hz "
            f"{a.get('channels')}ch ({len(audios)} audio stream(s), using #{args.audio_stream}) -> source/probe.json")

    orig = job.path("audio", "original.wav")
    orig.parent.mkdir(parents=True, exist_ok=True)
    run(["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", src,
         "-map", f"0:a:{args.audio_stream}", "-vn", "-ac", "2", "-ar", "48000", "-c:a", "pcm_s16le", orig],
        "ffmpeg extract original.wav")
    mono = job.path("audio", "original_16k_mono.wav")
    run(["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", orig,
         "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", mono], "ffmpeg extract original_16k_mono.wav")
    job.log(f"Wrote {job.rel(orig)} (48k stereo) and {job.rel(mono)} (16k mono)")


if __name__ == "__main__":
    ap = make_parser("extract_audio", __doc__ + "\nUsage: " + USAGE)
    ap.add_argument("--audio-stream", type=int, default=0, help="index among audio streams (default 0)")
    main_wrapper(main, "media-engineer", ap)
