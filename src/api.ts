import type {
  AppSettings,
  DockerListResponse,
  LookoutUser,
  Pm2Process,
  ProcessListResponse,
  SettingsUpdate,
  SystemdAvailableResponse,
  SystemdListResponse,
  SystemdScope,
  SystemdUnit,
  SystemStats,
  UserPermissions,
} from './types'

const BASE_URL = import.meta.env.BASE_URL.replace(/\/$/, '')
const BASE = `${BASE_URL}/api`

export function processAttachWsUrl(id: number | string) {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  const path = `${BASE_URL}/api/processes/${encodeURIComponent(String(id))}/attach`
  return `${proto}//${window.location.host}${path}`
}

export function dockerAttachWsUrl(id: string) {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  const path = `${BASE_URL}/api/docker/${encodeURIComponent(id)}/attach`
  return `${proto}//${window.location.host}${path}`
}

export function systemdLogsWsUrl(id: string) {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  const path = `${BASE_URL}/api/systemd/${encodeURIComponent(id)}/logs`
  return `${proto}//${window.location.host}${path}`
}

export function hostTerminalWsUrl() {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  const path = `${BASE_URL}/api/terminal`
  return `${proto}//${window.location.host}${path}`
}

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

export type AuthSession = {
  username: string | null
  isAdmin: boolean
  permissions: UserPermissions
  features?: { terminal: boolean }
}

export function fetchAuthStatus() {
  return request<
    {
      setupRequired: boolean
      authenticated: boolean
    } & AuthSession
  >('/auth/status')
}

export function setup(username: string, password: string, confirmPassword: string) {
  return request<{ ok: boolean } & AuthSession>('/auth/setup', {
    method: 'POST',
    body: JSON.stringify({ username, password, confirmPassword }),
  })
}

export function login(username: string, password: string, rememberMe = false) {
  return request<{ ok: boolean; rememberMe: boolean } & AuthSession>('/auth/login', {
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
  return request<{ ok: boolean } & AuthSession>('/auth/account', {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}

export function fetchUsers() {
  return request<{ users: LookoutUser[] }>('/users')
}

export function createUser(body: {
  username: string
  password: string
  confirmPassword: string
  permissions: UserPermissions
}) {
  return request<{ ok: boolean; user: LookoutUser }>('/users', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function updateUser(
  id: string,
  body: {
    permissions?: UserPermissions
    password?: string
    confirmPassword?: string
  },
) {
  return request<{ ok: boolean; user: LookoutUser }>(`/users/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

export function deleteUser(id: string) {
  return request<{ ok: boolean }>(`/users/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

export function fetchProcesses() {
  return request<ProcessListResponse>('/processes')
}

export function createProcess(body: {
  name: string
  script: string
  cwd?: string
  args?: string | string[]
  interpreter?: string
  instances?: number
  execMode?: 'fork' | 'cluster'
  displayName?: string
  description?: string
}) {
  return request<{ ok: boolean; process: Pm2Process | null }>('/processes', {
    method: 'POST',
    body: JSON.stringify(body),
  })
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

export function composeUp(body: {
  file: string
  projectName?: string
  services?: string | string[]
  profiles?: string | string[]
  envFile?: string
  build?: boolean
  displayName?: string
  description?: string
}) {
  return request<{ ok: boolean; file: string; project: string | null; output: string }>(
    '/docker/compose',
    {
      method: 'POST',
      body: JSON.stringify(body),
    },
  )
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
