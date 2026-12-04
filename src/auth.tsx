import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { fetchAuthStatus, login as apiLogin, logout as apiLogout, setup as apiSetup } from './api'

export interface AuthState {
  loading: boolean
  setupRequired: boolean
  authenticated: boolean
  username: string | null
  setUsername: (username: string) => void
  refresh: () => Promise<void>
  login: (username: string, password: string, rememberMe?: boolean) => Promise<void>
  setup: (username: string, password: string, confirmPassword: string) => Promise<void>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true)
  const [setupRequired, setSetupRequired] = useState(false)
  const [authenticated, setAuthenticated] = useState(false)
  const [username, setUsername] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    const status = await fetchAuthStatus()
    setSetupRequired(status.setupRequired)
    setAuthenticated(status.authenticated)
    setUsername(status.username)
  }, [])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        await refresh()
      } catch {
        if (!cancelled) {
          setAuthenticated(false)
          setUsername(null)
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [refresh])

  const login = useCallback(async (user: string, password: string, rememberMe = false) => {
    const result = await apiLogin(user, password, rememberMe)
    setSetupRequired(false)
    setAuthenticated(true)
    setUsername(result.username)
  }, [])

  const setup = useCallback(
    async (user: string, password: string, confirmPassword: string) => {
      const result = await apiSetup(user, password, confirmPassword)
      setSetupRequired(false)
      setAuthenticated(true)
      setUsername(result.username)
    },
    [],
  )

  const logout = useCallback(async () => {
    await apiLogout()
    setAuthenticated(false)
    setUsername(null)
  }, [])

  const value = useMemo(
    () => ({
      loading,
      setupRequired,
      authenticated,
      username,
      setUsername,
      refresh,
      login,
      setup,
      logout,
    }),
    [loading, setupRequired, authenticated, username, refresh, login, setup, logout],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
