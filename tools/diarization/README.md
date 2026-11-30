# Speaker diarization

Who speaks when: `tools/bin/py tools/pipeline/diarize.py <JOB_ID> [--num-speakers N] [--method auto|pyannote|ecapa]`

Writes `speaker` into every segment of `transcript/segments.json`, `transcript/speakers.json`
(SPK1, SPK2, ... in order of first appearance, `totalSeconds`, `sampleSegments`; `label`, `gender`, `ageRange` are
left null for the AI to fill) and `transcript/speaker_samples/SPKn.wav` (5 to 10 s of each voice, from the demucs
vocals) so the chef/voice-director can listen and describe each person.

Segments that contain a speaker change are split at word boundaries and ids are renumbered. Run diarization before
translation, never after.

## Methods

1. **pyannote** (`pyannote/speaker-diarization-3.1`): best quality, handles overlaps and many speakers. Used
   automatically when an HF token is available. Gated model, needs the owner's one-time approval (below).
2. **ecapa** (fallback, no token): speechbrain `spkrec-ecapa-voxceleb` embeddings per phrase (segments split at
   sentence punctuation or pauses >= 0.3 s; phrases > 4 s cut into ~2 s word windows), agglomerative clustering
   (average linkage, cosine distance threshold `--threshold 0.7`), clusters under `--min-speaker-seconds 1.5` merged
   into the closest speaker, phrases < 0.8 s assigned to the nearest speaker afterwards.

`speakers.json` also stores diagnostics: for ecapa `meanIntraSimilarity` (same speaker, want > 0.6) and
`maxCentroidSimilarity` (between speakers, want < 0.45). If two different people got merged, re-run with
`--num-speakers N` (count them from the video) or a lower `--threshold` (0.6); if one person was split in two, use a
higher threshold (0.8) or `--num-speakers`.

## Enable pyannote (owner, one time)

1. Log in at https://huggingface.co and open these pages, click "Agree and access repository" on each:
   - https://huggingface.co/pyannote/speaker-diarization-3.1
   - https://huggingface.co/pyannote/segmentation-3.0
2. Create a token: https://huggingface.co/settings/tokens -> "Create new token" -> type **Read**.
3. Put it into `ROOT/.env` (never commit this file):
   ```
   HF_TOKEN=hf_xxxxxxxxxxxxxxxxxxxxxxxxx
   ```
4. Test: `tools/bin/py tools/pipeline/diarize.py <JOB_ID> --method pyannote`. The log must say
   `pyannote ran on mps` (or cpu). In `auto` mode a failing pyannote falls back to ecapa and logs why.

The script reads `HF_TOKEN` (or `HUGGINGFACE_TOKEN`) from the environment first, then from `ROOT/.env`.

## Checks

- Listen to every `speaker_samples/SPKn.wav`: one voice per file.
- `speakers.json` counts vs what you see in the video. Short interjections ("Yes.") by a third person may be merged
  into a main speaker by the 1.5 s rule; fix by hand in `segments.json` if it matters for casting.
