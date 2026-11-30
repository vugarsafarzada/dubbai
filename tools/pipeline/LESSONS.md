# Pipeline lessons

Format: `YYYY-MM-DD: symptom -> cause -> fix`

- 2026-11-30: `lint-dash` failed on `_common.py` although the source used a unicode escape for the em dash ->
  the agent file writing tools (Write tool and even heredocs typed by the agent) decode such escapes into the literal
  character -> build it in code as `chr(0x2014)` and run `node tools/bin/dubbai.mjs lint-dash tools` after every edit.
- 2026-11-30: a `for s in "x.py $JOB" ...; do tools/bin/py tools/pipeline/$s; done` loop failed instantly -> the shell
  is zsh, which does not word-split `$s` -> run such loops with `bash -c '...'` or use arrays.
- 2026-11-30: `Job.rel()` printed absolute paths for `source/input.mp4` -> `Path.resolve()` followed the symlink into
  `input/` -> use `os.path.abspath` (no symlink resolution) for job-relative paths.
- 2026-11-30: the machine is shared with other agents (Remotion renders); timings vary 3x between runs. Compare
  timings only from the same session.
