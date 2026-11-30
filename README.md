# DubbAI

Open-source, AI-orchestrated video dubbing tool. Give it a video (file, folder or link), answer the kickoff questions, get back the video
translated into one target language as **subtitles**, **voice-over**, or **both**, at TV studio quality.

- AI rules: [`CLAUDE.md`](CLAUDE.md) (chef / orchestrator), [`AGENTS.md`](AGENTS.md) (Codex and other AIs)
- Contract: [`docs/CONVENTIONS.md`](docs/CONVENTIONS.md) . Steps: [`docs/PIPELINE.md`](docs/PIPELINE.md) .
  Agents: [`docs/SUBAGENTS.md`](docs/SUBAGENTS.md) . Owner spec: [`docs/SPEC_ORIGINAL.md`](docs/SPEC_ORIGINAL.md)

## Quick start

New here? Follow [`SETUP.md`](SETUP.md) (or let your AI agent do it).

```bash
tools/bin/init.sh            # first-time setup (idempotent)
tools/bin/doctor.sh          # health check of every tool
gui/start.sh                 # GUI on http://localhost:4747
claude                       # talk to the chef in this folder (SessionStart hook shows unfinished jobs)
```

Then give the chef a video (drop it in `input/` and say its name, attach it, or paste a link) and answer:
target language, dubbing type (Subtitle / VoiceOver / Both), jargons (yes/no + group), casting (auto/manual),
subtitle style.

## Folders

| folder | content |
|---|---|
| `input/` | raw videos, one per job |
| `progress/<JOB_ID>/` | all work of a job: `job.json`, `PROGRESS_LOG.md`, audio, transcript, translation, voices, render |
| `output/<JOB_ID>/` | `v1.mp4`, `v2.mp4`, ... and the approved `final.mp4` |
| `tools/` | installed tools, scripts, usage docs, `LESSONS.md` per tool |
| `assets/` | settings, subtitle styles, fonts, voice cast, jargons |
| `gui/` | local web UI |

`JOB_ID` = `YYYY-MM-DD-HH-MM_<input-name>`.

## How it works

```
input video -> Whisper (JSON transcript) -> speaker diarization -> translation (+ emotions, optional jargons)
            -> ElevenLabs voices (one cast voice per speaker)     -> Remotion (subtitles, ducked mix, render)
            -> output/<JOB_ID>/vN.mp4 -> final.mp4
```

A Claude Code "chef" orchestrates specialised subagents (`.claude/agents/`), a supervisor agent keeps a full
`PROGRESS_LOG.md` per job so any new session can resume where the last one stopped.

## Privacy

`input/`, `output/`, `progress/` and `assets/` are tracked only as empty folders with READMEs. Defaults for assets
live in `templates/assets/` and are copied into `assets/` by `tools/bin/init.sh`. Your media, jobs, voice cast,
jargons, settings and `.env` never leave your machine.

## Requirements

macOS on Apple Silicon, Node 20+, ffmpeg, yt-dlp, uv, Claude Code. Details in [`SETUP.md`](SETUP.md).

## License

[MIT](LICENSE) for this repository's code and docs.
Third-party tools keep their own licenses. Note: [Remotion](https://www.remotion.dev/license) is free for
individuals and small teams but requires a company license for larger companies. ElevenLabs, Hugging Face models
(pyannote) and ArtCraft have their own terms.
