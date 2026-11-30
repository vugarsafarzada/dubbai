# Subtitle styles

One JSON file per style: `assets/subtitle-styles/<id>.json`. Edited by hand or from the GUI (Styles page).
The Remotion composition `DubbedVideo` renders them (see `tools/remotion/README.md`).

| field | type | meaning |
|---|---|---|
| id | string | file name without `.json`, kebab-case |
| name, description | string | shown in GUI and kickoff |
| fontFamily | string | font family name |
| fontSource | `google` or `local` | `google`: loaded from Google Fonts. `local`: file in `assets/fonts/` named in `fontFile` |
| fontFile | string (optional) | file name inside `assets/fonts/` when `fontSource` is `local` |
| fontWeight | number | 100..900 |
| fontSizePct | number | font size as % of video height (resolution independent) |
| lineHeight | number | CSS line-height |
| textTransform | `none`, `uppercase`, `lowercase` | |
| color | hex | text color |
| stroke | {enabled, color, widthPx} | text outline (px at 1080p, scaled) |
| shadow | {enabled, color, blurPx, offsetYPx} | text shadow |
| background | {enabled, color, opacity 0..1, paddingXPct, paddingYPct, radiusPx} | box behind text; paddingXPct = % of video width, paddingYPct = % of video height |
| position | {anchor `bottom` or `top`, marginPct, maxWidthPct, align} | placement |
| maxLines | number | translator splits cues so no cue exceeds this |

## Hiding burned-in subtitles (rule)

If `progress/<JOB_ID>/subtitles/burned_in_region.json` has `detected: true`:

1. Remotion blurs the detected region (padded about 2% each side, soft edges) for the WHOLE video duration.
   Strength: `burnedInBlurPx` in `assets/settings.json` (px at 1080p height). The old text must be unreadable at every
   frame, also between cues.
2. The new subtitle is centered on that region and drawn with the chosen style on top of the blur.
3. Never hide old subtitles with an opaque or tinted cover box (owner rule, it looks bad). Every style works with blur.
