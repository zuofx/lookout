import { Navigate, Outlet } from 'react-router-dom'
import { useAuth } from '../auth'

export function RequireAuth() {
  const { loading, setupRequired, authenticated } = useAuth()

  if (loading) {
    return (
      <div className="auth-screen">
        <div className="atmosphere" aria-hidden="true" />
        <p className="empty">Checking session…</p>
      </div>
    )
  }

  if (setupRequired) return <Navigate to="/setup" replace />
  if (!authenticated) return <Navigate to="/login" replace />
  return <Outlet />
}
