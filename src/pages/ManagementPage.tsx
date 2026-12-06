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
import { SortableTile } from '../components/SortableTile'
import { DockerComposeModal } from '../components/DockerComposeModal'
import { Pm2CreateModal } from '../components/Pm2CreateModal'
import { SystemdPicker } from '../components/SystemdPicker'
import { SystemdTile } from '../components/SystemdTile'
import {
  hideTile,
  readHiddenStore,
  unhideTile,
  writeHiddenStore,
  type HiddenSection,
} from '../hiddenTiles'
import { reuseUnchanged, usePolling } from '../polling'
import {
  moveInVisibleOrder,
  normalizeOrder,
  readOrderStore,
  sortByOrder,
  writeOrderStore,
  type OrderSection,
} from '../tileOrder'
import type { DockerContainer, Pm2Process, SystemdUnit } from '../types'

interface Props {
  onHostname: (hostname: string) => void
}

const pm2Key = (p: Pm2Process) => String(p.uniqueId || p.id)
const dockerKey = (c: DockerContainer) => c.fullId || c.id
const systemdKey = (u: SystemdUnit) => u.id

export function ManagementPage({ onHostname }: Props) {
  const { refresh: refreshAuth, permissions } = useAuth()
  const canViewPm2 = permissions.viewPm2
  const canViewDocker = permissions.viewDocker
  const canViewSystemd = permissions.viewSystemd
  const canViewResources = permissions.viewResources
  const tileActions = useMemo(
    () => ({
      start: permissions.start,
      stop: permissions.stop,
      restart: permissions.restart,
      edit: permissions.edit,
      attachPm2: permissions.attachPm2,
      attachDocker: permissions.attachDocker,
      viewSystemdLogs: permissions.viewSystemdLogs,
      delete: permissions.delete,
    }),
    [permissions],
  )
  const [processes, setProcesses] = useState<Pm2Process[]>([])
  const [containers, setContainers] = useState<DockerContainer[]>([])
  const [systemdUnits, setSystemdUnits] = useState<SystemdUnit[]>([])
  const [error, setError] = useState<string | null>(null)
  const [dockerError, setDockerError] = useState<string | null>(null)
  const [systemdError, setSystemdError] = useState<string | null>(null)
  const [loading, setLoading] = useState(canViewPm2)
  const [dockerLoading, setDockerLoading] = useState(canViewDocker)
  const [systemdLoading, setSystemdLoading] = useState(canViewSystemd)
  const [busyIds, setBusyIds] = useState<Set<number>>(new Set())
  const [busyContainers, setBusyContainers] = useState<Set<string>>(new Set())
  const [busySystemd, setBusySystemd] = useState<Set<string>>(new Set())
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pm2CreateOpen, setPm2CreateOpen] = useState(false)
  const [dockerComposeOpen, setDockerComposeOpen] = useState(false)
  const [hiddenStore, setHiddenStore] = useState(readHiddenStore)
  const [orderStore, setOrderStore] = useState(readOrderStore)
  const [dragging, setDragging] = useState<{ section: OrderSection; id: string } | null>(null)
  const [overId, setOverId] = useState<string | null>(null)
  const [showHidden, setShowHidden] = useState({
    pm2: false,
    docker: false,
    systemd: false,
  })

  const setSectionHidden = useCallback((section: HiddenSection, id: string, hide: boolean) => {
    setHiddenStore((prev) => {
      const next = hide ? hideTile(section, id, prev) : unhideTile(section, id, prev)
      writeHiddenStore(next)
      return next
    })
  }, [])

  const reorderSection = (section: OrderSection, visibleIds: string[], fromId: string, toId: string) => {
    setOrderStore((prev) => {
      const nextOrder = moveInVisibleOrder(prev[section], visibleIds, fromId, toId)
      const next = { ...prev, [section]: nextOrder }
      writeOrderStore(next)
      return next
    })
  }

  const orderedProcesses = useMemo(
    () => sortByOrder(processes, orderStore.pm2, (p) => String(p.uniqueId || p.id)),
    [processes, orderStore.pm2],
  )
  const orderedContainers = useMemo(
    () => sortByOrder(containers, orderStore.docker, (c) => c.id),
    [containers, orderStore.docker],
  )
  const orderedSystemd = useMemo(
    () => sortByOrder(systemdUnits, orderStore.systemd, (u) => u.id),
    [systemdUnits, orderStore.systemd],
  )

  const visibleProcesses = useMemo(
    () =>
      orderedProcesses.filter(
        (p) => showHidden.pm2 || !hiddenStore.pm2.includes(String(p.uniqueId || p.id)),
      ),
    [orderedProcesses, hiddenStore.pm2, showHidden.pm2],
  )
  const visibleContainers = useMemo(
    () =>
      orderedContainers.filter((c) => showHidden.docker || !hiddenStore.docker.includes(c.id)),
    [orderedContainers, hiddenStore.docker, showHidden.docker],
  )
  const visibleSystemd = useMemo(
    () =>
      orderedSystemd.filter((u) => showHidden.systemd || !hiddenStore.systemd.includes(u.id)),
    [orderedSystemd, hiddenStore.systemd, showHidden.systemd],
  )

  // Keep saved order in sync when new tiles appear.
  // Skip empty sections so the initial [] load does not wipe localStorage.
  useEffect(() => {
    const pm2Ids = processes.map((p) => String(p.uniqueId || p.id))
    const dockerIds = containers.map((c) => c.id)
    const systemdIds = systemdUnits.map((u) => u.id)
    setOrderStore((prev) => {
      const next = {
        pm2: pm2Ids.length > 0 ? normalizeOrder(prev.pm2, pm2Ids) : prev.pm2,
        docker: dockerIds.length > 0 ? normalizeOrder(prev.docker, dockerIds) : prev.docker,
        systemd: systemdIds.length > 0 ? normalizeOrder(prev.systemd, systemdIds) : prev.systemd,
      }
      if (
        next.pm2.join('\0') === prev.pm2.join('\0') &&
        next.docker.join('\0') === prev.docker.join('\0') &&
        next.systemd.join('\0') === prev.systemd.join('\0')
      ) {
        return prev
      }
      writeOrderStore(next)
      return next
    })
  }, [processes, containers, systemdUnits])

  const refresh = useCallback(
    async (silent = false) => {
      if (!canViewPm2) {
        setProcesses([])
        setLoading(false)
        return
      }
      try {
        if (!silent) setLoading(true)
        const data = await fetchProcesses()
        setProcesses((prev) => reuseUnchanged(prev, data.processes, pm2Key))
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
    [canViewPm2, onHostname, refreshAuth],
  )

  const refreshDocker = useCallback(
    async (silent = false) => {
      if (!canViewDocker) {
        setContainers([])
        setDockerLoading(false)
        return
      }
      try {
        if (!silent) setDockerLoading(true)
        const data = await fetchContainers()
        setContainers((prev) => reuseUnchanged(prev, data.containers, dockerKey))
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
    [canViewDocker, refreshAuth],
  )

  const refreshSystemd = useCallback(
    async (silent = false) => {
      if (!canViewSystemd) {
        setSystemdUnits([])
        setSystemdLoading(false)
        return
      }
      try {
        if (!silent) setSystemdLoading(true)
        const data = await fetchSystemdUnits()
        setSystemdUnits((prev) => reuseUnchanged(prev, data.units, systemdKey))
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
    [canViewSystemd, refreshAuth],
  )

  useEffect(() => {
    refresh()
    refreshDocker()
    refreshSystemd()
  }, [refresh, refreshDocker, refreshSystemd])

  usePolling(() => refresh(true), 3000, false)
  usePolling(() => refreshDocker(true), 3000, false)
  usePolling(() => refreshSystemd(true), 3000, false)

  const withBusy = useCallback(
    async (id: number, fn: () => Promise<unknown>) => {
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
    },
    [refresh],
  )

  const withDockerBusy = useCallback(
    async (id: string, fn: () => Promise<unknown>) => {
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
    },
    [refreshDocker],
  )

  const withSystemdBusy = useCallback(
    async (id: string, fn: () => Promise<unknown>) => {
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
    },
    [refreshSystemd],
  )

  const onProcessAction = useCallback(
    (proc: Pm2Process, action: Parameters<typeof processAction>[1]) =>
      withBusy(proc.id, () => processAction(proc.id, action)),
    [withBusy],
  )
  const onProcessSaveMeta = useCallback(
    (proc: Pm2Process, data: { displayName: string; description: string }) =>
      withBusy(proc.id, () => updateMeta(proc.uniqueId, data)),
    [withBusy],
  )
  const onProcessRename = useCallback(
    (proc: Pm2Process, name: string) => withBusy(proc.id, () => renameProcess(proc.id, name)),
    [withBusy],
  )
  const onProcessHide = useCallback(
    (proc: Pm2Process) => setSectionHidden('pm2', pm2Key(proc), true),
    [setSectionHidden],
  )
  const onProcessUnhide = useCallback(
    (proc: Pm2Process) => setSectionHidden('pm2', pm2Key(proc), false),
    [setSectionHidden],
  )

  const onContainerAction = useCallback(
    (container: DockerContainer, action: Parameters<typeof containerAction>[1]) =>
      withDockerBusy(container.id, () => containerAction(container.id, action)),
    [withDockerBusy],
  )
  const onContainerSaveMeta = useCallback(
    (container: DockerContainer, data: { displayName: string; description: string }) =>
      withDockerBusy(container.id, () => updateContainerMeta(container.id, data)),
    [withDockerBusy],
  )
  const onContainerRename = useCallback(
    (container: DockerContainer, name: string) =>
      withDockerBusy(container.id, () => renameContainer(container.id, name)),
    [withDockerBusy],
  )
  const onContainerHide = useCallback(
    (container: DockerContainer) => setSectionHidden('docker', container.id, true),
    [setSectionHidden],
  )
  const onContainerUnhide = useCallback(
    (container: DockerContainer) => setSectionHidden('docker', container.id, false),
    [setSectionHidden],
  )

  const onSystemdAction = useCallback(
    (unit: SystemdUnit, action: Parameters<typeof systemdAction>[1]) =>
      withSystemdBusy(unit.id, () => systemdAction(unit.id, action)),
    [withSystemdBusy],
  )
  const onSystemdSaveMeta = useCallback(
    (unit: SystemdUnit, data: { displayName: string; description: string }) =>
      withSystemdBusy(unit.id, () => updateSystemdMeta(unit.id, data)),
    [withSystemdBusy],
  )
  const onSystemdRemove = useCallback(
    (unit: SystemdUnit) => withSystemdBusy(unit.id, () => removeSystemdUnit(unit.id)),
    [withSystemdBusy],
  )
  const onSystemdHide = useCallback(
    (unit: SystemdUnit) => setSectionHidden('systemd', unit.id, true),
    [setSectionHidden],
  )
  const onSystemdUnhide = useCallback(
    (unit: SystemdUnit) => setSectionHidden('systemd', unit.id, false),
    [setSectionHidden],
  )

  const online = processes.filter((p) => p.status === 'online').length
  const stopped = processes.filter((p) => p.status === 'stopped').length
  const errored = processes.filter((p) => p.status === 'errored').length
  const dockerRunning = containers.filter((c) => c.status === 'running').length
  const dockerStopped = containers.filter((c) => c.status !== 'running').length
  const systemdRunning = systemdUnits.filter(
    (u) => u.status === 'running' || u.status === 'active',
  ).length
  const pm2VisibleIds = visibleProcesses.map((p) => String(p.uniqueId || p.id))
  const dockerVisibleIds = visibleContainers.map((c) => c.id)
  const systemdVisibleIds = visibleSystemd.map((u) => u.id)

  return (
    <>
      <div className="stats-bar">
        <div className="stats">
          {canViewPm2 && (
            <>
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
            </>
          )}
          {canViewDocker && (
            <>
              <span>
                <strong>{containers.length}</strong> docker
              </span>
              <span className="stat-online">
                <strong>{dockerRunning}</strong> running
              </span>
              <span className="stat-stopped">
                <strong>{dockerStopped}</strong> other
              </span>
            </>
          )}
          {canViewSystemd && (
            <>
              <span>
                <strong>{systemdUnits.length}</strong> systemd
              </span>
              <span className="stat-online">
                <strong>{systemdRunning}</strong> active
              </span>
            </>
          )}
          {!canViewPm2 && !canViewDocker && !canViewSystemd && !canViewResources && (
            <span>No sections available for this account.</span>
          )}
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
        {canViewResources && (
          <ResourceMonitor canReboot={permissions.reboot} onHostname={onHostname} />
        )}

        {canViewPm2 && (
          <>
        <div className="section-label section-label-row">
          <h2>PM2 processes</h2>
          <div className="section-label-actions">
            {hiddenStore.pm2.length > 0 && (
              <button
                type="button"
                className="btn"
                onClick={() => setShowHidden((s) => ({ ...s, pm2: !s.pm2 }))}
              >
                {showHidden.pm2 ? 'Hide hidden' : `Show hidden (${hiddenStore.pm2.length})`}
              </button>
            )}
            {permissions.addProcess && (
              <button type="button" className="btn btn-start" onClick={() => setPm2CreateOpen(true)}>
                Add new process
              </button>
            )}
          </div>
        </div>

        {loading && processes.length === 0 ? (
          <p className="empty">Loading processes…</p>
        ) : processes.length === 0 ? (
          <p className="empty">
            No PM2 processes found.
            {permissions.addProcess ? (
              <>
                {' '}
                Click <strong>Add new process</strong> or run <code>pm2 start</code>.
              </>
            ) : (
              <>
                {' '}
                Start one with <code>pm2 start</code>.
              </>
            )}
          </p>
        ) : visibleProcesses.length === 0 ? (
          <p className="empty">All PM2 processes are hidden.</p>
        ) : (
          <div className="grid">
            {visibleProcesses.map((proc) => {
              const key = String(proc.uniqueId || proc.id)
              const isHidden = hiddenStore.pm2.includes(key)
              return (
                <SortableTile
                  key={key}
                  id={key}
                  disabled={busyIds.has(proc.id)}
                  draggingId={dragging?.section === 'pm2' ? dragging.id : null}
                  overId={dragging?.section === 'pm2' ? overId : null}
                  onDragStart={(id) => {
                    setDragging({ section: 'pm2', id })
                    setOverId(null)
                  }}
                  onDragOver={setOverId}
                  onDrop={(toId) => {
                    if (dragging?.section === 'pm2') {
                      reorderSection('pm2', pm2VisibleIds, dragging.id, toId)
                    }
                    setDragging(null)
                    setOverId(null)
                  }}
                  onDragEnd={() => {
                    setDragging(null)
                    setOverId(null)
                  }}
                >
                  {(dragHandle) => (
                    <ProcessTile
                      process={proc}
                      busy={busyIds.has(proc.id)}
                      hidden={isHidden}
                      dragHandle={dragHandle}
                      actions={tileActions}
                      onAction={onProcessAction}
                      onSaveMeta={onProcessSaveMeta}
                      onRename={onProcessRename}
                      onHide={onProcessHide}
                      onUnhide={onProcessUnhide}
                    />
                  )}
                </SortableTile>
              )
            })}
          </div>
        )}
          </>
        )}

        {canViewDocker && (
          <>
        <div className="section-label section-label-row">
          <h2>Docker containers</h2>
          <div className="section-label-actions">
            {hiddenStore.docker.length > 0 && (
              <button
                type="button"
                className="btn"
                onClick={() => setShowHidden((s) => ({ ...s, docker: !s.docker }))}
              >
                {showHidden.docker ? 'Hide hidden' : `Show hidden (${hiddenStore.docker.length})`}
              </button>
            )}
            {permissions.edit && (
              <button
                type="button"
                className="btn btn-start"
                onClick={() => setDockerComposeOpen(true)}
              >
                Add new container
              </button>
            )}
          </div>
        </div>

        {dockerLoading && containers.length === 0 ? (
          <p className="empty">Loading containers…</p>
        ) : containers.length === 0 ? (
          <p className="empty">
            No Docker containers found.
            {permissions.edit ? (
              <>
                {' '}
                Click <strong>Add new container</strong> to run a compose file.
              </>
            ) : null}
          </p>
        ) : visibleContainers.length === 0 ? (
          <p className="empty">All Docker containers are hidden.</p>
        ) : (
          <div className="grid">
            {visibleContainers.map((container) => {
              const isHidden = hiddenStore.docker.includes(container.id)
              return (
                <SortableTile
                  key={container.fullId || container.id}
                  id={container.id}
                  disabled={busyContainers.has(container.id)}
                  draggingId={dragging?.section === 'docker' ? dragging.id : null}
                  overId={dragging?.section === 'docker' ? overId : null}
                  onDragStart={(id) => {
                    setDragging({ section: 'docker', id })
                    setOverId(null)
                  }}
                  onDragOver={setOverId}
                  onDrop={(toId) => {
                    if (dragging?.section === 'docker') {
                      reorderSection('docker', dockerVisibleIds, dragging.id, toId)
                    }
                    setDragging(null)
                    setOverId(null)
                  }}
                  onDragEnd={() => {
                    setDragging(null)
                    setOverId(null)
                  }}
                >
                  {(dragHandle) => (
                    <DockerTile
                      container={container}
                      busy={busyContainers.has(container.id)}
                      hidden={isHidden}
                      dragHandle={dragHandle}
                      actions={tileActions}
                      onAction={onContainerAction}
                      onSaveMeta={onContainerSaveMeta}
                      onRename={onContainerRename}
                      onHide={onContainerHide}
                      onUnhide={onContainerUnhide}
                    />
                  )}
                </SortableTile>
              )
            })}
          </div>
        )}
          </>
        )}

        {canViewSystemd && (
          <>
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
            {permissions.edit && (
              <button type="button" className="btn btn-start" onClick={() => setPickerOpen(true)}>
                Add existing service
              </button>
            )}
          </div>
        </div>

        {systemdLoading && systemdUnits.length === 0 ? (
          <p className="empty">Loading systemd services…</p>
        ) : systemdUnits.length === 0 ? (
          <p className="empty">
            No systemd services tracked yet.
            {permissions.edit ? (
              <>
                {' '}
                Click <strong>Add existing service</strong> to search system and user units.
              </>
            ) : null}
          </p>
        ) : visibleSystemd.length === 0 ? (
          <p className="empty">All systemd services are hidden.</p>
        ) : (
          <div className="grid">
            {visibleSystemd.map((unit) => {
              const isHidden = hiddenStore.systemd.includes(unit.id)
              return (
                <SortableTile
                  key={unit.id}
                  id={unit.id}
                  disabled={busySystemd.has(unit.id)}
                  draggingId={dragging?.section === 'systemd' ? dragging.id : null}
                  overId={dragging?.section === 'systemd' ? overId : null}
                  onDragStart={(id) => {
                    setDragging({ section: 'systemd', id })
                    setOverId(null)
                  }}
                  onDragOver={setOverId}
                  onDrop={(toId) => {
                    if (dragging?.section === 'systemd') {
                      reorderSection('systemd', systemdVisibleIds, dragging.id, toId)
                    }
                    setDragging(null)
                    setOverId(null)
                  }}
                  onDragEnd={() => {
                    setDragging(null)
                    setOverId(null)
                  }}
                >
                  {(dragHandle) => (
                    <SystemdTile
                      unit={unit}
                      busy={busySystemd.has(unit.id)}
                      hidden={isHidden}
                      dragHandle={dragHandle}
                      actions={tileActions}
                      onAction={onSystemdAction}
                      onSaveMeta={onSystemdSaveMeta}
                      onRemove={onSystemdRemove}
                      onHide={onSystemdHide}
                      onUnhide={onSystemdUnhide}
                    />
                  )}
                </SortableTile>
              )
            })}
          </div>
        )}
          </>
        )}
      </main>

      {canViewPm2 && permissions.addProcess && (
        <Pm2CreateModal
          open={pm2CreateOpen}
          onClose={() => setPm2CreateOpen(false)}
          onCreated={() => {
            void refresh(true)
          }}
        />
      )}

      {canViewDocker && permissions.edit && (
        <DockerComposeModal
          open={dockerComposeOpen}
          onClose={() => setDockerComposeOpen(false)}
          onCreated={() => {
            void refreshDocker(true)
          }}
        />
      )}

      {canViewSystemd && permissions.edit && (
        <SystemdPicker
          open={pickerOpen}
          onClose={() => setPickerOpen(false)}
          onAdded={() => {
            refreshSystemd(true)
          }}
        />
      )}
    </>
  )
}
