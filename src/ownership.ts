// A static overlay only reaches earlier rows. Claim the exact package at
// runtime in either install order, leaving the persisted profile untouched.
const official = '@deepseek-ai/dsh-client-ui-sidechat'
interface Options { id: string; name: string; disabled?: boolean }
interface Entry {
  readonly options: Options
  readonly disabled: boolean
  update(options: Options, replace: true): Promise<void>
}
export interface SidechatHost {
  fiber?: { entry?: Entry }
  loader: { entries(): Iterable<Entry> }
  effect(action: () => () => Promise<void>, label: string): unknown
  on(event: 'internal/plugin', fn: (fiber: { entry?: Entry; uid?: number }) => void): void
}

export async function claimSidechat(ctx: SidechatHost): Promise<void> {
  // Replace options rather than merging into the profile's own config object.
  // A later config change replaces the object and invalidates our restore.
  let active = true
  const held = new Map<Entry, { original: Options; override: Options }>()
  const claim = async (entry: Entry) => {
    if (!active || entry.options.name !== official || entry.disabled) return
    const original = entry.options
    const override = { ...original, disabled: true }
    held.set(entry, { original, override })
    await entry.update(override, true)
  }
  ctx.effect(() => async () => {
    active = false
    const live = new Set(ctx.loader.entries())
    for (const [entry, { original, override }] of held) {
      if (live.has(entry) && entry.options === override && entry.options.disabled === true) await entry.update(original, true)
    }
    held.clear()
  }, 'dsh-sidenote: release official sidechat')
  ctx.on('internal/plugin', ({ entry, uid }) => {
    if (!uid || entry?.options.name !== official || entry.disabled) return
    queueMicrotask(() => { void claim(entry).catch(error => console.warn('[dsh-sidenote] 侧聊接管失败', error)) })
  })
  for (const entry of ctx.loader.entries()) await claim(entry)
}
