import { useState, type ReactNode } from 'react'
import type { SystemdUnit } from '../types'

interface Props {
  unit: SystemdUnit
  busy: boolean
  hidden?: boolean
  dragHandle?: ReactNode
  onAction: (action: 'start' | 'stop' | 'restart' | 'reload') => void
  onSaveMeta: (data: { displayName: string; description: string }) => Promise<void>
  onRemove: () => void
  onHide: () => void
  onUnhide: () => void
}

export function SystemdTile({
  unit,
  busy,
  hidden = false,
  dragHandle,
  onAction,
  onSaveMeta,
  onRemove,
  onHide,
  onUnhide,
}: Props) {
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
      await onSaveMeta({ displayName: displayName.trim(), description: description.trim() })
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
            disabled={busy}
            onClick={openEdit}
            title="Edit"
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
        {isRunning ? (
          <button type="button" className="btn btn-stop" disabled={busy} onClick={() => onAction('stop')}>
            Stop
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-start"
            disabled={busy}
            onClick={() => onAction('start')}
          >
            Start
          </button>
        )}
        <button
          type="button"
          className="btn"
          disabled={busy || (!isRunning && !isFailed)}
          onClick={() => onAction('restart')}
        >
          Restart
        </button>
        <button type="button" className="btn" disabled={busy || !isRunning} onClick={() => onAction('reload')}>
          Reload
        </button>
        <button type="button" className="btn" disabled={busy} onClick={openEdit}>
          Edit
        </button>
        {hidden ? (
          <button type="button" className="btn" disabled={busy} onClick={onUnhide}>
            Unhide
          </button>
        ) : (
          <button type="button" className="btn" disabled={busy} onClick={onHide}>
            Hide
          </button>
        )}
        <button
          type="button"
          className="btn btn-danger"
          disabled={busy}
          onClick={() => {
            if (confirm(`Remove "${unit.unit}" from the dashboard?`)) onRemove()
          }}
        >
          Remove
        </button>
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
}
