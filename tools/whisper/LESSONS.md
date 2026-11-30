# Whisper lessons

Format: `YYYY-MM-DD: symptom -> cause -> fix`

- 2026-11-30: torch/torchaudio import errors when versions drift -> torchaudio must match the torch minor version ->
  keep `torch>=2.8,<2.9` and `torchaudio>=2.8,<2.9` pinned together in `tools/python/pyproject.toml`.
- 2026-11-30: first transcribe took 85 s for 29 s of audio -> 44 s was the one-time model download (1.6 GB) and the
  rest a cold read of the weights from the external SSD -> normal; warm runs take about 4 s. Keep the model cached in
  `tools/cache/huggingface` (never delete it to "clean up").
- 2026-11-30: "You are sending unauthenticated requests to the HF Hub" warning -> no HF_TOKEN -> harmless for public
  models; set `HF_TOKEN` in `ROOT/.env` only if downloads get rate limited.
- 2026-11-30: test clip transcript was word exact except "thirty" -> "30" and "!" -> "." -> whisper normalizes numbers
  and punctuation; translator must not rely on the exclamation marks for emotion, listen to the audio/samples instead.
