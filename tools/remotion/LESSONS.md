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
