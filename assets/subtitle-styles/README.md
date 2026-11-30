# Subtitle styles

One JSON file per style: `assets/subtitle-styles/<id>.json`. Edited by hand or from the GUI (Styles page).
The Remotion composition `DubbedVideo` renders them (see `tools/remotion/README.md`).

| field | type | meaning |
|---|---|---|
| id | string | file name without `.json`, kebab-case |
| name, description | string | shown in GUI and kickoff |
| fontFamily | string | font family name |
| fontSource | `google` or `local` | `google`: loaded from Google Fonts. `local`: file in `assets/fonts/` named in `fontFile` |
| fontCssUrl | string (optional) | Google font stylesheet `https://fonts.googleapis.com/css2?family=...`. Set it in the GUI by pasting the embed code from fonts.google.com (Get font > Get embed code); weights offered = weights in that link |
| fontFile | string (optional) | file name inside `assets/fonts/` when `fontSource` is `local` |
| fontWeight | number | 100..900 |
| fontSizePct | number | font size as % of the video's SHORTER side (same look on 16:9 and 9:16) |
| lineHeight | number | CSS line-height |
| textTransform | `none`, `uppercase`, `lowercase` | |
| color | hex | text color |
| stroke | {enabled, color, widthPx} | text outline (px at 1080p shorter side, scaled) |
| shadow | {enabled, color, blurPx, offsetYPx} | text shadow |
| background | {enabled, color, opacity 0..1, paddingXPct, paddingYPct, radiusPx} | box behind text; paddingXPct = % of video width, paddingYPct = % of the shorter side |
| position | {anchor `bottom` or `top`, marginPct, maxWidthPct, align} | placement; marginPct is a MINIMUM, the safe area (`subtitleSafeArea` in `assets/settings.json`: 20% bottom on 9:16, 10% on 16:9) always wins |
| maxLines | number | translator splits cues so no cue exceeds this |

## Hiding burned-in subtitles (rule)

If `progress/<JOB_ID>/subtitles/burned_in_region.json` has `detected: true`:

1. `track_burned_subs.py` writes `subtitles/burned_in_track.json`: every old caption with its start, end and tight box.
2. Remotion blurs ONLY those boxes, ONLY while each old caption is visible (dynamic, second by second, soft edges).
   Strength: `burnedInBlurPx` in `assets/settings.json` (px at 1080p height). The old text must be unreadable.
3. The new subtitle is centered on the caption band and drawn with the chosen style on top of the blur.
4. Never one wide static blur for the whole video and never an opaque or tinted cover box (owner rules).
   Every style works.
