import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { conversationViewOf, focusSideComposer } from '../host/dom.ts'
import { IconTrashOutline16 } from '../host/icons.ts'
import { MenuSurface, MenuTooltip } from '../host/menuSurface.ts'
import { useLocaleTick } from '../locale-tick.ts'
import { t } from '../locales.ts'
import css from './side-menu.module.css'

export type SideMenuItem = {
  kind: 'new' | 'focus' | 'reopen'
  id: string
  label: string
  detail?: string
  title?: string
}

const keyOf = (item: SideMenuItem) => `${item.kind}:${item.id}`
const VISIBLE_ROWS = 5

export function SideChatMenu({ readItems, onSelect, onRemove, onClose }: {
  readItems(): SideMenuItem[]
  onSelect(item: SideMenuItem): boolean
  onRemove(item: SideMenuItem): boolean
  onClose(): void
}) {
  useLocaleTick()
  const [items, setItems] = useState(readItems)
  const [query, setQuery] = useState('')
  const [highlight, setHighlight] = useState('new:new')
  const [confirming, setConfirming] = useState<string>()
  const confirmationHintId = useId()
  const [error, setError] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const scrollRequested = useRef(false)
  const selectedRow = useRef<HTMLButtonElement>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)
  const needle = query.trim().toLowerCase()
  const matches = (item: SideMenuItem): boolean => `${item.label} ${item.detail ?? ''}`.toLowerCase().includes(needle)
  const shown = items.filter(matches)
  const visibleGroups = new Set(shown.slice(0, VISIBLE_ROWS).filter(item => item.kind !== 'new').map(item => item.kind)).size
  const active = shown.find(item => keyOf(item) === highlight) ?? shown[0]
  const activeKey = active && keyOf(active)
  const close = (restoreFocus: boolean): void => {
    if (restoreFocus && root.current) focusSideComposer(conversationViewOf(root.current))
    onClose()
  }
  const reveal = (element: HTMLElement | null): boolean => {
    const list = viewport.current
    if (!list || !element) return false
    const bounds = list.getBoundingClientRect()
    const row = (element.closest('[data-sidenote-side-menu-row]') ?? element).getBoundingClientRect()
    if (row.top < bounds.top) list.scrollTop += row.top - bounds.top
    else if (row.bottom > bounds.bottom) list.scrollTop += row.bottom - bounds.bottom
    return row.bottom <= bounds.top || row.top >= bounds.bottom
  }

  useLayoutEffect(() => {
    const card = root.current
    if (!card) return
    const fit = (event?: Event): void => {
      if (event?.target instanceof Node && card.contains(event.target)) return
      const top = Math.max(8, conversationViewOf(card).getBoundingClientRect().top + 8)
      card.style.maxHeight = `${Math.max(0, card.getBoundingClientRect().bottom - top)}px`
    }
    fit()
    search.current?.focus({ preventScroll: true })
    window.addEventListener('resize', fit)
    window.addEventListener('scroll', fit, true)
    return () => { window.removeEventListener('resize', fit); window.removeEventListener('scroll', fit, true) }
  }, [])
  useEffect(() => {
    const dismiss = (event: PointerEvent): void => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) onClose()
    }
    document.addEventListener('pointerdown', dismiss, true)
    return () => document.removeEventListener('pointerdown', dismiss, true)
  }, [onClose])
  useEffect(() => {
    const card = root.current
    return () => { queueMicrotask(() => { if (!card?.isConnected) onClose() }) }
  }, [onClose])
  useLayoutEffect(() => {
    if (confirming) {
      cancelButton.current?.focus({ preventScroll: true })
      reveal(cancelButton.current)
    }
  }, [confirming])
  useLayoutEffect(() => {
    // Pointer highlights leave both the menu and its scroll position in place.
    if (!confirming && scrollRequested.current) reveal(selectedRow.current)
    scrollRequested.current = false
  }, [activeKey, query, confirming])

  function select(item: SideMenuItem): void {
    if (onSelect(item)) close(true)
    else { setItems(readItems()); setError(true) }
  }
  function remove(item: SideMenuItem): void {
    const success = onRemove(item)
    const next = readItems()
    const remaining = next.filter(matches)
    const nearby = remaining[Math.min(shown.indexOf(item), remaining.length - 1)]
    scrollRequested.current = true
    setItems(next)
    setConfirming(undefined)
    setHighlight(nearby ? keyOf(nearby) : '')
    setError(!success)
    search.current?.focus({ preventScroll: true })
  }
  function handleKey(event: KeyboardEvent): void {
    event.stopPropagation()
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      if (confirming) { setConfirming(undefined); search.current?.focus({ preventScroll: true }) }
      else close(true)
      return
    }
    if (event.target !== search.current || !active || confirming) return
    if (event.key === 'Enter') {
      event.preventDefault()
      // A manual scroll can hide the keyboard highlight while search keeps focus.
      if (!event.repeat && !reveal(selectedRow.current)) select(active)
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (shown.length === 1) return
      const index = (shown.indexOf(active) + (event.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length
      scrollRequested.current = true
      setHighlight(keyOf(shown[index]!))
    }
  }

  function renderRow(item: SideMenuItem) {
    const key = keyOf(item)
    const selected = active && keyOf(active) === key
    return <div key={key} className={css.row} data-sidenote-side-menu-row="" data-active={selected || undefined} onMouseEnter={() => setHighlight(key)}>
      {confirming === key ? <div className={css.confirmation}>
        <span className={css.confirmTitle}>{t('cmdRemoveConfirm', { title: item.title ?? item.label })}</span>
        <span className={css.confirmHint} id={confirmationHintId}>{t('cmdRemoveHint')}</span>
        <div className={css.confirmActions}>
          <button type="button" ref={cancelButton} onClick={() => { setConfirming(undefined); search.current?.focus({ preventScroll: true }) }}>{t('cmdRemoveCancel')}</button>
          <button type="button" className={css.danger} aria-describedby={confirmationHintId} onClick={() => remove(item)}>{t('cmdRemove')}</button>
        </div>
      </div> : <>
        <button type="button" ref={selected ? selectedRow : undefined} className={css.choice} onFocus={() => setHighlight(key)} onClick={() => select(item)}>
          <span className={css.label}>{item.label}</span>{item.detail && <span className={css.detail}>{item.detail}</span>}
        </button>
        {item.kind === 'reopen' && <MenuTooltip label={t('cmdRemove')} side="top" delayMs={250} portal><button type="button" className={css.remove}
          aria-label={t('cmdRemoveNamed', { title: item.title ?? item.label })} onFocus={() => setHighlight(key)} onClick={() => { setHighlight(key); setConfirming(key); setError(false) }}>
          <IconTrashOutline16 size={15} />
        </button></MenuTooltip>}
      </>}
    </div>
  }

  return <MenuSurface ref={root} className={css.card} role="dialog" aria-label={t('cmdMenuTitle')} data-sidenote-side-menu=""
    onKeyDown={handleKey} onBlur={event => { if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) onClose() }}
    onMouseDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
    <div className={css.search}>
      <input ref={search} aria-label={t('cmdSearch')} placeholder={t('cmdSearchPlaceholder')} value={query}
        onChange={event => { scrollRequested.current = true; setQuery(event.target.value); setHighlight(''); setConfirming(undefined); setError(false) }} />
    </div>
    {error && <div className={css.error} role="alert">{t('cmdMenuFailed')}</div>}
    <div className={css.viewport} ref={viewport} style={{ '--visible-rows': VISIBLE_ROWS, '--visible-groups': visibleGroups } as CSSProperties}>
      {shown.filter(item => item.kind === 'new').map(renderRow)}
      {(['focus', 'reopen'] as const).map(kind => {
        const group = shown.filter(item => item.kind === kind)
        return group.length > 0 && <div key={kind} className={css.group} role="group" aria-label={t(kind === 'focus' ? 'cmdOpenGroup' : 'cmdClosedGroup')}>
          <div className={css.heading}>{t(kind === 'focus' ? 'cmdOpenGroup' : 'cmdClosedGroup')}</div>
          {group.map(renderRow)}
        </div>
      })}
      {shown.length === 0 && <div className={css.empty}>{t('cmdNoMatches')}</div>}
    </div>
  </MenuSurface>
}
