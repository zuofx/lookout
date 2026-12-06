import { useState, type FormEvent } from 'react'
import { Navigate } from 'react-router-dom'
import { useAuth } from '../auth'

const REMEMBER_KEY = 'lookout-remember-me'
const LEGACY_REMEMBER_KEY = 'pm2-gui-remember-me'

function readRememberPreference() {
  try {
    const raw = localStorage.getItem(REMEMBER_KEY) ?? localStorage.getItem(LEGACY_REMEMBER_KEY)
    return raw === '1'
  } catch {
    return false
  }
}

function writeRememberPreference(value: boolean) {
  try {
    localStorage.setItem(REMEMBER_KEY, value ? '1' : '0')
    localStorage.removeItem(LEGACY_REMEMBER_KEY)
  } catch {
    // ignore
  }
}

export function LoginPage() {
  const { loading, setupRequired, authenticated, login } = useAuth()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [rememberMe, setRememberMe] = useState(readRememberPreference)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  if (!loading && setupRequired) {
    return <Navigate to="/setup" replace />
  }
  if (!loading && authenticated) {
    return <Navigate to="/" replace />
  }

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setSaving(true)
    try {
      writeRememberPreference(rememberMe)
      await login(username, password, rememberMe)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="auth-screen">
      <div className="atmosphere" aria-hidden="true" />
      <form className="auth-card" onSubmit={onSubmit}>
        <div className="auth-brand">
          <span className="brand-mark" aria-hidden="true" />
          <div>
            <h1>Sign in</h1>
            <p>Enter your LOOKOUT credentials.</p>
          </div>
        </div>

        {error && (
          <div className="banner error" role="alert">
            {error}
          </div>
        )}

        <label className="field">
          Username
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            required
            autoFocus
          />
        </label>

        <label className="field">
          Password
          <div className="password-field">
            <input
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
            <button
              type="button"
              className="password-toggle"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              aria-pressed={showPassword}
              title={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? (
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                  <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                  <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
                  <line x1="1" y1="1" x2="23" y2="23" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              )}
            </button>
          </div>
        </label>

        <label className="field field-check auth-remember">
          <input
            type="checkbox"
            checked={rememberMe}
            onChange={(e) => setRememberMe(e.target.checked)}
          />
          Remember me
        </label>

        <button type="submit" className="btn btn-start auth-submit" disabled={saving || loading}>
          {saving ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  )
}
