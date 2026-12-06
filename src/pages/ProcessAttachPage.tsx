import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ApiError, fetchProcesses, processAttachWsUrl } from '../api'
import { useAuth } from '../auth'
import type { Pm2Process } from '../types'
import '@xterm/xterm/css/xterm.css'

type ConnState = 'connecting' | 'connected' | 'disconnected' | 'error'

export function ProcessAttachPage() {
  const { id } = useParams()
  const pmId = Number(id)
  const validId = Number.isInteger(pmId) && pmId >= 0
  const { permissions, refresh: refreshAuth } = useAuth()
  const canView = permissions.viewPm2
  const canAttach = permissions.attachPm2
  const canSendInput = permissions.attachPm2Input

  const [process, setProcess] = useState<Pm2Process | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [connState, setConnState] = useState<ConnState>('connecting')
  const [connError, setConnError] = useState<string | null>(null)
  const [canWrite, setCanWrite] = useState(false)
  const [input, setInput] = useState('')

  const termHostRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const wsRef = useRef<WebSocket | null>(null)
  const canWriteRef = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const statusLabel = useMemo(() => {
    if (connState === 'connecting') return 'Connecting…'
    if (connState === 'connected') return canWrite ? 'Attached' : 'Attached (read-only)'
    if (connState === 'error') return 'Error'
    return 'Disconnected'
  }, [connState, canWrite])

  const inputEnabled = connState === 'connected' && canWrite && canSendInput

  useEffect(() => {
    if (!canView || !canAttach || !validId) return
    let cancelled = false
    ;(async () => {
      try {
        const data = await fetchProcesses()
        if (cancelled) return
        const found = data.processes.find((p) => p.id === pmId) || null
        setProcess(found)
        setLoadError(found ? null : `Process ${pmId} not found`)
      } catch (err) {
        if (cancelled) return
        if (err instanceof ApiError && (err.authRequired || err.setupRequired)) {
          await refreshAuth()
          return
        }
        setLoadError(err instanceof Error ? err.message : 'Failed to load process')
      }
    })()
    return () => {
      cancelled = true
    }
  }, [canView, canAttach, validId, pmId, refreshAuth])

  useEffect(() => {
    if (!canView || !canAttach || !validId || !termHostRef.current) return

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

    const ws = new WebSocket(processAttachWsUrl(pmId))
    wsRef.current = ws
    setConnState('connecting')
    setConnError(null)
    setCanWrite(false)
    canWriteRef.current = false

    ws.onopen = () => {
      if (cancelled || wsRef.current !== ws) return
      setConnState('connected')
      queueMicrotask(() => inputRef.current?.focus())
    }

    ws.onmessage = (event) => {
      if (cancelled || wsRef.current !== ws) return
      let msg: { type?: string; data?: string; canWrite?: boolean; name?: string; status?: string }
      try {
        msg = JSON.parse(String(event.data))
      } catch {
        return
      }
      if (!msg || typeof msg !== 'object') return

      if (msg.type === 'ready') {
        const write = Boolean(msg.canWrite) && canSendInput
        canWriteRef.current = write
        setCanWrite(write)
        return
      }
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
      canWriteRef.current = false
      setCanWrite(false)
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
  }, [canView, canAttach, canSendInput, validId, pmId])

  const sendLine = () => {
    const ws = wsRef.current
    const term = termRef.current
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      term?.writeln('\x1b[31mNot connected\x1b[0m')
      return
    }
    if (!canWriteRef.current) {
      term?.writeln('\x1b[31mRead-only session — cannot send input\x1b[0m')
      return
    }
    const line = input
    setInput('')
    term?.writeln(`\x1b[36m› ${line}\x1b[0m`)
    ws.send(JSON.stringify({ type: 'stdin', data: line }))
    inputRef.current?.focus()
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    sendLine()
  }

  if (!canView) {
    return (
      <main className="main attach-page">
        <p className="banner-error">You do not have permission to view PM2 processes.</p>
        <Link to="/" className="btn">
          Back to Management
        </Link>
      </main>
    )
  }

  if (!canAttach) {
    return (
      <main className="main attach-page">
        <p className="banner-error">You do not have permission to attach to processes.</p>
        <Link to="/" className="btn">
          Back to Management
        </Link>
      </main>
    )
  }

  if (!validId) {
    return (
      <main className="main attach-page">
        <p className="banner-error">Invalid process id.</p>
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
          <h1 className="attach-title">
            {process?.displayName || process?.name || `Process ${pmId}`}
          </h1>
          <p className="attach-sub">
            PM2 id {pmId}
            {process?.name ? ` · ${process.name}` : ''}
            {process?.status ? ` · ${process.status}` : ''}
            {process?.pid ? ` · pid ${process.pid}` : ''}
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
        <form className="attach-input-bar" onSubmit={onSubmit}>
          <input
            ref={inputRef}
            type="text"
            className="attach-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={!inputEnabled}
            placeholder={
              !inputEnabled
                ? connState !== 'connected'
                  ? 'Connecting…'
                  : 'Read-only — no input permission'
                : 'Type a command and press Enter'
            }
            autoComplete="off"
            spellCheck={false}
            aria-label="Process stdin"
          />
          <button type="submit" className="btn btn-start" disabled={!inputEnabled}>
            Send
          </button>
        </form>
      </div>
    </main>
  )
}
