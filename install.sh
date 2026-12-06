#!/usr/bin/env bash
# LOOKOUT — install & setup
# Usage:
#   ./install.sh              # interactive (asks before privileged steps)
#   ./install.sh --yes        # non-interactive; enable recommended privileged steps
#   ./install.sh --no-start   # build + configure, but do not pm2 start
#   ./install.sh --help

set -euo pipefail

YES=0
START=1
SKIP_SUDO=0
SKIP_DOCKER=0

usage() {
  cat <<'EOF'
LOOKOUT — install & setup
Usage:
  ./install.sh              # interactive (asks before privileged steps)
  ./install.sh --yes        # non-interactive; accept privileged setup prompts
  ./install.sh --no-start   # build + configure, but do not pm2 start
  ./install.sh --skip-docker
  ./install.sh --skip-sudo
  ./install.sh --help
EOF
  exit 0
}

for arg in "$@"; do
  case "$arg" in
    -y|--yes) YES=1 ;;
    --no-start) START=0 ;;
    --skip-sudo) SKIP_SUDO=1 ;;
    --skip-docker) SKIP_DOCKER=1 ;;
    -h|--help) usage ;;
    *)
      echo "Unknown option: $arg" >&2
      usage
      ;;
  esac
done

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

log() { printf '\n==> %s\n' "$*"; }
ok() { printf '    ✓ %s\n' "$*"; }
warn() { printf '    ! %s\n' "$*" >&2; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

ask() {
  # ask "prompt" -> returns 0 if yes
  local prompt="$1"
  if [[ "$YES" -eq 1 ]]; then
    return 0
  fi
  local reply
  read -r -p "    $prompt [y/N] " reply
  [[ "$reply" =~ ^[Yy]([Ee][Ss])?$ ]]
}

load_nvm() {
  export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
  if [[ -s "$NVM_DIR/nvm.sh" ]]; then
    # shellcheck disable=SC1091
    . "$NVM_DIR/nvm.sh"
  fi
}

ensure_node() {
  log "Checking Node.js"
  load_nvm

  if ! command -v node >/dev/null 2>&1; then
    if [[ -s "$NVM_DIR/nvm.sh" ]]; then
      warn "Node not on PATH; installing Node 26 via nvm"
      nvm install 26
      nvm use 26
    else
      die "Node.js not found. Install Node 20+ (nvm recommended), then re-run ./install.sh"
    fi
  fi

  local major
  major="$(node -p 'process.versions.node.split(".")[0]')"
  if [[ "$major" -lt 20 ]]; then
    if command -v nvm >/dev/null 2>&1 || [[ -s "$NVM_DIR/nvm.sh" ]]; then
      warn "Node $(node -v) is too old; switching to Node 26 via nvm"
      load_nvm
      nvm install 26
      nvm use 26
    else
      die "Need Node.js 20+ (found $(node -v))"
    fi
  fi

  NODE_BIN="$(command -v node)"
  NODE_DIR="$(cd "$(dirname "$NODE_BIN")" && pwd)"
  ok "Using $NODE_BIN ($(node -v))"
  command -v npm >/dev/null 2>&1 || die "npm not found beside node"
  ok "npm $(npm -v)"
}

ensure_pm2() {
  log "Checking PM2"
  if ! command -v pm2 >/dev/null 2>&1; then
    warn "PM2 not found; installing globally"
    npm install -g pm2
  fi
  ok "pm2 $(pm2 -v)"
}

check_build_tools() {
  log "Checking native build tools (node-pty)"
  local missing=()
  command -v python3 >/dev/null 2>&1 || missing+=(python3)
  command -v make >/dev/null 2>&1 || missing+=(make)
  command -v g++ >/dev/null 2>&1 || missing+=(g++)
  if [[ "${#missing[@]}" -gt 0 ]]; then
    die "Missing: ${missing[*]} — node-pty is compiled on Linux. Install build tools (e.g. sudo apt install build-essential python3), then re-run ./install.sh"
  fi
  ok "python3, make, g++ found"
}

setup_env() {
  log "Checking .env"
  if [[ -f "$ROOT/.env" ]]; then
    ok ".env exists (BASE_PATH left unchanged)"
  else
    cp "$ROOT/.env.example" "$ROOT/.env"
    ok "Created .env from .env.example (set BASE_PATH there for a tunnel path prefix, then rebuild)"
  fi
}

npm_build() {
  log "Installing npm dependencies"
  npm install
  ok "node_modules ready"

  log "Building frontend"
  npm run build
  ok "dist/ built"
}

write_launch() {
  log "Writing launch.sh"
  cat > "$ROOT/launch.sh" <<EOF
#!/bin/bash
cd "$ROOT/"
# Pin Node so PM2 boot (minimal PATH) does not fall back to system Node
export PATH="$NODE_DIR:\$PATH"

# BASE_PATH (public URL prefix) is read from .env in this directory.

# Bind localhost for cloudflared; cookies auto-secure when X-Forwarded-Proto=https
HOST=127.0.0.1 NODE_ENV=production node server/index.js
EOF
  chmod +x "$ROOT/launch.sh"
  ok "launch.sh → $ROOT (Node bin: $NODE_DIR)"
}

setup_docker() {
  [[ "$SKIP_DOCKER" -eq 1 ]] && return 0
  log "Docker access"
  if ! command -v docker >/dev/null 2>&1; then
    warn "docker CLI not found — Docker tiles will not work until Docker is installed"
    return 0
  fi
  if docker ps >/dev/null 2>&1; then
    ok "docker works without sudo"
    return 0
  fi
  warn "Cannot run docker without sudo"
  if ask "Add user '$USER' to the docker group? (requires sudo; re-login after)"; then
    sudo usermod -aG docker "$USER"
    ok "Added $USER to docker group — log out/in (or newgrp docker) before using Docker tiles"
  else
    warn "Skipped docker group — Docker management will fail until fixed"
  fi
}

setup_reboot_sudo() {
  [[ "$SKIP_SUDO" -eq 1 ]] && return 0
  log "Passwordless sudo for reboot"
  local systemctl_bin
  systemctl_bin="$(command -v systemctl || true)"
  if [[ -z "$systemctl_bin" ]]; then
    warn "systemctl not found — Reboot button will not work"
    return 0
  fi

  local sudo_list
  sudo_list="$(sudo -n -l 2>/dev/null || true)"
  if printf '%s\n' "$sudo_list" | grep -Eq "NOPASSWD:[[:space:]]*(ALL|.*${systemctl_bin} reboot)"; then
    ok "Passwordless sudo for systemctl reboot already available"
    return 0
  fi

  if ask "Install sudoers rule for passwordless '$systemctl_bin reboot'? (required for Reboot button)"; then
    local tmp rule_file
    tmp="$(mktemp)"
    rule_file="/etc/sudoers.d/lookout-reboot"
    printf '%s ALL=(root) NOPASSWD: %s reboot\n' "$USER" "$systemctl_bin" >"$tmp"
    sudo install -m 440 "$tmp" "$rule_file"
    rm -f "$tmp"
    if sudo visudo -cf "$rule_file" >/dev/null; then
      ok "Wrote $rule_file"
    else
      sudo rm -f "$rule_file"
      die "Invalid sudoers snippet — aborted"
    fi
  else
    warn "Skipped reboot sudoers — Reboot button will fail until configured"
  fi
}

start_pm2() {
  [[ "$START" -eq 0 ]] && {
    warn "Skipping pm2 start (--no-start)"
    return 0
  }

  log "Starting with PM2"
  # Migrate legacy process name from earlier branding
  if pm2 describe MANAGER >/dev/null 2>&1; then
    pm2 delete MANAGER >/dev/null 2>&1 || true
    ok "Removed legacy MANAGER process"
  fi
  if pm2 describe LOOKOUT >/dev/null 2>&1; then
    pm2 restart LOOKOUT --update-env
    ok "Restarted existing LOOKOUT process"
  else
    pm2 start "$ROOT/launch.sh" --name LOOKOUT --cwd "$ROOT"
    ok "Started LOOKOUT"
  fi
  pm2 save
  ok "pm2 save"

  if ! systemctl --user is-enabled pm2-"$USER" >/dev/null 2>&1 \
    && ! systemctl is-enabled "pm2-$USER" >/dev/null 2>&1; then
    if ask "Configure PM2 to start on boot (pm2 startup)?"; then
      # Print and run the startup hook command when possible
      local startup_cmd
      startup_cmd="$(pm2 startup systemd -u "$USER" --hp "$HOME" | tee /dev/stderr | tail -n 1)"
      if [[ "$startup_cmd" == sudo* ]]; then
        # shellcheck disable=SC2086
        eval "$startup_cmd"
        ok "pm2 startup configured"
      else
        warn "Run the pm2 startup command printed above if it was not applied automatically"
      fi
      pm2 save
    fi
  else
    ok "PM2 startup unit already present"
  fi
}

print_summary() {
  local port host
  host="${HOST:-127.0.0.1}"
  port="${PORT:-3847}"
  log "Done"
  cat <<EOF
    Open:  http://${host}:${port}
    First visit: complete Setup, then sign in.

    Useful:
      pm2 logs LOOKOUT
      pm2 restart LOOKOUT
      npm run build && pm2 restart LOOKOUT

    Tunnel path prefix: set BASE_PATH in .env, then npm run build && pm2 restart LOOKOUT

    Optional: point cloudflared at http://${host}:${port}
EOF
}

main() {
  log "LOOKOUT install ($ROOT)"
  ensure_node
  ensure_pm2
  check_build_tools
  setup_env
  npm_build
  write_launch
  setup_docker
  setup_reboot_sudo
  start_pm2
  print_summary
}

main
