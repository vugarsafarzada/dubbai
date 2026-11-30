"""Shared helpers for DubbAI pipeline scripts.

Every script: first positional arg is <JOB_ID>, reads/writes only inside progress/<JOB_ID>/,
logs through tools/bin/dubbai.mjs, exits non-zero with a clear message on failure.
Contract: docs/CONVENTIONS.md
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import time
import traceback
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

# Model caches must stay inside the repo even if a script is started without tools/bin/py.
os.environ.setdefault("HF_HOME", str(ROOT / "tools" / "cache" / "huggingface"))
os.environ.setdefault("TORCH_HOME", str(ROOT / "tools" / "cache" / "torch"))
os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

DUBBAI = ROOT / "tools" / "bin" / "dubbai.mjs"
SETTINGS = ROOT / "assets" / "settings.json"
EM_DASH = chr(0x2014)  # never typed literally (owner rule)
JOB_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")


class PipelineError(Exception):
    """Expected failure with a human readable message."""


def no_dash(s: str) -> str:
    return str(s).replace(EM_DASH, "-")


class Job:
    def __init__(self, job_id: str, agent: str):
        if not job_id or not JOB_ID_RE.match(job_id) or ".." in job_id:
            raise PipelineError(f"invalid JOB_ID: {job_id!r}")
        self.id = job_id
        self.agent = agent
        self.dir = ROOT / "progress" / job_id
        if not (self.dir / "job.json").exists():
            raise PipelineError(f"job not found: progress/{job_id}/job.json (create it with dubbai.mjs new)")

    def path(self, *parts: str) -> Path:
        p = self.dir.joinpath(*parts)
        return p

    def rel(self, p: Path) -> str:
        try:
            return str(Path(os.path.abspath(p)).relative_to(os.path.abspath(self.dir)))
        except ValueError:
            return str(p)

    def job_json(self) -> dict:
        return json.loads((self.dir / "job.json").read_text())

    def log(self, msg: str) -> None:
        msg = no_dash(msg)
        print(f"[{self.agent}] {msg}", file=sys.stderr, flush=True)
        try:
            subprocess.run(
                ["node", str(DUBBAI), "log", self.id, self.agent, msg],
                check=True, capture_output=True, text=True,
            )
        except Exception as e:  # logging must never kill the pipeline
            print(f"[{self.agent}] WARN: could not write PROGRESS_LOG ({e})", file=sys.stderr)

    def source_file(self) -> Path:
        src_dir = self.path("source")
        cands = sorted(p for p in src_dir.glob("input*") if p.name != "probe.json")
        if not cands:
            raise PipelineError(f"no source/input.* in {self.rel(src_dir)}")
        src = cands[0]
        if not src.exists():
            raise PipelineError(f"source symlink is broken: {src} -> {os.readlink(src)}")
        if src.is_dir():
            raise PipelineError("source is a folder; pick one media file from it and create a job for that file")
        return src


def settings() -> dict:
    try:
        return json.loads(SETTINGS.read_text())
    except Exception:
        return {}


def read_json(p: Path) -> dict:
    if not p.exists():
        raise PipelineError(f"missing input file: {p}")
    return json.loads(p.read_text())


def write_json(p: Path, data) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(p.suffix + ".tmp")
    tmp.write_text(no_dash(json.dumps(data, ensure_ascii=False, indent=2)) + "\n")
    tmp.replace(p)


def run(cmd: list, what: str = "", capture: bool = True) -> subprocess.CompletedProcess:
    """Run a command, raise PipelineError with the stderr tail on failure."""
    cmd = [str(c) for c in cmd]
    res = subprocess.run(cmd, capture_output=capture, text=True)
    if res.returncode != 0:
        tail = (res.stderr or "").strip().splitlines()[-8:] if capture else []
        raise PipelineError(f"{what or cmd[0]} failed (exit {res.returncode}): " + " | ".join(tail))
    return res


def ffprobe_duration(p: Path) -> float:
    r = run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of",
             "default=noprint_wrappers=1:nokey=1", p], "ffprobe")
    try:
        return float(r.stdout.strip())
    except ValueError:
        raise PipelineError(f"ffprobe could not read duration of {p}")


def fmt_t(sec: float) -> str:
    return f"{sec:.1f}s"


def make_parser(prog: str, description: str) -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog=prog, description=description,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("job_id", metavar="JOB_ID", help="job folder name under progress/")
    ap.add_argument("--agent", default=None, help="agent name used in PROGRESS_LOG (default per script)")
    return ap


def main_wrapper(fn, default_agent: str, parser: argparse.ArgumentParser, argv=None):
    """Parse args, build Job, run fn(job, args), log start/finish, map errors to exit codes."""
    args = parser.parse_args(argv)
    name = parser.prog
    try:
        job = Job(args.job_id, args.agent or default_agent)
    except PipelineError as e:
        print(f"{name}: ERROR: {e}", file=sys.stderr)
        sys.exit(1)
    t0 = time.time()
    job.log(f"{name} started")
    try:
        fn(job, args)
    except PipelineError as e:
        job.log(f"{name} FAILED after {fmt_t(time.time() - t0)}: {e}")
        print(f"{name}: ERROR: {e}", file=sys.stderr)
        sys.exit(1)
    except KeyboardInterrupt:
        job.log(f"{name} interrupted by user")
        sys.exit(130)
    except Exception as e:  # unexpected: keep traceback in tmp for debugging
        tb = traceback.format_exc()
        errf = job.path("tmp", f"{name}.error.txt")
        errf.parent.mkdir(parents=True, exist_ok=True)
        errf.write_text(tb)
        job.log(f"{name} CRASHED after {fmt_t(time.time() - t0)}: {type(e).__name__}: {e} (traceback in {job.rel(errf)})")
        print(tb, file=sys.stderr)
        sys.exit(1)
    job.log(f"{name} finished in {fmt_t(time.time() - t0)}")
