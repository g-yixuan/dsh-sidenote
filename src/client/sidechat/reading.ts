/** An activation can disappear while the native tab remains in the layout.
 * Keep only offsets in this page, never in persistent or cross-window storage.
 * A tab without a stable address can only reuse its own live signal. */
export interface Reader { signal: AbortSignal; key: string; address?: string }
type Page = Window & { __sidenoteReading?: Map<string, number> }
const local = new WeakMap<AbortSignal, Map<string, number>>()

function positions(reader: Reader) {
  if (reader.address && typeof window !== 'undefined') {
    const page = window as Page
    return page.__sidenoteReading ??= new Map<string, number>()
  }
  let current = local.get(reader.signal)
  if (!current) local.set(reader.signal, current = new Map())
  return current
}

function identity(reader: Reader) {
  return JSON.stringify([reader.address, reader.key])
}

export function resetReading(reader?: Reader): void {
  if (reader && !reader.signal.aborted) positions(reader).delete(identity(reader))
}

export function readingPosition(reader?: Reader) {
  let top = reader && !reader.signal.aborted ? positions(reader).get(identity(reader)) : undefined
  let direction = 0
  let dragging = false

  function remember(offset: number) {
    top = offset
    if (!reader || reader.signal.aborted) return
    const offsets = positions(reader)
    const key = identity(reader)
    offsets.delete(key)
    offsets.set(key, offset)
    // Bound abandoned entries even if the host removes a tab during disposal.
    if (offsets.size > 128) offsets.delete(offsets.keys().next().value!)
  }
  function resume() {
    top = undefined
    direction = 0
    resetReading(reader)
  }
  function layout(el: HTMLElement) {
    if (!el.clientHeight || dragging) return
    const max = Math.max(0, el.scrollHeight - el.clientHeight)
    const target = Math.min(top ?? max, max)
    // Temporary placeholders clamp scrollTop without changing the saved offset.
    if (Math.abs(target - el.scrollTop) > 0.5) el.scrollTop = target
  }
  return {
    pause(el: HTMLElement) {
      if (top === undefined && el.clientHeight && el.scrollHeight > el.clientHeight) remember(el.scrollTop)
    },
    manual(delta: number) {
      direction = Math.sign(delta)
    },
    endScroll() {
      direction = 0
    },
    drag(active: boolean) {
      if (dragging === active) return
      dragging = active
      direction = 0
    },
    resume,
    layout,
    scroll(el: HTMLElement) {
      const max = el.scrollHeight - el.clientHeight
      if (max <= 0 || !el.clientHeight) return
      const delta = el.scrollTop - (top ?? max)
      if (dragging || (direction !== 0 && direction === Math.sign(delta))) {
        if (max - el.scrollTop < 16 && delta >= 0) resume()
        else remember(el.scrollTop)
      } else if (top !== undefined) layout(el)
    },
    get following() { return top === undefined },
  }
}
