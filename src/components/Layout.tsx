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
  onLogout: () => Promise<void>
}

export function Layout({ dark, onDarkChange, hostname, username, onLogout }: Props) {
  return (
    <div className="app">
      <div className="atmosphere" aria-hidden="true" />
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          <div>
            <p className="brand-name">PM2 GUI</p>
            <p className="brand-sub">{hostname || 'local'} · process manager</p>
          </div>
        </div>
        <nav className="nav" aria-label="Main">
          <NavLink to="/" end className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}>
            Management
          </NavLink>
          <NavLink
            to="/settings"
            className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
          >
            Settings
          </NavLink>
        </nav>
        <div className="topbar-actions">
          {username && <span className="user-chip">{username}</span>}
          <button type="button" className="btn" onClick={() => void onLogout()}>
            Log out
          </button>
        </div>
      </header>
      <Outlet context={{ dark, onDarkChange } satisfies LayoutOutletContext} />
    </div>
  )
}
