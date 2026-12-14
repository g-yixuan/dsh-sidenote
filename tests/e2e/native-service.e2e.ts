import { expect, test } from '@playwright/test'
import { restartHost } from './host'
import { dragText, freshParent, openSideChat, prepareSeedPage, registerSeedWorkspace, selectModel, sessionEventsOf, sideChatOf, userMessagesOf } from './journey'

test.beforeAll(registerSeedWorkspace)

test('native service preserves annotation-only questions and restores the same child in a second browser', async ({ page, browser }) => {
  await prepareSeedPage(page)
  const parent = process.env.DSH_E2E_SEED_SESSION!
  const main = page.locator(`[data-conversation-session="${parent}"]`)
  await selectModel(page, main, 'Controlled E2E')
  const input = main.locator('[data-composer-input]')
  await input.fill('Keep the main draft')
  const body = main.locator('[data-chat-flow-kind="assistant-step"]').filter({ hasText: 'full history snapshot' }).first()
  await dragText(page, body, 'full history snapshot')
  const overlay = page.locator('[data-dsh-sidenote]')
  await expect(page.locator('[data-selection-action-bar]:visible')).toHaveCount(0)
  await overlay.getByText(/^(Ask in side chat|在侧边聊天中提问)$/).click()
  await overlay.locator('textarea').fill('Is this enough for offline use?')
  await input.click()
  const side = sideChatOf(page)
  await expect(side.locator('[data-composer-input]')).toBeVisible({ timeout: 20_000 })
  const child = (await side.getAttribute('data-sidenote-chat-session'))!
  expect(sessionEventsOf(child)[0]).toMatchObject({ origin: 'side', parentSession: parent })
  await expect(side.locator('[data-chat-flow-kind="inherited-history"]')).toHaveCount(0)
  await expect(side.locator('[data-sidenote-main-context]')).toHaveCount(1)
  await selectModel(page, side, 'Controlled E2E')
  await side.getByRole('button', { name: /^(Send|Send message|发送|发送消息)$/ }).click()
  const back = side.getByRole('button', { name: /^(Bring back to main conversation|带回主对话)$/ })
  await expect(back).toHaveCount(1)
  await expect.poll(() => sessionEventsOf(parent).filter(e => e.type === 'plugin:client-ui-sidechat/forked' && JSON.stringify(e.data).includes(child))).toHaveLength(1)
  expect(userMessagesOf(parent).some(m => m.includes('Is this enough for offline use?'))).toBe(false)
  await back.click()
  await expect(input).toHaveText('Keep the main draft')
  await input.press('Enter')
  await expect.poll(() => userMessagesOf(parent).at(-1)).toContain('<question>&gt; full history snapshot\nIs this enough for offline use?</question>')
  await expect.poll(() => sessionEventsOf(parent).at(-1)?.type).toBe('turn/end')
  await restartHost(page)
  const fresh = await browser.newPage()
  try {
    await prepareSeedPage(fresh)
    await expect(fresh.locator(`[data-row-key="session:${child}"]`)).toHaveCount(0)
    const mainInput = fresh.locator(`[data-conversation-session="${parent}"] [data-composer-input]`)
    await mainInput.fill('/side')
    await fresh.getByRole('option', { name: /^side /i }).click()
    await fresh.getByRole('button', { name: /^(Reopen|重开)/ }).first().click()
    await expect(sideChatOf(fresh)).toHaveAttribute('data-sidenote-chat-session', child)
    await expect(sideChatOf(fresh).getByText(/Controlled E2E reply/).last()).toBeVisible()
  } finally { await fresh.close() }
})

test('side fork clears inherited plan and todo state only in the child', async ({ page }) => {
  const parent = await freshParent(page)
  const main = page.locator(`[data-conversation-session="${parent}"]`)
  await selectModel(page, main, 'Controlled E2E')
  const input = main.locator('[data-composer-input]')
  await input.fill('Record a pending task [e2e:side-todo]')
  await input.press('Enter')
  const latest = (id: string, type: string) => sessionEventsOf(id).findLast(event => event.type === type)?.data
  await expect.poll(() => latest(parent, 'todo/write')?.todos).toHaveLength(1)
  await expect(main.getByRole('button', { name: /^(Stop generating|停止生成)$/ })).toHaveCount(0)
  await input.fill('/plan')
  await page.getByRole('option', { name: /^plan /i }).click()
  await input.pressSequentially('Outline the pending task')
  await input.press('Enter')
  await expect.poll(() => latest(parent, 'plan/mode')?.active).toBe(true)
  const child = await openSideChat(page)
  const events = sessionEventsOf(child)
  const boundary = events.findLastIndex(event => event.type === 'session/end-seed')
  expect(boundary).toBeGreaterThan(0)
  expect(events.slice(boundary + 1)).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: 'plan/mode', data: { active: false } }),
    expect.objectContaining({ type: 'todo/write', data: { todos: [] } }),
  ]))
  expect(latest(parent, 'plan/mode')?.active).toBe(true)
  expect(latest(parent, 'todo/write')?.todos).toHaveLength(1)
})

test('native service round trip through an actual CLI uninstall and reinstall', async ({ page, browser }) => {
  const { execFileSync } = await import('node:child_process')
  const { existsSync } = await import('node:fs')
  const { resolve } = await import('node:path')
  const home = process.env.DSH_E2E_HOME!
  const [bin, ...args] = process.env.DSH_E2E_HOST_COMMAND!.trim().split(/\s+/)
  const tarball = process.env.TARBALL!
  expect(resolve(home)).toBe(resolve(process.env.DSH_E2E_WORKSPACE!, '../home'))
  expect(existsSync(resolve(home, '../host-inventory.json'))).toBe(true)
  expect(resolve(home)).not.toBe(resolve(process.env.HOME!, '.dsh'))
  expect(existsSync(tarball)).toBe(true)
  const change = (verb: string, target: string) => execFileSync(bin!, [...args, 'plugin', '--profile', 'web', verb, target], {
    env: { ...process.env, DSH_HOME: home }, timeout: 60_000, stdio: 'pipe',
  })
  const parent = await freshParent(page)
  const parentRow = `[data-row-key="session:${parent}"]`
  const main = page.locator(`[data-conversation-session="${parent}"]`)
  await selectModel(page, main, 'Controlled E2E')
  await page.getByRole('button', { name: /Open a side chat|打开侧边聊天/ }).first().click()
  const original = sideChatOf(page)
  await expect(original.locator('[data-composer-input]')).toBeVisible()
  const child = (await original.getAttribute('data-sidenote-chat-session'))!
  const prompt = 'Sent by Sidenote before uninstall'
  await original.locator('[data-composer-input]').fill(prompt)
  await original.locator('[data-composer-input]').press('Enter')
  await expect.poll(() => sessionEventsOf(parent).some(e => e.type === 'plugin:client-ui-sidechat/forked' && JSON.stringify(e.data).includes(child))).toBe(true)
  const clean = await browser.newPage({ locale: 'zh-CN' })
  let official = ''
  change('remove', 'dsh-sidenote')
  try {
    await restartHost(clean)
    await prepareSeedPage(clean)
    await clean.locator(parentRow).click()
    await expect(clean.locator('[data-dsh-sidenote]')).toHaveCount(0)
    const row = clean.locator(`[data-activity-row="${child}"] [data-activity-text]`)
      .or(clean.locator('[data-sidechat-section] button[data-row-part="body"]'))
    if (!await row.isVisible()) await clean.getByRole('button', { name: /会话面板/ }).first().click()
    await row.click()
    const pane = clean.locator('[data-sidechat]:visible [data-conversation-session]:visible').last()
    await expect(pane).toHaveAttribute('data-conversation-session', child)
    await expect(pane).toContainText(prompt)
    const input = clean.locator(`[data-conversation-session="${parent}"] [data-composer-input]`)
    await input.click()
    await input.pressSequentially('/side', { delay: 60 })
    await clean.getByRole('option', { name: /side|侧边对话/i }).first().click()
    await expect(pane).toBeVisible()
    await expect(pane).not.toHaveAttribute('data-conversation-session', child)
    official = (await pane.getAttribute('data-conversation-session'))!
    await pane.locator('[data-composer-input]').fill('Created by the official client')
    await pane.locator('[data-composer-input]').press('Enter')
    await expect.poll(() => sessionEventsOf(parent).some(e => e.type === 'plugin:client-ui-sidechat/forked' && JSON.stringify(e.data).includes(official))).toBe(true)
  } catch (error) {
    await clean.screenshot({ path: test.info().outputPath('official.png') })
    throw error
  } finally {
    await clean.close()
    change('add', 'file:' + tarball)
    await restartHost(page)
  }
  const fresh = await browser.newPage()
  try {
    await prepareSeedPage(fresh)
    await fresh.locator(parentRow).click()
    await fresh.locator(`[data-conversation-session="${parent}"] [data-composer-input]`).fill('/side')
    await fresh.getByRole('option', { name: /^side /i }).click()
    // The alpha client inherits the parent title. Verify identity, not its localized prefix.
    await fresh.getByRole('button', { name: /^(Reopen|重开)/ }).first().click()
    await expect(sideChatOf(fresh)).toHaveAttribute('data-sidenote-chat-session', official)
    await expect(sideChatOf(fresh)).toContainText('Created by the official client')
  } finally { await fresh.close() }
})
