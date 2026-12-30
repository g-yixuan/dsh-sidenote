import { expect, type Locator, type Page } from '@playwright/test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'

export async function registerSeedWorkspace(): Promise<void> {
  const { createHostApi, hostRpc } = await import('./host')
  const workspace = process.env.DSH_E2E_WORKSPACE
  if (!workspace || !process.env.DSH_E2E_SEED_SESSION) throw new Error('Run via scripts/e2e-mount.sh with a seeded workspace')
  const api = await createHostApi()
  await hostRpc(api, 'workspace.create', { path: workspace })
  await api.dispose()
}

/** Keyless onboarding is optional; when present, every takeover must close. */
export async function dismissOnboarding(page: Page): Promise<void> {
  const names = /^(Continue|Configure later|继续|稍后配置|稍后再说)$/
  const mask = page.locator('[class*="_mask_"]')
  for (let round = 0; round < 10; round++) {
    const buttons = page.getByRole('button', { name: names })
    if (await buttons.count() === 0) break
    // A registered local provider can complete onboarding automatically while
    // its disabled Continue is on screen. Wait for enabled OR genuinely gone.
    await expect.poll(() => buttons.evaluateAll(elements => {
      const last = elements.at(-1)
      return last === undefined ? 'gone' : last instanceof HTMLButtonElement && !last.disabled ? 'ready' : 'loading'
    }), { timeout: 15_000 }).not.toBe('loading')
    if (await buttons.count() === 0) break
    try { await buttons.last().click({ timeout: 2_000 }) } catch (error) {
      if (await buttons.count() !== 0) throw error
    }
  }
  await expect(mask).toHaveCount(0, { timeout: 15_000 })
}

export async function openSeedSession(page: Page, { clickTimeout = 15_000, clickById = false } = {}): Promise<void> {
  const seed = process.env.DSH_E2E_SEED_SESSION
  if (!seed) throw new Error('Missing DSH_E2E_SEED_SESSION')
  const open = page.getByRole('button', { name: /^(Open sidebar|打开侧(?:边)?栏)$/ }).first()
  if (await open.isVisible()) await open.click({ timeout: clickTimeout })
  const byId = page.locator(`[role="treeitem"][data-row-key="session:${seed}"]`)
  // A fresh browser can start with the seed workspace collapsed after the
  // preceding test opened a blank session. Expand only that workspace.
  if (await byId.count() === 0) {
    const workspace = page.getByRole('treeitem', { name: /^workspace(?:\s|$)/i })
    await expect(workspace).toBeVisible({ timeout: 15_000 })
    if (await workspace.getAttribute('aria-expanded') === 'false') await workspace.click({ timeout: clickTimeout })
    await expect(workspace).toHaveAttribute('aria-expanded', 'true', { timeout: clickTimeout })
  }
  // Both maintained hosts expose stable row identities. Native pagination
  // controls can disappear while the list updates; wait for the target or an
  // expansion control instead of falling back to identically titled children.
  const overflow = page.locator('button[data-row-key^="overflow:"][aria-expanded="false"]')
  for (let round = 0; round < 20; round++) {
    await expect.poll(async () => await byId.count() > 0 || await overflow.count() > 0, { timeout: 30_000 }).toBe(true)
    if (await byId.count() > 0) break
    const label = await overflow.first().textContent()
    await overflow.first().click({ timeout: clickTimeout })
    await expect.poll(async () => await byId.count() > 0 || await overflow.count() > 0 && await overflow.first().textContent() !== label).toBe(true)
  }
  await expect(byId).toHaveCount(1)
  const target = clickById ? byId : byId.getByText('Side chat plugin review', { exact: true })
  await target.click({ timeout: clickTimeout })
  const conversation = page.locator('[data-conversation-session]').first()
  await expect(conversation).toHaveAttribute('data-conversation-session', seed)
  const history = conversation.locator('[data-chat-flow-kind="assistant-step"]').filter({ hasText: 'full history snapshot' }).first()
  await loadEarlierUntil(conversation, history)
}

export async function prepareSeedPage(page: Page): Promise<void> {
  const { gotoPage } = await import('./host')
  await gotoPage(page)
  await expect(page.locator('#root > *')).not.toHaveCount(0, { timeout: 90_000 })
  // The shell can paint before the welcome settings finish loading. Only an
  // opened, nonblank session proves readiness; retry its real action if a late
  // onboarding dialog intercepts it, rather than waiting for an absent dialog.
  await expect(async () => {
    await dismissOnboarding(page)
    await openSeedSession(page, { clickTimeout: 2_000 })
  }).toPass({ timeout: 90_000, intervals: [250] })
}

/** New hosts put Settings inside the account menu; legacy hosts expose a button. */
export async function openGeneralSettings(page: Page): Promise<void> {
  const settings = page.getByRole('button', { name: /^(Settings|设置)$/ })
  if (await settings.count() > 0) await settings.click()
  else {
    await page.getByRole('button', { name: /^(Account menu|账号菜单)$/ }).click()
    await page.getByRole('menuitem', { name: /^(Settings|设置)$/ }).click()
  }
  await page.getByRole('button', { name: /^(General(?: settings)?|通用设置|常规)$/i }).click()
}

export const sideChatOf = (page: Page) => page.locator('[data-sidenote-chat-session]:visible')
export const USER_BUBBLE = ':is([data-message-bubble], [class$="_bubble"])'

/** Both the transcript and its turn rail are paged. Embedded views have no
 * rail at all; the native Load earlier control works for both presentations. */
export async function loadEarlierUntil(view: Locator, target: Locator): Promise<void> {
  const earlier = view.getByRole('button', { name: /^(Load earlier|加载更早)$/ })
  for (let pageIndex = 0; pageIndex < 20 && await target.count() === 0; pageIndex++) {
    await expect.poll(async () => await target.count() > 0 || await earlier.count() > 0, { timeout: 30_000 }).toBe(true)
    if (await target.count() > 0) break
    const firstKey = await view.locator('[data-chat-flow-key]').first().getAttribute('data-chat-flow-key')
    await expect(earlier).toBeEnabled()
    // Setup invokes the native control without scrolling into its auto-preload
    // threshold first (which can remove this very button during pointer click).
    await earlier.dispatchEvent('click')
    await expect.poll(async () => await target.count() > 0 || await view.locator('[data-chat-flow-key]').first().getAttribute('data-chat-flow-key') !== firstKey).toBe(true)
  }
  await expect(target).toBeAttached()
  await view.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
}

/** Express reader intent with real wheel input. Direct DOM scrolling is owned
 * by the native follow/restore policy and may be reversed on its next layout. */
export async function revealForReading(page: Page, target: Locator): Promise<void> {
  await expect(async () => {
    const view = await target.evaluate(el => {
      const scroll = el.closest('[data-sidenote-context-progress]') ?? el.closest('[data-conversation-scroll]')!
      const viewport = scroll.getBoundingClientRect(), rect = el.getBoundingClientRect()
      const top = viewport.top + 12
      const bottom = (scroll.querySelector('[data-composer-seat]')?.getBoundingClientRect().top ?? viewport.bottom) - 12
      const end = rect.top + Math.min(rect.height, bottom - top)
      // The content center can open a portaled quote preview that consumes the wheel.
      return { x: viewport.left + 8, y: (top + bottom) / 2,
        delta: rect.top < top ? rect.top - top : end > bottom ? end - bottom : 0 }
    })
    if (Math.abs(view.delta) <= 2) return
    await page.mouse.move(view.x, view.y)
    await page.mouse.wheel(0, view.delta)
    await target.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    // Re-evaluate after the wheel's native scroll/reader sampling settles.
    expect(view.delta).toBe(0)
  }).toPass({ timeout: 8_000 })
}

/** A final screenshot misses a one-frame flash of the serialized context. */
export async function watchComposerFrames(input: Locator) {
  const monitor = await input.evaluateHandle(editor => {
    if (!(editor instanceof HTMLElement)) throw new Error('Expected the native composer input')
    const initial = editor.getBoundingClientRect().height
    let peak = initial, frames = 0, exposed = false, frame: number
    const sample = () => {
      if (!editor.isConnected) return
      frames++
      peak = Math.max(peak, editor.getBoundingClientRect().height)
      if (/<(?:sidenote-context|mainline-progress-snapshot)\b/.test(editor.innerText)) exposed = true
      frame = requestAnimationFrame(sample)
    }
    frame = requestAnimationFrame(sample)
    return () => {
      cancelAnimationFrame(frame)
      return { initial, peak, frames, exposed }
    }
  })
  return async () => {
    const result = await monitor.evaluate(stop => stop())
    await monitor.dispose()
    expect(result.frames).toBeGreaterThan(0)
    expect(result.exposed).toBe(false)
    expect(result.peak).toBeLessThanOrEqual(result.initial + 1)
  }
}

/** Exercise selection with real pointer events, including the host's scrolling. */
export async function dragText(page: Page, body: Locator, text: string): Promise<void> {
  await revealForReading(page, body.getByText(text, { exact: false }).first())
  let points: { x1: number; y1: number; x2: number; y2: number } | null = null
  await expect(async () => {
    await body.getByText(text, { exact: false }).first().scrollIntoViewIfNeeded()
    await body.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    points = await selectionPoints(body, text)
    expect(points).not.toBeNull()
  }).toPass({ timeout: 5_000 })
  await page.mouse.move(points!.x1, points!.y1); await page.mouse.down()
  await page.mouse.move(points!.x2, points!.y2, { steps: 12 }); await page.mouse.up()
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toContain(text)
}

async function selectionPoints(body: Locator, text: string) {
  return body.evaluate((el, needle) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = (node.textContent ?? '').indexOf(needle)
      if (at < 0) continue
      const first = document.createRange(), last = document.createRange()
      first.setStart(node, at); first.setEnd(node, at + 1)
      last.setStart(node, at + needle.length - 1); last.setEnd(node, at + needle.length)
      const a = first.getBoundingClientRect(), b = last.getBoundingClientRect()
      const points = { x1: a.left + 0.1, y1: a.top + a.height / 2, x2: b.right - 0.1, y2: b.top + b.height / 2 }
      if (!el.contains(document.elementFromPoint(points.x1, points.y1)) || !el.contains(document.elementFromPoint(points.x2, points.y2))) return null
      return points
    }
    return null
  }, text)
}

/** Cross two on-screen replies with the same real drag path as local selections. */
export async function dragBetween(page: Page, first: Locator, firstText: string, last: Locator, lastText: string): Promise<void> {
  await revealForReading(page, first.getByText(firstText, { exact: false }).first())
  await revealForReading(page, last.getByText(lastText, { exact: false }).first())
  const start = await selectionPoints(first, firstText), end = await selectionPoints(last, lastText)
  expect(start).not.toBeNull(); expect(end).not.toBeNull()
  // Collapse an earlier selection before dragging, rather than dragging its text.
  await page.mouse.click(end!.x2, end!.y2)
  await page.mouse.move(start!.x1, start!.y1); await page.mouse.down()
  await page.mouse.move(end!.x2, end!.y2, { steps: 16 }); await page.mouse.up()
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toContain(firstText)
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toContain(lastText)
}

export async function selectModel(page: Page, view: Locator, name: string, force = false): Promise<void> {
  const button = view.getByRole('button', { name: /^(Select model|选择模型|请选择模型)/ })
  if (!force && (await button.getAttribute('aria-label'))?.includes(name)) return
  await button.click()
  const choice = page.getByRole('menuitemradio', { name })
  const modelMenu = page.getByRole('menuitem', { name: /^(Model |模型)/ })
  await expect(choice.or(modelMenu)).toBeVisible()
  if (await choice.count() === 0) await modelMenu.click()
  await choice.click()
  await expect(button).toHaveAttribute('aria-label', new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
}

function decodeLog(bytes: Buffer, compressed: boolean): string {
  if (!compressed) return bytes.toString('utf8')
  const frames: Buffer[] = []
  while (bytes.length > 0) {
    // Node stops at one zstd frame. info exposes its consumed input; the
    // @types/node return type does not yet reflect the info=true overload.
    const decoded = zstdDecompressSync(bytes, { info: true }) as unknown as { buffer: Buffer; engine: { bytesWritten: number } }
    if (decoded.engine.bytesWritten <= 0) throw new Error('zstd log decoder made no progress')
    frames.push(decoded.buffer)
    bytes = bytes.subarray(decoded.engine.bytesWritten)
  }
  return Buffer.concat(frames).toString('utf8')
}

/** Shared legacy/native requirement: a real child, replayed history and an input. */
export async function openSideChat(page: Page): Promise<string> {
  await page.getByRole('button', { name: /Open a side chat|打开侧边聊天/ }).first().click()
  const side = sideChatOf(page)
  await expect(side).toHaveCount(1, { timeout: 30_000 })
  const child = await side.getAttribute('data-sidenote-chat-session')
  expect(child).toBeTruthy()
  expect(child).not.toBe(process.env.DSH_E2E_SEED_SESSION)
  await expect(side.locator('[data-composer-input]')).toBeVisible()
  const history = side.getByText(/full history snapshot/).first()
  const toggle = side.getByRole('button', { name: /Main conversation context|主线上下文/ })
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click({ timeout: 15_000 })
  const checkpoint = side.getByText(/^(Latest compaction summary|最新压缩摘要)$/)
  await loadEarlierUntil(side, history.or(checkpoint))
  await expect(history.or(checkpoint)).toBeVisible()
  return child!
}

/** Only the isolated host's durable log is read, never the user's DSH_HOME. */
export function sessionEventsOf(sessionId: string): Array<{ type: string; seq: number; data: Record<string, any> }> {
  const home = process.env.DSH_E2E_HOME
  if (!home) throw new Error('Missing isolated DSH_E2E_HOME')
  const projects = join(home, 'sessions')
  for (const project of readdirSync(projects, { withFileTypes: true })) {
    if (!project.isDirectory()) continue
    const sessions = join(projects, project.name)
    if (!readdirSync(sessions).includes(sessionId)) continue
    const dir = join(sessions, sessionId)
    // A migrated seed can keep v0 beside the current v1/v4 log; use the newest format.
    const files = readdirSync(dir).filter(name => /^session(?:\.v\d+)?\.jsonl(?:\.zstd)?$/.test(name))
      .sort((a, b) => Number(b.match(/\.v(\d+)/)?.[1] ?? 0) - Number(a.match(/\.v(\d+)/)?.[1] ?? 0))
    if (files.length === 0) return []
    const file = files[0]!
    const bytes = readFileSync(join(dir, file))
    const events = decodeLog(bytes, file.endsWith('.zstd')).trim().split('\n').map(line => JSON.parse(line))
    return events
  }
  return []
}

export function userMessageContentsOf(sessionId: string): Array<Array<{ type: string; text?: string }>> {
  return sessionEventsOf(sessionId).filter(e => e.type === 'user/steering' || (e.type === 'user/message' && e.data.source?.kind === 'user')).map(e => e.data.content ?? [])
}

export function userMessagesOf(sessionId: string): string[] {
  return userMessageContentsOf(sessionId).map(content => content.filter(block => block.type === 'text').map(block => block.text ?? '').join('\n'))
}

export async function freshParent(page: Page) {
  await prepareSeedPage(page)
  // A fresh browser still sees siblings indexed by previous tests on the same source.
  const original = await page.locator('[data-conversation-session]').first().getAttribute('data-conversation-session')
  await page.getByRole('button', { name: /^(Branch into a new conversation|在新对话中分支)$/ }).first().click()
  await expect(page.locator('[data-conversation-session]').first()).not.toHaveAttribute('data-conversation-session', original!)
  return (await page.locator('[data-conversation-session]').first().getAttribute('data-conversation-session'))!
}
