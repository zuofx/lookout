import fs from 'fs'

function assertAbsolutePathShape(v, label) {
  if (!v.startsWith('/')) throw new Error(`${label} must be an absolute path`)
  if (v.includes('\0')) throw new Error(`Invalid ${label}`)
  if (v.split('/').includes('..')) throw new Error(`Invalid ${label}`)
  if (!/^[a-zA-Z0-9/._+-]+$/.test(v)) throw new Error(`Invalid ${label}`)
  if (v.length > 512) throw new Error(`${label} is too long`)
}

/** Absolute path on the host for a PM2 script, cwd, compose file, or env file. Resolves symlinks when the path exists. */
export function assertPm2Path(value, label = 'path') {
  const v = String(value || '').trim()
  if (!v) throw new Error(`${label} is required`)
  assertAbsolutePathShape(v, label)
  if (!fs.existsSync(v)) return v
  let real
  try {
    real = fs.realpathSync(v)
  } catch {
    throw new Error(`Invalid ${label}`)
  }
  assertAbsolutePathShape(real, label)
  return real
}

export function assertOptionalPm2Path(value, label = 'path') {
  if (value === undefined || value === null) return undefined
  const v = String(value).trim()
  if (!v) return undefined
  return assertPm2Path(v, label)
}

export function assertDockerRef(value, label = 'container') {
  const v = String(value || '').trim()
  if (!v) throw new Error(`${label} is required`)
  if (v.startsWith('-')) throw new Error(`Invalid ${label}`)
  if (v.length > 128) throw new Error(`Invalid ${label}`)
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(v)) throw new Error(`Invalid ${label}`)
  return v
}

export function assertDockerName(value) {
  const v = String(value || '').trim()
  if (!v) throw new Error('name is required')
  if (v.startsWith('-')) throw new Error('Invalid name')
  if (v.length > 128) throw new Error('Invalid name')
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(v)) throw new Error('Invalid name')
  return v
}

const DEFAULT_UNIT_SUFFIXES = ['.service']

/** Suffixes accepted for already-watched units (add-time config may be narrower). */
export const WATCHED_UNIT_SUFFIXES = [
  '.service',
  '.timer',
  '.socket',
  '.path',
  '.target',
  '.mount',
  '.automount',
  '.swap',
  '.slice',
  '.scope',
  '.device',
]

/** Normalize user-configured unit endings (e.g. .service, .timer). */
export function normalizeUnitSuffixes(value) {
  const raw = Array.isArray(value) ? value : DEFAULT_UNIT_SUFFIXES
  const out = []
  const seen = new Set()
  for (const item of raw) {
    if (typeof item !== 'string') continue
    let s = item.trim().toLowerCase()
    if (!s) continue
    if (!s.startsWith('.')) s = `.${s}`
    if (!/^\.[a-z][a-z0-9]{0,15}$/.test(s)) continue
    if (seen.has(s)) continue
    seen.add(s)
    out.push(s)
    if (out.length >= 16) break
  }
  return out.length ? out : [...DEFAULT_UNIT_SUFFIXES]
}

export function stripUnitSuffix(unit, suffixes = DEFAULT_UNIT_SUFFIXES) {
  const name = String(unit || '')
  const allowed = normalizeUnitSuffixes(suffixes)
  for (const suffix of allowed) {
    if (name.endsWith(suffix)) return name.slice(0, -suffix.length)
  }
  return name.replace(/\.[a-z0-9]+$/i, '')
}

export function assertSystemdUnit(value, suffixes = DEFAULT_UNIT_SUFFIXES) {
  const allowed = normalizeUnitSuffixes(suffixes)
  const raw = String(value || '').trim()
  if (!raw) throw new Error('Invalid unit')
  if (raw.startsWith('-')) throw new Error('Invalid unit')

  let v = raw
  const matched = allowed.find((s) => raw.toLowerCase().endsWith(s))
  if (matched) {
    // keep original casing for the name; force lowercase suffix
    v = raw.slice(0, raw.length - matched.length) + matched
  } else {
    const existing = raw.match(/\.[a-z0-9]+$/i)
    if (existing && !allowed.includes(existing[0].toLowerCase())) {
      throw new Error(`Unit type ${existing[0]} is not allowed`)
    }
    const fallback = allowed.includes('.service') ? '.service' : allowed[0]
    v = `${raw}${fallback}`
  }

  if (v.length > 256) throw new Error('Invalid unit')
  const suffixPattern = allowed.map((s) => s.replace('.', '\\.')).join('|')
  // allow systemd escaping like \x2d
  if (!new RegExp(`^[a-zA-Z0-9@._:\\\\-]+(${suffixPattern})$`, 'i').test(v)) {
    throw new Error('Invalid unit')
  }
  return v
}

export function assertSystemdWatchId(value) {
  const v = String(value || '').trim()
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(v)) throw new Error('Invalid id')
  return v
}

export function assertPm2Target(value) {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0) return value
  const v = String(value ?? '').trim()
  if (!v) throw new Error('Invalid process id')
  if (/^\d+$/.test(v)) return Number(v)
  if (v.startsWith('-')) throw new Error('Invalid process id')
  if (!/^[a-zA-Z0-9._-]+$/.test(v) || v.length > 128) throw new Error('Invalid process id')
  return v
}

export function assertPm2Name(value) {
  const v = String(value || '').trim()
  if (!v || v.length > 128) throw new Error('Invalid name')
  if (!/^[a-zA-Z0-9._-]+$/.test(v)) throw new Error('Invalid name')
  return v
}

export function assertPm2Args(value) {
  if (value === undefined || value === null) return undefined
  if (Array.isArray(value)) {
    const args = value.map((a) => String(a))
    if (args.length > 64) throw new Error('Too many arguments')
    for (const a of args) {
      if (a.length > 512) throw new Error('Argument is too long')
      if (a.includes('\0')) throw new Error('Invalid argument')
    }
    return args.length ? args : undefined
  }
  if (typeof value !== 'string') throw new Error('Invalid arguments')
  const trimmed = value.trim()
  if (!trimmed) return undefined
  if (trimmed.length > 2048) throw new Error('Arguments are too long')
  const args = trimmed.split(/\s+/).filter(Boolean)
  if (args.length > 64) throw new Error('Too many arguments')
  return args
}

export function assertPm2Interpreter(value) {
  if (value === undefined || value === null) return undefined
  const v = String(value).trim()
  if (!v) return undefined
  if (v.length > 128) throw new Error('interpreter is too long')
  if (!/^[a-zA-Z0-9/._+-]+$/.test(v)) throw new Error('Invalid interpreter')
  return v
}

export function assertPm2Instances(value) {
  if (value === undefined || value === null || value === '') return 1
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1 || n > 64) throw new Error('instances must be 1–64')
  return n
}

export function assertPm2ExecMode(value) {
  if (value === undefined || value === null || value === '') return 'fork'
  const v = String(value).trim().toLowerCase().replace(/_mode$/, '')
  if (v !== 'fork' && v !== 'cluster') throw new Error('exec mode must be fork or cluster')
  return v
}

export function assertComposeProjectName(value) {
  if (value === undefined || value === null) return undefined
  const v = String(value).trim()
  if (!v) return undefined
  if (v.length > 64) throw new Error('project name is too long')
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(v)) throw new Error('Invalid project name')
  return v
}

export function assertComposeServices(value) {
  if (value === undefined || value === null) return undefined
  if (Array.isArray(value)) {
    const services = value.map((s) => String(s).trim()).filter(Boolean)
    if (services.length > 32) throw new Error('Too many services')
    for (const s of services) {
      if (s.length > 128) throw new Error('Service name is too long')
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(s)) throw new Error(`Invalid service name: ${s}`)
    }
    return services.length ? services : undefined
  }
  if (typeof value !== 'string') throw new Error('Invalid services')
  const trimmed = value.trim()
  if (!trimmed) return undefined
  return assertComposeServices(trimmed.split(/\s+/).filter(Boolean))
}

export function assertComposeProfiles(value) {
  if (value === undefined || value === null) return undefined
  if (Array.isArray(value)) {
    const profiles = value.map((s) => String(s).trim()).filter(Boolean)
    if (profiles.length > 16) throw new Error('Too many profiles')
    for (const p of profiles) {
      if (p.length > 64) throw new Error('Profile name is too long')
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(p)) throw new Error(`Invalid profile: ${p}`)
    }
    return profiles.length ? profiles : undefined
  }
  if (typeof value !== 'string') throw new Error('Invalid profiles')
  const trimmed = value.trim()
  if (!trimmed) return undefined
  return assertComposeProfiles(trimmed.split(/\s+/).filter(Boolean))
}

export function assertMetaString(value, label, { max = 500, allowEmpty = true } = {}) {
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new Error(`Invalid ${label}`)
  if (value.length > max) throw new Error(`${label} is too long`)
  if (!allowEmpty && !value.trim()) throw new Error(`${label} is required`)
  return value
}

export function safeClientError(err, fallback = 'Request failed') {
  const message = err instanceof Error ? err.message : String(err || fallback)
  // Avoid leaking raw process/tooling stderr dumps that can include paths/env
  if (message.length > 300) return fallback
  if (/node_modules|\/home\/|\/var\/|Traceback|EACCES|password|token/i.test(message)) {
    return fallback
  }
  return message || fallback
}
