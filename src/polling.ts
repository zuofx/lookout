import { useEffect, useRef } from 'react'

/**
 * Calls `tick` every `intervalMs` after the previous call settles, so slow
 * requests never overlap. Paused while the tab is hidden; runs again as soon
 * as it becomes visible.
 */
export function usePolling(tick: () => unknown, intervalMs: number, immediate = true) {
  const tickRef = useRef(tick)
  useEffect(() => {
    tickRef.current = tick
  })

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let running = false
    let stopped = false

    const schedule = () => {
      clearTimeout(timer)
      if (!stopped && document.visibilityState === 'visible') {
        timer = setTimeout(run, intervalMs)
      }
    }

    const run = async () => {
      if (stopped || running) return
      running = true
      try {
        await tickRef.current()
      } finally {
        running = false
        schedule()
      }
    }

    const onVisibility = () => {
      if (document.visibilityState !== 'visible') {
        clearTimeout(timer)
      } else if (!running) {
        clearTimeout(timer)
        void run()
      }
    }

    if (immediate && document.visibilityState === 'visible') void run()
    else schedule()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stopped = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [intervalMs, immediate])
}

/**
 * Returns `next`, but keeps the previous object for every item whose data is
 * unchanged (and `prev` itself when nothing changed), so memoized rows skip
 * re-rendering.
 */
export function reuseUnchanged<T>(prev: T[], next: T[], key: (item: T) => string): T[] {
  const byKey = new Map(prev.map((item) => [key(item), item]))
  let same = prev.length === next.length
  const merged = next.map((item, i) => {
    const old = byKey.get(key(item))
    if (old !== undefined && JSON.stringify(old) === JSON.stringify(item)) {
      if (prev[i] !== old) same = false
      return old
    }
    same = false
    return item
  })
  return same ? prev : merged
}
