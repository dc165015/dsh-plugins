/**
 * Host half of dsh-session-prewarm.
 *
 * After the host starts, it pre-loads (primes) the `prepared` observation LRU
 * owned by `ctx.sessionQuery` with the most recently used cold sessions, one
 * at a time, so a later click on those sessions does not pay the cold log
 * decode/validate/projection cost again. The lease is released immediately,
 * leaving the entry with refs=0 inside the cache.
 */
export const name = 'session-prewarm'
export const inject = ['sessionQuery']

const DEFAULTS = {
  startupDelayMs: 5000,
  maxSessions: 10,
  pauseBetweenMs: 300,
}

export function apply(ctx, config = {}) {
  const cfg = { ...DEFAULTS, ...(config && typeof config === 'object' ? config : {}) }
  let stopped = false
  const timers = new Set()

  const sleep = (ms) => new Promise((resolve) => {
    if (stopped) return resolve()
    const t = setTimeout(() => {
      timers.delete(t)
      resolve()
    }, ms)
    timers.add(t)
  })

  const stop = () => {
    stopped = true
    for (const t of timers) clearTimeout(t)
    timers.clear()
  }
  ctx.effect(() => stop, 'session-prewarm.stop')

  ctx.effect(() => {
    ;(async () => {
      await sleep(cfg.startupDelayMs)
      if (stopped) return
      let records
      try {
        records = await ctx.sessionQuery.listSessions()
      } catch {
        return
      }
      const candidates = (Array.isArray(records) ? records : [])
        .filter((r) => r && r.header && typeof r.header.id === 'string' && r.live !== true)
        .slice(0, cfg.maxSessions)
      for (const record of candidates) {
        if (stopped) return
        try {
          const lease = await ctx.sessionQuery.observeSession(record.header.id, { projectionMode: 'all' })
          try {
            if (lease && typeof lease[Symbol.dispose] === 'function') lease[Symbol.dispose]()
          } catch {}
        } catch {}
        await sleep(cfg.pauseBetweenMs)
      }
    })()
    return stop
  }, 'session-prewarm.run')
}
