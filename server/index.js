import { BASE_PATH } from './env.js'
import express from 'express'
import compression from 'compression'
import helmet from 'helmet'
import cookieParser from 'cookie-parser'
import rateLimit, { ipKeyGenerator } from 'express-rate-limit'
import http from 'http'
import os from 'os'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { attachProcessWebSocket } from './attach.js'
import {
  acquirePm2,
  pm2,
  pm2Action,
  pm2List,
  pm2Start,
  releasePm2,
} from './pm2conn.js'
import {
  COOKIE_NAME,
  authSessionPayload,
  clearSessionCookie,
  createSession,
  decryptSecret,
  defaultPermissions,
  deriveKeyEncryptionKey,
  destroySession,
  destroySessionsForUser,
  encryptSecret,
  effectivePermissions,
  findUserById,
  findUserByUsername,
  fullPermissions,
  generateDataKey,
  getSession,
  hashPassword,
  isAdminUser,
  isSetupComplete,
  listUsers,
  normalizePermissions,
  publicUser,
  randomToken,
  readAuth,
  secretPresent,
  setSessionCookie,
  unwrapDataKey,
  updateSessionUsername,
  verifyPassword,
  wrapDataKey,
  writeAuth,
} from './security.js'
import { getSystemStats, rebootSystem } from './system.js'
import {
  composeUp,
  containerAction,
  listContainers,
  renameContainer,
  updateContainerMeta,
} from './docker.js'
import {
  addWatchedUnit,
  listAvailableUnits,
  listWatchedUnits,
  removeWatchedUnit,
  unitAction,
  updateWatchedMeta,
} from './systemd.js'
import {
  assertMetaString,
  assertOptionalPm2Path,
  assertPm2Args,
  assertPm2ExecMode,
  assertPm2Instances,
  assertPm2Interpreter,
  assertPm2Name,
  assertPm2Path,
  assertPm2Target,
  normalizeUnitSuffixes,
  safeClientError,
} from './validate.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const META_PATH = path.join(__dirname, 'metadata.json')
const SETTINGS_PATH = path.join(__dirname, 'settings.json')
const TRUSTED_SOURCES_PATH = path.join(__dirname, 'trusted-sources.json')
const PORT = process.env.PORT || 3847
const HOST = process.env.HOST || '127.0.0.1'
const DEFAULT_ACCENT = '#ff7800'

const DEFAULT_SETTINGS = {
  ssh: {
    host: '',
    port: 22,
    username: '',
    authMethod: 'privateKey',
    password: '',
    privateKeyPath: '',
    passphrase: '',
  },
  appearance: {
    accentColor: DEFAULT_ACCENT,
  },
  systemd: {
    unitSuffixes: ['.service'],
  },
  features: {
    /** Host Terminal tab — off until an admin enables it in Settings. */
    terminal: false,
  },
}

function normalizeAccent(value) {
  if (typeof value !== 'string') return null
  const raw = value.trim().replace(/^#/, '')
  if (!/^[0-9a-fA-F]{6}$/.test(raw) && !/^[0-9a-fA-F]{3}$/.test(raw)) return null
  const hex =
    raw.length === 3
      ? raw
          .split('')
          .map((c) => c + c)
          .join('')
      : raw
  return `#${hex.toLowerCase()}`
}

function readMeta() {
  try {
    return JSON.parse(fs.readFileSync(META_PATH, 'utf8'))
  } catch {
    return {}
  }
}

function writeMeta(meta) {
  fs.writeFileSync(META_PATH, JSON.stringify(meta, null, 2), { mode: 0o600 })
  try {
    fs.chmodSync(META_PATH, 0o600)
  } catch {
    // ignore
  }
}

function assertPm2MetaKey(value) {
  const v = String(value || '').trim()
  if (!v || v.length > 128) throw new Error('Invalid id')
  if (!/^[a-zA-Z0-9._-]+$/.test(v)) throw new Error('Invalid id')
  return v
}

function readSettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'))
    return {
      ...DEFAULT_SETTINGS,
      ...raw,
      ssh: { ...DEFAULT_SETTINGS.ssh, ...(raw.ssh || {}) },
      appearance: {
        ...DEFAULT_SETTINGS.appearance,
        ...(raw.appearance || {}),
        accentColor:
          normalizeAccent(raw.appearance?.accentColor) || DEFAULT_SETTINGS.appearance.accentColor,
      },
      systemd: {
        ...DEFAULT_SETTINGS.systemd,
        ...(raw.systemd || {}),
        unitSuffixes: normalizeUnitSuffixes(
          raw.systemd?.unitSuffixes ?? DEFAULT_SETTINGS.systemd.unitSuffixes,
        ),
      },
      features: {
        ...DEFAULT_SETTINGS.features,
        ...(raw.features || {}),
        terminal: Boolean(
          raw.features && typeof raw.features.terminal === 'boolean'
            ? raw.features.terminal
            : DEFAULT_SETTINGS.features.terminal,
        ),
      },
    }
  } catch {
    return structuredClone(DEFAULT_SETTINGS)
  }
}

function publicFeatures(settings = readSettings()) {
  const features = settings.features || DEFAULT_SETTINGS.features
  return {
    terminal: Boolean(features.terminal),
  }
}

function withAuthFeatures(payload) {
  return {
    ...payload,
    features: publicFeatures(),
  }
}

function unitSuffixesFromSettings() {
  return normalizeUnitSuffixes(readSettings().systemd?.unitSuffixes)
}

function writeSettings(settings) {
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(settings, null, 2), { mode: 0o600 })
  try {
    fs.chmodSync(SETTINGS_PATH, 0o600)
  } catch {
    // ignore
  }
}

function publicSettings(settings) {
  const ssh = settings.ssh || DEFAULT_SETTINGS.ssh
  const appearance = settings.appearance || DEFAULT_SETTINGS.appearance
  const systemd = settings.systemd || DEFAULT_SETTINGS.systemd
  return {
    ssh: {
      host: ssh.host || '',
      port: Number(ssh.port) || 22,
      username: ssh.username || '',
      authMethod: ssh.authMethod === 'password' ? 'password' : 'privateKey',
      privateKeyPath: ssh.privateKeyPath || '',
      hasPassword: secretPresent(ssh.password),
      hasPassphrase: secretPresent(ssh.passphrase),
    },
    appearance: {
      accentColor: normalizeAccent(appearance.accentColor) || DEFAULT_ACCENT,
    },
    systemd: {
      unitSuffixes: normalizeUnitSuffixes(systemd.unitSuffixes),
    },
    features: publicFeatures(settings),
  }
}

/** Build pm2.start options from a live process dump (not the polluted runtime env blob). */
function buildPm2StartOpts(env, name, { forceStopped = false } = {}) {
  const mode = String(env.exec_mode || 'fork').replace(/_mode$/, '')
  const opts = {
    name,
    script: env.pm_exec_path,
    cwd: env.pm_cwd || undefined,
    interpreter: env.exec_interpreter || 'none',
    exec_mode: mode === 'cluster' ? 'cluster' : 'fork',
    instances: Number(env.instances) > 0 ? Number(env.instances) : 1,
    autorestart: forceStopped ? false : env.autorestart !== false,
    watch: Boolean(env.watch),
    merge_logs: env.merge_logs !== false,
  }
  if (Array.isArray(env.args) && env.args.length) opts.args = env.args
  if (Array.isArray(env.node_args) && env.node_args.length) opts.node_args = env.node_args
  if (env.exec_interpreter_args) opts.interpreter_args = env.exec_interpreter_args
  if (env.max_memory_restart) opts.max_memory_restart = env.max_memory_restart
  if (env.min_uptime != null) opts.min_uptime = env.min_uptime
  if (env.namespace && env.namespace !== 'default') opts.namespace = env.namespace
  return opts
}

const LOOKOUT_ROOT = path.resolve(__dirname, '..')
const LOOKOUT_LAUNCH = path.join(LOOKOUT_ROOT, 'launch.sh')
const LOOKOUT_SERVER = path.join(LOOKOUT_ROOT, 'server', 'index.js')

/** Identify the PM2 process that runs this LOOKOUT instance (must never be renamed/deleted via self). */
function isLookoutPm2Process(proc) {
  const env = proc?.pm2_env || {}
  const script = path.resolve(String(env.pm_exec_path || proc?.name || ''))
  if (script === LOOKOUT_LAUNCH || script === LOOKOUT_SERVER) return true
  const cwd = env.pm_cwd ? path.resolve(String(env.pm_cwd)) : ''
  if (cwd === LOOKOUT_ROOT && (script.endsWith(`${path.sep}launch.sh`) || script.endsWith(`${path.sep}index.js`))) {
    return true
  }
  const pid = proc?.pid
  if (pid && (pid === process.pid || pid === process.ppid)) return true
  return false
}

function formatUptime(ms) {
  if (!ms) return '—'
  const sec = Math.floor((Date.now() - ms) / 1000)
  if (sec < 0) return '—'
  const d = Math.floor(sec / 86400)
  const h = Math.floor((sec % 86400) / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  if (m > 0) return `${m}m ${s}s`
  return `${s}s`
}

function serializeProcess(proc, meta) {
  const env = proc.pm2_env || {}
  const uniqueId = env.unique_id || String(proc.pm_id)
  const entry = meta[uniqueId] || meta[env.name] || {}
  const mem = proc.monit?.memory ?? 0
  const totalMem = os.totalmem()
  const memPct = totalMem > 0 ? (mem / totalMem) * 100 : 0
  const mode = (env.exec_mode || 'fork').replace('_mode', '')

  return {
    id: proc.pm_id,
    pid: proc.pid,
    name: env.name || proc.name,
    displayName: entry.displayName || env.name || proc.name,
    description: entry.description || '',
    uniqueId,
    mode,
    status: env.status || 'unknown',
    cpu: proc.monit?.cpu ?? 0,
    memory: mem,
    memoryMb: mem / (1024 * 1024),
    memoryPct: memPct,
    uptime: formatUptime(env.pm_uptime),
    uptimeMs: env.pm_uptime || 0,
    restarts: env.restart_time ?? 0,
    namespace: env.namespace || 'default',
    execPath: env.pm_exec_path || '',
    cwd: env.pm_cwd || '',
    instances: env.instances ?? 1,
    isLookout: isLookoutPm2Process(proc),
  }
}

function validateUsername(username) {
  if (typeof username !== 'string') {
    return 'Username is required'
  }
  const user = username.trim()
  if (user.length < 3 || user.length > 64) {
    return 'Username must be 3–64 characters'
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(user)) {
    return 'Username may only contain letters, numbers, dots, underscores, and hyphens'
  }
  return null
}

function validatePassword(password) {
  if (typeof password !== 'string') {
    return 'Password is required'
  }
  if (password.length < 8) {
    return 'Password must be at least 8 characters'
  }
  if (password.length > 128) {
    return 'Password is too long'
  }
  return null
}

function validateCredentials(username, password) {
  return validateUsername(username) || validatePassword(password)
}

const app = express()
app.set('trust proxy', 1)
app.disable('x-powered-by')
app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          'https://static.cloudflareinsights.com',
          // Cloudflare Web Analytics inline loaders (zone-injected; hashes vary)
          "'sha256-0jAUB4Ji7RCBDzQlpJoQr1s/Q+4+5hojDaqH3SJviHw='",
          "'sha256-3prNNGB5yt8tQ+RD64GPRSs4Zex8FvAj5ZryvfzePdE='",
        ],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:'],
        connectSrc: [
          "'self'",
          'https://cloudflareinsights.com',
          'https://static.cloudflareinsights.com',
          'ws:',
          'wss:',
        ],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: null,
      },
    },
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: 'no-referrer' },
  }),
)
app.use(compression())
app.use(express.json({ limit: '32kb' }))
app.use(cookieParser())

// Strip the public path prefix so the rest of the app can stay rooted at /.
// cloudflared path ingress forwards the full URL (e.g. /chariot/api/... → origin).
if (BASE_PATH) {
  app.use((req, res, next) => {
    const url = req.url || '/'
    if (url === BASE_PATH || url.startsWith(`${BASE_PATH}/`) || url.startsWith(`${BASE_PATH}?`)) {
      req.url = url.slice(BASE_PATH.length) || '/'
      return next()
    }
    res.status(404).type('text/plain').send('Not found')
  })
}

const distPath = path.join(__dirname, '..', 'dist')

// Key rate limiting on the real TCP peer, not the client-spoofable
// X-Forwarded-For header, so rotating that header cannot reset the bucket.
// `trust proxy` stays on only so req.secure reflects HTTPS behind cloudflared.
//
// Behind a cloudflared tunnel every request arrives from the loopback peer, so
// socket.remoteAddress collapses to 127.0.0.1 for the whole internet and the
// per-IP limits/trust become a single shared bucket. Cloudflare sets
// CF-Connecting-IP to the real client; because the origin only accepts loopback
// connections (the tunnel), that header cannot be spoofed by an external client,
// so it is safe to trust it only when the TCP peer is itself loopback.
const LOOPBACK_PEERS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

function clientKey(req) {
  const peer = req.socket?.remoteAddress || req.ip || ''
  if (LOOPBACK_PEERS.has(peer)) {
    const cf = String(req.headers['cf-connecting-ip'] || '').trim()
    if (cf) return ipKeyGenerator(cf)
  }
  return ipKeyGenerator(peer)
}

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: clientKey,
  message: { error: 'Too many attempts. Try again later.' },
})

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 240,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: clientKey,
  message: { error: 'Too many requests. Try again later.' },
})

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: clientKey,
  handler: (req, res) => {
    const resetMs = req.rateLimit?.resetTime?.getTime?.() ?? 0
    const retryAfter = resetMs > Date.now() ? Math.ceil((resetMs - Date.now()) / 1000) : 15 * 60
    res.setHeader('Retry-After', String(retryAfter))
    res.status(429).json({ error: 'Too many attempts. Try again later.', retryAfter })
  },
})

// Per-account lockout, independent of IP, so brute force cannot be parallelised
// across addresses. Keyed by submitted username; counters live in process memory.
const LOGIN_MAX_FAILURES = 5
const LOGIN_LOCK_BASE_MS = 60 * 1000
const LOGIN_LOCK_MAX_MS = 15 * 60 * 1000
const loginFailures = new Map()

function loginLockKey(username) {
  return String(username || '').trim().toLowerCase()
}

function loginLockState(username) {
  const entry = loginFailures.get(loginLockKey(username))
  if (entry?.lockedUntil && entry.lockedUntil > Date.now()) {
    return { locked: true, retryAfter: Math.ceil((entry.lockedUntil - Date.now()) / 1000) }
  }
  return { locked: false }
}

function recordLoginFailure(username) {
  const key = loginLockKey(username)
  const entry = loginFailures.get(key) || { count: 0, lockedUntil: 0 }
  entry.count += 1
  if (entry.count >= LOGIN_MAX_FAILURES) {
    const over = entry.count - LOGIN_MAX_FAILURES
    entry.lockedUntil = Date.now() + Math.min(LOGIN_LOCK_BASE_MS * 2 ** over, LOGIN_LOCK_MAX_MS)
  }
  loginFailures.set(key, entry)
}

function clearLoginFailures(username) {
  loginFailures.delete(loginLockKey(username))
}

// Longer-lived allowlist of client sources (real socket IPs) that have logged in
// successfully. Allowlisted sources are exempt from the per-account lockout so an
// attacker hammering from other IPs cannot DoS-lock the admin; they remain subject
// to the per-IP loginLimiter. Persisted (mode 0600) so trust survives restarts.
const TRUSTED_SOURCE_TTL_MS = 1000 * 60 * 60 * 24 * 30

function readTrustedSources() {
  try {
    const raw = JSON.parse(fs.readFileSync(TRUSTED_SOURCES_PATH, 'utf8'))
    return raw && typeof raw === 'object' ? raw : {}
  } catch {
    return {}
  }
}

function writeTrustedSources(sources) {
  fs.writeFileSync(TRUSTED_SOURCES_PATH, JSON.stringify(sources, null, 2), { mode: 0o600 })
  try {
    fs.chmodSync(TRUSTED_SOURCES_PATH, 0o600)
  } catch {
    // ignore
  }
}

function pruneTrustedSources(sources) {
  const now = Date.now()
  let changed = false
  for (const [key, expiresAt] of Object.entries(sources)) {
    if (!expiresAt || expiresAt < now) {
      delete sources[key]
      changed = true
    }
  }
  return changed
}

function isTrustedSource(req) {
  const key = clientKey(req)
  if (!key) return false
  const sources = readTrustedSources()
  if (pruneTrustedSources(sources)) writeTrustedSources(sources)
  return Boolean(sources[key])
}

function addTrustedSource(req) {
  const key = clientKey(req)
  if (!key) return
  const sources = readTrustedSources()
  pruneTrustedSources(sources)
  sources[key] = Date.now() + TRUSTED_SOURCE_TTL_MS
  writeTrustedSources(sources)
}

const PUBLIC_API = new Set([
  'GET /api/auth/status',
  'POST /api/auth/setup',
  'POST /api/auth/login',
  'POST /api/auth/logout',
])

function resolveSessionUser(session) {
  if (!session) return null
  if (session.userId) {
    const byId = findUserById(session.userId)
    if (byId) return byId
  }
  return findUserByUsername(session.username)
}

function requireAuth(req, res, next) {
  // Already authenticated earlier in this request by the /api middleware.
  if (req.user) return next()
  if (!isSetupComplete()) {
    return res.status(503).json({ error: 'Setup required', setupRequired: true })
  }
  const token = req.cookies?.[COOKIE_NAME]
  const session = getSession(token)
  if (!session) {
    return res.status(401).json({ error: 'Unauthorized', authRequired: true })
  }
  const user = resolveSessionUser(session)
  if (!user) {
    destroySession(token)
    clearSessionCookie(res, req)
    return res.status(401).json({ error: 'Unauthorized', authRequired: true })
  }
  req.session = session
  req.sessionToken = token
  req.user = user
  next()
}

function requireAdmin(req, res, next) {
  if (!isAdminUser(req.user)) {
    return res.status(403).json({ error: 'Admin access required' })
  }
  return next()
}

function requirePermission(...keys) {
  return (req, res, next) => {
    const perms = effectivePermissions(req.user)
    for (const key of keys) {
      if (!perms[key]) {
        return res.status(403).json({ error: 'Forbidden', permissionRequired: key })
      }
    }
    return next()
  }
}

function actionPermission(action) {
  if (action === 'start') return 'start'
  if (action === 'stop') return 'stop'
  if (action === 'restart' || action === 'reload' || action === 'pause' || action === 'unpause') {
    return 'restart'
  }
  if (action === 'delete' || action === 'remove') return 'delete'
  return null
}

function sendError(res, status, err, fallback) {
  const message = safeClientError(err, fallback)
  if (status >= 500) {
    console.error('[api]', fallback || message, err instanceof Error ? err.message : err)
  }
  return res.status(status).json({ error: message })
}

// Deny-by-default for every /api route: only the public auth endpoints skip session auth.
app.use('/api', apiLimiter, (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private')
  res.setHeader('Pragma', 'no-cache')
  res.setHeader('Expires', '0')

  // Under app.use('/api'), req.path is mount-relative; rebuild full API path.
  const fullPath = `${req.baseUrl || '/api'}${req.path}`
  const key = `${req.method} ${fullPath}`
  if (PUBLIC_API.has(key)) return next()
  return requireAuth(req, res, next)
})

if (fs.existsSync(distPath)) {
  app.use(
    express.static(distPath, {
      setHeaders(res, filePath) {
        if (filePath.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private')
        } else if (path.relative(distPath, filePath).startsWith(`assets${path.sep}`)) {
          // Vite content-hashes everything under assets/, so a changed file gets a new URL.
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
        }
      },
    }),
  )
}

app.get('/api/auth/status', (req, res) => {
  const setupRequired = !isSetupComplete()
  if (setupRequired) {
    return res.json(
      withAuthFeatures({
        setupRequired: true,
        authenticated: false,
        username: null,
        isAdmin: false,
        permissions: defaultPermissions(),
      }),
    )
  }
  const token = req.cookies?.[COOKIE_NAME]
  const session = getSession(token)
  const user = session ? resolveSessionUser(session) : null
  if (session && !user) {
    destroySession(token)
    clearSessionCookie(res, req)
    return res.json(
      withAuthFeatures({
        setupRequired: false,
        authenticated: false,
        username: null,
        isAdmin: false,
        permissions: defaultPermissions(),
      }),
    )
  }
  res.json(
    withAuthFeatures({
      setupRequired: false,
      authenticated: Boolean(user),
      ...authSessionPayload(user),
    }),
  )
})

app.post('/api/auth/setup', authLimiter, async (req, res) => {
  if (isSetupComplete()) {
    return res.status(409).json({ error: 'Setup already completed' })
  }
  const { username, password, confirmPassword } = req.body || {}
  if (password !== confirmPassword) {
    return res.status(400).json({ error: 'Passwords do not match' })
  }
  const validationError = validateCredentials(username, password)
  if (validationError) {
    return res.status(400).json({ error: validationError })
  }

  const name = username.trim()
  const passwordHash = await hashPassword(password)
  const keySalt = randomToken(16)
  const dataKey = generateDataKey()
  const kek = deriveKeyEncryptionKey(password, keySalt)
  const wrappedDataKey = wrapDataKey(dataKey, kek)
  const adminUser = {
    id: randomToken(16),
    username: name,
    passwordHash,
    keySalt,
    wrappedDataKey,
    role: 'admin',
    permissions: fullPermissions(),
    createdAt: new Date().toISOString(),
  }

  writeAuth({
    version: 2,
    users: [adminUser],
  })

  const token = createSession(adminUser, dataKey, { rememberMe: true })
  setSessionCookie(res, token, req, { rememberMe: true })
  res.json(withAuthFeatures({ ok: true, ...authSessionPayload(adminUser) }))
})

app.post('/api/auth/login', loginLimiter, async (req, res) => {
  if (!isSetupComplete()) {
    return res.status(503).json({ error: 'Setup required', setupRequired: true })
  }
  const { username, password, rememberMe } = req.body || {}
  if (typeof username !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ error: 'Invalid credentials' })
  }
  const persist = Boolean(rememberMe)
  const name = username.trim()
  const trusted = isTrustedSource(req)

  // Trusted sources skip the per-account lockout (still bounded by loginLimiter).
  if (!trusted) {
    const lock = loginLockState(name)
    if (lock.locked) {
      res.setHeader('Retry-After', String(lock.retryAfter))
      return res
        .status(429)
        .json({ error: 'Too many attempts. Try again later.', retryAfter: lock.retryAfter })
    }
  }

  const account = findUserByUsername(name)
  const passOk = account ? await verifyPassword(password, account.passwordHash) : false

  // Constant-ish failure message; still verify even on bad username when possible
  if (!account || !passOk) {
    if (!account) {
      const anyUser = listUsers()[0]
      if (anyUser?.passwordHash) await verifyPassword(password, anyUser.passwordHash)
    }
    if (!trusted) recordLoginFailure(name)
    return res.status(401).json({ error: 'Invalid username or password' })
  }

  try {
    const kek = deriveKeyEncryptionKey(password, account.keySalt)
    const dataKey = unwrapDataKey(account.wrappedDataKey, kek)
    const token = createSession(account, dataKey, { rememberMe: persist })
    setSessionCookie(res, token, req, { rememberMe: persist })
    clearLoginFailures(name)
    addTrustedSource(req)
    res.json(withAuthFeatures({ ok: true, rememberMe: persist, ...authSessionPayload(account) }))
  } catch {
    if (!trusted) recordLoginFailure(name)
    return res.status(401).json({ error: 'Invalid username or password' })
  }
})

app.post('/api/auth/logout', (req, res) => {
  const token = req.cookies?.[COOKIE_NAME]
  destroySession(token)
  clearSessionCookie(res, req)
  res.json({ ok: true })
})

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json(withAuthFeatures(authSessionPayload(req.user)))
})

app.put('/api/auth/account', requireAuth, requireAdmin, authLimiter, async (req, res) => {
  const auth = readAuth()
  if (!auth) {
    return res.status(503).json({ error: 'Setup required', setupRequired: true })
  }

  const {
    currentPassword,
    username,
    newPassword,
    confirmPassword,
  } = req.body || {}

  if (typeof currentPassword !== 'string' || !currentPassword) {
    return res.status(400).json({ error: 'Current password is required' })
  }

  const admin = req.user
  const passOk = await verifyPassword(currentPassword, admin.passwordHash)
  if (!passOk) {
    return res.status(401).json({ error: 'Current password is incorrect' })
  }

  const users = auth.users.map((user) => ({ ...user }))
  const idx = users.findIndex((user) => user.id === admin.id)
  if (idx < 0) {
    return res.status(404).json({ error: 'Admin account not found' })
  }

  const nextUser = { ...users[idx] }
  let usernameChanged = false
  let passwordChanged = false

  if (username !== undefined) {
    const usernameError = validateUsername(username)
    if (usernameError) return res.status(400).json({ error: usernameError })
    const nextName = username.trim()
    if (nextName.toLowerCase() !== String(nextUser.username).toLowerCase()) {
      if (findUserByUsername(nextName) && findUserByUsername(nextName).id !== nextUser.id) {
        return res.status(409).json({ error: 'Username already taken' })
      }
      nextUser.username = nextName
      usernameChanged = true
    }
  }

  if (newPassword !== undefined && newPassword !== '') {
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ error: 'New passwords do not match' })
    }
    const passwordError = validatePassword(newPassword)
    if (passwordError) return res.status(400).json({ error: passwordError })

    nextUser.passwordHash = await hashPassword(newPassword)
    const keySalt = randomToken(16)
    const kek = deriveKeyEncryptionKey(newPassword, keySalt)
    nextUser.keySalt = keySalt
    nextUser.wrappedDataKey = wrapDataKey(req.session.dataKey, kek)
    passwordChanged = true
  }

  if (!usernameChanged && !passwordChanged) {
    return res.status(400).json({ error: 'No changes to save' })
  }

  nextUser.updatedAt = new Date().toISOString()
  users[idx] = nextUser
  writeAuth({ version: 2, users })

  if (usernameChanged) {
    updateSessionUsername(req.sessionToken, nextUser.username, nextUser.id)
    req.session.username = nextUser.username
    req.session.userId = nextUser.id
    req.user = nextUser
  }

  res.json(withAuthFeatures({ ok: true, ...authSessionPayload(nextUser) }))
})

app.get('/api/users', requireAuth, requireAdmin, (_req, res) => {
  res.json({ users: listUsers().map(publicUser) })
})

app.post('/api/users', requireAuth, requireAdmin, authLimiter, async (req, res) => {
  const auth = readAuth()
  if (!auth) {
    return res.status(503).json({ error: 'Setup required', setupRequired: true })
  }

  const { username, password, confirmPassword, permissions } = req.body || {}
  if (password !== confirmPassword) {
    return res.status(400).json({ error: 'Passwords do not match' })
  }
  const validationError = validateCredentials(username, password)
  if (validationError) {
    return res.status(400).json({ error: validationError })
  }

  const name = username.trim()
  if (findUserByUsername(name)) {
    return res.status(409).json({ error: 'Username already taken' })
  }

  const passwordHash = await hashPassword(password)
  const keySalt = randomToken(16)
  const kek = deriveKeyEncryptionKey(password, keySalt)
  const wrappedDataKey = wrapDataKey(req.session.dataKey, kek)
  const user = {
    id: randomToken(16),
    username: name,
    passwordHash,
    keySalt,
    wrappedDataKey,
    role: 'user',
    permissions: normalizePermissions(permissions),
    createdAt: new Date().toISOString(),
  }

  writeAuth({ version: 2, users: [...auth.users, user] })
  res.status(201).json({ ok: true, user: publicUser(user) })
})

app.patch('/api/users/:id', requireAuth, requireAdmin, authLimiter, async (req, res) => {
  const auth = readAuth()
  if (!auth) {
    return res.status(503).json({ error: 'Setup required', setupRequired: true })
  }

  const idx = auth.users.findIndex((user) => user.id === req.params.id)
  if (idx < 0) {
    return res.status(404).json({ error: 'User not found' })
  }

  const target = { ...auth.users[idx] }
  if (isAdminUser(target)) {
    return res.status(400).json({ error: 'Cannot modify the admin account here' })
  }

  const { permissions, password, confirmPassword } = req.body || {}
  let changed = false

  if (permissions !== undefined) {
    target.permissions = normalizePermissions(permissions)
    changed = true
  }

  if (password !== undefined && password !== '') {
    if (password !== confirmPassword) {
      return res.status(400).json({ error: 'Passwords do not match' })
    }
    const passwordError = validatePassword(password)
    if (passwordError) return res.status(400).json({ error: passwordError })

    target.passwordHash = await hashPassword(password)
    const keySalt = randomToken(16)
    const kek = deriveKeyEncryptionKey(password, keySalt)
    target.keySalt = keySalt
    target.wrappedDataKey = wrapDataKey(req.session.dataKey, kek)
    destroySessionsForUser(target.id, target.username)
    changed = true
  }

  if (!changed) {
    return res.status(400).json({ error: 'No changes to save' })
  }

  target.updatedAt = new Date().toISOString()
  const users = [...auth.users]
  users[idx] = target
  writeAuth({ version: 2, users })
  res.json({ ok: true, user: publicUser(target) })
})

app.delete('/api/users/:id', requireAuth, requireAdmin, (req, res) => {
  const auth = readAuth()
  if (!auth) {
    return res.status(503).json({ error: 'Setup required', setupRequired: true })
  }

  const target = auth.users.find((user) => user.id === req.params.id)
  if (!target) {
    return res.status(404).json({ error: 'User not found' })
  }
  if (isAdminUser(target)) {
    return res.status(400).json({ error: 'Cannot delete the admin account' })
  }
  if (target.id === req.user.id) {
    return res.status(400).json({ error: 'Cannot delete your own account' })
  }

  destroySessionsForUser(target.id, target.username)
  writeAuth({
    version: 2,
    users: auth.users.filter((user) => user.id !== target.id),
  })
  res.json({ ok: true })
})

app.get('/api/system', requireAuth, requirePermission('viewResources'), (_req, res) => {
  try {
    res.json(getSystemStats())
  } catch (err) {
    sendError(res, 500, err, 'Failed to read system stats')
  }
})

app.post(
  '/api/system/reboot',
  requireAuth,
  requirePermission('reboot'),
  authLimiter,
  async (req, res) => {
    if (req.body?.confirm !== true) {
      return res.status(400).json({ error: 'Confirmation required' })
    }
    try {
      await rebootSystem()
      res.json({ ok: true })
    } catch (err) {
      sendError(res, 500, err, 'Failed to reboot system')
    }
  },
)

app.get('/api/docker', requireAuth, requirePermission('viewDocker'), async (_req, res) => {
  try {
    const containers = await listContainers()
    res.json({ containers })
  } catch (err) {
    sendError(res, 500, err, 'Failed to list containers')
  }
})

app.post(
  '/api/docker/compose',
  requireAuth,
  requirePermission('viewDocker', 'edit'),
  async (req, res) => {
    try {
      const body = req.body || {}
      const result = await composeUp({
        file: body.file,
        projectName: body.projectName ?? body.project,
        services: body.services,
        profiles: body.profiles,
        envFile: body.envFile,
        build: Boolean(body.build),
        displayName: body.displayName,
        description: body.description,
      })
      res.json(result)
    } catch (err) {
      const status = /Invalid|required|does not exist|No compose|must be/i.test(err.message)
        ? 400
        : 500
      sendError(res, status, err, 'Failed to start compose project')
    }
  },
)

// Specific /rename must be registered before /:action or "rename" is treated as an action.
app.post(
  '/api/docker/:id/rename',
  requireAuth,
  requirePermission('viewDocker', 'edit'),
  async (req, res) => {
  const { id } = req.params
  const { name } = req.body || {}
  try {
    const result = await renameContainer(id, name)
    res.json(result)
  } catch (err) {
    const status = /Invalid|required/i.test(err.message) ? 400 : 500
    sendError(res, status, err, 'Rename failed')
  }
})

app.patch(
  '/api/docker/:id/meta',
  requireAuth,
  requirePermission('viewDocker', 'edit'),
  (req, res) => {
    const { id } = req.params
    const { description, displayName, name } = req.body || {}
    try {
      const meta = updateContainerMeta(id, { description, displayName, name })
      res.json({ ok: true, meta })
    } catch (err) {
      const status = /Invalid|required|too long/i.test(err.message) ? 400 : 500
      sendError(res, status, err, 'Failed to update container metadata')
    }
  },
)

app.post('/api/docker/:id/:action', requireAuth, requirePermission('viewDocker'), async (req, res) => {
  const { id, action } = req.params
  const perm = actionPermission(action)
  if (!perm) {
    return res.status(400).json({ error: `Unknown action: ${action}` })
  }
  if (!effectivePermissions(req.user)[perm]) {
    return res.status(403).json({ error: 'Forbidden', permissionRequired: perm })
  }
  try {
    await containerAction(id, action)
    res.json({ ok: true })
  } catch (err) {
    const status = /Invalid|required|Unknown action/i.test(err.message) ? 400 : 500
    sendError(res, status, err, 'Container action failed')
  }
})

app.get('/api/systemd', requireAuth, requirePermission('viewSystemd'), async (_req, res) => {
  try {
    const units = await listWatchedUnits(unitSuffixesFromSettings())
    res.json({ units })
  } catch (err) {
    sendError(res, 500, err, 'Failed to list systemd units')
  }
})

app.get(
  '/api/systemd/available',
  requireAuth,
  requirePermission('viewSystemd', 'edit'),
  async (req, res) => {
    try {
      const q = String(req.query.q || '').slice(0, 120)
      const units = await listAvailableUnits(q, unitSuffixesFromSettings())
      res.json({ units })
    } catch (err) {
      sendError(res, 500, err, 'Failed to search systemd units')
    }
  },
)

app.post('/api/systemd', requireAuth, requirePermission('viewSystemd', 'edit'), async (req, res) => {
  try {
    const suffixes = unitSuffixesFromSettings()
    const entry = addWatchedUnit(req.body || {}, suffixes)
    const units = await listWatchedUnits(suffixes)
    const unit = units.find((u) => u.id === entry.id) || entry
    res.json({ ok: true, unit })
  } catch (err) {
    sendError(res, 400, err, 'Failed to add unit')
  }
})

app.delete(
  '/api/systemd/:id',
  requireAuth,
  requirePermission('viewSystemd', 'delete'),
  (req, res) => {
    try {
      removeWatchedUnit(req.params.id)
      res.json({ ok: true })
    } catch (err) {
      const status = /not found/i.test(err.message) ? 404 : 400
      sendError(res, status, err, 'Failed to remove unit')
    }
  },
)

app.patch(
  '/api/systemd/:id/meta',
  requireAuth,
  requirePermission('viewSystemd', 'edit'),
  (req, res) => {
    try {
      const { displayName, description } = req.body || {}
      const meta = updateWatchedMeta(req.params.id, { displayName, description })
      res.json({ ok: true, meta })
    } catch (err) {
      const status = /not found/i.test(err.message) ? 404 : 400
      sendError(res, status, err, 'Failed to update unit metadata')
    }
  },
)

app.post(
  '/api/systemd/:id/:action',
  requireAuth,
  requirePermission('viewSystemd'),
  async (req, res) => {
    const perm = actionPermission(req.params.action)
    if (!perm) {
      return res.status(400).json({ error: `Unknown action: ${req.params.action}` })
    }
    if (!effectivePermissions(req.user)[perm]) {
      return res.status(403).json({ error: 'Forbidden', permissionRequired: perm })
    }
    try {
      await unitAction(req.params.id, req.params.action)
      res.json({ ok: true })
    } catch (err) {
      const status = /Invalid|Unknown|not found/i.test(err.message) ? 400 : 500
      sendError(res, status, err, 'Systemd action failed')
    }
  },
)

app.get('/api/processes', requireAuth, requirePermission('viewPm2'), async (_req, res) => {
  try {
    await acquirePm2()
    const list = await pm2List()
    const meta = readMeta()
    res.json({
      processes: list.map((p) => serializeProcess(p, meta)),
      totalMemory: os.totalmem(),
      hostname: os.hostname(),
    })
  } catch (err) {
    sendError(res, 500, err, 'Failed to list processes')
  } finally {
    releasePm2()
  }
})

app.post('/api/processes', requireAuth, requirePermission('viewPm2', 'addProcess'), async (req, res) => {
  let name
  let script
  let cwd
  let args
  let interpreter
  let instances
  let execMode
  let displayName
  let description
  try {
    const body = req.body || {}
    name = assertPm2Name(body.name)
    script = assertPm2Path(body.script, 'script path')
    cwd = assertOptionalPm2Path(body.cwd, 'working directory')
    args = assertPm2Args(body.args)
    interpreter = assertPm2Interpreter(body.interpreter)
    instances = assertPm2Instances(body.instances)
    execMode = assertPm2ExecMode(body.execMode ?? body.exec_mode)
    if (body.displayName !== undefined) {
      displayName = assertMetaString(body.displayName, 'displayName', { max: 120 })
    }
    if (body.description !== undefined) {
      description = assertMetaString(body.description, 'description', { max: 500 })
    }
  } catch (err) {
    return sendError(res, 400, err, 'Invalid process')
  }

  if (!fs.existsSync(script)) {
    return res.status(400).json({ error: 'Script path does not exist on this host' })
  }
  if (cwd && !fs.existsSync(cwd)) {
    return res.status(400).json({ error: 'Working directory does not exist on this host' })
  }

  try {
    await acquirePm2()
    const startOpts = {
      name,
      script,
      exec_mode: execMode,
      instances,
    }
    if (cwd) startOpts.cwd = cwd
    if (args) startOpts.args = args
    if (interpreter) startOpts.interpreter = interpreter

    const apps = await pm2Start(startOpts)
    const started = Array.isArray(apps) ? apps[0] : apps
    const list = await pm2List()
    const proc =
      list.find((p) => p.pm_id === (started?.pm2_env?.pm_id ?? started?.pm_id)) ||
      list.find((p) => p.name === name || p.pm2_env?.name === name) ||
      null

    if (proc && (displayName !== undefined || description !== undefined)) {
      const env = proc.pm2_env || {}
      const uniqueId = env.unique_id || String(proc.pm_id)
      const meta = readMeta()
      meta[uniqueId] = {
        ...(meta[uniqueId] || {}),
        name,
      }
      if (displayName !== undefined) meta[uniqueId].displayName = displayName
      if (description !== undefined) meta[uniqueId].description = description
      writeMeta(meta)
    }

    const meta = readMeta()
    res.json({
      ok: true,
      process: proc ? serializeProcess(proc, meta) : null,
    })
  } catch (err) {
    sendError(res, 500, err, 'Failed to start process')
  } finally {
    releasePm2()
  }
})

// Specific /rename must be registered before /:action or "rename" is treated as an action.
app.post(
  '/api/processes/:id/rename',
  requireAuth,
  requirePermission('viewPm2', 'edit'),
  async (req, res) => {
  let target
  let newName
  try {
    target = assertPm2Target(req.params.id)
    newName = assertPm2Name(req.body?.name)
  } catch (err) {
    return sendError(res, 400, err, 'Invalid rename request')
  }

  try {
    await acquirePm2()
    const list = await pm2List()
    const proc = list.find(
      (p) => p.pm_id === target || p.name === target || p.pm2_env?.name === target,
    )
    if (!proc) {
      return res.status(404).json({ error: 'Process not found' })
    }
    if (isLookoutPm2Process(proc)) {
      return res.status(400).json({ error: 'The LOOKOUT process cannot be renamed.' })
    }

    const env = proc.pm2_env || {}
    if (!env.pm_exec_path) {
      return res.status(400).json({ error: 'Process has no script path to restart under a new name' })
    }

    const uniqueId = env.unique_id || String(proc.pm_id)
    const oldName = env.name
    const wasOnline = env.status === 'online'
    const restoreOpts = buildPm2StartOpts(env, oldName, { forceStopped: !wasOnline })
    const startOpts = buildPm2StartOpts(env, newName, { forceStopped: !wasOnline })

    await pm2Action(pm2.delete.bind(pm2), proc.pm_id)

    try {
      const apps = await pm2Start(startOpts)
      if (!wasOnline) {
        const started = Array.isArray(apps) ? apps[0] : apps
        const newId = started?.pm2_env?.pm_id ?? started?.pm_id
        if (newId !== undefined) {
          await pm2Action(pm2.stop.bind(pm2), newId)
        }
      }
    } catch (startErr) {
      // Best-effort restore so a failed rename does not leave the process deleted.
      try {
        const restored = await pm2Start(restoreOpts)
        if (!wasOnline) {
          const started = Array.isArray(restored) ? restored[0] : restored
          const restoredId = started?.pm2_env?.pm_id ?? started?.pm_id
          if (restoredId !== undefined) {
            await pm2Action(pm2.stop.bind(pm2), restoredId)
          }
        }
      } catch (restoreErr) {
        console.error('[api] rename restore failed', restoreErr instanceof Error ? restoreErr.message : restoreErr)
      }
      throw startErr
    }

    const meta = readMeta()
    const prev = meta[uniqueId] || meta[oldName] || {}
    meta[uniqueId] = {
      ...prev,
      name: newName,
      displayName: prev.displayName && prev.displayName !== oldName ? prev.displayName : newName,
    }
    if (meta[oldName] && oldName !== uniqueId) delete meta[oldName]
    writeMeta(meta)

    res.json({ ok: true, name: newName })
  } catch (err) {
    sendError(res, 500, err, 'Rename failed')
  } finally {
    releasePm2()
  }
})

app.post(
  '/api/processes/:id/:action',
  requireAuth,
  requirePermission('viewPm2'),
  async (req, res) => {
    const action = req.params.action
    const allowed = {
      start: pm2.restart.bind(pm2),
      stop: pm2.stop.bind(pm2),
      restart: pm2.restart.bind(pm2),
      reload: pm2.reload.bind(pm2),
      delete: pm2.delete.bind(pm2),
    }

    if (!allowed[action]) {
      return res.status(400).json({ error: `Unknown action: ${action}` })
    }

    const perm = actionPermission(action)
    if (!perm || !effectivePermissions(req.user)[perm]) {
      return res.status(403).json({ error: 'Forbidden', permissionRequired: perm || action })
    }

    let target
    try {
      target = assertPm2Target(req.params.id)
    } catch (err) {
      return sendError(res, 400, err, 'Invalid process id')
    }

    try {
      await acquirePm2()
      await pm2Action(allowed[action], target)
      if (action === 'delete') {
        const meta = readMeta()
        const idKey = String(target)
        for (const key of Object.keys(meta)) {
          if (meta[key]?.name === idKey || key === idKey) {
            delete meta[key]
          }
        }
        writeMeta(meta)
      }
      res.json({ ok: true })
    } catch (err) {
      sendError(res, 500, err, 'Process action failed')
    } finally {
      releasePm2()
    }
  },
)

app.patch(
  '/api/processes/:uniqueId/meta',
  requireAuth,
  requirePermission('viewPm2', 'edit'),
  (req, res) => {
    try {
      const uniqueId = assertPm2MetaKey(req.params.uniqueId)
      const { description, displayName, name } = req.body || {}
      const meta = readMeta()
      meta[uniqueId] = {
        ...(meta[uniqueId] || {}),
      }
      if (description !== undefined) {
        meta[uniqueId].description = assertMetaString(description, 'description', { max: 500 })
      }
      if (displayName !== undefined) {
        meta[uniqueId].displayName = assertMetaString(displayName, 'displayName', { max: 120 })
      }
      if (name !== undefined) meta[uniqueId].name = assertPm2Name(name)
      writeMeta(meta)
      res.json({ ok: true, meta: meta[uniqueId] })
    } catch (err) {
      sendError(res, 400, err, 'Failed to update process metadata')
    }
  },
)

app.get('/api/settings', requireAuth, requireAdmin, (_req, res) => {
  res.json(publicSettings(readSettings()))
})

app.put('/api/settings', requireAuth, requireAdmin, (req, res) => {
  try {
    const current = readSettings()
    const body = req.body || {}
    const nextSsh = { ...current.ssh }
    const nextAppearance = { ...current.appearance }
    const nextSystemd = { ...current.systemd }
    const nextFeatures = { ...current.features }
    const dataKey = req.session.dataKey

    if (body.ssh && typeof body.ssh === 'object') {
      const s = body.ssh
      if (s.host !== undefined) nextSsh.host = String(s.host).trim().slice(0, 253)
      if (s.port !== undefined) {
        const port = Number(s.port)
        nextSsh.port = Number.isFinite(port) && port > 0 && port <= 65535 ? Math.floor(port) : 22
      }
      if (s.username !== undefined) nextSsh.username = String(s.username).trim().slice(0, 128)
      if (s.authMethod !== undefined) {
        nextSsh.authMethod = s.authMethod === 'password' ? 'password' : 'privateKey'
      }
      if (s.privateKeyPath !== undefined) {
        nextSsh.privateKeyPath = String(s.privateKeyPath).trim().slice(0, 512)
      }

      if (typeof s.password === 'string') {
        if (s.password.length > 0) {
          if (s.password.length > 4096) {
            return res.status(400).json({ error: 'password is too long' })
          }
          nextSsh.password = encryptSecret(s.password, dataKey)
        } else if (s.clearPassword) nextSsh.password = ''
      } else if (secretPresent(nextSsh.password) && !String(nextSsh.password).startsWith('enc:v1:')) {
        nextSsh.password = encryptSecret(decryptSecret(nextSsh.password, dataKey), dataKey)
      }

      if (typeof s.passphrase === 'string') {
        if (s.passphrase.length > 0) {
          if (s.passphrase.length > 4096) {
            return res.status(400).json({ error: 'passphrase is too long' })
          }
          nextSsh.passphrase = encryptSecret(s.passphrase, dataKey)
        } else if (s.clearPassphrase) nextSsh.passphrase = ''
      } else if (
        secretPresent(nextSsh.passphrase) &&
        !String(nextSsh.passphrase).startsWith('enc:v1:')
      ) {
        nextSsh.passphrase = encryptSecret(decryptSecret(nextSsh.passphrase, dataKey), dataKey)
      }
    }

    if (body.appearance && typeof body.appearance === 'object') {
      if (body.appearance.accentColor !== undefined) {
        const accent = normalizeAccent(body.appearance.accentColor)
        if (!accent) {
          return res.status(400).json({ error: 'accentColor must be a valid hex color (e.g. #ff7800)' })
        }
        nextAppearance.accentColor = accent
      }
    }

    if (body.systemd && typeof body.systemd === 'object') {
      if (body.systemd.unitSuffixes !== undefined) {
        if (!Array.isArray(body.systemd.unitSuffixes)) {
          return res.status(400).json({ error: 'unitSuffixes must be an array' })
        }
        nextSystemd.unitSuffixes = normalizeUnitSuffixes(body.systemd.unitSuffixes)
      }
    }

    if (body.features && typeof body.features === 'object') {
      if (body.features.terminal !== undefined) {
        if (typeof body.features.terminal !== 'boolean') {
          return res.status(400).json({ error: 'features.terminal must be a boolean' })
        }
        nextFeatures.terminal = body.features.terminal
      }
    }

    // Re-encrypt any leftover plaintext secrets when settings are saved
    if (secretPresent(nextSsh.password) && !String(nextSsh.password).startsWith('enc:v1:')) {
      nextSsh.password = encryptSecret(nextSsh.password, dataKey)
    }
    if (secretPresent(nextSsh.passphrase) && !String(nextSsh.passphrase).startsWith('enc:v1:')) {
      nextSsh.passphrase = encryptSecret(nextSsh.passphrase, dataKey)
    }

    const next = {
      ...current,
      ssh: nextSsh,
      appearance: nextAppearance,
      systemd: nextSystemd,
      features: nextFeatures,
    }
    writeSettings(next)
    res.json(publicSettings(next))
  } catch (err) {
    sendError(res, 500, err, 'Failed to save settings')
  }
})

// Catch-all for unknown API routes after auth gate (still authenticated).
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found' })
})

app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next()
  if (req.path.startsWith('/api')) return next()
  // Never SPA-fallback extensioned asset URLs (avoids caching index.html as JS/CSS).
  if (path.extname(req.path)) return next()
  const index = path.join(distPath, 'index.html')
  if (!fs.existsSync(index)) return next()
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private')
  return res.sendFile(index)
})

const server = http.createServer(app)
attachProcessWebSocket(server, {
  basePath: BASE_PATH,
  isTerminalEnabled: () => publicFeatures().terminal,
})

server.listen(PORT, HOST, () => {
  const publicPath = BASE_PATH || '/'
  console.log(`LOOKOUT listening on http://${HOST}:${PORT}${publicPath === '/' ? '' : publicPath}`)
})
