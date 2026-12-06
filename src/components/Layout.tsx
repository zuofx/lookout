import { Suspense } from 'react'
import { NavLink, Outlet } from 'react-router-dom'

export interface LayoutOutletContext {
  dark: boolean
  onDarkChange: (dark: boolean) => void
}

interface Props {
  dark: boolean
  onDarkChange: (dark: boolean) => void
  hostname: string
  username: string | null
  isAdmin?: boolean
  canTerminal?: boolean
  onLogout: () => Promise<void>
}

export function Layout({
  dark,
  onDarkChange,
  hostname,
  username,
  isAdmin = false,
  canTerminal = false,
  onLogout,
}: Props) {
  return (
    <div className="app">
      <div className="atmosphere" aria-hidden="true" />
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          <div>
            <p className="brand-name">LOOKOUT</p>
            <p className="brand-sub">{hostname || 'local'} · host monitor</p>
          </div>
        </div>
        <nav className="nav" aria-label="Main">
          <NavLink to="/" end className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}>
            Management
          </NavLink>
          {canTerminal && (
            <NavLink
              to="/terminal"
              className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
            >
              Terminal
            </NavLink>
          )}
          {isAdmin && (
            <NavLink
              to="/settings"
              className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
            >
              Settings
            </NavLink>
          )}
        </nav>
        <div className="topbar-actions">
          {username && <span className="user-chip">{username}</span>}
          <button type="button" className="btn" onClick={() => void onLogout()}>
            Log out
          </button>
        </div>
      </header>
      <Suspense fallback={<p className="empty">Loading…</p>}>
        <Outlet context={{ dark, onDarkChange } satisfies LayoutOutletContext} />
      </Suspense>
    </div>
  )
}
