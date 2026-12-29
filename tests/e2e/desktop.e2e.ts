import { chromium, expect as baseExpect, test, type Page } from '@playwright/test'
import { windowsJourneys } from './desktop-windows'
import { desktopReading } from './reader'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { openSeedSession, selectModel, sessionEventsOf, sideChatOf, userMessagesOf } from './journey'

const cdp = process.env.DSH_E2E_DESKTOP_CDP
const expect = baseExpect.configure({ timeout: 20_000 })
test.skip(!cdp, 'Run through scripts/e2e-desktop.sh against an actual Desktop application')

function verifyInventory() {
  const inventory = JSON.parse(readFileSync(process.env.DSH_E2E_DESKTOP_INVENTORY!, 'utf8'))
  const plugin = inventory.runtimePackages['dsh-sidenote']
  expect(plugin.version).toBe(JSON.parse(readFileSync('package.json', 'utf8')).version)
  expect(plugin.clientSha256).toBe(createHash('sha256').update(readFileSync('lib/client.js')).digest('hex'))
  expect(inventory.runtimePackages['@deepseek-ai/dsh-client-ui-conversation']?.version).toBeTruthy()
}

async function dismissDesktopWelcome(page: Page) {
  const addKey = page.getByRole('button', { name: /^(Add API Key|添加 API Key)$/i })
  if (await addKey.count()) await addKey.click()
  const later = page.getByRole('button', { name: /^(Configure later|Configure Later|稍后配置)$/i })
  if (await later.count()) await later.click()
}

test('Desktop native slash, fork handoff, interactions and completion', async ({}, info) => {
  const extended = process.platform === 'win32' && process.env.DSH_E2E_WINDOWS_EXTENDED === '1'
  test.setTimeout(extended ? 720_000 : 360_000)
  const browser = await chromium.connectOverCDP(cdp!)
  const context = browser.contexts()[0]!
  let page: Page | undefined
  const errors: string[] = []
  try {
    await expect.poll(() => context.pages().some(candidate => candidate.url().startsWith('dsh-app://app/')), { timeout: 60_000 }).toBe(true)
    page = context.pages().find(candidate => candidate.url().startsWith('dsh-app://app/'))!
    page.on('pageerror', error => errors.push(error.stack ?? String(error)))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    const welcome = context.pages().find(candidate => candidate.url().includes('welcome.html'))
    if (welcome) await dismissDesktopWelcome(welcome)
    await expect(async () => { verifyInventory() }).toPass({ timeout: 60_000 })
    verifyInventory()
    const dedicated = process.env.DSH_E2E_DESKTOP_SCENARIO === 'dedicated-status'
    if (dedicated) {
      await expect(page.locator('html')).toHaveAttribute('data-sidenote-status-active', 'true')
    }
    const workspace = page.getByRole('treeitem', { name: /^workspace(?:\s|$)/i })
    await expect(workspace).toBeVisible({ timeout: 30_000 })
    await expect(async () => {
      if (await workspace.getAttribute('aria-expanded') === 'false') await workspace.click()
      await expect(workspace).toHaveAttribute('aria-expanded', 'true', { timeout: 2_000 })
    }).toPass({ timeout: 15_000 })
    await openSeedSession(page, { clickById: true })
    const parentId = process.env.DSH_E2E_SEED_SESSION!
    const main = page.locator(`[data-conversation-session="${parentId}"]`).first()
    const mainInput = main.locator('[data-composer-input]')
    await selectModel(page, main, 'Controlled E2E', true)

    await mainInput.fill('/side')
    await page.getByRole('option', { name: /^side /i }).click()
    await page.getByRole('button', { name: /^(New side chat|新建侧边聊天)/ }).click()
    const side = sideChatOf(page)
    await expect(side).toHaveCount(1)
    const original = await side.getAttribute('data-sidenote-chat-session')
    expect(original).toBeTruthy()
    expect(original).not.toBe(parentId)
    await expect(side.locator('[data-composer-input]')).toBeVisible()
    await expect(side.getByRole('button', { name: /^(Main.*idle|主线：空闲)$/i })).toBeVisible()
    const copy = side.getByRole('button', { name: /^(Copy session ID|复制会话 ID)$/ })
    await expect(copy).toBeDisabled()
    await selectModel(page, side, 'Controlled E2E', true)

    const parentQuestion = 'Desktop parent question [e2e:question]'
    const statusUpdates = Number(await page.locator('html').getAttribute('data-sidenote-status-updates') ?? 0)
    await mainInput.fill(parentQuestion); await mainInput.press('Enter')
    const pending = side.getByRole('button', { name: /^(Main: awaiting your input|主线：等待处理)$/i })
    await expect(pending).toBeVisible()
    await expect(main.getByRole('region', { name: 'Which native layout should we use?' })).toBeVisible()
    if (dedicated) await expect.poll(async () => Number(await page!.locator('html').getAttribute('data-sidenote-status-updates') ?? 0)).toBeGreaterThan(statusUpdates)
    await page.screenshot({ timeout: 45_000, path: info.outputPath('parent-question.png') })
    await main.getByRole('radio', { name: 'Compact', exact: true }).check()
    await main.getByRole('button', { name: /^(Submit|提交)$/ }).click()
    const idle = side.getByRole('button', { name: /^(Main.*idle|主线：空闲)$/i })
    await expect(idle).toBeVisible()
    await expect.poll(() => sessionEventsOf(parentId).at(-1)?.data.reason?.kind).toBe('completed')

    const question = 'Desktop side completion [e2e:steer-window]'
    await side.locator('[data-composer-input]').fill(question)
    await side.locator('[data-composer-input]').press('Enter')
    await expect(side).not.toHaveAttribute('data-sidenote-chat-session', original!, { timeout: 30_000 })
    const child = (await side.getAttribute('data-sidenote-chat-session'))!
    const toast = page.getByRole('alert').filter({ hasText: /回复完成|finished replying/i })
    await expect(toast).toBeVisible({ timeout: 30_000 })
    await page.screenshot({ timeout: 45_000, path: info.outputPath('side-completion.png') })
    await expect.poll(() => userMessagesOf(child).filter(text => text.endsWith(question)).length).toBe(1)
    await expect.poll(() => sessionEventsOf(child).at(-1)?.data.reason?.kind).toBe('completed')
    expect(userMessagesOf(parentId).some(text => text.includes(question))).toBe(false)
    await copy.click()
    await expect(page.getByText(/^(Session ID copied|会话 ID 已复制)$/)).toBeVisible()
    await expect.poll(() => process.platform === 'win32'
      ? execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::Write((Get-Clipboard -Raw))'], { encoding: 'utf8', windowsHide: true })
      : execFileSync('pbpaste', { encoding: 'utf8' })).toBe(child)
    await page.screenshot({ timeout: 45_000, path: info.outputPath('side-copy-id.png') })

    await mainInput.fill('Desktop parent approval [e2e:approval]'); await mainInput.press('Enter')
    const allow = main.getByRole('button', { name: /^(Allow once|Allow this time|允许一次|仅本次允许)$/i })
    await expect(allow).toBeVisible()
    await expect(pending).toBeVisible()
    await page.screenshot({ timeout: 45_000, path: info.outputPath('parent-approval.png') })
    await allow.click()
    await expect(idle).toBeVisible()
    await expect.poll(() => sessionEventsOf(parentId).at(-1)?.data.reason?.kind).toBe('completed')
    await test.step('reading position through native reply completion', () => desktopReading(page!, side, info))
    if (extended) await windowsJourneys(page, main, parentId, info)
    verifyInventory()
    expect(errors).toEqual([])
  } finally {
    writeFileSync(info.outputPath('renderer-errors.json'), JSON.stringify(errors, null, 2))
    if (page && !page.isClosed()) {
      await page.bringToFront()
      await page.mouse.move(1, 1)
      await page.screenshot({ animations: 'disabled', timeout: 45_000, path: info.outputPath('desktop-final.png') })
      await info.attach('desktop-tree', { body: await page.locator('body').ariaSnapshot(), contentType: 'text/plain' })
    }
    await browser.close()
  }
})
