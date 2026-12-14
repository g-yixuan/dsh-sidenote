import { expect, it, vi } from 'vitest'
import { sidechatScope, type ForkScope } from '../src/sidechat-scope.ts'

function scope(modern: boolean): ForkScope {
  return {
    sessionProjections: { snapshot: vi.fn(), ...(modern ? { getProjections: vi.fn() } : {}) },
    agents: { create: vi.fn() },
    extend(properties) { return Object.assign(Object.create(this), properties) },
  }
}

it('keeps the native scope on hosts with getProjections', () => {
  const host = scope(true)
  expect(sidechatScope(host)).toBe(host)
})

it('adapts only the child setup and reads projections from its own registry', () => {
  const host = scope(false), child = scope(false)
  const agent = {}, session = {}, keys = ['todos', 'plan', 'goal']
  const state = { values: { plan: { active: true } } }
  const read = vi.spyOn(child.sessionProjections, 'snapshot').mockReturnValue(state)
  vi.mocked(host.agents.create).mockImplementation(options => options.setup(child, agent))
  const controller = sidechatScope(host)
  const result = controller.agents.create({
    setup(ctx, current) {
      expect(current).toBe(agent)
      return ctx.sessionProjections.getProjections!(session, keys)
    },
  })
  expect(result).toBe(state)
  expect(read).toHaveBeenCalledWith(session, keys)
  expect(host.sessionProjections.snapshot).not.toHaveBeenCalled()
  expect(host.sessionProjections.getProjections).toBeUndefined()
  expect(child.sessionProjections.getProjections).toBeUndefined()
  expect(controller.agents).not.toBe(host.agents)
})
