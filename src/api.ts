import type {
  AppSettings,
  DockerListResponse,
  ProcessListResponse,
  SettingsUpdate,
  SystemdAvailableResponse,
  SystemdListResponse,
  SystemdScope,
  SystemdUnit,
  SystemStats,
} from './types'

const BASE = `${import.meta.env.BASE_URL.replace(/\/$/, '')}/api`

export class ApiError extends Error {
  status: number
  authRequired: boolean
  setupRequired: boolean

  constructor(
    message: string,
    status: number,
    flags: { authRequired?: boolean; setupRequired?: boolean } = {},
  ) {
    super(message)
    this.status = status
    this.authRequired = Boolean(flags.authRequired)
    this.setupRequired = Boolean(flags.setupRequired)
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  })

  let data: { error?: string; authRequired?: boolean; setupRequired?: boolean } = {}
  try {
    data = await res.json()
  } catch {
    data = {}
  }

  if (!res.ok) {
    throw new ApiError(data.error || res.statusText, res.status, {
      authRequired: data.authRequired || res.status === 401,
      setupRequired: data.setupRequired,
    })
  }
  return data as T
}

export function fetchAuthStatus() {
  return request<{
    setupRequired: boolean
    authenticated: boolean
    username: string | null
  }>('/auth/status')
}

export function setup(username: string, password: string, confirmPassword: string) {
  return request<{ ok: boolean; username: string }>('/auth/setup', {
    method: 'POST',
    body: JSON.stringify({ username, password, confirmPassword }),
  })
}

export function login(username: string, password: string, rememberMe = false) {
  return request<{ ok: boolean; username: string; rememberMe: boolean }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password, rememberMe: Boolean(rememberMe) }),
  })
}

export function logout() {
  return request<{ ok: boolean }>('/auth/logout', { method: 'POST' })
}

export function updateAccount(body: {
  currentPassword: string
  username?: string
  newPassword?: string
  confirmPassword?: string
}) {
  return request<{ ok: boolean; username: string }>('/auth/account', {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}

export function fetchProcesses() {
  return request<ProcessListResponse>('/processes')
}

export function fetchSystemStats() {
  return request<SystemStats>('/system')
}

export function rebootHost() {
  return request<{ ok: boolean }>('/system/reboot', {
    method: 'POST',
    body: JSON.stringify({ confirm: true }),
  })
}

export function fetchContainers() {
  return request<DockerListResponse>('/docker')
}

export function containerAction(
  id: string,
  action: 'start' | 'stop' | 'restart' | 'pause' | 'unpause' | 'remove',
) {
  return request<{ ok: boolean }>(`/docker/${encodeURIComponent(id)}/${action}`, {
    method: 'POST',
  })
}

export function updateContainerMeta(
  id: string,
  body: { description?: string; displayName?: string },
) {
  return request<{ ok: boolean }>(`/docker/${encodeURIComponent(id)}/meta`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

export function renameContainer(id: string, name: string) {
  return request<{ ok: boolean; name: string }>(`/docker/${encodeURIComponent(id)}/rename`, {
    method: 'POST',
    body: JSON.stringify({ name }),
  })
}

export function fetchSystemdUnits() {
  return request<SystemdListResponse>('/systemd')
}

export function fetchAvailableSystemdUnits(query = '') {
  const q = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : ''
  return request<SystemdAvailableResponse>(`/systemd/available${q}`)
}

export function addSystemdUnit(body: {
  unit: string
  scope: SystemdScope
  displayName?: string
  description?: string
}) {
  return request<{ ok: boolean; unit: SystemdUnit }>('/systemd', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function removeSystemdUnit(id: string) {
  return request<{ ok: boolean }>(`/systemd/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function systemdAction(id: string, action: 'start' | 'stop' | 'restart' | 'reload') {
  return request<{ ok: boolean }>(`/systemd/${encodeURIComponent(id)}/${action}`, {
    method: 'POST',
  })
}

export function updateSystemdMeta(
  id: string,
  body: { description?: string; displayName?: string },
) {
  return request<{ ok: boolean }>(`/systemd/${encodeURIComponent(id)}/meta`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

export function fetchSettings() {
  return request<AppSettings>('/settings')
}

export function saveSettings(body: SettingsUpdate) {
  return request<AppSettings>('/settings', {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}

export function processAction(
  id: number | string,
  action: 'start' | 'stop' | 'restart' | 'reload' | 'delete',
) {
  return request<{ ok: boolean }>(`/processes/${id}/${action}`, { method: 'POST' })
}

export function updateMeta(
  uniqueId: string,
  body: { description?: string; displayName?: string },
) {
  return request<{ ok: boolean }>(`/processes/${encodeURIComponent(uniqueId)}/meta`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

export function renameProcess(id: number | string, name: string) {
  return request<{ ok: boolean; name: string }>(`/processes/${id}/rename`, {
    method: 'POST',
    body: JSON.stringify({ name }),
  })
}
