import { describe, expect, it, vi } from 'vitest'
import { conversationOf, type ChatPublication } from '../src/client/host/chatProjection.ts'
import { waitForTurnInput } from '../src/client/host/chat.ts'
import { sessionListOf } from '../src/client/host/sessionListSource.ts'
import type { Context } from '../src/client/host/contracts.ts'
import { readingPosition, resetReading } from '../src/client/sidechat/reading.ts'
import { withSideCut, type SessionController } from '../src/sidechat-scope.ts'

it('waits between inbox claim and the first durable prompt and releases both completed and canceled observers', async () => {
  const entries: { event: { seq: number; type: string; data: object } }[] = [
    { event: { seq: 5, type: 'turn/start', data: {} } },
    { event: { seq: 6, type: 'agent/inbox/spliced', data: { removedCount: 1 } } },
  ]
  let check!: () => void
  const off = vi.fn()
  const session = { eventSource: {
    getSnapshot: () => ({ entries }),
    subscribe: (listener: () => void) => { check = listener; return off },
  } } as unknown as Parameters<typeof waitForTurnInput>[0]
  const abort = new AbortController()
  const canceled = waitForTurnInput(session, abort.signal)
  abort.abort()
  await expect(canceled).rejects.toMatchObject({ name: 'AbortError' })
  const start = vi.fn()
  const opening = waitForTurnInput(session).then(start)
  check()
  await Promise.resolve()
  expect(start).not.toHaveBeenCalled()
  entries.push({ event: { seq: 10, type: 'user/message', data: { source: { kind: 'user' } } } })
  check()
  await opening
  expect(start).toHaveBeenCalledTimes(1)
  expect(off).toHaveBeenCalledTimes(2)
})

describe('controller-scoped fork planning', () => {
  const events = [
    { seq: 0, type: 'turn/start', data: {} },
    { seq: 1, type: 'turn/end', data: {} },
    { seq: 2, type: 'command/run', data: { commandId: 'compact' } },
    { seq: 3, type: 'compaction/start', data: { turn: null, sourceCommandId: 'compact' } },
  ]
  function controller(rows = events) {
    const readEvents = vi.fn(async () => rows)
    const host: SessionController = {
      resolveAgent: vi.fn(),
      forkSession: vi.fn(async (id, plan) => plan({
        header: { id }, cursor: rows.length + 1, persistedEventCount: rows.length, data: { readEvents },
      })),
    }
    return { readEvents, host, scoped: withSideCut(host) }
  }
  const chosen = {
    cut: { kind: 'latest-started' }, meta: { origin: 'side', parentSession: 'parent' },
    beforePresetMount: vi.fn(), afterPresetMount: vi.fn(),
  }
  it('keeps both hooks, identity and the precise pre-command cut on the same observation', async () => {
    const { scoped, host, readEvents } = controller()
    await expect(scoped.forkSession('parent', () => chosen)).resolves.toEqual({ ...chosen, cut: { kind: 'exact', seq: 1 } })
    expect(readEvents).toHaveBeenCalledWith(0, 4)
    expect(host.forkSession).toHaveBeenCalledTimes(1)
    await expect(host.forkSession('parent', () => chosen)).resolves.toBe(chosen)
    await expect(scoped.forkSession('another', () => chosen)).rejects.toThrow('source mismatch')
  })
  it('leaves settled locks to the controller and fails closed on missing commands', async () => {
    const settled = controller([...events, { seq: 4, type: 'compaction/end', data: {} }])
    await expect(settled.scoped.forkSession('parent', () => chosen)).resolves.toBe(chosen)
    await expect(controller(events.filter(e => e.seq !== 2)).scoped.forkSession('parent', () => chosen)).rejects.toThrow('safe')
  })
})

it('materializes hidden, live and final rows once in sequence order without duplicating the turn footer', () => {
  const finalNode = { kind: 'assistant', seq: 6 }
  const user = { kind: 'user', seq: 1 }
  const root = { kind: 'tool-result', seq: 4 }
  const partial = { status: 'running', blocks: [{ kind: 'text', text: 'live' }] }
  const rows = [
    { kind: 'assistant-step', data: { finalNode } },
    { kind: 'turn-tail', data: { finalNode } },
    { kind: 'user', data: user },
    { kind: 'tool-call', data: { root } },
    { kind: 'assistant-step', data: partial },
  ]
  const publication: ChatPublication = { nodes: { get: vi.fn(), values: () => rows } }
  const value = conversationOf(publication)
  expect(value).toMatchObject({ nodes: [user, root, finalNode], partial })
  expect(conversationOf(publication)).toBe(value)
  rows.pop()
  expect(conversationOf({ ...publication })?.partial).toBeUndefined()
  expect(conversationOf({ legacy: value! })).toBe(value)
})

it('keeps a queued React snapshot safe between Cordis invalidation and unsubscribe, without hiding active errors', () => {
  let pending!: () => void
  const notify = vi.fn()
  const fiber = { uid: 7 as number | null }
  const read = vi.fn(() => ({ current: 'parent' }))
  const ctx = { fiber, sessions: { list: { getSnapshot: read, subscribe(cb: () => void) { pending = cb; return vi.fn() } } } } as unknown as Context
  const list = sessionListOf(ctx)
  const last = list.getSnapshot()
  const off = list.subscribe(notify)
  pending()
  read.mockImplementation(() => { throw new Error('active read failed') })
  expect(() => list.getSnapshot()).toThrow('active read failed')
  fiber.uid = null
  pending()
  expect(list.getSnapshot()).toBe(last)
  expect(notify).toHaveBeenCalledTimes(1)
  expect(read).toHaveBeenCalledTimes(2)
  off()
})

it('survives remount, zero rows, clamping and automatic bottom scroll until a real return or fold', () => {
  const { signal } = new AbortController()
  const reader = { signal, key: 'tab/parent/child/9' }
  const box = { scrollTop: 0, clientHeight: 100, scrollHeight: 800 }
  const el = box as HTMLElement
  const first = readingPosition(reader)
  first.layout(el)
  expect(box.scrollTop).toBe(700)
  first.pause(el)
  first.manual(-1)
  const clock = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 7_000)
  box.scrollTop = 260
  first.scroll(el)
  first.endScroll()
  clock.mockRestore()
  const next = readingPosition(reader)
  box.scrollHeight = 100
  next.layout(el)
  next.scroll(el)
  box.scrollHeight = 900
  box.scrollTop = 800
  next.scroll(el)
  expect(box.scrollTop).toBe(260)
  for (const key of ['other/parent/child/9', 'tab/other/child/9', 'tab/parent/other/9', 'tab/parent/child/10']) {
    expect(readingPosition({ signal, key }).following).toBe(true)
  }
  expect(readingPosition({ ...reader, signal: new AbortController().signal }).following).toBe(true)
  next.drag(true)
  box.scrollTop = 425
  next.scroll(el)
  next.drag(false)
  box.scrollTop = 800
  next.scroll(el)
  expect(box.scrollTop).toBe(425)
  next.manual(1)
  box.scrollTop = 800
  next.scroll(el)
  expect(readingPosition(reader).following).toBe(true)
  next.pause(el)
  resetReading(reader)
  expect(readingPosition(reader).following).toBe(true)
})
