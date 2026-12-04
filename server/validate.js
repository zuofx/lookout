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

export function assertSystemdUnit(value) {
  const raw = String(value || '').trim()
  const v = raw.endsWith('.service') ? raw : `${raw}.service`
  if (v.startsWith('-')) throw new Error('Invalid unit')
  if (v.length > 256) throw new Error('Invalid unit')
  // allow systemd escaping like \x2d
  if (!/^[a-zA-Z0-9@._:\\-]+\.service$/.test(v)) throw new Error('Invalid unit')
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
