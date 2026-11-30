#!/bin/sh
# Download a video from a URL into ROOT/input/ with yt-dlp and print the final file path.
# Usage: tools/bin/download.sh <url> [--dry-run] [extra yt-dlp args...]
#   --dry-run   resolve the video and print the path it WOULD get (no download)
# Then: node tools/bin/dubbai.mjs new "<printed path>" --url "<url>"
set -eu
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
if [ $# -lt 1 ] || [ "$1" = "-h" ] || [ "$1" = "--help" ]; then
  sed -n '2,5p' "$0" | sed 's/^# \{0,1\}//'
  exit 0
fi
URL="$1"; shift
DRY=0
if [ "${1:-}" = "--dry-run" ]; then DRY=1; shift; fi
command -v yt-dlp >/dev/null 2>&1 || { echo "download.sh: yt-dlp not found (brew install yt-dlp)" >&2; exit 1; }
command -v ffmpeg >/dev/null 2>&1 || { echo "download.sh: ffmpeg not found (needed to merge video+audio)" >&2; exit 1; }
mkdir -p "$ROOT/input"
OUT_TMPL="$ROOT/input/%(title).80s.%(ext)s"
# Prefer H.264 + AAC up to 1080p (AV1/VP9/Opus in mp4 do not play in QuickTime and are slower to render).
# Override with DUBBAI_YTDLP_SORT="" (yt-dlp default) or any -S expression.
SORT="${DUBBAI_YTDLP_SORT-res:1080,vcodec:h264,acodec:aac}"
set -- ${SORT:+-S "$SORT"} "$@"
if [ "$DRY" = 1 ]; then
  yt-dlp --no-playlist --restrict-filenames -f "bv*+ba/b" --merge-output-format mp4 \
    -o "$OUT_TMPL" --simulate --print filename "$@" "$URL"
  exit $?
fi
LOG="$ROOT/input/.yt-dlp.last.log"
if ! FILE="$(yt-dlp --no-playlist --restrict-filenames -f "bv*+ba/b" --merge-output-format mp4 \
    -o "$OUT_TMPL" --no-progress --print after_move:filepath "$@" "$URL" 2>"$LOG")"; then
  echo "download.sh: yt-dlp failed for $URL" >&2
  tail -n 15 "$LOG" >&2
  exit 1
fi
FILE="$(printf '%s\n' "$FILE" | tail -n 1)"
if [ -z "$FILE" ] || [ ! -f "$FILE" ]; then
  echo "download.sh: yt-dlp finished but no file was reported (see $LOG)" >&2
  exit 1
fi
rm -f "$LOG"
echo "$FILE"
