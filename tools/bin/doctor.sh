#!/usr/bin/env bash
# DubbAI health check: verifies every tool is installed and runnable.
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
ok=0; bad=0
check() { local name="$1"; shift; if out="$("$@" 2>&1)"; then echo "OK   $name  $(echo "$out" | head -1)"; ok=$((ok+1)); else echo "FAIL $name  $(echo "$out" | tail -1)"; bad=$((bad+1)); fi; }
check node node --version
check ffmpeg ffmpeg -version
check ffprobe ffprobe -version
check yt-dlp yt-dlp --version
check codex codex --version
check claude claude --version
check python-venv "$ROOT/tools/bin/py" -c "import sys; print(sys.version.split()[0])"
check mlx-whisper "$ROOT/tools/bin/py" -c "import mlx_whisper; print('mlx_whisper ok')"
check demucs "$ROOT/tools/bin/py" -c "import demucs; print('demucs', demucs.__version__)"
check pyannote "$ROOT/tools/bin/py" -W ignore -c "import pyannote.audio as p; print('pyannote', p.__version__)"
check ocrmac "$ROOT/tools/bin/py" -c "import ocrmac; print('ocrmac ok')"
check openpyxl "$ROOT/tools/bin/py" -c "import openpyxl; print('openpyxl', openpyxl.__version__)"
check remotion bash -c "cd '$ROOT/tools/remotion' && npx --no-install remotion versions >/dev/null && echo remotion ok"
check artcraft test -d "/Applications/ArtCraft Launcher.app"
check whisper-model bash -c "ls '$ROOT/tools/cache/huggingface/hub' | grep -i whisper"
if [ -f "$ROOT/.env" ] && grep -q '^ELEVENLABS_API_KEY=.\+' "$ROOT/.env"; then echo "OK   elevenlabs-key  set in .env"; else echo "INFO elevenlabs-key  not set (MCP needs /mcp auth, or put key in .env)"; fi
if [ -f "$ROOT/.env" ] && grep -q '^HF_TOKEN=.\+' "$ROOT/.env"; then echo "OK   hf-token  set (pyannote enabled)"; else echo "INFO hf-token  not set (diarization uses ECAPA fallback)"; fi
check em-dash node "$ROOT/tools/bin/dubbai.mjs" lint-dash "$ROOT"
echo "---- $ok ok, $bad failed"
[ "$bad" -eq 0 ]
