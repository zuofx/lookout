import crypto from 'crypto'
import bcrypt from 'bcryptjs'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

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

function writeRestricted(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), { mode: 0o600 })
  try {
    fs.chmodSync(filePath, 0o600)
  } catch {
    // ignore
  }
}

export function readAuth() {
  try {
    return JSON.parse(fs.readFileSync(AUTH_PATH, 'utf8'))
  } catch {
    return null
  }
}

export function writeAuth(auth) {
  writeRestricted(AUTH_PATH, auth)
}

export function isSetupComplete() {
  const auth = readAuth()
  return Boolean(auth?.username && auth?.passwordHash && auth?.wrappedDataKey && auth?.keySalt)
}

function readSessionsFile() {
  try {
    return JSON.parse(fs.readFileSync(SESSIONS_PATH, 'utf8'))
  } catch {
    return {}
  }
}

function writeSessionsFile(sessions) {
  writeRestricted(SESSIONS_PATH, sessions)
}

/** dataKey buffers live only in process memory */
const sessionDataKeys = new Map()

export function createSession(username, dataKey, { rememberMe = false } = {}) {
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
    username,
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
  return { id, username: session.username, dataKey }
}

export function destroySession(token) {
  if (!token) return
  const id = hashToken(token)
  const sessions = readSessionsFile()
  delete sessions[id]
  writeSessionsFile(sessions)
  sessionDataKeys.delete(id)
}

export function updateSessionUsername(token, username) {
  if (!token) return
  const id = hashToken(token)
  const sessions = readSessionsFile()
  if (!sessions[id]) return
  sessions[id].username = username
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
  const raw = String(process.env.BASE_PATH || '').trim()
  if (!raw || raw === '/') return '/'
  const withSlash = raw.startsWith('/') ? raw : `/${raw}`
  return withSlash.replace(/\/+$/, '') || '/'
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
