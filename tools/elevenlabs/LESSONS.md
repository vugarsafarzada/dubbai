# ElevenLabs lessons

Format: `YYYY-MM-DD: symptom -> cause -> fix`

- 2026-11-30: MCP tools not visible in a non-interactive session -> hosted MCP uses OAuth and was not authorized ->
  owner runs `/mcp` in an interactive Claude Code session and authorizes `elevenlabs`; meanwhile use `tts.mjs` with
  `ELEVENLABS_API_KEY`.
- 2026-11-30: ElevenLabs web showed Claude Code as connected but `claude mcp list` said "Needs authentication" -> the local OAuth token had expired, the account-side grant was still there -> `/mcp` > elevenlabs > Authenticate in an interactive session fixed it in one step. Check `claude mcp list` first when MCP tools are missing.
- 2026-11-30: `creative_list_voices` with page_size 100 returns ~80 KB (too big for context) -> save/inspect with jq, or filter by `languages`/`gender` and smaller pages.
- 2026-12-01: MCP `creative_generate_speech` defaults to `generations_count` 2 (two takes, both charged, 1 credit per character per take on eleven_v3, tags included) and exposes no voice_settings/seed -> keep 2 takes for dubbing (pick the take that fits the slot), estimate first with `estimate_only`; voice settings are the voice defaults, identical across calls.
- 2026-12-01: `creative_get_flow_run_status` returns ~4 KB per take (content_url, media, voice) -> poll many sessions in ONE call (max 20) and download each take right away with curl (signed URLs expire after a few hours) into `tmp/voice-director/takes/`.
- 2026-12-01: eleven_v3 clips often carry 0.1-0.6 s of leading/trailing silence, which `mix_audio.py fit` counts as clip length -> trim edge silence (silencedetect -40 dB, keep 40 ms lead / 60 ms tail) before the fit check; this rescued s0003b/s0006/s0007 without atempo.
- 2026-12-01: language spot check with `creative_transcribe_audio` (asset upload -> PUT -> finalize with flow_id -> connect_from): Scribe labels Azerbaijani as `tur` with low probability; judge by the az-specific spellings (ə, -də, idi), not by `language_code`.
