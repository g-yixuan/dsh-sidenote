/** Side-chat lifecycle and product extensions around the shared Conversation. */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { extractMarkdownPlainText, Tooltip, writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Context, SessionBinding, SessionReference, TabComponentProps } from '../host/contracts.ts'
import { focusMainComposer, focusSideComposer } from '../host/dom.ts'
import { activeNativeTabOf } from '../host/tabs.ts'
import { sessionListOf } from '../host/sessionListSource.ts'
import { IconCopyOutline16 } from '../host/icons.ts'
import { transcriptOf } from '../chat/transcript.ts'
import { contextEventSource, loadForkBoundary, loadInheritedContext, sessionStatusSource } from '../host/chat.ts'
import { useMainContext } from './useMainContext.ts'
import { useComposer } from './composer.ts'
import { canTransferDraft, resolveInput } from '../host/input.ts'
import { createFoldStore } from '../chat/viewState.ts'
import { readSideChatMeta, switchSideChatSession } from './metaStore.ts'
import { SIDE_TAB_TYPE, appendDraftText, clearPendingDraft, pairQuestions, parseSideChatMeta, phaseOf } from './model.ts'
import { StateScreen } from './rows.tsx'
import { ensurePanelOpen, forkAndRegister, openSession, openSessionWindow, retainSession, saveSideChatSession, setSideChatTopic, unarchiveSideSession, updateTabMeta } from './lifecycle.ts'
import { topicOf } from './identity.ts'
import { registerLiveSideChat, notifyLiveSideChats } from './native.ts'
import { dropClosedSideChat, rememberSideChat } from './recentClosed.ts'
import type { ReflowStore } from '../reflow.ts'
import type { AnnotationStore } from '../annotations/model.ts'
import { registerSubmissionExtras } from '../annotations/submissionExtras.ts'
import { addReply, finalReplies, isReplyAdded, type RenderConversation, type SideConversation } from './NativeConversation.tsx'
import { showToast } from './toast.tsx'
import { t } from '../locales.ts'
import { useLocaleTick } from '../locale-tick.ts'
import css from './sidechat.module.css'

const NOOP_UNSUBSCRIBE = (): void => {}

export function SideChatPanel(props: TabComponentProps & { signal?: AbortSignal; nativeAddress?: string; closeSource: () => void; reflow: ReflowStore; annotations: AnnotationStore; renderConversation: RenderConversation }) {
  useLocaleTick()
  const { ctx, scope, tab, visible } = props
  const meta = parseSideChatMeta(tab.meta)
  const childId = meta.childId
  const [forkError, setForkError] = useState<string | null>(null)
  const [retained, setRetained] = useState<{ ctx: Context; childId: string; reference: SessionReference; binding: SessionBinding }>()
  const forkStarted = useRef(false)
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => { ensurePanelOpen(props.store) }, [props.store])
  useEffect(() => {
    if (childId !== undefined || forkStarted.current) return
    forkStarted.current = true
    const controller = new AbortController()
    void forkAndRegister(ctx, scope.sessionId, tab.id, controller.signal).catch((error: unknown) => {
      if (!controller.signal.aborted) setForkError(error instanceof Error ? error.message : String(error))
    })
    return () => { controller.abort() }
  }, [ctx, scope.sessionId, tab.id, childId])
  useEffect(() => {
    if (childId === undefined) return
    const acquired = retainSession(ctx, childId)
    setRetained(acquired && { ctx, childId, reference: acquired, binding: acquired.binding })
    unarchiveSideSession(ctx, childId)
    let active = true
    void acquired?.ready.catch((error: unknown) => { if (active) setForkError(String(error)) })
    return () => { active = false; acquired?.release() }
  }, [ctx, childId])
  const list = useSyncExternalStore(useCallback(notify => sessionListOf(ctx).subscribe(notify), [ctx]), () => sessionListOf(ctx).getSnapshot())
  const binding = childId === undefined ? undefined : ctx.sessions.binding(childId)
  const session = binding?.session
  const phase = phaseOf({ childId, forkError, bound: session !== undefined, listPhase: list.phase, listed: childId !== undefined && list.byId?.[childId] !== undefined })
  useEffect(() => { openSessionWindow(session) }, [session])
  const context = useMainContext(ctx, meta.parentSessionId ?? scope.sessionId, childId, session, meta.snapshotOnly === true, meta.forkedMidTurn === true)
  const { boundarySeq, messages, history, progress, loadContext, loadImage, childChat: chat } = context
  const [boundaryError, setBoundaryError] = useState<string>()
  useEffect(() => {
    if (!session || meta.snapshotOnly || boundarySeq !== undefined) { setBoundaryError(undefined); return }
    let active = true
    void loadForkBoundary(session).catch(error => { if (active) setBoundaryError(String(error instanceof Error ? error.message : error)) })
    return () => { active = false }
  }, [session, meta.snapshotOnly, boundarySeq])
  // Repair pre-fix tab metadata from the durable fork marker, without touching history.
  useEffect(() => {
    if (boundarySeq !== undefined && boundarySeq !== meta.boundarySeq) updateTabMeta(ctx, scope.sessionId, tab.id, current => ({ ...current, boundarySeq }))
  }, [boundarySeq, meta.boundarySeq, ctx, scope.sessionId, tab.id])
  const snapshot = useSyncExternalStore(useCallback(notify => session?.subscribe(notify) ?? NOOP_UNSUBSCRIBE, [session]), () => session?.getSnapshot() ?? null)
  const metaRef = useRef(meta)
  metaRef.current = meta
  const contextRef = useRef(context)
  contextRef.current = context
  const extras = useMemo(() => ({
    needsFirstSend: (): boolean => contextRef.current.contextPending === true,
    firstSendPrefix: () => {
      const previousId = metaRef.current.childId
      const previous = readSideChatMeta(scope.sessionId, tab.id)
      const input = previousId ? resolveInput(ctx, previousId) : undefined
      const transferable = previousId && previous?.childId === previousId && props.signal && input && canTransferDraft(input)
        && props.annotations.countActive(previousId) === 0 && props.reflow.list(previousId).length === 0
      return contextRef.current.firstSendPrefix(transferable ? (id, boundary) => {
        if (props.signal?.aborted) throw new Error('侧聊已关闭，正文已保留')
        const expanded = createFoldStore(`dsh-sidenote:fold:v1:${previousId}`).isOpen('inherited')
        createFoldStore(`dsh-sidenote:fold:v1:${id}`).setAll(['inherited'], expanded)
        switchSideChatSession(previous!, id, boundary)
      } : undefined, props.signal)
    },
    onAccepted: (): void => {
      if (props.signal?.aborted) return
      contextRef.current.accept()
      updateTabMeta(ctx, scope.sessionId, tab.id, current => ({ ...current, forkedMidTurn: undefined }))
    },
    onSubmitText: (text: string): void => {
      if (props.signal?.aborted) return
      const topic = topicOf(text, extractMarkdownPlainText)
      if (topic && metaRef.current.topic === undefined) setSideChatTopic(ctx, scope.sessionId, tab.id, topic)
    },
  }), [ctx, scope.sessionId, tab.id, props.annotations, props.reflow, props.signal])
  const composer = useComposer(ctx, session, childId)
  useEffect(() => childId === undefined ? undefined : registerSubmissionExtras(childId, extras), [childId, extras])
  useEffect(() => {
    if (meta.topic !== undefined || boundarySeq === undefined) return
    const first = messages.find(message => message.role === 'user' && (message.seq ?? -1) > (boundarySeq ?? -1))
    if (first) extras.onSubmitText(first.text)
  }, [messages, meta.topic, boundarySeq, extras])
  useEffect(() => {
    if (!meta.pendingDraft || phase !== 'chat' || !composer.machine) return
    composer.appendDraft(meta.pendingDraft)
    updateTabMeta(ctx, scope.sessionId, tab.id, clearPendingDraft)
    requestAnimationFrame(() => { if (rootRef.current) focusSideComposer(rootRef.current) })
  }, [meta.pendingDraft, phase, composer.machine, ctx, scope.sessionId, tab.id])
  const live = useRef({ composer, meta: tab.meta, phase, title: tab.title, childId, error: forkError ?? undefined })
  live.current = { composer, meta: tab.meta, phase, title: tab.title, childId, error: forkError ?? undefined }
  useEffect(() => { notifyLiveSideChats() }, [phase, childId, forkError])
  useEffect(() => { if (childId) dropClosedSideChat(scope.sessionId, childId) }, [childId, scope.sessionId])
  useEffect(() => {
    const dispose = registerLiveSideChat(scope.sessionId, tab.id, text => {
      if (live.current.phase !== 'chat' || !live.current.composer.machine) {
        updateTabMeta(ctx, scope.sessionId, tab.id, current => ({ ...current, pendingDraft: appendDraftText(current.pendingDraft ?? '', text) }))
      } else {
        live.current.composer.appendDraft(text)
        requestAnimationFrame(() => { if (rootRef.current) focusSideComposer(rootRef.current) })
      }
    }, () => live.current.meta, () => live.current.title, () => ({ phase: live.current.phase, childId: live.current.childId, error: live.current.error }))
    const remember = (): void => { rememberSideChat(tab.id, live.current.title, live.current.meta) }
    window.addEventListener('pagehide', remember)
    return () => { dispose(); window.removeEventListener('pagehide', remember); remember() }
  }, [ctx, scope.sessionId, tab.id])
  useEffect(() => {
    if (!visible) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || !event.altKey || event.key.toLowerCase() !== 's') return
      const root = rootRef.current
      if (!root) return
      // The event target remains stable even after another handler changes focus.
      const from = event.target instanceof Element ? event.target : null
      const ownsFocus = from !== null && root.contains(from)
      if (!ownsFocus && from?.closest('[data-sidenote-chat-session]')) return
      const active = activeNativeTabOf(ctx)
      if (!ownsFocus && active?.kind === SIDE_TAB_TYPE && active.id !== tab.id) return
      event.preventDefault()
      if (ownsFocus) focusMainComposer(document.body)
      else focusSideComposer(root)
    }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey) }
  }, [visible, ctx, tab.id])
  const parent = meta.parentSessionId ? ctx.sessions.binding(meta.parentSessionId)?.session : undefined
  const parentSnapshot = useSyncExternalStore(useCallback(notify => parent?.subscribe(notify) ?? NOOP_UNSUBSCRIBE, [parent]), () => parent?.getSnapshot() ?? null)
  const status = sessionStatusSource(ctx)
  const parentPending = useSyncExternalStore(useCallback(notify => status?.subscribe(notify) ?? NOOP_UNSUBSCRIBE, [status]), () => status?.getSnapshot().get(meta.parentSessionId ?? scope.sessionId)?.pendingInteraction != null)
  const [loadingReplies, setLoadingReplies] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string>()
  const promote = async (): Promise<void> => {
    if (!childId || saving) return
    setSaving(true); setSaveError(undefined)
    try { await saveSideChatSession(ctx, childId, props.closeSource, scope.sessionId, props.annotations); showToast(t('promoteDone')) }
    catch (error) { setSaveError(error instanceof Error ? error.message : String(error)) }
    finally { setSaving(false) }
  }
  useSyncExternalStore(props.reflow.subscribe, props.reflow.getSnapshot)
  useSyncExternalStore(props.annotations.subscribe, props.annotations.getSnapshot)
  if (phase === 'fork-error') return <StateScreen title={t('forkErrorTitle')} detail={forkError ?? undefined} hint={t('forkErrorHint')} />
  if (phase === 'missing') return <StateScreen title={t('missingTitle')} detail={t('missingDetail')} hint={t('missingHint')} />
  if (phase !== 'chat' || !childId || retained?.ctx !== ctx || retained.childId !== childId || retained.binding.session !== session) return <StateScreen title={t('preparing')} />
  const side: SideConversation = {
    reader: props.signal && boundarySeq !== undefined ? {
      signal: props.signal, address: props.nativeAddress,
      key: JSON.stringify([tab.id, scope.sessionId, meta.parentSessionId ?? scope.sessionId, childId, boundarySeq]),
    } : undefined,
    sessionId: childId, parentSessionId: meta.parentSessionId ?? scope.sessionId, title: tab.title, boundarySeq, reflow: props.reflow, history, loadImage, progress, loadContext, loadError: boundaryError, loadProgressImage: context.loadProgressImage, contextPending: context.contextPending }
  const replies = finalReplies(messages, boundarySeq, new Set(chat?.getCompletedReplySeqs?.() ?? []))
  const questions = pairQuestions(messages, boundarySeq)
  const windowState = contextEventSource(session)?.getSnapshot()
  const paged = windowState?.hasMore && (windowState.entries[0]?.event.seq ?? Infinity) > (boundarySeq ?? -1) + 1
  const allAdded = !paged && replies.length > 0 && replies.every(reply => isReplyAdded(side, reply, questions.get(reply.key)))
  const bringAll = async () => {
    if (loadingReplies || boundarySeq === undefined) return
    if (!paged) {
      for (const reply of replies) addReply(side, reply, questions.get(reply.key))
      return
    }
    setLoadingReplies(true)
    try {
      await loadInheritedContext(session, boundarySeq)
      if (props.signal?.aborted || metaRef.current.childId !== childId || session?.getSnapshot().running
        || ctx.sessions.binding(childId)?.session !== session) return
      const full = transcriptOf(chat?.getLegacy() ?? null)
      const pairs = pairQuestions(full, boundarySeq)
      for (const reply of finalReplies(full, boundarySeq, new Set(chat?.getCompletedReplySeqs?.() ?? []))) {
        addReply(side, reply, pairs.get(reply.key))
      }
    } catch { showToast(t('reflowLoadFailed')) }
    finally { setLoadingReplies(false) }
  }
  const running = snapshot?.running === true
  const hasDraft = composer.hasDraft || props.annotations.countActive(childId) > 0
  return <div ref={rootRef} className={css.root} data-sidenote-chat-session={childId} data-sidenote-view-title={tab.title} data-sidenote-context-pending={side.contextPending || undefined}>
    <div className={css.nativeToolbar}>
      <button type="button" className={css.nativeAction} onClick={() => { openSession(ctx, side.parentSessionId) }}>{t(parentPending ? 'parentPending' : parentSnapshot?.running ? 'parentRunning' : 'parentIdle')}</button>
      <span className={css.nativeToolbarActions}>
        {/* Disabled buttons need a hover anchor to keep their explanation visible. */}
        <Tooltip label={t(boundarySeq === undefined ? 'reflowPending' : 'reflowAllTitle')} side="bottom"><span className={css.tooltipAnchor}>
          <button type="button" className={css.nativeAction} disabled={running || loadingReplies || (!paged && replies.length === 0) || allAdded} aria-pressed={allAdded} onClick={() => { void bringAll() }}>{t(allAdded ? 'reflowAllDone' : 'reflowAll')}</button>
        </span></Tooltip>
        <Tooltip label={t(running || composer.pending ? 'promoteBusy' : hasDraft ? 'promoteDraftBusy' : 'promoteTitle')} side="bottom"><span className={css.tooltipAnchor}>
          <button type="button" className={css.nativeAction} disabled={running || composer.pending || hasDraft || saving} onClick={() => { void promote() }}>{t('promote')}</button>
        </span></Tooltip>
        {/* The first send can replace the child with a newer native fork. */}
        <Tooltip label={t(context.contextPending ? 'copySessionIdPending' : 'copySessionId')} side="bottom"><span className={css.tooltipAnchor}>
          <button type="button" className={`${css.nativeAction} ${css.nativeIconAction}`} aria-label={t('copySessionId')} disabled={context.contextPending} onClick={async () => {
            showToast(t(await writeClipboard(childId) ? 'copySessionIdDone' : 'copySessionIdFailed'))
          }}><IconCopyOutline16 size={16} /></button>
        </span></Tooltip>
      </span>
    </div>
    {saveError && <div className={css.errorRow} role="alert">{saveError}</div>}
    <div className={css.nativeConversation} data-sidenote-transcript>{props.renderConversation(retained.reference, side)}</div>
  </div>
}
