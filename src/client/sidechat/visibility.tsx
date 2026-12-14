import type { Context } from '../host/contracts.ts'
import { registerSessionListFilter } from '../host/sessionList.tsx'
import { sidechatOf } from '../host/sidechat.ts'
import { sessionVisibilityOf } from '../host/sessionVisibility.ts'
import { storedSideChatMetas } from './metaStore.ts'
import { allClosedSideChats } from './recentClosed.ts'

/** Run before orphan-meta cleanup so previous live/closed children can migrate. */
export function registerSideSessionVisibility(ctx: Context): void {
  const visibility = sessionVisibilityOf(ctx)
  // Only the pre-0.3 browser list needs our filter. Native children already
  // carry a durable origin and must never enter a new local deny list.
  if (sidechatOf(ctx)) {
    if (!visibility.getSnapshot().hidden.size) return
  } else {
    const ids = [...storedSideChatMetas(), ...allClosedSideChats()].flatMap(record => record.childId ? [record.childId] : [])
    visibility.hide(...ids)
  }
  ctx.effect(() => visibility.watch(), 'dsh-sidenote: side session visibility')
  registerSessionListFilter(ctx, visibility)
}
