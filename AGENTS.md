# AGENTS.md (Codex and any other AI)

This repo is **DubbAI**, the owner's personal video dubbing tool. The full rules live in **`CLAUDE.md`**: read it
first, it applies to every AI working here, not only Claude. Then read `docs/CONVENTIONS.md`, `docs/PIPELINE.md`
and `docs/SUBAGENTS.md`.

The short version:
- Never use the em dash character (U+2014) anywhere. Check: `node tools/bin/dubbai.mjs lint-dash`.
- Talk to the owner in Azerbaijani; code, docs, file names, logs in English.
- Stay inside the folder or job you were given (`progress/<JOB_ID>/` for job work).
- Log everything for a job via `node tools/bin/dubbai.mjs log <JOB_ID> <agent> "<message>"`.
- Never overwrite `output/<JOB_ID>/vN.mp4` files. Never edit `job.json` by hand, use `tools/bin/dubbai.mjs`.
- Append tool gotchas you fix to `tools/<tool>/LESSONS.md`.
- If you were launched by the chef for a coding task: do exactly that task, run its acceptance check, and report the
  changed files.
