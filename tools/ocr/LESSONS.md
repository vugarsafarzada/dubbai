# OCR lessons

Format: `YYYY-MM-DD: symptom -> cause -> fix`

- 2026-11-30: first test reported subtitles in the TOP band -> the testsrc2 pattern has a changing timecode in the
  top-left corner (like a clock or score overlay: changing text, so not caught as static) -> subtitle boxes must be
  horizontally centered or wide; added `subtitle_like()`, `--any-alignment` to override.
- 2026-11-30: garbage words ("BARESUANS", "205531511") from a moving checkerboard, confidence 0.3 to 0.5 ->
  Vision hallucinates text on fine patterns -> `--min-conf 0.5` default.
- 2026-11-30: real subtitles were rejected as "not diverse" -> 8 subtitle lines over 53 sampled frames repeat a lot
  by nature -> removed the text diversity ratio rule; static overlays are handled separately (>= 60% of frames,
  same text, same place).
- 2026-11-30: Vision bounding boxes use a bottom-left origin -> `top = 1 - y - h` before comparing with video
  coordinates.
- 2026-11-30: first run took 28 s, later runs 7 s for 60 frames -> one-time matplotlib font cache build (ocrmac
  imports matplotlib) and Vision warm-up -> normal. `MPLCONFIGDIR` points into `tools/cache/matplotlib`.
- 2026-11-30: test result: drawn subtitle box about x 0.12 to 0.88, y 0.83 to 0.91; detected region
  x=0.107 y=0.822 w=0.788 h=0.090 in 53 of 60 frames (the other 7 had no subtitle on screen), confidence 1.0.
- 2026-11-30: detect_burned_subs failed on a real 19 s YouTube clip ("Could not open encoder before EOF" at 18.90 s) -> seeking to the last ~0.1 s of a file gives ffmpeg no decodable frame and one bad frame aborted the stage -> sample times are clamped to duration - 0.4 s, a failed frame is retried 0.5 s earlier, then skipped and logged.
- 2026-11-30: word-by-word social captions (one word ~0.4 s) were partly lost at 5 fps with a 2-sample minimum: single-sample words would have stayed unblurred -> track at 10 fps, keep single-sample cues, bridge gaps < 0.5 s between cues (blur switches box instead of flickering off). Shopping short: 161 cues, blur off only in 3 real pauses.
- 2026-11-30: detect_onscreen_text glued shelf packaging to overlay labels ("Simpers oby dry 5. Diaper") and stacked
  ranking rows into one block -> Vision already returns whole lines, so same-row pieces were joined with too large a
  gap (1.5x height), and list rows are only ~0.3 line heights apart -> join same-row boxes only at a word gap
  (<= 0.6x height) and never stack a line that starts with a list marker (`2.`) onto another, or anything onto it.
- 2026-11-30: one overlay label became 4 to 6 items (OCR reads the marker `1.` as `10`, `1o`, `lo`, `To`; the emoji
  after a label as `e`) -> with a strong box overlap (IoU >= 0.6) accept a weaker text match, merge same-text
  items at the same place up to 3 s apart, use the 5th/95th percentile union for the box.
- 2026-11-30: static scene text (mirrored "BOTTLE" sign, "cruisers" on a pack) looked like a stable label -> overlays
  are never cut off by the picture edge and read identically in most samples; edge contact (1.2% of width) or
  < 60% same-text samples -> `scene`. 1-sample flashes of packaging -> `--min-overlay 1.0` s.
- 2026-11-30: text color came out as the black outline/shadow for small colored labels on a busy background ->
  overlay pixels are the ones that stay still between samples; cluster those into 2 and take the higher chroma
  (a same-hue dark outline has lower absolute chroma than the fill; relative saturation picked the outline).
- 2026-11-30: letterbox detection with the mean temporal std cut the bottom of a static-camera shot (ground rows
  barely change) -> use the 90th percentile of the row (bars: 0 to 1.5 gray levels, static picture rows >= 5).
- 2026-11-30: Vision reads a semi-transparent "@handle" watermark as "swiittyko" or a bullet plus "Wiittyko" (no @) -> the
  watermark rule also takes small (< 3% height) long-lived text near a frame or picture corner.
- 2026-11-30: ffmpeg `fps=N` output frame i shows the source frame at about (i + 0.4) / N (measured with showinfo
  checksums at 30 fps -> 4 fps) -> sample time (i + 0.5) / N is right within one source frame.
