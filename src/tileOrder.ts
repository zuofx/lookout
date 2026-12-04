export type OrderSection = 'pm2' | 'docker' | 'systemd'

const STORAGE_KEY = 'lookout-tile-order'

type OrderStore = Record<OrderSection, string[]>

function emptyStore(): OrderStore {
  return { pm2: [], docker: [], systemd: [] }
}

export function readOrderStore(): OrderStore {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')
    return {
      pm2: Array.isArray(raw.pm2) ? raw.pm2.map(String) : [],
      docker: Array.isArray(raw.docker) ? raw.docker.map(String) : [],
      systemd: Array.isArray(raw.systemd) ? raw.systemd.map(String) : [],
    }
  } catch {
    return emptyStore()
  }
}

export function writeOrderStore(store: OrderStore) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(store))
}

/** Keep saved order, append any new ids at the end. */
export function normalizeOrder(order: string[], ids: string[]): string[] {
  const seen = new Set<string>()
  const next: string[] = []
  for (const id of order) {
    if (!ids.includes(id) || seen.has(id)) continue
    seen.add(id)
    next.push(id)
  }
  for (const id of ids) {
    if (seen.has(id)) continue
    seen.add(id)
    next.push(id)
  }
  return next
}

export function sortByOrder<T>(items: T[], order: string[], getId: (item: T) => string): T[] {
  const ids = items.map(getId)
  const normalized = normalizeOrder(order, ids)
  const rank = new Map(normalized.map((id, i) => [id, i]))
  return [...items].sort((a, b) => (rank.get(getId(a)) ?? 0) - (rank.get(getId(b)) ?? 0))
}

/** Move fromId before/after toId within the visible list; merge back into full section order. */
export function moveInVisibleOrder(
  order: string[],
  visibleIds: string[],
  fromId: string,
  toId: string,
): string[] {
  if (fromId === toId) return order

  // Keep non-visible (e.g. hidden) ids in place; only reorder the visible subset.
  const base = normalizeOrder(order, [...order, ...visibleIds])
  const visibleSet = new Set(visibleIds)
  const visible = base.filter((id) => visibleSet.has(id))

  const from = visible.indexOf(fromId)
  const to = visible.indexOf(toId)
  if (from < 0 || to < 0) return base

  const nextVisible = [...visible]
  const [item] = nextVisible.splice(from, 1)
  nextVisible.splice(to, 0, item)

  let i = 0
  return base.map((id) => (visibleSet.has(id) ? nextVisible[i++] : id))
}
