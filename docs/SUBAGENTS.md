# Subagents: who does what

The chef never does stage work itself. It launches subagents (definitions in `.claude/agents/`), gives each a
complete brief, runs independent work in parallel, and relays results to the owner in Azerbaijani.

## Roster

| agent | definition | model / effort | stages | main tools |
|---|---|---|---|---|
| supervisor | `.claude/agents/supervisor.md` | opus (Opus 5.5) / high | all (watcher) | dubbai.mjs, PROGRESS_LOG.md, job.json |
| media-engineer | `.claude/agents/media-engineer.md` | sonnet / low | intake | yt-dlp, ffmpeg, ffprobe |
| audio-engineer | `.claude/agents/audio-engineer.md` | sonnet / medium | audio_separation, mix | demucs, ffmpeg |
| transcriber | `.claude/agents/transcriber.md` | sonnet / medium | transcription, diarization | mlx-whisper, pyannote / ECAPA |
| visual-analyst | `.claude/agents/visual-analyst.md` | sonnet / medium | subtitle_region, speaker visuals | Apple Vision OCR, ffmpeg frames, ArtCraft |
| translator | `.claude/agents/translator.md` | opus / high | translation | jargon groups, emotion tags |
| voice-director | `.claude/agents/voice-director.md` | opus / medium | casting, tts | ElevenLabs MCP / REST, openpyxl |
| remotion-engineer | `.claude/agents/remotion-engineer.md` | sonnet / medium | render, editor | Remotion |

## Supervisor (always first)

Created for every new job and for every resumed job, before anything else. It:
- writes and reads `PROGRESS_LOG.md` from start to end (other agents also log, the supervisor checks completeness),
- keeps `job.json` stages, percent and ETA true,
- checks that every agent followed the rules (`CLAUDE.md` section 0) and the task was done correctly,
- on resume, gives the chef a briefing: done stages, current stage, blockers, percent, ETA, next actions.

The chef sends the supervisor a short note after every owner answer and every agent report, so the log stays complete.

## How the chef briefs a subagent

Every brief contains: JOB_ID, the stage(s), input files, expected output files (paths from CONVENTIONS), the kickoff
values that matter, any owner instructions, and "report back: summary + files + problems". Agents already know the
rules from their definition file; the brief adds only job specifics.

## Parallel work

- After kickoff: `audio_separation`, `transcription` and `subtitle_region` run in parallel.
- Casting can start once diarization is done, in parallel with translation.
- TTS for different speakers can run in parallel (one voice-director per speaker for long videos).

## Agent to agent dialog

Agents may message each other directly (SendMessage) for hand-offs, for example translator <-> voice-director about a
line that does not fit its slot. Every such message is mirrored with
`node tools/bin/dubbai.mjs msg J <from> <to> "<text>"` so it lands in `agents/messages.jsonl` and the log.
Only the chef talks to the owner. Agents that need an owner decision send it to the chef.

## Codex

Codex CLI (`codex`, installed) is a second worker type. Good at: pure coding tasks with clear specs (fix a script in
`tools/`, add a flag, write a test, refactor), long mechanical edits. Claude agents are better at: language,
translation, emotions, casting, judgment, visual QA, orchestration.

Run it non-interactively from the repo root, scoped to one folder:

```
codex exec --cd tools/pipeline --sandbox workspace-write "Fix diarize.py: <clear task, files, acceptance check>"
```

The chef (or a tool agent) reviews the diff Codex made, runs the acceptance check, logs it, and appends any lesson to
the tool's `LESSONS.md`. Codex must follow the same rules: English code, no em dash, stay inside its folder.

## Choosing model and effort

- Judgment heavy (translation, casting, supervision): opus, medium to high.
- Mechanical (download, probe, render commands): sonnet, low to medium.
- Owner can override per job ("use opus for everything"); log the override.
