# DubbAI Conventions (the contract)

Every agent, script and the GUI follow this file. If you change a format here, update every consumer
(`tools/bin/dubbai.mjs`, `gui/`, `tools/remotion/`, `.claude/agents/*`).

Hard rule: never use the em dash character (U+2014) anywhere: code, docs, subtitles, translations, logs, UI.
Use a plain hyphen, comma, colon or parentheses instead. `tools/bin/dubbai.mjs lint-dash` checks for it.

## 1. Root layout

```
DubbAI/
  CLAUDE.md            Rules for the chef (orchestrator). Read first, every session.
  AGENTS.md            Same rules for Codex and other AIs (points to CLAUDE.md).
  docs/                Pipeline, kickoff, conventions, subagent matrix.
  .claude/agents/      Subagent definitions (supervisor + one per tool/domain).
  input/               Raw content the user gives. One file (or folder) per job.
  progress/<JOB_ID>/   All work files of one job. Agents never look outside their job folder.
  output/<JOB_ID>/     Rendered results: v1.mp4, v2.mp4, ..., final.mp4.
  tools/               Installed tools, wrappers, usage rules, LESSONS.md per tool.
  assets/              Reusable things: settings, subtitle styles, fonts, voice cast, jargons.
  gui/                 Local web UI (http://localhost:4747).
```

## 2. Job ID

`JOB_ID = <YYYY-MM-DD>-<HH-MM>_<input-name>`

- Date and time are local time of job creation.
- `<input-name>` is the input file name without extension, lower-cased, spaces and unsafe characters
  replaced by `-`, collapsed, max 60 chars. Example: input `My Clip (1).mp4` at 2026-11-30 14:30
  gives `2026-11-30-14-30_my-clip-1`.
- The same JOB_ID is used for `progress/<JOB_ID>/` and `output/<JOB_ID>/`.
- Create jobs only with `node tools/bin/dubbai.mjs new <input>` so naming is always identical.

## 3. progress/<JOB_ID>/ layout

```
job.json                 Machine state (schema below). Single source of truth for GUI and resume.
PROGRESS_LOG.md          Human readable log. Every decision, step, user agreement.
source/                  input.<ext> (symlink to input/...), probe.json (ffprobe output); with crop/trim:
                         input.mp4 (cropped copy), original.<ext> (symlink to input/...), crop_applied.json
audio/                   original.wav, vocals.wav, ambient.wav (demucs), dub_mix.wav (optional)
transcript/              whisper.raw.json, segments.json, speakers.json
translation/             translation.<lang>.json
subtitles/               burned_in_region.json, burned_in_track.json, frames/ (sampled frames for OCR)
onscreen/                onscreen_text.json (detected overlay texts), onscreen_text.<lang>.json (with translations)
voices/                  voice_assignments.json, voice_assignments.xlsx, tts/<segment_id>.(mp3|wav|m4a)
render/                  props.json, public/ (symlinks to whole FOLDERS: video, audio, tts, fonts; Remotion rejects file symlinks), renders/
agents/                  messages.jsonl (agent to agent dialog), <agent>.md scratch notes
chat/                    chat.jsonl (GUI chat with the chef)
tmp/                     Throwaway files of tools.
```

Tool exports always go into the job folder, never into the repo root or `/tmp`.

## 4. PROGRESS_LOG.md format

One line per entry, append only:

```
YYYY-MM-DD_HH:MM:SS: [agent] message
```

Example: `2026-11-30_14:32:05: [supervisor] Kickoff done: target=az, type=both, jargons=on(az/baku-street), casting=auto`

Always write through `node tools/bin/dubbai.mjs log <JOB_ID> <agent> "<message>"`.
Log: every step start/finish, every decision and why, every user answer, every error and fix,
every file produced. A fresh session must be able to resume from this log plus `job.json` alone.

## 5. job.json schema

```json
{
  "id": "2026-11-30-14-30_my-clip-1",
  "inputName": "My Clip (1).mp4",
  "inputPath": "input/My Clip (1).mp4",
  "source": { "type": "file", "url": null },
  "createdAt": "2026-11-30T14:30:00.000Z",
  "updatedAt": "2026-11-30T14:35:00.000Z",
  "status": "kickoff",
  "kickoff": {
    "targetLanguage": null,
    "dubbingType": null,
    "useJargons": null,
    "jargonGroup": null,
    "castingMode": null,
    "subtitleStyle": null,
    "translateOnScreenText": null,
    "keepOriginalVoices": null,
    "speakingEmotions": null,
    "crop": null,
    "trim": null
  },
  "stages": [
    { "key": "intake", "title": "Intake", "weight": 5, "status": "done",
      "agent": "media-engineer", "startedAt": "...", "finishedAt": "...", "note": "" }
  ],
  "progress": { "percent": 5, "currentStage": "kickoff", "eta": null },
  "agents": [
    { "name": "supervisor", "model": "opus", "status": "active", "task": "Tracking job", "updatedAt": "..." }
  ],
  "versions": [ { "file": "v1.mp4", "createdAt": "...", "notes": "first render" } ],
  "final": null,
  "outputDir": "output/2026-11-30-14-30_my-clip-1"
}
```

- `status`: `kickoff | running | waiting_user | review | done | failed | paused`
- `kickoff.dubbingType`: `subtitle | voiceover | both`
- `kickoff.castingMode`: `auto | manual` (only for voiceover/both, else null)
- `kickoff.subtitleStyleOverrides`: optional object deep-merged over the chosen style by `build-props.mjs` for this job only (example `{"position":{"marginPct":26.5}}`; `marginPct` is a % of video HEIGHT). Never edit the shared style file for one job.
- `kickoff.translateOnScreenText`: `true | false`; true adds the `onscreen_text` stage (false skips it)
- `kickoff.keepOriginalVoices`: `true | false` (voiceover/both, null for subtitle); true = original speakers stay
  quietly under the dub (ducked), false = left out of the mix (ambient + dub only). Missing/null in a voice job = true
  (behavior of jobs from before the question existed)
- `kickoff.speakingEmotions`: `true | false` (voiceover/both, null for subtitle). true = `tts` carries ElevenLabs v3
  audio tags for emotion/delivery; false = `tts` is exactly `target` (no tags at all), voice default settings, no
  emotion intervention. Missing/null in a voice job = true (behavior of older jobs)
- `kickoff.crop`: `{x, y, w, h}` fractions (0..1) of the displayed frame (rotation applied) or null (whole frame).
  `kickoff.trim`: `{start, end}` seconds of the original (`end` null = to the end) or null. Both are per video: never
  copied into `settings.lastKickoff`. When either is set, `dubbai.mjs crop` writes `source/input.mp4` (libx264 crf 16,
  aac 320k, even pixel box), keeps the original symlink as `source/original.<ext>`, records `source/crop_applied.json`
  and re-runs `extract_audio.py` (new `probe.json` and working audio). Both null again: `input.<ext>` is the original
  symlink again.
- `kickoff.jargonGroup`: `<lang>/<group>` like `az/baku-street`, null when `useJargons` is false
- stage `status`: `pending | running | done | skipped | failed | waiting_user`
- agent `status`: `active | idle | done | failed`
- `progress.percent` = sum(weight of done or skipped stages) / sum(weight of all stages) * 100, rounded.
  `dubbai.mjs` recomputes it on every write. Skipped stages count as done.

### Stages (key, weight, applies to)

| key | weight | applies to | owner agent |
|---|---|---|---|
| intake | 5 | all | media-engineer |
| kickoff | 5 | all | chef |
| crop | 3 | when kickoff.crop or kickoff.trim | media-engineer (`dubbai.mjs crop`, GUI runs it in the background) |
| audio_separation | 10 | all | audio-engineer |
| transcription | 10 | all | transcriber |
| diarization | 10 | all | transcriber |
| translation | 15 | all | translator |
| subtitle_region | 5 | subtitle, both | visual-analyst |
| onscreen_text | 5 | when kickoff.translateOnScreenText | visual-analyst, translator |
| casting | 5 | voiceover, both | voice-director |
| tts | 15 | voiceover, both | voice-director |
| mix | 5 | voiceover, both | audio-engineer |
| render | 10 | all | remotion-engineer |
| review | 5 | all | chef |

When the dubbing type is known, stages that do not apply are set to `skipped` (`dubbai.mjs kickoff` does this).

## 6. Data files

`transcript/segments.json`
```json
{ "language": "en", "segments": [
  { "id": "s0001", "start": 1.20, "end": 3.85, "speaker": "SPK1", "text": "Hey brother!",
    "emotion": "happy", "words": [ { "w": "Hey", "start": 1.2, "end": 1.4 } ] } ] }
```

`transcript/speakers.json`
```json
{ "speakers": [ { "id": "SPK1", "label": "Young man in red jacket", "gender": "male",
  "ageRange": "20-30", "totalSeconds": 42.1, "sampleSegments": ["s0001", "s0007"] } ] }
```

`translation/translation.<lang>.json`
```json
{ "sourceLanguage": "en", "targetLanguage": "az", "jargonGroup": "az/baku-street",
  "segments": [ { "id": "s0001", "start": 1.20, "end": 3.85, "speaker": "SPK1",
    "source": "Hey brother!", "target": "Salam brat!", "subtitle": "Salam brat!",
    "tts": "[excited] Salam brat!", "emotion": "happy", "jargonUsed": ["brat"] } ] }
```

Extra subtitle cues (translator, decided 2026-11-30): `segments` may hold entries that are not 1:1 with
`transcript/segments.json`. Every entry needs a unique `id`, `start` < `end`, and no overlap with its neighbours;
consumers sort by `start`, so array order does not matter.
- **Split cue**: one transcript segment shown as several timed cues (for example to match burned-in captions).
  Ids are the segment id plus a letter (`s0001a`, `s0001b`), `source` is that part's slice of the transcript text,
  `speaker` and `emotion` stay those of the segment, `tts` holds that part's text.
- **Non-speech cue** (subtitle only): sound labels the original captions showed (`*giggle*`, `*laughing*`).
  Ids `x0001`, `x0002`, ...; `speaker: null`, `emotion: null`, `target: ""`, `tts: ""`, `source` = the original
  caption text, `subtitle` = the label in the target language. Times come from `subtitles/burned_in_track.json`.
- `build-props.mjs` renders both kinds as-is (cue text = `subtitle`). Limitation: in `voiceover`/`both` mode,
  `tools/elevenlabs/tts.mjs` stops on `speaker: null` and `build-props.mjs` expects a TTS clip for every entry, so
  non-speech cues are for `subtitle` jobs until those tools skip `speaker: null` entries.

`subtitles/burned_in_region.json`
```json
{ "detected": true, "confidence": 0.92,
  "region": { "x": 0.08, "y": 0.80, "w": 0.84, "h": 0.14 },
  "framesChecked": 60, "framesWithText": 41 }
```
Region values are normalized 0..1 relative to video width/height.

`subtitles/burned_in_track.json` (from `track_burned_subs.py`, drives the dynamic blur)
```json
{ "fps": 10, "band": { "y0": 0.59, "y1": 0.84 },
  "cues": [ { "start": 13.20, "end": 14.20, "box": { "x": 0.229, "y": 0.682, "w": 0.542, "h": 0.076 },
    "text": "TERRIFYING", "samples": 10 } ] }
```
One cue per old caption (consecutive samples with the same text). Boxes normalized, padded; gaps shorter than
0.5 s between cues are bridged so the blur never flickers off between words.

`onscreen/onscreen_text.<lang>.json` (from `detect_onscreen_text.py`, `target` added by the translator)
```json
{ "fps": 4, "items": [ { "id": "t001", "start": 0.0, "end": 12.4, "box": { "x": 0.24, "y": 0.15, "w": 0.52, "h": 0.04 },
  "lines": 1, "align": "center", "color": "#ffffff", "kind": "title", "translate": true,
  "source": "This was peak British comedy", "target": "Bu, Britaniya komediyasının zirvəsi idi" } ] }
```
`kind`: `title | caption | label | watermark | scene`. Only `translate: true` items with a non-empty `target` are rendered.

`voices/voice_assignments.json` (the .xlsx is the user-facing mirror, generated by `tools/bin/py tools/pipeline/assignments_to_xlsx.py <JOB_ID>`)
```json
{ "mode": "auto", "assignments": [
  { "speaker": "SPK1", "label": "Young man in red jacket", "gender": "male", "ageRange": "20-30",
    "voiceId": "<elevenlabs voice_id>", "voiceName": "Murad", "reason": "young energetic male", "confirmedByUser": false } ] }
```

`render/props.json` is the input props of the Remotion composition `DubbedVideo`
(full contract in `tools/remotion/README.md`; includes `language` for correct casing like Azerbaijani i/İ, and
`fontSrc` for local fonts). Rebuild it after any change to translation, clips, style or region:
`node tools/remotion/scripts/render.mjs <JOB_ID> --rebuild`.

## 7. Output versions

- Each render goes to `output/<JOB_ID>/vN.mp4` (N = next free number). Never overwrite a version.
- When the user approves a version: copy it to `output/<JOB_ID>/final.mp4` and set `job.final`.
- Register every version with `node tools/bin/dubbai.mjs version <JOB_ID> <file> "<notes>"`.

## 8. Agent dialog

Agents talk to each other with SendMessage when they run in the same session and also append to
`progress/<JOB_ID>/agents/messages.jsonl` so the dialog survives sessions:

```json
{"ts":"2026-11-30T14:40:00Z","from":"translator","to":"voice-director","text":"Segment s0012 is long, shortened target to fit 2.1s"}
```

Use `node tools/bin/dubbai.mjs msg <JOB_ID> <from> <to> "<text>"`.

## 9. assets/

```
assets/settings.json                  { lastTargetLanguage, defaultSubtitleStyle, originalVocalsDuckDb, ... }
(assets/ content is private and git-ignored; defaults live in templates/assets/ and are copied by tools/bin/init.sh)
assets/subtitle-styles/<id>.json      Subtitle style definitions (schema in assets/subtitle-styles/README.md)
assets/fonts/                         Local font files (.ttf/.otf/.woff2) usable by styles
assets/voice-cast/cast.json           Optional preferred ElevenLabs voices (auto casting may pick others via the MCP)
assets/jargons/<lang>/<group>.json    Jargon dictionaries, one group per file, never mixed
```
