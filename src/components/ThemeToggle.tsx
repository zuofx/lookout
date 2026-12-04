interface Props {
  dark: boolean
  onChange: (dark: boolean) => void
}

export function ThemeToggle({ dark, onChange }: Props) {
  return (
    <label className="theme-toggle">
      <span className="theme-toggle-label">{dark ? 'Dark' : 'Light'}</span>
      <button
        type="button"
        className="theme-switch"
        role="switch"
        aria-checked={dark}
        aria-label="Toggle dark mode"
        onClick={() => onChange(!dark)}
      >
        <span className="theme-switch-thumb" />
      </button>
    </label>
  )
}
