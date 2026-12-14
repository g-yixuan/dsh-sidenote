/** Only the controller owns the projection and its usage records. */
import SidechatController from '@deepseek-ai/dsh-client-ui-sidechat'
import { TYPERT } from '@deepseek-ai/dsh-client-ui-sidechat/typert'
import { sidechatScope, type ForkScope } from './sidechat-scope.ts'
import { claimSidechat, type SidechatHost } from './ownership.ts'
import { apply as applySidenote } from './index.ts'

export { name, Config } from './index.ts'
export const inject = ['typert', 'loader', 'sessionProjections', 'agents']

interface Host extends SidechatHost, ForkScope {
  typert: { register(definition: unknown): void }
  plugin(controller: typeof SidechatController): PromiseLike<unknown>
}

export async function apply(ctx: Host): Promise<void> {
  const entry = ctx.fiber?.entry
  const original = entry?.options
  try {
    await claimSidechat(ctx)
    ctx.typert.register(TYPERT)
    await sidechatScope(ctx).plugin(SidechatController)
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
