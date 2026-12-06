import { Suspense, lazy, useCallback, useEffect, useState, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { fetchSettings } from './api'
import { AuthProvider, useAuth } from './auth'
import { Layout } from './components/Layout'
import { RequireAuth } from './components/RequireAuth'
import { LoginPage } from './pages/LoginPage'
import { ManagementPage } from './pages/ManagementPage'
import { applyAccentColor, readStoredAccent } from './theme'

const DockerAttachPage = lazy(() =>
  import('./pages/DockerAttachPage').then((m) => ({ default: m.DockerAttachPage })),
)
const ProcessAttachPage = lazy(() =>
  import('./pages/ProcessAttachPage').then((m) => ({ default: m.ProcessAttachPage })),
)
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
)
const SystemdLogsPage = lazy(() =>
  import('./pages/SystemdLogsPage').then((m) => ({ default: m.SystemdLogsPage })),
)
const TerminalPage = lazy(() =>
  import('./pages/TerminalPage').then((m) => ({ default: m.TerminalPage })),
)
const SetupPage = lazy(() => import('./pages/SetupPage').then((m) => ({ default: m.SetupPage })))

function AdminOnly({ children }: { children: ReactNode }) {
  const { isAdmin } = useAuth()
  if (!isAdmin) return <Navigate to="/" replace />
  return children
}

const THEME_KEY = 'lookout-theme'
const LEGACY_THEME_KEY = 'pm2-gui-theme'

function readDarkPreference() {
  const stored = localStorage.getItem(THEME_KEY) || localStorage.getItem(LEGACY_THEME_KEY)
  if (stored === 'dark') return true
  if (stored === 'light') return false
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

function AppRoutes() {
  const { username, logout, authenticated, isAdmin, permissions, features } = useAuth()
  const [dark, setDark] = useState(readDarkPreference)
  const [hostname, setHostname] = useState('')

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light')
    localStorage.removeItem(LEGACY_THEME_KEY)
    applyAccentColor(readStoredAccent())
  }, [dark])

  useEffect(() => {
    if (!authenticated || !isAdmin) return
    let cancelled = false
    ;(async () => {
      try {
        const settings = await fetchSettings()
        if (!cancelled && settings.appearance?.accentColor) {
          applyAccentColor(settings.appearance.accentColor)
        }
      } catch {
        // ignore; cached accent already applied
      }
    })()
    return () => {
      cancelled = true
    }
  }, [authenticated, isAdmin])

  const onHostname = useCallback((value: string) => {
    setHostname(value)
  }, [])

  return (
    <Suspense fallback={null}>
      <Routes>
        <Route path="/setup" element={<SetupPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route element={<RequireAuth />}>
          <Route
            element={
              <Layout
                dark={dark}
                onDarkChange={setDark}
                hostname={hostname}
                username={username}
                isAdmin={isAdmin}
                canTerminal={Boolean(features.terminal && permissions.terminal)}
                onLogout={logout}
              />
            }
          >
            <Route path="/" element={<ManagementPage onHostname={onHostname} />} />
            <Route path="/process/:id" element={<ProcessAttachPage />} />
            <Route path="/container/:id" element={<DockerAttachPage />} />
            <Route path="/systemd/:id/logs" element={<SystemdLogsPage />} />
            <Route path="/terminal" element={<TerminalPage />} />
            <Route
              path="/settings"
              element={
                <AdminOnly>
                  <SettingsPage />
                </AdminOnly>
              }
            />
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  )
}

const ROUTER_BASENAME = import.meta.env.BASE_URL.replace(/\/$/, '') || '/'

export default function App() {
  return (
    <BrowserRouter basename={ROUTER_BASENAME === '/' ? undefined : ROUTER_BASENAME}>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  )
}
