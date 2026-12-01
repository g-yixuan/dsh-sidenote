/** @vitest-environment jsdom */
import { afterEach, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import type { Context, SessionFace, SessionReference } from '../src/client/host/contracts.ts'
import { SideChatPanel } from '../src/client/sidechat/SideChatPanel.tsx'
import { createAnnotationStore } from '../src/client/annotations/model.ts'
import { submissionExtrasOf } from '../src/client/annotations/submissionExtras.ts'
import { createReflowStore } from '../src/client/reflow.ts'
import { dropSideChatMeta, readSideChatMeta, writeSideChatMeta } from '../src/client/sidechat/metaStore.ts'

const { accept } = vi.hoisted(() => ({ accept: vi.fn() }))
vi.mock('../src/client/sidechat/useMainContext.ts', () => ({ useMainContext: () => ({
  boundarySeq: 0, messages: [], history: [], contextPending: true, accept,
}) }))
vi.mock('../src/client/sidechat/composer.ts', () => ({ useComposer: () => ({ machine: true, pending: false, hasDraft: false }) }))

afterEach(() => { localStorage.clear(); sessionStorage.clear(); vi.clearAllMocks(); vi.unstubAllGlobals() })

it.each([false, true])('keeps delayed acceptance attached to its native tab lifetime (closed=%s)', async closed => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const snapshot = { running: false, nodes: [] }
  const session = { getSnapshot: () => snapshot, subscribe: () => () => {} } as unknown as SessionFace
  const binding = { session }
  const list = { phase: 'ready', byId: { old: {} } }
  const ctx = { get: () => undefined,
    sessions: { binding: () => binding, retain: () => ({ binding, ready: Promise.resolve(binding), release() {} }), list: { getSnapshot: () => list, subscribe: () => () => {} } },
    workspaces: { unarchiveSession: async () => {} },
  } as unknown as Context
  const original = { sessionId: 'parent', parentSessionId: 'parent', tabId: 'tab', nativeAddress: 'old-address', childId: 'old', boundarySeq: 0, forkedMidTurn: true as const, number: 1, createdAt: 1 }
  writeSideChatMeta(original)
  const controller = new AbortController()
  const root = createRoot(document.createElement('div'))
  await act(async () => { root.render(createElement(SideChatPanel, {
    ctx, scope: { sessionId: 'parent' }, tab: { id: 'tab', type: 'side', title: 'Side', meta: original }, visible: true,
    signal: controller.signal, closeSource: () => {}, annotations: createAnnotationStore(Date.now, null), reflow: createReflowStore(), renderConversation: () => null,
  } as never)) })
  const callbacks = submissionExtrasOf('old')!
  if (closed) {
    controller.abort()
    await act(async () => { root.unmount() })
    dropSideChatMeta('parent', 'tab')
    writeSideChatMeta({ ...original, childId: 'replacement', nativeAddress: 'new-address', createdAt: 2 })
  }
  try {
    await act(async () => { callbacks.onSubmitText('old question'); callbacks.onAccepted() })
    const current = readSideChatMeta('parent', 'tab')!
    expect(current.childId).toBe(closed ? 'replacement' : 'old')
    expect(current.forkedMidTurn).toBe(closed ? true : undefined)
    expect(current.topic).toBe(closed ? undefined : 'old question')
    expect(accept).toHaveBeenCalledTimes(closed ? 0 : 1)
  } finally { if (!closed) await act(async () => { root.unmount() }) }
})

it('does not inspect or render the previous reference when the first send replaces the child', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const snapshot = { running: false, nodes: [] }
  const makeSession = () => ({ getSnapshot: () => snapshot, subscribe: () => () => {} } as unknown as SessionFace)
  const bindings = { old: { session: makeSession() }, fresh: { session: makeSession() } }
  const references = new Map<string, SessionReference>()
  const reads = vi.fn()
  const released = new Set<string>()
  const list = { phase: 'ready', byId: { old: {}, fresh: {} } }
  const ctx = { get: () => undefined,
    sessions: { binding: (id: keyof typeof bindings) => bindings[id], retain: (id: keyof typeof bindings) => {
      const reference = { get binding() {
        reads(id)
        if (released.has(id)) throw new Error('reference is released')
        return bindings[id]
      }, ready: Promise.resolve(bindings[id]), release: () => { released.add(id) } }
      references.set(id, reference)
      return reference
    }, list: { getSnapshot: () => list, subscribe: () => () => {} } },
    workspaces: { unarchiveSession: async () => {} },
  } as unknown as Context
  const original = { sessionId: 'parent', parentSessionId: 'parent', tabId: 'tab', childId: 'old', boundarySeq: 0, number: 1, createdAt: 1 }
  const root = createRoot(document.createElement('div'))
  const renderConversation = vi.fn((_reference: SessionReference) => null)
  const annotations = createAnnotationStore(Date.now, null), reflow = createReflowStore()
  const render = (childId: string) => root.render(createElement(SideChatPanel, {
    ctx, scope: { sessionId: 'parent' }, tab: { id: 'tab', type: 'side', title: 'Side', meta: { ...original, childId } }, visible: true,
    closeSource: () => {}, annotations, reflow, renderConversation,
  } as never))
  try {
    await act(async () => { render('old') })
    expect(renderConversation.mock.lastCall?.[0]).toBe(references.get('old'))
    reads.mockClear()
    renderConversation.mockClear()
    await act(async () => { render('fresh') })
    expect(reads.mock.calls).toEqual([['fresh']])
    expect(released.has('old')).toBe(true)
    expect(renderConversation.mock.calls.every(([reference]) => reference === references.get('fresh'))).toBe(true)
    expect(renderConversation).toHaveBeenCalled()
  } finally { await act(async () => { root.unmount() }) }
  expect(released.has('fresh')).toBe(true)
})
