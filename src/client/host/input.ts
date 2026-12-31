import type { Context, ConversationService, SessionInput } from './contracts.ts'

export type CapabilityState = 'available' | 'unready' | 'unknown' | 'unavailable'
export type InputReason = 'ready' | 'waitSession' | 'waitService' | 'waitInput' | 'unsupported' | 'readFailed'
export interface InputProbe { state: CapabilityState; reason: InputReason; path: string; input?: SessionInput }

/** One resolver for both composers; scope fixes the recipient before any async work. */
export function resolveInput(ctx: Context, sessionId: string): SessionInput | undefined {
  return probeInput(ctx, sessionId).input
}

/** The captured source session owns the quote, even if another pane has focus. */
export function insertNativeQuote(ctx: Context, sessionId: string, text: string): boolean {
  try { return resolveInput(ctx, sessionId)?.insertQuote?.(text) ?? false }
  catch { return false }
}

/** Shape and real state read share the exact resolver used by both composers. */
export function probeInput(ctx: Context, sessionId: string): InputProbe {
  const path = 'sessions.scope → conversation.input.for'
  try {
    if (sessionId === '') return { state: 'unready', reason: 'waitSession', path }
    const scope = ctx.sessions.scope(sessionId)
    if (scope === undefined) return { state: 'unready', reason: 'waitSession', path }
    const service = ctx.get('conversation') as ConversationService | undefined
    if (service == null) return { state: 'unready', reason: 'waitService', path }
    if (typeof service.input?.for !== 'function') return { state: 'unavailable', reason: 'unsupported', path }
    const input = service?.input.for(scope)
    if (input === undefined || input === null) return { state: 'unready', reason: 'waitInput', path }
    if (typeof input?.setDraft !== 'function' || typeof input.submit !== 'function'
      || typeof input.state?.getSnapshot !== 'function' || typeof input.state.subscribe !== 'function') return { state: 'unavailable', reason: 'unsupported', path }
    if (typeof input.state.getSnapshot()?.draft !== 'string') return { state: 'unavailable', reason: 'unsupported', path }
    return { state: 'available', reason: 'ready', path, input }
  } catch {
    return { state: 'unknown', reason: 'readFailed', path }
  }
}

export function readInputDraft(input: SessionInput): string {
  const draft = input.state.getSnapshot().draft
  return typeof draft === 'string' ? draft : ''
}

export function inputAttachmentIds(input: SessionInput): readonly string[] {
  const state = input.state.getSnapshot()
  return state.attachmentIds ?? state.imageIds ?? []
}

/** shortcut: rich drafts stay in their original session until the host provides
 * a public transfer verb preserving reference nodes and attachment ownership. */
export function canTransferDraft(input: SessionInput): boolean {
  const state = input.state.getSnapshot()
  const document = (input as SessionInput & { draftSnapshot?: { quotes?: readonly unknown[] } }).draftSnapshot
  return state.phase === 'plain' && inputAttachmentIds(input).length === 0
    && !state.occurrences?.length && !document?.quotes?.length
}

export function addInputAttachments(input: SessionInput, ids: readonly string[]): boolean {
  if (typeof input.addAttachments === 'function') return input.addAttachments(ids)
  return input.addImages?.(ids) ?? false
}

export function removeInputAttachment(input: SessionInput, id: string): void {
  if (typeof input.removeAttachment === 'function') { input.removeAttachment(id); return }
  input.removeImage?.(id)
}

/** setDraft on Lexical hosts rebuilds plain paragraphs and loses reference nodes.
 * The scoped insertText application verb keeps those nodes and uses revision CAS. */
export function prependInputText(input: SessionInput, prefix: string): boolean {
  if (prefix === '') return true
  const state = input.state.getSnapshot()
  const draft = state.draft
  if (state.phase !== 'plain') return false
  if (typeof input.insertText === 'function' && typeof state.draftRev === 'number') {
    const applied = input.insertText(prefix, { start: 0, end: 0, draftRev: state.draftRev })
    return applied && readInputDraft(input) === prefix + draft
  }
  // Only a plain draft can safely use the old facade's replacement verb.
  if ((state.occurrences?.length ?? 0) > 0) return false
  input.setDraft(prefix + draft)
  return readInputDraft(input) === prefix + draft
}

/** Remove only this transaction's prefix; never overwrite subsequent user text. */
export function stripInputPrefix(input: SessionInput, prefix: string): boolean {
  if (prefix === '') return true
  const state = input.state.getSnapshot()
  if (!state.draft.startsWith(prefix) || state.phase !== 'plain') return false
  if (typeof input.insertText === 'function' && typeof state.draftRev === 'number') {
    return input.insertText('', { start: 0, end: prefix.length, draftRev: state.draftRev })
  }
  if ((state.occurrences?.length ?? 0) > 0) return false
  input.setDraft(state.draft.slice(prefix.length))
  return true
}

const pendingRollbacks = new WeakMap<SessionInput, { prefix: string; dispose(): void }>()
export function cancelInputRollback(input: SessionInput): void { pendingRollbacks.get(input)?.dispose() }

/** A receipt can time out while the native editor still holds the frozen payload. */
export function frozenRollbackPrefix(input: SessionInput | undefined): string | undefined {
  const rollback = input && pendingRollbacks.get(input)
  if (!input || !rollback) return undefined
  const { phase, draft } = input.state.getSnapshot()
  return phase !== 'plain' && phase !== 'claimed' && draft.startsWith(rollback.prefix) ? rollback.prefix : undefined
}

/** Detached native sends can restore their draft after promptError is published.
 * Watch that restoration once; a retry cancels this watch before adding its prefix. */
export function rollbackInputPrefix(input: SessionInput, prefix: string, onRollback?: () => void): void {
  if (prefix === '' && !onRollback) return
  cancelInputRollback(input)
  let unsubscribe = (): void => {}
  let timer: ReturnType<typeof setTimeout> | undefined
  const dispose = (): void => {
    unsubscribe()
    if (timer !== undefined) clearTimeout(timer)
    if (pendingRollbacks.get(input)?.dispose === dispose) pendingRollbacks.delete(input)
  }
  pendingRollbacks.set(input, { prefix, dispose })
  const frozen = frozenRollbackPrefix(input) !== undefined
  const check = (): void => {
    if (frozen && frozenRollbackPrefix(input)) return
    const removed = stripInputPrefix(input, prefix)
    if (removed || frozen) dispose()
    if (removed) onRollback?.()
  }
  unsubscribe = input.state.subscribe(check)
  // Only detached drafts need a grace period. A frozen draft settles on unlock or clear.
  if (!frozen) timer = setTimeout(dispose, 15_000)
  check()
}
