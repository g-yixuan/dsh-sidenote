import type { Context } from './contracts.ts'
import { sidebarRightOf } from './sidebar.ts'

/**
 * 原生右栏的 mounted 与 openTab 使用同一个当前会话。
 * 旧宿主才从会话列表或 DOM 读取；保留的其他会话 DOM 可能仍在页面中。
 */
export function currentSessionIdOf(ctx: Context): string {
  const mounted = sidebarRightOf(ctx)?.mounted
  if (mounted !== undefined) return mounted.getSnapshot() ?? ''
  try {
    const current = (ctx.sessions.list.getSnapshot() as { current?: unknown }).current
    if (typeof current === 'string' && current !== '') return current
  } catch {
    // 落 DOM 源。
  }
  if (typeof document === 'undefined') return ''
  return document.querySelector<HTMLElement>('[data-conversation-session]')?.dataset.conversationSession ?? ''
}
