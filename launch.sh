#!/bin/bash
cd /home/huy/GitHub/lookout/
# Pin Node so PM2 boot (minimal PATH) does not fall back to system Node
export PATH="/home/huy/.nvm/versions/node/v26.12.1/bin:$PATH"

# Public URL path prefix. Empty = site root (/).
# For a tunnel path, set e.g. BASE_PATH=/path (must match build + tunnel).
# Override at runtime: BASE_PATH=/path ./launch.sh
BASE_PATH="${BASE_PATH:-}"

# Bind localhost for cloudflared; cookies auto-secure when X-Forwarded-Proto=https
HOST=127.0.0.1 BASE_PATH="$BASE_PATH" NODE_ENV=production node server/index.js
