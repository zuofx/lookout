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
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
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
