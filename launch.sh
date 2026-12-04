#!/bin/bash
cd "$(dirname "$0")"
# Pin Node so PM2 boot (minimal PATH) does not fall back to system Node.
# Adjust if your Node lives elsewhere (e.g. nvm).
export PATH="${HOME}/.nvm/versions/node/v26.12.1/bin:$PATH"

# Public URL path prefix. Empty = site root (/).
# For a tunnel path, set e.g. BASE_PATH=/chariot (must match build + tunnel).
# Override at runtime: BASE_PATH=/chariot ./launch.sh
BASE_PATH="${BASE_PATH:-}"

# Bind localhost for cloudflared; cookies auto-secure when X-Forwarded-Proto=https
HOST=127.0.0.1 BASE_PATH="$BASE_PATH" NODE_ENV=production node server/index.js
