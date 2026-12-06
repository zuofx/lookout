import { memo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { Pm2Process } from '../types'

interface TileActions {
  start?: boolean
  stop?: boolean
  restart?: boolean
  edit?: boolean
  attachPm2?: boolean
  delete?: boolean
}

interface Props {
  process: Pm2Process
  busy: boolean
  hidden?: boolean
  dragHandle?: ReactNode
  actions?: TileActions
  onAction: (process: Pm2Process, action: 'start' | 'stop' | 'restart' | 'reload' | 'delete') => void
  onSaveMeta: (
    process: Pm2Process,
    data: { displayName: string; description: string },
  ) => Promise<void>
  onRename: (process: Pm2Process, name: string) => Promise<void>
  onHide: (process: Pm2Process) => void
  onUnhide: (process: Pm2Process) => void
}

function statusLabel(status: string) {
  return status.replace(/-/g, ' ')
}

export const ProcessTile = memo(function ProcessTile({
  process,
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
  const canStart = actions.start !== false
  const canStop = actions.stop !== false
  const canRestart = actions.restart !== false
  const canEdit = actions.edit !== false
  const canAttach = actions.attachPm2 === true
  const canDelete = actions.delete !== false
  const [editing, setEditing] = useState(false)
  const [displayName, setDisplayName] = useState(process.displayName)
  const [pm2Name, setPm2Name] = useState(process.name)
  const [description, setDescription] = useState(process.description)
  const [saving, setSaving] = useState(false)

  const openEdit = () => {
    setDisplayName(process.displayName)
    setPm2Name(process.name)
    setDescription(process.description)
    setEditing(true)
  }

  const renameLocked = Boolean(process.isLookout)

  const save = async () => {
    setSaving(true)
    try {
      await onSaveMeta(process, {
        displayName: displayName.trim(),
        description: description.trim(),
      })
      if (!renameLocked && pm2Name.trim() && pm2Name.trim() !== process.name) {
        await onRename(process, pm2Name.trim())
      }
      setEditing(false)
    } catch {
      // Error surfaced by parent
    } finally {
      setSaving(false)
    }
  }

  const isOnline = process.status === 'online'
  const isStopped = process.status === 'stopped' || process.status === 'stopping'

  return (
    <article
      className={`tile status-${process.status}${hidden ? ' tile-hidden' : ''}`}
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
            {process.displayName}
          </button>
          {process.displayName !== process.name && (
            <span className="tile-pm2-name">{process.name}</span>
          )}
        </div>
        <div className="tile-head-badges">
          {dragHandle}
          {hidden && <span className="badge badge-hidden">hidden</span>}
          <span className={`badge badge-${process.status}`}>{statusLabel(process.status)}</span>
        </div>
      </header>

      {process.description ? (
        <p className="tile-desc">{process.description}</p>
      ) : (
        <p className="tile-desc muted">No description</p>
      )}

      <dl className="metrics">
        <div>
          <dt>ID</dt>
          <dd>{process.id}</dd>
        </div>
        <div>
          <dt>PID</dt>
          <dd>{process.pid || '—'}</dd>
        </div>
        <div>
          <dt>Mode</dt>
          <dd>{process.mode}</dd>
        </div>
        <div>
          <dt>CPU</dt>
          <dd>{process.cpu.toFixed(1)}%</dd>
        </div>
        <div>
          <dt>Memory</dt>
          <dd>
            {process.memoryMb < 10
              ? `${process.memoryMb.toFixed(1)} MB`
              : `${Math.round(process.memoryMb)} MB`}
            <span className="pct"> ({process.memoryPct.toFixed(2)}%)</span>
          </dd>
        </div>
        <div>
          <dt>Uptime</dt>
          <dd>{process.uptime}</dd>
        </div>
        <div>
          <dt>Restarts</dt>
          <dd>{process.restarts}</dd>
        </div>
        <div>
          <dt>NS</dt>
          <dd>{process.namespace}</dd>
        </div>
      </dl>

      <div className="tile-actions">
        {isStopped || process.status === 'errored'
          ? canStart && (
              <button
                type="button"
                className="btn btn-start"
                disabled={busy}
                onClick={() => onAction(process, 'start')}
              >
                Start
              </button>
            )
          : canStop && (
              <button
                type="button"
                className="btn btn-stop"
                disabled={busy}
                onClick={() => onAction(process, 'stop')}
              >
                Stop
              </button>
            )}
        {canRestart && (
          <button
            type="button"
            className="btn"
            disabled={busy || !isOnline}
            onClick={() => onAction(process, 'restart')}
          >
            Restart
          </button>
        )}
        {canRestart && (
          <button
            type="button"
            className="btn"
            disabled={busy || !isOnline}
            onClick={() => onAction(process, 'reload')}
          >
            Reload
          </button>
        )}
        {canAttach && (
          <Link
            to={`/process/${process.id}`}
            className={`btn${busy ? ' btn-disabled' : ''}`}
            aria-disabled={busy}
            onClick={(e) => {
              if (busy) e.preventDefault()
            }}
          >
            Attach
          </Link>
        )}
        {canEdit && (
          <button type="button" className="btn" disabled={busy} onClick={openEdit}>
            Edit
          </button>
        )}
        {hidden ? (
          <button type="button" className="btn" disabled={busy} onClick={() => onUnhide(process)}>
            Unhide
          </button>
        ) : (
          <button type="button" className="btn" disabled={busy} onClick={() => onHide(process)}>
            Hide
          </button>
        )}
        {canDelete && (
          <button
            type="button"
            className="btn btn-danger"
            disabled={busy}
            onClick={() => {
              if (confirm(`Delete process "${process.name}"?`)) onAction(process, 'delete')
            }}
          >
            Delete
          </button>
        )}
      </div>

      {editing && (
        <div className="modal-backdrop" onClick={() => !saving && setEditing(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <h3>Edit {process.name}</h3>
            <label>
              Display name
              <input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                disabled={saving}
              />
            </label>
            <label>
              PM2 name
              <input
                value={pm2Name}
                onChange={(e) => setPm2Name(e.target.value)}
                disabled={saving || renameLocked}
                title={renameLocked ? 'The LOOKOUT process cannot be renamed' : undefined}
              />
            </label>
            {renameLocked && (
              <p className="auth-hint" style={{ margin: 0 }}>
                The LOOKOUT process cannot be renamed.
              </p>
            )}
            <label>
              Description
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
                disabled={saving}
                placeholder="What does this process do?"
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
