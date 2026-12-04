#!/bin/bash
cd /home/huy/GitHub/pm2-guimanager/
# Bind localhost for cloudflared; cookies auto-secure when X-Forwarded-Proto=https
HOST=127.0.0.1 NODE_ENV=production node server/index.js
