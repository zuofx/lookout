import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ApiError, fetchSystemdUnits, systemdLogsWsUrl } from '../api'
import { useAuth } from '../auth'
import type { SystemdUnit } from '../types'
import '@xterm/xterm/css/xterm.css'

type ConnState = 'connecting' | 'connected' | 'disconnected' | 'error'

export function SystemdLogsPage() {
  const { id } = useParams()
  const watchId = String(id || '').trim()
  const validId = Boolean(watchId)
  const { permissions, refresh: refreshAuth } = useAuth()
  const canView = permissions.viewSystemd
  const canViewLogs = permissions.viewSystemdLogs

  const [unit, setUnit] = useState<SystemdUnit | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [connState, setConnState] = useState<ConnState>('connecting')
  const [connError, setConnError] = useState<string | null>(null)

  const termHostRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const wsRef = useRef<WebSocket | null>(null)

  const statusLabel = useMemo(() => {
    if (connState === 'connecting') return 'Connecting…'
    if (connState === 'connected') return 'Following'
    if (connState === 'error') return 'Error'
    return 'Disconnected'
  }, [connState])

  useEffect(() => {
    if (!canView || !canViewLogs || !validId) return
    let cancelled = false
    ;(async () => {
      try {
        const data = await fetchSystemdUnits()
        if (cancelled) return
        const found = data.units.find((u) => u.id === watchId) || null
        setUnit(found)
        setLoadError(found ? null : `Unit ${watchId} not found`)
      } catch (err) {
        if (cancelled) return
        if (err instanceof ApiError && (err.authRequired || err.setupRequired)) {
          await refreshAuth()
          return
        }
        setLoadError(err instanceof Error ? err.message : 'Failed to load unit')
      }
    })()
    return () => {
      cancelled = true
    }
  }, [canView, canViewLogs, validId, watchId, refreshAuth])

  useEffect(() => {
    if (!canView || !canViewLogs || !validId || !termHostRef.current) return

    let cancelled = false
    const term = new Terminal({
      cursorBlink: false,
      disableStdin: true,
      convertEol: true,
      fontFamily: "'IBM Plex Mono', ui-monospace, monospace",
      fontSize: 13,
      lineHeight: 1.35,
      theme: {
        background: '#141414',
        foreground: '#e8e8e8',
        cursor: '#ff7800',
        cursorAccent: '#141414',
        selectionBackground: 'rgba(255, 120, 0, 0.35)',
        black: '#1a1a1a',
        red: '#f87171',
        green: '#4ade80',
        yellow: '#fbbf24',
        blue: '#60a5fa',
        magenta: '#c084fc',
        cyan: '#22d3ee',
        white: '#e8e8e8',
        brightBlack: '#737373',
        brightRed: '#fca5a5',
        brightGreen: '#86efac',
        brightYellow: '#fde68a',
        brightBlue: '#93c5fd',
        brightMagenta: '#d8b4fe',
        brightCyan: '#67e8f9',
        brightWhite: '#fafafa',
      },
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(termHostRef.current)
    fit.fit()
    termRef.current = term
    fitRef.current = fit

    const onResize = () => {
      try {
        fit.fit()
      } catch {
        // ignore
      }
    }
    window.addEventListener('resize', onResize)

    const ws = new WebSocket(systemdLogsWsUrl(watchId))
    wsRef.current = ws
    setConnState('connecting')
    setConnError(null)

    ws.onopen = () => {
      if (cancelled || wsRef.current !== ws) return
      setConnState('connected')
    }

    ws.onmessage = (event) => {
      if (cancelled || wsRef.current !== ws) return
      let msg: { type?: string; data?: string }
      try {
        msg = JSON.parse(String(event.data))
      } catch {
        return
      }
      if (!msg || typeof msg !== 'object') return

      if (msg.type === 'ready') return
      if (msg.type === 'out' && typeof msg.data === 'string') {
        term.write(msg.data)
        return
      }
      if (msg.type === 'err' && typeof msg.data === 'string') {
        term.write(`\x1b[31m${msg.data}\x1b[0m`)
        return
      }
      if (msg.type === 'info' && typeof msg.data === 'string') {
        term.write(`\x1b[33m${msg.data}\x1b[0m`)
        return
      }
      if (msg.type === 'error' && typeof msg.data === 'string') {
        term.write(`\x1b[31m${msg.data}\x1b[0m\r\n`)
        setConnError(msg.data)
      }
    }

    ws.onerror = () => {
      if (cancelled || wsRef.current !== ws) return
      setConnState('error')
      setConnError('WebSocket connection failed')
      term.writeln('\x1b[31mWebSocket connection failed\x1b[0m')
    }

    ws.onclose = () => {
      if (cancelled || wsRef.current !== ws) return
      setConnState((prev) => (prev === 'error' ? prev : 'disconnected'))
      term.writeln('\r\n\x1b[33m[disconnected]\x1b[0m')
      if (wsRef.current === ws) wsRef.current = null
    }

    return () => {
      cancelled = true
      window.removeEventListener('resize', onResize)
      if (wsRef.current === ws) wsRef.current = null
      try {
        ws.close()
      } catch {
        // ignore
      }
      term.dispose()
      termRef.current = null
      fitRef.current = null
    }
  }, [canView, canViewLogs, validId, watchId])

  if (!canView) {
    return (
      <main className="main attach-page">
        <p className="banner-error">You do not have permission to view systemd units.</p>
        <Link to="/" className="btn">
          Back to Management
        </Link>
      </main>
    )
  }

  if (!canViewLogs) {
    return (
      <main className="main attach-page">
        <p className="banner-error">You do not have permission to view systemd logs.</p>
        <Link to="/" className="btn">
          Back to Management
        </Link>
      </main>
    )
  }

  if (!validId) {
    return (
      <main className="main attach-page">
        <p className="banner-error">Invalid unit id.</p>
        <Link to="/" className="btn">
          Back to Management
        </Link>
      </main>
    )
  }

  return (
    <main className="main attach-page">
      <div className="attach-header">
        <div className="attach-title-block">
          <Link to="/" className="attach-back">
            ← Management
          </Link>
          <h1 className="attach-title">{unit?.displayName || unit?.unit || `Unit ${watchId}`}</h1>
          <p className="attach-sub">
            systemd
            {unit?.unit ? ` · ${unit.unit}` : ''}
            {unit?.scope ? ` · ${unit.scope}` : ''}
            {unit?.status ? ` · ${unit.status}` : ''}
          </p>
        </div>
        <div className="attach-meta">
          <span className={`attach-conn attach-conn-${connState}`}>{statusLabel}</span>
        </div>
      </div>

      {loadError && <p className="banner-error">{loadError}</p>}
      {connError && connState === 'error' && <p className="banner-error">{connError}</p>}

      <div className="attach-terminal-wrap">
        <div ref={termHostRef} className="attach-terminal" />
      </div>
    </main>
  )
}
