import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import cookieParser from 'cookie-parser'
import rateLimit from 'express-rate-limit'
import pm2 from 'pm2'
import os from 'os'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import {
  COOKIE_NAME,
  clearSessionCookie,
  createSession,
  decryptSecret,
  deriveKeyEncryptionKey,
  destroySession,
  encryptSecret,
  generateDataKey,
  getSession,
  hashPassword,
  isSetupComplete,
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
import { getSystemStats } from './system.js'
import {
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

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const META_PATH = path.join(__dirname, 'metadata.json')
const SETTINGS_PATH = path.join(__dirname, 'settings.json')
const PORT = process.env.PORT || 3847
const HOST = process.env.HOST || '127.0.0.1'

const DEFAULT_ACCENT = '#0d7a6f'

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
  fs.writeFileSync(META_PATH, JSON.stringify(meta, null, 2))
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
    }
  } catch {
    return structuredClone(DEFAULT_SETTINGS)
  }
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
  }
}

function connectPm2() {
  return new Promise((resolve, reject) => {
    pm2.connect((err) => (err ? reject(err) : resolve()))
  })
}

function pm2List() {
  return new Promise((resolve, reject) => {
    pm2.list((err, list) => (err ? reject(err) : resolve(list)))
  })
}

function pm2Action(fn, id) {
  return new Promise((resolve, reject) => {
    fn.call(pm2, id, (err, proc) => (err ? reject(err) : resolve(proc)))
  })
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
app.use(
  helmet({
    contentSecurityPolicy: false,
  }),
)
app.use(
  cors({
    origin: true,
    credentials: true,
  }),
)
app.use(express.json({ limit: '32kb' }))
app.use(cookieParser())
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate')
  res.setHeader('Pragma', 'no-cache')
  next()
})

const distPath = path.join(__dirname, '..', 'dist')
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath))
}

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts. Try again later.' },
})

function requireAuth(req, res, next) {
  if (!isSetupComplete()) {
    return res.status(503).json({ error: 'Setup required', setupRequired: true })
  }
  const token = req.cookies?.[COOKIE_NAME]
  const session = getSession(token)
  if (!session) {
    return res.status(401).json({ error: 'Unauthorized', authRequired: true })
  }
  req.session = session
  req.sessionToken = token
  next()
}

app.get('/api/auth/status', (req, res) => {
  const setupRequired = !isSetupComplete()
  if (setupRequired) {
    return res.json({ setupRequired: true, authenticated: false, username: null })
  }
  const token = req.cookies?.[COOKIE_NAME]
  const session = getSession(token)
  res.json({
    setupRequired: false,
    authenticated: Boolean(session),
    username: session?.username || null,
  })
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

  const user = username.trim()
  const passwordHash = await hashPassword(password)
  const keySalt = randomToken(16)
  const dataKey = generateDataKey()
  const kek = deriveKeyEncryptionKey(password, keySalt)
  const wrappedDataKey = wrapDataKey(dataKey, kek)

  writeAuth({
    username: user,
    passwordHash,
    keySalt,
    wrappedDataKey,
    createdAt: new Date().toISOString(),
  })

  const token = createSession(user, dataKey)
  setSessionCookie(res, token, req)
  res.json({ ok: true, username: user })
})

app.post('/api/auth/login', authLimiter, async (req, res) => {
  if (!isSetupComplete()) {
    return res.status(503).json({ error: 'Setup required', setupRequired: true })
  }
  const { username, password } = req.body || {}
  if (typeof username !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ error: 'Invalid credentials' })
  }

  const auth = readAuth()
  const user = username.trim()
  const userOk = auth && user === auth.username
  const passOk = auth ? await verifyPassword(password, auth.passwordHash) : false

  // Constant-ish failure message; still verify even on bad username when possible
  if (!userOk || !passOk) {
    if (!userOk && auth) {
      await verifyPassword(password, auth.passwordHash)
    }
    return res.status(401).json({ error: 'Invalid username or password' })
  }

  try {
    const kek = deriveKeyEncryptionKey(password, auth.keySalt)
    const dataKey = unwrapDataKey(auth.wrappedDataKey, kek)
    const token = createSession(auth.username, dataKey)
    setSessionCookie(res, token, req)
    res.json({ ok: true, username: auth.username })
  } catch {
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
  res.json({ username: req.session.username })
})

app.put('/api/auth/account', requireAuth, authLimiter, async (req, res) => {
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

  const passOk = await verifyPassword(currentPassword, auth.passwordHash)
  if (!passOk) {
    return res.status(401).json({ error: 'Current password is incorrect' })
  }

  const next = { ...auth }
  let usernameChanged = false
  let passwordChanged = false

  if (username !== undefined) {
    const usernameError = validateUsername(username)
    if (usernameError) return res.status(400).json({ error: usernameError })
    const nextUser = username.trim()
    if (nextUser !== auth.username) {
      next.username = nextUser
      usernameChanged = true
    }
  }

  if (newPassword !== undefined && newPassword !== '') {
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ error: 'New passwords do not match' })
    }
    const passwordError = validatePassword(newPassword)
    if (passwordError) return res.status(400).json({ error: passwordError })

    next.passwordHash = await hashPassword(newPassword)
    const keySalt = randomToken(16)
    const kek = deriveKeyEncryptionKey(newPassword, keySalt)
    next.keySalt = keySalt
    next.wrappedDataKey = wrapDataKey(req.session.dataKey, kek)
    passwordChanged = true
  }

  if (!usernameChanged && !passwordChanged) {
    return res.status(400).json({ error: 'No changes to save' })
  }

  next.updatedAt = new Date().toISOString()
  writeAuth(next)

  if (usernameChanged) {
    updateSessionUsername(req.sessionToken, next.username)
    req.session.username = next.username
  }

  res.json({ ok: true, username: next.username })
})

app.get('/api/system', requireAuth, (_req, res) => {
  try {
    res.json(getSystemStats())
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

app.get('/api/docker', requireAuth, async (_req, res) => {
  try {
    const containers = await listContainers()
    res.json({ containers })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

app.post('/api/docker/:id/:action', requireAuth, async (req, res) => {
  const { id, action } = req.params
  try {
    await containerAction(id, action)
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

app.patch('/api/docker/:id/meta', requireAuth, (req, res) => {
  const { id } = req.params
  const { description, displayName, name } = req.body || {}
  try {
    const meta = updateContainerMeta(id, { description, displayName, name })
    res.json({ ok: true, meta })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

app.post('/api/docker/:id/rename', requireAuth, async (req, res) => {
  const { id } = req.params
  const { name } = req.body || {}
  try {
    const result = await renameContainer(id, name)
    res.json(result)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

app.get('/api/systemd', requireAuth, async (_req, res) => {
  try {
    const units = await listWatchedUnits()
    res.json({ units })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

app.get('/api/systemd/available', requireAuth, async (req, res) => {
  try {
    const units = await listAvailableUnits(req.query.q || '')
    res.json({ units })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

app.post('/api/systemd', requireAuth, async (req, res) => {
  try {
    const entry = addWatchedUnit(req.body || {})
    const units = await listWatchedUnits()
    const unit = units.find((u) => u.id === entry.id) || entry
    res.json({ ok: true, unit })
  } catch (err) {
    res.status(400).json({ error: err.message })
  }
})

app.delete('/api/systemd/:id', requireAuth, (req, res) => {
  try {
    removeWatchedUnit(req.params.id)
    res.json({ ok: true })
  } catch (err) {
    res.status(404).json({ error: err.message })
  }
})

app.patch('/api/systemd/:id/meta', requireAuth, (req, res) => {
  try {
    const { displayName, description } = req.body || {}
    const meta = updateWatchedMeta(req.params.id, { displayName, description })
    res.json({ ok: true, meta })
  } catch (err) {
    res.status(404).json({ error: err.message })
  }
})

app.post('/api/systemd/:id/:action', requireAuth, async (req, res) => {
  try {
    await unitAction(req.params.id, req.params.action)
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

app.get('/api/processes', requireAuth, async (_req, res) => {
  try {
    await connectPm2()
    const list = await pm2List()
    const meta = readMeta()
    res.json({
      processes: list.map((p) => serializeProcess(p, meta)),
      totalMemory: os.totalmem(),
      hostname: os.hostname(),
    })
  } catch (err) {
    res.status(500).json({ error: err.message })
  } finally {
    pm2.disconnect()
  }
})

app.post('/api/processes/:id/:action', requireAuth, async (req, res) => {
  const { id } = req.params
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

  try {
    await connectPm2()
    const target = Number.isNaN(Number(id)) ? id : Number(id)
    await pm2Action(allowed[action], target)
    if (action === 'delete') {
      const meta = readMeta()
      for (const key of Object.keys(meta)) {
        if (meta[key]?.name === id || key === id) {
          delete meta[key]
        }
      }
      writeMeta(meta)
    }
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ error: err.message })
  } finally {
    pm2.disconnect()
  }
})

app.patch('/api/processes/:uniqueId/meta', requireAuth, async (req, res) => {
  const { uniqueId } = req.params
  const { description, displayName, name } = req.body || {}
  const meta = readMeta()
  meta[uniqueId] = {
    ...(meta[uniqueId] || {}),
  }
  if (description !== undefined) meta[uniqueId].description = description
  if (displayName !== undefined) meta[uniqueId].displayName = displayName
  if (name !== undefined) meta[uniqueId].name = name
  writeMeta(meta)
  res.json({ ok: true, meta: meta[uniqueId] })
})

app.post('/api/processes/:id/rename', requireAuth, async (req, res) => {
  const { id } = req.params
  const { name } = req.body || {}
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'name is required' })
  }
  const newName = name.trim()

  try {
    await connectPm2()
    const list = await pm2List()
    const targetId = Number.isNaN(Number(id)) ? id : Number(id)
    const proc = list.find(
      (p) => p.pm_id === targetId || p.name === targetId || p.pm2_env?.name === targetId,
    )
    if (!proc) {
      return res.status(404).json({ error: 'Process not found' })
    }

    const env = proc.pm2_env || {}
    const uniqueId = env.unique_id || String(proc.pm_id)
    const oldName = env.name
    const wasOnline = env.status === 'online'

    const startOpts = {
      name: newName,
      script: env.pm_exec_path,
      cwd: env.pm_cwd,
      interpreter: env.exec_interpreter,
      exec_mode: env.exec_mode,
      instances: env.instances,
      env: env.env || {},
      autorestart: env.autorestart,
      watch: env.watch,
    }

    await pm2Action(pm2.delete.bind(pm2), proc.pm_id)

    if (wasOnline) {
      await new Promise((resolve, reject) => {
        pm2.start(startOpts, (err) => (err ? reject(err) : resolve()))
      })
    } else {
      await new Promise((resolve, reject) => {
        pm2.start({ ...startOpts, autorestart: false }, (err, apps) => {
          if (err) return reject(err)
          const started = Array.isArray(apps) ? apps[0] : apps
          const newId = started?.pm2_env?.pm_id ?? started?.pm_id
          if (newId !== undefined) {
            pm2.stop(newId, (stopErr) => (stopErr ? reject(stopErr) : resolve()))
          } else {
            resolve()
          }
        })
      })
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
    res.status(500).json({ error: err.message })
  } finally {
    pm2.disconnect()
  }
})

app.get('/api/settings', requireAuth, (req, res) => {
  res.json(publicSettings(readSettings()))
})

app.put('/api/settings', requireAuth, (req, res) => {
  const current = readSettings()
  const body = req.body || {}
  const nextSsh = { ...current.ssh }
  const nextAppearance = { ...current.appearance }
  const dataKey = req.session.dataKey

  if (body.ssh && typeof body.ssh === 'object') {
    const s = body.ssh
    if (s.host !== undefined) nextSsh.host = String(s.host).trim()
    if (s.port !== undefined) {
      const port = Number(s.port)
      nextSsh.port = Number.isFinite(port) && port > 0 ? port : 22
    }
    if (s.username !== undefined) nextSsh.username = String(s.username).trim()
    if (s.authMethod !== undefined) {
      nextSsh.authMethod = s.authMethod === 'password' ? 'password' : 'privateKey'
    }
    if (s.privateKeyPath !== undefined) nextSsh.privateKeyPath = String(s.privateKeyPath).trim()

    if (typeof s.password === 'string') {
      if (s.password.length > 0) nextSsh.password = encryptSecret(s.password, dataKey)
      else if (s.clearPassword) nextSsh.password = ''
    } else if (secretPresent(nextSsh.password) && !String(nextSsh.password).startsWith('enc:v1:')) {
      nextSsh.password = encryptSecret(decryptSecret(nextSsh.password, dataKey), dataKey)
    }

    if (typeof s.passphrase === 'string') {
      if (s.passphrase.length > 0) nextSsh.passphrase = encryptSecret(s.passphrase, dataKey)
      else if (s.clearPassphrase) nextSsh.passphrase = ''
    } else if (secretPresent(nextSsh.passphrase) && !String(nextSsh.passphrase).startsWith('enc:v1:')) {
      nextSsh.passphrase = encryptSecret(decryptSecret(nextSsh.passphrase, dataKey), dataKey)
    }
  }

  if (body.appearance && typeof body.appearance === 'object') {
    if (body.appearance.accentColor !== undefined) {
      const accent = normalizeAccent(body.appearance.accentColor)
      if (!accent) {
        return res.status(400).json({ error: 'accentColor must be a valid hex color (e.g. #0d7a6f)' })
      }
      nextAppearance.accentColor = accent
    }
  }

  // Re-encrypt any leftover plaintext secrets when settings are saved
  if (secretPresent(nextSsh.password) && !String(nextSsh.password).startsWith('enc:v1:')) {
    nextSsh.password = encryptSecret(nextSsh.password, dataKey)
  }
  if (secretPresent(nextSsh.passphrase) && !String(nextSsh.passphrase).startsWith('enc:v1:')) {
    nextSsh.passphrase = encryptSecret(nextSsh.passphrase, dataKey)
  }

  const next = { ...current, ssh: nextSsh, appearance: nextAppearance }
  writeSettings(next)
  res.json(publicSettings(next))
})

app.use((req, res, next) => {
  if (req.method !== 'GET' || req.path.startsWith('/api')) return next()
  const index = path.join(distPath, 'index.html')
  if (fs.existsSync(index)) return res.sendFile(index)
  next()
})

app.listen(PORT, HOST, () => {
  console.log(`PM2 GUI listening on http://${HOST}:${PORT}`)
})
