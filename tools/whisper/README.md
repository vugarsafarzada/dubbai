# Whisper (mlx-whisper)

Speech to text with word timestamps on Apple Silicon (MLX, runs on the GPU, no torch).

- Script: `tools/bin/py tools/pipeline/transcribe.py <JOB_ID> [--model REPO] [--language xx] [--prompt TEXT]`
- Default model: `assets/settings.json` `whisperModel` = `mlx-community/whisper-large-v3-turbo` (about 1.6 GB,
  cached in `tools/cache/huggingface/hub/models--mlx-community--whisper-large-v3-turbo`).
- Input: `audio/vocals_16k_mono.wav` (demucs vocals, cleaner) else the original mix. `--input original` forces the mix.
- Output: `transcript/whisper.raw.json` (full result incl. per word probability) and `transcript/segments.json`
  (contract format, ids `s0001..`, `speaker` and `emotion` null until diarization/translation).

## Options worth knowing

| option | when |
|---|---|
| `--language xx` | auto-detect picked the wrong language (short clips, music intro). Codes: en, ru, tr, az, de, ... |
| `--prompt "Names: Elvin, Nigar. Baku."` | proper names, brands, spelling style. Keep it short. |
| `--no-condition` | whisper repeats a sentence many times or gets stuck (condition_on_previous_text=False) |
| `--silence-skip 2` | hallucinated text in long silences/music (hallucination_silence_threshold) |
| `--max-segment 12` | segments longer than this are split at punctuation/pauses (better for subtitles and TTS slots) |
| `--model mlx-community/whisper-large-v3-mlx` | slower but a bit more accurate than turbo on hard audio |

## Quality checks after transcription

- Read `segments.json` text: names, numbers. Whisper writes numbers as digits ("thirty" -> "30"); the translator should
  write them out for TTS when needed.
- First word timestamps can start early (test: speech at 0.50 s, first word at 0.00 s). Do not trust segment starts to
  better than about 0.3 s; Remotion/mix place clips at `start`, which is fine for dubbing.
- Speed: warm run about 4 s for 30 s of audio; first run after boot reads 1.6 GB from the external SSD (up to 50 s).
