/** @vitest-environment jsdom */
import { describe, expect, it, vi } from 'vitest'
import type { Context, InputStateSnapshot, SessionInput } from '../src/client/host/contracts.ts'
import { frozenRollbackPrefix } from '../src/client/host/input.ts'
import { createAnnotationStore } from '../src/client/annotations/model.ts'
import { submitAnnotations } from '../src/client/annotations/send.ts'
import { buildProtocolBlock } from '../src/client/annotations/format.ts'
import { resolveAttachmentApis, attachFiles } from '../src/client/host/attachments.ts'

function observable<T>(initial: T) {
  let state = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => state,
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } },
    set(next: T) { state = next; for (const fn of [...listeners]) fn() },
  }
}

function harness(modern = false) {
  const store = createAnnotationStore(() => 1, null)
  const quote = store.add({ sessionId: 'child', sourceSessionId: 'parent', sourceSurface: 'main', anchorKey: 'a', text: '完整引用\n第二行', anchorText: '完整引用第二行', occurrence: 0, note: '注解' })
  const wire = buildProtocolBlock([quote])
  const node: { kind: string; seq: number; messageId?: string; content: { type: string; text: string }[] } = { kind: 'user', seq: 1, content: [{ type: 'text', text: wire }] }
  const session = observable({ sessionId: 'child', running: false, nodes: [node], queue: modern ? undefined : [] as unknown[], promptError: null as unknown, pendingSubmissions: [] as unknown[] })
  const inbox = observable({ 'next-turn': [] as unknown[], 'next-step': [] as unknown[] })
  const inputState = observable<InputStateSnapshot>({ draft: '正文', phase: 'plain' })
  const submitted = vi.fn()
  let sentText = ''
  const input = {
    state: inputState,
    setDraft(text: string) { inputState.set({ ...inputState.getSnapshot(), draft: text }) },
    submit(mode?: string) { sentText = inputState.getSnapshot().draft; submitted(mode) },
    notify: vi.fn(),
  } as unknown as SessionInput
  const ctx = {
    sessions: { binding: (id: string) => { expect(id).toBe('child'); return { session: { ...session, projections: { faceOf: () => inbox } } } } },
    get: () => undefined,
  } as unknown as Context
  return { store, quote, wire, session, inbox, input, inputState, submitted, ctx, sentText: () => sentText,
    send: () => submitAnnotations({ ctx, store, sessionId: 'child', input, annotations: store.listActive('child') }) }
}

it('keeps rejected document snapshots for retry and marks only the admitted batch sent', async () => {
  const h = harness()
  const source = { sessionId: 'source', path: 'notes.md' }
  const saved = h.store.add({ sessionId: 'child', text: '原文快照', document: source })
  const rejected = h.send()
  await vi.waitFor(() => expect(h.submitted).toHaveBeenCalledOnce())
  h.session.set({ ...h.session.getSnapshot(), promptError: { op: 'send', error: { message: 'native rejection' } } })
  expect(await rejected).toBe(false)
  expect(h.store.get(saved.id)?.state).toBe('active')
  h.session.set({ ...h.session.getSnapshot(), promptError: null })
  const accepted = h.send()
  await vi.waitFor(() => expect(h.submitted).toHaveBeenCalledTimes(2))
  const addedLater = h.store.add({ sessionId: 'child', text: '留给下一条', document: source })
  h.session.set({ ...h.session.getSnapshot(), nodes: [...h.session.getSnapshot().nodes, { kind: 'user', seq: 2, content: [{ type: 'text', text: h.sentText() }] }] })
  expect(await accepted).toBe(true)
  expect(h.store.get(saved.id)).toBeUndefined()
  expect(h.store.get(addedLater.id)?.state).toBe('active')
})

describe('controlled quote admission', () => {
  it('waiting for the target cannot silently submit newly typed body text', async () => {
    const h = harness()
    let ready!: (binding: unknown) => void
    const release = vi.fn()
    const binding = h.ctx.sessions.binding('child')
    const ctx = { ...h.ctx, sessions: { ...h.ctx.sessions, retain: () => ({ ready: new Promise(resolve => { ready = resolve }), release }) } } as unknown as Context
    const result = submitAnnotations({ ctx, store: h.store, sessionId: 'child', input: h.input, annotations: [h.quote] })
    h.input.setDraft('等待期间输入的新正文')
    ready(binding)
    expect(await result).toBe(false)
    expect(h.submitted).not.toHaveBeenCalled()
    expect(h.input.state.getSnapshot().draft).toBe('等待期间输入的新正文')
    expect(h.store.get(h.quote.id)?.state).toBe('active')
    expect(release).toHaveBeenCalledOnce()
  })

  it('optimistic clearing and pending echo do not mark sent; new durable user message does', async () => {
    const h = harness()
    const result = h.send()
    await vi.waitFor(() => expect(h.submitted).toHaveBeenCalledOnce())
    h.input.setDraft('')
    h.session.set({ ...h.session.getSnapshot(), pendingSubmissions: [{ text: h.sentText() }] })
    expect(h.store.get(h.quote.id)?.state).toBe('active')
    // The identical inherited node at seq=1 above cannot acknowledge this batch.
    h.session.set({ ...h.session.getSnapshot(), nodes: [...h.session.getSnapshot().nodes, { kind: 'user', seq: 2, content: [{ type: 'text', text: h.sentText() }] }] })
    expect(await result).toBe(true)
    expect(h.store.get(h.quote.id)?.state).toBe('sent')
  })

  it('a real rejection keeps quotes active and removes only the inserted prefix', async () => {
    const h = harness()
    const result = h.send()
    await vi.waitFor(() => expect(h.submitted).toHaveBeenCalledOnce())
    h.input.setDraft(h.sentText() + '（提交期间追加）')
    h.session.set({ ...h.session.getSnapshot(), promptError: { op: 'send', error: { message: '拒绝入队' } } })
    expect(await result).toBe(false)
    expect(h.input.state.getSnapshot().draft).toBe('正文（提交期间追加）')
    expect(h.store.get(h.quote.id)?.state).toBe('active')
    expect(h.store.getSubmission('child').error).toBe('拒绝入队')
  })

  it.each(['reject', 'clear', 'replace'])('keeps a timed-out submission isolated until native unlock: %s', async outcome => {
    vi.useFakeTimers()
    try {
      const h = harness()
      const sending = h.send()
      await vi.advanceTimersByTimeAsync(0)
      const original = h.sentText()
      expect(original).toBe(h.wire + '\n\n正文')
      h.inputState.set({ draft: original, phase: 'sending' })
      await vi.advanceTimersByTimeAsync(31_000)
      expect(await sending).toBe(false)
      expect(frozenRollbackPrefix(h.input)).toBe(h.wire + '\n\n')
      expect(h.inputState.getSnapshot().draft).toBe(original)

      const draft = outcome === 'reject' ? original : outcome === 'clear' ? '' : '后续输入'
      h.inputState.set({ draft, phase: 'plain' })
      expect(frozenRollbackPrefix(h.input)).toBeUndefined()
      expect(h.inputState.getSnapshot().draft).toBe(outcome === 'reject' ? '正文' : draft)
      if (outcome === 'reject') {
        const retry = h.send()
        await vi.advanceTimersByTimeAsync(0)
        expect(h.submitted).toHaveBeenCalledTimes(2)
        expect(h.sentText()).toBe(original)
        h.session.set({ ...h.session.getSnapshot(), nodes: [{ kind: 'user', seq: 2, content: [{ type: 'text', text: original }] }] })
        expect(await retry).toBe(true)
      }
    } finally { vi.useRealTimers() }
  })

  it('cleans a native draft restored after the rejection notification', async () => {
    const h = harness()
    const result = h.send()
    await vi.waitFor(() => expect(h.submitted).toHaveBeenCalledOnce())
    h.input.setDraft('')
    h.session.set({ ...h.session.getSnapshot(), promptError: { op: 'send', error: { message: '拒绝提交' } } })
    expect(await result).toBe(false)
    // This is the real detached native ordering: its draft restoration follows promptError.
    h.input.setDraft(h.sentText())
    expect(h.input.state.getSnapshot().draft).toBe('正文')
    expect(h.store.get(h.quote.id)?.state).toBe('active')
  })

  it('acknowledges native messages whose image blocks precede the quote protocol', async () => {
    const h = harness()
    const result = h.send()
    await vi.waitFor(() => expect(h.submitted).toHaveBeenCalledOnce())
    h.session.set({ ...h.session.getSnapshot(), nodes: [...h.session.getSnapshot().nodes, { kind: 'user', seq: 2, content: [{ type: 'image', text: '[Image]' }, { type: 'text', text: h.sentText() }] }] })
    expect(await result).toBe(true)
    expect(h.store.get(h.quote.id)?.state).toBe('sent')
  })

  it.each([false, true])('authoritative queue acknowledges without a model reply (modern=%s)', async modern => {
    const h = harness(modern)
    const result = h.send()
    await vi.waitFor(() => expect(h.submitted).toHaveBeenCalledOnce())
    const row = { id: 'fresh-message', messageId: 'fresh-message', content: [{ type: 'text', text: h.sentText() }] }
    if (modern) h.inbox.set({ 'next-turn': [row], 'next-step': [] })
    else h.session.set({ ...h.session.getSnapshot(), queue: [row] })
    expect(await result).toBe(true)
    expect(h.store.get(h.quote.id)?.state).toBe('sent')
  })

  it.each([false, true])('does not acknowledge an older queued copy becoming durable (modern=%s)', async modern => {
    const h = harness(modern)
    const old = { id: 'old-message', messageId: 'old-message', content: [{ type: 'text', text: h.wire + '\n\n上一条问题' }] }
    if (modern) h.inbox.set({ 'next-turn': [old], 'next-step': [] })
    else h.session.set({ ...h.session.getSnapshot(), queue: [old] })
    const result = h.send()
    await vi.waitFor(() => expect(h.submitted).toHaveBeenCalledOnce())
    if (modern) h.inbox.set({ 'next-turn': [], 'next-step': [] })
    h.session.set({ ...h.session.getSnapshot(), queue: modern ? undefined : [], nodes: [...h.session.getSnapshot().nodes, { kind: 'user', messageId: old.messageId, seq: 2, content: old.content }] })
    h.session.set({ ...h.session.getSnapshot(), promptError: { op: 'send', error: { message: '本次提交被拒绝' } } })
    expect(await result).toBe(false)
    expect(h.store.get(h.quote.id)?.state).toBe('active')
    expect(h.input.state.getSnapshot().draft).toBe('正文')
  })

  it.each(['user', 'steering'])('accepts a fresh identical %s message after an older queue copy drains', async kind => {
    const h = harness(true)
    const old = { messageId: 'old-message', content: [{ type: 'text', text: h.wire + '\n\n正文' }] }
    h.inbox.set({ 'next-turn': [old], 'next-step': [] })
    const result = h.send()
    await vi.waitFor(() => expect(h.submitted).toHaveBeenCalledOnce())
    const node = { kind, messageId: old.messageId, seq: 2, content: old.content }
    h.session.set({ ...h.session.getSnapshot(), nodes: [...h.session.getSnapshot().nodes, node] })
    await Promise.resolve()
    expect(h.store.get(h.quote.id)?.state).toBe('active')
    h.session.set({ ...h.session.getSnapshot(), nodes: [...h.session.getSnapshot().nodes, { ...node, messageId: 'current-message', seq: 3 }] })
    expect(await result).toBe(true)
    expect(h.store.get(h.quote.id)?.state).toBe('sent')
  })

  it('keeps an identity-less ambiguous history update pending until native rejection', async () => {
    const h = harness()
    h.session.set({ ...h.session.getSnapshot(), queue: [{ id: 'old-message', content: [{ type: 'text', text: h.wire }] }] })
    const result = h.send()
    await vi.waitFor(() => expect(h.submitted).toHaveBeenCalledOnce())
    h.session.set({ ...h.session.getSnapshot(), queue: [], nodes: [...h.session.getSnapshot().nodes, { kind: 'user', seq: 2, content: [{ type: 'text', text: h.sentText() }] }] })
    h.session.set({ ...h.session.getSnapshot(), promptError: { op: 'send', error: { message: '拒绝提交' } } })
    expect(await result).toBe(false)
    expect(h.store.get(h.quote.id)?.state).toBe('active')
  })

  it('freezes the submitted number when a delete re-ranks the batch during admission', async () => {
    const h = harness()
    const extra = h.store.add({ sessionId: 'child', anchorKey: 'b', text: '第二条引用', anchorText: '第二条引用', occurrence: 0, note: '第二条注解' })
    const result = h.send()
    // 发送窗口内删除第一条：store 里第二条编号变成 1，但消息里仍是 id=2。
    h.store.remove(h.quote.id)
    expect(h.store.get(extra.id)).toMatchObject({ number: 1 })
    await vi.waitFor(() => expect(h.submitted).toHaveBeenCalledOnce())
    h.session.set({ ...h.session.getSnapshot(), nodes: [...h.session.getSnapshot().nodes, { kind: 'user', seq: 2, content: [{ type: 'text', text: h.sentText() }] }] })
    expect(await result).toBe(true)
    expect(h.sentText()).toContain('<reference type="annotation" index="1" source="main-chat">')
    expect(h.sentText()).toContain('<reference type="annotation" index="2" source="main-chat">')
    // 冻结编号取消息里的 2，与气泡 chip 的反解析一致。
    expect(h.store.get(extra.id)).toMatchObject({ state: 'sent', number: 2 })
  })

  it('new or edited quotes and the next body remain active after the old batch is accepted', async () => {
    const h = harness()
    const result = h.send()
    await vi.waitFor(() => expect(h.submitted).toHaveBeenCalledOnce())
    const extra = h.store.add({ ...h.quote, note: '下一条' })
    h.store.setNote(h.quote.id, '发送期间新修改')
    h.input.setDraft('下一条正文')
    h.session.set({ ...h.session.getSnapshot(), nodes: [...h.session.getSnapshot().nodes, { kind: 'user', seq: 2, content: [{ type: 'text', text: h.sentText() }] }] })
    expect(await result).toBe(true)
    expect(h.store.get(extra.id)?.state).toBe('active')
    expect(h.store.get(h.quote.id)).toMatchObject({ state: 'active', note: '发送期间新修改' })
    expect(h.input.state.getSnapshot().draft).toBe('下一条正文')
  })
})

describe('host image intake', () => {
  it('new attachment service freezes the recipient and releases rejected drafts', () => {
    const createDrafts = vi.fn(() => [{ kind: 'image' as const, id: 'image', previewUrl: 'blob:preview' }])
    const releaseDraftAttachment = vi.fn()
    const apis = resolveAttachmentApis({ get: () => ({ createDrafts, releaseDraftAttachment, resolveDraftAttachments: () => [] }) } as unknown as Context, 'child')!
    const file = new File(['bytes'], 'test.png', { type: 'image/png' })
    const input = { addAttachments: () => false } as unknown as SessionInput
    expect(attachFiles(apis, input, [file])).toBe(false)
    expect(createDrafts).toHaveBeenCalledWith('child', [file])
    expect(releaseDraftAttachment).toHaveBeenCalledWith('image')
  })
})
