# ffmpeg lessons

Format: `YYYY-MM-DD: symptom -> cause -> fix`

- 2026-11-30: `No such filter: 'drawtext'` -> Homebrew ffmpeg 9 is built without libfreetype/libass (also no
  `subtitles`/`ass` filters) -> burn subtitles with Remotion; for tests render text to a transparent PNG with PIL and
  use `overlay=...:enable='between(t,a,b)'`. `drawbox` (solid boxes) does exist.
- 2026-11-30: TTS mp3 clips report slightly longer durations than the speech -> mp3 encoder priming/padding adds a few
  tens of ms -> irrelevant for slot fitting, but prefer wav when exact lengths matter.
- 2026-11-30: frame extraction: `-ss` BEFORE `-i` seeks fast (keyframe + decode), 60 frames of a 1280x720 clip in
  1.3 s with 6 parallel ffmpeg processes. `-ss` after `-i` decodes from the start (slow on long videos).
