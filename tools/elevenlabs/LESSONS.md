# ElevenLabs lessons

Format: `YYYY-MM-DD: symptom -> cause -> fix`

- 2026-11-30: MCP tools not visible in a non-interactive session -> hosted MCP uses OAuth and was not authorized ->
  owner runs `/mcp` in an interactive Claude Code session and authorizes `elevenlabs`; meanwhile use `tts.mjs` with
  `ELEVENLABS_API_KEY`.
