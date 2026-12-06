import { useState, type FormEvent } from 'react'
import { ApiError, createProcess } from '../api'

interface Props {
  open: boolean
  onClose: () => void
  onCreated: () => void
}

const EMPTY = {
  name: '',
  script: '',
  cwd: '',
  args: '',
  interpreter: '',
  instances: '1',
  execMode: 'fork',
  displayName: '',
  description: '',
}

export function Pm2CreateModal({ open, onClose, onCreated }: Props) {
  const [form, setForm] = useState(EMPTY)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!open) return null

  const set = (key: keyof typeof EMPTY, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }))
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      await createProcess({
        name: form.name.trim(),
        script: form.script.trim(),
        cwd: form.cwd.trim() || undefined,
        args: form.args.trim() || undefined,
        interpreter: form.interpreter.trim() || undefined,
        instances: Number(form.instances) || 1,
        execMode: form.execMode === 'cluster' ? 'cluster' : 'fork',
        displayName: form.displayName.trim() || undefined,
        description: form.description.trim() || undefined,
      })
      setForm(EMPTY)
      onCreated()
      onClose()
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : 'Failed to create process')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!saving) onClose()
      }}
    >
      <form
        className="modal modal-lg"
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pm2-create-title"
      >
        <h3 id="pm2-create-title">Add PM2 process</h3>

        <label>
          Name
          <input
            value={form.name}
            onChange={(e) => set('name', e.target.value)}
            disabled={saving}
            required
            autoFocus
            placeholder="my-app"
            autoComplete="off"
          />
        </label>

        <label>
          Script path
          <input
            value={form.script}
            onChange={(e) => set('script', e.target.value)}
            disabled={saving}
            required
            placeholder="/home/user/app/server.js"
            autoComplete="off"
            spellCheck={false}
          />
        </label>

        <label>
          Working directory
          <input
            value={form.cwd}
            onChange={(e) => set('cwd', e.target.value)}
            disabled={saving}
            placeholder="Optional absolute path"
            autoComplete="off"
            spellCheck={false}
          />
        </label>

        <label>
          Arguments
          <input
            value={form.args}
            onChange={(e) => set('args', e.target.value)}
            disabled={saving}
            placeholder="Optional space-separated args"
            autoComplete="off"
            spellCheck={false}
          />
        </label>

        <label>
          Interpreter
          <input
            value={form.interpreter}
            onChange={(e) => set('interpreter', e.target.value)}
            disabled={saving}
            placeholder="Optional (node, none, python3, …)"
            autoComplete="off"
            spellCheck={false}
          />
        </label>

        <div className="modal-row">
          <label>
            Instances
            <input
              type="number"
              min={1}
              max={64}
              value={form.instances}
              onChange={(e) => set('instances', e.target.value)}
              disabled={saving}
            />
          </label>
          <label>
            Exec mode
            <select
              value={form.execMode}
              onChange={(e) => set('execMode', e.target.value)}
              disabled={saving}
            >
              <option value="fork">fork</option>
              <option value="cluster">cluster</option>
            </select>
          </label>
        </div>

        <label>
          Display name
          <input
            value={form.displayName}
            onChange={(e) => set('displayName', e.target.value)}
            disabled={saving}
            placeholder="Optional UI label"
            autoComplete="off"
          />
        </label>

        <label>
          Description
          <textarea
            value={form.description}
            onChange={(e) => set('description', e.target.value)}
            disabled={saving}
            rows={2}
            placeholder="Optional"
          />
        </label>

        {error && <p className="banner-error">{error}</p>}

        <div className="modal-actions">
          <button type="button" className="btn" disabled={saving} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-start" disabled={saving}>
            {saving ? 'Starting…' : 'Start process'}
          </button>
        </div>
      </form>
    </div>
  )
}
