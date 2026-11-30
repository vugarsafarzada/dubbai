# Tools

Everything DubbAI runs. Before using a tool, read its `README.md` and `LESSONS.md`. When you fix a tool problem,
append the lesson (`YYYY-MM-DD: symptom -> cause -> fix`).

| tool | folder / entry | what for | owner agent |
|---|---|---|---|
| Job manager | `tools/bin/dubbai.mjs` | create jobs, log, stages, versions, settings, lint-dash | everyone |
| Python runner | `tools/bin/py` | venv Python 3.12 (`tools/python/.venv`), model caches in `tools/cache/` | everyone |
| yt-dlp | `tools/yt-dlp/`, `tools/bin/download.sh` | download linked videos into `input/` | media-engineer |
| ffmpeg / ffprobe | `tools/ffmpeg/` | probe, extract audio, frames, mixing recipes | media-engineer, audio-engineer |
| Whisper (mlx-whisper) | `tools/whisper/`, `tools/pipeline/transcribe.py` | speech to JSON with word timestamps | transcriber |
| Diarization | `tools/diarization/`, `tools/pipeline/diarize.py` | how many people speak, who says what | transcriber |
| Demucs | `tools/demucs/`, `tools/pipeline/separate.py` | split vocals / ambient | audio-engineer |
| OCR (Apple Vision) | `tools/ocr/`, `tools/pipeline/detect_burned_subs.py` | burned-in subtitle region | visual-analyst |
| ElevenLabs | `tools/elevenlabs/` | TTS with emotions (MCP or REST) | voice-director |
| Remotion | `tools/remotion/` | subtitles, final mix, render, studio editor | remotion-engineer |
| ArtCraft | `tools/artcraft/` | optional AI visual work (inpainting, thumbnails) | visual-analyst |
| Codex | `tools/codex/` | coding worker for tool changes | chef |
| Pipeline scripts | `tools/pipeline/README.md` | order, inputs and outputs of all scripts | all |

## Install / repair

- Python env: `cd tools/python && UV_CACHE_DIR=../cache/uv uv sync` (Python 3.12; torch and torchaudio pinned to the
  same minor version, see `tools/whisper/LESSONS.md`).
- Remotion: `cd tools/remotion && npm install`.
- System tools via Homebrew: `brew install ffmpeg yt-dlp` (`brew upgrade yt-dlp` when downloads break).
- Health check: `tools/bin/doctor.sh`.
