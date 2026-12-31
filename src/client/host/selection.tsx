import { createElement, useSyncExternalStore, type ComponentType, type RefObject } from 'react'
import * as primitives from '@deepseek-ai/dsh-client-ui-primitives'
import type { Context } from './contracts.ts'
import type { SidenotePreferences } from '../preferences.ts'

export interface MarkdownReader {
  readText(source: HTMLElement, range: Range): string | null
}

// The shared renderer retains link targets and fence metadata on its own nodes.
// Only DSH 0.4 exposes this ref. An older provider simply leaves it empty.
export const MarkdownProvider = (primitives as typeof primitives & {
  MarkdownDelegateProvider?: ComponentType<{ selectionRef: RefObject<MarkdownReader>; children: null }>
}).MarkdownDelegateProvider

/** Clip the original selection, not the badge range (which excludes file-link buttons). */
export function readMarkdown(reader: MarkdownReader, roots: Set<HTMLElement | null>, range: Range): string | null {
  const parts: string[] = []
  try {
    for (const root of roots) {
      if (!root || root.querySelector('[data-sidenote-no-quote], [data-turn-process-hidden], [data-turn-process-inline], [data-text-interaction-source]')) return null
      const slice = root.ownerDocument.createRange()
      slice.selectNodeContents(root)
      if (root.contains(range.startContainer)) slice.setStart(range.startContainer, range.startOffset)
      if (root.contains(range.endContainer)) slice.setEnd(range.endContainer, range.endOffset)
      const part = reader.readText(root, slice)
      if (!part?.trim()) return null
      parts.push(part)
    }
  } catch {
    return null
  }
  return parts.length ? parts.join('\n\n') : null
}

interface NativeQuoteProps {
  useSession<T>(select: (state: { sessionId: string }) => T): T
}

/** Coordinate the native surface with Sidenote's existing selection toolbar. */
export function registerNativeQuoteVisibility(ctx: Context, preferences: SidenotePreferences, ownsSelection: (sessionId: string) => boolean): void {
  type Entry = { options: { key?: string }; component: ComponentType<NativeQuoteProps> }
  const slots = ctx.slots as Context['slots'] & {
    entries(name: string): readonly Entry[]
    subscribe(name: string, listener: () => void): () => void
  }
  ctx.slots.inject('conversation.chat.text-interaction', () => {
    const patched = new Map<Entry, { original: Entry['component']; wrapped: Entry['component'] }>()
    const patch = (): void => {
      for (const entry of slots.entries('conversation.chat.text-interaction')) {
        if (entry.options.key !== 'quote' || patched.has(entry)) continue
        const Original = entry.component
        const Wrapped = (props: NativeQuoteProps) => {
          const state = useSyncExternalStore(preferences.subscribe, preferences.getSnapshot)
          const sessionId = props.useSession(session => session.sessionId)
          if (state.hidden || ownsSelection(sessionId)) return null
          return createElement(Original, props)
        }
        entry.component = Wrapped
        patched.set(entry, { original: Original, wrapped: Wrapped })
      }
    }
    patch()
    const unsubscribe = slots.subscribe('conversation.chat.text-interaction', patch)
    return () => {
      unsubscribe()
      for (const [entry, value] of patched) if (entry.component === value.wrapped) entry.component = value.original
    }
  })
}
