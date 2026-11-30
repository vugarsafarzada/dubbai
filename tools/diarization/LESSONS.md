# Diarization lessons

Format: `YYYY-MM-DD: symptom -> cause -> fix`

- 2026-11-30: `TypeError: hf_hub_download() got an unexpected keyword argument 'use_auth_token'` from
  `Pipeline.from_pretrained` -> pyannote.audio 3.4 uses an argument removed in huggingface_hub 1.x (we have 2.5) ->
  `diarize.py` `patch_pyannote_hub()` wraps `hf_hub_download` inside pyannote to map `use_auth_token` to `token`.
- 2026-11-30: `Weights only load failed ... torch.torch_version.TorchVersion` when loading pyannote checkpoints ->
  torch >= 2.6 defaults `torch.load(weights_only=True)` -> allowlist `TorchVersion`, `Problem`, `Resolution`,
  `Specifications` with `torch.serialization.add_safe_globals` (done in `patch_pyannote_hub()`). Verified: the
  pipeline's embedding model `pyannote/wespeaker-voxceleb-resnet34-LM` loads and runs on this env. The gated
  segmentation model could not be tested without the owner's token.
- 2026-11-30: with an invalid token pyannote does not raise, it prints a message and returns None -> check for None
  and fall back to ecapa (done).
- 2026-11-30: first ecapa version used fixed 2 s word windows; when whisper merged two speakers into one segment the
  split landed one word late ("Not" stayed with the previous speaker) -> speaker changes happen at sentence ends and
  pauses -> units are now phrases (split at . ? ! or pause >= 0.3 s), short phrases keep their neighbours' speaker
  unless clearly closer to another (margin 0.15). Test: two merged segments split exactly right.
- 2026-11-30: calibration on two macOS TTS voices (Samantha/Daniel): same-speaker similarity 0.82 to 0.88,
  between-speaker centroid similarity 0.08 to 0.14, so threshold 0.7 (distance) has a wide margin there. Real people
  of the same gender and age are much closer; when in doubt pass `--num-speakers`.
- 2026-11-30: `tools/cache/speechbrain/spkrec-ecapa-voxceleb/*` are absolute symlinks into the HF cache -> moving the
  repo breaks them -> delete `tools/cache/speechbrain` after a move, the next run recreates the links.
- 2026-11-30: auto speaker count merged 2 similar-pitch speakers in short 12 s clip (intraSim 0.555) -> short clips have too little speech for clustering -> pass --num-speakers N when dialogue obviously has more people.
- 2026-12-01: short single-speaker clip, ecapa auto count invented 2 extra speakers from mid-sentence splits -> for monologues pass --num-speakers 1 (or merge afterwards).
- 2026-12-01: interview clip, host's one short question (2 s, different recording: old B/W footage) merged into the main speaker even with --num-speakers 2 -> one short line has too few embeddings to form its own cluster -> check every short segment at clip start/end by ear and split by hand (job 2026-12-01-02-20_the-words-that-changed-the-world-powerful-quotes-life-lesson).
- 2026-12-01: 60 s interview, 1 short question (0.5 s) from a different person merged into the main speaker for num=1 and num=2 (s0013 got mislabeled) -> too little audio for ecapa -> check frames and assign by hand (job 2026-12-01-02-54_this-mindset-makes-life-easier).
