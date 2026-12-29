import { expect, type Locator, type Page, type TestInfo } from '@playwright/test'

/** Observe the rendered pane only. Keep sampling through detached/empty frames. */
export async function traceReader(scroll: Locator) {
  return scroll.evaluateHandle(el => {
    const side = el.closest('[data-sidenote-chat-session]')!
    const id = side.getAttribute('data-sidenote-chat-session')
    const history: { ms: number; generation: number; rows: number; top: number; max: number }[] = []
    let last: Element | null = null
    let generation = 0
    const sample = () => {
      const current = document.querySelector(`[data-sidenote-chat-session="${id}"] [data-sidenote-context-progress]`)
      if (current && current !== last) generation++
      last = current
      const rows = current?.querySelectorAll('[data-context-kind]').length ?? 0
      const top = current?.scrollTop ?? -1
      const max = current ? current.scrollHeight - current.clientHeight : -1
      const prev = history.at(-1)
      if (!prev || generation !== prev.generation || rows !== prev.rows || prev.top !== top || prev.max !== max) {
        history.push({ ms: Math.round(performance.now()), generation, rows, top, max })
      }
    }
    const observer = new MutationObserver(sample)
    observer.observe(document.body, { subtree: true, childList: true })
    document.addEventListener('scroll', sample, true)
    sample()
    return () => {
      observer.disconnect()
      document.removeEventListener('scroll', sample, true)
      sample()
      return history
    }
  })
}

export async function desktopReading(page: Page, side: Locator, info: TestInfo) {
  const child = await side.getAttribute('data-sidenote-chat-session')
  const toggle = side.locator('[data-sidenote-main-context] > button')
  if (await toggle.getAttribute('aria-expanded') === 'true') await toggle.click()
  const input = side.locator('[data-composer-input]')
  await input.fill('Preserve this reading position [e2e:hold]')
  await input.press('Enter')
  const stop = side.getByRole('button', { name: /^(Stop generating|停止生成)$/ })
  await expect(stop).toBeVisible({ timeout: 20_000 })
  await toggle.click()
  const scroll = side.locator('[data-sidenote-context-progress]')
  const distance = () => scroll.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight)
  await expect.poll(distance).toBeLessThan(2)
  const top = await scroll.evaluate(el => el.scrollTop)
  expect(top).toBeGreaterThan(100)
  const finish = await traceReader(scroll)
  try {
    await scroll.hover()
    await page.mouse.wheel(0, -240)
    await expect.poll(distance).toBeGreaterThan(100)
    await page.waitForTimeout(400)
    const reading = await scroll.evaluate(el => el.scrollTop)
    await page.screenshot({ path: info.outputPath('reading-before.png'), timeout: 45_000 })
    await expect(stop).toHaveCount(0, { timeout: 65_000 })
    await expect(side).toHaveAttribute('data-sidenote-chat-session', child!)
    await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBeCloseTo(reading, 0)
    await page.screenshot({ path: info.outputPath('reading-after.png'), timeout: 45_000 })
    await toggle.click()
    await toggle.click()
    await expect.poll(distance).toBeLessThan(2)
  } finally {
    await info.attach('reading-trace', { body: JSON.stringify(await finish.evaluate(done => done())), contentType: 'application/json' })
  }
}
