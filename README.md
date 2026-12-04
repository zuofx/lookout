# LOOKOUT

**LOOKOUT** is a localhost web UI for managing **PM2** processes, **Docker** containers, and **systemd** services on the host, with a btop-style resource monitor and a host reboot control.

Built with Vite + React + TypeScript (frontend) and Express (API). Designed to bind to `127.0.0.1` and optionally sit behind Cloudflare Tunnel (`cloudflared`).

> **Disclaimer:** LOOKOUT is early beta software. Expect bugs and breaking changes. Use at your own risk — especially on production hosts or when exposing it beyond localhost.

## Features

- **Auth** — first-run setup creates a single admin account; session cookies (`httpOnly`, `SameSite=strict`); optional **Remember me** (30-day vs browser-session cookie)
- **Management** — PM2 start/stop/restart/reload/delete + rename/metadata; Docker start/stop/restart/pause/unpause/remove + rename/metadata; systemd watchlist with start/stop/restart/reload
- **Resource monitor** — CPU, memory, swap, network, disk (btop-style), collapsible host details, and **Reboot**
- **Settings** — SSH connection fields (secrets encrypted at rest), accent color, dark/light theme, admin username/password
- **UI prefs** — hide/show tiles (localStorage), theme and accent persistence

## Requirements

| Dependency | Required? | Notes |
|---|---|---|
| **Node.js 20+** | Yes | Tested with Node 26. `util.styleText` / modern tooling need ≥ 20.12. Prefer nvm and pin that Node in `launch.sh` so PM2 boot does not fall back to system Node 18. |
| **npm** | Yes | Comes with Node |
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
3. Run `npm install` and `npm run build`
4. Write `launch.sh` with this repo path and a pinned Node `PATH` (so PM2 survive reboot)
5. Offer to add your user to the `docker` group
6. Offer to install a passwordless sudoers rule for `systemctl reboot`
7. Start/restart the app under PM2 as `LOOKOUT`, `pm2 save`, and optionally `pm2 startup`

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

```bash
git clone git@github.com:zuofx/lookout.git
cd lookout
npm install
npm run build
```

#### 4. Edit `launch.sh`

`launch.sh` hardcodes the project directory and starts on localhost. Update the `cd` path for your machine, and **pin Node on `PATH`** so reboot/boot via PM2 does not use an old system Node:

```bash
#!/bin/bash
cd /ABS/PATH/TO/lookout/
# PM2 startup PATH often has no nvm — put your Node bin first:
export PATH="$HOME/.nvm/versions/node/v26.12.1/bin:$PATH"
# Bind localhost for cloudflared; cookies auto-secure when X-Forwarded-Proto=https
# Optional: BASE_PATH=/chariot when the tunnel exposes a path prefix (see Cloudflare Tunnel below)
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
3. Use **Management** and **Settings**.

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

Units are **opt-in**: use **Add service** on Management to search and watch units (empty watchlist by default). Watches persist in `server/systemd-watched.json`.

### Host reboot button

The resource monitor **Reboot** button calls `sudo -n systemctl reboot` (non-interactive). Configure passwordless sudo for that command only:

```bash
sudo visudo -f /etc/sudoers.d/pm2-reboot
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

Build and run with the default site root (no `BASE_PATH`):

```bash
npm run build
# launch.sh: HOST=127.0.0.1 NODE_ENV=production node server/index.js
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

1. Set the same prefix when **building** the frontend and when **running** the server:

```bash
BASE_PATH=/chariot npm run build
```

2. Put `BASE_PATH` in `launch.sh` (must match the tunnel path, including the leading slash):

```bash
HOST=127.0.0.1 BASE_PATH=/chariot NODE_ENV=production node server/index.js
```

3. Restart:

```bash
pm2 restart LOOKOUT
```

4. Open `https://all.example.com/chariot/` (trailing slash). Assets, API, React Router, and session cookies all use that prefix.

Rebuild with `BASE_PATH` whenever you change the UI:

```bash
BASE_PATH=/chariot npm run build
pm2 restart LOOKOUT
```

Without matching `BASE_PATH` on both build and runtime, the HTML loads but `/assets/...` and `/api/...` hit the wrong origin (often another app on the same hostname) and fail with MIME/CSP errors.

### Persist across reboots

```bash
pm2 start ./launch.sh --name LOOKOUT
pm2 save
pm2 startup    # follow the printed systemd command (run once)
```

Or add the same `pm2 start .../lookout/launch.sh -n LOOKOUT` line to your boot script (e.g. `~/chariot.sh`) if you already use one.

After UI changes (no path prefix):

```bash
npm run build
pm2 restart LOOKOUT
```

If you use a tunnel path prefix, include `BASE_PATH` on the build (see above).

---

## Environment variables

| Variable | Default | Notes |
|---|---|---|
| `HOST` | `127.0.0.1` | Bind address (keep localhost when using cloudflared) |
| `PORT` | `3847` | Listen port |
| `BASE_PATH` | *(empty)* | Public URL path prefix when behind a path-based tunnel (e.g. `/chariot`). Must be set for **both** `vite build` and the Node server, and must match the Cloudflare Tunnel path. Leave unset for a dedicated hostname or local access at `/`. |
| `COOKIE_SECURE` | auto | `1` force Secure cookies, `0` force off; otherwise derived from `req.secure` / proxy |

---

## Development

```bash
npm install
npm run dev
```

- API: `http://127.0.0.1:3847`
- Vite client: `http://127.0.0.1:5173` (proxies `/api` to the API)

---

## Security notes

- Binds to localhost by default — do not expose the port directly to the internet
- Deny-by-default API auth: only `/api/auth/status`, `/setup`, `/login`, and `/logout` are public
- Helmet CSP and related headers; no open CORS
- Passwords hashed with bcryptjs; SSH secrets wrapped with AES-256-GCM using a per-login data key
- Identifier validation for PM2 / Docker / systemd actions
- Auth endpoints rate-limited (20 attempts / 15 minutes)
- Sensitive JSON under `server/` written mode `0600` and gitignored

**Note:** Encryption data keys live in process memory. Restarting the server invalidates active sessions (re-login required).

---

## Project layout

```
src/                 React app (Management, Settings, auth)
server/
  index.js           Express API + static dist/
  security.js        Auth, sessions, crypto, cookies
  system.js          Host resource stats + reboot
  docker.js          Docker CLI integration
  systemd.js         systemctl watchlist + actions
  validate.js        Input validation helpers
launch.sh            Production start helper (localhost bind)
```

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | API + Vite concurrently |
| `npm run build` | Typecheck + production frontend build (set `BASE_PATH=/…` when using a tunnel path prefix) |
| `npm start` | Serve API + `dist/` |
| `npm run lint` | oxlint |

## License

[MIT](LICENSE)
