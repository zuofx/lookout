import { useEffect, useRef, useState } from 'react'
import { fetchSystemStats, rebootHost } from '../api'
import type { SystemStats } from '../types'

const HISTORY = 48

function formatBytes(n: number) {
  if (!Number.isFinite(n) || n < 0) return '0 B'
  const units = ['B', 'K', 'M', 'G', 'T']
  let v = n
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v < 10 && i > 0 ? v.toFixed(1) : Math.round(v)} ${units[i]}`
}

function formatRate(n: number) {
  return `${formatBytes(n)}/s`
}

function formatUptime(sec: number) {
  const d = Math.floor(sec / 86400)
  const h = Math.floor((sec % 86400) / 3600)
  const m = Math.floor((sec % 3600) / 60)
  if (d > 0) return `${d}d ${h}h ${m}m`
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}

function pushHist(prev: number[], value: number) {
  const next = [...prev, value]
  if (next.length > HISTORY) next.shift()
  return next
}

function Sparkline({
  values,
  color,
}: {
  values: number[]
  color: string
}) {
  const w = 220
  const h = 42
  if (values.length < 2) {
    return <svg className="spark" viewBox={`0 0 ${w} ${h}`} aria-hidden="true" />
  }
  const max = Math.max(1, ...values)
  const step = w / (HISTORY - 1)
  const points = values
    .map((v, i) => {
      const x = (HISTORY - values.length + i) * step
      const y = h - (v / max) * (h - 2) - 1
      return `${x},${y}`
    })
    .join(' ')
  const area = `${(HISTORY - values.length) * step},${h} ${points} ${(HISTORY - 1) * step},${h}`

  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <polygon points={area} fill={color} opacity="0.18" />
      <polyline points={points} fill="none" stroke={color} strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  )
}

function MeterBar({ value, tone = 'cpu' }: { value: number; tone?: string }) {
  const pct = Math.max(0, Math.min(100, value))
  return (
    <div className={`meter meter-${tone}`} aria-hidden="true">
      <div className="meter-fill" style={{ width: `${pct}%` }} />
    </div>
  )
}

const DETAILS_KEY = 'lookout-host-details-open'
const LEGACY_DETAILS_KEY = 'pm2-gui-host-details-open'

interface Props {
  canReboot?: boolean
  onHostname?: (hostname: string) => void
}

export function ResourceMonitor({ canReboot = false, onHostname }: Props) {
  const [stats, setStats] = useState<SystemStats | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [detailsOpen, setDetailsOpen] = useState(() => {
    try {
      const raw = localStorage.getItem(DETAILS_KEY) ?? localStorage.getItem(LEGACY_DETAILS_KEY)
      return raw === '1'
    } catch {
      return false
    }
  })
  const [rebooting, setRebooting] = useState(false)
  const cpuHist = useRef<number[]>([])
  const memHist = useRef<number[]>([])
  const netHist = useRef<number[]>([])
  const [, bump] = useState(0)

  const onReboot = async () => {
    if (!canReboot || rebooting) return
    const hostname = stats?.hostname || 'this host'
    if (
      !confirm(
        `Reboot ${hostname} now?\n\nAll running services will stop. This cannot be undone from the UI.`,
      )
    ) {
      return
    }
    setRebooting(true)
    setError(null)
    try {
      await rebootHost()
      setError('Reboot requested. The host should go down shortly.')
    } catch (err) {
      setRebooting(false)
      setError(err instanceof Error ? err.message : 'Reboot failed')
    }
  }

  const toggleDetails = () => {
    setDetailsOpen((open) => {
      const next = !open
      try {
        localStorage.setItem(DETAILS_KEY, next ? '1' : '0')
        localStorage.removeItem(LEGACY_DETAILS_KEY)
      } catch {
        // ignore
      }
      return next
    })
  }

  useEffect(() => {
    let cancelled = false
    const tick = async () => {
      try {
        const data = await fetchSystemStats()
        if (cancelled) return
        cpuHist.current = pushHist(cpuHist.current, data.cpu.overall)
        memHist.current = pushHist(memHist.current, data.memory.usedPct)
        netHist.current = pushHist(
          netHist.current,
          data.network.rxPerSec + data.network.txPerSec,
        )
        setStats(data)
        if (data.hostname) onHostname?.(data.hostname)
        setError(null)
        bump((n) => n + 1)
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load system stats')
      }
    }
    tick()
    const id = setInterval(tick, 1500)
    return () => {
      cancelled = true
      clearInterval(id)
    }
  }, [onHostname])

  if (error && !stats) {
    return (
      <section className="btop">
        <p className="btop-error">{error}</p>
      </section>
    )
  }

  if (!stats) {
    return (
      <section className="btop">
        <p className="btop-loading">Sampling resources…</p>
      </section>
    )
  }

  const disk = stats.disks[0]
  const host = stats.host
  const detailRows = host
    ? [
        ['OS', host.os],
        ['Host', host.host],
        ['Kernel', `${host.kernel} (${host.arch})`],
        ['Uptime', formatUptime(stats.uptime)],
        ['Packages', ''],
        ['Shell', host.shell],
        ['Resolution', host.resolution],
        ['DE', host.desktop],
        ['Terminal', host.terminal],
        ['CPU', `${host.cpuModel} (${host.cores})`],
        ['GPU', host.gpu],
        ['Memory', `${formatBytes(stats.memory.used)} / ${formatBytes(stats.memory.total)}`],
        ['Swap', `${formatBytes(stats.memory.swapUsed)} / ${formatBytes(stats.memory.swapTotal)}`],
        ['Disk', disk ? `${formatBytes(disk.used)} / ${formatBytes(disk.total)} (${disk.mount})` : ''],
        ['User', `${host.user}@${host.hostname}`],
        ['Node', host.node],
      ].filter(([, value]) => Boolean(value))
    : []

  return (
    <section className="btop" aria-label="System resources">
      <div className="btop-top">
        <span className="btop-title">system</span>
        <span className="btop-meta">
          {stats.hostname} · {stats.cores} cores · load {stats.load.one.toFixed(2)}{' '}
          {stats.load.five.toFixed(2)} {stats.load.fifteen.toFixed(2)} · up{' '}
          {formatUptime(stats.uptime)}
        </span>
        <div className="btop-top-actions">
          <button
            type="button"
            className={`btop-details-toggle${detailsOpen ? ' is-open' : ''}`}
            aria-expanded={detailsOpen}
            aria-controls="system-details-panel"
            onClick={toggleDetails}
          >
            {detailsOpen ? 'Hide details ▲' : 'System details ▼'}
          </button>
          {canReboot && (
            <button
              type="button"
              className="btop-reboot"
              onClick={onReboot}
              disabled={rebooting}
              title="Reboot the entire system"
            >
              {rebooting ? 'Rebooting…' : 'Reboot'}
            </button>
          )}
        </div>
      </div>
      {error && stats && <p className="btop-error btop-inline-error">{error}</p>}

      <div
        id="system-details-panel"
        className={`neofetch-wrap${detailsOpen ? ' is-open' : ''}`}
        hidden={!detailsOpen}
      >
        {host ? (
          <div className="neofetch" aria-label="System details">
            <div className="neofetch-mark" aria-hidden="true">
              <pre>{`   .--.
  |o_o |
  |:_/ |
 //   \\ \\
(|     | )
/'\\_   _/\`\\
\\___)=(___/`}</pre>
            </div>
            <div className="neofetch-info">
              <p className="neofetch-title">
                <span>{host.user}</span>
                <span className="neofetch-at">@</span>
                <span>{host.hostname}</span>
              </p>
              <p className="neofetch-rule">------------------------</p>
              <dl className="neofetch-list">
                {detailRows.map(([label, value]) => (
                  <div key={String(label)}>
                    <dt>{label}</dt>
                    <dd title={String(value)}>{value}</dd>
                  </div>
                ))}
              </dl>
              <div className="neofetch-swatches" aria-hidden="true">
                <span /><span /><span /><span /><span /><span /><span /><span />
              </div>
            </div>
          </div>
        ) : (
          <p className="btop-muted neofetch-fallback">System details unavailable from API.</p>
        )}
      </div>

      <div className="btop-grid">
        <article className="btop-panel">
          <header className="btop-panel-head">
            <h3>CPU</h3>
            <strong>{stats.cpu.overall.toFixed(1)}%</strong>
          </header>
          <MeterBar value={stats.cpu.overall} tone="cpu" />
          <Sparkline values={cpuHist.current} color="var(--btop-cpu)" />
          <div className="btop-cores">
            {stats.cpu.cores.map((core) => (
              <div key={core.id} className="btop-core" title={`CPU${core.id}: ${core.usage.toFixed(0)}%`}>
                <span>{core.id}</span>
                <div className="btop-core-bar">
                  <div style={{ width: `${Math.min(100, core.usage)}%` }} />
                </div>
              </div>
            ))}
          </div>
        </article>

        <article className="btop-panel">
          <header className="btop-panel-head">
            <h3>MEM</h3>
            <strong>{stats.memory.usedPct.toFixed(1)}%</strong>
          </header>
          <MeterBar value={stats.memory.usedPct} tone="mem" />
          <Sparkline values={memHist.current} color="var(--btop-mem)" />
          <dl className="btop-kv">
            <div>
              <dt>used</dt>
              <dd>{formatBytes(stats.memory.used)}</dd>
            </div>
            <div>
              <dt>available</dt>
              <dd>{formatBytes(stats.memory.available)}</dd>
            </div>
            <div>
              <dt>total</dt>
              <dd>{formatBytes(stats.memory.total)}</dd>
            </div>
            <div>
              <dt>swap</dt>
              <dd>
                {formatBytes(stats.memory.swapUsed)}
                <span className="btop-muted"> / {formatBytes(stats.memory.swapTotal)}</span>
              </dd>
            </div>
          </dl>
          {stats.memory.swapTotal > 0 && <MeterBar value={stats.memory.swapPct} tone="swap" />}
        </article>

        <article className="btop-panel">
          <header className="btop-panel-head">
            <h3>NET</h3>
            <strong>
              ↓{formatRate(stats.network.rxPerSec)} ↑{formatRate(stats.network.txPerSec)}
            </strong>
          </header>
          <div className="btop-net-meters">
            <div>
              <span>download</span>
              <MeterBar
                value={Math.min(100, (stats.network.rxPerSec / (1024 * 1024 * 50)) * 100)}
                tone="net-down"
              />
            </div>
            <div>
              <span>upload</span>
              <MeterBar
                value={Math.min(100, (stats.network.txPerSec / (1024 * 1024 * 50)) * 100)}
                tone="net-up"
              />
            </div>
          </div>
          <Sparkline values={netHist.current} color="var(--btop-net)" />
          <dl className="btop-kv">
            <div>
              <dt>total ↓</dt>
              <dd>{formatBytes(stats.network.rx)}</dd>
            </div>
            <div>
              <dt>total ↑</dt>
              <dd>{formatBytes(stats.network.tx)}</dd>
            </div>
          </dl>
        </article>

        <article className="btop-panel">
          <header className="btop-panel-head">
            <h3>DISK</h3>
            <strong>{disk ? `${disk.usedPct.toFixed(1)}%` : '—'}</strong>
          </header>
          {disk ? (
            <>
              <MeterBar value={disk.usedPct} tone="disk" />
              <dl className="btop-kv">
                <div>
                  <dt>mount</dt>
                  <dd>{disk.mount}</dd>
                </div>
                <div>
                  <dt>used</dt>
                  <dd>{formatBytes(disk.used)}</dd>
                </div>
                <div>
                  <dt>free</dt>
                  <dd>{formatBytes(disk.free)}</dd>
                </div>
                <div>
                  <dt>total</dt>
                  <dd>{formatBytes(disk.total)}</dd>
                </div>
              </dl>
              {stats.disks.length > 1 && (
                <div className="btop-disks">
                  {stats.disks.slice(1).map((d) => (
                    <div key={d.mount} className="btop-disk-row">
                      <span>{d.mount}</span>
                      <MeterBar value={d.usedPct} tone="disk" />
                      <em>{d.usedPct.toFixed(0)}%</em>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <p className="btop-muted">No disk data</p>
          )}
        </article>
      </div>
    </section>
  )
}
