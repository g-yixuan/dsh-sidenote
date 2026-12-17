/**
 * 无-BS 直连档：原生宿主 + 不装 better-sidebar——
 * 验证 optional peer 后的主路径：插件激活（无 cordis inject 门禁崩溃）、
 * 顶栏入口开 tab、面板渲染（seed 会话
 * 必须实际 fork 出 child、加载历史并提供可用输入框）。
 *
 * 由 e2e-mount.sh 在 BS_VERSION=none 时调用（本 spec 不依赖 BS 的 DOM 面）。
 */
import { test, expect } from '@playwright/test'
import { dragText, openSideChat, prepareSeedPage, registerSeedWorkspace, sideChatOf } from './journey'

test.beforeAll(registerSeedWorkspace)

for (const target of ['主聊', '侧聊'] as const) test(`${target}输入框保留外部槽位的 flex 排序`, async ({ page }) => {
  await prepareSeedPage(page)
  if (target === '侧聊') await openSideChat(page)
  const view = target === '侧聊' ? sideChatOf(page) : page.locator('[data-conversation-session]').first()
  const slot = view.locator('[data-slot="conversation.composer.bar"]')

  // Reproduce a skin sorting slot children without assuming the plugin's wrapper class.
  await slot.evaluate(element => {
    const stack = element.parentElement!
    stack.dataset.composerLayoutTest = ''
    stack.style.cssText += '; display: flex; flex-direction: column; height: 400px; width: min(100%, 360px)'
    const panel = document.createElement('div')
    panel.dataset.composerLayoutPanel = ''
    panel.textContent = '输入框应排在此内容区下方'
    panel.style.cssText = 'order: 1; flex: 1; min-height: 120px'
    stack.prepend(panel)
  })
  await page.addStyleTag({ content: '[data-composer-layout-test] > [data-slot="conversation.composer.bar"] > * { order: 3; }' })

  const card = slot.locator('[data-composer-card]')
  const panel = view.locator('[data-composer-layout-panel]')
  await card.scrollIntoViewIfNeeded()
  const cardBounds = (await card.boundingBox())!
  const panelBounds = (await panel.boundingBox())!
  const stackBounds = (await slot.locator('..').boundingBox())!
  expect(cardBounds.y).toBeGreaterThanOrEqual(panelBounds.y + panelBounds.height)
  expect(cardBounds.width).toBeGreaterThan(200)
  expect(cardBounds.x).toBeGreaterThanOrEqual(stackBounds.x)
  expect(cardBounds.x + cardBounds.width).toBeLessThanOrEqual(stackBounds.x + stackBounds.width)
  await page.screenshot({ path: `test-results/composer-layout-${target === '主聊' ? 'main' : 'side'}.png` })
})

test('侧聊入口和工具栏使用宿主提示，禁用时仍能悬停查看原因', async ({ page }) => {
  await prepareSeedPage(page)
  const header = page.getByRole('button', { name: /Open a side chat|打开侧边聊天/ }).first()
  const tooltip = page.getByRole('tooltip')
  await expect(header).not.toHaveAttribute('title')
  await header.hover()
  await expect(tooltip).toHaveText(/Open a side chat|打开侧边聊天/)
  await page.mouse.move(0, 0)
  await expect(tooltip).toHaveCount(0)
  await header.press('Tab')
  await page.keyboard.press('Shift+Tab')
  await expect(tooltip).toHaveText(/Open a side chat|打开侧边聊天/)
  await header.press('Tab')
  await expect(tooltip.filter({ hasText: /Open a side chat|打开侧边聊天/ })).toHaveCount(0)

  await openSideChat(page)
  const side = sideChatOf(page)
  const reflow = side.getByRole('button', { name: /^(Reflow all|整段回流)$/ })
  const save = side.getByRole('button', { name: /^(Save as session|保存为正式会话)$/ })
  await expect(reflow).toBeDisabled()
  await expect(reflow).not.toHaveAttribute('title')
  await reflow.locator('..').hover()
  await expect(tooltip).toHaveText(/Bring all Q&A pairs|把该侧聊全部问答对/)
  await page.mouse.move(0, 0)
  await expect(tooltip).toHaveCount(0)
  await expect(save).not.toHaveAttribute('title')
  await expect(save).toBeEnabled()
  await save.press('Tab')
  await page.keyboard.press('Shift+Tab')
  await expect(tooltip).toHaveText(/Fork this side chat into|把侧边聊天转为/)
  await side.locator('[data-composer-input]').fill('Keep this unsent draft')
  await expect(save).toBeDisabled()
  await save.locator('..').hover()
  await expect(tooltip).toHaveText(/Send or clear the draft|发送或清除草稿/)
  const bounds = await tooltip.boundingBox()
  expect(bounds!.x).toBeGreaterThanOrEqual(0)
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  await page.screenshot({ path: 'test-results/side-toolbar-tooltip-disabled.png' })
  await page.mouse.move(0, 0)
  await expect(tooltip).toHaveCount(0)
  const input = side.locator('[data-composer-input]')
  await input.press('ControlOrMeta+a')
  await input.press('Backspace')
  await expect(input).toHaveText('')
  await expect(save).toBeEnabled()
})

test('顶栏侧边按钮在宿主大字号下保持紧凑', async ({ page }) => {
  await prepareSeedPage(page)
  const button = page.getByRole('button', { name: /Open a side chat|打开侧边聊天/ }).first()
  await expect(button).toBeVisible()
  await button.evaluate(element => {
    element.parentElement!.style.fontSize = '16px'
    element.parentElement!.style.lineHeight = '28px'
  })

  await expect(button.locator('..')).toHaveCSS('font-size', '16px')
  await expect(button).toHaveCSS('font-size', '13px')
  await expect(button).toHaveCSS('line-height', '20px')
  await expect(button.locator('span')).toHaveCSS('font-size', '13px')
  await expect(button.locator('svg')).toHaveCSS('width', '13px')
  await expect(button.locator('svg')).toHaveCSS('height', '13px')
  await page.screenshot({ path: 'test-results/header-side-font.png' })
})

test('无-BS 直连档：真实 fork、历史与输入框就绪，无插件崩溃', async ({ page }) => {
  const pageErrors: string[] = []
  const consoleErrors: string[] = []
  page.on('pageerror', (error) => { pageErrors.push(String(error)); console.error('Browser error:', String(error)) })
  page.on('console', (message) => {
    if (message.type() === 'error') { consoleErrors.push(message.text()); console.error('Browser console:', message.text()) }
  })

  await prepareSeedPage(page)
  await expect(page.getByText('Failed to load plugins')).toHaveCount(0)
  await openSideChat(page)

  // 原生右栏开出「侧边」tab（标题槽活标题；实际 child、继承历史、输入框已由共用 helper 验证）。
  const sideTab = page.getByRole('tab', { name: /^(Side|侧边)/ }).first()
  await expect(sideTab, '侧边 tab 未出现——直连注册/编排未生效').toBeAttached({ timeout: 30_000 })

  // 插件级崩溃标记零容忍（连接类 warning 不在此列）。
  expect(pageErrors, 'pageerrors').toEqual([])
  expect(consoleErrors.filter(t => /dsh-sidenote/.test(t)), 'plugin console errors').toEqual([])
})

for (const entry of ['顶栏', '划选'] as const) test(`${entry}侧聊入口不受其他已挂载会话 DOM 影响`, async ({ page }) => {
  await prepareSeedPage(page)
  const parentId = process.env.DSH_E2E_SEED_SESSION!
  const main = page.locator(`[data-conversation-session="${parentId}"]`).first()
  const overlay = page.locator('[data-dsh-sidenote]')
  if (entry === '划选') {
    await dragText(page, main.locator('[data-chat-flow-kind="assistant-step"]').filter({ hasText: 'full history snapshot' }).first(), 'full history snapshot')
    await overlay.getByText(/^(Ask in side chat|在侧边聊天中提问)$/).click()
    await overlay.getByRole('textbox', { name: /^(Side chat note|侧边聊天注解)$/ }).fill('Quote the current session')
  }

  // A retained or external conversation can appear earlier in the document.
  await page.evaluate(() => {
    const background = document.createElement('div')
    background.hidden = true
    background.dataset.conversationSession = 'retained-other-session'
    document.body.prepend(background)
  })
  if (entry === '顶栏') {
    await openSideChat(page)
    return
  }

  await overlay.getByRole('button', { name: /^(Confirm and ask|确认并提问)$/ }).click()
  await expect(overlay.getByRole('textbox', { name: /^(Side chat note|侧边聊天注解)$/ })).toHaveCount(0)
  await expect(sideChatOf(page)).toHaveCount(1)
  const childId = await sideChatOf(page).getAttribute('data-sidenote-chat-session')
  expect(childId).toBeTruthy()
  await expect.poll(() => page.evaluate(id => JSON.parse(localStorage.getItem('dsh-sidenote:annotations:v1:' + id) ?? '[]'), childId)).toMatchObject([{ sourceSessionId: parentId, text: 'full history snapshot', note: 'Quote the current session', state: 'active' }])
})
