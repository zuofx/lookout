import { memo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { SystemdUnit } from '../types'

interface TileActions {
  start?: boolean
  stop?: boolean
  restart?: boolean
  edit?: boolean
  viewSystemdLogs?: boolean
  delete?: boolean
}

interface Props {
  unit: SystemdUnit
  busy: boolean
  hidden?: boolean
  dragHandle?: ReactNode
  actions?: TileActions
  onAction: (unit: SystemdUnit, action: 'start' | 'stop' | 'restart' | 'reload') => void
  onSaveMeta: (
    unit: SystemdUnit,
    data: { displayName: string; description: string },
  ) => Promise<void>
  onRemove: (unit: SystemdUnit) => void
  onHide: (unit: SystemdUnit) => void
  onUnhide: (unit: SystemdUnit) => void
}

export const SystemdTile = memo(function SystemdTile({
  unit,
  busy,
  hidden = false,
  dragHandle,
  actions = {},
  onAction,
  onSaveMeta,
  onRemove,
  onHide,
  onUnhide,
}: Props) {
  const canStart = actions.start !== false
  const canStop = actions.stop !== false
  const canRestart = actions.restart !== false
  const canEdit = actions.edit !== false
  const canViewLogs = actions.viewSystemdLogs === true
  const canDelete = actions.delete !== false
  const [editing, setEditing] = useState(false)
  const [displayName, setDisplayName] = useState(unit.displayName)
  const [description, setDescription] = useState(unit.description)
  const [saving, setSaving] = useState(false)

  const openEdit = () => {
    setDisplayName(unit.displayName)
    setDescription(unit.description)
    setEditing(true)
  }

  const save = async () => {
    setSaving(true)
    try {
      await onSaveMeta(unit, { displayName: displayName.trim(), description: description.trim() })
      setEditing(false)
    } catch {
      // parent surfaces
    } finally {
      setSaving(false)
    }
  }

  const isRunning = unit.status === 'running' || unit.status === 'active'
  const isFailed = unit.status === 'failed'

  return (
    <article
      className={`tile systemd-tile status-${unit.status}${hidden ? ' tile-hidden' : ''}`}
      data-busy={busy || undefined}
    >
      <header className="tile-head">
        <div className="tile-title-block">
          <button
            type="button"
            className="tile-name"
            disabled={busy || !canEdit}
            onClick={openEdit}
            title={canEdit ? 'Edit' : undefined}
          >
            {unit.displayName}
          </button>
          <span className="tile-pm2-name">
            {unit.unit} · {unit.scope}
          </span>
        </div>
        <div className="tile-head-badges">
          {dragHandle}
          {hidden && <span className="badge badge-hidden">hidden</span>}
          <span className={`badge badge-${unit.status}`}>{unit.status}</span>
        </div>
      </header>

      {unit.description ? (
        <p className="tile-desc">{unit.description}</p>
      ) : (
        <p className="tile-desc muted">No description</p>
      )}

      {unit.error && <p className="tile-desc errored">{unit.error}</p>}

      <dl className="metrics">
        <div>
          <dt>PID</dt>
          <dd>{unit.pid || '—'}</dd>
        </div>
        <div>
          <dt>Scope</dt>
          <dd>{unit.scope}</dd>
        </div>
        <div>
          <dt>Active</dt>
          <dd>{unit.activeState || '—'}</dd>
        </div>
        <div>
          <dt>Sub</dt>
          <dd>{unit.subState || '—'}</dd>
        </div>
        <div>
          <dt>Enabled</dt>
          <dd>{unit.unitFileState || '—'}</dd>
        </div>
        <div>
          <dt>Uptime</dt>
          <dd>{unit.uptime}</dd>
        </div>
        <div>
          <dt>Restarts</dt>
          <dd>{unit.restarts}</dd>
        </div>
        <div>
          <dt>Load</dt>
          <dd>{unit.loadState || '—'}</dd>
        </div>
      </dl>

      <div className="tile-actions">
        {isRunning
          ? canStop && (
              <button
                type="button"
                className="btn btn-stop"
                disabled={busy}
                onClick={() => onAction(unit, 'stop')}
              >
                Stop
              </button>
            )
          : canStart && (
              <button
                type="button"
                className="btn btn-start"
                disabled={busy}
                onClick={() => onAction(unit, 'start')}
              >
                Start
              </button>
            )}
        {canRestart && (
          <button
            type="button"
            className="btn"
            disabled={busy || (!isRunning && !isFailed)}
            onClick={() => onAction(unit, 'restart')}
          >
            Restart
          </button>
        )}
        {canRestart && (
          <button
            type="button"
            className="btn"
            disabled={busy || !isRunning}
            onClick={() => onAction(unit, 'reload')}
          >
            Reload
          </button>
        )}
        {canViewLogs && (
          <Link
            to={`/systemd/${unit.id}/logs`}
            className={`btn${busy ? ' btn-disabled' : ''}`}
            aria-disabled={busy}
            onClick={(e) => {
              if (busy) e.preventDefault()
            }}
          >
            Logs
          </Link>
        )}
        {canEdit && (
          <button type="button" className="btn" disabled={busy} onClick={openEdit}>
            Edit
          </button>
        )}
        {hidden ? (
          <button type="button" className="btn" disabled={busy} onClick={() => onUnhide(unit)}>
            Unhide
          </button>
        ) : (
          <button type="button" className="btn" disabled={busy} onClick={() => onHide(unit)}>
            Hide
          </button>
        )}
        {canDelete && (
          <button
            type="button"
            className="btn btn-danger"
            disabled={busy}
            onClick={() => {
              if (
                confirm(
                  `Remove "${unit.unit}" from the dashboard only?\n\nThe systemd unit itself will not be stopped or deleted.`,
                )
              ) {
                onRemove(unit)
              }
            }}
          >
            Remove from dashboard
          </button>
        )}
      </div>

      {editing && (
        <div className="modal-backdrop" onClick={() => !saving && setEditing(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <h3>Edit {unit.unit}</h3>
            <label>
              Display name
              <input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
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
                placeholder="What does this service do?"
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
