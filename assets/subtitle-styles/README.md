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
| canCoverBurnedIn | boolean | true only if background.enabled and opacity >= 0.95 |

## Covering burned-in subtitles (rule)

If `progress/<JOB_ID>/subtitles/burned_in_region.json` has `detected: true`:

1. The chosen style MUST have `canCoverBurnedIn: true`. If not, the chef stops and tells the user:
   "This video already has subtitles. Style X cannot hide them, choose a style with a solid box (clean-box, bold-accent) or edit this one."
2. Remotion draws a cover box with the style background color over the detected region (padded by 2% each side),
   for the WHOLE video duration, and the new subtitle text is centered inside that region.
   The old text must never be visible, not even between cues.
