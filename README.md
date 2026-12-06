# LOOKOUT

**LOOKOUT** is a localhost web UI for managing **PM2** processes, **Docker** containers, and **systemd** services on the host, with a btop-style resource monitor, live attach/log views, an optional host terminal, and a host reboot control.

Built with Vite + React + TypeScript (frontend) and Express (API). Designed to bind to `127.0.0.1` and optionally sit behind Cloudflare Tunnel (`cloudflared`). A Zero Trust layer is highly recommended if you chose to go this path.

> **Disclaimer:** LOOKOUT is early beta software. Expect bugs and breaking changes. Use at your own risk — especially on production hosts or when exposing it beyond localhost.

## Features

- **Auth** — first-run setup creates the admin account; session cookies (`httpOnly`, `SameSite=strict`); optional **Remember me** (30-day vs browser-session cookie); password reveal toggle on login
- **Multiple users** — the admin can create additional accounts with per-user permissions (view sections, start/stop/restart, edit, add process, delete, reboot, attach, logs, terminal). Only the admin can manage users and Settings
- **Management** — PM2 start/stop/restart/reload/delete + rename/metadata; Docker start/stop/restart/pause/unpause/remove + rename/metadata; systemd watchlist with start/stop/restart/reload
- **Add new process** — start a PM2 process (script, cwd, args, interpreter, instances, exec mode)
- **Add new container** — run a Docker Compose file or directory (`docker compose up -d`) with optional services, profiles, env file, and build
- **Attach** — PM2 and Docker tiles open a live xterm view with optional stdin (each separately permissioned). Docker TTY containers are attached through a PTY
- **systemd logs** — read-only live `journalctl -f` view per watched unit
- **Host terminal** — optional shell tab, off by default; admin enables it in **Settings → Terminal**, and non-admins also need the **Host terminal** permission
- **Resource monitor** — CPU, memory, swap, network, disk (btop-style), collapsible host details, and **Reboot**
- **Settings** — accounts, SSH connection fields (secrets encrypted at rest), systemd unit endings (e.g. `.service`, `.timer`), Terminal toggle, accent color, dark/light theme
- **UI prefs** — drag to reorder tiles, hide/show tiles, theme and accent persistence (localStorage)

## Requirements

| Dependency | Required? | Notes |
|---|---|---|
| **Node.js 20.12+** | Yes | Tested with Node 26. `util.styleText` / modern tooling need ≥ 20.12. Prefer nvm and pin that Node in `launch.sh` so PM2 boot does not fall back to system Node 18. |
| **npm** | Yes | Comes with Node |
| **python3, make, g++** | Yes (Linux) | `node-pty` (attach/terminal) is compiled during `npm install`. e.g. `sudo apt install build-essential python3` |
| **PM2** | Yes | Global install (`npm i -g pm2`). The GUI talks to the same PM2 daemon the process user can reach. |
| **Docker CLI** | For Docker tiles | User must be able to run `docker` without sudo (typically membership in the `docker` group). |
| **systemctl** | For systemd tiles | System units and/or user units. User units need a session bus / `XDG_RUNTIME_DIR`. |
| **sudo NOPASSWD for reboot** | For Reboot button | App runs `sudo -n systemctl reboot`. |
| **cloudflared** | Optional | Only if exposing via Cloudflare Tunnel |

Also useful for host details in the resource panel: `lspci`, and optionally `xdpyinfo` (resolution).

---

## Install

### Automatic (recommended)

```bash
git clone git@github.com:zuofx/lookout.git
cd lookout
chmod +x install.sh
./install.sh
```

`install.sh` will:

1. Verify Node.js 20+ (uses nvm / installs Node 26 if nvm is present and Node is missing/too old)
2. Install PM2 globally if needed
3. Check for `python3`, `make`, and `g++` (needed to compile `node-pty`)
4. Create `.env` from `.env.example` if missing (existing `.env` is never changed)
5. Run `npm install` and `npm run build`
6. Write `launch.sh` with this repo path and a pinned Node `PATH` (so PM2 survives reboot); `BASE_PATH` comes from `.env`
7. Offer to add your user to the `docker` group
8. Offer to install a passwordless sudoers rule for `systemctl reboot`
9. Start/restart the app under PM2 as `LOOKOUT`, `pm2 save`, and optionally `pm2 startup`

To serve under a tunnel path prefix, set `BASE_PATH` in `.env` and run `npm run build` (see [Cloudflare Tunnel](#cloudflare-tunnel-optional-public-access)).

Flags:

| Flag | Effect |
|---|---|
| `--yes` / `-y` | Non-interactive; accept privileged setup prompts |
| `--no-start` | Configure only; do not `pm2 start` |
| `--skip-docker` | Skip docker group setup |
| `--skip-sudo` | Skip reboot sudoers setup |

Then open [http://127.0.0.1:3847](http://127.0.0.1:3847), complete **Setup**, and sign in.

### Manual

#### 1. Install Node (nvm recommended)

```bash
# Example with nvm
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
# restart shell / source nvm, then:
nvm install 26
nvm use 26
node -v   # should be v20+ (ideally v26.x)
```

#### 2. Install PM2

```bash
npm install -g pm2
pm2 -v
```

#### 3. Clone and build the app

Linux needs `python3`, `make`, and `g++` to compile `node-pty`.

```bash
git clone git@github.com:zuofx/lookout.git
cd lookout
cp .env.example .env   # optional: set BASE_PATH for a tunnel path prefix
npm install
npm run build
```

If `npm install` skips the `node-pty` build, run `npm rebuild node-pty`.

#### 4. Edit `launch.sh`

`launch.sh` hardcodes the project directory and starts on localhost. Update the `cd` path for your machine, and **pin Node on `PATH`** so reboot/boot via PM2 does not use an old system Node:

```bash
#!/bin/bash
cd /ABS/PATH/TO/lookout/
# PM2 startup PATH often has no nvm — put your Node bin first:
export PATH="$HOME/.nvm/versions/node/v26.12.1/bin:$PATH"
# BASE_PATH (public URL prefix) is read from .env in this directory.
# Bind localhost for cloudflared; cookies auto-secure when X-Forwarded-Proto=https
HOST=127.0.0.1 NODE_ENV=production node server/index.js
```

```bash
chmod +x launch.sh
```

#### 5. First run (create admin)

Either:

```bash
HOST=127.0.0.1 NODE_ENV=production npm start
```

or:

```bash
pm2 start ./launch.sh --name LOOKOUT
```

Open [http://127.0.0.1:3847](http://127.0.0.1:3847).

1. Complete **Setup** (username 3–64 chars `[a-zA-Z0-9._-]`, password 8–128 chars).
2. Sign in (optionally check **Remember me**).
3. Use **Management** and **Settings** (admin only). Add more users under **Settings → Accounts**.

Sensitive files are created under `server/` on first use (`auth.json`, `sessions.json`, `settings.json`, metadata files) with mode `0600` and are gitignored.

---

## Setup for every feature

### PM2 process management

Works out of the box if the GUI process user can talk to the PM2 daemon (same user that runs `pm2`).

```bash
pm2 list   # should list your apps
```

If you manage apps under another user, run LOOKOUT as that user (or you will only see that user’s processes).

### Docker management

1. Install Docker Engine and ensure the CLI works.
2. Add your user to the `docker` group (then log out/in):

```bash
sudo usermod -aG docker "$USER"
# re-login, then:
docker ps
```

Without this, Docker tiles will fail with permission errors.

### systemd management

- **System units:** the process user needs permission to query/control those units (policy/polkit or membership as appropriate). Listing uses `systemctl list-unit-files --type=service`.
- **User units:** ensure a user systemd session is available when LOOKOUT runs. For user services, the app sets:

  - `XDG_RUNTIME_DIR=/run/user/<uid>`
  - `DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/<uid>/bus`

  If you start PM2 at boot via systemd before a user session exists, user-unit actions may fail until that runtime dir is present.

Units are **opt-in**: use **Add existing service** on Management to search and watch units (empty watchlist by default). Watches persist in `server/systemd-watched.json`. The unit types searched (default `.service`) are set in **Settings**. The **Logs** button needs the `viewSystemdLogs` permission.

### Attach, logs, and host terminal

- **PM2 Attach** streams live `log:out`/`log:err` from the PM2 bus; input is sent to stdin for fork-mode processes only (cluster mode is log-only).
- **Docker Attach** streams recent logs then `docker attach` (via a PTY for TTY containers). Input needs a container started with stdin open (`-i`).
- **Host terminal** runs a login shell (`$SHELL` or `/bin/bash -l`) as the LOOKOUT user, so it is full shell access. Disabled until enabled in **Settings → Terminal**.
- Each of these is a separate per-user permission and is off by default for non-admin accounts.

### Host reboot button

The resource monitor **Reboot** button calls `sudo -n systemctl reboot` (non-interactive). Configure passwordless sudo for that command only:

```bash
sudo visudo -f /etc/sudoers.d/lookout-reboot
```

Contents (replace `huy` with your username; confirm `systemctl` path with `command -v systemctl`):

```
huy ALL=(root) NOPASSWD: /usr/bin/systemctl reboot
```

Test without actually rebooting by checking sudo accepts the rule:

```bash
sudo -n -l | grep reboot
```

### Cloudflare Tunnel (optional public access)

Keep the app bound to localhost. Point a tunnel ingress at `http://127.0.0.1:3847`.

- Express `trust proxy` is enabled so `Secure` cookies are set when `X-Forwarded-Proto=https`.
- Do **not** publish port `3847` on the LAN/WAN directly.

```text
Internet → cloudflared → 127.0.0.1:3847 → LOOKOUT
```

#### Dedicated hostname (recommended)

Give LOOKOUT its own hostname with **no path prefix**:

| Cloudflare Tunnel field | Value |
|---|---|
| Public hostname | e.g. `lookout.example.com` |
| Path | *(leave empty)* |
| Service | `http://127.0.0.1:3847` |

Build and run with the default site root (leave `BASE_PATH` empty in `.env`):

```bash
npm run build
pm2 restart LOOKOUT
```

Open `https://lookout.example.com/`.

#### Path-based hostname (shared domain)

If the tunnel serves LOOKOUT under a **path** on a shared host (e.g. `https://all.example.com/chariot`), cloudflared forwards the full path (`/chariot/...`) to the origin. The app must know that public prefix via `BASE_PATH`.

| Cloudflare Tunnel field | Value |
|---|---|
| Public hostname | e.g. `all.example.com` |
| Path | e.g. `chariot` |
| Service | `http://127.0.0.1:3847` |

1. Set the prefix once in `.env` (read by both the server and the frontend build):

```bash
BASE_PATH=/chariot
```

2. Rebuild:

```bash
npm run build
```

3. Restart:

```bash
pm2 restart LOOKOUT
```

4. Open `https://all.example.com/chariot/` (trailing slash). Assets, API, React Router, and session cookies all use that prefix.

Rebuild after changing the UI or `BASE_PATH`:

```bash
npm run build
pm2 restart LOOKOUT
```

Real environment variables override `.env`. Without matching `BASE_PATH` on both build and runtime, the HTML loads but `/assets/...` and `/api/...` hit the wrong origin (often another app on the same hostname) and fail with MIME/CSP errors.

### Persist across reboots

```bash
pm2 start ./launch.sh --name LOOKOUT
pm2 save
pm2 startup    # follow the printed systemd command (run once)
```

Or add the same `pm2 start .../lookout/launch.sh -n LOOKOUT` line to your boot script (e.g. `~/chariot.sh`) if you already use one.

After UI changes:

```bash
npm run build
pm2 restart LOOKOUT
```

---

## Environment variables

| Variable | Default | Notes |
|---|---|---|
| `HOST` | `127.0.0.1` | Bind address (keep localhost when using cloudflared) |
| `PORT` | `3847` | Listen port |
| `BASE_PATH` | *(empty)* | Public URL path prefix when behind a path-based tunnel (e.g. `/chariot`). Set it in `.env` (see `.env.example`); used by both `vite build` and the Node server, and must match the Cloudflare Tunnel path. Rebuild after changing. Leave empty for a dedicated hostname or local access at `/`. |
| `LOOKOUT_API_PORT` | `PORT` or `3847` | Dev only: API port the Vite dev server proxies `/api` to |
| `COOKIE_SECURE` | auto | `1` force Secure cookies, `0` force off; otherwise derived from `req.secure` / proxy |

---

## Development

```bash
npm install
npm run dev
```

- API: `http://127.0.0.1:3847` (use `PORT=3849 LOOKOUT_API_PORT=3849 npm run dev` to avoid clashing with a running instance)
- Server changes need a restart (`dev:server` does not watch files)
- Vite client: `http://127.0.0.1:5173` (proxies `/api` to the API)

---

## Security notes

- Binds to localhost by default — do not expose the port directly to the internet
- Deny-by-default API auth: only `/api/auth/status`, `/setup`, `/login`, and `/logout` are public
- Per-user permissions enforced server-side on every request, including attach/terminal WebSocket upgrades; the host terminal is disabled by default
- Attach/terminal sessions are capped (4 per user, 32 global) and stdin is rate-limited
- Helmet CSP and related headers; no open CORS
- Passwords hashed with bcryptjs; SSH secrets wrapped with AES-256-GCM using a per-login data key
- Identifier validation for PM2 / Docker / systemd actions
- Login rate-limited (5 attempts / 15 minutes); setup and account changes 20 / 15 minutes; API 240 requests / minute. Limits key on the socket address, so behind cloudflared all clients share one bucket
- Sensitive JSON under `server/` written mode `0600` and gitignored

**Note:** Encryption data keys live in process memory. Restarting the server invalidates active sessions (re-login required).

---

## Project layout

```
src/                 React app (Management, attach/logs/terminal pages, Settings, auth)
server/
  index.js           Express API + static dist/
  env.js             Loads .env, exports BASE_PATH
  security.js        Auth, users, sessions, permissions, crypto, cookies
  attach.js          WebSockets: PM2/Docker attach, systemd logs, host terminal
  pm2conn.js         Shared PM2 daemon connection
  system.js          Host resource stats + reboot
  docker.js          Docker CLI + compose integration
  systemd.js         systemctl watchlist + actions
  cache.js           Short-lived result cache for Docker/systemd lists
  validate.js        Input validation helpers
.env.example         Config template (BASE_PATH)
launch.sh            Production start helper (localhost bind)
install.sh           Automatic installer
```

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | API + Vite concurrently |
| `npm run build` | Typecheck + production frontend build (uses `BASE_PATH` from `.env`) |
| `npm start` | Serve API + `dist/` |
| `npm run lint` | oxlint |

## License

[MIT](LICENSE)
