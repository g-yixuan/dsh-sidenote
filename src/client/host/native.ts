/** The generated wire schema has no UI registrations. Mount it before any /side command. */
import remote from '@deepseek-ai/dsh-client-ui-sidechat/remote'
import { apply as applySidenote, inject as services } from '../index.tsx'
import type { Context } from './contracts.ts'
import { bindSidechat, type SidechatRemote } from './sidechat.ts'

export const inject = [...services, 'remote']

interface NativeClient {
  remote: { $mount(schema: typeof remote): Promise<() => Promise<void>> }
  inject(names: string[], setup: (scope: Context & { remote: { sidechat: SidechatRemote } }) => void): PromiseLike<unknown> & { dispose(): Promise<void> }
}

export async function apply(ctx: NativeClient): Promise<() => Promise<void>> {
  const unmount = await ctx.remote.$mount(remote)
  let ui: ReturnType<NativeClient['inject']> | undefined
  async function dispose(): Promise<void> {
    try { await ui?.dispose() } finally { await unmount() }
  }
  try {
    ui = ctx.inject([...inject, 'remote.sidechat'], scope => {
      scope.effect(() => bindSidechat(scope, scope.remote.sidechat), 'dsh-sidenote: sidechat service')
      applySidenote(scope)
    })
    await ui
  } catch (error) { await dispose(); throw error }
  return dispose
}
