/**
 * Short-lived result cache shared by every client. Concurrent callers for the
 * same key share one in-flight load; clear() makes the next call reload.
 */
export function createResultCache(ttlMs) {
  const entries = new Map()

  return {
    get(key, load) {
      const hit = entries.get(key)
      if (hit && (hit.pending || Date.now() - hit.at < ttlMs)) return hit.promise
      const entry = { at: 0, pending: true, promise: null }
      entry.promise = (async () => {
        try {
          const value = await load()
          entry.at = Date.now()
          return value
        } catch (err) {
          if (entries.get(key) === entry) entries.delete(key)
          throw err
        } finally {
          entry.pending = false
        }
      })()
      entries.set(key, entry)
      return entry.promise
    },
    clear() {
      entries.clear()
    },
  }
}
