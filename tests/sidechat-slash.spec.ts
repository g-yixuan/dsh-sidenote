import { Context as CordisContext, Service } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import type { Context } from '../src/client/host/contracts.ts'
import { registerSideCommand } from '../src/client/sidechat/slash.ts'

it('registers /side when the optional command service appears and removes it when it leaves', async () => {
  const root = new CordisContext()
  const overlayRemoved = vi.fn()
  const overlay = vi.fn(() => overlayRemoved)
  const slots = root.plugin({ name: 'slots', apply(ctx) {
    class Slots extends Service {
      constructor() { super(ctx, 'slots') }
      inject = overlay
    }
    new Slots()
  } })
  await slots.await()
  const commands = new Set<string>()
  const installCommands = () => root.plugin({ name: 'commands', apply(ctx) {
    class Commands extends Service {
      constructor() { super(ctx, 'commandUi') }
      register({ name }: { name: string }) {
        commands.add(name)
        return () => { commands.delete(name) }
      }
    }
    new Commands()
  } })
  const consumer = root.plugin({ name: 'sidenote', inject: ['slots'], apply(ctx) {
    registerSideCommand(ctx as unknown as Context)
  } })
  await consumer.await()
  expect(commands.size).toBe(0)
  const first = installCommands()
  await first.await()
  expect([...commands]).toEqual(['side', '侧边'])
  expect(overlay).toHaveBeenCalledTimes(1)
  await first.dispose()
  expect(commands.size).toBe(0)
  expect(overlayRemoved).toHaveBeenCalledTimes(1)
  const second = installCommands()
  await second.await()
  expect([...commands]).toEqual(['side', '侧边'])
  await consumer.dispose()
  expect(commands.size).toBe(0)
  expect(overlayRemoved).toHaveBeenCalledTimes(2)
  await second.dispose()
  await slots.dispose()
})
