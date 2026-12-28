import { randomUUID } from 'node:crypto'
import { expect as baseExpect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { dragText, selectModel, sessionEventsOf, sideChatOf, userMessagesOf } from './journey'

const expect = baseExpect.configure({ timeout: 20_000 })

/** Additional checks on the isolated Windows renderer. Use the native composer
 * and read only the isolated host's durable journal to verify admissions. */
export async function windowsJourneys(page: Page, main: Locator, parent: string, info: TestInfo) {
  const side = sideChatOf(page)
  const input = side.locator('[data-composer-input]')
  const composer = main.locator('[data-composer-input]')
  const stop = side.getByRole('button', { name: /^(Stop generating|停止生成)$/ })
  const uuid = randomUUID()
  const note = 'Desktop excerpt ' + uuid
  const screenshot = (name: string) => page.screenshot({ path: info.outputPath(name + '.png'), timeout: 45_000, animations: 'disabled' })
  const close = async () => {
    const id = await side.locator('xpath=ancestor::*[@data-sidebar-right-tab][1]').getAttribute('data-sidebar-right-tab')
    const tab = page.getByRole('tab').filter({ has: page.locator(`[data-sidebar-right-tab="${id}"]`) })
    await tab.getByRole('button', { name: /^(Close|关闭)$/ }).click()
    await expect(side).toHaveCount(0)
  }
  await test.step('select a parent excerpt and send it to a new native child', async () => {
    const previous = await side.getAttribute('data-sidenote-chat-session')
    await close()
    await composer.fill('Parent draft ' + uuid)
    const body = main.locator('[data-chat-flow-kind="assistant-step"]').filter({ hasText: 'full history snapshot' }).first()
    await dragText(page, body, 'full history snapshot')
    const overlay = page.locator('[data-dsh-sidenote]')
    await overlay.getByText(/^(Ask in side chat|在侧边聊天中提问)$/).click()
    await overlay.locator('textarea').fill(note)
    await composer.click()
    await expect(input).toBeVisible()
    const child = (await side.getAttribute('data-sidenote-chat-session'))!
    expect(child).not.toBe(previous)
    expect(sessionEventsOf(child)[0]).toMatchObject({ origin: 'side', parentSession: parent })
    await selectModel(page, side, 'Controlled E2E', true)
    await side.getByRole('button', { name: /^(Send|Send message|发送|发送消息)$/ }).click()
    await expect.poll(() => userMessagesOf(child).filter(text => text.includes(note))).toHaveLength(1)
    expect(userMessagesOf(parent).some(text => text.includes(note))).toBe(false)
    await expect(side.getByRole('button', { name: /^(Bring back to main conversation|带回主对话)$/ })).toHaveCount(1)
    await screenshot('excerpt')
  })
  const child = (await side.getAttribute('data-sidenote-chat-session'))!
  await test.step('bring back a single answer without overwriting the parent draft', async () => {
    await side.getByRole('button', { name: /^(Bring back to main conversation|带回主对话)$/ }).click()
    await expect(composer).toHaveText('Parent draft ' + uuid)
    await composer.press('Enter')
    const admitted = () => userMessagesOf(parent).filter(text => text.includes(note))
    await expect.poll(admitted).toHaveLength(1)
    expect(admitted()[0]!.match(/<answer>/g)).toHaveLength(1)
    expect(admitted()[0]).toContain('full history snapshot')
    await screenshot('reflow')
  })
  await test.step('stop a running turn, retain the queue, and wake it once', async () => {
    const queued = 'Queued ' + uuid
    await input.fill('Windows queue [e2e:hold]'); await input.press('Enter')
    await expect(stop).toBeVisible()
    await input.fill(queued); await input.press('Enter')
    await expect(side.locator('[data-queue-dock]')).toContainText(queued)
    await screenshot('queued')
    await stop.click()
    await expect(stop).toHaveCount(0)
    expect(userMessagesOf(child).filter(text => text.includes(queued))).toHaveLength(0)
    await input.fill('Resume the queue'); await input.press('Enter')
    await expect.poll(() => userMessagesOf(child).filter(text => text.includes(queued))).toHaveLength(1)
    await expect(stop).toHaveCount(0)
  })
  await test.step('Ctrl+Enter steers the correct running child', async () => {
    const steer = 'Steer ' + uuid
    await input.fill('Windows steer [e2e:hold]'); await input.press('Enter')
    await expect(stop).toBeVisible()
    await input.fill(steer); await input.press('Control+Enter')
    await expect(side.locator('[data-pending-steering]')).toContainText(steer)
    await screenshot('steer')
    await expect.poll(() => userMessagesOf(child).filter(text => text.includes(steer)), { timeout: 65_000 }).toHaveLength(1)
    expect(userMessagesOf(parent).some(text => text.includes(steer))).toBe(false)
    if (await stop.isVisible()) await stop.click()
  })
  await test.step('restore a draft on reload, close and reopen the same child', async () => {
    const draft = 'Draft ' + uuid
    await input.fill(draft)
    await input.blur()
    await page.reload()
    await expect(side).toHaveAttribute('data-sidenote-chat-session', child)
    await expect(input).toHaveText(draft)
    await close()
    await composer.fill('/side')
    await page.getByRole('option', { name: /^side /i }).click()
    await page.getByRole('button', { name: /^(Reopen|重开)/ }).first().click()
    await expect(side).toHaveAttribute('data-sidenote-chat-session', child)
    await expect(input).toHaveText(draft)
    await screenshot('draft-reopened')
  })
}
