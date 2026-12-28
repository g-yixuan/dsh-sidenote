import type { Context, ObservableSnapshot, SessionListSnapshot } from './contracts.ts'

const sources = new WeakMap<Context, ObservableSnapshot<SessionListSnapshot>>()

/** React can recheck an external store after Cordis invalidates the owning
 * fiber and before passive cleanup. Keep the last immutable snapshot then,
 * and never catch failures on a live generation. */
export function sessionListOf(ctx: Context): ObservableSnapshot<SessionListSnapshot> {
  const existing = sources.get(ctx)
  if (existing) return existing
  const fiber = ctx.fiber
  const uid = fiber?.uid
  const active = () => uid !== null && fiber?.uid === uid
  let last: SessionListSnapshot = {}
  const source = {
    getSnapshot() {
      if (active()) last = ctx.sessions.list.getSnapshot()
      return last
    },
    subscribe(notify: () => void) {
      if (!active()) return () => {}
      return ctx.sessions.list.subscribe(() => { if (active()) notify() })
    },
  }
  sources.set(ctx, source)
  return source
}
