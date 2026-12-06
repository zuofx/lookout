import { useState, type FormEvent } from 'react'
import { ApiError, composeUp } from '../api'

interface Props {
  open: boolean
  onClose: () => void
  onCreated: () => void
}

const EMPTY = {
  file: '',
  projectName: '',
  services: '',
  profiles: '',
  envFile: '',
  displayName: '',
  description: '',
  build: false,
}

export function DockerComposeModal({ open, onClose, onCreated }: Props) {
  const [form, setForm] = useState(EMPTY)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!open) return null

  const set = <K extends keyof typeof EMPTY>(key: K, value: (typeof EMPTY)[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }))
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      await composeUp({
        file: form.file.trim(),
        projectName: form.projectName.trim() || undefined,
        services: form.services.trim() || undefined,
        profiles: form.profiles.trim() || undefined,
        envFile: form.envFile.trim() || undefined,
        displayName: form.displayName.trim() || undefined,
        description: form.description.trim() || undefined,
        build: form.build,
      })
      setForm(EMPTY)
      onCreated()
      onClose()
    } catch (err) {
      setError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Failed to start compose project',
      )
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
        aria-labelledby="docker-compose-title"
      >
        <h3 id="docker-compose-title">Add new container</h3>
        <p className="picker-sub">Runs <code>docker compose up -d</code> for a compose file on this host.</p>

        <label>
          Compose file or directory
          <input
            value={form.file}
            onChange={(e) => set('file', e.target.value)}
            disabled={saving}
            required
            autoFocus
            placeholder="/home/user/app/docker-compose.yml"
            autoComplete="off"
            spellCheck={false}
          />
        </label>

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

        <label>
          Project name
          <input
            value={form.projectName}
            onChange={(e) => set('projectName', e.target.value)}
            disabled={saving}
            placeholder="Optional (-p)"
            autoComplete="off"
            spellCheck={false}
          />
        </label>

        <label>
          Services
          <input
            value={form.services}
            onChange={(e) => set('services', e.target.value)}
            disabled={saving}
            placeholder="Optional space-separated service names"
            autoComplete="off"
            spellCheck={false}
          />
        </label>

        <label>
          Profiles
          <input
            value={form.profiles}
            onChange={(e) => set('profiles', e.target.value)}
            disabled={saving}
            placeholder="Optional space-separated profiles"
            autoComplete="off"
            spellCheck={false}
          />
        </label>

        <label>
          Env file
          <input
            value={form.envFile}
            onChange={(e) => set('envFile', e.target.value)}
            disabled={saving}
            placeholder="Optional absolute path to .env"
            autoComplete="off"
            spellCheck={false}
          />
        </label>

        <label className="modal-check">
          <input
            type="checkbox"
            checked={form.build}
            onChange={(e) => set('build', e.target.checked)}
            disabled={saving}
          />
          <span>Build images before starting (--build)</span>
        </label>

        {error && <p className="banner-error">{error}</p>}

        <div className="modal-actions">
          <button type="button" className="btn" disabled={saving} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-start" disabled={saving}>
            {saving ? 'Starting…' : 'Compose up'}
          </button>
        </div>
      </form>
    </div>
  )
}
