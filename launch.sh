#!/bin/bash
cd /home/huy/GitHub/pm2-guimanager/
# Pin Node so PM2 boot (minimal PATH) does not fall back to system Node
export PATH="/home/huy/.nvm/versions/node/v26.12.1/bin:$PATH"
# Bind localhost for cloudflared; cookies auto-secure when X-Forwarded-Proto=https
HOST=127.0.0.1 NODE_ENV=production node server/index.js
