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
      const service = scope.remote.sidechat
      // 0.4 exposes colon-qualified services and owns the precise cut on the host.
      const nativeCut = !!scope.get('remote:sidechat')
      scope.effect(() => bindSidechat(scope, {
        nativeCut, fork: request => service.fork(request), archiveUnused: request => service.archiveUnused(request),
      }), 'dsh-sidenote: sidechat service')
      applySidenote(scope)
    })
    await ui
  } catch (error) { await dispose(); throw error }
  return dispose
}
