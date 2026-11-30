# OCR: burned-in subtitle detection (Apple Vision)

`tools/bin/py tools/pipeline/detect_burned_subs.py <JOB_ID> [--samples 60] [--languages en-US,ru-RU]`

Then, when subtitles were detected: `tools/bin/py tools/pipeline/track_burned_subs.py <JOB_ID>` tracks every old caption
over time (10 fps band crop + OCR) into `subtitles/burned_in_track.json`, which drives the dynamic blur in the render.

Needed for dubbing type `subtitle` / `both`: if the video already has hard subtitles, our new subtitles must cover
them completely. Uses Apple Vision text recognition through `ocrmac` (offline, fast on Apple Silicon).

## How it decides

1. Samples `--samples` frames evenly (ffmpeg, max width 1920) into `subtitles/frames/fNNN_<time>.jpg` (kept, look at
   them when unsure).
2. OCR every frame (`accurate` level). Boxes below `--min-conf 0.5` or with fewer than 2 letters/digits are dropped.
3. Keeps boxes whose center is in the **bottom band** (lower 45%) or **top band** (upper 15%) and that look like
   subtitles: horizontally centered (center within 0.15 of the middle) or wide (>= 40% width). `--any-alignment`
   disables this for left-aligned subtitles.
4. Removes **static overlays**: the same text at the same place in >= 60% of frames (logo, watermark, channel name).
   They are listed in `staticOverlays`.
5. A band is **detected** when it has text in >= `--min-ratio` (25%) of frames and the text is vertically consistent
   (interquartile range of the per frame center <= 0.08).
6. Region = 5th percentile of left/top edges and 95th percentile of right/bottom edges over all frames with text,
   plus `--pad 0.015` on each side (Vision boxes hug the glyphs; subtitle background boxes are larger).

Output `subtitles/burned_in_region.json`: `detected`, `confidence`, `region {x,y,w,h}` (normalized 0..1, top-left
origin), `framesChecked`, `framesWithText`, plus `band`, `diagnostics`, `otherRegions`, `staticOverlays`,
`textSamples`.

## Using the result (remotion-engineer / visual-analyst)

- The new subtitle box must fully cover `region` (render a solid or blurred box at least this size), or the chosen
  subtitle style must have a background that does. If the style cannot cover it, tell the chef so the owner picks
  another style (owner rule).
- `textSamples` show the language of the burned-in text and help confirm it is really subtitles.
- If the result looks wrong, open 3 to 4 frames from `subtitles/frames/` and check by eye; re-run with
  `--samples 120` for long videos with sparse subtitles.

## Languages

Vision default recognizes Latin script well. For Cyrillic, Arabic, CJK pass `--languages`, e.g. `ru-RU`,
`uk-UA`, `ar-SA`, `zh-Hans`, `ja-JP`, `ko-KR`, `tr-TR`. Azerbaijani has no Vision model: Latin script still works
with the default (diacritics may be dropped, which does not matter for the region).

## On-screen text (titles, captions, labels)

`tools/bin/py tools/pipeline/detect_onscreen_text.py <JOB_ID> [--fps 4] [--min-conf 0.45] [--languages en-US]`

For jobs where the owner wants on-screen text translated (not only the speech). Output
`onscreen/onscreen_text.json`, one item per text block over time. How it works:

1. One ffmpeg pass samples the full frame at `--fps` into `tmp/onscreen/` (deleted at the end), Vision OCR on every
   sample (4 threads), boxes below `--min-conf` dropped.
2. Speech subtitles are removed first: boxes overlapping an active cue of `subtitles/burned_in_track.json` (or the
   same word within 1 s inside the caption band), else boxes inside `burned_in_region.json`.
3. Boxes -> lines (word-gap splits only) -> blocks (vertically adjacent, similarly aligned lines; a line starting
   with a list marker like `2.` is always its own block) -> items (similar text, overlapping boxes, 1 missed sample
   bridged; a strong box overlap tolerates misreads like `1.`/`10`). Items with the same text at the same place less
   than `--merge-gap` (3 s) apart are merged.
4. Picture area: rows/columns where the 90th percentile of the temporal pixel std is > 3 gray levels. Static rows at
   the edges are letterbox bars; text there is a `title`.
5. Kind, in this order: `watermark` (handle/URL or small long-lived text in a corner), `scene` (moves > 3%, visible
   < `--min-overlay` 1 s, cut off at the left/right picture edge, or OCR reads it differently in > 40% of samples),
   `title` (in a bar or visible >= 60% of the video), `label` (<= 3 words, one line), `caption` (other).
   Numbers-only and 1-2 character texts are never translated.
6. Color: overlay text is still while the picture moves, so the pixels that do not change between samples are the
   glyphs; 2 clusters, the fill is the one with higher chroma (or the lighter one if both are grey). Static
   backgrounds (bars) fall back to 3 clusters per sample, dropping the cluster closest to the border color.

Check the result by drawing boxes on a frame: `ffmpeg -ss T -i progress/<JOB_ID>/source/input.mp4 -frames:v 1
-vf "drawbox=x=iw*X:y=ih*Y:w=iw*W:h=ih*H:color=red:t=3" progress/<JOB_ID>/tmp/check.png`.
