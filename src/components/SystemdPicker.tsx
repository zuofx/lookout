import { useEffect, useMemo, useState } from 'react'
import { fetchAvailableSystemdUnits, addSystemdUnit } from '../api'
import type { SystemdAvailableUnit, SystemdScope } from '../types'

interface Props {
  open: boolean
  onClose: () => void
  onAdded: () => void
}

export function SystemdPicker({ open, onClose, onAdded }: Props) {
  const [query, setQuery] = useState('')
  const [scopeFilter, setScopeFilter] = useState<'all' | SystemdScope>('all')
  const [units, setUnits] = useState<SystemdAvailableUnit[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    const handle = setTimeout(async () => {
      setLoading(true)
      setError(null)
      try {
        const data = await fetchAvailableSystemdUnits(query)
        if (!cancelled) setUnits(data.units)
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to list units')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }, query ? 200 : 0)
    return () => {
      cancelled = true
      clearTimeout(handle)
    }
  }, [open, query])

  const filtered = useMemo(() => {
    if (scopeFilter === 'all') return units
    return units.filter((u) => u.scope === scopeFilter)
  }, [units, scopeFilter])

  if (!open) return null

  const add = async (unit: SystemdAvailableUnit) => {
    const key = `${unit.scope}:${unit.unit}`
    setAdding(key)
    setError(null)
    try {
      await addSystemdUnit({ unit: unit.unit, scope: unit.scope })
      onAdded()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add unit')
    } finally {
      setAdding(null)
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal systemd-picker"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Add systemd service"
      >
        <h3>Add systemd unit</h3>
        <p className="picker-sub">
          Search system and user units (types configured in Settings), then add them to the
          dashboard.
        </p>

        <div className="picker-controls">
          <input
            className="picker-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search units…"
            autoFocus
          />
          <div className="picker-scopes" role="group" aria-label="Scope filter">
            {(['all', 'system', 'user'] as const).map((scope) => (
              <button
                key={scope}
                type="button"
                className={scopeFilter === scope ? 'btn btn-start' : 'btn'}
                onClick={() => setScopeFilter(scope)}
              >
                {scope}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div className="banner error" role="alert">
            {error}
          </div>
        )}

        <div className="picker-list">
          {loading ? (
            <p className="picker-empty">Loading units…</p>
          ) : filtered.length === 0 ? (
            <p className="picker-empty">No matching units.</p>
          ) : (
            filtered.slice(0, 200).map((unit) => {
              const key = `${unit.scope}:${unit.unit}`
              return (
                <div key={key} className="picker-row">
                  <div className="picker-row-main">
                    <strong>{unit.unit}</strong>
                    <span>
                      {unit.scope} · {unit.state}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-start"
                    disabled={adding === key}
                    onClick={() => add(unit)}
                  >
                    {adding === key ? 'Adding…' : 'Add'}
                  </button>
                </div>
              )
            })
          )}
        </div>

        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  )
}
