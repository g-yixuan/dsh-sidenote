import type { ConversationSnapshot } from './contracts.ts'

interface Item {
  kind?: string
  seq?: number
  status?: string
  blocks?: readonly unknown[]
  finalNode?: Item
  root?: Item
}

export interface ChatPublication {
  legacy?: ConversationSnapshot
  nodes?: { get(key: string): unknown; values?(): readonly { kind: string; data: Item }[] }
}

const publications = new WeakMap<ChatPublication, ConversationSnapshot>()

/** 0.4 publishes a new snapshot around a live node store. Materialize once
 * per publication, including hidden rows. The visible order omits folded
 * process rows and the turn footer repeats its closing assistant. */
export function conversationOf(state: ChatPublication | undefined, sessionId = ''): ConversationSnapshot | null {
  if (!state) return null
  if (state.legacy) return state.legacy
  const cached = publications.get(state)
  if (cached) return cached
  const rows = state.nodes?.values?.()
  if (!rows) return null
  const nodes: Item[] = []
  const runningCalls: Item[] = []
  let partial: Item | undefined
  for (const { kind, data } of rows) {
    if (kind === 'assistant-step') {
      if (data.finalNode) nodes.push(data.finalNode)
      else if (data.status === 'running') partial = data
    } else if (kind === 'tool-call' && data.root) {
      if (data.root.kind === 'tool-result') nodes.push(data.root)
      else runningCalls.push(data.root)
    } else if (['user', 'steering', 'context', 'turn-error'].includes(kind)) nodes.push(data)
  }
  nodes.sort((a, b) => (a.seq ?? Infinity) - (b.seq ?? Infinity))
  const snapshot = { sessionId, nodes, partial, runningCalls, running: !!partial || runningCalls.length > 0 }
  publications.set(state, snapshot)
  return snapshot
}
