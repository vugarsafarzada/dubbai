# ElevenLabs lessons

Format: `YYYY-MM-DD: symptom -> cause -> fix`

- 2026-11-30: MCP tools not visible in a non-interactive session -> hosted MCP uses OAuth and was not authorized ->
  owner runs `/mcp` in an interactive Claude Code session and authorizes `elevenlabs`; meanwhile use `tts.mjs` with
  `ELEVENLABS_API_KEY`.
- 2026-11-30: ElevenLabs web showed Claude Code as connected but `claude mcp list` said "Needs authentication" -> the local OAuth token had expired, the account-side grant was still there -> `/mcp` > elevenlabs > Authenticate in an interactive session fixed it in one step. Check `claude mcp list` first when MCP tools are missing.
- 2026-11-30: `creative_list_voices` with page_size 100 returns ~80 KB (too big for context) -> save/inspect with jq, or filter by `languages`/`gender` and smaller pages.
