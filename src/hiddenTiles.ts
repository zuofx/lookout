export type HiddenSection = 'pm2' | 'docker' | 'systemd'

const STORAGE_KEY = 'lookout-hidden-tiles'
const LEGACY_STORAGE_KEY = 'pm2-gui-hidden-tiles'

type HiddenStore = Record<HiddenSection, string[]>

function emptyStore(): HiddenStore {
  return { pm2: [], docker: [], systemd: [] }
}

export function readHiddenStore(): HiddenStore {
  try {
    const raw = JSON.parse(
      localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY) || '{}',
    )
    return {
      pm2: Array.isArray(raw.pm2) ? raw.pm2.map(String) : [],
      docker: Array.isArray(raw.docker) ? raw.docker.map(String) : [],
      systemd: Array.isArray(raw.systemd) ? raw.systemd.map(String) : [],
    }
  } catch {
    return emptyStore()
  }
}

export function writeHiddenStore(store: HiddenStore) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(store))
  localStorage.removeItem(LEGACY_STORAGE_KEY)
}

export function hideTile(section: HiddenSection, id: string, store: HiddenStore): HiddenStore {
  const key = String(id)
  const list = store[section]
  if (list.includes(key)) return store
  return { ...store, [section]: [...list, key] }
}

export function unhideTile(section: HiddenSection, id: string, store: HiddenStore): HiddenStore {
  const key = String(id)
  return { ...store, [section]: store[section].filter((item) => item !== key) }
}
