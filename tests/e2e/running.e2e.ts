import { expect, test, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHostApi, hostRpc } from './host'
import { dragText, openSideChat, prepareSeedPage, registerSeedWorkspace, sideChatOf, userMessagesOf, userMessageContentsOf, sessionEventsOf, selectModel } from './journey'

test.beforeAll(registerSeedWorkspace)
test.afterEach(async ({ page }, info) => {
  const dir = process.env.DSH_E2E_EVIDENCE_DIR ?? 'test-results'
  mkdirSync(dir, { recursive: true })
  const name = info.title.startsWith('busy fork') ? `busy-fork-${info.title.includes('image') ? 'image' : 'text'}` : info.title.startsWith('older queued annotation') ? 'native-repeated-batch' : 'native-queue-steer'
  if (info.title.startsWith('busy fork')) await sideChatOf(page).locator('[data-sidenote-main-context] > button').scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(dir, name + '.png') })
  if (info.status !== info.expectedStatus) writeFileSync(join(dir, name + '.yml'), await page.locator('body').ariaSnapshot())
})

async function addSideQuote(page: Page, note: string): Promise<void> {
  const quote = page.locator('[data-chat-flow-kind="assistant-step"] li').filter({ hasText: 'full history snapshot' }).first()
  await dragText(page, quote, 'full history snapshot')
  const overlay = page.locator('[data-dsh-sidenote]')
  await overlay.getByText(/^(Ask in side chat|在侧边聊天中提问)$/).click()
  await overlay.locator('textarea').fill(note)
  await overlay.locator('textarea').press('Enter')
  await expect(overlay.locator('textarea')).toHaveCount(0)
}

test('native Queue acceptance, Stop preserving queued quotes, and explicit Steer', async ({ page }) => {
  await prepareSeedPage(page)
  const child = await openSideChat(page)
  const side = sideChatOf(page)
  await selectModel(page, side, 'Controlled E2E')
  await expect(side.getByRole('button', { name: /^(Select model|选择模型).*Controlled E2E/ })).toBeVisible()
  const input = side.locator('[data-composer-input]')
  const stop = side.getByRole('button', { name: /^(Stop generating|停止生成)$/ })
  const records = () => page.evaluate(id => JSON.parse(localStorage.getItem('dsh-sidenote:annotations:v1:' + id) ?? '[]'), child)
  const parentBefore = userMessagesOf(process.env.DSH_E2E_SEED_SESSION!)

  await input.fill('holding for native queue [e2e:hold]'); await input.press('Enter')
  await expect(side.getByText('Controlled E2E reply. This complete assistant response supports quote selection.', { exact: true }).last()).toBeVisible()
  await expect(stop).toBeVisible()
  await addSideQuote(page, 'native queue quote')
  await input.fill('queued annotation body'); await input.press('Enter')
  // The provider is still blocked: no durable transcript echo can acknowledge
  // this quote yet. Only the actual host Inbox/Queue occurrence can do so.
  await expect.poll(records).toMatchObject([{ state: 'sent' }])
  expect(userMessagesOf(child).filter(text => text.includes('queued annotation body'))).toHaveLength(0)
  await stop.click()
  await expect(stop).toHaveCount(0)
  await expect(input).toHaveText('')
  // Stop aborts the current turn and keeps the native Inbox. The actual loop
  // remains idle until another send wakes it; do not mistake idle for a loss.
  expect(userMessagesOf(child).filter(text => text.includes('queued annotation body'))).toHaveLength(0)
  await input.fill('resume preserved native queue'); await input.press('Enter')
  await expect.poll(() => userMessagesOf(child).filter(text => text.includes('queued annotation body'))).toHaveLength(1)
  await expect.poll(() => userMessagesOf(child).filter(text => text.includes('resume preserved native queue'))).toHaveLength(1)
  await expect(stop).toHaveCount(0)

  await input.fill('holding for native steer [e2e:hold]'); await input.press('Enter')
  await expect(stop).toBeVisible()
  await addSideQuote(page, 'native steer quote')
  await input.fill('steered annotation body'); await input.press('ControlOrMeta+Enter')
  await expect.poll(records).toMatchObject([{ state: 'sent' }, { state: 'sent' }])
  await expect.poll(() => userMessagesOf(child).filter(text => text.includes('steered annotation body')), { timeout: 45_000 }).toHaveLength(1)
  expect(userMessagesOf(child).find(text => text.includes('steered annotation body'))).toContain('<note>native steer quote</note>')
  expect(userMessagesOf(process.env.DSH_E2E_SEED_SESSION!)).toEqual(parentBefore)
  if (await stop.isVisible()) await stop.click()
})

test('older queued annotation cannot confirm a repeated batch before native admission', async ({ page }) => {
  await prepareSeedPage(page)
  const child = await openSideChat(page)
  const side = sideChatOf(page)
  await selectModel(page, side, 'Controlled E2E')
  const input = side.locator('[data-composer-input]')
  const stop = side.getByRole('button', { name: /^(Stop generating|停止生成)$/ })
  const records = () => page.evaluate(id => JSON.parse(localStorage.getItem('dsh-sidenote:annotations:v1:' + id) ?? '[]'), child)
  const oldBody = 'old queued annotation body', newBody = 'new repeated annotation body'
  await input.fill('Hold before repeated annotations [e2e:hold]'); await input.press('Enter')
  await expect(stop).toBeVisible()
  await addSideQuote(page, 'same annotation repeated')
  await input.fill(oldBody); await input.press('Enter')
  await expect.poll(records).toMatchObject([{ number: 1, state: 'sent' }])
  await stop.click(); await expect(stop).toHaveCount(0)
  await addSideQuote(page, 'same annotation repeated')

  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  const request = page.waitForRequest('**/api/session/prompt')
  await page.route('**/api/session/prompt', async route => { await pending; await route.abort('failed') })
  const api = await createHostApi()
  try {
    await input.fill(newBody); await input.press('Enter')
    await request
    // A second client wakes the real Inbox while this browser's send is pending.
    await hostRpc(api, 'session.prompt', { requestId: randomUUID(), sessionId: child, mode: 'queue', content: [{ type: 'text', text: 'Resume the old annotation queue' }] })
    await expect.poll(() => userMessagesOf(child).filter(text => text.includes(oldBody))).toHaveLength(1)
    await expect(side.locator('[data-chat-flow-kind="user"]').filter({ hasText: oldBody })).toBeVisible()
    await expect.poll(records).toMatchObject([{ number: 1, state: 'sent' }, { number: 1, state: 'active' }])
    release()
    await expect(side.getByRole('alert')).toBeVisible()
    await expect(input).toHaveText(newBody)
    expect(await records()).toMatchObject([{ state: 'sent' }, { state: 'active' }])
    expect(userMessagesOf(child).some(text => text.includes(newBody))).toBe(false)
  } finally {
    release()
    await page.unrouteAll({ behavior: 'wait' })
    await api.dispose()
  }
  await expect(stop).toHaveCount(0)
  await input.press('Enter')
  await expect.poll(records).toMatchObject([{ number: 1, state: 'sent' }, { number: 1, state: 'sent' }])
  await expect.poll(() => userMessagesOf(child).filter(text => text.includes(newBody))).toHaveLength(1)
  const repeated = userMessagesOf(child).filter(text => text.includes('<note>same annotation repeated</note>'))
  expect(repeated).toHaveLength(2)
  for (const text of repeated) expect(text).toContain('<reference type="annotation" index="1" source="main-chat">')
})

for (const withImage of [false, true]) test(`busy fork keeps the parent running and consumes its progress snapshot once after acceptance (${withImage ? 'image + text' : 'text'})`, async ({ page }) => {
  await prepareSeedPage(page)
  const mainSeat = page.locator('[data-composer-seat]').first()
  await mainSeat.getByRole('button', { name: /^(Select model|请选择模型|选择模型)/ }).click()
  const modelGroup = page.getByRole('menuitem', { name: /^(Model|模型) / })
  const model = page.getByRole('menuitemradio', { name: 'Controlled E2E', exact: true })
  await expect(modelGroup.or(model).first()).toBeVisible()
  if (await modelGroup.isVisible()) await modelGroup.click()
  await model.click()
  await expect(mainSeat.getByRole('button', { name: /^(Select model|选择模型).*Controlled E2E/ })).toBeVisible()
  const mainInput = mainSeat.locator('[data-composer-input], textarea').first()
  const busyPrompt = randomUUID() + ' main is still executing the busy fork request [e2e:hold]'
  await mainInput.fill(busyPrompt)
  await mainInput.press('Enter')
  const mainStop = mainSeat.getByRole('button', { name: /^(Stop generating|停止生成)$/ })
  await expect(mainStop).toBeVisible()

  const child = await openSideChat(page)
  await expect(mainStop).toBeVisible()
  const side = sideChatOf(page)
  const input = side.locator('[data-composer-input]')
  await expect(input).toHaveText('')
  await expect(side.locator('[data-sidenote-main-context]')).toContainText(/Updates on first send|发送时更新/)
  const panelBox = (await side.boundingBox())!
  const inputBox = (await input.boundingBox())!
  expect(inputBox.y).toBeGreaterThan(panelBox.y + panelBox.height * 0.65)
  await addSideQuote(page, 'busy fork annotation')
  if (withImage) await side.locator('input[type=file]').setInputFiles('tests/fixtures/quote-test.png')
  await input.fill('first accepted busy fork question')
  await expect(side.getByRole('button', { name: /^(Send message|发送消息)$/ })).toBeEnabled()
  await input.press('Enter')
  await expect.poll(() => userMessagesOf(child).filter(text => text.includes('first accepted busy fork question'))).toHaveLength(1)
  const first = userMessagesOf(child).find(text => text.includes('first accepted busy fork question'))!
  expect(first.match(/<mainline-progress-snapshot /g)).toHaveLength(1)
  const events = sessionEventsOf(child)
  const marker = events.findLast(e => e.type === 'session/end-seed' && e.data.inherited)!
  // Host reminders (e.g. ptc-mode) are also user/message events. The
  // inherited question must be the most recent human input, by source.
  const question = events.findLast(e => e.type === 'user/message' && e.data.source?.kind === 'user' && e.seq < marker.seq)!
  expect(question.data.source.kind).toBe('user')
  expect(question.data.content).toContainEqual(expect.objectContaining({ text: busyPrompt }))
  expect(first).not.toContain(busyPrompt)
  expect(first).toContain('<note>busy fork annotation</note>')
  if (withImage) {
    expect(userMessageContentsOf(child).find(content => content.some(block => block.text?.includes('first accepted busy fork question')))?.some(block => block.type === 'image')).toBe(true)
    await expect(side.locator('[data-chat-flow-kind="user"] img').last()).toBeVisible()
  }
  await expect(input).toHaveText('')
  await expect(side.locator('[data-sidenote-main-context]')).toContainText(/As of|截至/)
  await expect(side.locator('[data-sidenote-context-progress]')).toContainText('main is still executing the busy fork request [e2e:hold]')
  await expect(side.locator('[data-sidenote-context-progress]')).toContainText(busyPrompt)
  await expect(side.locator('[data-sidenote-progress-snapshot]')).not.toBeVisible()

  const sideStop = side.getByRole('button', { name: /^(Stop generating|停止生成)$/ })
  await expect(sideStop).toHaveCount(0)
  await input.fill('second busy fork question'); await input.press('Enter')
  await expect.poll(() => userMessagesOf(child).filter(text => text.includes('second busy fork question'))).toHaveLength(1)
  expect(userMessagesOf(child).find(text => text.includes('second busy fork question'))).not.toContain('<mainline-progress-snapshot')
  expect(userMessagesOf(process.env.DSH_E2E_SEED_SESSION!).some(text => text.includes('accepted busy fork question') || text.includes('second busy fork question'))).toBe(false)
  if (await mainStop.isVisible()) await mainStop.click()
  await page.reload()
  await expect(side).toHaveAttribute('data-sidenote-chat-session', child)
  await expect(side.locator('[data-sidenote-main-context]')).toContainText(/As of|截至/)
  await expect(side.locator('[data-sidenote-context-progress]')).toContainText('main is still executing the busy fork request [e2e:hold]')
  await expect(side.locator('[data-sidenote-context-progress]')).toContainText(busyPrompt)
})

test('busy fork after repeated steering keeps side messages and answers outside inherited history', async ({ page }) => {
  await prepareSeedPage(page)
  const mainId = process.env.DSH_E2E_SEED_SESSION!
  const main = page.locator('[data-conversation-session]').first()
  await selectModel(page, main, 'Controlled E2E')
  const input = main.locator('[data-composer-input]')
  const before = sessionEventsOf(mainId).at(-1)!.seq
  writeFileSync(join(process.env.DSH_E2E_WORKSPACE!, 'long-tool.txt'), 'Controlled tool output')
  await input.fill('Original running task [e2e:long-tool] [e2e:steer-window]'); await input.press('Enter')
  for (const [index, ending] of ['[e2e:steer-window]', '[e2e:hold]'].entries()) {
    await expect.poll(() => sessionEventsOf(mainId).filter(event => event.seq > before && event.type === 'tool/result').length).toBe(index + 1)
    await expect(input).toBeEditable()
    await input.fill(`Steering update ${index + 1} [e2e:long-tool] ${ending}`); await input.press('ControlOrMeta+Enter')
  }
  await expect.poll(() => sessionEventsOf(mainId).filter(event => event.seq > before && event.type === 'tool/result').length).toBe(3)
  expect(sessionEventsOf(mainId).filter(event => event.seq > before && event.type === 'turn/start')).toHaveLength(1)
  const child = await openSideChat(page)
  const side = sideChatOf(page)
  const context = side.locator('[data-sidenote-main-context]')
  await context.locator(':scope > button').click()
  await expect(context.locator(':scope > button')).toHaveAttribute('aria-expanded', 'false')
  const question = 'Side question must stay outside the inherited history [e2e:steer-window]'
  let release!: () => void
  const admission = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/session/prompt', async route => { await admission; await route.continue() })
  await side.locator('[data-composer-input]').fill(question)
  await side.locator('[data-composer-input]').press('Enter')
  try {
    // A native side fork already includes all three persisted inputs.
    await expect(side).toHaveAttribute('data-sidenote-chat-session', child)
    expect(userMessagesOf(child).join('\n')).toContain('Steering update 2')
    const echo = side.locator('[data-submission-echo]')
    const sendingDraft = side.locator('[data-composer-input][contenteditable="false"]')
    // Alpha publishes the native echo after Host acceptance and retains a
    // read-only draft while admission is pending. RC hosts show a local echo.
    await expect(echo.or(sendingDraft).filter({ hasText: question }).first()).toBeInViewport()
    if (await echo.count() > 0) await expect(echo).not.toContainText('mainline-progress-snapshot')
    expect(userMessagesOf(child).some(text => text.includes(question))).toBe(false)
    await expect(context.locator(':scope > button')).toBeVisible()
  } finally { release() }
  await expect.poll(() => userMessagesOf(child).some(text => text.includes(question))).toBe(true)
  await page.unroute('**/api/session/prompt')
  await expect(side.locator('[data-chat-flow-kind="user"]').filter({ hasText: question })).toBeVisible()
  await expect(side.locator('[data-chat-flow-kind="assistant-step"]').filter({ hasText: 'Controlled E2E reply.' })).toBeVisible()
  await expect(side.getByRole('button', { name: /^(Stop generating|停止生成)$/ })).toBeVisible()
  await expect(context).toContainText(/As of|截至/)
  await context.locator(':scope > button').click()
  await expect(side.locator('[data-sidenote-context-progress]')).toContainText('Original running task')
  await expect(side.locator('[data-sidenote-context-progress]')).toContainText('Steering update 1')
  await expect(side.locator('[data-sidenote-context-progress]')).toContainText('Steering update 2')
  await main.getByRole('button', { name: /^(Stop generating|停止生成)$/ }).click()
  await expect(side.getByRole('button', { name: /^(Stop generating|停止生成)$/ })).toHaveCount(0)
  await context.locator(':scope > button').click()
  // Restore a tab whose old implementation persisted an over-large boundary.
  await page.addInitScript(id => {
    for (const key of Object.keys(localStorage).filter(key => key.startsWith('dsh-sidenote:side-meta:v1:'))) {
      const meta = JSON.parse(localStorage.getItem(key)!)
      if (meta.childId === id) localStorage.setItem(key, JSON.stringify({ ...meta, boundarySeq: 999999 }))
    }
  }, child)
  await page.reload()
  await expect(side).toHaveAttribute('data-sidenote-chat-session', child)
  await expect(context.locator(':scope > button')).toHaveAttribute('aria-expanded', 'false')
  await expect(side.locator('[data-chat-flow-kind="user"]').filter({ hasText: question })).toBeVisible()
  await expect(side.locator('[data-chat-flow-kind="assistant-step"]').filter({ hasText: 'Controlled E2E reply.' })).toBeVisible()
  await expect(context).toContainText(/As of|截至/)
})

test('fork keeps a stopped parent queue out of the new side conversation', async ({ page }) => {
  await prepareSeedPage(page)
  const main = page.locator('[data-conversation-session]').first()
  await selectModel(page, main, 'Controlled E2E')
  const input = main.locator('[data-composer-input]')
  await input.fill('Hold before a parent-only queued task [e2e:hold]'); await input.press('Enter')
  await expect(main.getByRole('button', { name: /^(Stop generating|停止生成)$/ })).toBeVisible()
  const queued = 'PARENT-ONLY queue must remain on the main conversation'
  await expect(input).toBeEditable()
  await input.fill(queued); await input.press('Enter')
  await expect(main.locator('[data-queue-dock]')).toContainText(queued)
  await main.getByRole('button', { name: /^(Stop generating|停止生成)$/ }).click()
  await expect(main.getByRole('button', { name: /^(Stop generating|停止生成)$/ })).toHaveCount(0)
  try {
    const child = await openSideChat(page)
    const side = sideChatOf(page)
    await expect(side.locator('[data-queue-dock]')).toHaveCount(0)
    await side.locator('[data-composer-input]').fill('Only this side question should execute')
    await side.locator('[data-composer-input]').press('Enter')
    await expect.poll(() => userMessagesOf(child).some(text => text.includes('Only this side question'))).toBe(true)
    expect(userMessagesOf(child)).not.toContain(queued)
    await expect(main.locator('[data-queue-dock]')).toContainText(queued)
  } finally {
    await input.fill('Resume the parent queue after isolation check'); await input.press('Enter')
    await expect(main.locator('[data-queue-dock]')).toHaveCount(0)
    await expect(main.getByRole('button', { name: /^(Stop generating|停止生成)$/ })).toHaveCount(0)
  }
})
