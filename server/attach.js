import { execFile, spawn } from 'child_process'
import fs from 'fs'
import os from 'os'
import pty from 'node-pty'
import { WebSocketServer } from 'ws'
import {
  COOKIE_NAME,
  destroySession,
  effectivePermissions,
  findUserById,
  findUserByUsername,
  getSession,
  isSetupComplete,
} from './security.js'
import {
  acquirePm2,
  pm2Describe,
  pm2LaunchBus,
  pm2SendLineToStdin,
  releasePm2,
} from './pm2conn.js'
import { getWatchedUnit } from './systemd.js'
import {
  assertDockerRef,
  assertSystemdUnit,
  assertSystemdWatchId,
  WATCHED_UNIT_SUFFIXES,
} from './validate.js'

const TAIL_BYTES = 32 * 1024
const DOCKER_LOG_TAIL_LINES = 200
const SYSTEMD_LOG_TAIL_LINES = 200
const MAX_ATTACH_SESSIONS_GLOBAL = 32
const MAX_ATTACH_SESSIONS_PER_USER = 4
const STDIN_RATE_WINDOW_MS = 1000
const STDIN_RATE_MAX = 20
const TERMINAL_STDIN_RATE_MAX = 250
const TERMINAL_STDIN_MAX_CHARS = 16 * 1024
const DEFAULT_TERMINAL_COLS = 80
const DEFAULT_TERMINAL_ROWS = 24

/** @type {Map<string, number>} */
const attachSessionsByUser = new Map()
let attachSessionsGlobal = 0

function sessionUserKey(user) {
  return String(user?.id || user?.username || '')
}

function tryAcquireAttachSession(userKey) {
  if (!userKey) return false
  if (attachSessionsGlobal >= MAX_ATTACH_SESSIONS_GLOBAL) return false
  const n = attachSessionsByUser.get(userKey) || 0
  if (n >= MAX_ATTACH_SESSIONS_PER_USER) return false
  attachSessionsByUser.set(userKey, n + 1)
  attachSessionsGlobal += 1
  return true
}

function releaseAttachSession(userKey) {
  if (!userKey) return
  const n = attachSessionsByUser.get(userKey) || 0
  if (n <= 1) attachSessionsByUser.delete(userKey)
  else attachSessionsByUser.set(userKey, n - 1)
  if (attachSessionsGlobal > 0) attachSessionsGlobal -= 1
}

function createStdinRateLimiter(max = STDIN_RATE_MAX) {
  let windowStart = Date.now()
  let count = 0
  return () => {
    const now = Date.now()
    if (now - windowStart >= STDIN_RATE_WINDOW_MS) {
      windowStart = now
      count = 0
    }
    count += 1
    return count <= max
  }
}

function clampTerminalSize(value, fallback, min, max) {
  const n = Number(value)
  if (!Number.isInteger(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

function resolveHostShell() {
  const shell = String(process.env.SHELL || '/bin/bash').trim() || '/bin/bash'
  if (!shell.startsWith('/') || shell.includes('\0') || shell.split('/').includes('..')) {
    return '/bin/bash'
  }
  return shell
}

function parseCookies(header) {
  const out = {}
  if (!header || typeof header !== 'string') return out
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx === -1) continue
    const key = part.slice(0, idx).trim()
    const value = part.slice(idx + 1).trim()
    if (key) out[key] = decodeURIComponent(value)
  }
  return out
}

function resolveSessionUser(session) {
  if (!session) return null
  if (session.userId) {
    const byId = findUserById(session.userId)
    if (byId) return byId
  }
  return findUserByUsername(session.username)
}

function sendJson(ws, payload) {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload))
  }
}

function tailFile(filePath, maxBytes = TAIL_BYTES) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return ''
    const stat = fs.statSync(filePath)
    if (!stat.isFile() || stat.size === 0) return ''
    const start = Math.max(0, stat.size - maxBytes)
    const length = stat.size - start
    if (length <= 0) return ''
    const fd = fs.openSync(filePath, 'r')
    try {
      const buf = Buffer.alloc(length)
      fs.readSync(fd, buf, 0, length, start)
      let text = buf.toString('utf8')
      if (start > 0) {
        const nl = text.indexOf('\n')
        if (nl !== -1) text = text.slice(nl + 1)
      }
      return text
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return ''
  }
}

function stripBasePath(urlPath, basePath) {
  const raw = String(urlPath || '').split('?')[0]
  if (basePath && (raw === basePath || raw.startsWith(`${basePath}/`))) {
    return raw.slice(basePath.length) || '/'
  }
  return raw
}

function matchPm2AttachPath(urlPath, basePath) {
  const path = stripBasePath(urlPath, basePath)
  const m = path.match(/^\/api\/processes\/([^/]+)\/attach\/?$/)
  if (!m) return null
  const id = Number(m[1])
  if (!Number.isInteger(id) || id < 0) return null
  return id
}

function matchDockerAttachPath(urlPath, basePath) {
  const path = stripBasePath(urlPath, basePath)
  const m = path.match(/^\/api\/docker\/([^/]+)\/attach\/?$/)
  if (!m) return null
  try {
    return assertDockerRef(decodeURIComponent(m[1]))
  } catch {
    return null
  }
}

function matchSystemdLogsPath(urlPath, basePath) {
  const path = stripBasePath(urlPath, basePath)
  const m = path.match(/^\/api\/systemd\/([^/]+)\/logs\/?$/)
  if (!m) return null
  try {
    return assertSystemdWatchId(decodeURIComponent(m[1]))
  } catch {
    return null
  }
}

function matchHostTerminalPath(urlPath, basePath) {
  const path = stripBasePath(urlPath, basePath)
  return path === '/api/terminal' || path === '/api/terminal/'
}

function systemdUserEnv() {
  const uid = os.userInfo().uid
  return {
    ...process.env,
    XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR || `/run/user/${uid}`,
    DBUS_SESSION_BUS_ADDRESS:
      process.env.DBUS_SESSION_BUS_ADDRESS || `unix:path=/run/user/${uid}/bus`,
  }
}

function dockerExecFile(args, { timeout = 20000, maxBuffer = 8 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    execFile('docker', args, { timeout, maxBuffer }, (err, stdout, stderr) => {
      if (err) {
        const message = (stderr || err.message || 'Docker command failed').trim()
        const error = new Error(message)
        error.code = err.code
        return reject(error)
      }
      resolve({ stdout: stdout || '', stderr: stderr || '' })
    })
  })
}

/**
 * Attach / logs WebSocket upgrade handler for PM2, Docker, and systemd.
 * @param {import('http').Server} server
 * @param {{ basePath?: string, isTerminalEnabled?: () => boolean }} opts
 */
export function attachProcessWebSocket(server, { basePath = '', isTerminalEnabled } = {}) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 })

  server.on('upgrade', (req, socket, head) => {
    const host = req.headers.host || 'localhost'
    let url
    try {
      url = new URL(req.url || '/', `http://${host}`)
    } catch {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n')
      socket.destroy()
      return
    }

    const pmId = matchPm2AttachPath(url.pathname, basePath)
    const dockerId = pmId == null ? matchDockerAttachPath(url.pathname, basePath) : null
    const systemdId =
      pmId == null && dockerId == null ? matchSystemdLogsPath(url.pathname, basePath) : null
    const isHostTerminal =
      pmId == null && dockerId == null && systemdId == null
        ? matchHostTerminalPath(url.pathname, basePath)
        : false
    if (pmId == null && dockerId == null && systemdId == null && !isHostTerminal) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n')
      socket.destroy()
      return
    }

    if (!isSetupComplete()) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n')
      socket.destroy()
      return
    }

    const cookies = parseCookies(req.headers.cookie)
    const token = cookies[COOKIE_NAME]
    const session = getSession(token)
    const user = resolveSessionUser(session)
    if (!session || !user) {
      if (token) destroySession(token)
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n')
      socket.destroy()
      return
    }

    const perms = effectivePermissions(user)
    const userKey = sessionUserKey(user)

    if (pmId != null) {
      if (!perms.viewPm2 || !perms.attachPm2) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n')
        socket.destroy()
        return
      }
      if (!tryAcquireAttachSession(userKey)) {
        socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n')
        socket.destroy()
        return
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        let released = false
        const release = () => {
          if (released) return
          released = true
          releaseAttachSession(userKey)
        }
        ws.once('close', release)
        ws.once('error', release)
        void handlePm2AttachSession(ws, pmId, { canWrite: Boolean(perms.attachPm2Input) })
      })
      return
    }

    if (dockerId != null) {
      if (!perms.viewDocker || !perms.attachDocker) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n')
        socket.destroy()
        return
      }
      if (!tryAcquireAttachSession(userKey)) {
        socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n')
        socket.destroy()
        return
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        let released = false
        const release = () => {
          if (released) return
          released = true
          releaseAttachSession(userKey)
        }
        ws.once('close', release)
        ws.once('error', release)
        void handleDockerAttachSession(ws, dockerId, {
          canWrite: Boolean(perms.attachDockerInput),
        })
      })
      return
    }

    if (systemdId != null) {
      if (!perms.viewSystemd || !perms.viewSystemdLogs) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n')
        socket.destroy()
        return
      }
      if (!tryAcquireAttachSession(userKey)) {
        socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n')
        socket.destroy()
        return
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        let released = false
        const release = () => {
          if (released) return
          released = true
          releaseAttachSession(userKey)
        }
        ws.once('close', release)
        ws.once('error', release)
        void handleSystemdLogsSession(ws, systemdId)
      })
      return
    }

    const terminalOn = typeof isTerminalEnabled === 'function' ? Boolean(isTerminalEnabled()) : false
    if (!terminalOn || !perms.terminal) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n')
      socket.destroy()
      return
    }
    if (!tryAcquireAttachSession(userKey)) {
      socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n')
      socket.destroy()
      return
    }
    const cols = clampTerminalSize(url.searchParams.get('cols'), DEFAULT_TERMINAL_COLS, 20, 400)
    const rows = clampTerminalSize(url.searchParams.get('rows'), DEFAULT_TERMINAL_ROWS, 8, 200)
    wss.handleUpgrade(req, socket, head, (ws) => {
      let released = false
      const release = () => {
        if (released) return
        released = true
        releaseAttachSession(userKey)
      }
      ws.once('close', release)
      ws.once('error', release)
      void handleHostTerminalSession(ws, { cols, rows })
    })
  })

  return wss
}

async function handlePm2AttachSession(ws, pmId, { canWrite }) {
  let bus = null
  let closed = false
  let acquired = false
  const allowStdin = createStdinRateLimiter()

  const cleanup = () => {
    if (closed) return
    closed = true
    try {
      if (bus) {
        bus.removeAllListeners?.()
        if (typeof bus.close === 'function') bus.close()
        else if (bus.socket && typeof bus.socket.close === 'function') bus.socket.close()
      }
    } catch {
      // ignore
    }
    bus = null
    if (acquired) {
      releasePm2()
      acquired = false
    }
  }

  ws.on('close', cleanup)
  ws.on('error', cleanup)

  try {
    await acquirePm2()
    acquired = true

    const described = await pm2Describe(pmId)
    const proc = described[0]
    if (!proc) {
      sendJson(ws, { type: 'error', data: `Process ${pmId} not found` })
      ws.close()
      cleanup()
      return
    }

    const env = proc.pm2_env || {}
    const name = env.name || proc.name || String(pmId)
    const status = env.status || 'unknown'
    const cluster = String(env.exec_mode || '').includes('cluster')

    sendJson(ws, {
      type: 'ready',
      kind: 'pm2',
      pmId,
      name,
      status,
      canWrite,
      cluster,
    })

    const outTail = tailFile(env.pm_out_log_path)
    const errTail = tailFile(env.pm_err_log_path)
    if (outTail) sendJson(ws, { type: 'out', data: outTail.endsWith('\n') ? outTail : `${outTail}\n` })
    if (errTail) sendJson(ws, { type: 'err', data: errTail.endsWith('\n') ? errTail : `${errTail}\n` })

    if (cluster) {
      sendJson(ws, {
        type: 'info',
        data: 'Cluster mode: live logs are available, but stdin attach is not supported by PM2.\n',
      })
    } else if (!canWrite) {
      sendJson(ws, {
        type: 'info',
        data: `Attached to ${name} (id ${pmId}) in read-only mode.\n`,
      })
    } else {
      sendJson(ws, {
        type: 'info',
        data: `Attached to ${name} (id ${pmId}). Use the input box below to send stdin.\n`,
      })
    }

    bus = await pm2LaunchBus()
    bus.on('log:out', (packet) => {
      if (closed) return
      if (packet?.process?.pm_id !== pmId) return
      const data = typeof packet.data === 'string' ? packet.data : String(packet.data ?? '')
      if (data) sendJson(ws, { type: 'out', data })
    })
    bus.on('log:err', (packet) => {
      if (closed) return
      if (packet?.process?.pm_id !== pmId) return
      const data = typeof packet.data === 'string' ? packet.data : String(packet.data ?? '')
      if (data) sendJson(ws, { type: 'err', data })
    })
    bus.on('process:event', (packet) => {
      if (closed) return
      if (packet?.process?.pm_id !== pmId) return
      const event = packet.event || 'event'
      sendJson(ws, {
        type: 'info',
        data: `[pm2] ${event}${packet.process?.name ? ` (${packet.process.name})` : ''}\n`,
      })
    })

    ws.on('message', (raw) => {
      if (closed) return
      let msg
      try {
        msg = JSON.parse(String(raw))
      } catch {
        return
      }
      if (!msg || typeof msg !== 'object') return

      if (msg.type === 'stdin') {
        if (!canWrite) {
          sendJson(ws, { type: 'error', data: 'Write permission required' })
          return
        }
        if (cluster) {
          sendJson(ws, { type: 'error', data: 'Cannot send stdin to cluster mode processes' })
          return
        }
        if (!allowStdin()) {
          sendJson(ws, { type: 'error', data: 'Input rate limit exceeded' })
          return
        }
        const line = typeof msg.data === 'string' ? msg.data : ''
        if (line.length > 16 * 1024) {
          sendJson(ws, { type: 'error', data: 'Input too long' })
          return
        }
        void pm2SendLineToStdin(pmId, line, '\n').catch((err) => {
          sendJson(ws, {
            type: 'error',
            data: err instanceof Error ? err.message : 'Failed to send stdin',
          })
        })
      }
    })
  } catch (err) {
    sendJson(ws, {
      type: 'error',
      data: err instanceof Error ? err.message : 'Failed to attach',
    })
    try {
      ws.close()
    } catch {
      // ignore
    }
    cleanup()
  }
}

async function handleDockerAttachSession(ws, containerId, { canWrite }) {
  let child = null
  let term = null
  let closed = false
  const allowStdin = createStdinRateLimiter()

  const cleanup = () => {
    if (closed) return
    closed = true
    if (term) {
      try {
        term.kill()
      } catch {
        // ignore
      }
      term = null
    }
    if (child && !child.killed) {
      try {
        child.kill('SIGTERM')
      } catch {
        // ignore
      }
      setTimeout(() => {
        try {
          if (child && !child.killed) child.kill('SIGKILL')
        } catch {
          // ignore
        }
      }, 1500)
    }
    child = null
  }

  ws.on('close', cleanup)
  ws.on('error', cleanup)

  try {
    const inspected = await dockerExecFile([
      'inspect',
      '--format',
      '{{.Id}}\t{{.Name}}\t{{.State.Status}}\t{{.Config.OpenStdin}}\t{{.Config.Tty}}',
      containerId,
    ])
    const parts = inspected.stdout.trim().split('\t')
    const fullId = parts[0] || containerId
    const name = (parts[1] || containerId).replace(/^\//, '')
    const status = parts[2] || 'unknown'
    const openStdin = parts[3] === 'true'
    const tty = parts[4] === 'true'
    const shortId = fullId.slice(0, 12)
    const writeOk = Boolean(canWrite && openStdin)

    sendJson(ws, {
      type: 'ready',
      kind: 'docker',
      id: shortId,
      name,
      status,
      canWrite: writeOk,
      openStdin,
    })

    if (status !== 'running') {
      sendJson(ws, {
        type: 'error',
        data: `Container is ${status}; attach requires a running container`,
      })
      ws.close()
      cleanup()
      return
    }

    try {
      const logs = await dockerExecFile([
        'logs',
        '--tail',
        String(DOCKER_LOG_TAIL_LINES),
        containerId,
      ])
      if (logs.stdout) {
        sendJson(ws, {
          type: 'out',
          data: logs.stdout.endsWith('\n') ? logs.stdout : `${logs.stdout}\n`,
        })
      }
      if (logs.stderr) {
        sendJson(ws, {
          type: 'err',
          data: logs.stderr.endsWith('\n') ? logs.stderr : `${logs.stderr}\n`,
        })
      }
    } catch (err) {
      sendJson(ws, {
        type: 'info',
        data: `Could not load log history: ${err instanceof Error ? err.message : 'unknown error'}\n`,
      })
    }

    // Interactive docker attach only when the user may write; otherwise follow logs.
    if (!writeOk) {
      const reason = !openStdin
        ? 'container stdin is closed; start with -i to enable input'
        : 'read-only permission (Docker attach input not granted)'
      sendJson(ws, {
        type: 'info',
        data: `Attached to ${name} (${shortId}) in log-follow mode (${reason}).\n`,
      })
      child = spawn('docker', ['logs', '-f', '--tail', '0', containerId], {
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } else {
      sendJson(ws, {
        type: 'info',
        data: `Attached to ${name} (${shortId}). Use the input box below to send stdin.\n`,
      })
      if (tty) {
        // Docker requires a real terminal on stdin for TTY-enabled containers.
        term = pty.spawn('docker', ['attach', '--sig-proxy=false', containerId], {
          name: 'xterm-256color',
          cols: 80,
          rows: 24,
          cwd: os.homedir() || process.cwd(),
          env: { ...process.env, TERM: 'xterm-256color' },
        })
      } else {
        child = spawn('docker', ['attach', '--sig-proxy=false', containerId], {
          stdio: ['pipe', 'pipe', 'pipe'],
        })
      }
    }

    const onChunk = (type) => (buf) => {
      if (closed) return
      const data = buf.toString('utf8')
      if (data) sendJson(ws, { type, data })
    }
    const onExit = (code, signal) => {
      if (closed) return
      sendJson(ws, {
        type: 'info',
        data: `\n[docker attach exited${code != null ? ` code ${code}` : ''}${signal ? ` signal ${signal}` : ''}]\n`,
      })
      try {
        ws.close()
      } catch {
        // ignore
      }
      cleanup()
    }
    if (term) {
      term.onData((data) => {
        if (closed) return
        if (data) sendJson(ws, { type: 'out', data })
      })
      term.onExit(({ exitCode, signal }) => onExit(exitCode, signal))
    } else if (child) {
      child.stdout?.on('data', onChunk('out'))
      child.stderr?.on('data', onChunk('err'))
      child.on('error', (err) => {
        if (closed) return
        sendJson(ws, {
          type: 'error',
          data: err instanceof Error ? err.message : 'Docker attach failed',
        })
      })
      child.on('close', onExit)
    }

    ws.on('message', (raw) => {
      if (closed) return
      let msg
      try {
        msg = JSON.parse(String(raw))
      } catch {
        return
      }
      if (!msg || typeof msg !== 'object') return

      if (msg.type === 'stdin') {
        if (!writeOk) {
          sendJson(ws, {
            type: 'error',
            data: openStdin ? 'Write permission required' : 'Container stdin is not open',
          })
          return
        }
        if (!allowStdin()) {
          sendJson(ws, { type: 'error', data: 'Input rate limit exceeded' })
          return
        }
        const line = typeof msg.data === 'string' ? msg.data : ''
        if (line.length > 16 * 1024) {
          sendJson(ws, { type: 'error', data: 'Input too long' })
          return
        }
        if (term) {
          try {
            term.write(`${line}\r`)
          } catch (err) {
            sendJson(ws, {
              type: 'error',
              data: err instanceof Error ? err.message : 'Failed to send stdin',
            })
          }
          return
        }
        if (!child?.stdin || child.stdin.destroyed) {
          sendJson(ws, { type: 'error', data: 'Attach stdin is not available' })
          return
        }
        try {
          child.stdin.write(`${line}\n`)
        } catch (err) {
          sendJson(ws, {
            type: 'error',
            data: err instanceof Error ? err.message : 'Failed to send stdin',
          })
        }
      }
    })
  } catch (err) {
    sendJson(ws, {
      type: 'error',
      data: err instanceof Error ? err.message : 'Failed to attach',
    })
    try {
      ws.close()
    } catch {
      // ignore
    }
    cleanup()
  }
}

async function handleSystemdLogsSession(ws, watchId) {
  let child = null
  let closed = false

  const cleanup = () => {
    if (closed) return
    closed = true
    if (child && !child.killed) {
      try {
        child.kill('SIGTERM')
      } catch {
        // ignore
      }
      setTimeout(() => {
        try {
          if (child && !child.killed) child.kill('SIGKILL')
        } catch {
          // ignore
        }
      }, 1500)
    }
    child = null
  }

  ws.on('close', cleanup)
  ws.on('error', cleanup)

  try {
    const item = getWatchedUnit(watchId)
    if (!item) {
      sendJson(ws, { type: 'error', data: 'Watched unit not found' })
      ws.close()
      cleanup()
      return
    }

    let unit
    try {
      unit = assertSystemdUnit(item.unit, WATCHED_UNIT_SUFFIXES)
    } catch {
      sendJson(ws, { type: 'error', data: 'Invalid watched unit' })
      ws.close()
      cleanup()
      return
    }
    const scope = item.scope === 'user' ? 'user' : 'system'
    const displayName = item.displayName || unit

    sendJson(ws, {
      type: 'ready',
      kind: 'systemd',
      id: watchId,
      name: displayName,
      unit,
      scope,
      canWrite: false,
    })
    sendJson(ws, {
      type: 'info',
      data: `Following journal for ${unit} (${scope}).\n`,
    })

    const args = []
    if (scope === 'user') args.push('--user')
    args.push('-u', unit, '--no-pager', '-f', '-n', String(SYSTEMD_LOG_TAIL_LINES), '-o', 'short-iso')

    child = spawn('journalctl', args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: scope === 'user' ? systemdUserEnv() : process.env,
    })

    const onChunk = (type) => (buf) => {
      if (closed) return
      const data = buf.toString('utf8')
      if (data) sendJson(ws, { type, data })
    }
    child.stdout?.on('data', onChunk('out'))
    child.stderr?.on('data', onChunk('err'))
    child.on('error', (err) => {
      if (closed) return
      sendJson(ws, {
        type: 'error',
        data: err instanceof Error ? err.message : 'journalctl failed',
      })
    })
    child.on('close', (code, signal) => {
      if (closed) return
      sendJson(ws, {
        type: 'info',
        data: `\n[journalctl exited${code != null ? ` code ${code}` : ''}${signal ? ` signal ${signal}` : ''}]\n`,
      })
      try {
        ws.close()
      } catch {
        // ignore
      }
      cleanup()
    })
  } catch (err) {
    sendJson(ws, {
      type: 'error',
      data: err instanceof Error ? err.message : 'Failed to open logs',
    })
    try {
      ws.close()
    } catch {
      // ignore
    }
    cleanup()
  }
}

async function handleHostTerminalSession(ws, { cols, rows }) {
  let term = null
  let closed = false
  const allowStdin = createStdinRateLimiter(TERMINAL_STDIN_RATE_MAX)

  const cleanup = () => {
    if (closed) return
    closed = true
    if (term) {
      try {
        term.kill()
      } catch {
        // ignore
      }
      term = null
    }
  }

  ws.on('close', cleanup)
  ws.on('error', cleanup)

  try {
    const shell = resolveHostShell()
    const cwd = os.homedir() || process.cwd()
    term = pty.spawn(shell, ['-l'], {
      name: 'xterm-256color',
      cols,
      rows,
      cwd,
      env: {
        ...process.env,
        TERM: 'xterm-256color',
        COLORTERM: 'truecolor',
      },
    })

    sendJson(ws, {
      type: 'ready',
      kind: 'terminal',
      shell,
      cols,
      rows,
      canWrite: true,
    })

    term.onData((data) => {
      if (closed) return
      if (data) sendJson(ws, { type: 'out', data })
    })

    term.onExit(({ exitCode, signal }) => {
      if (closed) return
      sendJson(ws, {
        type: 'info',
        data: `\r\n[shell exited${exitCode != null ? ` code ${exitCode}` : ''}${signal ? ` signal ${signal}` : ''}]\r\n`,
      })
      try {
        ws.close()
      } catch {
        // ignore
      }
      cleanup()
    })

    ws.on('message', (raw) => {
      if (closed || !term) return
      let msg
      try {
        msg = JSON.parse(String(raw))
      } catch {
        return
      }
      if (!msg || typeof msg !== 'object') return

      if (msg.type === 'stdin') {
        if (!allowStdin()) return
        const data = typeof msg.data === 'string' ? msg.data : ''
        if (!data || data.length > TERMINAL_STDIN_MAX_CHARS) return
        try {
          term.write(data)
        } catch {
          // ignore
        }
        return
      }

      if (msg.type === 'resize') {
        const nextCols = clampTerminalSize(msg.cols, cols, 20, 400)
        const nextRows = clampTerminalSize(msg.rows, rows, 8, 200)
        try {
          term.resize(nextCols, nextRows)
        } catch {
          // ignore
        }
      }
    })
  } catch (err) {
    sendJson(ws, {
      type: 'error',
      data: err instanceof Error ? err.message : 'Failed to open terminal',
    })
    try {
      ws.close()
    } catch {
      // ignore
    }
    cleanup()
  }
}
