import { useEffect, useState, type FormEvent } from 'react'
import { useOutletContext } from 'react-router-dom'
import {
  createUser,
  deleteUser,
  fetchSettings,
  fetchUsers,
  saveSettings,
  updateAccount,
  updateUser,
} from '../api'
import { useAuth } from '../auth'
import type { LayoutOutletContext } from '../components/Layout'
import { ThemeToggle } from '../components/ThemeToggle'
import { DEFAULT_ACCENT, applyAccentColor, normalizeHex, readStoredAccent } from '../theme'
import {
  DEFAULT_PERMISSIONS,
  PERMISSION_LABELS,
  type LookoutUser,
  type SshAuthMethod,
  type SshSettings,
  type UserPermissions,
} from '../types'

const emptySsh: SshSettings = {
  host: '',
  port: 22,
  username: '',
  authMethod: 'privateKey',
  privateKeyPath: '',
  hasPassword: false,
  hasPassphrase: false,
}

export function SettingsPage() {
  const { dark, onDarkChange } = useOutletContext<LayoutOutletContext>()
  const { username: authUsername, setSession, refresh: refreshAuth, features } = useAuth()
  const [ssh, setSsh] = useState<SshSettings>(emptySsh)
  const [password, setPassword] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [clearPassword, setClearPassword] = useState(false)
  const [clearPassphrase, setClearPassphrase] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [accentColor, setAccentColor] = useState(readStoredAccent)
  const [savingAppearance, setSavingAppearance] = useState(false)
  const [appearanceMessage, setAppearanceMessage] = useState<string | null>(null)
  const [appearanceError, setAppearanceError] = useState<string | null>(null)

  const [terminalEnabled, setTerminalEnabled] = useState(false)
  const [savingFeatures, setSavingFeatures] = useState(false)
  const [featuresMessage, setFeaturesMessage] = useState<string | null>(null)
  const [featuresError, setFeaturesError] = useState<string | null>(null)

  const [unitSuffixes, setUnitSuffixes] = useState<string[]>(['.service'])
  const [suffixDraft, setSuffixDraft] = useState('')
  const [savingSystemd, setSavingSystemd] = useState(false)
  const [systemdMessage, setSystemdMessage] = useState<string | null>(null)
  const [systemdError, setSystemdError] = useState<string | null>(null)

  const [adminUsername, setAdminUsername] = useState(authUsername || '')
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [savingAccount, setSavingAccount] = useState(false)
  const [accountMessage, setAccountMessage] = useState<string | null>(null)
  const [accountError, setAccountError] = useState<string | null>(null)

  const [users, setUsers] = useState<LookoutUser[]>([])
  const [usersError, setUsersError] = useState<string | null>(null)
  const [usersMessage, setUsersMessage] = useState<string | null>(null)
  const [newUserName, setNewUserName] = useState('')
  const [newUserPassword, setNewUserPassword] = useState('')
  const [newUserConfirm, setNewUserConfirm] = useState('')
  const [newUserPerms, setNewUserPerms] = useState<UserPermissions>({ ...DEFAULT_PERMISSIONS })
  const [creatingUser, setCreatingUser] = useState(false)
  const [editingUserId, setEditingUserId] = useState<string | null>(null)
  const [editPerms, setEditPerms] = useState<UserPermissions>({ ...DEFAULT_PERMISSIONS })
  const [resetPassword, setResetPassword] = useState('')
  const [resetConfirm, setResetConfirm] = useState('')
  const [savingUserId, setSavingUserId] = useState<string | null>(null)

  useEffect(() => {
    setAdminUsername(authUsername || '')
  }, [authUsername])

  const refreshUsers = async () => {
    const data = await fetchUsers()
    setUsers(data.users)
  }

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const data = await fetchSettings()
        if (!cancelled) {
          setSsh(data.ssh)
          const accent = data.appearance?.accentColor || DEFAULT_ACCENT
          setAccentColor(accent)
          applyAccentColor(accent)
          setTerminalEnabled(Boolean(data.features?.terminal))
          setUnitSuffixes(
            Array.isArray(data.systemd?.unitSuffixes) && data.systemd.unitSuffixes.length
              ? data.systemd.unitSuffixes
              : ['.service'],
          )
          setError(null)
        }
        await refreshUsers()
        if (!cancelled) setUsersError(null)
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load settings')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const update = <K extends keyof SshSettings>(key: K, value: SshSettings[K]) => {
    setSsh((prev) => ({ ...prev, [key]: value }))
    setMessage(null)
  }

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setMessage(null)
    setError(null)
    try {
      const saved = await saveSettings({
        ssh: {
          host: ssh.host,
          port: ssh.port,
          username: ssh.username,
          authMethod: ssh.authMethod,
          privateKeyPath: ssh.privateKeyPath,
          ...(password ? { password } : {}),
          ...(passphrase ? { passphrase } : {}),
          ...(clearPassword ? { clearPassword: true, password: '' } : {}),
          ...(clearPassphrase ? { clearPassphrase: true, passphrase: '' } : {}),
        },
      })
      setSsh(saved.ssh)
      setPassword('')
      setPassphrase('')
      setClearPassword(false)
      setClearPassphrase(false)
      setMessage('SSH settings saved.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings')
    } finally {
      setSaving(false)
    }
  }

  const onAppearanceSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setAppearanceError(null)
    setAppearanceMessage(null)
    const normalized = normalizeHex(accentColor)
    if (!normalized) {
      setAppearanceError('Enter a valid hex color like #ff7800')
      return
    }
    setSavingAppearance(true)
    try {
      const saved = await saveSettings({ appearance: { accentColor: normalized } })
      const next = applyAccentColor(saved.appearance.accentColor)
      setAccentColor(next)
      setAppearanceMessage('Appearance saved.')
    } catch (err) {
      setAppearanceError(err instanceof Error ? err.message : 'Failed to save appearance')
    } finally {
      setSavingAppearance(false)
    }
  }

  const onFeaturesSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setFeaturesError(null)
    setFeaturesMessage(null)
    setSavingFeatures(true)
    try {
      const saved = await saveSettings({ features: { terminal: terminalEnabled } })
      setTerminalEnabled(Boolean(saved.features?.terminal))
      await refreshAuth()
      setFeaturesMessage(
        saved.features?.terminal
          ? 'Terminal tab enabled. Users with Host terminal permission will see it.'
          : 'Terminal tab disabled.',
      )
    } catch (err) {
      setFeaturesError(err instanceof Error ? err.message : 'Failed to save features')
    } finally {
      setSavingFeatures(false)
    }
  }

  const normalizeSuffixInput = (value: string) => {
    let s = value.trim().toLowerCase()
    if (!s) return null
    if (!s.startsWith('.')) s = `.${s}`
    if (!/^\.[a-z][a-z0-9]{0,15}$/.test(s)) return null
    return s
  }

  const addSuffix = () => {
    const next = normalizeSuffixInput(suffixDraft)
    if (!next) {
      setSystemdError('Use a suffix like .timer or .socket')
      return
    }
    if (unitSuffixes.includes(next)) {
      setSystemdError(`${next} is already listed`)
      return
    }
    setUnitSuffixes((prev) => [...prev, next])
    setSuffixDraft('')
    setSystemdError(null)
    setSystemdMessage(null)
  }

  const removeSuffix = (suffix: string) => {
    if (unitSuffixes.length <= 1) {
      setSystemdError('Keep at least one unit ending')
      return
    }
    setUnitSuffixes((prev) => prev.filter((s) => s !== suffix))
    setSystemdError(null)
    setSystemdMessage(null)
  }

  const onSystemdSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setSystemdError(null)
    setSystemdMessage(null)
    if (unitSuffixes.length === 0) {
      setSystemdError('Keep at least one unit ending')
      return
    }
    setSavingSystemd(true)
    try {
      const saved = await saveSettings({ systemd: { unitSuffixes } })
      setUnitSuffixes(saved.systemd.unitSuffixes)
      setSystemdMessage('Systemd unit endings saved.')
    } catch (err) {
      setSystemdError(err instanceof Error ? err.message : 'Failed to save systemd settings')
    } finally {
      setSavingSystemd(false)
    }
  }

  const onAccountSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setAccountError(null)
    setAccountMessage(null)

    if (newPassword && newPassword !== confirmPassword) {
      setAccountError('New passwords do not match')
      return
    }

    setSavingAccount(true)
    try {
      const result = await updateAccount({
        currentPassword,
        username: adminUsername.trim(),
        ...(newPassword ? { newPassword, confirmPassword } : {}),
      })
      setSession({
        username: result.username,
        isAdmin: result.isAdmin,
        permissions: result.permissions,
      })
      setAdminUsername(result.username || '')
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setAccountMessage('Admin account updated.')
      await refreshUsers()
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : 'Failed to update account')
    } finally {
      setSavingAccount(false)
    }
  }

  const togglePerm = (
    perms: UserPermissions,
    key: keyof UserPermissions,
    setter: (next: UserPermissions) => void,
  ) => {
    setter({ ...perms, [key]: !perms[key] })
  }

  const onCreateUser = async (e: FormEvent) => {
    e.preventDefault()
    setUsersError(null)
    setUsersMessage(null)
    if (newUserPassword !== newUserConfirm) {
      setUsersError('Passwords do not match')
      return
    }
    setCreatingUser(true)
    try {
      await createUser({
        username: newUserName.trim(),
        password: newUserPassword,
        confirmPassword: newUserConfirm,
        permissions: newUserPerms,
      })
      setNewUserName('')
      setNewUserPassword('')
      setNewUserConfirm('')
      setNewUserPerms({ ...DEFAULT_PERMISSIONS })
      setUsersMessage('Account created.')
      await refreshUsers()
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'Failed to create account')
    } finally {
      setCreatingUser(false)
    }
  }

  const startEditUser = (user: LookoutUser) => {
    setEditingUserId(user.id)
    setEditPerms({ ...user.permissions })
    setResetPassword('')
    setResetConfirm('')
    setUsersMessage(null)
    setUsersError(null)
  }

  const onSaveUser = async (userId: string) => {
    setUsersError(null)
    setUsersMessage(null)
    if (resetPassword && resetPassword !== resetConfirm) {
      setUsersError('Passwords do not match')
      return
    }
    setSavingUserId(userId)
    try {
      await updateUser(userId, {
        permissions: editPerms,
        ...(resetPassword ? { password: resetPassword, confirmPassword: resetConfirm } : {}),
      })
      setEditingUserId(null)
      setResetPassword('')
      setResetConfirm('')
      setUsersMessage('Account updated.')
      await refreshUsers()
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'Failed to update account')
    } finally {
      setSavingUserId(null)
    }
  }

  const onDeleteUser = async (user: LookoutUser) => {
    if (!confirm(`Delete account "${user.username}"?`)) return
    setUsersError(null)
    setUsersMessage(null)
    setSavingUserId(user.id)
    try {
      await deleteUser(user.id)
      if (editingUserId === user.id) setEditingUserId(null)
      setUsersMessage('Account deleted.')
      await refreshUsers()
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'Failed to delete account')
    } finally {
      setSavingUserId(null)
    }
  }

  const renderPermGrid = (
    perms: UserPermissions,
    onToggle: (key: keyof UserPermissions) => void,
    disabled = false,
  ) => (
    <div className="perm-grid">
      {['Sections', 'Actions', 'Host'].map((group) => (
        <div key={group} className="perm-group">
          <p className="perm-group-label">{group}</p>
          {PERMISSION_LABELS.filter((item) => item.group === group).map((item) => (
            <label key={item.key} className="perm-check">
              <input
                type="checkbox"
                checked={perms[item.key]}
                disabled={disabled}
                onChange={() => onToggle(item.key)}
              />
              <span>{item.label}</span>
            </label>
          ))}
        </div>
      ))}
    </div>
  )

  if (loading) {
    return (
      <main className="main">
        <p className="empty">Loading settings…</p>
      </main>
    )
  }

  return (
    <main className="main">
      <div className="settings">
        <header className="settings-header">
          <h1>Settings</h1>
          <p>Global configuration for LOOKOUT.</p>
        </header>

        {error && (
          <div className="banner error" role="alert">
            {error}
            <button type="button" onClick={() => setError(null)} aria-label="Dismiss">
              ×
            </button>
          </div>
        )}
        {message && (
          <div className="banner success" role="status">
            {message}
          </div>
        )}

        {appearanceError && (
          <div className="banner error" role="alert">
            {appearanceError}
            <button type="button" onClick={() => setAppearanceError(null)} aria-label="Dismiss">
              ×
            </button>
          </div>
        )}
        {appearanceMessage && (
          <div className="banner success" role="status">
            {appearanceMessage}
          </div>
        )}

        <form className="settings-card" onSubmit={onAppearanceSubmit}>
          <div className="settings-card-head">
            <h2>Appearance</h2>
            <p>Theme mode and accent color for the interface.</p>
          </div>

          <div className="settings-grid">
            <label className="field field-theme">
              Theme
              <div className="theme-row">
                <ThemeToggle dark={dark} onChange={onDarkChange} />
              </div>
            </label>

            <label className="field field-accent">
              Accent color
              <div className="accent-row">
                <input
                  type="color"
                  className="accent-swatch"
                  value={normalizeHex(accentColor) || DEFAULT_ACCENT}
                  onChange={(e) => {
                    setAccentColor(e.target.value)
                    applyAccentColor(e.target.value)
                    setAppearanceMessage(null)
                  }}
                  aria-label="Pick accent color"
                />
                <input
                  value={accentColor}
                  onChange={(e) => {
                    setAccentColor(e.target.value)
                    const normalized = normalizeHex(e.target.value)
                    if (normalized) applyAccentColor(normalized)
                    setAppearanceMessage(null)
                  }}
                  placeholder="#ff7800"
                  spellCheck={false}
                  autoComplete="off"
                  required
                />
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setAccentColor(DEFAULT_ACCENT)
                    applyAccentColor(DEFAULT_ACCENT)
                    setAppearanceMessage(null)
                  }}
                >
                  Reset
                </button>
              </div>
            </label>
          </div>

          <div className="settings-actions">
            <button type="submit" className="btn btn-start" disabled={savingAppearance}>
              {savingAppearance ? 'Saving…' : 'Save appearance'}
            </button>
          </div>
        </form>

        {featuresError && (
          <div className="banner error" role="alert">
            {featuresError}
            <button type="button" onClick={() => setFeaturesError(null)} aria-label="Dismiss">
              ×
            </button>
          </div>
        )}
        {featuresMessage && (
          <div className="banner success" role="status">
            {featuresMessage}
          </div>
        )}

        <form className="settings-card" onSubmit={onFeaturesSubmit}>
          <div className="settings-card-head">
            <h2>Terminal</h2>
            <p>
              Optional host shell tab. Off by default. When enabled, users with the Host terminal
              permission (admins always have it) see Terminal between Management and Settings.
            </p>
          </div>

          <div className="perm-grid">
            <label className="perm-check">
              <input
                type="checkbox"
                checked={terminalEnabled}
                onChange={(e) => {
                  setTerminalEnabled(e.target.checked)
                  setFeaturesMessage(null)
                  setFeaturesError(null)
                }}
              />
              <span>
                Enable Terminal tab
                {features.terminal === terminalEnabled ? '' : ' (unsaved)'}
              </span>
            </label>
          </div>

          <div className="settings-actions">
            <button type="submit" className="btn btn-start" disabled={savingFeatures}>
              {savingFeatures ? 'Saving…' : 'Save Terminal setting'}
            </button>
          </div>
        </form>

        {systemdError && (
          <div className="banner error" role="alert">
            {systemdError}
            <button type="button" onClick={() => setSystemdError(null)} aria-label="Dismiss">
              ×
            </button>
          </div>
        )}
        {systemdMessage && (
          <div className="banner success" role="status">
            {systemdMessage}
          </div>
        )}

        <form className="settings-card" onSubmit={onSystemdSubmit}>
          <div className="settings-card-head">
            <h2>Systemd unit endings</h2>
            <p>
              Control which unit types appear in Add existing service (e.g. <code>.service</code>,{' '}
              <code>.timer</code>, <code>.socket</code>).
            </p>
          </div>

          <div className="suffix-list" aria-label="Configured unit endings">
            {unitSuffixes.map((suffix) => (
              <span key={suffix} className="suffix-chip">
                <code>{suffix}</code>
                <button
                  type="button"
                  className="suffix-chip-remove"
                  onClick={() => removeSuffix(suffix)}
                  aria-label={`Remove ${suffix}`}
                  disabled={savingSystemd || unitSuffixes.length <= 1}
                >
                  ×
                </button>
              </span>
            ))}
          </div>

          <div className="suffix-add-row">
            <label className="field field-wide">
              Add ending
              <div className="accent-row">
                <input
                  value={suffixDraft}
                  onChange={(e) => {
                    setSuffixDraft(e.target.value)
                    setSystemdError(null)
                    setSystemdMessage(null)
                  }}
                  placeholder=".timer"
                  spellCheck={false}
                  autoComplete="off"
                  disabled={savingSystemd}
                />
                <button type="button" className="btn" onClick={addSuffix} disabled={savingSystemd}>
                  Add
                </button>
              </div>
            </label>
          </div>

          <div className="settings-actions">
            <button type="submit" className="btn btn-start" disabled={savingSystemd}>
              {savingSystemd ? 'Saving…' : 'Save unit endings'}
            </button>
          </div>
        </form>

        <form className="settings-card" onSubmit={onSubmit}>
          <div className="settings-card-head">
            <h2>SSH server</h2>
            <p>Connection details for the remote host this GUI manages.</p>
          </div>

          <div className="settings-grid">
            <label className="field">
              Host
              <input
                value={ssh.host}
                onChange={(e) => update('host', e.target.value)}
                placeholder="example.com or 192.168.1.10"
                autoComplete="off"
                required
              />
            </label>

            <label className="field field-sm">
              Port
              <input
                type="number"
                min={1}
                max={65535}
                value={ssh.port}
                onChange={(e) => update('port', Number(e.target.value) || 22)}
                required
              />
            </label>

            <label className="field">
              Username
              <input
                value={ssh.username}
                onChange={(e) => update('username', e.target.value)}
                placeholder="root"
                autoComplete="username"
                required
              />
            </label>

            <label className="field">
              Auth method
              <select
                value={ssh.authMethod}
                onChange={(e) => update('authMethod', e.target.value as SshAuthMethod)}
              >
                <option value="privateKey">Private key</option>
                <option value="password">Password</option>
              </select>
            </label>
          </div>

          {ssh.authMethod === 'privateKey' ? (
            <div className="settings-grid">
              <label className="field field-wide">
                Private key path
                <input
                  value={ssh.privateKeyPath}
                  onChange={(e) => update('privateKeyPath', e.target.value)}
                  placeholder="/home/user/.ssh/id_ed25519"
                  autoComplete="off"
                />
              </label>
              <label className="field">
                Key passphrase
                <input
                  type="password"
                  value={passphrase}
                  onChange={(e) => {
                    setPassphrase(e.target.value)
                    setClearPassphrase(false)
                  }}
                  placeholder={ssh.hasPassphrase ? '•••••••• (saved)' : 'Optional'}
                  autoComplete="new-password"
                />
              </label>
              {ssh.hasPassphrase && (
                <label className="field field-check">
                  <input
                    type="checkbox"
                    checked={clearPassphrase}
                    onChange={(e) => {
                      setClearPassphrase(e.target.checked)
                      if (e.target.checked) setPassphrase('')
                    }}
                  />
                  Clear saved passphrase
                </label>
              )}
            </div>
          ) : (
            <div className="settings-grid">
              <label className="field">
                Password
                <input
                  type="password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value)
                    setClearPassword(false)
                  }}
                  placeholder={ssh.hasPassword ? '•••••••• (saved)' : 'SSH password'}
                  autoComplete="new-password"
                />
              </label>
              {ssh.hasPassword && (
                <label className="field field-check">
                  <input
                    type="checkbox"
                    checked={clearPassword}
                    onChange={(e) => {
                      setClearPassword(e.target.checked)
                      if (e.target.checked) setPassword('')
                    }}
                  />
                  Clear saved password
                </label>
              )}
            </div>
          )}

          <div className="settings-actions">
            <button type="submit" className="btn btn-start" disabled={saving}>
              {saving ? 'Saving…' : 'Save SSH settings'}
            </button>
          </div>
        </form>

        {usersError && (
          <div className="banner error" role="alert">
            {usersError}
            <button type="button" onClick={() => setUsersError(null)} aria-label="Dismiss">
              ×
            </button>
          </div>
        )}
        {usersMessage && (
          <div className="banner success" role="status">
            {usersMessage}
          </div>
        )}

        <section className="settings-card">
          <div className="settings-card-head">
            <h2>Accounts</h2>
            <p>Create limited users and set which sections and actions they can use.</p>
          </div>

          <div className="account-list">
            {users.map((user) => (
              <div key={user.id} className="account-row">
                <div className="account-row-head">
                  <div>
                    <strong>{user.username}</strong>
                    <span className="account-role">{user.isAdmin ? 'admin' : 'user'}</span>
                  </div>
                  {!user.isAdmin && (
                    <div className="account-row-actions">
                      <button
                        type="button"
                        className="btn"
                        disabled={savingUserId === user.id}
                        onClick={() =>
                          editingUserId === user.id ? setEditingUserId(null) : startEditUser(user)
                        }
                      >
                        {editingUserId === user.id ? 'Cancel' : 'Edit'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger"
                        disabled={savingUserId === user.id}
                        onClick={() => void onDeleteUser(user)}
                      >
                        Delete
                      </button>
                    </div>
                  )}
                </div>
                {user.isAdmin ? (
                  <p className="account-note">Full access. Managed in Admin account below.</p>
                ) : editingUserId === user.id ? (
                  <div className="account-edit">
                    {renderPermGrid(editPerms, (key) => togglePerm(editPerms, key, setEditPerms))}
                    <div className="settings-grid">
                      <label className="field">
                        Reset password
                        <input
                          type="password"
                          value={resetPassword}
                          onChange={(e) => setResetPassword(e.target.value)}
                          minLength={8}
                          maxLength={128}
                          placeholder="Leave blank to keep"
                          autoComplete="new-password"
                        />
                      </label>
                      <label className="field">
                        Confirm password
                        <input
                          type="password"
                          value={resetConfirm}
                          onChange={(e) => setResetConfirm(e.target.value)}
                          minLength={8}
                          maxLength={128}
                          disabled={!resetPassword}
                          autoComplete="new-password"
                        />
                      </label>
                    </div>
                    <div className="settings-actions">
                      <button
                        type="button"
                        className="btn btn-start"
                        disabled={savingUserId === user.id}
                        onClick={() => void onSaveUser(user.id)}
                      >
                        {savingUserId === user.id ? 'Saving…' : 'Save account'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="account-note">
                    {PERMISSION_LABELS.filter((item) => user.permissions[item.key])
                      .map((item) => item.label)
                      .join(' · ') || 'No permissions'}
                  </p>
                )}
              </div>
            ))}
          </div>

          <form className="account-create" onSubmit={onCreateUser}>
            <h3>Add account</h3>
            <div className="settings-grid">
              <label className="field">
                Username
                <input
                  value={newUserName}
                  onChange={(e) => setNewUserName(e.target.value)}
                  minLength={3}
                  maxLength={64}
                  required
                  autoComplete="off"
                />
              </label>
              <label className="field">
                Password
                <input
                  type="password"
                  value={newUserPassword}
                  onChange={(e) => setNewUserPassword(e.target.value)}
                  minLength={8}
                  maxLength={128}
                  required
                  autoComplete="new-password"
                />
              </label>
              <label className="field field-wide">
                Confirm password
                <input
                  type="password"
                  value={newUserConfirm}
                  onChange={(e) => setNewUserConfirm(e.target.value)}
                  minLength={8}
                  maxLength={128}
                  required
                  autoComplete="new-password"
                />
              </label>
            </div>
            {renderPermGrid(newUserPerms, (key) => togglePerm(newUserPerms, key, setNewUserPerms))}
            <div className="settings-actions">
              <button type="submit" className="btn btn-start" disabled={creatingUser}>
                {creatingUser ? 'Creating…' : 'Create account'}
              </button>
            </div>
          </form>
        </section>

        {accountError && (
          <div className="banner error" role="alert">
            {accountError}
            <button type="button" onClick={() => setAccountError(null)} aria-label="Dismiss">
              ×
            </button>
          </div>
        )}
        {accountMessage && (
          <div className="banner success" role="status">
            {accountMessage}
          </div>
        )}

        <form className="settings-card" onSubmit={onAccountSubmit}>
          <div className="settings-card-head">
            <h2>Admin account</h2>
            <p>Change the username or password used to sign in to LOOKOUT.</p>
          </div>

          <div className="settings-grid">
            <label className="field">
              Username
              <input
                value={adminUsername}
                onChange={(e) => {
                  setAdminUsername(e.target.value)
                  setAccountMessage(null)
                }}
                autoComplete="username"
                minLength={3}
                maxLength={64}
                required
              />
            </label>

            <label className="field">
              Current password
              <input
                type="password"
                value={currentPassword}
                onChange={(e) => {
                  setCurrentPassword(e.target.value)
                  setAccountMessage(null)
                }}
                autoComplete="current-password"
                required
              />
            </label>

            <label className="field">
              New password
              <input
                type="password"
                value={newPassword}
                onChange={(e) => {
                  setNewPassword(e.target.value)
                  setAccountMessage(null)
                }}
                autoComplete="new-password"
                minLength={8}
                maxLength={128}
                placeholder="Leave blank to keep current"
              />
            </label>

            <label className="field">
              Confirm new password
              <input
                type="password"
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value)
                  setAccountMessage(null)
                }}
                autoComplete="new-password"
                minLength={8}
                maxLength={128}
                disabled={!newPassword}
              />
            </label>
          </div>

          <div className="settings-actions">
            <button type="submit" className="btn btn-start" disabled={savingAccount}>
              {savingAccount ? 'Saving…' : 'Save account'}
            </button>
          </div>
        </form>
      </div>
    </main>
  )
}
