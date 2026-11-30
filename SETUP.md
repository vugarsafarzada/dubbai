# Setup

DubbAI is run by an AI agent (Claude Code as the "chef", Codex optional). The easiest setup is to let the AI do it.

## Requirements

- macOS on Apple Silicon (M1 or newer). Transcription uses `mlx-whisper`, burned-in subtitle detection uses Apple Vision.
- About 10 GB free disk (Python ML stack, Whisper and Demucs models, Remotion).
- [Homebrew](https://brew.sh), [Claude Code](https://claude.com/claude-code) (recommended) and optionally the
  [Codex CLI](https://github.com/openai/codex).
- An [ElevenLabs](https://elevenlabs.io) account for voice-over (subtitle-only jobs work without it).
- Optional: a [Hugging Face](https://huggingface.co) token for better speaker diarization (pyannote).

## Option A: let the AI set it up (recommended)

```bash
git clone https://github.com/vugarsafarzada/dubbai.git
cd dubbai
claude
```

Then paste this prompt:

```text
Set up DubbAI on this machine by following SETUP.md, section "Steps for the AI".
Run every step, fix problems you hit (log fixes in the tool's LESSONS.md), and finish with
tools/bin/doctor.sh passing. Ask me only for things you cannot do yourself (accounts, keys, voice choices).
```

The same prompt works with Codex (`codex` in the repo folder); it reads `AGENTS.md`.

## Option B: manual

```bash
tools/bin/init.sh          # installs tools, Python env, Remotion, Whisper model, copies default assets
tools/bin/doctor.sh        # health check
gui/start.sh               # GUI on http://localhost:4747
```

Then do the "Accounts and personal assets" part below.

## Steps for the AI

1. Read `CLAUDE.md`, `docs/CONVENTIONS.md`, `tools/README.md`.
2. Check the platform (macOS arm64). If not, stop and tell the user DubbAI needs Apple Silicon.
3. Run `tools/bin/init.sh`. It is idempotent: it installs missing Homebrew tools (`node`, `ffmpeg`, `yt-dlp`, `uv`),
   copies `templates/assets/*` into `assets/` only where files are missing, creates `.env` from `.env.example`,
   builds the Python 3.12 env in `tools/python/.venv` (`uv sync`), installs Remotion in `tools/remotion`, and
   downloads the Whisper model into `tools/cache/huggingface`.
4. If a step fails: read the tool's `LESSONS.md`, fix, rerun `init.sh`. Known one: `torch` and `torchaudio` must share
   the same minor version (pinned in `tools/python/pyproject.toml`).
5. Run `tools/bin/doctor.sh` until every line is `OK` (lines marked `INFO` are optional keys).
6. Start the GUI once (`gui/start.sh`), open http://localhost:4747, confirm it loads, stop it.
7. Guide the user through "Accounts and personal assets" below, one item at a time.
8. Run a smoke test: generate a 5 second test clip with ffmpeg into `input/`, create a job, run a subtitle-only job end
   to end with the pipeline in `docs/PIPELINE.md`, show the user `output/<JOB_ID>/v1.mp4`, then delete the test job
   (`progress/<JOB_ID>`, `output/<JOB_ID>`, the test input).

## Accounts and personal assets

1. **ElevenLabs** (voice-over). Either:
   - MCP (preferred): `claude mcp add --transport http elevenlabs https://api.elevenlabs.io/v1/mcp`, then `/mcp` inside
     Claude Code and authorize; or
   - API key: put `ELEVENLABS_API_KEY=...` in `.env` (used by `tools/elevenlabs/tts.mjs`).
2. **Voice cast**: add the ElevenLabs voices you want to use to `assets/voice-cast/cast.json` (GUI > Assets, or tell
   the AI the voice names and it looks up their ids). Only these voices are ever used. Aim for at least 3 male and
   3 female voices of different ages. Schema: `assets/voice-cast/README.md`.
3. **Hugging Face** (optional, better diarization): accept the terms of `pyannote/speaker-diarization-3.1` and
   `pyannote/segmentation-3.0`, create a read token, put `HF_TOKEN=...` in `.env`. Without it a local ECAPA
   clustering fallback is used.
4. **Jargons** (optional): street words per language and dialect in `assets/jargons/<lang>/<group>.json`
   (see `assets/jargons/README.md`). Grow them over time by telling the chef "add this jargon".
5. **Subtitle styles and fonts**: edit or create styles in the GUI (Styles page). Put local fonts in `assets/fonts/`.

## Privacy

`input/`, `output/`, `progress/` and `assets/` are in the repo only as empty folders (plus READMEs). Your videos, job
files, voice cast, jargons, styles and settings stay on your machine (`.gitignore`). Never commit `.env`.

## Security note

The GUI chat runs the chef with the Claude Code permission mode from `assets/settings.json` (`chefPermissionMode`,
default `bypassPermissions`, so jobs can run unattended). The GUI binds to `127.0.0.1` only and rejects cross-site
requests. Set it to `default` or `acceptEdits` if you prefer approving actions yourself.
