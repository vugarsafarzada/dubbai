"""Split audio/original.wav into vocals and ambient (everything else) with demucs htdemucs.

Outputs (inside progress/<JOB_ID>/):
  audio/vocals.wav             48 kHz stereo pcm_s16le, original speech
  audio/ambient.wav            48 kHz stereo pcm_s16le, music + effects + room (demucs no_vocals)
  audio/vocals_16k_mono.wav    16 kHz mono, cleaner input for whisper / diarization
Work dir: tmp/demucs/ (removed on success unless --keep-tmp).
"""

from __future__ import annotations

import shutil
import subprocess
import sys
import time

from _common import PipelineError, main_wrapper, make_parser, run

USAGE = "tools/bin/py tools/pipeline/separate.py <JOB_ID> [--device auto|mps|cpu] [--model htdemucs] [--shifts 1] [--keep-tmp]"


def demucs_cmd(model, device, shifts, out_dir, wav):
    return [sys.executable, "-m", "demucs.separate", "-n", model, "--two-stems", "vocals",
            "-d", device, "--shifts", str(shifts), "--float32", "--clip-mode", "none",
            "-o", str(out_dir), str(wav)]


def main(job, args):
    orig = job.path("audio", "original.wav")
    if not orig.exists():
        raise PipelineError("audio/original.wav missing, run extract_audio.py first")
    out_dir = job.path("tmp", "demucs")
    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True)

    devices = ["mps", "cpu"] if args.device == "auto" else [args.device]
    used = None
    for dev in devices:
        job.log(f"Running demucs {args.model} two-stems=vocals on {dev} (shifts={args.shifts}, float32 output, no clip rescale)")
        t0 = time.time()
        logf = job.path("tmp", f"demucs_{dev}.log")
        with open(logf, "w") as lf:
            res = subprocess.run(demucs_cmd(args.model, dev, args.shifts, out_dir, orig),
                                 stdout=lf, stderr=subprocess.STDOUT, text=True)
        if res.returncode == 0:
            used = dev
            job.log(f"demucs on {dev} done in {time.time() - t0:.1f}s")
            break
        tail = " | ".join(logf.read_text().strip().splitlines()[-4:])
        job.log(f"demucs on {dev} failed (exit {res.returncode}): {tail}"
                + (" -> falling back to cpu" if dev != devices[-1] else ""))
    if not used:
        raise PipelineError(f"demucs failed on all devices ({', '.join(devices)}), see tmp/demucs_*.log")

    stem_dir = out_dir / args.model / orig.stem
    voc, amb = stem_dir / "vocals.wav", stem_dir / "no_vocals.wav"
    if not voc.exists() or not amb.exists():
        raise PipelineError(f"demucs output missing in {job.rel(stem_dir)}")

    # demucs writes at the model rate (44.1 kHz). Bring back to the job rate so tracks align sample-exact.
    for src, dst in ((voc, job.path("audio", "vocals.wav")), (amb, job.path("audio", "ambient.wav"))):
        run(["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", src,
             "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", dst], f"ffmpeg convert {dst.name}")
    run(["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", job.path("audio", "vocals.wav"),
         "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", job.path("audio", "vocals_16k_mono.wav")],
        "ffmpeg convert vocals_16k_mono.wav")
    if not args.keep_tmp:
        shutil.rmtree(out_dir, ignore_errors=True)
    job.log(f"Wrote audio/vocals.wav, audio/ambient.wav, audio/vocals_16k_mono.wav (device={used})")


if __name__ == "__main__":
    ap = make_parser("separate", __doc__ + "\nUsage: " + USAGE)
    ap.add_argument("--device", choices=["auto", "mps", "cpu"], default="auto")
    ap.add_argument("--model", default="htdemucs", help="demucs model name (htdemucs, htdemucs_ft, mdx_extra)")
    ap.add_argument("--shifts", type=int, default=1, help="random shifts averaging, higher = slower but cleaner")
    ap.add_argument("--keep-tmp", action="store_true", help="keep tmp/demucs raw 44.1k float stems")
    main_wrapper(main, "audio-engineer", ap)
