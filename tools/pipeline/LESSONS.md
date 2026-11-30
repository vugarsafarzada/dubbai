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

## 2026-12-01: shirt print text merged into burned-in caption track (track_burned_subs.py, detect_onscreen_text.py)
- Symptom: a printed T-shirt ("UC Santa Cruz") just above the caption band produced a false cue at 0.0-0.5 s and
  merged into 8 caption cues, giving boxes up to 0.23 tall; detect_onscreen_text flagged one shirt fragment as a
  `label` with `translate: true`.
- Cause: OCR lines of scene text that overlap or touch the caption band are grouped with the caption line.
- Fix (manual, job 2026-12-01-01-43_the-writing-in-this-movie-pulp-fiction): drop cues whose text is not speech,
  re-OCR merged cues and keep only the caption line's box, set shirt fragments to `translate: false`, then re-run
  tighten_text_boxes.py. Re-running the track or detection loses these fixes; redo them.

## 2026-12-01 old caption not blurred at 49 s (v1 rejected by owner)
- Symptom: "a filthy animal." stayed readable for about a second; the other cues were fine.
- Cause: a hole in `burned_in_track.json` (OCR missed the cue and the manual cleanup of shirt-print cues removed the neighbor), so no blur box
  existed for 48.0-49.25. Nothing in the pipeline checked the render for readable old text.
- Fix: patch the track by hand (log it) and run `tools/pipeline/check_blur_coverage.py <J> --video <blur-only render>` after every track change:
  it OCRs the caption band at 4 fps and prints HOLE time ranges. Scene text in the band (shirt print "UNIVERSITY OF CA") shows up as false hits at
  low confidence; confirm by looking at the frame. Blur-only render takes about 2 min for 58 s at 720x1280.

## 2026-12-01 detect_burned_subs.py missed captions inside a letterboxed picture
- Symptom: `detected: false` on a 9:16 short whose 16:9 picture is letterboxed (picture y 0.25-0.75); white
  word-by-word captions sit at y 0.66-0.70, inside the picture, not near the frame bottom.
- Cause: detector searches the lower frame band, assumes captions near the frame bottom.
- Fix (manual, job 2026-12-01-02-20_the-words-that-changed-the-world-powerful-quotes-life-lesson): set region by hand (x 0.15, y 0.63, w 0.70, h 0.11, detected true) after checking frames,
  then track + tighten. Remove scene-text cues by hand. Re-running detect/track loses the override.
- TODO: detector should search relative to the detected picture area (letterbox aware).

## 2026-12-01: job.json corrupted by parallel agents (dubbai.mjs writeJob)
- Symptom: every `dubbai` command failed with a JSON SyntaxError; job.json had trailing garbage after the closing brace.
- Cause: `writeJob` in `tools/bin/dubbai.mjs` always wrote to the same temp file `job.json.tmp`; parallel agents interleaved bytes in it before the rename.
- Fix: each process writes its own temp file (`job.json.<pid>.<time>.<rand>.tmp`) then renames atomically. Lost updates (two read-modify-write cycles racing) are still possible but rare; if a stage status looks missing, re-run the `dubbai stage` call.

## 2026-12-01 safe area check false "missing" for cues with schwa
- Symptom: `check_subtitle_safe_area.py` reported "cue text not readable" for visible cues ("Nə olsun?", "Mən həmişə ...").
- Cause: Apple Vision reads ə as "a" ("Na olsun", "Man hamişa"), the fold mapped ə only to "e", short words fell under the 0.75 ratio.
- Fix: `fold()` merges "a" and "e" (comparison only). Always look at the frame and OCR it by hand before treating "missing" as a render bug.

## 2026-12-01: tighten_text_boxes cut a multi-colored title to its yellow words (job this-mindset-makes-life-easier)
- Symptom: title "THIS MINDSET MAKES LIFE EASIER" (white + yellow words) got blurBox x 0.2 w 0.73, leaving "THIS" unblurred.
- Cause: glyph fill is matched to the single detected color (#f7fb8a), so white words are not measured.
- Fix: set `blurBox` by hand from the OCR line box padded ~14% and verify with drawbox; a rerun of tighten loses it.
- Also: detect_burned_subs again said detected=false on a letterboxed short (captions mid-frame at y 0.57-0.63); region set by hand.

## 2026-12-01 safe area check: single-frame OCR flake (job he-became-a-billionaire-at-26)
- Symptom: "MISSING s0067 'Nədənsə qorxursunuz?'" although the cue was clearly visible in the frame at the same second.
- Cause: one OCR read per cue at the midpoint; Apple Vision occasionally fails on one frame.
- Fix: `check_subtitle_safe_area.py` retries a missing cue at 30%, 70% and 40% of its duration before reporting missing.
