/** Only the controller owns the projection and its usage records. */
import { sidechatScope, type ForkScope, type SessionController, withSideCut } from './sidechat-scope.ts'
import { claimSidechat, type SidechatHost } from './ownership.ts'
import { apply as applySidenote } from './index.ts'

export { name, Config } from './index.ts'
export const inject = ['typert', 'loader', 'sessionProjections', 'agents', 'sessionController']

interface Host extends SidechatHost, ForkScope {
  typert: { register(definition: unknown): void }
  sessionController?: SessionController
  plugin(controller: unknown): PromiseLike<unknown>
}

export async function apply(ctx: Host): Promise<void> {
  const entry = ctx.fiber?.entry
  const original = entry?.options
  try {
    await claimSidechat(ctx)
    // Each controller imports its own generation of the host APIs. Never load
    // the other one, even transiently, on hosts missing those exports.
    if (typeof ctx.sessionController?.forkSession === 'function') {
      const { default: Controller } = await import('dsh-sidechat-controller-04')
      const { TYPERT } = await import('dsh-sidechat-controller-04/typert')
      ctx.typert.register(TYPERT)
      await ctx.extend({ sessionController: withSideCut(ctx.sessionController) }).plugin(Controller)
    } else {
      const { default: Controller } = await import('@deepseek-ai/dsh-client-ui-sidechat')
      const { TYPERT } = await import('@deepseek-ai/dsh-client-ui-sidechat/typert')
      ctx.typert.register(TYPERT)
      await sidechatScope(ctx).plugin(Controller)
    }
    applySidenote(ctx)
  } catch (error) {
    // A failed host fiber can still advertise its UI. Withdraw only this
    // activation, without waiting on our own disposal or persisting a patch.
    if (entry && original?.name === 'dsh-sidenote' && entry.options === original) {
      void entry.update({ ...original, disabled: true }, true).catch(reason => console.warn('[dsh-sidenote] 撤回客户端失败', reason))
    }
    throw error
  }
}
