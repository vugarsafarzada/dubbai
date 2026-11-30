# DubbAI Remotion (render engine)

Renders `output/<JOB_ID>/vN.mp4` from a job folder: source video + translated subtitles (style driven,
with a cover box over burned-in subtitles) + dub audio mix (ambient, ducked original vocals, TTS clips).
Owner agent: `remotion-engineer`. Read `LESSONS.md` before changing anything.

Versions (pinned exactly, all Remotion packages on the same version):
`remotion`, `@remotion/cli`, `@remotion/media`, `@remotion/google-fonts`, `@remotion/fonts`, `@remotion/zod-types` 4.0.547,
`react` / `react-dom` 19.3.1, `zod` 4.6.7, `typescript` 7.0.2, `@types/react` 19.3.3. Node 24.

## Setup

```bash
cd tools/remotion && npm ci          # once (node_modules is local to this folder)
```

## Commands (run from the repo root)

```bash
# 1. Build props + public dir for a job (also logs to PROGRESS_LOG.md)
node tools/remotion/scripts/build-props.mjs <JOB_ID>

# 2. Render the next version (builds props first if render/props.json is missing)
node tools/remotion/scripts/render.mjs <JOB_ID> [--notes "what changed"] [--rebuild] [--crf 18] [--concurrency 4]
```

`render.mjs` does: build-props (when missing or `--rebuild`) -> `dubbai.mjs next-version` -> stage `render` running ->
`npx remotion render src/index.ts DubbedVideo <out> --props=... --public-dir=... --codec=h264 --crf=18 --pixel-format=yuv420p --audio-codec=aac --audio-bitrate=192k`
-> `dubbai.mjs version <id> vN.mp4 "<notes>"` -> log -> stage `render` done. On failure the partial file is removed,
the stage is set to `failed` and the error is logged. If `props.json` already exists it is NOT rebuilt (it may be
hand-tuned); a warning is printed when job inputs are newer than it. Use `--rebuild` after changing translation,
TTS clips, style or region.

Exit codes (both scripts):

| code | meaning |
|---|---|
| 0 | ok |
| 1 | missing or invalid input (message names the file and the stage that should produce it), or render failed |
| 3 | burned-in subtitles detected but the chosen style cannot cover them. Chef must stop and ask the user to pick another style (clean-box, bold-accent) or edit this one, then update `kickoff.subtitleStyle` and run again with `--rebuild`. |

## Studio (preview / editor)

```bash
cd tools/remotion
npx remotion studio src/index.ts --port 3123 \
  --public-dir "../../progress/<JOB_ID>/render/public" \
  --props "../../progress/<JOB_ID>/render/props.json"
```

Run `build-props.mjs` first. The props are editable in the right sidebar (zod schema). Without `--props` the studio
shows a placeholder with a sample Azerbaijani cue. Port 3123 = `assets/settings.json` `remotionStudioPort`.

## What build-props reads

| file | needed for | notes |
|---|---|---|
| `progress/<id>/job.json` | all | `kickoff.dubbingType`, `targetLanguage`, `subtitleStyle` |
| `progress/<id>/source/input.<ext>` | all | ffprobe: width, height (rotation aware), fps, duration |
| `progress/<id>/translation/translation.<lang>.json` | all | cue text = `subtitle` (fallback `target`); em dashes are replaced with `-` |
| `assets/subtitle-styles/<style>.json` | all | full JSON goes into props |
| `assets/fonts/<fontFile>` | local font styles | |
| `progress/<id>/subtitles/burned_in_region.json` | subtitle, both | required. Write `{"detected": false}` when there are no burned-in subtitles |
| `progress/<id>/audio/vocals.wav`, `ambient.wav` | voiceover, both | demucs stems |
| `progress/<id>/voices/voice_assignments.json` | voiceover, both | optional per speaker `volumeDb` (default 0) |
| `progress/<id>/voices/tts/<segment_id>.mp3\|.wav\|.m4a` | voiceover, both | one clip per translation segment; real duration via ffprobe |
| `assets/settings.json` | voiceover, both | `originalVocalsDuckDb` (-20), `originalVocalsGapDb` (-8), `ambientDb` (0) |

It writes `progress/<id>/render/props.json` and rebuilds `progress/<id>/render/public/`.

### public dir layout (important)

`render/public/` contains only **directory** symlinks to the real media folders (resolved with realpath):
`video -> input/`, `audio -> progress/<id>/audio/`, `tts -> progress/<id>/voices/tts/`, `fonts -> assets/fonts/`.
Props reference files inside them (`video/My Clip.mp4`, `tts/s0001.mp3`). Never put file symlinks in there:
the render server returns 404 for files that are symlinks (see LESSONS.md). Nothing is copied, so big videos are fine.

## Props contract (`render/props.json`, composition `DubbedVideo`)

Schema: `src/schema.ts` (zod). All media paths are relative to the public dir and resolved with `staticFile()`.

```jsonc
{
  "videoSrc": "video/remotion-test.mp4",   // source video
  "width": 1280, "height": 720,            // display size (rotation applied)
  "fps": 30, "durationInSeconds": 6,       // calculateMetadata uses these 4 values
  "mode": "subtitle" | "voiceover" | "both",
  "language": "az",                        // kickoff.targetLanguage, sets lang= for correct casing (i -> İ)
  "subtitles": [ { "id": "s0001", "start": 0.4, "end": 2.0, "text": "Salam qardaş, necəsən?", "speaker": "SPK1" } ],
  "style": { /* full assets/subtitle-styles/<id>.json */ },
  "coverRegion": { "x": 0.38, "y": 0.87, "w": 0.24, "h": 0.07 } | null,  // normalized, from burned_in_region.json
  "fontSrc": "fonts/MyFont.ttf" | null,    // local fonts only
  "audio": {
    "ambientSrc": "audio/ambient.wav" | null,
    "originalVocalsSrc": "audio/vocals.wav" | null,
    "duckDb": -20,                          // vocals gain while a dub clip plays
    "gapDb": -8,                            // vocals gain between clips (laughs, sighs stay audible)
    "ambientDb": 0,
    "clips": [ { "id": "s0001", "src": "tts/s0001.mp3", "start": 0.4, "end": 2.207, "volumeDb": 0 } ]
  }
}
```

`clips[].end` = start + real clip duration (not the segment end). `coverRegion` is always `null` in voiceover mode.

## Rendering rules

Subtitles (mode `subtitle` / `both`):
- Font size = `fontSizePct`% of video height. Style px values (`stroke.widthPx`, `shadow.*`, `radiusPx`) are at 1080p and scaled by `height / 1080`.
  `paddingXPct` is % of width, `paddingYPct` % of height. Position: `anchor` + `marginPct` (% of height), `maxWidthPct` (% of width), `align`.
- Background box is per line (`box-decoration-break: clone`). Boxes and text are two stacked layers so a box never hides descenders of the line above.
- Stroke = `-webkit-text-stroke` with `paint-order: stroke fill` (visible outline = `widthPx`). Shadow = `text-shadow`.
- Fonts: `fontSource: "google"` looks up `fontFamily` in `@remotion/google-fonts` `getAvailableFonts()` and loads only that family,
  nearest available weight, subsets `latin` + `latin-ext` (Azerbaijani letters live in latin-ext). `fontSource: "local"` loads
  `fontSrc` with `@remotion/fonts`. Rendering waits for the font (`useDelayRender`); an unknown family fails the render with a clear error.
- `lang` = `language` so `textTransform: uppercase` follows Azerbaijani rules.

Burned-in cover (`coverRegion` set):
- An opaque box in `style.background.color` covers the region padded by 2% of width/height on each side, for EVERY frame (also between cues).
- Cue text is horizontally centered on the region; text width = max(region width, `maxWidthPct`), clamped to the frame.
  One line is vertically centered in the region; more lines grow upward for regions in the lower half (downward for the upper half).

Audio:
- `subtitle`: the video plays with its original soundtrack, untouched (verified: same RMS/peak as the source).
- `voiceover` / `both`: video muted; `ambientSrc` at `ambientDb`; `originalVocalsSrc` volume computed per frame:
  `gapDb` with no dub, `duckDb` while any clip plays, linear ramps of 150 ms before each clip start and after each clip end
  (dB interpolated); each clip is `<Sequence from={round(start*fps)}><Audio/></Sequence>` at `volumeDb`.
- Audio uses `<Audio>` / `<Video>` from `@remotion/media`.

## Files

```
package.json, package-lock.json, .npmrc (save-exact), tsconfig.json, remotion.config.ts
src/index.ts          registerRoot
src/Root.tsx          Composition DubbedVideo + calculateMetadata
src/schema.ts         zod props schema + studio defaults
src/DubbedVideo.tsx   video + layers by mode
src/Subtitles.tsx     subtitle layer + cover box
src/fonts.ts          google/local font loading with delayRender
src/AudioMix.tsx      ambient, ducked vocals, dub clips
scripts/build-props.mjs, scripts/render.mjs
```

## Known limitations

- No automatic font shrink: a cue longer than `maxLines` lines still renders (wraps); the translator must split cues.
- Clips longer than their slot overlap the next clip (build-props warns); nothing is time-stretched.
- Gain above 0 dB (`volumeDb` > 0) may clip; keep TTS levels normalized upstream.
- Fractional fps (29.97) is passed through as a float (rounded to 3 decimals). Not yet tested on a real 29.97 source.
- Google fonts are fetched from fonts.gstatic.com at render time (needs internet). Use a local font for offline renders.
