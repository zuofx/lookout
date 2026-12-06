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
import { DEFAULT_PERMISSIONS, type UserPermissions } from './types'

export interface AuthFeatures {
  terminal: boolean
}

export interface AuthState {
  loading: boolean
  setupRequired: boolean
  authenticated: boolean
  username: string | null
  isAdmin: boolean
  permissions: UserPermissions
  features: AuthFeatures
  setUsername: (username: string) => void
  setSession: (session: {
    username: string | null
    isAdmin?: boolean
    permissions?: UserPermissions
    features?: AuthFeatures
  }) => void
  refresh: () => Promise<void>
  login: (username: string, password: string, rememberMe?: boolean) => Promise<void>
  setup: (username: string, password: string, confirmPassword: string) => Promise<void>
  logout: () => Promise<void>
}

const DEFAULT_FEATURES: AuthFeatures = { terminal: false }

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true)
  const [setupRequired, setSetupRequired] = useState(false)
  const [authenticated, setAuthenticated] = useState(false)
  const [username, setUsername] = useState<string | null>(null)
  const [isAdmin, setIsAdmin] = useState(false)
  const [permissions, setPermissions] = useState<UserPermissions>(DEFAULT_PERMISSIONS)
  const [features, setFeatures] = useState<AuthFeatures>(DEFAULT_FEATURES)

  const applySession = useCallback(
    (session: {
      username: string | null
      isAdmin?: boolean
      permissions?: UserPermissions
      features?: AuthFeatures
      authenticated?: boolean
    }) => {
      setUsername(session.username)
      setIsAdmin(Boolean(session.isAdmin))
      setPermissions(session.permissions || DEFAULT_PERMISSIONS)
      setFeatures({
        terminal: Boolean(session.features?.terminal),
      })
      if (session.authenticated !== undefined) {
        setAuthenticated(session.authenticated)
      } else {
        setAuthenticated(Boolean(session.username))
      }
    },
    [],
  )

  const refresh = useCallback(async () => {
    const status = await fetchAuthStatus()
    setSetupRequired(status.setupRequired)
    applySession({
      username: status.username,
      isAdmin: status.isAdmin,
      permissions: status.permissions,
      features: status.features,
      authenticated: status.authenticated,
    })
  }, [applySession])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        await refresh()
      } catch {
        if (!cancelled) {
          setAuthenticated(false)
          setUsername(null)
          setIsAdmin(false)
          setPermissions(DEFAULT_PERMISSIONS)
          setFeatures(DEFAULT_FEATURES)
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [refresh])

  const login = useCallback(
    async (user: string, password: string, rememberMe = false) => {
      const result = await apiLogin(user, password, rememberMe)
      setSetupRequired(false)
      applySession({
        username: result.username,
        isAdmin: result.isAdmin,
        permissions: result.permissions,
        features: result.features,
        authenticated: true,
      })
    },
    [applySession],
  )

  const setup = useCallback(
    async (user: string, password: string, confirmPassword: string) => {
      const result = await apiSetup(user, password, confirmPassword)
      setSetupRequired(false)
      applySession({
        username: result.username,
        isAdmin: result.isAdmin,
        permissions: result.permissions,
        features: result.features,
        authenticated: true,
      })
    },
    [applySession],
  )

  const logout = useCallback(async () => {
    await apiLogout()
    setAuthenticated(false)
    setUsername(null)
    setIsAdmin(false)
    setPermissions(DEFAULT_PERMISSIONS)
    setFeatures(DEFAULT_FEATURES)
  }, [])

  const setSession = useCallback(
    (session: {
      username: string | null
      isAdmin?: boolean
      permissions?: UserPermissions
      features?: AuthFeatures
    }) => {
      applySession({ ...session, authenticated: Boolean(session.username) })
    },
    [applySession],
  )

  const value = useMemo(
    () => ({
      loading,
      setupRequired,
      authenticated,
      username,
      isAdmin,
      permissions,
      features,
      setUsername,
      setSession,
      refresh,
      login,
      setup,
      logout,
    }),
    [
      loading,
      setupRequired,
      authenticated,
      username,
      isAdmin,
      permissions,
      features,
      setSession,
      refresh,
      login,
      setup,
      logout,
    ],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
