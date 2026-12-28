import { randomUUID } from 'node:crypto'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { openSeedSession, openSideChat, prepareSeedPage, registerSeedWorkspace, selectModel, sessionEventsOf, sideChatOf, userMessagesOf } from './journey'

test.beforeAll(registerSeedWorkspace)
const copyName = /^(Copy session ID|复制会话 ID)$/
const stopName = /^(Stop generating|停止生成)$/
const inputOf = (view: Locator) => view.locator('[data-composer-input]')
const mainOf = (page: Page) => page.locator('[data-conversation-session]').first()
const tabIdOf = (side: Locator) => side.locator('xpath=ancestor::*[@data-sidebar-right-tab][1]').getAttribute('data-sidebar-right-tab')
const tabOf = (page: Page, id: string) => page.getByRole('tab').filter({ has: page.locator(`[data-sidebar-right-tab="${id}"]`) })

async function sideMenu(page: Page, choice: RegExp): Promise<void> {
  await inputOf(mainOf(page)).fill('/side')
  await page.getByRole('option', { name: /^side /i }).click()
  await page.getByRole('button', { name: choice }).first().click()
}

async function send(view: Locator, text: string): Promise<void> {
  await inputOf(view).fill(text)
  await inputOf(view).press('Enter')
}

async function completed(view: Locator, id: string, question: string): Promise<void> {
  // Session titles and index events may arrive after the completed turn.
  await expect.poll(() => {
    const log = sessionEventsOf(id)
    const questionAt = log.findLastIndex(event => event.type === 'user/message' && event.data.content.some((b: { text?: string }) => b.text?.endsWith(question)))
    if (questionAt < 0) return undefined
    return log.slice(questionAt + 1).find(event => event.type === 'turn/end')?.data.reason.kind
  }).toBe('completed')
  await expect(view.getByRole('button', { name: stopName })).toHaveCount(0)
}

test('copy side session ID: first-send handoff, independent tabs, clipboard and native reference after closing', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await prepareSeedPage(page)
  const main = mainOf(page), mainId = process.env.DSH_E2E_SEED_SESSION!
  const side = sideChatOf(page)
  const copy = side.getByRole('button', { name: copyName })
  const readClipboard = () => page.evaluate(() => navigator.clipboard.readText())
  const copyId = async (id: string) => {
    await copy.click()
    await expect.poll(readClipboard).toBe(id)
    await expect(page.getByText(/^(Session ID copied|会话 ID 已复制)$/)).toBeVisible()
    await expect(side).toHaveAttribute('data-sidenote-chat-session', id)
  }

  await selectModel(page, main, 'Controlled E2E')
  const provisional = await openSideChat(page)
  await selectModel(page, side, 'Controlled E2E')
  await expect(copy).toBeDisabled()
  await copy.locator('..').hover()
  await expect(page.getByText(/^(Send the first message before copying the session ID|首次发送消息后即可复制会话 ID)$/)).toBeVisible()

  // Advancing the parent after opening the child forces the native cache handoff.
  const update = `Advance mainline ${randomUUID()}`
  await send(main, update); await completed(main, mainId, update)
  const markerA = `SIDE-ID-${randomUUID()}`, markerB = `SIDE-ID-${randomUUID()}`
  await send(side, 'First side message [e2e:hold]')
  await expect(side).not.toHaveAttribute('data-sidenote-chat-session', provisional)
  const a = (await side.getAttribute('data-sidenote-chat-session'))!
  const tabA = (await tabIdOf(side))!
  await expect(side.getByRole('button', { name: stopName })).toBeVisible()
  await copyId(a)
  // Stopping before user/message returns the unconsumed hold prompt to
  // the native queue. Wait for this exact child to consume it once.
  await expect.poll(() => userMessagesOf(a).filter(text => text.endsWith('First side message [e2e:hold]'))).toHaveLength(1)
  await side.getByRole('button', { name: stopName }).click()
  await expect(side.getByRole('button', { name: stopName })).toHaveCount(0)
  await send(side, markerA); await completed(side, a, markerA)

  await sideMenu(page, /^(New side chat|新建侧边聊天)/)
  await expect(side).not.toHaveAttribute('data-sidenote-chat-session', a)
  await expect(copy).toBeDisabled()
  await selectModel(page, side, 'Controlled E2E')
  await send(side, markerB)
  await expect(copy).toBeEnabled()
  const b = (await side.getAttribute('data-sidenote-chat-session'))!
  expect(b).not.toBe(a)
  await completed(side, b, markerB)
  await copyId(b)
  await tabOf(page, tabA).click()
  await expect(side).toHaveAttribute('data-sidenote-chat-session', a)
  await copyId(a)

  // Denied writes must report failure, leave the previous clipboard intact and allow retry.
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: async () => { throw new Error('Clipboard write denied') } })
    // DSH 0.3 also attempts the synchronous clipboard fallback.
    Object.defineProperty(document, 'execCommand', { configurable: true, value: () => false })
  })
  try {
    await copy.click()
    await expect(page.getByText(/^(Failed to copy session ID\. Please retry|复制失败，请重试)$/)).toBeVisible()
    expect(await readClipboard()).toBe(a)
  } finally {
    await page.evaluate(() => {
      Reflect.deleteProperty(navigator.clipboard, 'writeText')
      Reflect.deleteProperty(document, 'execCommand')
    })
  }
  await copyId(a)
  await page.screenshot({ path: 'test-results/copy-side-session-id.png' })

  await tabOf(page, tabA).getByRole('button', { name: /^(Close|关闭)$/ }).click()
  await expect(side).toHaveAttribute('data-sidenote-chat-session', b)
  await expect(page.locator(`[role="treeitem"][data-row-key="session:${a}"]`)).toHaveCount(0)
  await page.getByRole('button', { name: /^(New chat|New session|New conversation|新会话|新对话)$/ }).first().click()
  await expect(main).not.toHaveAttribute('data-conversation-session', mainId)
  await selectModel(page, main, 'Controlled E2E')
  const target = (await main.getAttribute('data-conversation-session'))!
  expect(target).not.toBe(a)
  const question = 'Start an independent target conversation.'
  await send(main, question); await completed(main, target, question)
  const composer = inputOf(main)
  await composer.click()
  await composer.pressSequentially('@')
  await composer.press('ControlOrMeta+v')
  await expect(composer).toHaveText(`@${a}`)
  const option = page.getByRole('option')
  await expect(option).toHaveCount(1)
  await option.click()
  const prompt = ' Read the referenced side conversation. [e2e:side-session-reference]'
  await composer.pressSequentially(prompt)
  await composer.press('Enter')
  await expect(main.locator('[data-chat-flow-kind="assistant-step"]').last()).toContainText(`Referenced side chat: ${markerA}.`)
  await expect(main.getByRole('button', { name: stopName })).toHaveCount(0)
  const references = sessionEventsOf(target).filter(event => event.type === 'user/message' && event.data.source?.kind === 'session-reference')
  expect(references).toHaveLength(1)
  expect(references[0]!.data.source.references.map((ref: { sessionId: string }) => ref.sessionId)).toEqual([a])
  expect(JSON.stringify(references[0]!.data.content)).toContain(markerA)
  expect(JSON.stringify(references[0]!.data.content)).not.toContain(markerB)
  expect(userMessagesOf(mainId).some(text => text.includes(markerA) || text.includes(markerB))).toBe(false)
  await page.screenshot({ path: 'test-results/copy-side-session-reference.png' })

  await openSeedSession(page)
  await sideMenu(page, /^(Reopen|重开)/)
  await expect(side).toHaveAttribute('data-sidenote-chat-session', a)
  await copyId(a)
  await page.reload()
  await expect(side).toHaveAttribute('data-sidenote-chat-session', a)
  await copyId(a)
})
