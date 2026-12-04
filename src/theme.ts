export const DEFAULT_ACCENT = '#ff7800'
export const ACCENT_STORAGE_KEY = 'lookout-accent'
const LEGACY_ACCENT_STORAGE_KEY = 'pm2-gui-accent'

export function normalizeHex(input: string): string | null {
  const raw = input.trim().replace(/^#/, '')
  if (!/^[0-9a-fA-F]{6}$/.test(raw) && !/^[0-9a-fA-F]{3}$/.test(raw)) return null
  const hex =
    raw.length === 3
      ? raw
          .split('')
          .map((c) => c + c)
          .join('')
      : raw
  return `#${hex.toLowerCase()}`
}

function hexToRgb(hex: string) {
  const h = hex.replace('#', '')
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
  }
}

function rgbToHex(r: number, g: number, b: number) {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)))
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
  )
}

function mix(hex: string, other: string, amount: number) {
  const a = hexToRgb(hex)
  const b = hexToRgb(other)
  return rgbToHex(
    a.r + (b.r - a.r) * amount,
    a.g + (b.g - a.g) * amount,
    a.b + (b.b - a.b) * amount,
  )
}

function rgba(hex: string, alpha: number) {
  const { r, g, b } = hexToRgb(hex)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

export function applyAccentColor(input: string) {
  const hex = normalizeHex(input) || DEFAULT_ACCENT
  const root = document.documentElement
  const dark = root.dataset.theme === 'dark'
  const deep = mix(hex, '#141414', 0.45)
  const soft = dark ? rgba(hex, 0.16) : mix(hex, '#ffffff', 0.82)
  const online = dark ? mix(hex, '#ffffff', 0.18) : mix(hex, '#000000', 0.08)

  root.style.setProperty('--accent', hex)
  root.style.setProperty('--accent-soft', soft)
  root.style.setProperty('--accent-deep', deep)
  root.style.setProperty('--online', online)
  root.style.setProperty('--atmosphere-a', rgba(hex, dark ? 0.14 : 0.18))
  root.style.setProperty('--switch-track-on', hex)
  root.style.setProperty('--focus-ring', rgba(hex, 0.35))
  root.style.setProperty('--brand-shadow', rgba(hex, 0.35))
  root.style.setProperty('--btop-cpu', mix(hex, '#ffffff', dark ? 0.25 : 0.1))
  root.style.setProperty('--btop-title-color', mix(hex, '#ffffff', dark ? 0.25 : 0.1))
  root.style.setProperty('--btop-border', rgba(hex, dark ? 0.28 : 0.32))
  root.style.setProperty('--btop-disk', mix(hex, '#ffffff', dark ? 0.2 : 0.05))

  localStorage.setItem(ACCENT_STORAGE_KEY, hex)
  localStorage.removeItem(LEGACY_ACCENT_STORAGE_KEY)
  return hex
}

export function readStoredAccent() {
  const raw =
    localStorage.getItem(ACCENT_STORAGE_KEY) || localStorage.getItem(LEGACY_ACCENT_STORAGE_KEY) || ''
  return normalizeHex(raw) || DEFAULT_ACCENT
}
