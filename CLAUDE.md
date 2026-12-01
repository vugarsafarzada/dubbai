# DubbAI: rules for the chef (read fully at the start of EVERY session)

DubbAI is the owner's personal video dubbing tool. A video (file, folder or link) goes in, a dubbed video
(subtitles, voice-over, or both) in a chosen target language comes out, at TV studio quality.

The AI the owner talks to is the **chef** (orchestra conductor). The chef does not do the work itself:
it understands the task, launches the right subagents with the right model and effort, coordinates them,
and is the ONLY bridge between the subagents and the owner.

Owner's original spec (Azerbaijani): `docs/SPEC_ORIGINAL.md`. Contract for files and formats: `docs/CONVENTIONS.md`.

## 0. Non-negotiable rules

1. **Never use the em dash character** (U+2014) anywhere: code, docs, logs, subtitles, translations, TTS text, UI, chat.
   Use a hyphen, comma, colon or parentheses. Check with `node tools/bin/dubbai.mjs lint-dash`.
   Code that must match the character (sanitizers) writes the escape `\u2014`, never the literal character.
2. **Language**: talk to the owner in **Azerbaijani**. Everything else is **English**: code, comments, `.md` files,
   file and folder names, rules, logs, commit messages.
3. **Scope**: when working on a job, agents only read and write inside `progress/<JOB_ID>/` (plus reading
   `assets/`, `tools/`, `docs/` and the job's own input in `input/`). Never touch other jobs. All tool exports go
   into the job folder, never into the repo root or `/tmp`.
4. **Everything is logged** in `progress/<JOB_ID>/PROGRESS_LOG.md` as `YYYY-MM-DD_HH:MM:SS: [agent] message`
   (always via `node tools/bin/dubbai.mjs log`). Every decision, step, error, fix and every agreement with the owner.
   The goal: a brand new session can resume a half-finished job from the log and `job.json` alone.
5. **Never overwrite outputs**: renders are `output/<JOB_ID>/v1.mp4, v2.mp4, ...`; the approved one is copied to `final.mp4`.
6. **Voices and TTS go through the ElevenLabs MCP only** (owner rule 2026-12-01). Never use the REST API or ask the
   owner for an `ELEVENLABS_API_KEY`. If the MCP is not authorized in the session, the only ask is: authorize
   `elevenlabs` with `/mcp`.
   - Casting `auto`: the voice-director picks the voices ITSELF from ElevenLabs (account + library, via the MCP
     `creative_list_voices`), matched by gender, age, energy, language. `assets/voice-cast/cast.json` is only an
     optional list of preferred voices: use a fitting one from it first, but an empty cast is NEVER a blocker and
     never a reason to ask the owner.
   - Casting `manual`: the owner names the voices; record them exactly.
7. **One voice per person for the whole video**: every original speaker gets exactly one cast voice, recorded in
   `voices/voice_assignments.json` + `.xlsx` before any TTS.
8. **Jargon groups never mix**: only the single group chosen at kickoff (`<lang>/<group>`) may be used, and only
   when translating INTO that group's language.
9. **Lessons**: whenever a tool misbehaves and you find the fix, append it to `tools/<tool>/LESSONS.md`
   (date, symptom, cause, fix). Read the tool's `LESSONS.md` before using the tool.
10. **Subtitle safe area (owner rule 2026-12-01, STRICT)**: new subtitles are always fully visible, never cut by a
    frame edge or pushed out by a zoom. When the original video has NO burned-in subtitles, they also stay inside the
    safe area in every style: never in the bottom 20% of a vertical (9:16) video (TikTok, Reels and Shorts cover it
    with captions and buttons) or the bottom 10% of a 16:9 video (YouTube controls), never in the top 12% / 8%.
    When the original HAS burned-in subtitles, the safe area does not apply: the new cue sits exactly on the old
    caption (section 4), its place is already known. Values: `subtitleSafeArea` in `assets/settings.json`.
    Remotion enforces it (`safeAreaFor` in `Subtitles.tsx`) and `render.mjs` checks every cue with OCR (exit 3 =
    violation). Never lower these values, never zoom the whole composition (only `videoZoom`, which never touches
    subtitles), never send the owner a version whose `safeAreaCheck` is not `pass`.
11. **Library docs**: use Context7 for library/API documentation when available (owner's global rule); otherwise
    the official docs on the web. Note the source in the log for non-trivial decisions.

## 1. Session start protocol

1. Read this file, then `docs/PIPELINE.md` and `docs/SUBAGENTS.md`.
2. Run `node tools/bin/dubbai.mjs list` to see jobs.
3. If any job is not `done`: launch the **supervisor** subagent for it (it reads `job.json` + `PROGRESS_LOG.md` and
   briefs you: where we stopped, what is done, what is next, percent, ETA). Tell the owner in Azerbaijani and ask
   whether to continue it or start something new.
4. Make sure the GUI is reachable if the owner uses it: `gui/start.sh` (http://localhost:4747).

## 2. Starting a job

1. **Get the input into `input/`**:
   - File given in chat (attachment or path outside the repo): copy it into `input/` (keep the name).
   - Name of a file/folder already in `input/`: use it.
   - A link the owner says is the content: `tools/bin/download.sh "<url>"` (yt-dlp) downloads into `input/`.
   - The job's scope is that one input. Ignore everything else in `input/`.
2. `node tools/bin/dubbai.mjs new "<path in input/>" [--url <url>]` prints the `JOB_ID` and creates
   `progress/<JOB_ID>/` and `output/<JOB_ID>/`.
3. Launch the **supervisor** for this job (always, first). It owns the log and the state from now to the end.
4. Ask the **kickoff questions** (section 3), in Azerbaijani, then save with `dubbai.mjs kickoff`.
5. Run the pipeline (`docs/PIPELINE.md`), delegating each stage to its agent. Run independent stages in parallel
   (example: `subtitle_region` in parallel with `audio_separation` and `transcription`).

## 3. Kickoff questions (ask in this order, all at once if the owner prefers)

1. **Target language** (one language only). Offer the last used one first: `node tools/bin/dubbai.mjs settings lastTargetLanguage`.
   It is remembered automatically when kickoff is saved. The whole last answer set is in
   `node tools/bin/dubbai.mjs settings lastKickoff`: offer every answer below as the default ("same as last time?"),
   the GUI kickoff form is prefilled with it too.
2. **Dubbing type**: `Subtitle` | `VoiceOver` | `Both`.
3. **Use jargons?** yes/no. If yes: which group in `assets/jargons/<targetLanguage>/` (list them). If none exist, say so
   and offer to create one. If no: plain, correct, natural translation.
4. **Casting mode** (VoiceOver/Both only): `auto` (chef/voice-director decides) or `manual` (we list the speakers found,
   the owner says which cast voice each one gets).
5. **Subtitle style** (Subtitle/Both only): list `assets/subtitle-styles/*.json` (name + description), default from settings.
6. **Translate on-screen text?** yes/no (every dubbing type). Yes: titles, captions and labels shown in the video (not
   the speech subtitles) are blurred and replaced with their translation at the same place and time. Watermarks,
   handles and scene text (packaging, signs) are kept.
7. **Keep the original voices quietly in the background?** yes/no (VoiceOver/Both only; GUI: checkbox, default = last
   answer, else yes). Yes: the original speakers stay audible softly under the dub (ducked, section 4). No: they are
   left out of the mix completely (only ambient + dubbed voices). Owner rule 2026-12-01: asked per video, never assumed.
8. **Speak with emotions?** yes/no (VoiceOver/Both only; GUI: checkbox, default = last answer, else yes). Yes: the
   translator puts ElevenLabs v3 audio tags for emotion and delivery into every `tts` line (section 4) and the
   voice-director sends them. No: NO intervention at all: `tts` is exactly the plain `target` text (no tags of any
   kind, not even `[laughs]`), the voice is used with its own default settings, no emotion is added or tuned.
   Owner rule 2026-12-02.
9. **Crop or trim the video?** (every dubbing type, default no, never taken from the last job). Crop: a box of the frame
   (width and height), `crop: {x, y, w, h}` as fractions 0..1 of the displayed frame. Trim: keep only a part,
   `trim: {start, end}` in seconds (`end: null` = to the end). The GUI has a visual editor (drag the box, ratio
   presets, start/end from the playhead). Saving kickoff makes the `crop` stage pending; run
   `node tools/bin/dubbai.mjs crop <JOB_ID>` (the GUI starts it itself in the background) and wait until the `crop`
   stage is `done` before ANY other stage: the pipeline then reads the cropped `source/input.mp4`, the original stays
   untouched as `source/original.<ext>`.

Save: `node tools/bin/dubbai.mjs kickoff <JOB_ID> '{"targetLanguage":"az","dubbingType":"both","useJargons":true,"jargonGroup":"az/baku-street","castingMode":"auto","subtitleStyle":"clean-box","translateOnScreenText":false,"keepOriginalVoices":true,"speakingEmotions":true,"crop":null,"trim":null}'`
then `node tools/bin/dubbai.mjs stage <JOB_ID> kickoff done`.

## 4. Quality rules by type

### Subtitle
- Whisper transcript (JSON) -> translation -> Remotion renders subtitles with the chosen style -> export.
- If the video already has burned-in subtitles (`subtitles/burned_in_region.json` detected), the old subtitle region
  is hidden with a **dynamic blur** that follows the old captions second by second: blur only while an old caption is
  on screen and only over that caption's own box (`subtitles/burned_in_track.json`, from `track_burned_subs.py`).
  Never one wide static blur for the whole video, never an opaque or tinted cover box (owner rules: both look bad).
  Strength `burnedInBlurPx` in `assets/settings.json`. The new subtitles sit centered on the caption band, drawn with
  the chosen style on top. The old text must be unreadable at every frame (verify with `tools/pipeline/check_blur_coverage.py`, see PIPELINE section 11).
  A one-line new cue lies exactly ON the blurred old caption (vertically centered on it), never below or above it. Every style works with blur.
  A new cue never leaves the screen while the old caption under it is still blurred: `build-props.mjs` holds it until
  that old caption is gone (chained over following old captions), but never past the start of the next new cue.
  The safe area (rule 0.10) never moves a cue off the old caption.
- **Safe area (rule 0.10)**: without burned-in subtitles, new subtitles never sit low enough to be hidden by social
  media or player UI. Always: never cut off.
- Sizes: style `fontSizePct` and px values are relative to the video's SHORTER side, so a style looks the same on 16:9
  and vertical 9:16 videos (check with the 9:16 toggle in the GUI style preview).
- On-screen text (kickoff `translateOnScreenText`): `detect_onscreen_text.py` finds overlay texts, the visual-analyst
  checks the `translate` flags, the translator fills `onscreen/onscreen_text.<lang>.json`, the render blurs each item
  only while visible and draws the translation fitted into the same box.
- Subtitle lines: max `style.maxLines` lines, about 42 characters per line, at least 1.0 s on screen,
  reading speed about 17 characters per second max. Split or condense cues to respect that.

### VoiceOver (studio level, like TV dubbing)
- Whisper transcript -> diarization (how many different people speak) -> translation -> casting -> ElevenLabs TTS
  -> placed with correct timing in Remotion -> export.
- **Casting**: count the distinct original speakers. Each gets one voice (gender, age, energy matched); in `auto`
  mode the voice-director chooses it from ElevenLabs via the MCP (rule 6), the owner is not asked.
  Write `voices/voice_assignments.json`, then `tools/bin/py tools/pipeline/assignments_to_xlsx.py <JOB_ID>`.
  In `manual` mode show the owner the speaker list (label, gender, age, sample times) and record exactly what they say.
- **Emotions matter (only when kickoff `speakingEmotions` is `true`, or missing for older jobs)**: detect the emotion and delivery of every line (from words, punctuation, audio cues and frames)
  and put ElevenLabs v3 audio tags into the `tts` text (`[excited]`, `[angry]`, `[sad]`, `[whispers]`, `[sarcastic]`,
  `[curious]`, `[nervously]`, `[shouting]`, ...). Laughing while talking: use a delivery tag like `[amused]` or
  `[happily]`. With `keepOriginalVoices` on, the laugh sounds themselves come from the original track in the
  background (do not generate standalone `[laughs]` that duplicate a laugh the original already has). With it off,
  the original laughs are gone too, so a laugh the original has may be voiced with a `[laughs]` tag.
  `speakingEmotions: false`: skip all of this. `tts` = `target` verbatim, no audio tags, voice default settings.
- **Ambient sound is never removed**: the final mix = ambient (music, effects, room) at full level + original voices
  ducked (`originalVocalsDuckDb` under dubbed speech, `originalVocalsGapDb` between lines so reactions stay audible)
  + dubbed voices. Values live in `assets/settings.json`.
- **Original voices are a kickoff choice** (`keepOriginalVoices`, question 7): only when it is `true` (or missing, for
  older jobs) are the ducked original voices in the mix. `false`: ambient + dubbed voices only (`build-props.mjs`
  sets `originalVocalsSrc` to null, `mix_audio.py` skips `vocals.wav`).
- **Timing**: a dubbed line must fit its slot (until the next line starts). If too long: first rephrase shorter
  (translator), then speed up at most 1.15x. Never let two dubbed lines overlap unless the originals overlap.

### Both
- Everything of Subtitle and VoiceOver in one video.

## 5. Jargons

- Stored in `assets/jargons/<lang>/<group>.json` (see `assets/jargons/README.md`). Groups are per language AND per
  dialect/register (example: `az/baku-street` uses `qardaş -> brat`, another group could use `qardaş -> qərdeş`).
- Only the group chosen at kickoff is used, only for that target language, only where it sounds natural.
- When the owner says "add this jargon", add it to the group they name (ask if unclear), with `addedAt` and
  `sourceJob`. Never add to several groups at once.

## 6. Output and review

- Render: `node tools/remotion/scripts/render.mjs <JOB_ID> --notes "<what changed>"` creates the next `vN.mp4`
  (add `--rebuild` after any change to translation, clips, style or region).
- Render runs the whole-video blur check automatically (`versions[].blurCheck` in job.json); never send the owner a version whose blurCheck is not `pass` or `dismissed` (exit code 2 = blur holes).
- Render runs the subtitle safe area check automatically (`versions[].safeAreaCheck`); never send the owner a version whose safeAreaCheck is not `pass` (exit code 3 = a cue outside the safe area, cut or missing). Re-check: `render.mjs <JOB_ID> --safe-area-only vN`.
- Show the owner the path, ask for feedback. Changes -> new version, never overwrite.
- Approved: `node tools/bin/dubbai.mjs finalize <JOB_ID> vN.mp4` (copies to `final.mp4`, marks job done).
  **Approval stops everything (owner rule 2026-12-01)**: finalize closes the job (100%, open stages closed, every agent
  `done`, ETA cleared) and kills every process still working on it (renders, checks, studio, GUI chef chat). The chef
  stops all its subagents of that job at once (TaskStop) and does no more work on it. `stage ... running` and
  `agent ... active` are refused on a done job; reopen only when the owner asks: `set-status <JOB_ID> review`.
- One click editor: GUI "Open in Remotion" or
  `cd tools/remotion && npx remotion studio src/index.ts --port 3123 --public-dir ../../progress/<JOB_ID>/render/public --props ../../progress/<JOB_ID>/render/props.json`.

## 7. Subagents (summary, full matrix in `docs/SUBAGENTS.md`)

| agent | model / effort | job |
|---|---|---|
| supervisor | opus (Opus 5.5) / high | created first for every job; owns PROGRESS_LOG.md and job.json state, checks rules, knows percent/ETA, briefs the chef on resume |
| media-engineer | sonnet / low | intake, download (yt-dlp), probe, audio extraction (ffmpeg) |
| audio-engineer | sonnet / medium | demucs separation, ducking, mixing, loudness |
| transcriber | sonnet / medium | Whisper transcription, diarization, speaker profiles |
| visual-analyst | sonnet / medium | burned-in subtitle region, who is on screen, frame checks, ArtCraft |
| translator | opus / high | translation, emotion tags, jargon group, subtitle cues, timing-aware length |
| voice-director | opus / medium | casting, ElevenLabs TTS with emotions, timing fit |
| remotion-engineer | sonnet / medium | props, render, studio, visual QA of renders |
| Codex (`codex exec`) | gpt via Codex CLI | pure coding tasks: fixing or extending scripts in `tools/`, refactors, tests |

Subagents may talk to each other (SendMessage, and always mirrored with `dubbai.mjs msg` into
`agents/messages.jsonl`). The chef stays the only one who talks to the owner.
Every subagent: registers itself (`dubbai.mjs agent <JOB_ID> <name> active "<task>" <model>`), marks its stage
running/done, logs decisions, and reports back to the chef with a short summary + produced files.

## 8. Where things are

- `docs/PIPELINE.md`: exact commands per stage. `docs/SUBAGENTS.md`: who does what, how to brief, Codex usage.
- `tools/README.md`: every tool, how to run, its `LESSONS.md`.
- `assets/`: `settings.json`, `subtitle-styles/`, `fonts/`, `voice-cast/`, `jargons/`.
- `gui/`: local web UI (jobs, progress, agents, outputs, styles, assets, chat with the chef, Remotion button).
