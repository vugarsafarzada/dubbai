# ElevenLabs (voice-over)

Owner rule (2026-12-01): use the **MCP only**. The REST fallback below is retired: never use it and never ask the owner
for an `ELEVENLABS_API_KEY`. If the MCP is not authorized, ask the owner to run `/mcp` and authorize `elevenlabs`.

1. **ElevenLabs MCP** (preferred). Hosted server `https://api.elevenlabs.io/v1/mcp`, already in the owner's Claude
   config as `elevenlabs`. It uses OAuth: the owner must authorize it once with `/mcp` in an interactive Claude Code
   session. Find its tools with ToolSearch query `elevenlabs`. Tools DubbAI uses:
   - `creative_list_voices` (search account and library voices; filter `languages`, `gender`, `age`; paged)
   - `creative_generate_speech` (TTS; returns when generation starts, poll `creative_get_flow_run_status`)
   - `creative_design_voice` + `creative_save_designed_voice` (design a new voice; spends credits, owner approves)
   - `account_get_usage` (credits left before a long job)
   Generations land on an ElevenLabs flow: create one flow per job (`creative_create_flow`) and reuse its id.
   Never repeat a generation call to retry (it charges again). Save generated audio into
   `progress/<JOB_ID>/voices/tts/<segment id>.mp3` (download it there if the tool returns a URL).
2. **REST fallback (retired, do not use)**: `node tools/elevenlabs/tts.mjs <JOB_ID> [--only s0001,s0002] [--force] [--dry-run]`
   Needs `ELEVENLABS_API_KEY` in `ROOT/.env` (see `.env.example`). Skips clips that already exist unless `--force`.
   Writes `voices/tts/manifest.json` (voice + text per clip). Enforces: only voices from `assets/voice-cast/cast.json`,
   voice per speaker from `voices/voice_assignments.json`.

## Model and settings

- Model: `assets/settings.json` `elevenlabsModel` (default `eleven_v3`: audio tags, 70+ languages incl. Azerbaijani `az`).
  A newer model (v4) may exist; test it on one clip before switching the default, log the result in `LESSONS.md`.
- Endpoint: `POST /v1/text-to-speech/{voice_id}?output_format=mp3_44100_128`, body `text`, `model_id`,
  `language_code`, `voice_settings {stability, similarity_boost, style, use_speaker_boost, speed}`, `seed`,
  `previous_text`, `next_text`. Max 5000 characters per request.
- `speed` range 0.7 to 1.2. Per-voice defaults live in the cast entry `settings`. Keep them fixed for a speaker.
- Lower stability = more expressive, higher = more stable. Start at 0.5 for dubbing.

## Emotion with audio tags (v3)

Only when kickoff `speakingEmotions` is `true` (or missing). With `false` the `tts` text is plain `target`, no tags,
voice default settings (owner rule 2026-12-02).

Put tags in the `tts` text of each segment (translator writes them, voice-director adjusts):

| need | tags |
|---|---|
| emotion | `[excited]` `[happily]` `[sad]` `[angry]` `[nervously]` `[curious]` `[sarcastic]` `[mischievously]` `[tired]` |
| delivery | `[whispers]` `[shouting]` `[crying]` `[sighs]` `[exhales]` |
| laughing while talking | `[amused]` `[happily]` (laugh sounds come from the original vocal bed, see CLAUDE.md) |
| non-verbal (use rarely) | `[laughs]` `[starts laughing]` `[snorts]` `[gulps]` |

- Tags work best when they fit the voice's character. Descriptive tags (`[low, tired voice]`) also work.
- No SSML `<break>`: use `...` or sentence structure for pauses.
- Punctuation and CAPS shape delivery too.
- Do not use sound effect tags (`[applause]`, `[explosion]`): the real ambient comes from the original.

## Voices (REST)

- List/search the account's voices: `GET https://api.elevenlabs.io/v2/voices?search=<text>` (header `xi-api-key`).
  Use it to fetch voice ids the owner names, then add them to `assets/voice-cast/cast.json`.
