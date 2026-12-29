import { elementOf, NON_QUOTE, quoteNodeVisible } from './dom.ts'
import type { DocumentSource } from '../annotations/document.ts'

const BUILTIN = '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/'
const BODIES: Readonly<Record<string, string>> = {
  markdown: '[data-document-markdown]', text: '[data-textpreview-plain]',
  code: '[data-code-preview] [data-code-block-content], [data-code-viewer] .cm-content, [data-textpreview-plain]',
  pdf: '[data-pdf-preview]', office: '[data-pdf-preview]',
}

/** 0.3 can encode an absolute file path. Keep the source relative to the
 * owning session, and avoid leaking a home directory for external files. */
export function excerptSource(source: DocumentSource, cwd?: string): DocumentSource {
  if (!/^(?:[A-Za-z]:)?[\\/]/.test(source.path)) return source
  const path = source.path.replace(/[\\/]+/g, '/')
  const root = cwd?.replace(/[\\/]+/g, '/').replace(/\/$/, '')
  const relative = root !== undefined && path.startsWith(root + '/') ? path.slice(root.length + 1) : undefined
  return { ...source, path: relative || path.split('/').at(-1)! }
}

/** DSH workspace-path URI grammar and built-in preview renderers only. */
export function documentRegionOf(range: Range, currentSessionId: string) {
  const start = elementOf(range.startContainer), end = elementOf(range.endContainer)
  const preview = start?.closest<HTMLElement>('[data-document-preview][data-textpreview-url]')
  if (!preview || end?.closest('[data-document-preview][data-textpreview-url]') !== preview) return undefined
  const sidebar = preview.closest<HTMLElement>('[data-sidebar-right-session]')
  if (!currentSessionId || sidebar?.dataset.sidebarRightSession !== currentSessionId || !quoteNodeVisible(preview)) return undefined
  // Geometry belongs to this tab; a neighbouring side-chat composer must not clip it.
  const view = preview.closest<HTMLElement>('[data-sidebar-right-tab]') ?? preview
  const renderer = preview.dataset.documentPreview!
  const kind = renderer.startsWith(BUILTIN) ? renderer.slice(BUILTIN.length) : ''
  const selector = BODIES[kind]
  const body = selector ? preview.querySelector<HTMLElement>(selector) : null
  if (!body?.contains(range.startContainer) || !body.contains(range.endContainer)) return undefined
  const address = preview.dataset.textpreviewUrl!
  const match = /^dsh-resource:\/\/file\/session\/([^/]+)\/([^?#]*)/.exec(address)
  if (!match) return undefined
  let source: DocumentSource
  try {
    source = { sessionId: decodeURIComponent(match[1]!), path: match[2]!.split('/').map(decodeURIComponent).join('/') }
  } catch { return undefined }
  if (!source.path.trim() || !source.sessionId) return undefined
  return { preview, view, body, address, source, code: kind === 'code', pdf: kind === 'pdf' || kind === 'office' }
}

/** Code banners/line-number decorations are omitted; PDF status chrome is never text. */
export function documentTextAllowed(node: Text, pdf: boolean): boolean {
  const element = node.parentElement
  if (!element || element.closest(NON_QUOTE) || !quoteNodeVisible(node)) return false
  if (getComputedStyle(element).userSelect === 'none') return false
  return !pdf || element.closest(PDF_TEXT) !== null
}

export const PDF_TEXT = '[data-pdf-text], .page[data-page-number] .textLayer'

export function pdfPageOf(node: Text): number {
  const page = node.parentElement?.closest<HTMLElement>('[data-pdf-page], .page[data-page-number]')
  return Number(page?.dataset.pdfPage ?? page?.dataset.pageNumber)
}

interface Editor {
  contentDOM: HTMLElement
  state: {
    selection: { ranges: readonly { from: number; to: number }[] }
    sliceDoc(from: number, to: number): string
  }
}

/** CodeMirror virtualizes lines, so the DOM range is only a toolbar anchor.
 * Use the viewer's own editor instance (EditorView.findFromDOM lookup).
 * Decline ambiguous or detached selections instead of quoting a viewport. */
export function editorSelection(body: HTMLElement): string | undefined {
  const content = body as HTMLElement & { cmTile?: { root?: { view?: Editor } } }
  const editor = content.cmTile?.root?.view
  if (!editor || editor.contentDOM !== body) return undefined
  const { state } = editor
  const [range] = state.selection.ranges
  if (state.selection.ranges.length !== 1 || !range || range.from >= range.to) return undefined
  return state.sliceDoc(range.from, range.to)
}
