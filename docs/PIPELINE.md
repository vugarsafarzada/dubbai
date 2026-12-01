# DubbAI pipeline (exact steps per stage)

All commands run from the repo root. `J` = the JOB_ID. `dubbai` = `node tools/bin/dubbai.mjs`.
`py` = `tools/bin/py` (venv Python with model caches inside `tools/cache/`).

Each stage owner, at start: `dubbai agent J <agent> active "<task>" <model>` + `dubbai stage J <key> running`.
At end: `dubbai stage J <key> done "<one line result>"` + `dubbai agent J <agent> done` + report to the chef.
On failure: `dubbai stage J <key> failed "<reason>"`, log the error, try the fix from `tools/<tool>/LESSONS.md`,
report to the chef. Waiting for the owner: `dubbai stage J <key> waiting_user "<question>"`.

```
intake -> kickoff -> [crop] -> ┬ audio_separation ┐
                               ├ transcription ───┼-> diarization -> translation ┬-> casting -> tts -> mix ┬-> render -> review
                               └ subtitle_region ─┘                               └───────────────────────┘
```
(`crop` only when kickoff `crop` or `trim` is set; `subtitle_region` only for subtitle/both; `casting`, `tts`, `mix` only for voiceover/both; `onscreen_text` only when
kickoff `translateOnScreenText` is true.)

## 1. intake (media-engineer)
- Link: `tools/bin/download.sh "<url>"` prints the downloaded path inside `input/`.
- `dubbai new "<input path>" [--url <url>]` -> J. Launch the supervisor for J.
- `py tools/pipeline/extract_audio.py J` -> `source/probe.json`, `audio/original.wav`, `audio/original_16k_mono.wav`.
- Log duration, resolution, fps, audio channels, language guess if obvious.

## 2. kickoff (chef)
- Questions in `CLAUDE.md` section 3. Save with `dubbai kickoff J '<json>'`, then `dubbai stage J kickoff done`.
- Supervisor writes an ETA estimate: `dubbai eta J "about 25 min"` (rule of thumb: 1.5x video length for subtitle,
  3x for voiceover, plus owner wait time).

## 2b. crop (media-engineer, only when kickoff `crop` or `trim` is set)
- `dubbai crop J` -> cropped/trimmed `source/input.mp4`, original kept as `source/original.<ext>`, new `probe.json`
  and working audio (`extract_audio.py` runs inside). The GUI starts it itself after saving the kickoff
  (log: `progress/J/tmp/crop.log`); then only wait while the `crop` stage is `running`.
- Every other stage waits for `crop` to be `done` (or `skipped`). Changed crop/trim after later stages ran: the
  command logs which stages must be re-run.

## 3. audio_separation (audio-engineer)
- `py tools/pipeline/separate.py J` -> `audio/vocals.wav`, `audio/ambient.wav` (demucs htdemucs).
- Listen-check by stats: ambient must not be silent if the video has music/effects; log RMS of both stems.

## 4. transcription (transcriber)
- `py tools/pipeline/transcribe.py J [--language xx]` -> `transcript/whisper.raw.json`, `transcript/segments.json`.
- Read the transcript once fully; fix obvious mishearings using context (log each fix).

## 5. diarization (transcriber)
- `py tools/pipeline/diarize.py J [--num-speakers N]` -> `speaker` filled in segments, `transcript/speakers.json`,
  `transcript/speaker_samples/SPKn.wav`.
- Fill `label`, `gender`, `ageRange` for each speaker: ask the visual-analyst to grab frames at the speaker's sample
  segments (`ffmpeg -ss <t> -i source/input.* -frames:v 1 tmp/spk1_a.png`) and describe who is talking.
- Sanity-check: same person must keep the same id through the video. Merge/split clusters if wrong (log it).
- diarize.py may split segments and renumber segment ids: it must always run BEFORE translation, never after.
- Emotion per segment: transcriber writes a first guess into `segments[].emotion` (from text, punctuation, loudness).

## 6. subtitle_region (visual-analyst, subtitle/both only, parallel with 3 to 5)
- `py tools/pipeline/detect_burned_subs.py J` -> `subtitles/burned_in_region.json`.
- If detected: `py tools/pipeline/track_burned_subs.py J` -> `subtitles/burned_in_track.json` (each old caption's
  start/end and tight box, sampled at 10 fps; short gaps bridged so no word leaks). The render blurs only these boxes,
  only while they are visible.
- Then `py tools/pipeline/tighten_text_boxes.py J` (shrinks each track box to the letters; re-run after 6b too).
  `build-props` warns when the track or an on-screen item is not tightened.
- Look at 2 to 3 frames in `subtitles/frames/` to confirm the band contains every old subtitle line (one and two line
  cues), and draw 2 track boxes on frames (ffmpeg drawbox) to confirm they fit the words.

## 6b. onscreen_text (visual-analyst + translator, only if kickoff `translateOnScreenText` is true)
- `py tools/pipeline/detect_onscreen_text.py J` -> `onscreen/onscreen_text.json`: overlay texts (titles, captions,
  labels) with time range, box, lines, align, color, `kind` and a default `translate` flag. Speech subtitles are
  excluded (they are handled by `burned_in_track.json`); watermarks/handles and scene text default to `translate: false`.
- visual-analyst: look at 1 frame per `translate: true` item (ffmpeg drawbox) and fix wrong flags or boxes; log it.
- After the visual-analyst check (and again whenever a box changes): `py tools/pipeline/tighten_text_boxes.py J`.
  It shrinks every blur box to the letters (OCR line boxes are about twice as tall as the text; owner: the blur must
  not cover empty background). Burned-in track `box` is tightened (`ocrBox` keeps the original), on-screen items get
  `blurBox` in every `onscreen_text*.json` (`box` stays the text area for the translation). Idempotent.
- translator: write `onscreen/onscreen_text.<lang>.json` = the same items plus `target` (short, fits the box; keep the
  line count; same tone; no em dash). Items with `translate: false` keep `target: ""`.
- The render blurs each translated item's box only while it is visible and draws `target` fitted into that box.

## 7. translation (translator)
- Input: `transcript/segments.json`, `transcript/speakers.json`, kickoff, jargon group file (only if `useJargons`).
- Output: `translation/translation.<lang>.json` (schema in CONVENTIONS): per segment `target` (natural translation),
  `subtitle` (cue text respecting line rules), `tts` (target + ElevenLabs v3 emotion tags when kickoff `speakingEmotions` is true; exactly `target`, no tags,
  when it is false), `emotion`, `jargonUsed`.
- Length budget: spoken target should take about the same time as the original segment (target syllables per second
  close to the original). Mark tight segments with `"tight": true`.
- Keep names, brands, numbers correct. Never use the em dash.
- Log: the jargon group used, notable choices, every place a jargon was applied.

## 8. casting (voice-director, voiceover/both)
- Voices come from ElevenLabs through the MCP only (`creative_list_voices`, filters `languages`, `gender`, `age`).
  `assets/voice-cast/cast.json` is an optional preferred list: check it first, use a fitting voice from it.
- `auto`: the voice-director chooses ITSELF a distinct voice per speaker (gender, age, energy, role, good in the
  target language), from cast.json or from the ElevenLabs account/library. An empty cast.json is never a blocker and
  never a question for the owner. `manual`: chef asks the owner with the speaker list, records the answers exactly
  (`confirmedByUser: true`).
- Write `voices/voice_assignments.json`, then `py tools/pipeline/assignments_to_xlsx.py J` -> `.xlsx`.
- Log every assignment and why.

## 9. tts (voice-director)
- ElevenLabs MCP only (`creative_generate_speech`, see `tools/elevenlabs/README.md`). Never the REST API, never ask
  for an API key. MCP not authorized: stage `waiting_user`, ask the owner to authorize `elevenlabs` with `/mcp`.
- One clip per segment: `voices/tts/<segment id>.mp3`, model from `assets/settings.json` (`eleven_v3` for audio tags),
  voice from the assignment of the segment's speaker. Same voice settings for one speaker through the whole video.
- Kickoff `speakingEmotions: false`: send plain text only (strip any `[...]` tag), voice default settings, no emotion
  tuning, no regeneration for "wrong emotion".
- Check each clip's duration against its slot: `py tools/pipeline/mix_audio.py J fit`. Too long: ask the translator
  for a shorter line and regenerate; small overflow: atempo up to 1.15.
- Log every regeneration and why.

## 10. mix (audio-engineer, voiceover/both)
- `py tools/pipeline/mix_audio.py J` -> `audio/dub_mix.wav` (preview and fallback). Remotion does the final mix with
  the same rules (ambient full, original vocals ducked, dub clips on top). Kickoff `keepOriginalVoices: false`:
  original vocals left out entirely in both mixes (ambient + dub clips only).
- Check: no clipping (peak < -1 dBFS), dub voice clearly above the original voices, ambient still present.

## 11. render (remotion-engineer)
- `node tools/remotion/scripts/build-props.mjs J` -> `render/props.json` (+ media symlinks in `render/public/`).
  `burned_in_track.json` becomes `blurTrack` (per-cue blur boxes over time; static `blurRegion` is only a fallback).
- `node tools/remotion/scripts/render.mjs J --notes "<notes>"` -> `output/J/vN.mp4` (registered as version).
- QA: extract 3 frames during cues and look at them (text, letters like ə ş ğ ı, blur hides the old captions also
  in gaps between cues: OCR a gap frame, no old text must be readable), check audio streams.
- Blur coverage QA runs AUTOMATICALLY at the end of `render.mjs` (subtitle/both with a blur): blur-only pass (muted, scale 1,
  crf 28; scale 0.5 missed the known shirt-print hits, do not lower it) -> `render/qa/blur_only_vN.mp4`, OCR check ->
  `render/qa/blur_check_vN.json` {status pass|holes|dismissed|error|skipped, holes[], checkedAt} and `versions[].blurCheck` in job.json.
  Holes: loud warning, exit code 2, log "vN NOT READY for owner: blur holes ...", vN.mp4 stays. Fix the track and render a new version,
  or after LOOKING at the frame dismiss a false hit (scene text): `render.mjs J --check-only vN --dismiss "8.0-8.25:shirt print"`
  (no re-render of the video; reuses `blur_only_vN.mp4`, add `--rerender` to redo it; dismissals are kept). `--skip-blur-check` is
  for debugging only (status skipped, logged). The chef never sends a version whose blurCheck is not pass or dismissed.
- Manual blur coverage procedure (what the automation does): render a blur-only pass
  (props copy with `subtitles: []`, `onscreenText: []`) into `progress/J/tmp/blur_only.mp4`, then
  `tools/bin/py tools/pipeline/check_blur_coverage.py J --video progress/J/tmp/blur_only.mp4` (4 fps, Apple Vision on the
  caption band). Every printed HOLE is old text readable at that time: patch `burned_in_track.json` (log it), rebuild
  props, repeat until zero holes. Scene text in the band (shirt print) is a false hit: confirm by looking at the frame.
- New cues are centered on the old caption line (`subtitleAnchor` in props = duration weighted median center of the
  track boxes). Check frames: the old caption center must lie inside the new cue box.
- Subtitle safe area (owner rule 2026-12-01, CLAUDE.md rule 0.10): with NO burned-in subtitles Remotion keeps every cue
  inside `subtitleSafeArea` of `assets/settings.json` (vertical: 20% bottom, 12% top, 8% sides; landscape: 10% / 8% / 5%);
  the style `marginPct` is only a minimum. WITH burned-in subtitles the safe area does not apply: the cue sits exactly on
  the old caption (only clamped to the frame). `render.mjs` then runs
  `tools/pipeline/check_subtitle_safe_area.py` AUTOMATICALLY (subtitle/both): frame at every cue midpoint, Apple Vision
  OCR, the cue text must be found, not cut, and (no burned-in subtitles only) its box must be inside the safe area -> `render/qa/safe_area_vN.json` and
  `versions[].safeAreaCheck` {status pass|fail|error}. Fail: loud warning, exit code 3, vN NOT READY for the owner.
  Re-check an existing version: `render.mjs J --safe-area-only vN`. Never fix it by lowering the safe area values.
- Zoom: never put `scale`/`transform` on the root of `DubbedVideo` (it pushed subtitles out of the frame, 2026-12-01).
  Use the `videoZoom` prop: it zooms only video, blur and on-screen text, never the subtitles.

## 12. review (chef)
- Give the owner the path, ask for feedback (in Azerbaijani). Changes -> back to the right stage -> new version.
- Approved: `dubbai finalize J vN.mp4`: closes the job (100%, all agents done) and stops every process of it (`dubbai close J` does the same for an already done job). Supervisor writes the final summary in the log (only `log` and `agent ... done` still work on a done job).
