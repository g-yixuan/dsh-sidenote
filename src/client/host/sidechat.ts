import type { Context } from './contracts.ts'
import { rootContext } from './sidebar.ts'

type Result<T> = { ok: true; value: T } | { ok: false; error: { message: string } }
export interface SidechatRemote {
  readonly nativeCut?: boolean
  fork(request: { sessionId: string; titlePrefix: string }): Promise<Result<{ sessionId: string }>>
  archiveUnused(request: { sessionId: string }): Promise<Result<{ archived: boolean }>>
}

const services = new WeakMap<Context, SidechatRemote>()

export function bindSidechat(ctx: Context, service: SidechatRemote): () => void {
  // Already retained sessions predate the new projection on a live install.
  for (const [id, row] of Object.entries(ctx.sessions.list.getSnapshot().byId ?? {})) {
    if (!Object.values(row?.retainedBy ?? {}).some(count => count > 0)) continue
    void ctx.sessions.refreshProjections?.(id).catch(error => console.warn('[dsh-sidenote] 刷新侧聊索引失败', error))
  }
  services.set(ctx, service)
  return () => { services.delete(ctx) }
}

export function sidechatOf(ctx: Context): SidechatRemote | undefined {
  return services.get(rootContext(ctx))
}

export async function forkSidechat(service: SidechatRemote, sessionId: string, titlePrefix: string): Promise<string> {
  const result = await service.fork({ sessionId, titlePrefix })
  if (!result.ok) throw new Error(result.error.message)
  return result.value.sessionId
}

/** Ask the host to check the durable usage events before archiving. */
export async function archiveUnused(service: SidechatRemote, sessionId: string): Promise<void> {
  try {
    const result = await service.archiveUnused({ sessionId })
    if (!result.ok) throw new Error(result.error.message)
  } catch (error) {
    console.warn('[dsh-sidenote] 未能归档空侧聊', error)
  }
}
