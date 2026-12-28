/** The native tab signal survives React remounts and ends at tab close. */
export interface Reader { signal: AbortSignal; key: string }
const positions = new WeakMap<AbortSignal, { key: string; top: number }>()

export function resetReading(reader?: Reader): void {
  if (reader && positions.get(reader.signal)?.key === reader.key) positions.delete(reader.signal)
}

export function readingPosition(reader?: Reader) {
  const saved = reader && !reader.signal.aborted ? positions.get(reader.signal) : undefined
  let top = saved && saved.key === reader?.key ? saved.top : undefined
  let direction = 0
  let dragging = false

  function remember(offset: number) {
    top = offset
    if (reader && !reader.signal.aborted) positions.set(reader.signal, { key: reader.key, top })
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
