/** @vitest-environment jsdom */
import { afterEach, expect, it, vi } from 'vitest'
import { claimSidechat, type SidechatHost } from '../src/ownership.ts'
import { bindSidechat, sidechatOf, forkSidechat, type SidechatRemote } from '../src/client/host/sidechat.ts'
import type { Context } from '../src/client/host/contracts.ts'
import { sideMenuItems, removeSideMenuItem } from '../src/client/sidechat/slash.ts'
import { recordClosedSideChat } from '../src/client/sidechat/recentClosed.ts'
import { retainSession } from '../src/client/host/chat.ts'
import { forkAndRegister } from '../src/client/sidechat/lifecycle.ts'

afterEach(() => { localStorage.clear(); sessionStorage.clear() })

function host() {
  const row = (name = '@deepseek-ai/dsh-client-ui-sidechat', disabled = false) => ({
    options: { id: 'ui-sidechat', name, disabled },
    get disabled() { return this.options.disabled },
    async update(options: { id: string; name: string; disabled: boolean }) { this.options = options },
  })
  const original = row()
  const inactive = row(undefined, true)
  const other = row('other')
  const entries = [original, inactive, other]
  let dispose!: () => Promise<void>
  let activate!: Parameters<SidechatHost['on']>[1]
  const ctx: SidechatHost = {
    loader: { entries: () => entries },
    effect: fn => { dispose = fn() },
    on: (_, fn) => { activate = fn },
  }
  return { ctx, original, inactive, other, entries, dispose: () => dispose(), add() {
    const late = row()
    entries.push(late)
    activate({ entry: late, uid: 1 })
    return late
  } }
}

it('只接管启用的官方入口，释放时只还原自己持有的原配置', async () => {
  const h = host()
  const before = h.original.options
  await claimSidechat(h.ctx)
  expect(h.original.disabled).toBe(true)
  expect(before.disabled).toBe(false)
  expect(h.other.disabled).toBe(false)
  const late = h.add()
  await Promise.resolve()
  expect(late.disabled).toBe(true)
  late.options = { ...late.options }
  await h.dispose()
  expect(h.original.options).toBe(before)
  expect(late.disabled).toBe(true)
  expect(h.inactive.disabled).toBe(true)
})

it('卸载时不会重新安装已被用户移除的官方入口', async () => {
  const h = host()
  await claimSidechat(h.ctx)
  h.entries.shift()
  await h.dispose()
  expect(h.original.disabled).toBe(true)
})

function environment() {
  const row = { origin: 'side', parentId: 'parent', updatedAt: 10, displayTitle: 'Official' }
  const list = {
    current: 'parent',
    byId: { child: row, archived: row, wrong: { ...row, parentId: 'other' }, parent: { retainedBy: { tab: 1 } } },
    projectionsBySession: { parent: { values: { sideConversations: ['child', 'wrong', 'child', 'archived', 'missing'] } } },
  }
  const sessions = { list: { getSnapshot: () => list }, refreshProjections: vi.fn(async () => {}), fork: vi.fn(), binding: () => undefined, retain: vi.fn() }
  const ctx = { sessions, get: () => undefined, workspaces: { list: { getSnapshot: () => ({ archivedSessionIds: ['archived'] }) } } } as unknown as Context
  const remote: SidechatRemote = { fork: vi.fn(async () => ({ ok: false as const, error: { message: 'refused' } })), archiveUnused: vi.fn() }
  const release = bindSidechat(ctx, remote)
  return { ctx, sessions, remote, release }
}

it('新浏览器按父会话索引恢复，保留本地移除语义和旧元数据', () => {
  const { ctx, sessions, release } = environment()
  expect(sessions.refreshProjections).toHaveBeenCalledWith('parent')
  const rows = () => sideMenuItems(ctx, 'parent').filter(item => item.kind === 'reopen')
  expect(rows().map(x => x.id)).toEqual(['child'])
  expect(removeSideMenuItem(ctx, 'parent', rows()[0]!)).toBe(true)
  expect(rows()).toEqual([])
  for (const childId of ['child', 'old', 'archived']) {
    recordClosedSideChat('parent', { childId, parentSessionId: 'parent', title: 'Local', closedAt: 20 })
  }
  expect(rows().map(x => x.id).sort()).toEqual(['child', 'old'])
  expect(rows().find(x => x.id === 'child')?.title).toBe('Local')
  release()
  expect(sidechatOf(ctx)).toBeUndefined()
})

it('请求 conversation，官方服务拒绝时不另建通用分支', async () => {
  const { ctx, sessions, remote, release } = environment()
  retainSession(ctx, 'child')
  expect(sessions.retain).toHaveBeenCalledWith('child', { source: 'dsh-sidenote', facets: { conversation: true } })
  await expect(forkAndRegister(ctx, 'parent', 'tab')).rejects.toThrow('refused')
  expect(sessions.fork).not.toHaveBeenCalled()
  remote.fork = vi.fn(async () => ({ ok: true as const, value: { sessionId: 'child' } }))
  await expect(forkSidechat(remote, 'parent', '侧边')).resolves.toBe('child')
  release()
})

it('忽略已排队但在接管释放后才执行的启用通知', async () => {
  const h = host()
  await claimSidechat(h.ctx)
  const late = h.add()
  await h.dispose()
  expect(late.disabled).toBe(false)
})

it('控制器启动失败会撤下本次客户端，配置保持原样', async () => {
  vi.doMock('@deepseek-ai/dsh-client-ui-sidechat', () => ({ default: class Controller {} }))
  vi.doMock('@deepseek-ai/dsh-client-ui-sidechat/typert', () => ({ TYPERT: {} }))
  try {
    const { apply } = await import('../src/native.ts')
    const h = host()
    const original = { name: 'dsh-sidenote', id: 'side-chat' }
    const update = vi.fn(async () => {})
    await expect(apply({
      ...h.ctx, fiber: { entry: { options: original, disabled: false, update } },
      sessionProjections: { getProjections: vi.fn(), snapshot: vi.fn() }, agents: { create: vi.fn() }, extend: vi.fn(),
      typert: { register() {} }, plugin: async () => { throw new Error('activation failed') },
    })).rejects.toThrow('activation failed')
    expect(update).toHaveBeenCalledWith({ ...original, disabled: true }, true)
    expect(original).not.toHaveProperty('disabled')
    await h.dispose()
    expect(h.original.disabled).toBe(false)
  } finally {
    vi.doUnmock('@deepseek-ai/dsh-client-ui-sidechat')
    vi.doUnmock('@deepseek-ai/dsh-client-ui-sidechat/typert')
  }
})
