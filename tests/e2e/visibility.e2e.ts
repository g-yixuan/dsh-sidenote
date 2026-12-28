import { expect, test, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { openSideChat, prepareSeedPage, registerSeedWorkspace, sideChatOf, userMessagesOf, openGeneralSettings, selectModel } from './journey'

test.beforeAll(registerSeedWorkspace)

declare global {
  interface Window { __sidenoteListObservations: Array<{ keys: string[]; titled: number }> }
}

/** Observe the actual workspace search stream. Match each reply to its
 * socket and request id, including when the same query is issued again. */
function watchSearch(page: Page, marker: string) {
  const batches: { ids: string[]; done: boolean; available?: boolean }[] = []
  page.on('websocket', socket => {
    const pending = new Map<string, typeof batches[number]>()
    socket.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string' || !payload.includes(marker) || !payload.includes('searchStream')) return
      const request = JSON.parse(payload)
      if (request.type !== 'open' || request.payload?.args?.request?.query !== marker) return
      const batch = { ids: [], done: false }
      pending.set(request.streamId, batch)
      batches.push(batch)
    })
    socket.on('framereceived', ({ payload }) => {
      if (!pending.size || typeof payload !== 'string' || !payload.startsWith('{')) return
      const frame = JSON.parse(payload)
      const batch = pending.get(frame.streamId)
      if (!batch || frame.type !== 'item') return
      if (frame.value.type === 'matches') {
        for (const item of frame.value.items) batch.ids.push(item.sessionId)
      }
      if (frame.value.type === 'done') {
        batch.done = true
        batch.available = frame.value.available
        pending.delete(frame.streamId)
      }
    })
  })
  return batches
}

async function observeList(page: Page): Promise<number> {
  return page.evaluate(() => {
    window.__sidenoteListObservations = []
    const sample = () => {
      const rows = [...document.querySelectorAll('[role="treeitem"]')]
      const record = {
        keys: rows.map(row => row.getAttribute('data-row-key') ?? ''),
        titled: rows.filter(row => row.textContent?.includes('Side chat plugin review')).length,
      }
      window.__sidenoteListObservations.push(record)
      return record.titled
    }
    new MutationObserver(sample).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-row-key'] })
    return sample()
  })
}

test('side session visibility: creation never flashes, hidden chats run, and a saved copy appears', async ({ page, browser }) => {
  const marker = 'sidenote' + randomUUID().replaceAll('-', '')
  const stream = /^0\.4\.0-(alpha\.[23]|rc\.1)$/.test(process.env.DSH_EXPECTED_VERSION ?? '')
  const batches = watchSearch(page, marker)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(String(error)))
  await prepareSeedPage(page)
  const forked: string[] = []
  // Hold the response while real host catalog events are free to reach the UI.
  await page.route(/\/api\/[^?]*(?:\/|\.)fork$/, async route => {
    const response = await route.fetch()
    const value = (await response.json()).result?.value
    if (value?.sessionId) forked.push(value.sessionId)
    await new Promise(resolve => setTimeout(resolve, 250))
    await route.fulfill({ response })
  })
  // #119: a client already viewing the parent must not depend on the creator's browser storage.
  const peer = await browser.newPage()
  await prepareSeedPage(peer)
  await observeList(peer)
  const baseline = await observeList(page)
  const child = await openSideChat(page)
  expect(forked).toContain(child)
  const observations = await page.evaluate(() => window.__sidenoteListObservations)
  expect(observations.length).toBeGreaterThan(1)
  expect(observations.some(frame => frame.keys.includes(`session:${child}`))).toBe(false)
  expect(Math.max(...observations.map(frame => frame.titled))).toBeLessThanOrEqual(baseline)
  const row = page.locator(`[role="treeitem"][data-row-key="session:${child}"]`)
  await expect(row).toHaveCount(0)

  const side = sideChatOf(page)
  await selectModel(page, side, 'Controlled E2E')
  const replies = side.getByText('Controlled E2E reply. This complete assistant response supports quote selection.', { exact: true })
  const inheritedReplies = await replies.count()
  const message = 'Hidden side session can run before saving a visible copy ' + marker
  const input = side.locator('[data-composer-input]')
  await input.fill(message); await input.press('Enter')
  await expect.poll(() => userMessagesOf(child).some(text => text.includes(message)), { timeout: 30_000 }).toBe(true)
  await expect(replies).toHaveCount(inheritedReplies + 1)
  await expect(replies.last()).toBeVisible()
  await expect(side.getByRole('button', { name: /^(Stop generating|停止生成)$/ })).toHaveCount(0)
  expect(userMessagesOf(process.env.DSH_E2E_SEED_SESSION!).some(text => text.includes(message))).toBe(false)
  await expect(row).toHaveCount(0)

  const peerRow = peer.locator(`[data-row-key="session:${child}"]`)
  const peerFrames = await peer.evaluate(() => window.__sidenoteListObservations)
  expect(peerFrames.some(frame => frame.keys.includes(`session:${child}`))).toBe(false)
  await peer.reload()
  await expect(peer.locator(`[data-conversation-session="${process.env.DSH_E2E_SEED_SESSION!}"]`)).toBeVisible()
  await expect(peerRow).toHaveCount(0)
  await peer.close()

  await page.getByRole('button', { name: /^(Search sessions|搜索会话)$/ }).click()
  const search = page.getByPlaceholder(/Search session names|Search sessions|搜索会话/)
  await search.fill('Side chat plugin review')
  await expect(row).toHaveCount(0)
  await page.screenshot({ path: 'test-results/visibility-hidden-search.png' })
  if (stream) {
    await search.fill(marker)
    await expect.poll(() => batches.some(batch => batch.done && batch.available), { timeout: 20_000 }).toBe(true)
    expect(batches.flatMap(batch => batch.ids)).toEqual([])
    await expect(row).toHaveCount(0)
  }
  await search.fill('')
  await side.getByRole('button', { name: /^(Save as session|保存为正式会话)$/ }).click()
  await expect(side).toHaveCount(0)
  const saved = forked.at(-1)!
  expect(saved).not.toBe(child)
  expect(userMessagesOf(saved).some(text => text.includes(message))).toBe(true)
  const savedRow = page.locator(`[role="treeitem"][data-row-key="session:${saved}"]`)
  if (await savedRow.count() > 0) await expect(savedRow).toBeVisible()
  else await expect(page.getByRole('treeitem').filter({ hasText: 'Side chat plugin review (1)' })).toBeVisible()
  await expect(page.locator('[data-chat-flow-kind="user"]').filter({ hasText: message })).toBeVisible()
  await page.reload()
  await expect(page.locator('[data-chat-flow-kind="user"]').filter({ hasText: message })).toBeVisible()
  await expect(row).toHaveCount(0)
  if (process.env.DSH_EXPECTED_VERSION === '0.4.0-alpha.1') {
    // This profile has a unary search endpoint and defaults to openAt: never.
    // Keep the native response as separate evidence, including index unavailability.
    if (!await search.isVisible()) await page.getByRole('button', { name: /^(Search sessions|搜索会话)$/ }).click()
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/session/search'
      && r.request().postDataJSON()?.payload?.args?.request?.query === marker)
    await search.fill(marker)
    const reply = await response
    const { result } = await reply.json()
    const ids = result?.value?.items?.map((item: { sessionId: string }) => item.sessionId) ?? []
    writeFileSync('test-results/search-unary.json', JSON.stringify({
      child, saved, http: reply.status(), ok: result?.ok, code: result?.error?.code, ids,
    }, null, 2))
    expect(ids).not.toContain(child)
    if (ids.length) expect(ids).toEqual([saved])
    await expect(row).toHaveCount(0)
    await search.fill('')
  }
  if (stream) {
    const first = batches.length
    if (!await search.isVisible()) await page.getByRole('button', { name: /^(Search sessions|搜索会话)$/ }).click()
    await search.fill(marker)
    await expect.poll(() => batches.slice(first).some(batch => batch.done && batch.ids.includes(saved)), { timeout: 25_000 }).toBe(true)
    expect([...new Set(batches.flatMap(batch => batch.ids))]).toEqual([saved])
    await expect(row).toHaveCount(0)
    // Search rows carry a marked excerpt and a different tree key.
    const hit = page.getByRole('treeitem').filter({ hasText: marker })
    await expect(hit).toHaveCount(1)
    await expect(hit.locator('mark')).toHaveText(marker)
    await search.fill('')
    await expect(savedRow).toBeVisible()
    writeFileSync('test-results/search-stream.json', JSON.stringify({ child, saved, batches }, null, 2))
  }
  expect(errors).toEqual([])
  await page.screenshot({ path: 'test-results/visibility-saved-copy.png' })
  writeFileSync('test-results/visibility.json', JSON.stringify({
    child, saved, observedChanges: observations.length, noCreationFlash: true, hiddenModelReply: true, savedCopyVisible: true, reloadRetainsHidden: true,
  }, null, 2) + '\n')
})

test('side session visibility: former show preference cannot reveal children and no setting is offered', async ({ page }) => {
  await prepareSeedPage(page)
  await page.evaluate(() => localStorage.setItem('dsh-sidenote:side-sessions:v1', JSON.stringify({ ids: [], show: true })))
  await page.reload()
  const child = await openSideChat(page)
  await openGeneralSettings(page)
  await expect(page.getByRole('switch', { name: /^(Show side chats in the session list|在会话列表中显示侧边聊天)$/ })).toHaveCount(0)
  await expect(page.getByRole('switch', { name: /^dsh-sidenote (diagnostic mode|诊断模式)$/ })).toHaveCount(0)
  await page.screenshot({ path: 'test-results/settings-without-sidenote-toggles.png' })
  await page.getByRole('dialog', { name: /^(Settings|设置)$/ }).getByRole('button', { name: /^(Close(?: settings)?|关闭(?:设置)?)$/i }).click()
  const row = page.locator(`[role="treeitem"][data-row-key="session:${child}"]`)
  await expect(row).toHaveCount(0)
  await page.reload()
  await expect(sideChatOf(page).locator('[data-composer-input]')).toBeVisible()
  await expect(row).toHaveCount(0)
})
