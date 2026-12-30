import type { Context, SessionInput } from '../host/contracts.ts'
import { prependInputText, rollbackInputPrefix, cancelInputRollback, canTransferDraft } from '../host/input.ts'
import { prepareSubmission } from '../host/submission.ts'
import type { Annotation, AnnotationStore } from './model.ts'
import { buildProtocolBlock } from './format.ts'
import { resolveInput, inputAttachmentIds, addInputAttachments, removeInputAttachment } from '../host/input.ts'
import { prepareContextImages, type ContextImages } from '../host/attachments.ts'
import type { ReflowItem, ReflowStore } from '../reflow.ts'
import { submissionExtrasOf, type SubmissionContext } from './submissionExtras.ts'
import { t } from '../locales.ts'

/** Main and side composers use this same native transaction and acceptance boundary. */
export async function submitAnnotations(options: {
  ctx: Context
  store: AnnotationStore
  sessionId: string
  input: SessionInput
  annotations: readonly Annotation[]
  reflows?: readonly ReflowItem[]
  leadingBlocks?: readonly string[]
  contextImages?: ContextImages
  mode?: 'queue' | 'steer'
  beforeSubmit?: (stagedPrefix: string) => void
  signal?: AbortSignal
}): Promise<boolean> {
  const { ctx, store, sessionId, input, annotations } = options
  cancelInputRollback(input)
  const parts = [...(options.leadingBlocks ?? [])]
  const context = buildProtocolBlock(annotations, options.reflows)
  if (context) parts.push(context)
  // 拼块瞬间的编号；发送窗口内若发生删除重排，冻结仍沿用这里的编号。
  const wireNumbers = new Map(annotations.map(annotation => [annotation.id, annotation.number] as const))
  const block = parts.join('\n\n')
  if (block === '') return false
  const draftBeforeWait = input.state.getSnapshot()
  const attachmentsBeforeWait = [...inputAttachmentIds(input)]
  let prefix = ''
  let images: Awaited<ReturnType<typeof prepareContextImages>> | undefined
  let staged = false
  let receipt: Awaited<ReturnType<typeof prepareSubmission>> | undefined
  try {
    if (options.contextImages) images = await prepareContextImages(ctx, sessionId, options.contextImages)
    receipt = await prepareSubmission(ctx, sessionId, input, block, options.signal)
    const draft = input.state.getSnapshot()
    if (draft.draft !== draftBeforeWait.draft || draft.draftRev !== draftBeforeWait.draftRev || JSON.stringify(inputAttachmentIds(input)) !== JSON.stringify(attachmentsBeforeWait)) {
      throw new Error('等待会话就绪期间草稿已改变；正文和注释已保留，请重新发送')
    }
    prefix = block + (draft.draft === '' ? '' : '\n\n')
    if (!prependInputText(input, prefix)) throw new Error('宿主输入尚未就绪，无法安全加入引用；内容已保留')
    if (images) {
      if (!addInputAttachments(input, images.ids)) throw new Error('无法加入主线上下文图片，内容已保留')
      staged = true
    }
    options.beforeSubmit?.(prefix)
    receipt.submit(options.mode)
    await receipt.outcome
    // Edits/new quotes made while admission was in flight remain active. A
    // concurrent delete re-numbers the remaining quotes (new objects, same
    // content) and is NOT an edit, so identity alone must not decide this:
    // the number frozen below is the one written into the message.
    store.markSent(annotations.filter(annotation => {
      const current = store.get(annotation.id)
      return current !== undefined && current.state === 'active'
        && (current === annotation || (current.note === annotation.note && current.text === annotation.text))
    }).map(annotation => annotation.id), wireNumbers)
    return true
  } catch (error) {
    rollbackInputPrefix(input, prefix, staged ? () => {
      for (const id of images!.ids) removeInputAttachment(input, id)
      images!.release()
    } : undefined)
    if (!staged) images?.release()
    const text = error instanceof Error ? error.message : String(error)
    store.setSubmission(sessionId, { pending: false, error: text })
    // The shared chip already exposes this failure; a cosmetic host notice
    // must not reject the completion promise or lose the retained batch.
    try { if (typeof input.notify === 'function') input.notify('error', text) } catch { /* Shared error remains visible. */ }
    return false
  } finally { receipt?.dispose() }
}

/** Shared by native input gestures and the explicit annotation/reflow actions. */
export async function submitControlledInput(ctx: Context, store: AnnotationStore, reflow: ReflowStore, sessionId: string, mode?: 'queue' | 'steer'): Promise<boolean> {
  if (store.getSubmission(sessionId).pending) return false
  let input = resolveInput(ctx, sessionId)
  if (!input) { store.setSubmission(sessionId, { pending: false, error: t('inputUnavailable') }); return false }
  const draft = input.state.getSnapshot()
  if (draft.phase !== 'plain' || draft.draft.trimStart().startsWith('/')) return false
  const active = store.listActive(sessionId)
  const reflows = reflow.list(sessionId)
  if (draft.draft.trim() === '' && inputAttachmentIds(input).length === 0 && active.length === 0 && reflows.length === 0) return false
  const extras = submissionExtrasOf(sessionId)
  const originalId = sessionId
  const originalInput = input
  let handedOff = false
  let prefix: SubmissionContext | null | undefined
  store.setSubmission(sessionId, { pending: true })
  try {
    prefix = await extras?.firstSendPrefix()
    const current = input.state.getSnapshot()
    if (current.draft !== draft.draft || current.draftRev !== draft.draftRev) throw new Error('加载上下文期间草稿已改变；内容已保留，请重新发送')
    if (prefix?.target) {
      const target = prefix.target
      if (!canTransferDraft(input) || store.countActive(sessionId) || reflow.list(sessionId).length) throw new Error('加载上下文期间新增了引用或附件；内容已保留，请重新发送')
      if (!canTransferDraft(target.input) || target.input.state.getSnapshot().draft !== '') throw new Error('新侧聊输入已有内容，请重新发送')
      target.input.setDraft(draft.draft)
      if (target.input.state.getSnapshot().draft !== draft.draft) throw new Error('无法保留侧聊草稿，请重新发送')
      sessionId = target.sessionId
      input = target.input
      store.setSubmission(sessionId, { pending: true })
    }
    // Context and body must share one host admission and delivery window.
    // An independent inject can run before a queued message or be repeated
    // when its acknowledgement arrives after the client timeout.
    const accepted = await submitAnnotations({ ctx, store, sessionId, input, annotations: active, reflows, leadingBlocks: prefix ? [prefix.text] : [], contextImages: prefix?.images, mode, signal: prefix?.signal, beforeSubmit: stagedPrefix => {
      store.setSubmission(sessionId, { pending: true, stagedPrefix })
      if (prefix?.signal?.aborted) throw new Error('侧聊已关闭，正文已保留')
      if (!prefix?.target) return
      const current = originalInput.state.getSnapshot()
      if (current.draft !== draft.draft || current.draftRev !== draft.draftRev || !canTransferDraft(originalInput)
        || store.countActive(originalId) || reflow.list(originalId).length) throw new Error('等待期间草稿或引用已改变，内容已保留，请重新发送')
      prefix.target.activate()
      handedOff = true
      originalInput.setDraft('')
    } })
    // Until handoff succeeds the original composer owns both the draft and errors.
    if (!accepted && !handedOff && sessionId !== originalId) {
      // The original composer still owns the draft. Drop only our unchanged
      // staging copy so the host can archive an unused, unadopted fork.
      if (input.state.getSnapshot().draft === draft.draft && canTransferDraft(input)) input.setDraft('')
      store.setSubmission(originalId, { ...store.getSubmission(sessionId), pending: false })
    }
    if (accepted) {
      for (const item of reflows) reflow.remove(item.id)
      extras?.onSubmitText(draft.draft)
      extras?.onAccepted()
      if (handedOff && originalInput.state.getSnapshot().draft === '' && canTransferDraft(originalInput)
        && !store.countActive(originalId) && !reflow.list(originalId).length) prefix?.target?.onAccepted?.()
    }
    return accepted
  } catch (error) {
    store.setSubmission(handedOff ? sessionId : originalId, { pending: false, error: error instanceof Error ? error.message : String(error) })
    return false
  } finally {
    if (originalId !== sessionId) store.setSubmission(originalId, { pending: false, error: store.getSubmission(originalId).error })
    store.setSubmission(sessionId, { pending: false, error: store.getSubmission(sessionId).error })
    // Candidate cleanup may outlive a retry; it must not overwrite that retry's state.
    await prefix?.target?.dispose()
  }
}
