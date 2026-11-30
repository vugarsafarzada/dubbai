# Remotion lessons (read before changing tools/remotion)

Newest at the bottom. Format: problem, cause, fix.

## 2026-11-30 (initial build, Remotion 4.0.547)

1. **File symlinks in the public dir give 404 during `remotion render`.**
   The render file server (`@remotion/renderer` serve-handler) `lstat()`s the requested file and answers 404 for symlinks.
   `remotion render` symlinks the whole public dir into the bundle, so symlinked DIRECTORIES are followed fine.
   Fix: `render/public/` holds directory symlinks only (`video`, `audio`, `tts`, `fonts`), each pointing at the realpath
   of the folder that holds the real file. Props reference `<dir>/<real file name>`. Do not "fix" it by copying media:
   big videos would be copied on every render. `@remotion/media` silently tries a fallback first, so the 404 shows up
   as "falling back to <OffthreadVideo>" followed by a compositor 404.

2. **Subtitle box of line 2 hid commas and cedillas of line 1.**
   With an inline span + `box-decoration-break: clone`, Chrome paints each line fragment (background, then text) in order,
   so the box of the next line covers the descenders of the previous line whenever `paddingY` > half leading
   (bold-accent: 0.9% padding vs ~0.4% half leading). Looked like "ŞƏHƏR" became "SƏHƏR" and "," became ".".
   Fix: two stacked layers in one grid cell with identical layout: boxes (transparent text) below, text (transparent box) above.
   When a glyph looks wrong, render the string alone at `--scale=2` before blaming the font.

3. **`textTransform: uppercase` is language sensitive.** Without `lang`, Azerbaijani "i" became "I" (must be "İ").
   Fix: `language` prop (kickoff.targetLanguage) -> `lang` attribute on the subtitle element.

4. **Google fonts by family name:** `getAvailableFonts()` entries have `.load()` (dynamic import of one font module).
   The module has `getInfo()` (weights, subsets per style) and `loadFont(style, {weights, subsets})` returning `waitUntilDone()`.
   Always request `latin-ext` (holds ə ğ ş, dotless ı is in latin) and pick the nearest available weight, else `loadFont` throws.
   From Remotion v5 `weights` and `subsets` are mandatory, we already pass both.

5. **Use `useDelayRender()` (not the global `delayRender`) and create the first handle in `useState(() => ...)`**
   so frame 0 already waits for the font. `cancelRender(err)` on failure makes the render fail loudly.

6. **`@remotion/media` `<Audio>` / `<Video>`: the `volume` callback form is discouraged.** Compute a numeric volume from
   `useCurrentFrame()` in the parent. Verified on a sine test: gap level exactly `gapDb`, ducked exactly `duckDb`, 150 ms ramps,
   unity gain is preserved (input RMS = output RMS).

7. **The em dash rule covers source code.** A backslash-u escape of the em dash typed through the agent editor tool was saved as the literal character and
   `lint-dash` failed. Use `String.fromCharCode(0x2014)` and run `node tools/bin/dubbai.mjs lint-dash tools/remotion` after edits.

8. **Homebrew ffmpeg here has no `drawtext` (no freetype).** For test videos with burned-in text, render the text to a PNG
   (Swift/AppKit script) and `overlay` it.

9. **`dubbai.mjs kickoff` writes `assets/settings.json` (`lastTargetLanguage`).** Test jobs change real settings; restore them afterwards.

10. **Studio serves public files under `window.remotion_staticBase` (`/static-<hash>/...`), not `/public/`.** When curling
    the studio to check media, read the base from the HTML first; `/public/...` returns the SPA HTML with status 200.
- 2026-11-30: headless Chrome `--screenshot` of Remotion Studio never finishes (the studio keeps a live connection, virtual time never settles) -> do visual QA on rendered frames with ffmpeg instead; check studio health with HTTP (page 200, `/public/<file>` 200).
- 2026-11-30: first `remotion render` died with "Timed out after 25000 ms while trying to connect to the browser" right after bundling (transient Chrome cold start); an immediate rerun succeeded. AV1 source (opus audio) decodes fine through the render, no H.264 copy needed.

## 2026-11-30 burned-in blur (replaces the opaque cover box)

- Owner decision: hide old captions with a blur, not a box. Works in headless Chrome: a second `<Video muted>` from `@remotion/media` wrapped in a div with
  `filter: blur()`, and the outer div masked by `mask-image`. The blur must be applied to the FULL frame copy and then masked (blurring a clipped rect fades to transparent at its border).
- A moving set of boxes needs only ONE blurred video copy; build the mask as an SVG data URI (white rounded rects + feGaussianBlur) per frame. Chrome renders it correctly as mask-image; no per-cue Video mounts (no decoder flicker).
- 28 px at 1080p (about 21 px at 1280 high) makes bold 5% caps words unreadable (Apple Vision OCR returns nothing on the blurred crop). Do not zoom the copy (scale shifts it off the original, leaks at feathered edges).
- Check blur only frames with `remotion still ... --props <props with subtitles: []>` in the job tmp folder; v-frames always show the new cue on top and the new cues may cover the whole video (no gap frames).
- The old-caption OCR band is not enough: `remotion still` needs the same `--public-dir`, and re-running render after an earlier render creates the next version (v2 static, v3 tracked here), never an overwrite.
- fontCssUrl: inject `<link rel=stylesheet>`, wait onload, then `document.fonts.load(weight + " 32px family", "əğıöşüçİ")`; empty result means family/weight missing from the CSS.

## 2026-11-30 (size base, on-screen text)

8. **Vertical videos had text ~1.8x too big.** Styles are tuned in a 16:9 GUI preview, but `fontSizePct` was a % of video height
   (1280 px on a 720x1280 video). Fix: every size base is the SHORTER side (`min(width, height)`); px values scale by `base / 1080`.
   `paddingXPct` stays % of width, `maxWidthPct` % of width. 16:9 is unchanged.
9. **Measuring text before the font loaded gives wrong widths.** `useStyleFont` used to return the same family string before and
   after loading, so a memoized measurement stayed stale (text overflowed its box by 3%). It now returns the fallback-only stack until
   the font is loaded, so measuring components re-run. Test stills: `npx remotion still src/index.ts DubbedVideo out.png --frame=30 --props=p.json --public-dir=<dir with video/>`
   (this ffmpeg has no `drawtext`; make a title video by rendering a still with the composition itself and looping it with `ffmpeg -loop 1`).

## 2026-12-01 new cue below the old caption (v1 rejected by owner)
- Symptom: new Azerbaijani subtitle sat about 0.04 of the height BELOW the blurred old caption (old at y~850 px, new at ~898 px of 1280).
- Cause: `coverTextArea` anchored the text block to the bottom of the padded burned-in region (flex-end + inset). The static region was too tall
  (shirt print merged in), so its bottom was far below the one-line caption.
- Fix: build-props writes `subtitleAnchor` (duration weighted median center of the blurTrack boxes); `coverTextArea` centers the block on it
  (symmetric area around the center, clamped to the frame, so 2-line cues grow up and down equally). No track: center of blurRegion.
  QA: old caption center must lie inside the new cue box (v2 frames at 49.0 and 49.6 s).

## 2026-12-01 automatic blur check in render.mjs
- `render.mjs` now runs `scripts/blur-check.mjs` after every subtitle/both render with a blur (owner decision: no agent may forget it). Result in `render/qa/blur_check_vN.json` and `versions[].blurCheck`; holes give exit code 2 but keep vN.mp4.
- Blur-only pass at `--scale=0.5` is NOT safe: Apple Vision then missed the known shirt-print hits (0 holes vs 3 at scale 1), so a leak of the same size could be missed too. Use scale 1; `--muted` and crf 28 are fine. Rendering to an existing file needs `--overwrite`.
- Dismiss false hits (scene text) only after looking at the frame: `--check-only vN --dismiss "8.0-8.5:shirt print"`. The check-only path renders the blur-only pass from the CURRENT props.json, so it matches vN only if props were not changed since.

## 2026-12-01 subtitles cut off at the bottom / hidden by social media UI (owner: strict rule)
- Symptom: Scarface v1 (720x1280): Azerbaijani cues sat at the very bottom edge, the second line was cut by the frame;
  on TikTok/Reels/Shorts/YouTube the bottom UI would hide them anyway. Repeated mistake across jobs.
- Cause: (1) an uncommitted Studio edit put `scale: 1.259` on the ROOT AbsoluteFill of DubbedVideo, so the subtitle
  layer was zoomed too and pushed below the frame; (2) style `marginPct` 7-8% of the height is inside the zone social
  apps cover on vertical video, and nothing stopped a cue from going there.
- Fix: safe area (`subtitleSafeArea` in settings, `safeArea` prop, `safeAreaFor` in Subtitles.tsx) is a hard floor for
  free placement (video without burned-in subtitles). Owner correction same day: with burned-in subtitles the cue stays
  exactly on the old caption, the safe area must not move it (only the frame clamp applies). Zoom moved to the `videoZoom` prop, applied only to the video layers;
  subtitles render outside it. `render.mjs` runs `check_subtitle_safe_area.py` after every subtitle/both render (exit 3).
  The check flagged 19/19 cues of the old v1; stills with the fix end at y ~0.80.


## 2026-12-01 Remotion Studio writes visual edits into the source code
- Symptom: uncommitted `hidden` on the original vocals `<Audio>` in AudioMix.tsx (02:24:33) and `scale: 1.259` on the root
  AbsoluteFill of DubbedVideo.tsx (~02:25). No agent wrote them (no Edit/Write/Bash on these files in any session).
- Cause: Remotion Studio 4.0.547 was open (GUI "Open in Remotion", started 02:23 for the-longest-sniper-shot-ever).
  Its timeline eye toggle and property panel save through `save-sequence-props` codemods straight into `src/*.tsx`,
  for ALL jobs. `hidden` on the vocals track would silence the ducked original voices in every voiceover/both render.
- Fix: after any Studio session run `git status tools/remotion/src`; keep per-job changes in props (e.g. `videoZoom`),
  never in shared source. Revert Studio code edits unless the owner wants them for every job.

## 2026-12-01 new cue left before the old caption under it (empty blur patch visible)
- Symptom: George Carlin job: the new Azerbaijani cue disappeared while the old burned-in caption was still on screen,
  so the bare blur patch showed for up to 1.5 s (s0013 "Hamımızın razılaşdığı dilə ..."). 13.12 s of empty blur in total.
- Cause: new cues use the Whisper segment end (speech end); the old captions (burned_in_track.json, +0.12 s padding) stay
  longer. Nothing tied the two timelines together.
- Fix (owner rule): build-props.mjs extends every visible cue to the end of each blur box it overlaps (chained), capped at
  the start of the next visible cue. Logged as "Cues held until the old caption under them is gone". Simulated on the
  George Carlin props: empty blur 13.12 s -> 0 s. Needs `--rebuild` for existing jobs.

## 2026-12-01 input file replaced by 261-byte stubs during a render (job he-became-a-billionaire-at-26)
- Symptom: blur check reported holes at 84-99 s with garbage OCR; blur-only frames were frozen on one frame; `ffprobe` of the input said duration N/A.
- Cause: another process overwrote `input/*.mp4` with 261-byte stubs after v1 finished but before the blur-only pass rendered. `--check-only` reuses an existing `blur_only_vN.mp4`.
- Fix: restore the input (download.sh URL), delete `render/qa/blur_only_vN.mp4`, rerun `render.mjs --check-only vN`. Always `ls -la input/` size check when OCR output is garbage.
