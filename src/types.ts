export type ProcessStatus =
  | 'online'
  | 'stopping'
  | 'stopped'
  | 'launching'
  | 'errored'
  | 'one-launch-status'
  | string

export interface UserPermissions {
  viewPm2: boolean
  viewDocker: boolean
  viewSystemd: boolean
  viewSystemdLogs: boolean
  viewResources: boolean
  start: boolean
  stop: boolean
  restart: boolean
  edit: boolean
  addProcess: boolean
  attachPm2: boolean
  attachPm2Input: boolean
  attachDocker: boolean
  attachDockerInput: boolean
  delete: boolean
  reboot: boolean
  terminal: boolean
}

export type UserRole = 'admin' | 'user'

export interface LookoutUser {
  id: string
  username: string
  role: UserRole
  isAdmin: boolean
  permissions: UserPermissions
  createdAt: string | null
  updatedAt: string | null
}

export const DEFAULT_PERMISSIONS: UserPermissions = {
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

export const FULL_PERMISSIONS: UserPermissions = {
  viewPm2: true,
  viewDocker: true,
  viewSystemd: true,
  viewSystemdLogs: true,
  viewResources: true,
  start: true,
  stop: true,
  restart: true,
  edit: true,
  addProcess: true,
  attachPm2: true,
  attachPm2Input: true,
  attachDocker: true,
  attachDockerInput: true,
  delete: true,
  reboot: true,
  terminal: true,
}

export const PERMISSION_LABELS: { key: keyof UserPermissions; label: string; group: string }[] = [
  { key: 'viewPm2', label: 'View PM2', group: 'Sections' },
  { key: 'viewDocker', label: 'View Docker', group: 'Sections' },
  { key: 'viewSystemd', label: 'View systemd', group: 'Sections' },
  { key: 'viewSystemdLogs', label: 'View systemd logs', group: 'Sections' },
  { key: 'viewResources', label: 'View resources', group: 'Sections' },
  { key: 'start', label: 'Start', group: 'Actions' },
  { key: 'stop', label: 'Stop', group: 'Actions' },
  { key: 'restart', label: 'Restart / reload', group: 'Actions' },
  { key: 'edit', label: 'Edit / rename / add services & containers', group: 'Actions' },
  { key: 'addProcess', label: 'Add PM2 processes', group: 'Actions' },
  { key: 'attachPm2', label: 'PM2 attach (read output)', group: 'Actions' },
  { key: 'attachPm2Input', label: 'PM2 attach (send input)', group: 'Actions' },
  { key: 'attachDocker', label: 'Docker attach (read output)', group: 'Actions' },
  { key: 'attachDockerInput', label: 'Docker attach (send input)', group: 'Actions' },
  { key: 'delete', label: 'Delete / remove', group: 'Actions' },
  { key: 'reboot', label: 'Reboot VM', group: 'Host' },
  { key: 'terminal', label: 'Host terminal (when Terminal tab is enabled)', group: 'Host' },
]

export interface Pm2Process {
  id: number
  pid: number
  name: string
  displayName: string
  description: string
  uniqueId: string
  mode: string
  status: ProcessStatus
  cpu: number
  memory: number
  memoryMb: number
  memoryPct: number
  uptime: string
  uptimeMs: number
  restarts: number
  namespace: string
  execPath: string
  cwd: string
  instances: number
  /** True for the PM2 process running this LOOKOUT instance — PM2 name is locked. */
  isLookout?: boolean
}

export interface ProcessListResponse {
  processes: Pm2Process[]
  totalMemory: number
  hostname: string
}

export type SshAuthMethod = 'password' | 'privateKey'

export interface SshSettings {
  host: string
  port: number
  username: string
  authMethod: SshAuthMethod
  privateKeyPath: string
  hasPassword: boolean
  hasPassphrase: boolean
}

export interface AppearanceSettings {
  accentColor: string
}

export interface SystemdSettings {
  /** Allowed unit file endings for Add service search (e.g. .service, .timer). */
  unitSuffixes: string[]
}

export interface FeatureSettings {
  /** When true, users with the Host terminal permission see the Terminal tab. */
  terminal: boolean
}

export interface AppSettings {
  ssh: SshSettings
  appearance: AppearanceSettings
  systemd: SystemdSettings
  features: FeatureSettings
}

export interface SshSettingsUpdate {
  host: string
  port: number
  username: string
  authMethod: SshAuthMethod
  privateKeyPath: string
  password?: string
  passphrase?: string
  clearPassword?: boolean
  clearPassphrase?: boolean
}

export interface SettingsUpdate {
  ssh?: SshSettingsUpdate
  appearance?: Partial<AppearanceSettings>
  systemd?: Partial<SystemdSettings>
  features?: Partial<FeatureSettings>
}

export interface DockerContainer {
  id: string
  fullId: string
  name: string
  displayName: string
  description: string
  image: string
  status: string
  statusText: string
  health: string
  ports: string
  networks: string
  createdAt: string
  project: string
  service: string
  cpu: number
  memory: number
  memoryMb: number
  memoryPct: number
  netIO: string
  blockIO: string
  pids: number
}

export interface DockerListResponse {
  containers: DockerContainer[]
}

export type SystemdScope = 'system' | 'user'

export interface SystemdUnit {
  id: string
  unit: string
  scope: SystemdScope
  name: string
  displayName: string
  description: string
  status: string
  activeState: string
  subState: string
  loadState: string
  unitFileState: string
  pid: number
  restarts: number
  fragmentPath: string
  uptime: string
  error: string | null
}

export interface SystemdAvailableUnit {
  unit: string
  scope: SystemdScope
  state: string
  preset: string
}

export interface SystemdListResponse {
  units: SystemdUnit[]
}

export interface SystemdAvailableResponse {
  units: SystemdAvailableUnit[]
}

export interface SystemHostInfo {
  user: string
  hostname: string
  os: string
  host: string
  kernel: string
  arch: string
  platform: string
  cpuModel: string
  cores: number
  gpu: string
  shell: string
  terminal: string
  desktop: string
  resolution: string
  node: string
  machineId: string
  kernelBuild: string
}

export interface SystemStats {
  hostname: string
  platform: string
  uptime: number
  load: { one: number; five: number; fifteen: number }
  cores: number
  cpu: {
    overall: number
    cores: { id: number; usage: number }[]
  }
  memory: {
    total: number
    used: number
    available: number
    free: number
    buffers: number
    cached: number
    usedPct: number
    swapTotal: number
    swapUsed: number
    swapFree: number
    swapPct: number
  }
  network: {
    rxPerSec: number
    txPerSec: number
    rx: number
    tx: number
  }
  disks: {
    mount: string
    total: number
    used: number
    free: number
    usedPct: number
  }[]
  host?: SystemHostInfo
  sampledAt: number
}
