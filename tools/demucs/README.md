# Demucs (vocals / ambient separation)

Splits the original audio into speech (`vocals`) and everything else (`ambient`: music, effects, room, laughter of
the crowd). The dub keeps `ambient` at full level and the original vocals ducked under the new voice, like TV dubbing.

- Script: `tools/bin/py tools/pipeline/separate.py <JOB_ID> [--device auto|mps|cpu] [--model htdemucs] [--shifts 1]`
- Runs `python -m demucs.separate -n htdemucs --two-stems vocals --float32 --clip-mode none -d mps -o tmp/demucs`,
  falls back to cpu if mps fails, then converts the 44.1 kHz float stems to 48 kHz stereo pcm_s16le:
  `audio/vocals.wav`, `audio/ambient.wav` (= demucs `no_vocals`), plus `audio/vocals_16k_mono.wav` for whisper and
  diarization. Raw stems in `tmp/demucs/` are deleted unless `--keep-tmp`. Device logs: `tmp/demucs_<device>.log`.
- Weights: this demucs build (4.1.0) downloads `adefossez/HTDemucs` from Hugging Face into
  `tools/cache/huggingface` (not TORCH_HOME).

## Models

| model | speed (29 s clip, M4 Pro mps) | when |
|---|---|---|
| `htdemucs` (default) | about 12 s warm | everything |
| `htdemucs_ft` | about 4x slower (bag of 4) | vocals bleed into ambient or music bleeds into vocals |
| `--shifts 2..5` | linear slowdown | slightly cleaner stems, final renders of important videos |

Long videos: demucs processes in chunks, memory is fine on mps; expect roughly 0.3 to 0.5x realtime warm.

## Checks

- `ffmpeg -i audio/ambient.wav -af volumedetect -f null -` : ambient should be quieter than vocals in talk scenes.
- Listen to 10 s of `ambient.wav` around speech: if words are audible there, try `--model htdemucs_ft`.
