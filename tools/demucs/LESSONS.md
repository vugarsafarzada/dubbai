# Demucs lessons

Format: `YYYY-MM-DD: symptom -> cause -> fix`

- 2026-11-30: stems came out at 44.1 kHz while the job audio is 48 kHz -> htdemucs works at its model rate ->
  `separate.py` resamples both stems to 48 kHz with ffmpeg so ambient, vocals and original align sample exact.
- 2026-11-30: risk of stems that no longer sum to the original -> demucs default `--clip-mode rescale` scales each
  stem file separately when it clips -> always use `--float32 --clip-mode none` and convert with ffmpeg afterwards.
- 2026-11-30: expected weights in `tools/cache/torch`, found them in `tools/cache/huggingface/hub/models--adefossez--HTDemucs`
  -> demucs 4.1.0 pulls weights from Hugging Face -> HF_HOME must be set (tools/bin/py does it).
- 2026-11-30: test with pink background noise: in silent parts the noise splits about half/half (vocals -52 dB,
  ambient -50 dB), but during speech nearly all of it goes to vocals (ambient drops to -55 dB) -> stationary noise
  travels with the voice -> never mute the original vocals completely in the mix; ducking (-20 dB under clips) keeps
  the room tone continuous. Do not "clean" ambient further.
- 2026-11-30: mps works on M4 Pro with torch 2.8 (first run 22 s incl. download, warm 12 s for 29 s of audio). The cpu
  fallback exists in case a future torch breaks mps.
