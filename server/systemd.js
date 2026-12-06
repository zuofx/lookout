import { execFile } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'
import { createResultCache } from './cache.js'
import { randomToken } from './security.js'
import {
  assertSystemdUnit,
  assertSystemdWatchId,
  normalizeUnitSuffixes,
  stripUnitSuffix,
  WATCHED_UNIT_SUFFIXES,
} from './validate.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const WATCH_PATH = path.join(__dirname, 'systemd-watched.json')
const watchedCache = createResultCache(2000)

function userEnv() {
  const uid = os.userInfo().uid
  return {
    ...process.env,
    XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR || `/run/user/${uid}`,
    DBUS_SESSION_BUS_ADDRESS:
      process.env.DBUS_SESSION_BUS_ADDRESS || `unix:path=/run/user/${uid}/bus`,
  }
}

function run(args, { user = false, timeout = 15000 } = {}) {
  const binArgs = user ? ['--user', ...args] : args
  return new Promise((resolve, reject) => {
    execFile(
      'systemctl',
      binArgs,
      {
        timeout,
        maxBuffer: 8 * 1024 * 1024,
        env: user ? userEnv() : process.env,
      },
      (err, stdout, stderr) => {
        if (err) {
          const message = (stderr || stdout || err.message || 'systemctl failed').trim()
          return reject(new Error(message))
        }
        resolve(stdout)
      },
    )
  })
}

function readWatched() {
  try {
    const raw = JSON.parse(fs.readFileSync(WATCH_PATH, 'utf8'))
    return Array.isArray(raw) ? raw : []
  } catch {
    return []
  }
}

function writeWatched(list) {
  watchedCache.clear()
  fs.writeFileSync(WATCH_PATH, JSON.stringify(list, null, 2), { mode: 0o600 })
  try {
    fs.chmodSync(WATCH_PATH, 0o600)
  } catch {
    // ignore
  }
}

function parseShow(text) {
  const out = {}
  for (const line of text.split('\n')) {
    const idx = line.indexOf('=')
    if (idx === -1) continue
    out[line.slice(0, idx)] = line.slice(idx + 1)
  }
  return out
}

function normalizeUnitName(name, suffixes) {
  return assertSystemdUnit(name, suffixes)
}

async function listUnitFiles(scope, suffixes) {
  const user = scope === 'user'
  const allowed = normalizeUnitSuffixes(suffixes)
  const types = allowed.map((s) => s.slice(1)).join(',')
  const stdout = await run(
    ['list-unit-files', `--type=${types}`, '--no-pager', '--plain', '--no-legend'],
    { user },
  )
  const units = []
  for (const line of stdout.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const parts = trimmed.split(/\s+/)
    const unit = parts[0]
    if (!unit) continue
    if (!allowed.some((s) => unit.endsWith(s))) continue
    // Skip template units like foo@.service / foo@.timer
    if (/@[^.]*\.[a-z0-9]+$/i.test(unit) && unit.includes('@.')) continue
    units.push({
      unit,
      scope,
      state: parts[1] || 'unknown',
      preset: parts[2] || '',
    })
  }
  return units
}

export async function listAvailableUnits(query = '', suffixes = ['.service']) {
  const allowed = normalizeUnitSuffixes(suffixes)
  const q = String(query || '')
    .trim()
    .toLowerCase()
  const [systemUnits, userUnits] = await Promise.all([
    listUnitFiles('system', allowed).catch(() => []),
    listUnitFiles('user', allowed).catch(() => []),
  ])
  const watched = new Set(readWatched().map((w) => `${w.scope}:${w.unit}`))
  let all = [...systemUnits, ...userUnits].filter((u) => !watched.has(`${u.scope}:${u.unit}`))
  if (q) {
    all = all.filter(
      (u) => u.unit.toLowerCase().includes(q) || u.state.toLowerCase().includes(q),
    )
  }
  all.sort((a, b) => a.unit.localeCompare(b.unit) || a.scope.localeCompare(b.scope))
  return all
}

async function showUnit(unit, scope, suffixes) {
  const safeUnit = assertSystemdUnit(unit, suffixes)
  const stdout = await run(
    [
      'show',
      safeUnit,
      '-p',
      'Id',
      '-p',
      'Description',
      '-p',
      'LoadState',
      '-p',
      'ActiveState',
      '-p',
      'SubState',
      '-p',
      'UnitFileState',
      '-p',
      'MainPID',
      '-p',
      'NRestarts',
      '-p',
      'FragmentPath',
      '-p',
      'ActiveEnterTimestamp',
    ],
    { user: scope === 'user' },
  )
  return parseShow(stdout)
}

function mapStatus(activeState, subState) {
  const active = String(activeState || '').toLowerCase()
  const sub = String(subState || '').toLowerCase()
  if (active === 'active' && sub === 'running') return 'running'
  if (active === 'active') return 'active'
  if (active === 'inactive') return 'inactive'
  if (active === 'failed') return 'failed'
  if (active === 'activating') return 'activating'
  if (active === 'deactivating') return 'deactivating'
  return active || 'unknown'
}

function formatUptime(timestamp) {
  if (!timestamp || timestamp === 'n/a' || timestamp.startsWith('0')) return '—'
  const ms = Date.parse(timestamp)
  if (!Number.isFinite(ms)) return '—'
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

export function listWatchedUnits(suffixes = ['.service']) {
  const allowed = normalizeUnitSuffixes(suffixes)
  return watchedCache.get(allowed.join(','), () => loadWatchedUnits(allowed))
}

async function loadWatchedUnits(allowed) {
  const watched = readWatched()
  const results = await Promise.all(
    watched.map(async (item) => {
      const shortName = stripUnitSuffix(item.unit, allowed)
      try {
        const show = await showUnit(item.unit, item.scope, allowed)
        const status = mapStatus(show.ActiveState, show.SubState)
        return {
          id: item.id,
          unit: item.unit,
          scope: item.scope,
          name: shortName,
          displayName: item.displayName || shortName,
          description: item.description || show.Description || '',
          status,
          activeState: show.ActiveState || 'unknown',
          subState: show.SubState || '',
          loadState: show.LoadState || '',
          unitFileState: show.UnitFileState || '',
          pid: Number(show.MainPID) || 0,
          restarts: Number(show.NRestarts) || 0,
          fragmentPath: show.FragmentPath || '',
          uptime: formatUptime(show.ActiveEnterTimestamp || ''),
          error: null,
        }
      } catch (err) {
        return {
          id: item.id,
          unit: item.unit,
          scope: item.scope,
          name: shortName,
          displayName: item.displayName || shortName,
          description: item.description || '',
          status: 'unknown',
          activeState: 'unknown',
          subState: '',
          loadState: '',
          unitFileState: '',
          pid: 0,
          restarts: 0,
          fragmentPath: '',
          uptime: '—',
          error: err.message,
        }
      }
    }),
  )
  return results
}

export function addWatchedUnit({ unit, scope, displayName, description }, suffixes = ['.service']) {
  const allowed = normalizeUnitSuffixes(suffixes)
  const normalized = normalizeUnitName(unit, allowed)
  const sc = scope === 'user' ? 'user' : 'system'
  if (!normalized) throw new Error('unit is required')

  const watched = readWatched()
  if (watched.some((w) => w.unit === normalized && w.scope === sc)) {
    throw new Error('Unit is already tracked')
  }

  const entry = {
    id: randomToken(12),
    unit: normalized,
    scope: sc,
    displayName: String(displayName || stripUnitSuffix(normalized, allowed)).slice(0, 120),
    description: String(description || '').slice(0, 500),
    addedAt: new Date().toISOString(),
  }
  watched.push(entry)
  writeWatched(watched)
  return entry
}

export function removeWatchedUnit(id) {
  const watchId = assertSystemdWatchId(id)
  const watched = readWatched()
  const next = watched.filter((w) => w.id !== watchId)
  if (next.length === watched.length) throw new Error('Watched unit not found')
  writeWatched(next)
  return { ok: true }
}

export function getWatchedUnit(id) {
  const watchId = assertSystemdWatchId(id)
  return readWatched().find((w) => w.id === watchId) || null
}

export function updateWatchedMeta(id, { displayName, description } = {}) {
  const watchId = assertSystemdWatchId(id)
  const watched = readWatched()
  const item = watched.find((w) => w.id === watchId)
  if (!item) throw new Error('Watched unit not found')
  if (displayName !== undefined) item.displayName = String(displayName).slice(0, 120)
  if (description !== undefined) item.description = String(description).slice(0, 500)
  writeWatched(watched)
  return item
}

export async function unitAction(id, action) {
  const watchId = assertSystemdWatchId(id)
  const watched = readWatched()
  const item = watched.find((w) => w.id === watchId)
  if (!item) throw new Error('Watched unit not found')

  const allowed = {
    start: 'start',
    stop: 'stop',
    restart: 'restart',
    reload: 'reload',
  }
  const cmd = allowed[action]
  if (!cmd) throw new Error(`Unknown action: ${action}`)

  // Already-watched units may use any previously accepted ending.
  const unit = assertSystemdUnit(item.unit, WATCHED_UNIT_SUFFIXES)
  try {
    await run([cmd, unit], { user: item.scope === 'user' })
  } finally {
    watchedCache.clear()
  }
  return { ok: true }
}
