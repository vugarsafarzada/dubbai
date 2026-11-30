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
