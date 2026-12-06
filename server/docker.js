import { execFile } from 'child_process'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { createResultCache } from './cache.js'
import {
  assertComposeProfiles,
  assertComposeProjectName,
  assertComposeServices,
  assertDockerName,
  assertDockerRef,
  assertOptionalPm2Path,
  assertPm2Path,
} from './validate.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const META_PATH = path.join(__dirname, 'docker-metadata.json')
const containerCache = createResultCache(2000)

function run(args, { timeout = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile('docker', args, { timeout, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const message = (stderr || err.message || 'Docker command failed').trim()
        const error = new Error(message)
        error.code = err.code
        return reject(error)
      }
      resolve(stdout)
    })
  })
}

const COMPOSE_FILENAMES = [
  'compose.yaml',
  'compose.yml',
  'docker-compose.yml',
  'docker-compose.yaml',
]

function resolveComposeFile(rawPath) {
  const input = assertPm2Path(rawPath, 'compose file')
  if (!fs.existsSync(input)) {
    throw new Error('Compose path does not exist on this host')
  }
  const stat = fs.statSync(input)
  if (stat.isFile()) return input
  if (!stat.isDirectory()) throw new Error('Compose path must be a file or directory')
  for (const name of COMPOSE_FILENAMES) {
    const candidate = path.join(input, name)
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate
  }
  throw new Error('No compose.yaml / docker-compose.yml found in that directory')
}

/** Start containers from a compose file (`docker compose up -d`). */
export async function composeUp({
  file,
  projectName,
  services,
  profiles,
  envFile,
  build = false,
  displayName,
  description,
} = {}) {
  const composeFile = resolveComposeFile(file)
  const project = assertComposeProjectName(projectName)
  const serviceList = assertComposeServices(services)
  const profileList = assertComposeProfiles(profiles)
  const envPath = assertOptionalPm2Path(envFile, 'env file')
  if (envPath && !fs.existsSync(envPath)) {
    throw new Error('Env file does not exist on this host')
  }
  const label =
    displayName === undefined || displayName === null
      ? undefined
      : String(displayName).trim().slice(0, 120)
  const desc =
    description === undefined || description === null
      ? undefined
      : String(description).trim().slice(0, 500)

  const args = ['compose', '-f', composeFile]
  if (project) args.push('-p', project)
  if (envPath) args.push('--env-file', envPath)
  if (profileList) {
    for (const profile of profileList) args.push('--profile', profile)
  }
  args.push('up', '-d')
  if (build) args.push('--build')
  if (serviceList) args.push(...serviceList)

  // Pulls/builds can take a while.
  const stdout = await run(args, { timeout: 10 * 60 * 1000 })
  containerCache.clear()

  if (label || desc) {
    try {
      const psArgs = ['compose', '-f', composeFile]
      if (project) psArgs.push('-p', project)
      if (envPath) psArgs.push('--env-file', envPath)
      psArgs.push('ps', '-a', '--format', '{{.ID}}\t{{.Service}}')
      if (serviceList) psArgs.push(...serviceList)
      const psOut = await run(psArgs, { timeout: 30000 })
      const rows = psOut
        .trim()
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const idx = line.indexOf('\t')
          if (idx === -1) return { id: line, service: '' }
          return { id: line.slice(0, idx), service: line.slice(idx + 1) }
        })
      const multi = rows.length > 1
      for (const row of rows) {
        const shortId = row.id.slice(0, 12)
        const metaUpdate = {}
        if (label) {
          metaUpdate.displayName = multi && row.service ? `${label} (${row.service})` : label
        }
        if (desc) metaUpdate.description = desc
        updateContainerMeta(shortId, metaUpdate)
      }
    } catch {
      // Compose succeeded; metadata is best-effort.
    }
  }

  return { ok: true, file: composeFile, project: project || null, output: String(stdout || '').slice(0, 4000) }
}

function readMeta() {
  try {
    return JSON.parse(fs.readFileSync(META_PATH, 'utf8'))
  } catch {
    return {}
  }
}

function writeMeta(meta) {
  containerCache.clear()
  fs.writeFileSync(META_PATH, JSON.stringify(meta, null, 2), { mode: 0o600 })
  try {
    fs.chmodSync(META_PATH, 0o600)
  } catch {
    // ignore
  }
}

function parseJsonLines(text) {
  return text
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
}

function parsePercent(value) {
  if (!value || value === '--') return 0
  return Number(String(value).replace('%', '')) || 0
}

function parseMemUsage(value) {
  if (!value || value === '--') return { used: 0, limit: 0, usedMb: 0 }
  const [usedStr, limitStr] = String(value).split('/').map((s) => s.trim())
  const toBytes = (s) => {
    const m = String(s).match(/^([\d.]+)\s*([KMGT]?i?B)$/i)
    if (!m) return 0
    const n = Number(m[1])
    const unit = m[2].toUpperCase()
    const map = {
      B: 1,
      KB: 1000,
      MB: 1000 ** 2,
      GB: 1000 ** 3,
      TB: 1000 ** 4,
      KIB: 1024,
      MIB: 1024 ** 2,
      GIB: 1024 ** 3,
      TIB: 1024 ** 4,
    }
    return n * (map[unit] || 1)
  }
  const used = toBytes(usedStr)
  const limit = toBytes(limitStr)
  return { used, limit, usedMb: used / (1024 * 1024) }
}

function labelValue(labels, key) {
  if (!labels) return ''
  if (typeof labels === 'object') return labels[key] || ''
  const parts = String(labels).split(',')
  for (const part of parts) {
    const idx = part.indexOf('=')
    if (idx === -1) continue
    if (part.slice(0, idx) === key) return part.slice(idx + 1)
  }
  return ''
}

function mapState(state) {
  const s = String(state || '').toLowerCase()
  if (s === 'running') return 'running'
  if (s === 'exited' || s === 'dead') return 'exited'
  if (s === 'created') return 'created'
  if (s === 'paused') return 'paused'
  if (s === 'restarting') return 'restarting'
  return s || 'unknown'
}

const STATS_INTERVAL_MS = 2000
const STATS_IDLE_MS = 30000

// `docker stats --no-stream` takes about a second, so it is sampled in the background
// while the container list is requested; list responses use the latest sample.
let statsById = null
let statsPromise = null
let statsLoopActive = false
let lastListAt = 0

async function loadStats() {
  const statsRaw = await run(['stats', '--no-stream', '--format', '{{json .}}'])
  const byId = {}
  if (statsRaw.trim()) {
    for (const row of parseJsonLines(statsRaw)) {
      const id = row.ID || row.Container || ''
      const short = id.slice(0, 12)
      const mem = parseMemUsage(row.MemUsage)
      const entry = {
        cpu: parsePercent(row.CPUPerc),
        memoryPct: parsePercent(row.MemPerc),
        memoryMb: mem.usedMb,
        memory: mem.used,
        netIO: row.NetIO || '',
        blockIO: row.BlockIO || '',
        pids: Number(row.PIDs) || 0,
      }
      if (id) byId[id] = entry
      if (short) byId[short] = entry
      if (row.Name) byId[row.Name] = entry
    }
  }
  return byId
}

function sampleStats() {
  if (!statsPromise) {
    statsPromise = loadStats()
      .then((byId) => {
        statsById = byId
      })
      .catch(() => {
        statsById = {}
      })
      .finally(() => {
        statsPromise = null
      })
  }
  return statsPromise
}

async function statsLoop() {
  statsLoopActive = true
  try {
    while (Date.now() - lastListAt < STATS_IDLE_MS) {
      await new Promise((resolve) => setTimeout(resolve, STATS_INTERVAL_MS))
      await sampleStats()
    }
  } finally {
    statsLoopActive = false
  }
}

async function loadRows() {
  const raw = await run(['ps', '-a', '--no-trunc', '--format', '{{json .}}'])
  return raw.trim() ? parseJsonLines(raw) : []
}

export async function listContainers() {
  lastListAt = Date.now()
  if (!statsLoopActive) {
    void statsLoop()
    await sampleStats()
  } else if (statsById === null) {
    await sampleStats()
  }
  const statsIndex = statsById || {}
  const rows = await containerCache.get('rows', loadRows)
  const meta = readMeta()

  return rows.map((row) => {
    const id = row.ID || ''
    const shortId = id.slice(0, 12)
    const name = row.Names || row.Name || shortId
    const entry = meta[id] || meta[shortId] || meta[name] || {}
    const stats = statsIndex[id] || statsIndex[shortId] || statsIndex[name] || {}
    const state = mapState(row.State)
    const project = labelValue(row.Labels, 'com.docker.compose.project')
    const service = labelValue(row.Labels, 'com.docker.compose.service')

    return {
      id: shortId,
      fullId: id,
      name,
      displayName: entry.displayName || name,
      description: entry.description || '',
      image: row.Image || '',
      status: state,
      statusText: row.Status || '',
      health: row.HealthStatus || row.Health || '',
      ports: row.Ports || '',
      networks: row.Networks || '',
      createdAt: row.CreatedAt || '',
      project,
      service,
      cpu: stats.cpu ?? 0,
      memory: stats.memory ?? 0,
      memoryMb: stats.memoryMb ?? 0,
      memoryPct: stats.memoryPct ?? 0,
      netIO: stats.netIO || '',
      blockIO: stats.blockIO || '',
      pids: stats.pids ?? 0,
    }
  })
}

export async function containerAction(id, action) {
  const ref = assertDockerRef(id)
  const allowed = {
    start: ['start'],
    stop: ['stop'],
    restart: ['restart'],
    pause: ['pause'],
    unpause: ['unpause'],
    remove: ['rm', '-f'],
  }
  const args = allowed[action]
  if (!args) throw new Error(`Unknown action: ${action}`)
  try {
    await run([...args, ref])
  } finally {
    containerCache.clear()
  }
  if (action === 'remove') {
    const meta = readMeta()
    for (const key of Object.keys(meta)) {
      if (key === ref || key.startsWith(ref) || meta[key]?.name === ref) {
        delete meta[key]
      }
    }
    writeMeta(meta)
  }
  return { ok: true }
}

export async function renameContainer(id, name) {
  const ref = assertDockerRef(id)
  const next = assertDockerName(name)
  try {
    await run(['rename', ref, next])
  } finally {
    containerCache.clear()
  }
  const meta = readMeta()
  const prev = meta[ref] || meta[id] || {}
  meta[ref] = {
    ...prev,
    name: next,
    displayName: prev.displayName && prev.displayName !== prev.name ? prev.displayName : next,
  }
  writeMeta(meta)
  return { ok: true, name: next }
}

export function updateContainerMeta(id, { description, displayName, name } = {}) {
  const ref = assertDockerRef(id)
  const meta = readMeta()
  meta[ref] = { ...(meta[ref] || meta[id] || {}) }
  if (description !== undefined) meta[ref].description = String(description).slice(0, 500)
  if (displayName !== undefined) meta[ref].displayName = String(displayName).slice(0, 120)
  if (name !== undefined) meta[ref].name = assertDockerName(name)
  writeMeta(meta)
  return meta[ref]
}
