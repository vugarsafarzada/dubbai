#!/usr/bin/env bash
# DubbAI first-time setup. Safe to run again: it never overwrites existing personal files.
# Usage: tools/bin/init.sh [--skip-brew] [--skip-models]
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
SKIP_BREW=0; SKIP_MODELS=0
for a in "$@"; do case "$a" in --skip-brew) SKIP_BREW=1;; --skip-models) SKIP_MODELS=1;; esac; done
say() { printf '\n== %s\n' "$1"; }

say "Platform"
if [ "$(uname -s)" != "Darwin" ] || [ "$(uname -m)" != "arm64" ]; then
  echo "DubbAI needs macOS on Apple Silicon (mlx-whisper and Apple Vision OCR). Found $(uname -s) $(uname -m)."; exit 1
fi
echo "macOS $(sw_vers -productVersion) arm64"

say "System tools"
need=()
for c in node ffmpeg yt-dlp uv; do command -v "$c" >/dev/null || need+=("$c"); done
if [ ${#need[@]} -gt 0 ]; then
  if [ "$SKIP_BREW" = 1 ] || ! command -v brew >/dev/null; then echo "Missing: ${need[*]}. Install them (Homebrew: brew install ${need[*]})."; exit 1; fi
  brew install "${need[@]}"
fi
node -e 'const [M]=process.versions.node.split(".").map(Number); if (M<20){console.error("Node >= 20 required");process.exit(1)}'
echo "node $(node --version), $(ffmpeg -version | head -1 | cut -d' ' -f1-3), yt-dlp $(yt-dlp --version), $(uv --version)"

say "Personal assets (copied from templates/assets only where missing)"
mkdir -p assets input output progress gui/data
( cd templates/assets && find . -type f ) | while read -r f; do
  if [ ! -e "assets/$f" ]; then mkdir -p "assets/$(dirname "$f")"; cp "templates/assets/$f" "assets/$f"; echo "  + assets/${f#./}"; fi
done
[ -f .env ] || { cp .env.example .env; echo "  + .env (fill in your keys)"; }

say "Python env (tools/python, Python 3.12)"
( cd tools/python && UV_CACHE_DIR="$ROOT/tools/cache/uv" uv sync )

say "Remotion (tools/remotion)"
if [ -f tools/remotion/package.json ]; then ( cd tools/remotion && { [ -f package-lock.json ] && npm ci || npm install; } ); else echo "tools/remotion/package.json missing, skipped"; fi

if [ "$SKIP_MODELS" = 0 ]; then
  say "Whisper model download (about 1.6 GB, into tools/cache/huggingface)"
  MODEL="$(node tools/bin/dubbai.mjs settings whisperModel | tr -d '"')"
  "$ROOT/tools/bin/py" -c "from huggingface_hub import snapshot_download; snapshot_download('$MODEL')"
fi

chmod +x tools/bin/*.sh tools/bin/py tools/bin/dubbai.mjs gui/start.sh 2>/dev/null || true

say "Health check"
tools/bin/doctor.sh || true
cat <<'MSG'

Next (see SETUP.md):
  1. ElevenLabs: authorize the elevenlabs MCP (/mcp in Claude Code) or put ELEVENLABS_API_KEY in .env
  2. Add your ElevenLabs voices to assets/voice-cast/cast.json (or GUI > Assets)
  3. Optional: HF_TOKEN in .env for pyannote diarization
  4. Start: gui/start.sh  (http://localhost:4747)  and/or  claude  in this folder
MSG
