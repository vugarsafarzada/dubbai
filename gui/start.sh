#!/usr/bin/env bash
# Start the DubbAI GUI (http://localhost:<assets/settings.json guiPort>, default 4747).
set -euo pipefail
cd "$(dirname "$0")/.."
exec node gui/server.mjs "$@"
