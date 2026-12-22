<script lang="ts">
  import { onDestroy, onMount } from 'svelte'
  import type { Annotation, Position } from '../lib/db'
  import type { ReadyInfo, RelocateInfo, SelectionInfo } from '../lib/viewer'
  import { foliateOutline } from '../lib/foliate'
  // @ts-ignore
  import 'foliate-js/view.js'
  // @ts-ignore
  import { Overlayer } from 'foliate-js/overlayer.js'
  // @ts-ignore
  import * as CFI from 'foliate-js/epubcfi.js'

  interface Props {
    file: File
    initial?: Position
    annotations: Annotation[]
    theme: { bg: string; fg: string; link: string; dark: boolean }
    fontSize: number
    lineHeight: number
    flow: 'paginated' | 'scrolled'
    onready: (info: ReadyInfo) => void
    onrelocate: (info: RelocateInfo) => void
    onselect: (info: SelectionInfo | null) => void
    onannotationclick: (id: string, rect: DOMRect) => void
    onkey: (e: KeyboardEvent) => void
    onerror: (msg: string) => void
  }
  let { file, initial, annotations, theme, fontSize, lineHeight, flow, onready, onrelocate, onselect, onannotationclick, onkey, onerror }: Props = $props()

  let host: HTMLDivElement
  let view: any = null
  let opened = $state(false)
  let isFixed = false
  let drawn = new Map<string, string>() // cfi -> color currently drawn

  const highlights = $derived(annotations.filter((a) => a.type === 'highlight' && a.anchor.kind === 'cfi'))

  const css = (t: Props['theme'], size: number, lh: number) => `
    @namespace epub "http://www.idpf.org/2007/ops";
    html { color-scheme: ${t.dark ? 'dark' : 'light'}; }
    html, body { background: ${t.bg} !important; color: ${t.fg} !important; }
    body { font-size: ${size}% !important; }
    body *:not(a):not(img):not(svg):not(svg *) { color: inherit !important; background-color: transparent !important; border-color: color-mix(in srgb, ${t.fg} 25%, transparent) !important; }
    a:any-link { color: ${t.link} !important; }
    p, li, blockquote, dd { line-height: ${lh} !important; text-align: justify; hyphens: auto; -webkit-hyphens: auto; widows: 2; orphans: 2; }
    [align="left"] { text-align: left; } [align="right"] { text-align: right; } [align="center"] { text-align: center; }
    pre { white-space: pre-wrap !important; }
    /* a forced break before a section's first element would leave an empty column */
    body > :first-child, body > :first-child > :first-child, body > :first-child > :first-child > :first-child {
      break-before: auto !important; page-break-before: auto !important; -webkit-column-break-before: auto !important;
    }
    img, svg { max-width: 100%; ${t.dark ? 'filter: brightness(0.85);' : ''} }
    ::selection { background: rgb(70 120 200 / 0.3); }
    aside[epub|type~="footnote"], aside[epub|type~="endnote"], aside[epub|type~="rearnote"] { display: none; }
  `

  onMount(async () => {
    view = document.createElement('foliate-view')
    host.append(view)
    try {
      await view.open(file)
    } catch (e) {
      console.error(e)
      onerror('Could not open this document. It may be damaged or DRM‑protected.')
      return
    }
    isFixed = view.isFixedLayout
    const r = view.renderer
    if (!isFixed) {
      r.setAttribute('flow', flow)
      r.setAttribute('gap', '6%')
      r.setAttribute('margin', '48px')
      r.setAttribute('max-inline-size', '760px')
      r.setAttribute('max-column-count', '2')
      r.setStyles?.(css(theme, fontSize, lineHeight))
    }
    const book = view.book
    book.transformTarget?.addEventListener('data', ({ detail }: any) => {
      detail.data = Promise.resolve(detail.data).catch(() => '')
    })

    view.addEventListener('relocate', onRelocate)
    view.addEventListener('load', onLoad)
    view.addEventListener('create-overlay', () => redrawAll())
    view.addEventListener('draw-annotation', (e: any) => {
      const { draw, annotation } = e.detail
      draw(Overlayer.highlight, { color: annotation.color })
    })
    view.addEventListener('show-annotation', (e: any) => {
      const a = highlights.find((h) => (h.anchor as any).cfi === e.detail.value)
      if (!a) return
      onannotationclick(a.id, rangeRect(e.detail.range) ?? new DOMRect(innerWidth / 2, innerHeight / 3, 0, 0))
    })
    view.addEventListener('external-link', (e: any) => {
      e.preventDefault()
      openExternal(e.detail.a.href)
    })

    const lastLocation = initial?.kind === 'cfi' ? initial.cfi : undefined
    await view.init({ lastLocation, showTextStart: true })
    opened = true
    onready({ outline: foliateOutline(book.toc) })
  })

  onDestroy(() => {
    view?.close?.()
    view?.remove()
  })

  async function openExternal(url: string) {
    if ('__TAURI_INTERNALS__' in window) {
      const { invoke } = await import('@tauri-apps/api/core')
      invoke('open_url', { url }).catch(() => {})
    } else window.open(url, '_blank', 'noopener')
  }

  // react to appearance changes
  $effect(() => {
    const styles = css(theme, fontSize, lineHeight)
    if (opened && !isFixed) view.renderer.setStyles?.(styles)
  })
  $effect(() => {
    const f = flow
    if (opened && !isFixed) view.renderer.setAttribute('flow', f)
  })

  // keep drawn highlights in sync with the annotation list
  $effect(() => {
    const want = new Map(highlights.map((h) => [(h.anchor as any).cfi as string, h.color ?? '#ffd400']))
    if (!opened) return
    for (const [cfi] of drawn) if (!want.has(cfi)) view.deleteAnnotation({ value: cfi })
    for (const [cfi, color] of want) {
      if (drawn.get(cfi) !== color) view.addAnnotation({ value: cfi, color }).catch?.(() => {})
    }
    drawn = want
  })

  function redrawAll() {
    for (const [cfi, color] of drawn) view.addAnnotation({ value: cfi, color })
  }

  function frameOffset(doc: Document) {
    const fe = doc.defaultView?.frameElement as HTMLElement | null
    return fe ? fe.getBoundingClientRect() : new DOMRect()
  }

  function rangeRect(range: Range | null): DOMRect | null {
    if (!range) return null
    const r = range.getBoundingClientRect()
    const off = frameOffset(range.startContainer.ownerDocument!)
    return new DOMRect(r.left + off.left, r.top + off.top, r.width, r.height)
  }

  function onLoad(e: any) {
    const { doc, index } = e.detail
    doc.addEventListener('keydown', onkey)
    doc.addEventListener('pointerup', () => setTimeout(() => checkSelection(doc, index), 0))
    let pointer = 'mouse'
    doc.addEventListener('pointerdown', (e: PointerEvent) => { pointer = e.pointerType; onselect(null) })
    // Touch/pen: a long-press selection (and dragging its handles) ends in
    // pointercancel, not pointerup, so watch the selection itself.
    let settle: ReturnType<typeof setTimeout> | undefined
    doc.addEventListener('selectionchange', () => {
      if (pointer === 'mouse') return
      clearTimeout(settle)
      settle = setTimeout(() => checkSelection(doc, index), 350)
    })
  }

  function checkSelection(doc: Document, index: number) {
    const sel = doc.getSelection()
    if (!sel || sel.isCollapsed || !sel.rangeCount) return
    const range = sel.getRangeAt(0)
    const text = sel.toString().replace(/\s+/g, ' ').trim()
    if (!text) return
    const cfi = view.getCFI(index, range)
    const { tocItem } = view.getProgressOf(index, range)
    const fractions = view.getSectionFractions()
    onselect({
      text,
      anchor: { kind: 'cfi', cfi },
      label: tocItem?.label?.trim() || `Section ${index + 1}`,
      sortKey: fractions[index] ?? index,
      rect: rangeRect(range)!,
    })
  }

  function onRelocate(e: any) {
    const d = e.detail
    const cfi: string = d.cfi
    let start = cfi, end = cfi
    try { start = CFI.collapse(cfi); end = CFI.collapse(cfi, true) } catch {}
    const pct = Math.round((d.fraction ?? 0) * 100)
    const loc = d.pageItem?.label ? `p. ${d.pageItem.label}` : `${pct}%`
    const chapter = d.tocItem?.label?.trim()
    onrelocate({
      position: { kind: 'cfi', cfi: start },
      progress: d.fraction ?? 0,
      label: chapter ? `${chapter} · ${loc}` : loc,
      sortKey: d.fraction ?? 0,
      contains: (p: any) => {
        if (p?.kind !== 'cfi') return false
        try { return CFI.compare(p.cfi, start) >= 0 && CFI.compare(p.cfi, end) <= 0 } catch { return false }
      },
    })
  }

  export function goTo(target: unknown) {
    if (!view) return
    if (typeof target === 'string') view.goTo(target)
    else if (target && typeof target === 'object' && (target as any).kind === 'cfi') view.goTo((target as any).cfi)
  }
  export function goToFraction(f: number) { view?.goToFraction(f) }
  export function next() { view?.next() }
  export function prev() { view?.prev() }
  export function clearSelection() { view?.deselect?.() }
</script>

<div class="host" bind:this={host} style:background={theme.bg}></div>

<style>
  .host { position: absolute; inset: 0; }
  .host :global(foliate-view) { display: block; width: 100%; height: 100%; }
</style>
