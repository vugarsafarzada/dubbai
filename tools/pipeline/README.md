# Pipeline scripts

Python scripts for the media/ML part of a job. Run from the repo root:

```
tools/bin/py tools/pipeline/<script>.py <JOB_ID> [options]      # --help on every script
```

`tools/bin/py` execs `tools/python/.venv/bin/python` with `HF_HOME=tools/cache/huggingface`,
`TORCH_HOME=tools/cache/torch` (all model weights stay in the repo). Every script:

- takes `<JOB_ID>` first, reads/writes only inside `progress/<JOB_ID>/`
- logs start, decisions, outputs and finish (with duration) to `PROGRESS_LOG.md` through `tools/bin/dubbai.mjs log`
- exits 1 with `<script>: ERROR: ...` on failure (and logs `FAILED`/`CRASHED`; a crash traceback goes to `tmp/<script>.error.txt`)
- does NOT change stage status: the owner agent runs `node tools/bin/dubbai.mjs stage <JOB_ID> <key> running|done|failed`
- `--agent <name>` overrides the agent name used in the log

Shared code: `_common.py` (job paths, logging, ffprobe, json writer that strips em dashes).

## Order

| # | script | stage key | agent | reads | writes |
|---|---|---|---|---|---|
| 0 | `tools/bin/download.sh <url>` (only for links) | intake | media-engineer | URL | `input/<title>.mp4` (prints path) |
| 0 | `node tools/bin/dubbai.mjs new <input> [--url URL]` | intake | media-engineer | `input/...` | job folder |
| 1 | `extract_audio.py` | intake | media-engineer | `source/input.*` | `source/probe.json`, `audio/original.wav` (48k stereo), `audio/original_16k_mono.wav` |
| 2 | `separate.py` | audio_separation | audio-engineer | `audio/original.wav` | `audio/vocals.wav`, `audio/ambient.wav` (48k stereo), `audio/vocals_16k_mono.wav` |
| 3 | `transcribe.py` | transcription | transcriber | `audio/vocals_16k_mono.wav` | `transcript/whisper.raw.json`, `transcript/segments.json` |
| 4 | `diarize.py` | diarization | transcriber | `transcript/segments.json`, `audio/vocals_16k_mono.wav` | `transcript/segments.json` (speaker), `transcript/speakers.json`, `transcript/speaker_samples/SPKn.wav` |
| 5 | `detect_burned_subs.py` (subtitle, both) | subtitle_region | visual-analyst | `source/input.*`, `source/probe.json` | `subtitles/frames/*.jpg`, `subtitles/burned_in_region.json` |
| 5b | `track_burned_subs.py` (if detected) | subtitle_region | visual-analyst | `subtitles/burned_in_region.json`, `source/input.*` | `subtitles/burned_in_track.json` (per old caption: start, end, tight box) |
| 5d | `tighten_text_boxes.py` (before every render that blurs) | subtitle_region / render | visual-analyst or remotion-engineer | `subtitles/burned_in_track.json`, `onscreen/onscreen_text*.json`, `source/input.*` | same files: track `box` shrunk to the letters (`ocrBox` = original), on-screen `blurBox` |
| 5c | `detect_onscreen_text.py` (if on-screen text is translated) | translation | visual-analyst | `source/input.*`, `subtitles/burned_in_track.json` or `burned_in_region.json` | `onscreen/onscreen_text.json` (titles, captions, labels: time, box, color, kind, translate) |
| 6 | `assignments_to_xlsx.py` (voiceover, both) | casting | voice-director | `voices/voice_assignments.json`, `assets/voice-cast/cast.json` | `voices/voice_assignments.xlsx` |
| 6b | `assignments_to_xlsx.py --from-xlsx` | casting | voice-director | `voices/voice_assignments.xlsx` | `voices/voice_assignments.json` |
| 7 | `mix_audio.py fit` (after TTS) | tts | audio-engineer | `translation/translation.<lang>.json`, `voices/tts/*` | `voices/fit_report.json` |
| 8 | `mix_audio.py` (optional) | mix | audio-engineer | `audio/ambient.wav`, `audio/vocals.wav`, `voices/tts/*`, translation | `audio/dub_mix.wav` |

Steps 1 to 4 are always needed. 5 runs only for subtitle/both, 6 to 8 only for voiceover/both.
Translation (translator agent) and TTS (voice-director, `tools/elevenlabs/`) happen between 4 and 7.

## Usage lines

```
tools/bin/py tools/pipeline/extract_audio.py <JOB_ID> [--audio-stream N]
tools/bin/py tools/pipeline/separate.py <JOB_ID> [--device auto|mps|cpu] [--model htdemucs] [--shifts 1] [--keep-tmp]
tools/bin/py tools/pipeline/transcribe.py <JOB_ID> [--model REPO] [--language xx] [--max-segment 12] [--prompt TEXT] [--no-condition] [--silence-skip SEC] [--input original]
tools/bin/py tools/pipeline/diarize.py <JOB_ID> [--num-speakers N] [--method auto|pyannote|ecapa] [--threshold 0.7] [--min-speaker-seconds 1.5]
tools/bin/py tools/pipeline/detect_burned_subs.py <JOB_ID> [--samples 60] [--min-ratio 0.25] [--languages en-US,ru-RU] [--pad 0.015] [--min-conf 0.5] [--any-alignment]
tools/bin/py tools/pipeline/track_burned_subs.py <JOB_ID> [--fps 10] [--hold 0.5] [--pad 0.012] [--band-margin 0.08] [--min-conf 0.45] [--languages en-US] [--any-alignment]
tools/bin/py tools/pipeline/tighten_text_boxes.py <JOB_ID> [--fps 10] [--tol 70] [--outline 0.14] [--min-ok 0.5]
tools/bin/py tools/pipeline/detect_onscreen_text.py <JOB_ID> [--fps 4] [--min-conf 0.45] [--languages en-US] [--pad 0.008] [--max-gap 1] [--min-overlay 1.0] [--merge-gap 3.0]
tools/bin/py tools/pipeline/assignments_to_xlsx.py <JOB_ID> [--from-xlsx]
tools/bin/py tools/pipeline/mix_audio.py <JOB_ID> [mix|fit] [--lang az] [--max-tempo 1.15] [--no-tempo] [--duck-db -20] [--gap-db -8] [--ambient-db 0] [--tts-db 0] [--out dub_mix.wav] [--strict]
tools/bin/download.sh <url> [--dry-run] [extra yt-dlp args]
```

## Notes per script

- **diarize.py renumbers segment ids** when it splits a segment at a speaker change (whisper often merges a quick
  question and answer into one segment). Run it BEFORE translation; never re-run it after translation/TTS exist,
  or ids will no longer match `translation.*.json` and `voices/tts/`.
- `speakers.json` keeps `label`, `gender`, `ageRange` null: the transcriber/voice-director fills them after listening
  to `transcript/speaker_samples/SPKn.wav` and reading the lines. Extra keys (`method`, `threshold`, `segmentCount`,
  `firstStart`, `samplePath`) are diagnostics.
- `burned_in_region.json` extra keys: `band` (bottom/top), `diagnostics` per band, `otherRegions`, `staticOverlays`
  (logos/watermarks that were ignored), `textSamples` (OCR text with time, shows the burned-in language).
  `region` is null when `detected` is false.
- `detect_onscreen_text.py` finds on-screen text that is NOT the speech subtitles (title in the letterbox bar, list
  labels, captions) so the render can blur it and draw the translation. Run it after `track_burned_subs.py` (the
  track is what keeps the speech captions out). Each item: `start`, `end`, `box` (normalized, padded union),
  `lines`, `align`, `color` (estimated fill), `source`, `kind` (`title|caption|label|watermark|scene`), `translate`
  (default: true for title/caption/label, false for watermark, scene, numbers and 1-2 character texts), `samples`.
  Diagnostics: `reason` (why this kind), `lineDetails` (per line text, box, color: multi-color titles),
  `inBar`, `movement`, `conf`, `consistency`; top level `pictureArea` (letterbox detection), `speechFilter`.
  The translator adds the translation per item; the visual-analyst may flip `translate` after looking at frames.
- `mix_audio.py` is for previews and as a fallback. The final mix normally happens in Remotion with the same levels
  (`assets/settings.json`: `ambientDb`, `originalVocalsDuckDb`, `originalVocalsGapDb`). Kickoff
  `keepOriginalVoices: false` (or `--no-original-vocals`) leaves `vocals.wav` out of the mix.
- `fit` status: `ok` (fits), `tempo` (fits with atempo <= 1.15), `too_long` (shorten the translation and regenerate
  the clip), `missing` (no clip yet). The mixer applies the atempo automatically unless `--no-tempo`.

## Typical run

```
JOB=$(node tools/bin/dubbai.mjs new input/clip.mp4)
tools/bin/py tools/pipeline/extract_audio.py $JOB
tools/bin/py tools/pipeline/separate.py $JOB
tools/bin/py tools/pipeline/transcribe.py $JOB
tools/bin/py tools/pipeline/diarize.py $JOB
tools/bin/py tools/pipeline/detect_burned_subs.py $JOB
tools/bin/py tools/pipeline/track_burned_subs.py $JOB
```

Measured on the 29 s two-speaker test clip (M4 Pro, warm caches): extract 0.3 s, separate 12 s (mps),
transcribe 4 s (cold weights from the external SSD: up to 50 s), diarize 9 s, burned subs 7 s (60 frames),
xlsx 0.4 s, mix 1 s.
