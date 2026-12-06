import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { hostTerminalWsUrl } from '../api'
import { useAuth } from '../auth'
import '@xterm/xterm/css/xterm.css'

type ConnState = 'connecting' | 'connected' | 'disconnected' | 'error'

export function TerminalPage() {
  const { permissions, features } = useAuth()
  const canTerminal = Boolean(features.terminal && permissions.terminal)

  const [connState, setConnState] = useState<ConnState>('connecting')
  const [connError, setConnError] = useState<string | null>(null)
  const [shell, setShell] = useState<string | null>(null)

  const termHostRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const wsRef = useRef<WebSocket | null>(null)

  const statusLabel = useMemo(() => {
    if (connState === 'connecting') return 'Connecting…'
    if (connState === 'connected') return 'Connected'
    if (connState === 'error') return 'Error'
    return 'Disconnected'
  }, [connState])

  useEffect(() => {
    if (!canTerminal || !termHostRef.current) return

    let cancelled = false
    const term = new Terminal({
      cursorBlink: true,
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
    term.focus()

    const sendResize = () => {
      const ws = wsRef.current
      if (!ws || ws.readyState !== WebSocket.OPEN) return
      try {
        fit.fit()
      } catch {
        // ignore
      }
      const cols = term.cols
      const rows = term.rows
      if (cols > 0 && rows > 0) {
        ws.send(JSON.stringify({ type: 'resize', cols, rows }))
      }
    }

    const onResize = () => {
      sendResize()
    }
    window.addEventListener('resize', onResize)

    const cols = term.cols || 80
    const rows = term.rows || 24
    const ws = new WebSocket(`${hostTerminalWsUrl()}?cols=${cols}&rows=${rows}`)
    wsRef.current = ws
    setConnState('connecting')
    setConnError(null)
    setShell(null)

    term.onData((data) => {
      if (cancelled || wsRef.current !== ws) return
      if (ws.readyState !== WebSocket.OPEN) return
      ws.send(JSON.stringify({ type: 'stdin', data }))
    })

    ws.onopen = () => {
      if (cancelled || wsRef.current !== ws) return
      setConnState('connected')
      queueMicrotask(() => {
        sendResize()
        term.focus()
      })
    }

    ws.onmessage = (event) => {
      if (cancelled || wsRef.current !== ws) return
      let msg: { type?: string; data?: string; shell?: string }
      try {
        msg = JSON.parse(String(event.data))
      } catch {
        return
      }
      if (!msg || typeof msg !== 'object') return

      if (msg.type === 'ready') {
        if (typeof msg.shell === 'string') setShell(msg.shell)
        return
      }
      if (msg.type === 'out' && typeof msg.data === 'string') {
        term.write(msg.data)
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
  }, [canTerminal])

  if (!canTerminal) {
    return (
      <main className="main attach-page">
        <p className="banner-error">
          {features.terminal
            ? 'You do not have permission to use the host terminal.'
            : 'The Terminal tab is disabled. An admin can enable it in Settings.'}
        </p>
        <Link to="/" className="btn">
          Back to Management
        </Link>
      </main>
    )
  }

  return (
    <main className="main attach-page terminal-page">
      <div className="attach-header">
        <div className="attach-title-block">
          <h1 className="attach-title">Terminal</h1>
          <p className="attach-sub">
            Host shell
            {shell ? ` · ${shell}` : ''}
          </p>
        </div>
        <div className="attach-meta">
          <span className={`attach-conn attach-conn-${connState}`}>{statusLabel}</span>
        </div>
      </div>

      {connError && connState === 'error' && <p className="banner-error">{connError}</p>}

      <div className="attach-terminal-wrap terminal-wrap">
        <div ref={termHostRef} className="attach-terminal terminal-host" />
      </div>
    </main>
  )
}
