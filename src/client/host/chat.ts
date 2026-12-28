import { sidechatOf } from './sidechat.ts'
import { conversationOf, type ChatPublication } from './chatProjection.ts'
import type { Context, ConversationSnapshot, ObservableSnapshot, SessionBinding, SessionFace, SessionReference, UiConversationLike } from './contracts.ts'

export interface ContextEvent {
  type: string
  seq: number
  data: { inherited?: boolean; reason?: { kind?: string }; turn?: number | null; commandId?: string; sourceCommandId?: string; source?: { kind?: string }; content?: readonly { type: string; text?: string }[]; message?: { content: readonly { type: string; text?: string }[] }; summary?: readonly { type: string; text?: string }[]; shadowedSeqs?: readonly number[] }
  surfaceOp?: 'append' | { op: 'replace'; startSeq: number; endSeq: number }
}
export interface ContextEventWindow { entries: readonly { event: ContextEvent }[]; hasMore?: boolean }
export function contextEventSource(session: SessionFace | undefined): ObservableSnapshot<ContextEventWindow> | undefined {
  return (session as { eventSource?: ObservableSnapshot<ContextEventWindow> } | undefined)?.eventSource
}

/** A standalone /compact transaction can be newer than turn/end. Fork before
 * its opening lock while it is unfinished; the first-send delta can then carry
 * a checkpoint that commits later. Automatic compaction stays in the busy turn. */
export function unfinishedCompactionCut(session: SessionFace | undefined): number | undefined {
  const entries = contextEventSource(session)?.getSnapshot().entries ?? []
  const last = entries.findLast(({ event }) => event.type === 'compaction/start' || event.type === 'compaction/end')?.event
  if (last?.type !== 'compaction/start' || last.data.turn !== null) return undefined
  // Exclude the correlated command row as well; a frozen command/run without
  // command/done would otherwise look permanently pending in inherited history.
  const command = last.data.sourceCommandId === undefined ? undefined : entries.findLast(({ event }) => event.type === 'command/run' && event.data.commandId === last.data.sourceCommandId)?.event
  return (command?.seq ?? last.seq) - 1
}

/** A started turn can have claimed input without a durable user/message
 * yet. The native fork cancels inherited inbox entries, so wait for that
 * gap to close before choosing its cut. A request header also settles
 * autonomous turns with no human input. Never wait on the model response. */
export async function waitForTurnInput(session: SessionFace | undefined, signal?: AbortSignal): Promise<void> {
  const source = contextEventSource(session)
  if (!source) return
  const opening = () => {
    const { entries } = source.getSnapshot()
    const last = entries.findLast(({ event }) => event.type === 'turn/start' || event.type === 'turn/end'
      || event.type === 'request/header' || event.type === 'assistant/message'
      || (event.type === 'user/message' && event.data.source?.kind === 'user'))
    return last?.event.type === 'turn/start'
  }
  if (!opening()) return
  await new Promise<void>((resolve, reject) => {
    const finish = (error?: Error) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      off()
      if (error) reject(error)
      else resolve()
    }
    const abort = () => finish(new DOMException('side chat fork aborted', 'AbortError'))
    const check = () => { if (!opening()) finish() }
    const timer = setTimeout(() => finish(new Error('主线输入尚未就绪，请重新打开侧聊')), 15_000)
    const off = source.subscribe(check)
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
    else check()
  })
}

// The specialized RPC cannot request a cut before an unfinished /compact.
// The official controller still indexes any used origin=side child. Use the
// precise-cut API only when we can rule out inherited task state. Otherwise
// let the transaction settle and use the controller's task cleanup.
export async function sidechatCut(session: SessionFace | undefined, signal?: AbortSignal): Promise<number | undefined> {
  const cut = unfinishedCompactionCut(session)
  const source = contextEventSource(session)
  if (cut === undefined || !source) return undefined
  const window = source.getSnapshot()
  if (!window.hasMore && !window.entries.some(({ event }) => event.seq <= cut
    && ['todo/write', 'plan/mode', 'goal/change'].includes(event.type))) return cut
  await new Promise<void>((resolve, reject) => {
    const done = () => {
      off()
      signal?.removeEventListener('abort', abort)
    }
    const abort = () => { done(); reject(new DOMException('side chat fork aborted', 'AbortError')) }
    const off = source.subscribe(() => {
      if (unfinishedCompactionCut(session) === undefined) { done(); resolve() }
    })
    if (signal?.aborted) abort()
    else signal?.addEventListener('abort', abort, { once: true })
  })
  return undefined
}

/** Restore also appends end-seed, but only inherited=true records a fork cut.
 * A saved copy resolves the cut before its original first-send snapshot. */
export function inheritedBoundaryOf(entries: readonly { event: { type: string; seq: number; data?: { inherited?: boolean } } }[], beforeSeq = Infinity): number | undefined {
  const seed = entries.findLast(({ event }) => event.type === 'session/end-seed' && event.data?.inherited === true && event.seq < beforeSeq)
  return seed === undefined ? undefined : seed.event.seq - 1
}

/** The loaded window can lack the inherited marker; undefined means pending. */
export function inheritedBoundarySource(session: SessionFace | undefined): ObservableSnapshot<number | undefined> | undefined {
  const source = contextEventSource(session)
  return source && {
    subscribe: notify => source.subscribe(notify),
    getSnapshot: () => inheritedBoundaryOf(source.getSnapshot().entries),
  }
}

/** Wait for the host's single-page pull before requesting a jump. loadThrough
 * deliberately returns early while loadOlder owns the paging flag. */
async function waitForHistoryPage(session: SessionFace): Promise<void> {
  if (!session.getSnapshot().loadingOlder) return
  await new Promise<void>(resolve => {
    const off = session.subscribe(() => { if (!session.getSnapshot().loadingOlder) { off(); resolve() } })
    if (!session.getSnapshot().loadingOlder) { off(); resolve() }
  })
}

/** Reuse the native contiguous window, but verify coverage: the host swallows
 * page failures and a resolved loadThrough alone does not establish success. */
export async function loadInheritedContext(session: SessionFace | undefined, boundarySeq: number | undefined): Promise<void> {
  if (boundarySeq === undefined) return
  const reader = session as (SessionFace & { open?: () => Promise<void>; loadThrough?: (seq: number) => Promise<void> }) | undefined
  const source = contextEventSource(session)
  if (!reader || !source) throw new Error('上下文尚未就绪，请稍后重试')
  await reader.open?.()
  const target = Math.max(0, boundarySeq)
  while (true) {
    await waitForHistoryPage(reader)
    const before = source.getSnapshot()
    const first = before.entries[0]?.event.seq ?? Infinity
    if (!before.hasMore || first <= target) return
    if (!reader.loadThrough) throw new Error('宿主无法补载上下文')
    await reader.loadThrough(target)
    await waitForHistoryPage(reader)
    const after = source.getSnapshot()
    if (after.hasMore && (after.entries[0]?.event.seq ?? Infinity) >= first) throw new Error('上下文加载未完成，内容已保留，请重新尝试')
  }
}

/** A legacy saved boundary can point into the child's own messages. Locate
 * the last durable seed marker independently of that unverified number. */
export async function loadForkBoundary(session: SessionFace | undefined): Promise<number> {
  await loadInheritedContext(session, Infinity)
  const source = contextEventSource(session)!
  while (true) {
    const boundary = inheritedBoundarySource(session)?.getSnapshot()
    if (boundary !== undefined) return boundary
    const window = source.getSnapshot()
    if (!window.hasMore) throw new Error('未找到侧聊的继承边界')
    await loadInheritedContext(session, (window.entries[0]?.event.seq ?? 1) - 1)
  }
}

type SessionStatusSnapshot = ReadonlyMap<string, { running?: boolean; pendingInteraction?: unknown }>
type SessionStatusSource = ObservableSnapshot<SessionStatusSnapshot>
const sessionStatusSources = new WeakMap<Context, SessionStatusSource>()
const EMPTY_SESSION_STATUS: SessionStatusSnapshot = new Map()

export function registerSessionStatusSource(ctx: Context): void {
  const listeners = new Set<() => void>()
  let legacy: SessionStatusSource | undefined
  let dedicated: SessionStatusSource | undefined
  let current: SessionStatusSource | undefined
  let unsubscribe: (() => void) | undefined
  const notify = () => { for (const listener of [...listeners]) listener() }
  const refresh = () => {
    const next = dedicated ?? legacy
    if (next === current) return
    unsubscribe?.()
    current = next
    unsubscribe = next?.subscribe(notify)
    notify()
  }
  ctx.effect(() => {
    sessionStatusSources.set(ctx, {
      getSnapshot: () => current?.getSnapshot() ?? EMPTY_SESSION_STATUS,
      subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
    })
    return () => {
      sessionStatusSources.delete(ctx)
      legacy = dedicated = current = undefined
      unsubscribe?.()
      unsubscribe = undefined
      listeners.clear()
    }
  }, 'dsh-sidenote: session status')
  ctx.inject(['uiSession'], injected => {
    try { legacy = (injected.get('uiSession') as { sessionStatus?: SessionStatusSource } | undefined)?.sessionStatus }
    catch { legacy = undefined }
    refresh()
    return () => { legacy = undefined; refresh() }
  })
  ctx.inject(['uiSession.sessionStatus'], injected => {
    dedicated = injected.get('uiSession.sessionStatus') as SessionStatusSource | undefined
    refresh()
    return () => { dedicated = undefined; refresh() }
  })
}

export function sessionStatusSource(ctx: Context): SessionStatusSource | undefined {
  return sessionStatusSources.get(ctx)
}

/** Durable conversation content; local submission echoes are never part of this face. */
export interface ChatSource {
  subscribe(fn: () => void): () => void
  getLegacy(): ConversationSnapshot | null
  getLastTurnEnd?(): { seq: number; reason: string } | undefined
  getCompletedReplySeqs?(): readonly number[]
}

export interface ChatReplySnapshot extends ChatPublication {
  legacy?: ConversationSnapshot
  timeline: { turnOrder: readonly number[]; turns: ReadonlyMap<number, { end?: { data: { reason: { kind: string } } } }> }
  locations: { getTurn(turn: number): readonly string[] }
  nodes: { get(key: string): { kind: string; data: { status?: string; finalNode?: { seq: number }; blocks?: readonly { kind: string; text?: string }[] } } | undefined }
}

export function completedReplySeqsOf(state: ChatReplySnapshot): number[] {
  const result: number[] = []
  for (const turn of state.timeline.turnOrder) {
    if (state.timeline.turns.get(turn)?.end?.data.reason.kind !== 'completed') continue
    for (const key of [...state.locations.getTurn(turn)].reverse()) {
      const node = state.nodes.get(key)
      if (node?.kind !== 'assistant-step') continue
      const data = node.data
      if (data.status === 'settled' && data.finalNode && data.blocks?.some(block => block.kind === 'text' && block.text?.trim()) && !data.blocks.some(block => block.kind === 'tool-call')) result.push(data.finalNode.seq)
      break
    }
  }
  return result
}

export function chatSourceOf(ctx: Context, binding: SessionBinding | undefined): ChatSource | undefined {
  const session = binding?.session
  if (session === undefined) return undefined
  try {
    const ui = ctx.get('uiConversation') as UiConversationLike | undefined
    const target = ui?.binding?.(binding)?.target?.('chat')
    if (typeof target?.getSnapshot === 'function' && typeof target.subscribe === 'function') {
      return {
        subscribe: fn => target.subscribe(fn),
        getLegacy: () => conversationOf(target.getSnapshot() as ChatPublication | undefined, session.sessionId),
        getCompletedReplySeqs: () => {
          const state = target.getSnapshot() as ChatReplySnapshot | undefined
          return state ? completedReplySeqsOf(state) : []
        },
        getLastTurnEnd: () => {
          const state = target.getSnapshot() as { timeline?: { turnOrder: readonly number[]; turns: ReadonlyMap<number, { end?: { seq: number; data: { reason: { kind: string } } } }> } }
          const timeline = state?.timeline
          if (!timeline) return undefined
          for (let index = timeline.turnOrder.length - 1; index >= 0; index--) {
            const end = timeline.turns.get(timeline.turnOrder[index]!)?.end
            if (end) return { seq: end.seq, reason: end.data.reason.kind }
          }
          return undefined
        },
      }
    }
  } catch { /* Older hosts keep durable nodes on Session itself. */ }
  const snap = session.getSnapshot()
  return Array.isArray(snap?.nodes)
    ? { subscribe: fn => session.subscribe(fn), getLegacy: () => session.getSnapshot() }
    : undefined
}

/** Retain the exact target generation on hosts that expose session ownership. */
export function retainSession(ctx: Context, sessionId: string, signal?: AbortSignal): SessionReference | undefined {
  return ctx.sessions.retain?.(sessionId, { source: 'dsh-sidenote', ...(sidechatOf(ctx) ? { facets: { conversation: true } } : {}), ...(signal === undefined ? {} : { signal }) })
}
