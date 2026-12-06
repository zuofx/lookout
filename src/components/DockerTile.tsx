import { memo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { DockerContainer } from '../types'

interface TileActions {
  start?: boolean
  stop?: boolean
  restart?: boolean
  edit?: boolean
  attachDocker?: boolean
  delete?: boolean
}

interface Props {
  container: DockerContainer
  busy: boolean
  hidden?: boolean
  dragHandle?: ReactNode
  actions?: TileActions
  onAction: (
    container: DockerContainer,
    action: 'start' | 'stop' | 'restart' | 'pause' | 'unpause' | 'remove',
  ) => void
  onSaveMeta: (
    container: DockerContainer,
    data: { displayName: string; description: string },
  ) => Promise<void>
  onRename: (container: DockerContainer, name: string) => Promise<void>
  onHide: (container: DockerContainer) => void
  onUnhide: (container: DockerContainer) => void
}

function statusLabel(status: string) {
  return status.replace(/_/g, ' ')
}

export const DockerTile = memo(function DockerTile({
  container,
  busy,
  hidden = false,
  dragHandle,
  actions = {},
  onAction,
  onSaveMeta,
  onRename,
  onHide,
  onUnhide,
}: Props) {
  const allowStart = actions.start !== false
  const allowStop = actions.stop !== false
  const allowRestart = actions.restart !== false
  const allowEdit = actions.edit !== false
  const allowAttach = actions.attachDocker === true
  const allowDelete = actions.delete !== false
  const [editing, setEditing] = useState(false)
  const [displayName, setDisplayName] = useState(container.displayName)
  const [dockerName, setDockerName] = useState(container.name)
  const [description, setDescription] = useState(container.description)
  const [saving, setSaving] = useState(false)

  const openEdit = () => {
    setDisplayName(container.displayName)
    setDockerName(container.name)
    setDescription(container.description)
    setEditing(true)
  }

  const save = async () => {
    setSaving(true)
    try {
      await onSaveMeta(container, {
        displayName: displayName.trim(),
        description: description.trim(),
      })
      if (dockerName.trim() && dockerName.trim() !== container.name) {
        await onRename(container, dockerName.trim())
      }
      setEditing(false)
    } catch {
      // parent surfaces errors
    } finally {
      setSaving(false)
    }
  }

  const isRunning = container.status === 'running'
  const isPaused = container.status === 'paused'
  const canStart = !isRunning && container.status !== 'restarting'

  return (
    <article
      className={`tile docker-tile status-${container.status}${hidden ? ' tile-hidden' : ''}`}
      data-busy={busy || undefined}
    >
      <header className="tile-head">
        <div className="tile-title-block">
          <button
            type="button"
            className="tile-name"
            disabled={busy || !allowEdit}
            onClick={openEdit}
            title={allowEdit ? 'Edit' : undefined}
          >
            {container.displayName}
          </button>
          {container.displayName !== container.name && (
            <span className="tile-pm2-name">{container.name}</span>
          )}
        </div>
        <div className="tile-head-badges">
          {dragHandle}
          {hidden && <span className="badge badge-hidden">hidden</span>}
          <span className={`badge badge-${container.status}`}>{statusLabel(container.status)}</span>
        </div>
      </header>

      {container.description ? (
        <p className="tile-desc">{container.description}</p>
      ) : (
        <p className="tile-desc muted">No description</p>
      )}

      <dl className="metrics">
        <div>
          <dt>ID</dt>
          <dd>{container.id}</dd>
        </div>
        <div>
          <dt>Image</dt>
          <dd title={container.image}>{container.image}</dd>
        </div>
        <div>
          <dt>CPU</dt>
          <dd>{isRunning ? `${container.cpu.toFixed(1)}%` : '—'}</dd>
        </div>
        <div>
          <dt>Memory</dt>
          <dd>
            {isRunning
              ? `${
                  container.memoryMb < 10
                    ? container.memoryMb.toFixed(1)
                    : Math.round(container.memoryMb)
                } MB`
              : '—'}
            {isRunning && <span className="pct"> ({container.memoryPct.toFixed(1)}%)</span>}
          </dd>
        </div>
        <div>
          <dt>Health</dt>
          <dd>{container.health && container.health !== 'none' ? container.health : '—'}</dd>
        </div>
        <div>
          <dt>Ports</dt>
          <dd title={container.ports || ''}>{container.ports || '—'}</dd>
        </div>
        <div>
          <dt>Project</dt>
          <dd>{container.project || '—'}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd title={container.statusText}>{container.statusText || '—'}</dd>
        </div>
      </dl>

      <div className="tile-actions">
        {canStart
          ? allowStart && (
              <button
                type="button"
                className="btn btn-start"
                disabled={busy}
                onClick={() => onAction(container, 'start')}
              >
                Start
              </button>
            )
          : isPaused
            ? allowRestart && (
                <button
                  type="button"
                  className="btn btn-start"
                  disabled={busy}
                  onClick={() => onAction(container, 'unpause')}
                >
                  Unpause
                </button>
              )
            : allowStop && (
                <button
                  type="button"
                  className="btn btn-stop"
                  disabled={busy}
                  onClick={() => onAction(container, 'stop')}
                >
                  Stop
                </button>
              )}
        {allowRestart && (
          <button
            type="button"
            className="btn"
            disabled={busy || (!isRunning && !isPaused)}
            onClick={() => onAction(container, 'restart')}
          >
            Restart
          </button>
        )}
        {isRunning && allowRestart && (
          <button type="button" className="btn" disabled={busy} onClick={() => onAction(container, 'pause')}>
            Pause
          </button>
        )}
        {allowAttach && (
          <Link
            to={`/container/${container.id}`}
            className={`btn${busy || !isRunning ? ' btn-disabled' : ''}`}
            aria-disabled={busy || !isRunning}
            onClick={(e) => {
              if (busy || !isRunning) e.preventDefault()
            }}
          >
            Attach
          </Link>
        )}
        {allowEdit && (
          <button type="button" className="btn" disabled={busy} onClick={openEdit}>
            Edit
          </button>
        )}
        {hidden ? (
          <button type="button" className="btn" disabled={busy} onClick={() => onUnhide(container)}>
            Unhide
          </button>
        ) : (
          <button type="button" className="btn" disabled={busy} onClick={() => onHide(container)}>
            Hide
          </button>
        )}
        {allowDelete && (
          <button
            type="button"
            className="btn btn-danger"
            disabled={busy}
            onClick={() => {
              if (confirm(`Remove container "${container.name}"?`)) onAction(container, 'remove')
            }}
          >
            Remove
          </button>
        )}
      </div>

      {editing && (
        <div className="modal-backdrop" onClick={() => !saving && setEditing(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <h3>Edit {container.name}</h3>
            <label>
              Display name
              <input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                disabled={saving}
              />
            </label>
            <label>
              Container name
              <input
                value={dockerName}
                onChange={(e) => setDockerName(e.target.value)}
                disabled={saving}
              />
            </label>
            <label>
              Description
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
                disabled={saving}
                placeholder="What does this container do?"
              />
            </label>
            <div className="modal-actions">
              <button type="button" className="btn" disabled={saving} onClick={() => setEditing(false)}>
                Cancel
              </button>
              <button type="button" className="btn btn-start" disabled={saving} onClick={save}>
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}
    </article>
  )
})
