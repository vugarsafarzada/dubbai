# DubbAI GUI

Local web UI for DubbAI. Zero npm dependencies, no build step (Node 24, plain HTML/CSS/JS).

## Start

```
node gui/server.mjs      # or: ./gui/start.sh
```

Open http://localhost:4747 (port = `guiPort` in `assets/settings.json`, override with `DUBBAI_GUI_PORT`).
The server binds to 127.0.0.1 only.

## What it does

- Sidebar: all jobs from `progress/*/job.json` with status and progress. Unfinished jobs have an orange edge and a "continue" tag.
- New job: upload a video (saved to `input/`, never overwrites, adds `-2`, `-3`...), download a URL with `yt-dlp`, or pick a file
  already in `input/`. A pasted link shows a preview right away (YouTube: embedded player; other sites: thumbnail or
  direct stream, plus title, channel, duration, size) from `yt-dlp -J`, nothing is downloaded until "Download". The job is created with `node tools/bin/dubbai.mjs new <path> [--url <url>]`.
- Kickoff crop / trim editor: the original video with a draggable crop box (Free, 9:16, 16:9, 1:1, 4:5) and start/end
  inputs. After saving, the server runs `dubbai.mjs crop <id>` in the background (`progress/<id>/tmp/crop.log`).
- Job view: kickoff form (saved with `dubbai.mjs kickoff` + `dubbai.mjs stage <id> kickoff done`), progress, ETA, stages, agents,
  live `PROGRESS_LOG.md`, agent dialog (`agents/messages.jsonl`), voice assignments, outputs with an inline player and
  "Approve as final" (`dubbai.mjs finalize`), "Open in Remotion" (Remotion Studio on `remotionStudioPort`).
- Chef chat: only inside the job screen, one conversation per job (session in `progress/<id>/chat/session.json`,
  history in `chat/chat.jsonl`). Runs `claude -p ... --output-format stream-json` in the project root with
  `--permission-mode <chefPermissionMode>` (default `bypassPermissions`) and `--resume <session>`.
- Subtitle styles: edit every field with a live 16:9 preview and a fake burned-in subtitle toggle. `canCoverBurnedIn` is derived
  (background on and opacity >= 0.95).
- Assets: voice cast editor (`assets/voice-cast/cast.json`) and jargon groups (`assets/jargons/<lang>/<group>.json`).

The GUI never writes `job.json` itself; every job change goes through `tools/bin/dubbai.mjs`.

## API

| method | path | purpose |
|---|---|---|
| GET | /api/jobs | job summaries |
| POST | /api/jobs `{path, url?}` | create job via `dubbai.mjs new` |
| GET | /api/jobs/:id | job.json + log tail + messages + voice assignments + outputs |
| POST | /api/jobs/:id/kickoff | save kickoff answers |
| POST | /api/jobs/:id/finalize `{file}` | approve a version as final; stops the job chef chat, studio and all job processes |
| GET | /api/inputs | files in `input/` |
| POST | /api/upload (raw body, `X-Filename` header) | stream a file into `input/` |
| POST | /api/download `{url}` | yt-dlp download, answers as an event stream |
| GET | /api/link-preview?url= | yt-dlp metadata for the preview card (`title, uploader, duration, thumbnail, width, height, site, embed, stream`), cached 10 min |
| GET | /api/chat?job=:id | chat history and running state |
| POST | /api/chat `{jobId?, message}` | send to the chef, answers as an event stream (`start`, `text`, `tool`, `error`, `done`) |
| POST | /api/chat/stop, /api/chat/reset | stop the running answer, forget the Claude session |
| GET/PUT/DELETE | /api/styles, /api/styles/:id | subtitle styles |
| GET | /api/fonts | curated Google Fonts + files in `assets/fonts/` |
| GET | /api/jargons, PUT /api/jargons/:lang/:group | jargon dictionaries |
| GET/PUT | /api/cast | voice cast |
| GET/POST | /api/remotion `{jobId}`, POST /api/remotion/stop | Remotion Studio |
| GET | /media/<output, progress, input or assets path> | file serving with HTTP Range support (`?download=1` to download) |

Write requests must send the header `X-DubbAI: 1` (CSRF guard). Paths are checked to stay inside the project root.

## Design rules (owner)

- Never use gradient backgrounds anywhere in the GUI (no `linear-gradient`, `radial-gradient`,
  `conic-gradient`). Flat colors only. Check: `grep -rn "gradient(" gui/public` must find nothing.
- All colors come from the tokens in `:root` of `gui/public/style.css`. When the owner gives a new palette,
  change the tokens (and the favicon in `index.html`), not individual rules.
