# Codex CLI

Installed at `~/.local/bin/codex`. Used by the chef as a coding worker (see `docs/SUBAGENTS.md`).

```
codex exec --cd <folder> --sandbox workspace-write "<task with files, constraints and acceptance check>"
```

- Give one clear coding task, the folder it may touch, and how to verify (a command that must pass).
- Always remind it: English code, never the em dash character, follow `AGENTS.md`.
- Review its diff and run the check yourself before accepting. Log the result in the job (if job related).
