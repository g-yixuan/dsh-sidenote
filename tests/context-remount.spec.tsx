/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { ContextProgress } from '../src/client/sidechat/ContextProgress.tsx'

it('keeps the position when the same native tab gets a new React tree, including an empty first commit', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const height = vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(100)
  const extent = vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
    return this.querySelector('[data-context-key]') ? 900 : 100
  })
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  const tab = new AbortController()
  const reader = { signal: tab.signal, address: 'side:first', key: 'tab/parent/child/42' }
  const render = async (key: string, empty = false) => {
    await act(async () => root.render(createElement(ContextProgress, {
      key, reader, id: 'context', live: false, entries: [], loading: empty, onRetry() {},
      history: empty ? [] : [{ key: 'request:3', kind: 'request', text: 'history' }],
    })))
    return node.querySelector<HTMLElement>('[data-sidenote-context-progress]')!
  }
  try {
    const old = await render('first')
    expect(old.scrollTop).toBe(800)
    await act(async () => {
      old.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -300 }))
      old.scrollTop = 500
      old.dispatchEvent(new Event('scroll'))
    })
    tab.abort()
    reader.signal = new AbortController().signal
    const next = await render('remount', true)
    expect(next).not.toBe(old)
    expect(next.scrollTop).toBe(0)
    await act(async () => { next.dispatchEvent(new Event('scroll')) })
    expect((await render('remount')).scrollTop).toBe(500)
    await act(async () => {
      next.scrollTop = 800
      next.dispatchEvent(new Event('scroll'))
    })
    expect(next.scrollTop).toBe(500)
    const { readingPosition } = await import('../src/client/sidechat/reading.ts')
    expect(readingPosition({ ...reader, address: 'side:other' }).following).toBe(true)
    await act(async () => {
      next.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'End' }))
      next.scrollTop = 800
      next.dispatchEvent(new Event('scroll'))
    })
    expect((await render('after-end')).scrollTop).toBe(800)
    expect(node.querySelector('button')).toBeNull()
  } finally {
    await act(async () => root.unmount())
    node.remove()
    height.mockRestore()
    extent.mockRestore()
    vi.unstubAllGlobals()
  }
})
