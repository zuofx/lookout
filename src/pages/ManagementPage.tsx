import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ApiError,
  containerAction,
  fetchContainers,
  fetchProcesses,
  fetchSystemdUnits,
  processAction,
  removeSystemdUnit,
  renameContainer,
  renameProcess,
  systemdAction,
  updateContainerMeta,
  updateMeta,
  updateSystemdMeta,
} from '../api'
import { useAuth } from '../auth'
import { DockerTile } from '../components/DockerTile'
import { ProcessTile } from '../components/ProcessTile'
import { ResourceMonitor } from '../components/ResourceMonitor'
import { SystemdPicker } from '../components/SystemdPicker'
import { SystemdTile } from '../components/SystemdTile'
import {
  hideTile,
  readHiddenStore,
  unhideTile,
  writeHiddenStore,
  type HiddenSection,
} from '../hiddenTiles'
import type { DockerContainer, Pm2Process, SystemdUnit } from '../types'

interface Props {
  onHostname: (hostname: string) => void
}

export function ManagementPage({ onHostname }: Props) {
  const { refresh: refreshAuth } = useAuth()
  const [processes, setProcesses] = useState<Pm2Process[]>([])
  const [containers, setContainers] = useState<DockerContainer[]>([])
  const [systemdUnits, setSystemdUnits] = useState<SystemdUnit[]>([])
  const [error, setError] = useState<string | null>(null)
  const [dockerError, setDockerError] = useState<string | null>(null)
  const [systemdError, setSystemdError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [dockerLoading, setDockerLoading] = useState(true)
  const [systemdLoading, setSystemdLoading] = useState(true)
  const [busyIds, setBusyIds] = useState<Set<number>>(new Set())
  const [busyContainers, setBusyContainers] = useState<Set<string>>(new Set())
  const [busySystemd, setBusySystemd] = useState<Set<string>>(new Set())
  const [pickerOpen, setPickerOpen] = useState(false)
  const [hiddenStore, setHiddenStore] = useState(readHiddenStore)
  const [showHidden, setShowHidden] = useState({
    pm2: false,
    docker: false,
    systemd: false,
  })

  const setSectionHidden = (section: HiddenSection, id: string, hide: boolean) => {
    setHiddenStore((prev) => {
      const next = hide ? hideTile(section, id, prev) : unhideTile(section, id, prev)
      writeHiddenStore(next)
      return next
    })
  }

  const visibleProcesses = useMemo(
    () =>
      processes.filter(
        (p) => showHidden.pm2 || !hiddenStore.pm2.includes(String(p.uniqueId || p.id)),
      ),
    [processes, hiddenStore.pm2, showHidden.pm2],
  )
  const visibleContainers = useMemo(
    () =>
      containers.filter((c) => showHidden.docker || !hiddenStore.docker.includes(c.id)),
    [containers, hiddenStore.docker, showHidden.docker],
  )
  const visibleSystemd = useMemo(
    () =>
      systemdUnits.filter((u) => showHidden.systemd || !hiddenStore.systemd.includes(u.id)),
    [systemdUnits, hiddenStore.systemd, showHidden.systemd],
  )

  const refresh = useCallback(
    async (silent = false) => {
      try {
        if (!silent) setLoading(true)
        const data = await fetchProcesses()
        setProcesses(data.processes)
        onHostname(data.hostname)
        setError(null)
      } catch (err) {
        if (err instanceof ApiError && (err.authRequired || err.setupRequired)) {
          await refreshAuth()
          return
        }
        setError(err instanceof Error ? err.message : 'Failed to load processes')
      } finally {
        setLoading(false)
      }
    },
    [onHostname, refreshAuth],
  )

  const refreshDocker = useCallback(
    async (silent = false) => {
      try {
        if (!silent) setDockerLoading(true)
        const data = await fetchContainers()
        setContainers(data.containers)
        setDockerError(null)
      } catch (err) {
        if (err instanceof ApiError && (err.authRequired || err.setupRequired)) {
          await refreshAuth()
          return
        }
        setDockerError(err instanceof Error ? err.message : 'Failed to load containers')
      } finally {
        setDockerLoading(false)
      }
    },
    [refreshAuth],
  )

  const refreshSystemd = useCallback(
    async (silent = false) => {
      try {
        if (!silent) setSystemdLoading(true)
        const data = await fetchSystemdUnits()
        setSystemdUnits(data.units)
        setSystemdError(null)
      } catch (err) {
        if (err instanceof ApiError && (err.authRequired || err.setupRequired)) {
          await refreshAuth()
          return
        }
        setSystemdError(err instanceof Error ? err.message : 'Failed to load systemd units')
      } finally {
        setSystemdLoading(false)
      }
    },
    [refreshAuth],
  )

  useEffect(() => {
    refresh()
    refreshDocker()
    refreshSystemd()
    const id = setInterval(() => {
      refresh(true)
      refreshDocker(true)
      refreshSystemd(true)
    }, 3000)
    return () => clearInterval(id)
  }, [refresh, refreshDocker, refreshSystemd])

  const withBusy = async (id: number, fn: () => Promise<unknown>) => {
    setBusyIds((prev) => new Set(prev).add(id))
    try {
      await fn()
      await refresh(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed')
      throw err
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    }
  }

  const withDockerBusy = async (id: string, fn: () => Promise<unknown>) => {
    setBusyContainers((prev) => new Set(prev).add(id))
    try {
      await fn()
      await refreshDocker(true)
    } catch (err) {
      setDockerError(err instanceof Error ? err.message : 'Docker action failed')
      throw err
    } finally {
      setBusyContainers((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    }
  }

  const withSystemdBusy = async (id: string, fn: () => Promise<unknown>) => {
    setBusySystemd((prev) => new Set(prev).add(id))
    try {
      await fn()
      await refreshSystemd(true)
    } catch (err) {
      setSystemdError(err instanceof Error ? err.message : 'systemctl action failed')
      throw err
    } finally {
      setBusySystemd((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    }
  }

  const online = processes.filter((p) => p.status === 'online').length
  const stopped = processes.filter((p) => p.status === 'stopped').length
  const errored = processes.filter((p) => p.status === 'errored').length
  const dockerRunning = containers.filter((c) => c.status === 'running').length
  const dockerStopped = containers.filter((c) => c.status !== 'running').length
  const systemdRunning = systemdUnits.filter(
    (u) => u.status === 'running' || u.status === 'active',
  ).length

  return (
    <>
      <div className="stats-bar">
        <div className="stats">
          <span>
            <strong>{processes.length}</strong> pm2
          </span>
          <span className="stat-online">
            <strong>{online}</strong> online
          </span>
          <span className="stat-stopped">
            <strong>{stopped}</strong> stopped
          </span>
          {errored > 0 && (
            <span className="stat-errored">
              <strong>{errored}</strong> errored
            </span>
          )}
          <span>
            <strong>{containers.length}</strong> docker
          </span>
          <span className="stat-online">
            <strong>{dockerRunning}</strong> running
          </span>
          <span className="stat-stopped">
            <strong>{dockerStopped}</strong> other
          </span>
          <span>
            <strong>{systemdUnits.length}</strong> systemd
          </span>
          <span className="stat-online">
            <strong>{systemdRunning}</strong> active
          </span>
        </div>
        <button
          type="button"
          className="btn btn-refresh"
          onClick={() => {
            refresh()
            refreshDocker()
            refreshSystemd()
          }}
          disabled={loading || dockerLoading || systemdLoading}
        >
          Refresh
        </button>
      </div>

      {error && (
        <div className="banner error" role="alert">
          {error}
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss">
            ×
          </button>
        </div>
      )}
      {dockerError && (
        <div className="banner error" role="alert">
          {dockerError}
          <button type="button" onClick={() => setDockerError(null)} aria-label="Dismiss">
            ×
          </button>
        </div>
      )}
      {systemdError && (
        <div className="banner error" role="alert">
          {systemdError}
          <button type="button" onClick={() => setSystemdError(null)} aria-label="Dismiss">
            ×
          </button>
        </div>
      )}

      <main className="main">
        <ResourceMonitor />

        <div className="section-label section-label-row">
          <h2>PM2 processes</h2>
          {hiddenStore.pm2.length > 0 && (
            <button
              type="button"
              className="btn"
              onClick={() => setShowHidden((s) => ({ ...s, pm2: !s.pm2 }))}
            >
              {showHidden.pm2 ? 'Hide hidden' : `Show hidden (${hiddenStore.pm2.length})`}
            </button>
          )}
        </div>

        {loading && processes.length === 0 ? (
          <p className="empty">Loading processes…</p>
        ) : processes.length === 0 ? (
          <p className="empty">
            No PM2 processes found. Start one with <code>pm2 start</code>.
          </p>
        ) : visibleProcesses.length === 0 ? (
          <p className="empty">All PM2 processes are hidden.</p>
        ) : (
          <div className="grid">
            {visibleProcesses.map((proc) => {
              const key = String(proc.uniqueId || proc.id)
              const isHidden = hiddenStore.pm2.includes(key)
              return (
                <ProcessTile
                  key={key}
                  process={proc}
                  busy={busyIds.has(proc.id)}
                  hidden={isHidden}
                  onAction={(action) => withBusy(proc.id, () => processAction(proc.id, action))}
                  onSaveMeta={(data) => withBusy(proc.id, () => updateMeta(proc.uniqueId, data))}
                  onRename={(name) => withBusy(proc.id, () => renameProcess(proc.id, name))}
                  onHide={() => setSectionHidden('pm2', key, true)}
                  onUnhide={() => setSectionHidden('pm2', key, false)}
                />
              )
            })}
          </div>
        )}

        <div className="section-label section-label-row">
          <h2>Docker containers</h2>
          {hiddenStore.docker.length > 0 && (
            <button
              type="button"
              className="btn"
              onClick={() => setShowHidden((s) => ({ ...s, docker: !s.docker }))}
            >
              {showHidden.docker ? 'Hide hidden' : `Show hidden (${hiddenStore.docker.length})`}
            </button>
          )}
        </div>

        {dockerLoading && containers.length === 0 ? (
          <p className="empty">Loading containers…</p>
        ) : containers.length === 0 ? (
          <p className="empty">No Docker containers found.</p>
        ) : visibleContainers.length === 0 ? (
          <p className="empty">All Docker containers are hidden.</p>
        ) : (
          <div className="grid">
            {visibleContainers.map((container) => {
              const isHidden = hiddenStore.docker.includes(container.id)
              return (
                <DockerTile
                  key={container.fullId || container.id}
                  container={container}
                  busy={busyContainers.has(container.id)}
                  hidden={isHidden}
                  onAction={(action) =>
                    withDockerBusy(container.id, () => containerAction(container.id, action))
                  }
                  onSaveMeta={(data) =>
                    withDockerBusy(container.id, () => updateContainerMeta(container.id, data))
                  }
                  onRename={(name) =>
                    withDockerBusy(container.id, () => renameContainer(container.id, name))
                  }
                  onHide={() => setSectionHidden('docker', container.id, true)}
                  onUnhide={() => setSectionHidden('docker', container.id, false)}
                />
              )
            })}
          </div>
        )}

        <div className="section-label section-label-row">
          <h2>Systemd services</h2>
          <div className="section-label-actions">
            {hiddenStore.systemd.length > 0 && (
              <button
                type="button"
                className="btn"
                onClick={() => setShowHidden((s) => ({ ...s, systemd: !s.systemd }))}
              >
                {showHidden.systemd ? 'Hide hidden' : `Show hidden (${hiddenStore.systemd.length})`}
              </button>
            )}
            <button type="button" className="btn btn-start" onClick={() => setPickerOpen(true)}>
              Add service
            </button>
          </div>
        </div>

        {systemdLoading && systemdUnits.length === 0 ? (
          <p className="empty">Loading systemd services…</p>
        ) : systemdUnits.length === 0 ? (
          <p className="empty">
            No systemd services tracked yet. Click <strong>Add service</strong> to search system and
            user units.
          </p>
        ) : visibleSystemd.length === 0 ? (
          <p className="empty">All systemd services are hidden.</p>
        ) : (
          <div className="grid">
            {visibleSystemd.map((unit) => {
              const isHidden = hiddenStore.systemd.includes(unit.id)
              return (
                <SystemdTile
                  key={unit.id}
                  unit={unit}
                  busy={busySystemd.has(unit.id)}
                  hidden={isHidden}
                  onAction={(action) =>
                    withSystemdBusy(unit.id, () => systemdAction(unit.id, action))
                  }
                  onSaveMeta={(data) =>
                    withSystemdBusy(unit.id, () => updateSystemdMeta(unit.id, data))
                  }
                  onRemove={() => withSystemdBusy(unit.id, () => removeSystemdUnit(unit.id))}
                  onHide={() => setSectionHidden('systemd', unit.id, true)}
                  onUnhide={() => setSectionHidden('systemd', unit.id, false)}
                />
              )
            })}
          </div>
        )}
      </main>

      <SystemdPicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onAdded={() => {
          refreshSystemd(true)
        }}
      />
    </>
  )
}
