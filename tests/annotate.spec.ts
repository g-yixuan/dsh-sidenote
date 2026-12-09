/**
 * 纯函数单测：注释 store（增删 / 批内编号 / 计数 / sent 迁移 / 持久化）、
 * 协议块 v4 序列化、旧消息反解析与全文保留。
 * 全部为 node 环境的纯函数测试（无 jsdom 依赖）。
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { createAnnotationStore } from '../src/client/annotations/model.ts'
import type { ChatAnnotationDraft } from '../src/client/annotations/model.ts'
import {
  PROTOCOL_HEADER_RE,
  buildProtocolBlock,
  splitProtocolPrefix,
} from '../src/client/annotations/format.ts'
import { BADGE_SPREAD_STEP, spreadBadgePoint } from '../src/client/annotate/anchor.ts'
import { currentSessionIdOf } from '../src/client/annotate/index.tsx'
import type { Context } from '../src/client/host/contracts.ts'

function draft(sessionId: string, text: string, note = ''): ChatAnnotationDraft {
  return { sessionId, anchorKey: 'k1', text, anchorText: text, occurrence: 0, note }
}

function fakeStorage() {
  const map = new Map<string, string>()
  return {
    get length() { return map.size },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v) },
    removeItem: (k: string) => { map.delete(k) },
    map,
  }
}

describe('source/target and storage failures', () => {
  it('revives a quote into its original target while preserving a different source', () => {
    const storage = fakeStorage()
    const first = createAnnotationStore(() => 1, storage)
    first.add({ ...draft('child', 'full quote', 'note'), sourceSessionId: 'parent', sourceSurface: 'main' })
    const second = createAnnotationStore(() => 2, storage)
    expect(second.list('parent')).toEqual([])
    expect(second.listActive('child')).toMatchObject([{ sourceSessionId: 'parent', sourceSurface: 'main', note: 'note' }])
    expect(second.add(draft('child', 'another')).number).toBe(2)
  })

  it('a corrupt session key does not discard a different healthy session', () => {
    const storage = fakeStorage()
    storage.setItem('dsh-sidenote:annotations:v1:broken', 'not json')
    createAnnotationStore(() => 1, storage).add(draft('healthy', 'keep me'))
    expect(createAnnotationStore(() => 2, storage).list('healthy')).toMatchObject([{ text: 'keep me' }])
  })

  it('keeps content in memory when writes fail and reports the persistence gap', () => {
    const storage = fakeStorage()
    storage.setItem = () => { throw new Error('quota') }
    const store = createAnnotationStore(() => 1, storage)
    const saved = store.add(draft('child', 'complete quote', 'complete note'))
    expect(store.get(saved.id)).toMatchObject({ text: 'complete quote', note: 'complete note' })
    expect(store.getStorageStatus()).toBe('memory')
  })
})

describe('currentSessionIdOf', () => {
  const ctxWithCurrent = (current: unknown): Context => ({
    sessions: { list: { getSnapshot: () => ({ current }) } },
  } as unknown as Context)

  it('uses the native sidebar selection, including an explicitly absent session', () => {
    let mounted: string | undefined = 's-main'
    const ctx = {
      ...ctxWithCurrent('s-stale'),
      get: (name: string) => name === 'sidebarRight' ? {
        openTab() {},
        mounted: { getSnapshot: () => mounted },
      } : undefined,
    } as unknown as Context
    expect(currentSessionIdOf(ctx)).toBe('s-main')
    mounted = undefined
    expect(currentSessionIdOf(ctx)).toBe('')
  })

  it('0.1.5 的列表 current 优先', () => {
    expect(currentSessionIdOf(ctxWithCurrent('s-main'))).toBe('s-main')
  })

  it('0.1.7 无 current 字段且 node 环境无 DOM → 空串（不抛错）', () => {
    expect(currentSessionIdOf(ctxWithCurrent(undefined))).toBe('')
  })

  it('list 抛错时降级为空串（不阻断划选监听）', () => {
    const ctx = { sessions: { list: { getSnapshot: () => { throw new Error('gone') } } } } as unknown as Context
    expect(currentSessionIdOf(ctx)).toBe('')
  })
})

describe('annotation store', () => {
  // 真实 localStorage 环境（--localstorage-file）下隔离各测试；无 localStorage 时是空操作。
  beforeEach(() => { globalThis.localStorage?.clear() })

  it('assigns per-session numbers in creation order, starting at 1', () => {
    const store = createAnnotationStore()
    const a1 = store.add(draft('s1', '甲'))
    const a2 = store.add(draft('s1', '乙'))
    const b1 = store.add(draft('s2', '丙'))
    expect([a1.number, a2.number]).toEqual([1, 2])
    expect(b1.number).toBe(1)
    expect(new Set([a1.id, a2.id, b1.id]).size).toBe(3)
  })

  it('repacks active numbers after deletion without changing local identities', () => {
    const store = createAnnotationStore()
    const first = store.add(draft('s1', '一'))
    const second = store.add(draft('s1', '二'))
    store.remove(first.id)
    expect(store.get(second.id)?.number).toBe(1)
    const third = store.add(draft('s1', '三'))
    expect(store.listActive('s1').map(a => a.number)).toEqual([1, 2])
    expect(third.id).toBeGreaterThan(second.id)
  })

  it('starts each batch at 1 and leaves sent numbers frozen', () => {
    const store = createAnnotationStore()
    const first = store.add(draft('s1', '甲'))
    const second = store.add(draft('s1', '乙'))
    store.markSent([first.id, second.id])
    const third = store.add(draft('s1', '丙'))
    const fourth = store.add(draft('s1', '丁'))
    expect([third.number, fourth.number]).toEqual([1, 2])
    store.remove(third.id)
    expect(store.list('s1').map(a => [a.number, a.state])).toEqual([
      [1, 'sent'], [2, 'sent'], [1, 'active'],
    ])
  })

  it('freezes submitted numbers and restarts quotes added during admission', () => {
    const store = createAnnotationStore(() => 1, null)
    const first = store.add(draft('s1', '一'))
    const second = store.add(draft('s1', '二'))
    const late = store.add(draft('s1', '新增'))
    store.remove(first.id)
    expect(store.get(second.id)?.number).toBe(1)
    store.markSent([second.id], new Map([[second.id, 2]]))
    expect(store.get(second.id)).toMatchObject({ state: 'sent', number: 2 })
    expect(store.get(late.id)).toMatchObject({ state: 'active', number: 1 })
  })

  it('counts only active annotations per session (chip count)', () => {
    const store = createAnnotationStore()
    store.add(draft('s1', '一'))
    store.add(draft('s1', '二'))
    store.add(draft('s2', '三'))
    expect(store.countActive('s1')).toBe(2)
    expect(store.countActive('s2')).toBe(1)
    expect(store.countActive('nope')).toBe(0)
  })

  it('markSent 只翻转指定 id（窗口内新增的不误标）', () => {
    const store = createAnnotationStore()
    const a1 = store.add(draft('s1', '一'))
    const a2 = store.add(draft('s1', '二'))
    store.markSent([a1.id])
    expect(store.get(a1.id)?.state).toBe('sent')
    expect(store.get(a2.id)?.state).toBe('active')
    expect(store.countActive('s1')).toBe(1)
    // 幂等：再次 markSent 同 id 不再变化
    const version = store.getSnapshot()
    store.markSent([a1.id])
    expect(store.getSnapshot()).toBe(version)
  })

  it('setNote updates the note and tolerates unknown ids', () => {
    const store = createAnnotationStore()
    const a = store.add(draft('s1', '原文', ''))
    store.setNote(a.id, '这是我的注解')
    expect(store.get(a.id)?.note).toBe('这是我的注解')
    const version = store.getSnapshot()
    store.setNote(999, 'x')
    expect(store.getSnapshot()).toBe(version)
  })

  it('notifies subscribers on every mutation', () => {
    const store = createAnnotationStore()
    let calls = 0
    const off = store.subscribe(() => { calls += 1 })
    const a = store.add(draft('s1', '一'))
    store.setNote(a.id, 'n')
    store.remove(a.id)
    expect(calls).toBe(3)
    off()
    store.add(draft('s1', '二'))
    expect(calls).toBe(3)
  })
})

describe('protocol block v4 and legacy readers', () => {
  it('wraps typed references once and omits empty notes', () => {
    const block = buildProtocolBlock([
      { text: '原文片段 1', note: 'xxx', number: 1 },
      { text: '多行\n原文', note: '', number: 2 },
    ])
    expect(block).toMatch(/^<sidenote-context version="4">\n<guidance>/)
    expect(block.match(/<guidance>/g)).toHaveLength(1)
    expect(block).toContain('<reference type="annotation" index="1" source="main-chat">\n<quote>原文片段 1</quote>\n<note>xxx</note>\n</reference>')
    expect(block).toContain('<reference type="annotation" index="2" source="main-chat">\n<quote>多行\n原文</quote>\n</reference>')
    expect(block.endsWith('</sidenote-context>')).toBe(true)
  })

  it('嵌套消歧：引用内容自身含「」/markdown 不影响解析', () => {
    const block = buildProtocolBlock([{ text: '这里有「内层引号」和 > 引用符', note: '注', number: 3 }])
    const msg = `${block}\n\n我的问题`
    const parsed = splitProtocolPrefix(msg)
    expect(parsed).not.toBeNull()
    expect(parsed!.annotations).toHaveLength(1)
    expect(parsed!.annotations[0]).toEqual({ id: 3, quote: '这里有「内层引号」和 > 引用符', note: '注' })
  })

  it('前缀反解析：注释+正文、正文留白边界正确', () => {
    const block = buildProtocolBlock([{ text: 'A', note: '', number: 1 }])
    const parsed = splitProtocolPrefix(`${block}\n\n正文内容`)
    expect(parsed).not.toBeNull()
    expect(parsed!.annotations).toEqual([{ id: 1, quote: 'A', note: '' }])
    expect((`${block}\n\n正文内容`).slice(parsed!.length)).toBe('正文内容')
  })

  it('普通消息不误判', () => {
    expect(splitProtocolPrefix('随便聊聊')).toBeNull()
    expect(splitProtocolPrefix('我批注了以下 2 处内容：\n但没有 XML 块')).toBeNull()
    expect(splitProtocolPrefix('')).toBeNull()
  })

  it('回流块前缀一并反解析（回流在前、注释在后）', () => {
    const msg = '<reflow source="Side 2" reason="r">\n结论全文\n</reflow>\n\n'
      + '我批注了以下 1 处内容：\n<annotation id="1"><quote>A</quote><note>n</note></annotation>\n\n正文'
    const parsed = splitProtocolPrefix(msg)
    expect(parsed).not.toBeNull()
    expect(parsed!.reflows).toEqual([{ source: 'Side 2', content: '结论全文' }])
    expect(parsed!.annotations).toHaveLength(1)
    expect(msg.slice(parsed!.length)).toBe('正文')
  })


  it('keeps the reference indices equal to the source badge numbers', () => {
    const store = createAnnotationStore(() => 1, null)
    const old = store.add(draft('s1', '上一批'))
    store.markSent([old.id])
    const current = store.add(draft('s1', '本批原文', '说明'))
    const wire = buildProtocolBlock([current])
    expect(wire).toContain('<reference type="annotation" index="1" source="main-chat">\n<quote>本批原文</quote>\n<note>说明</note>\n</reference>')
    expect(splitProtocolPrefix(wire)?.annotations).toEqual([{ id: 1, quote: '本批原文', note: '说明' }])
  })

  it.each(['', 'Annotation ids stay stable within their session scope. Local numbers apply only to this message. Identify annotations by quoted words or notes in replies. Keep ids and scopes internal.\n', 'Annotation ids stay stable within this conversation. Local numbers apply only to this message.\n'])('reads preview messages with their original display numbers', guidance => {
    const text = '我批注了以下 1 处内容：\n' + guidance
      + '<annotation id="8" local="1" scope="s1">\n<quote>第二批原文</quote>\n<note>说明</note>\n</annotation>\n\n当前问题'
    const parsed = splitProtocolPrefix(text)!
    expect(parsed.annotations).toEqual([{ id: 1, quote: '第二批原文', note: '说明' }])
    expect(text.slice(parsed.length)).toBe('当前问题')
  })

  it('protocol header regex matches both locales, rejects lookalikes', () => {
    expect(PROTOCOL_HEADER_RE.test('我批注了以下 2 处内容：')).toBe(true)
    expect(PROTOCOL_HEADER_RE.test('I annotated 1 passage(s) of the conversation above:')).toBe(true)
    expect(PROTOCOL_HEADER_RE.test('我批注了以下 2 处内容')).toBe(false)
    expect(PROTOCOL_HEADER_RE.test('随便一句 我批注了以下 2 处内容：')).toBe(false)
  })


})

describe('store 持久化（localStorage 注入替身）', () => {
  it('another session’s successful write does not hide an unsaved quote', () => {
    const storage = fakeStorage()
    const original = storage.setItem.bind(storage)
    let rejectFirst = true
    storage.setItem = (key, value) => {
      if (key.endsWith(':s1') && rejectFirst) throw new Error('quota')
      original(key, value)
    }
    const store = createAnnotationStore(() => 1, storage)
    const first = store.add(draft('s1', '未保存全文'))
    store.add(draft('s2', '另一个会话可保存'))
    expect(store.getStorageStatus()).toBe('memory')
    expect(store.getStorageStatus('s1')).toBe('memory')
    expect(store.getStorageStatus('s2')).toBe('persistent')
    rejectFirst = false
    store.setNote(first.id, '写入恢复')
    expect(store.getStorageStatus()).toBe('persistent')
  })
  it('mutation 后按会话落盘，清空后删键', () => {
    const storage = fakeStorage()
    const store = createAnnotationStore(() => 1, storage)
    const a = store.add(draft('s1', '原文', '注'))
    expect(storage.map.size).toBe(1)
    store.remove(a.id)
    expect(storage.map.size).toBe(0)
  })

  it('刷新后水合恢复：新批从 1 开始、已发送编号保留', () => {
    const storage = fakeStorage()
    const first = createAnnotationStore(() => 1, storage)
    first.add(draft('s1', '甲'))
    const b = first.add(draft('s1', '乙', '注'))
    first.markSent(first.list('s1').map(a => a.id))
    const second = createAnnotationStore(() => 2, storage)
    expect(second.list('s1')).toHaveLength(2)
    expect(second.list('s1').every(a => a.state === 'sent')).toBe(true)
    // 新一批从 1 开始
    const c = second.add(draft('s1', '丙'))
    expect(c.number).toBe(1)
    // id 也不与水合的撞车
    expect(c.id).toBeGreaterThan(b.id)
  })

  it('migrates legacy numbers: sent numbers kept, active batch re-packed', () => {
    const storage = fakeStorage()
    storage.setItem('dsh-sidenote:annotations:v1:s1', JSON.stringify([
      { id: 1, number: 2, sessionId: 's1', anchorKey: 'k', text: '旧一', anchorText: '旧一', occurrence: 0, note: '', state: 'sent', createdAt: 1 },
      { id: 2, number: 5, sessionId: 's1', anchorKey: 'k', text: '旧二', anchorText: '旧二', occurrence: 0, note: '', state: 'sent', createdAt: 2 },
      { id: 3, number: 7, sessionId: 's1', anchorKey: 'k', text: '待一', anchorText: '待一', occurrence: 0, note: '', state: 'active', createdAt: 3 },
      { id: 4, number: 8, sessionId: 's1', anchorKey: 'k', text: '待二', anchorText: '待二', occurrence: 0, note: '', state: 'active', createdAt: 4 },
    ]))
    const store = createAnnotationStore(() => 1, storage)
    expect(store.list('s1').map(item => [item.text, item.number, item.state])).toEqual([
      ['旧一', 2, 'sent'],
      ['旧二', 5, 'sent'],
      ['待一', 1, 'active'],
      ['待二', 2, 'active'],
    ])
    expect(store.add(draft('s1', '下一条'))).toMatchObject({ number: 3 })
  })

  it('keeps preview sent display numbers when removing the second numbering layer', () => {
    const storage = fakeStorage()
    const old = createAnnotationStore(() => 1, storage)
    const a = old.add(draft('s1', '已发送'))
    old.markSent([a.id])
    const entries = [{ ...old.get(a.id), number: 8, localNumber: 1 }, { ...a, id: 2, number: 9, localNumber: 3 }]
    storage.setItem('dsh-sidenote:annotations:v1:s1', JSON.stringify(entries))
    const store = createAnnotationStore(() => 2, storage)
    expect(store.list('s1').map(item => [item.number, item.state])).toEqual([[1, 'sent'], [1, 'active']])
    expect(store.add(draft('s1', '新增')).number).toBe(2)
  })

  it('畸形持久化数据被容错丢弃', () => {
    const storage = fakeStorage()
    storage.setItem('dsh-sidenote:annotations:v1:s1', JSON.stringify([{ bogus: true }, null]))
    storage.setItem('dsh-sidenote:annotations:v1:s2', 'not json')
    const store = createAnnotationStore(() => 1, storage)
    expect(store.list('s1')).toHaveLength(0)
    expect(store.list('s2')).toHaveLength(0)
  })

  it('保留旧引用，丢弃损坏的跨段锚点而不退回错误的单段位置', () => {
    const storage = fakeStorage()
    const original = createAnnotationStore(() => 1, storage).add(draft('s1', 'legacy quote'))
    storage.setItem('dsh-sidenote:annotations:v1:s1', JSON.stringify([original,
      { ...original, id: 2, anchors: [] },
      { ...original, id: 3, anchors: [null, null] },
      { ...original, id: 4, anchors: [{ anchorKey: 'a', anchorText: 'text', occurrence: -1 }, { anchorKey: 'b', anchorText: 'next', occurrence: 0 }] },
    ]))
    const restored = createAnnotationStore(() => 2, storage).list('s1')
    expect(restored).toHaveLength(1)
    expect(restored[0]?.text).toBe('legacy quote')
    expect(restored[0]).not.toHaveProperty('anchors')
  })
})

describe('badge spreading (同点位角标错开)', () => {
  it('keeps a non-colliding point untouched', () => {
    expect(spreadBadgePoint({ x: 100, y: 100 }, [])).toEqual({ x: 100, y: 100 })
    expect(spreadBadgePoint({ x: 100, y: 100 }, [{ x: 300, y: 300 }])).toEqual({ x: 100, y: 100 })
  })
  it('spreads colliding badges downward by the step', () => {
    const first = { x: 100, y: 100 }
    const second = spreadBadgePoint({ x: 100, y: 100 }, [first])
    expect(second).toEqual({ x: 100, y: 100 + BADGE_SPREAD_STEP })
    const third = spreadBadgePoint({ x: 100, y: 100 }, [first, second])
    expect(third).toEqual({ x: 100, y: 100 + BADGE_SPREAD_STEP * 2 })
  })
  it('does not collide with far-away badges', () => {
    const placed = [{ x: 100, y: 100 }, { x: 100, y: 100 + BADGE_SPREAD_STEP }]
    expect(spreadBadgePoint({ x: 100, y: 400 }, placed)).toEqual({ x: 100, y: 400 })
  })
})
