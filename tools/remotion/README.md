# DubbAI Remotion (render engine)

Renders `output/<JOB_ID>/vN.mp4` from a job folder: source video + translated subtitles (style driven,
with old burned-in captions hidden by a tracked blur) + dub audio mix (ambient, ducked original vocals, TTS clips).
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
| 3 | (retired) the old "style cannot cover burned-in subtitles" gate no longer exists; any style works with the blur. `canCoverBurnedIn` in a style is ignored. |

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
| `assets/settings.json` `subtitleSafeArea` | subtitle, both | becomes `safeArea`: hard floor for subtitle placement (owner rule 2026-12-01). Props may also set `videoZoom` (video layers only, never subtitles) |
| `assets/fonts/<fontFile>` | local font styles | |
| `progress/<id>/subtitles/burned_in_track.json` | subtitle, both | optional. Per old caption `{start,end,box}`; becomes `blurTrack` (times +-0.12 s, box +1% each side). Missing: the static region is blurred for the whole video |
| `progress/<id>/subtitles/burned_in_region.json` | subtitle, both | required. Write `{"detected": false}` when there are no burned-in subtitles |
| `progress/<id>/onscreen/onscreen_text.<lang>.json` | any mode, only when `kickoff.translateOnScreenText === true` | optional. `items[]` with `start,end,box,lines,color,target,translate`; only `translate:true` + non-empty `target` become `onscreenText` (times +-0.1 s). Missing file: warning, nothing rendered |
| `progress/<id>/audio/vocals.wav`, `ambient.wav` | voiceover, both | demucs stems |
| `progress/<id>/voices/voice_assignments.json` | voiceover, both | optional per speaker `volumeDb` (default 0) |
| `progress/<id>/voices/tts/<segment_id>.mp3\|.wav\|.m4a` | voiceover, both | one clip per translation segment; real duration via ffprobe |
| `assets/settings.json` | all | `originalVocalsDuckDb` (-20), `originalVocalsGapDb` (-8), `ambientDb` (0), `burnedInBlurPx` (28, px at 1080p, subtitle/both) |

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
  "blurRegion": { "x": 0.38, "y": 0.87, "w": 0.24, "h": 0.07 } | null,  // normalized, from burned_in_region.json; also the placement band of the new text (old name coverRegion still read)
  "blurTrack": [ { "start": 1.13, "end": 3.62, "x": 0.3, "y": 0.69, "w": 0.4, "h": 0.07 } ] | null,  // from burned_in_track.json; null = blur blurRegion all the time
  "blurPx": 28,                            // settings.burnedInBlurPx, px at 1080p shorter side (scaled by min(w,h)/1080)
  "onscreenText": [ { "id": "t001", "start": 0.0, "end": 12.5, "box": {"x":0.24,"y":0.15,"w":0.52,"h":0.04}, "lines": 1, "align": "center", "color": "#ffffff", "text": "Bu, Britaniya komediyasinin zirvesi idi" } ],  // optional, see On-screen text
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

`clips[].end` = start + real clip duration (not the segment end). `blurRegion` is always `null` in voiceover mode.

## Rendering rules

Subtitles (mode `subtitle` / `both`):
- Size base = the video's SHORTER side `base = min(width, height)` (so a vertical 720x1280 video looks like the 16:9 GUI preview). Font size = `fontSizePct`% of `base`.
  Style px values (`stroke.widthPx`, `shadow.*`, `radiusPx`) and `blurPx` are "px at 1080p shorter side" and scaled by `base / 1080`.
  `paddingXPct` is % of width, `paddingYPct` % of the shorter side. Position: `anchor` + `marginPct` (% of height), `maxWidthPct` (% of width), `align`.
  For 16:9 nothing changes (base = height).
- Background box is per line (`box-decoration-break: clone`). Boxes and text are two stacked layers so a box never hides descenders of the line above.
- Stroke = `-webkit-text-stroke` with `paint-order: stroke fill` (visible outline = `widthPx`). Shadow = `text-shadow`.
- Fonts: `fontSource: "google"` looks up `fontFamily` in `@remotion/google-fonts` `getAvailableFonts()` and loads only that family,
  nearest available weight, subsets `latin` + `latin-ext` (Azerbaijani letters live in latin-ext). `fontSource: "local"` loads
  `fontSrc` with `@remotion/fonts`. Rendering waits for the font (`useDelayRender`); an unknown family fails the render with a clear error.
- `lang` = `language` so `textTransform: uppercase` follows Azerbaijani rules.

Burned-in blur (`blurRegion` set):
- A blurred, muted second copy of the source video (full frame, `filter: blur(blurPx*min(w,h)/1080)`) is masked by a soft-edged SVG alpha mask
  (union of rounded rects, feather about 0.6% of the shorter side) and drawn over the frame. No tinted or opaque box is drawn behind the new text.
- With `blurTrack`: only the boxes of the old captions active at the current time are blurred (nothing between captions). Without it: the padded
  (2%) `blurRegion` is blurred for every frame.
- Cue text is horizontally centered on `blurRegion`; text width = max(region width, `maxWidthPct`), clamped to the frame.
  One line is vertically centered in the region; more lines grow upward for regions in the lower half (downward for the upper half).
- Style box (e.g. clean-box) is drawn by the style itself, per line, as for any subtitle.

Fonts: `fontSource: "google"` with optional `fontCssUrl` (a `https://fonts.googleapis.com/css2?...` URL from the fonts.google.com embed code).
When `fontCssUrl` is set the stylesheet is injected and the render waits until `document.fonts.load` confirms `fontFamily` + weight
(latin-ext sample text); otherwise the family is looked up in `@remotion/google-fonts`.

On-screen text (`onscreenText`, any mode, from `kickoff.translateOnScreenText`):
- The item boxes (normalized to the frame, already padded by the producer) join the SAME blurred video copy / soft mask as the burned-in caption boxes while the item is active. No opaque or tinted box.
- The translation is drawn centered in the box (`src/OnscreenText.tsx`), font family/weight from the job's subtitle style (default style in voiceover-only jobs), color = `item.color`, `lang` = target language.
- Fit: words are split into exactly `lines` lines (balanced, minimal widest line, measured with canvas `measureText` after the font loaded). Font size = min(box height / (lines * 1.15), 0.97 * box width / widest line width), so it never overflows. Shadow: dark if the color is light (luminance > 0.5), light if it is dark.

Audio:
- `subtitle`: the video plays with its original soundtrack, untouched (verified: same RMS/peak as the source).
- `voiceover` / `both`: video muted; `ambientSrc` at `ambientDb`; `originalVocalsSrc` (null when kickoff
  `keepOriginalVoices` is false: no original voices at all) volume computed per frame:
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
src/Subtitles.tsx     subtitle layer + shared blur patch
src/OnscreenText.tsx  on-screen text translation (fit + draw)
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
