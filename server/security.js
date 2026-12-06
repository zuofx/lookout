import crypto from 'crypto'
import bcrypt from 'bcryptjs'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { BASE_PATH } from './env.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const AUTH_PATH = path.join(__dirname, 'auth.json')
export const SESSIONS_PATH = path.join(__dirname, 'sessions.json')

const BCRYPT_ROUNDS = 12
/** Persistent "Remember me" sessions */
const SESSION_TTL_REMEMBER_MS = 1000 * 60 * 60 * 24 * 30
/** Browser-session / non-remembered logins (server-side cap) */
const SESSION_TTL_SHORT_MS = 1000 * 60 * 60 * 12
const ENC_PREFIX = 'enc:v1:'
export const COOKIE_NAME = 'lookout.sid'
export const SESSION_TTL_MS = SESSION_TTL_REMEMBER_MS
export { SESSION_TTL_REMEMBER_MS, SESSION_TTL_SHORT_MS }

export const PERMISSION_KEYS = [
  'viewPm2',
  'viewDocker',
  'viewSystemd',
  'viewSystemdLogs',
  'viewResources',
  'start',
  'stop',
  'restart',
  'edit',
  'addProcess',
  'attachPm2',
  'attachPm2Input',
  'attachDocker',
  'attachDockerInput',
  'delete',
  'reboot',
  'terminal',
]

export function fullPermissions() {
  return Object.fromEntries(PERMISSION_KEYS.map((key) => [key, true]))
}

export function defaultPermissions() {
  return {
    viewPm2: true,
    viewDocker: true,
    viewSystemd: true,
    viewSystemdLogs: false,
    viewResources: true,
    start: true,
    stop: true,
    restart: true,
    edit: true,
    addProcess: false,
    attachPm2: false,
    attachPm2Input: false,
    attachDocker: false,
    attachDockerInput: false,
    delete: false,
    reboot: false,
    terminal: false,
  }
}

export function normalizePermissions(raw) {
  const base = defaultPermissions()
  if (!raw || typeof raw !== 'object') return base
  const next = { ...base }
  for (const key of PERMISSION_KEYS) {
    if (typeof raw[key] === 'boolean') next[key] = raw[key]
  }
  // Legacy single `attach` → read-only attach only (stdin must be granted explicitly).
  if (typeof raw.attach === 'boolean') {
    if (typeof raw.attachPm2 !== 'boolean') next.attachPm2 = raw.attach
    if (typeof raw.attachDocker !== 'boolean') next.attachDocker = raw.attach
  }
  return next
}

export function sessionTtlMs(rememberMe) {
  return rememberMe ? SESSION_TTL_REMEMBER_MS : SESSION_TTL_SHORT_MS
}

export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url')
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex')
}

export async function hashPassword(password) {
  return bcrypt.hash(password, BCRYPT_ROUNDS)
}

export async function verifyPassword(password, hash) {
  return bcrypt.compare(password, hash)
}

export function deriveKeyEncryptionKey(password, salt) {
  return crypto.scryptSync(password, Buffer.from(salt, 'base64url'), 32, {
    N: 16384,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  })
}

export function generateDataKey() {
  return crypto.randomBytes(32)
}

export function wrapDataKey(dataKey, kek) {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', kek, iv)
  const encrypted = Buffer.concat([cipher.update(dataKey), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`
}

export function unwrapDataKey(wrapped, kek) {
  const [ivB64, tagB64, dataB64] = String(wrapped).split('.')
  if (!ivB64 || !tagB64 || !dataB64) throw new Error('Invalid wrapped key')
  const iv = Buffer.from(ivB64, 'base64url')
  const tag = Buffer.from(tagB64, 'base64url')
  const data = Buffer.from(dataB64, 'base64url')
  const decipher = crypto.createDecipheriv('aes-256-gcm', kek, iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(data), decipher.final()])
}

export function encryptSecret(plaintext, dataKey) {
  if (!plaintext) return ''
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', dataKey, iv)
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return (
    ENC_PREFIX +
    `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`
  )
}

export function decryptSecret(value, dataKey) {
  if (!value) return ''
  if (!String(value).startsWith(ENC_PREFIX)) return String(value)
  const payload = String(value).slice(ENC_PREFIX.length)
  const [ivB64, tagB64, dataB64] = payload.split('.')
  if (!ivB64 || !tagB64 || !dataB64) throw new Error('Invalid ciphertext')
  const iv = Buffer.from(ivB64, 'base64url')
  const tag = Buffer.from(tagB64, 'base64url')
  const data = Buffer.from(dataB64, 'base64url')
  const decipher = crypto.createDecipheriv('aes-256-gcm', dataKey, iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
}

export function secretPresent(value) {
  return Boolean(value && String(value).length > 0)
}

const jsonCache = new Map()

/** Parsed JSON reused until the file changes on disk; callers get their own copy. */
function readJsonCached(filePath) {
  const stat = fs.statSync(filePath)
  const hit = jsonCache.get(filePath)
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) {
    return structuredClone(hit.data)
  }
  const data = JSON.parse(fs.readFileSync(filePath, 'utf8'))
  jsonCache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, data })
  return structuredClone(data)
}

function writeRestricted(filePath, data) {
  jsonCache.delete(filePath)
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), { mode: 0o600 })
  try {
    fs.chmodSync(filePath, 0o600)
  } catch {
    // ignore
  }
}

function isLegacyAuth(auth) {
  return Boolean(
    auth &&
      !Array.isArray(auth.users) &&
      auth.username &&
      auth.passwordHash &&
      auth.wrappedDataKey &&
      auth.keySalt,
  )
}

function isV2Auth(auth) {
  return Boolean(auth && auth.version === 2 && Array.isArray(auth.users))
}

export function migrateAuth(auth) {
  if (!auth) return null
  if (isV2Auth(auth)) {
    return {
      version: 2,
      users: auth.users.map((user) => ({
        ...user,
        permissions: normalizePermissions(user.permissions),
      })),
    }
  }
  if (!isLegacyAuth(auth)) return null
  return {
    version: 2,
    users: [
      {
        id: randomToken(16),
        username: auth.username,
        passwordHash: auth.passwordHash,
        keySalt: auth.keySalt,
        wrappedDataKey: auth.wrappedDataKey,
        role: 'admin',
        permissions: fullPermissions(),
        createdAt: auth.createdAt || new Date().toISOString(),
        updatedAt: auth.updatedAt,
      },
    ],
  }
}

export function readAuth() {
  try {
    const raw = readJsonCached(AUTH_PATH)
    const migrated = migrateAuth(raw)
    if (!migrated) return null
    if (!isV2Auth(raw)) {
      writeAuth(migrated)
    }
    return migrated
  } catch {
    return null
  }
}

export function writeAuth(auth) {
  writeRestricted(AUTH_PATH, auth)
}

export function isSetupComplete() {
  const auth = readAuth()
  if (!auth?.users?.length) return false
  return auth.users.some(
    (user) =>
      user?.role === 'admin' &&
      user?.username &&
      user?.passwordHash &&
      user?.wrappedDataKey &&
      user?.keySalt,
  )
}

export function listUsers() {
  return readAuth()?.users || []
}

export function findUserByUsername(username) {
  const key = String(username || '')
    .trim()
    .toLowerCase()
  if (!key) return null
  return listUsers().find((user) => String(user.username || '').toLowerCase() === key) || null
}

export function findUserById(id) {
  const key = String(id || '')
  if (!key) return null
  return listUsers().find((user) => user.id === key) || null
}

export function isAdminUser(user) {
  return Boolean(user && user.role === 'admin')
}

export function effectivePermissions(user) {
  if (!user) return defaultPermissions()
  if (isAdminUser(user)) return fullPermissions()
  return normalizePermissions(user.permissions)
}

export function publicUser(user) {
  if (!user) return null
  return {
    id: user.id,
    username: user.username,
    role: user.role === 'admin' ? 'admin' : 'user',
    isAdmin: isAdminUser(user),
    permissions: effectivePermissions(user),
    createdAt: user.createdAt || null,
    updatedAt: user.updatedAt || null,
  }
}

export function authSessionPayload(user) {
  if (!user) {
    return { username: null, isAdmin: false, permissions: defaultPermissions() }
  }
  return {
    username: user.username,
    isAdmin: isAdminUser(user),
    permissions: effectivePermissions(user),
  }
}

function readSessionsFile() {
  try {
    return readJsonCached(SESSIONS_PATH)
  } catch {
    return {}
  }
}

function writeSessionsFile(sessions) {
  writeRestricted(SESSIONS_PATH, sessions)
}

/** dataKey buffers live only in process memory */
const sessionDataKeys = new Map()

export function createSession(user, dataKey, { rememberMe = false } = {}) {
  const token = randomToken(32)
  const id = hashToken(token)
  const sessions = readSessionsFile()
  const now = Date.now()
  const ttlMs = sessionTtlMs(rememberMe)
  for (const [key, session] of Object.entries(sessions)) {
    if (!session?.expiresAt || session.expiresAt < now) {
      delete sessions[key]
      sessionDataKeys.delete(key)
    }
  }
  sessions[id] = {
    userId: user.id,
    username: user.username,
    rememberMe: Boolean(rememberMe),
    createdAt: now,
    expiresAt: now + ttlMs,
  }
  writeSessionsFile(sessions)
  sessionDataKeys.set(id, Buffer.from(dataKey))
  return token
}

export function getSession(token) {
  if (!token) return null
  const id = hashToken(token)
  const sessions = readSessionsFile()
  const session = sessions[id]
  if (!session) return null
  if (!session.expiresAt || session.expiresAt < Date.now()) {
    delete sessions[id]
    writeSessionsFile(sessions)
    sessionDataKeys.delete(id)
    return null
  }
  const dataKey = sessionDataKeys.get(id)
  if (!dataKey) {
    delete sessions[id]
    writeSessionsFile(sessions)
    return null
  }
  return {
    id,
    userId: session.userId || null,
    username: session.username,
    dataKey,
  }
}

export function destroySession(token) {
  if (!token) return
  const id = hashToken(token)
  const sessions = readSessionsFile()
  delete sessions[id]
  writeSessionsFile(sessions)
  sessionDataKeys.delete(id)
}

export function destroySessionsForUser(userId, username) {
  const sessions = readSessionsFile()
  let changed = false
  for (const [key, session] of Object.entries(sessions)) {
    const matchId = userId && session.userId === userId
    const matchName =
      username &&
      String(session.username || '').toLowerCase() === String(username).toLowerCase()
    if (matchId || matchName) {
      delete sessions[key]
      sessionDataKeys.delete(key)
      changed = true
    }
  }
  if (changed) writeSessionsFile(sessions)
}

export function updateSessionUsername(token, username, userId) {
  if (!token) return
  const id = hashToken(token)
  const sessions = readSessionsFile()
  if (!sessions[id]) return
  sessions[id].username = username
  if (userId) sessions[id].userId = userId
  writeSessionsFile(sessions)
}

export function shouldUseSecureCookies(req) {
  if (process.env.COOKIE_SECURE === '1') return true
  if (process.env.COOKIE_SECURE === '0') return false
  // Behind cloudflared/HTTPS proxies, Express sets req.secure when trust proxy is on
  return Boolean(req?.secure)
}

/** Cookie path must match the public URL prefix (e.g. /chariot behind a tunnel path). */
export function cookiePath() {
  return BASE_PATH || '/'
}

export function setSessionCookie(res, token, req, { rememberMe = false } = {}) {
  const options = {
    httpOnly: true,
    sameSite: 'strict',
    secure: shouldUseSecureCookies(req),
    path: cookiePath(),
  }
  if (rememberMe) {
    // Persistent cookie aligned with long server TTL
    options.maxAge = SESSION_TTL_REMEMBER_MS
  }
  // Without maxAge the cookie is a browser session cookie (cleared on close)
  res.cookie(COOKIE_NAME, token, options)
}

export function clearSessionCookie(res, req) {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'strict',
    secure: shouldUseSecureCookies(req),
    path: cookiePath(),
  })
}
