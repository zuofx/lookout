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
