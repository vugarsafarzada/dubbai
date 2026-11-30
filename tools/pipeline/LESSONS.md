# Pipeline lessons

Format: `YYYY-MM-DD: symptom -> cause -> fix`

- 2026-11-30: `lint-dash` failed on `_common.py` although the source used a unicode escape for the em dash ->
  the agent file writing tools (Write tool and even heredocs typed by the agent) decode such escapes into the literal
  character -> build it in code as `chr(0x2014)` and run `node tools/bin/dubbai.mjs lint-dash tools` after every edit.
- 2026-11-30: a `for s in "x.py $JOB" ...; do tools/bin/py tools/pipeline/$s; done` loop failed instantly -> the shell
  is zsh, which does not word-split `$s` -> run such loops with `bash -c '...'` or use arrays.
- 2026-11-30: `Job.rel()` printed absolute paths for `source/input.mp4` -> `Path.resolve()` followed the symlink into
  `input/` -> use `os.path.abspath` (no symlink resolution) for job-relative paths.
- 2026-11-30: the machine is shared with other agents (Remotion renders); timings vary 3x between runs. Compare
  timings only from the same session.

## 2026-12-01 blur boxes much bigger than the letters
- Symptom: owner saw a big smeared rectangle around and below the new subtitle and around on-screen labels (blur
  covering empty background). Trash job: old word caption "walls" was ~80 px tall, its blur box ~190 px.
- Cause: three paddings stacked. Apple Vision OCR boxes are line boxes (ascender/descender room, ~30 px extra each
  side at 1080x1920), track_burned_subs `--pad 0.012` (per axis, so 23 px vertically on 9:16), build-props `PAD 0.01`.
  On-screen t009 had been hand-grown to cover the label and also took the HUD dots above it.
- Fix: `tighten_text_boxes.py` measures the letter pixels per frame (fill color = k-means color common inside the box
  and rare in the ring around it; on-screen items use their detected color and are searched per OCR line), pads by
  14% of glyph height for outline/shadow, and falls back to the OCR box when under half the frames are plausible.
  build-props adds no PAD to a tightened track and blurs `blurBox` for on-screen items. Trash job: 163 of 168 boxes shrunk.
- Busy backgrounds with the caption's color (white text over a colorful trash pile) stay at the OCR box: safe side.
