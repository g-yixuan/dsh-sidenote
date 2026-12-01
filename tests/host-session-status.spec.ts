import { Context as CordisContext, Service } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { registerSessionStatusSource, sessionStatusSource } from '../src/client/host/chat.ts'
import type { Context } from '../src/client/host/contracts.ts'

function status(running: boolean) {
  let snapshot = new Map([['parent', { running, pendingInteraction: 'approval' }]])
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    publish(running: boolean) {
      snapshot = new Map([['parent', { running, pendingInteraction: 'approval' }]])
      for (const listener of listeners) listener()
    },
    listenerCount: () => listeners.size,
  }
}

function installUiSession(root: CordisContext, legacy?: ReturnType<typeof status>) {
  return root.plugin({ name: 'ui-session', apply(ctx) {
    class UiSession extends Service {
      readonly sessionStatus = legacy
      constructor() { super(ctx, 'uiSession') }
    }
    new UiSession()
  } })
}

function installStatus(root: CordisContext, source: ReturnType<typeof status>) {
  return root.plugin({ name: 'session-status', inject: ['uiSession'], apply(ctx) {
    class SessionStatus extends Service {
      constructor() { super(ctx, 'uiSession.sessionStatus') }
      getSnapshot = source.getSnapshot
      subscribe = source.subscribe
    }
    new SessionStatus()
  } })
}

async function consumer(root: CordisContext) {
  let ctx!: Context
  const fiber = root.plugin({ name: 'sidenote', apply(injected) {
    ctx = injected as unknown as Context
    registerSessionStatusSource(ctx)
  } })
  await fiber.await()
  return { fiber, source: sessionStatusSource(ctx)! }
}

describe('host session status', () => {
  it('uses the ordinary Web property without a dedicated service dependency', async () => {
    const root = new CordisContext()
    const legacy = status(true)
    const ui = installUiSession(root, legacy)
    await ui.await()
    const { fiber, source } = await consumer(root)
    const notify = vi.fn()
    source.subscribe(notify)
    expect(source.getSnapshot().get('parent')).toEqual({ running: true, pendingInteraction: 'approval' })
    legacy.publish(false)
    expect(notify).toHaveBeenCalledOnce()
    expect(source.getSnapshot().get('parent')?.running).toBe(false)
    await fiber.dispose()
    expect(legacy.listenerCount()).toBe(0)
    await ui.dispose()
  })

  it('uses the independently registered Desktop service when present at startup', async () => {
    const root = new CordisContext()
    const ui = installUiSession(root)
    await ui.await()
    const dedicated = status(true)
    const service = installStatus(root, dedicated)
    await service.await()
    const { fiber, source } = await consumer(root)
    expect(source.getSnapshot().get('parent')).toEqual({ running: true, pendingInteraction: 'approval' })
    await fiber.dispose()
    expect(dedicated.listenerCount()).toBe(0)
    await service.dispose()
    await ui.dispose()
  })

  it('stays usable without status and updates subscribers on service arrival and removal', async () => {
    const root = new CordisContext()
    const { fiber, source } = await consumer(root)
    const notify = vi.fn()
    source.subscribe(notify)
    expect(source.getSnapshot().size).toBe(0)
    const empty = source.getSnapshot()
    expect(source.getSnapshot()).toBe(empty)
    const ui = installUiSession(root)
    await ui.await()
    const dedicated = status(true)
    const service = installStatus(root, dedicated)
    await service.await()
    await vi.waitFor(() => expect(source.getSnapshot().get('parent')?.running).toBe(true))
    expect(notify).toHaveBeenCalled()
    notify.mockClear()
    dedicated.publish(false)
    expect(notify).toHaveBeenCalledOnce()
    expect(source.getSnapshot().get('parent')?.running).toBe(false)
    await service.dispose()
    await vi.waitFor(() => expect(source.getSnapshot()).toBe(empty))
    expect(dedicated.listenerCount()).toBe(0)
    await fiber.dispose()
    await ui.dispose()
  })
})
