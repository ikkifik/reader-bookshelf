<script lang="ts">
  import { onMount } from 'svelte'
  import { app, HIGHLIGHT_COLORS } from '../lib/state.svelte'
  import { db, uid, type Annotation, type Book, type InkAnchor } from '../lib/db'
  import { MARKER_WIDTHS, PEN_COLORS, PEN_WIDTHS, type Tool } from '../lib/ink'
  import ContextMenu, { type MenuItem } from './ContextMenu.svelte'
  import { isTouchUI, loadBookFile } from '../lib/platform'
  import { onBack } from '../lib/back'
  import type { OutlineItem } from '../lib/pdf'
  import type { ReadyInfo, RelocateInfo, SelectionInfo } from '../lib/viewer'
  import Icon from './Icon.svelte'
  import ThemeSwitch from './ThemeSwitch.svelte'
  import OutlineTree from './OutlineTree.svelte'
  import PageThumbs from './PageThumbs.svelte'
  import HighlightPopup from './HighlightPopup.svelte'
  import PdfView, { type Zoom } from './PdfView.svelte'
  import FoliateView from './FoliateView.svelte'

  let { book: bookProp }: { book: Book } = $props()
  // Capture the book object once: the parent's openBook becomes null while this
  // component is being torn down, and templates/effects may still read it.
  // svelte-ignore state_referenced_locally
  const book = bookProp
  const s = app.settings
  const isPdf = book.format === 'pdf'

  type Tab = 'outline' | 'pages' | 'bookmarks' | 'highlights'
  let tab = $state<Tab>(isPdf ? 'pages' : 'outline')
  let tool = $state<Tool>('select')
  // Narrow screens (phones, portrait tablets): the sidebar floats over the
  // page instead of squeezing it, and starts closed.
  const narrowMq = matchMedia('(max-width: 900px)')
  let narrow = $state(narrowMq.matches)
  let overlayOpen = $state(false)
  const sideOpen = $derived(narrow ? overlayOpen : s.sidebarOpen)
  function toggleSide() {
    if (narrow) overlayOpen = !overlayOpen
    else s.sidebarOpen = !s.sidebarOpen
  }
  /** Jump somewhere from the sidebar; on narrow screens get the drawer out of the way. */
  function pick(go: () => void) {
    go()
    if (narrow) overlayOpen = false
  }
  /** Narrow toolbars keep the drawing tools behind one button. */
  let showTools = $state(false)
  let menu = $state<{ x: number; y: number; items: MenuItem[] } | null>(null)
  let toast = $state<string | null>(null)
  function flash(msg: string) { toast = msg; setTimeout(() => (toast = null), 1800) }
  let file = $state<File | null>(null)
  let error = $state<string | null>(null)
  let annotations = $state<Annotation[]>([])
  let outline = $state<OutlineItem[]>([])
  let ready = $state<ReadyInfo | null>(null)
  let loc = $state<RelocateInfo | null>(null)
  let zoom = $state<Zoom>('fit-width')
  let scale = $state(1)
  let pageInput = $state('')
  let colorFilter = $state<string | null>(null)
  let popup = $state<
    | { mode: 'new'; sel: SelectionInfo }
    | { mode: 'edit'; id: string; rect: DOMRect }
    | null
  >(null)
  let viewer: any = $state()

  const highlights = $derived(annotations.filter((a) => a.type === 'highlight').sort((a, b) => a.sortKey - b.sortKey))
  const bookmarks = $derived(annotations.filter((a) => a.type === 'bookmark').sort((a, b) => a.sortKey - b.sortKey))
  const shownHighlights = $derived(colorFilter ? highlights.filter((h) => h.color === colorFilter) : highlights)
  const currentBookmark = $derived(loc ? bookmarks.find((b) => loc!.contains(b.anchor)) : undefined)
  const usedColors = $derived([...new Set(highlights.map((h) => h.color))])
  const inks = $derived(annotations.filter((a) => a.type === 'ink'))
  const inkPages = $derived.by(() => {
    const m = new Map<number, number>()
    for (const a of inks) if (a.anchor.kind === 'ink') m.set(a.anchor.page, (m.get(a.anchor.page) ?? 0) + 1)
    return [...m.entries()].sort((a, b) => a[0] - b[0])
  })
  const bookmarkedPages = $derived(new Set(bookmarks.map((b) => (b.anchor as any).page).filter(Boolean)))
  const pen = $derived(tool === 'marker'
    ? { color: s.markerColor, width: s.markerWidth, marker: true }
    : { color: s.penColor, width: s.penWidth, marker: false })

  const readerTheme = $derived(
    s.theme === 'dark'
      ? { bg: '#24221f', fg: '#e4ddd0', link: '#f6bd62', dark: true }
      : s.theme === 'sepia'
        ? { bg: '#f8efdd', fg: '#45392a', link: '#965409', dark: false }
        : { bg: '#fffcf6', fg: '#2a2824', link: '#9f5806', dark: false },
  )

  onMount(async () => {
    app.updateBook(book.id, { lastOpenedAt: Date.now() })
    annotations = await db.annotationsFor(book.id)
    try {
      file = await loadBookFile(book)
    } catch (e) {
      error = 'The file could not be loaded. It may have been moved or deleted.'
    }
  })

  // ---------- viewer callbacks ----------
  function onReady(info: ReadyInfo) {
    ready = info
    outline = info.outline
    if (info.pageCount && info.pageCount !== book.pageCount) app.updateBook(book.id, { pageCount: info.pageCount })
    if (!outline.length && tab === 'outline') tab = info.renderThumb ? 'pages' : 'bookmarks'
    if (!info.renderThumb && tab === 'pages') tab = 'outline'
  }

  let saveTimer: ReturnType<typeof setTimeout>
  function onRelocate(info: RelocateInfo) {
    loc = info
    if (info.page) pageInput = String(info.page)
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      app.updateBook(book.id, { position: info.position, progress: Math.max(0, Math.min(1, info.progress)) })
    }, 600)
  }

  function onSelect(sel: SelectionInfo | null) {
    if (sel) popup = { mode: 'new', sel }
    else popup = null
  }

  function onAnnotationClick(id: string, rect: DOMRect) {
    popup = { mode: 'edit', id, rect }
  }

  // ---------- annotations ----------
  async function save(a: Annotation) {
    await db.put('annotations', $state.snapshot(a))
  }

  // ---------- undo / redo (highlights, drawings, bookmarks) ----------
  type Action = { kind: 'add' | 'remove'; items: Annotation[] }
  let undoStack: Action[] = []
  let redoStack: Action[] = []

  async function applyAdd(items: Annotation[]) {
    annotations.push(...items)
    for (const a of items) await save(a)
  }
  async function applyRemove(items: Annotation[]) {
    const ids = new Set(items.map((a) => a.id))
    annotations = annotations.filter((a) => !ids.has(a.id))
    for (const id of ids) await db.delete('annotations', id)
  }
  async function commit(action: Action) {
    undoStack.push(action)
    if (undoStack.length > 200) undoStack.shift()
    redoStack = []
    await (action.kind === 'add' ? applyAdd(action.items) : applyRemove(action.items))
  }
  async function undo() {
    const a = undoStack.pop()
    if (!a) return
    redoStack.push(a)
    await (a.kind === 'add' ? applyRemove(a.items) : applyAdd(a.items.map((x) => $state.snapshot(x) as Annotation)))
  }
  async function redo() {
    const a = redoStack.pop()
    if (!a) return
    undoStack.push(a)
    await (a.kind === 'add' ? applyAdd(a.items.map((x) => $state.snapshot(x) as Annotation)) : applyRemove(a.items))
  }

  async function addHighlight(sel: SelectionInfo, color: string) {
    const a: Annotation = {
      id: uid(), bookId: book.id, type: 'highlight', color, text: sel.text,
      label: sel.label, anchor: sel.anchor, sortKey: sel.sortKey, createdAt: Date.now(),
    }
    s.highlightColor = color
    viewer?.clearSelection()
    popup = null
    await commit({ kind: 'add', items: [a] })
  }

  async function addInk(anchor: InkAnchor, color: string) {
    await commit({ kind: 'add', items: [{
      id: uid(), bookId: book.id, type: 'ink', color, text: '', label: `Page ${anchor.page}`,
      anchor, sortKey: anchor.page, createdAt: Date.now(),
    }] })
  }

  async function eraseInk(ids: string[]) {
    const set = new Set(ids)
    const items = annotations.filter((a) => set.has(a.id)).map((a) => $state.snapshot(a) as Annotation)
    if (items.length) await commit({ kind: 'remove', items })
  }

  async function clearPageInk(page: number) {
    const items = inks.filter((a) => a.anchor.kind === 'ink' && a.anchor.page === page).map((a) => $state.snapshot(a) as Annotation)
    if (items.length) await commit({ kind: 'remove', items })
  }

  async function usePageAsThumb(page: number) {
    if (!ready?.renderThumb) return
    const blob = await ready.renderThumb(page, 360)
    if (blob) { await app.setThumb(book.id, blob, true); flash(`Page ${page} is now the library thumbnail`) }
  }

  function thumbMenu(page: number, e: MouseEvent) {
    const hasInk = inks.some((a) => a.anchor.kind === 'ink' && a.anchor.page === page)
    menu = { x: e.clientX, y: e.clientY, items: [
      { label: 'Go to page', icon: 'book', action: () => viewer?.goToPage(page) },
      { label: 'Use as library thumbnail', icon: 'image', action: () => usePageAsThumb(page) },
      ...(hasInk ? [{ label: 'Clear drawings on this page', icon: 'eraser', danger: true, action: () => clearPageInk(page) }] : []),
    ] }
  }

  async function updateAnnotation(id: string, patch: Partial<Annotation>) {
    const a = annotations.find((x) => x.id === id)
    if (!a) return
    Object.assign(a, patch)
    await save(a)
  }

  async function deleteAnnotation(id: string) {
    popup = null
    const a = annotations.find((x) => x.id === id)
    if (a) await commit({ kind: 'remove', items: [$state.snapshot(a) as Annotation] })
  }

  async function toggleBookmark() {
    if (!loc) return
    if (currentBookmark) return deleteAnnotation(currentBookmark.id)
    const a: Annotation = {
      id: uid(), bookId: book.id, type: 'bookmark', text: '', label: loc.label,
      anchor: $state.snapshot(loc.position), sortKey: loc.sortKey, createdAt: Date.now(),
    }
    await commit({ kind: 'add', items: [a] })
  }

  function copy(text: string) {
    navigator.clipboard?.writeText(text).catch(() => {})
  }

  function exportMarkdown() {
    const colorName = (c?: string) => HIGHLIGHT_COLORS.find((x) => x.value === c)?.name ?? ''
    const lines = [`# ${book.title}`, book.author ? `*${book.author}*` : '', '']
    for (const h of highlights) {
      lines.push(`> ${h.text}`, '', `— ${h.label ?? ''}${h.color ? ` · ${colorName(h.color)}` : ''}`)
      if (h.note) lines.push('', h.note)
      lines.push('')
    }
    copy(lines.join('\n'))
    copied = true
    setTimeout(() => (copied = false), 1500)
  }
  let copied = $state(false)

  // ---------- navigation ----------
  // Android's Back button goes back in webview history when it can and exits
  // the app otherwise. Give the open book a history entry so Back closes the
  // book (saving the position) instead of the app. Also works in browsers.
  onMount(() => {
    const release = onBack(close)
    const onNarrow = () => { narrow = narrowMq.matches; overlayOpen = false }
    narrowMq.addEventListener('change', onNarrow)
    return () => { narrowMq.removeEventListener('change', onNarrow); release() }
  })
  // Back closes the sidebar drawer and the highlight popup first.
  $effect(() => { if (narrow && overlayOpen) return onBack(() => (overlayOpen = false)) })
  $effect(() => { if (popup) return onBack(() => (popup = null)) })

  function close() {
    clearTimeout(saveTimer)
    if (loc) app.updateBook(book.id, { position: $state.snapshot(loc.position), progress: Math.max(0, Math.min(1, loc.progress)) })
    app.openBookId = null
  }

  function zoomBy(f: number) {
    zoom = Math.max(0.3, Math.min(5, Math.round(scale * f * 100) / 100))
  }

  function onKey(e: KeyboardEvent) {
    const t = e.target as HTMLElement
    if (t?.tagName === 'INPUT' || t?.tagName === 'TEXTAREA') return
    const mod = e.metaKey || e.ctrlKey
    if (e.key === 'Escape') { if (popup) popup = null; else if (menu) menu = null; else if (tool !== 'select') tool = 'select'; else close() }
    else if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo() }
    else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo() }
    else if (mod && (e.key === '=' || e.key === '+')) { e.preventDefault(); isPdf ? zoomBy(1.15) : (s.fontSize = Math.min(200, s.fontSize + 10)) }
    else if (mod && e.key === '-') { e.preventDefault(); isPdf ? zoomBy(1 / 1.15) : (s.fontSize = Math.max(60, s.fontSize - 10)) }
    else if (mod && e.key === '0') { e.preventDefault(); isPdf ? (zoom = 'fit-width') : (s.fontSize = 100) }
    else if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); toggleBookmark() }
    else if (mod && e.key === '\\') { e.preventDefault(); toggleSide() }
    else if (mod) return
    else if (isPdf && e.key.toLowerCase() === 'v') tool = 'select'
    else if (isPdf && e.key.toLowerCase() === 'p') tool = tool === 'pen' ? 'select' : 'pen'
    else if (isPdf && e.key.toLowerCase() === 'm') tool = tool === 'marker' ? 'select' : 'marker'
    else if (isPdf && e.key.toLowerCase() === 'e') tool = tool === 'eraser' ? 'select' : 'eraser'
    else if (e.key === 'ArrowRight' || e.key === 'PageDown' || (!isPdf && e.key === ' ')) { e.preventDefault(); viewer?.next() }
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); viewer?.prev() }
    else if (!isPdf && e.key === 'ArrowDown' && s.flow === 'paginated') { e.preventDefault(); viewer?.next() }
    else if (!isPdf && e.key === 'ArrowUp' && s.flow === 'paginated') { e.preventDefault(); viewer?.prev() }
  }

  // ---------- sidebar resize ----------
  function startResize(e: PointerEvent) {
    const startX = e.clientX, startW = s.sidebarWidth
    const move = (ev: PointerEvent) => (s.sidebarWidth = Math.max(200, Math.min(520, startW + ev.clientX - startX)))
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); document.body.style.cursor = '' }
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
    document.body.style.cursor = 'col-resize'
  }

  const editing = $derived.by(() => {
    const p = popup
    return p?.mode === 'edit' ? annotations.find((a) => a.id === p.id) : undefined
  })
  const fmtDate = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
</script>

<svelte:window onkeydown={onKey} />

<div class="reader">
  <header class="bar">
    <button class="icon-btn" title="Back to library (Esc)" onclick={close}><Icon name="back" /> <span class="hide-sm">Library</span></button>
    <button class="icon-btn" class:on={sideOpen} title="Toggle sidebar (Ctrl/⌘ \)" onclick={toggleSide}><Icon name="sidebar" /></button>
    <div class="title" title={book.title}>
      <span class="t">{book.title}</span>
      {#if book.author}<span class="a">{book.author}</span>{/if}
    </div>

    <div class="controls">
    <div class="group">
      <button class="icon-btn" title="Previous" onclick={() => viewer?.prev()}><Icon name="back" /></button>
      {#if isPdf && ready?.pageCount}
        <input class="page-in" bind:value={pageInput} aria-label="Page"
          onkeydown={(e) => { if (e.key === 'Enter') { viewer?.goToPage(Number(pageInput) || 1); (e.target as HTMLInputElement).blur() } }} />
        <span class="of">/ {ready.pageCount}</span>
      {:else if loc}
        <span class="of">{Math.round(loc.progress * 100)}%</span>
      {/if}
      <button class="icon-btn" title="Next" onclick={() => viewer?.next()}><Icon name="next" /></button>
    </div>

    <div class="group">
      {#if isPdf}
        <button class="icon-btn zoom-step" title="Zoom out (Ctrl/⌘ −)" onclick={() => zoomBy(1 / 1.15)}><Icon name="zoomOut" /></button>
        <button class="zoom-lbl" title="Fit width (Ctrl/⌘ 0)" onclick={() => (zoom = zoom === 'fit-width' ? 'fit-page' : 'fit-width')}>
          {zoom === 'fit-width' ? 'Fit width' : zoom === 'fit-page' ? 'Fit page' : Math.round(scale * 100) + '%'}
        </button>
        <button class="icon-btn zoom-step" title="Zoom in (Ctrl/⌘ +)" onclick={() => zoomBy(1.15)}><Icon name="zoomIn" /></button>
        {#if s.theme === 'dark'}
          <button class="icon-btn" class:on={s.dimPdfInDark} title="Dim pages in dark mode" onclick={() => (s.dimPdfInDark = !s.dimPdfInDark)}><Icon name="moon" size={15} /></button>
        {/if}
      {:else}
        <button class="icon-btn" title="Smaller text" onclick={() => (s.fontSize = Math.max(60, s.fontSize - 10))}><span class="aa sm">A</span></button>
        <span class="of">{s.fontSize}%</span>
        <button class="icon-btn" title="Larger text" onclick={() => (s.fontSize = Math.min(200, s.fontSize + 10))}><span class="aa">A</span></button>
        <button class="icon-btn" class:on={s.flow === 'scrolled'} title={s.flow === 'scrolled' ? 'Scrolling — switch to pages' : 'Pages — switch to scrolling'}
          onclick={() => (s.flow = s.flow === 'scrolled' ? 'paginated' : 'scrolled')}><Icon name={s.flow === 'scrolled' ? 'scroll' : 'book'} /></button>
      {/if}
    </div>

    {#if isPdf}
      <button class="icon-btn draw-toggle" class:on={showTools || tool !== 'select'} title="Drawing tools" aria-label="Drawing tools"
        aria-expanded={showTools || tool !== 'select'}
        onclick={() => { if (showTools || tool !== 'select') { showTools = false; tool = 'select' } else showTools = true }}><Icon name="pen" size={16} /></button>
      <div class="group tools" class:collapsed={!showTools && tool === 'select'} role="toolbar" aria-label="Drawing tools">
        <button class="icon-btn" class:on={tool === 'select'} title="Select text & highlight (V)" onclick={() => (tool = 'select')}><Icon name="pointer" size={16} /></button>
        <button class="icon-btn" class:on={tool === 'pen'} title="Pen (P)" onclick={() => (tool = tool === 'pen' ? 'select' : 'pen')}><Icon name="pen" size={16} /></button>
        <button class="icon-btn" class:on={tool === 'marker'} title="Highlighter pen (M)" onclick={() => (tool = tool === 'marker' ? 'select' : 'marker')}><Icon name="marker" size={16} /></button>
        <button class="icon-btn" class:on={tool === 'eraser'} title="Eraser: click or drag over a stroke (E)" onclick={() => (tool = tool === 'eraser' ? 'select' : 'eraser')}><Icon name="eraser" size={16} /></button>
        <button class="icon-btn" title="Undo (Ctrl/⌘ Z)" onclick={undo}><Icon name="undo" size={16} /></button>
        <button class="icon-btn" title="Redo (Ctrl/⌘ Shift Z)" onclick={redo}><Icon name="redo" size={16} /></button>
      </div>
    {/if}
    </div>

    <button class="icon-btn" class:on={!!currentBookmark} title="Bookmark this page (Ctrl/⌘ D)" onclick={toggleBookmark}>
      <Icon name="bookmark" fill={!!currentBookmark} />
    </button>
    <span class="theme-full"><ThemeSwitch /></span>
    <span class="theme-compact"><ThemeSwitch compact /></span>
  </header>

  <div class="body">
    {#if sideOpen}
      {#if narrow}
        <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
        <div class="side-scrim" onclick={() => (overlayOpen = false)}></div>
      {/if}
      <aside class="side" class:overlay={narrow} style:width={narrow ? undefined : `${s.sidebarWidth}px`}>
        <nav class="tabs">
          <button class:on={tab === 'outline'} onclick={() => (tab = 'outline')} title="Outline"><Icon name="toc" size={16} /><span>Outline</span></button>
          {#if ready?.renderThumb}
            <button class:on={tab === 'pages'} onclick={() => (tab = 'pages')} title="Pages"><Icon name="pages" size={16} /><span>Pages</span></button>
          {/if}
          <button class:on={tab === 'bookmarks'} onclick={() => (tab = 'bookmarks')} title="Bookmarks"><Icon name="bookmark" size={16} /><span>{bookmarks.length || ''}</span></button>
          <button class:on={tab === 'highlights'} onclick={() => (tab = 'highlights')} title="Highlights &amp; drawings"><Icon name="highlight" size={16} /><span>{highlights.length || ''}</span></button>
        </nav>
        <div class="pane">
          {#if tab === 'outline'}
            {#if outline.length}
              <OutlineTree items={outline} onpick={(t) => pick(() => viewer?.goTo(t))} />
            {:else}
              <div class="empty">{ready ? 'This document has no outline.' : 'Loading…'}</div>
            {/if}
          {:else if tab === 'pages' && ready?.renderThumb && ready.pageCount}
            <div class="pages-pane">
              <div class="pages-head">
                <span>{ready.pageCount} pages</span>
                <input type="range" min="80" max="240" step="10" bind:value={s.thumbSize} title="Preview size" aria-label="Preview size" />
              </div>
              <div class="pages-body">
                <PageThumbs count={ready.pageCount} current={loc?.page ?? 1} size={s.thumbSize}
                  {annotations} {bookmarkedPages} render={ready.renderThumb}
                  onpick={(n) => pick(() => viewer?.goToPage(n))} oncontext={thumbMenu} />
              </div>
            </div>
          {:else if tab === 'bookmarks'}
            {#if bookmarks.length}
              <ul class="items">
                {#each bookmarks as b (b.id)}
                  <li class:cur={currentBookmark?.id === b.id}>
                    <button class="item" onclick={() => pick(() => viewer?.goTo(b.anchor))}>
                      <Icon name="bookmark" size={14} fill />
                      <span class="lbl">{b.label}</span>
                      <small>{fmtDate(b.createdAt)}</small>
                    </button>
                    <button class="icon-btn del" title="Remove bookmark" onclick={() => deleteAnnotation(b.id)}><Icon name="x" size={14} /></button>
                  </li>
                {/each}
              </ul>
            {:else}
              <div class="empty">No bookmarks yet.<br />{#if isTouchUI}Tap the bookmark button at the top to save this spot.{:else}Press <kbd>Ctrl/⌘ D</kbd> or the bookmark button to save this spot.{/if}</div>
            {/if}
          {:else if tab === 'highlights'}
            {#if highlights.length}
              <div class="hl-tools">
                <div class="filters">
                  <button class="f" class:on={!colorFilter} onclick={() => (colorFilter = null)}>All</button>
                  {#each usedColors as c}
                    <button class="f dot" class:on={colorFilter === c} style:background={c} aria-label="Filter by color" onclick={() => (colorFilter = colorFilter === c ? null : c!)}></button>
                  {/each}
                </div>
                <button class="icon-btn" title="Copy all highlights as Markdown" onclick={exportMarkdown}>
                  <Icon name={copied ? 'check' : 'copy'} size={14} />
                </button>
              </div>
              <ul class="hls">
                {#each shownHighlights as h (h.id)}
                  <li style:--c={h.color}>
                    <button class="hl" onclick={() => pick(() => viewer?.goTo(h.anchor))}
                      oncontextmenu={(e) => { e.preventDefault(); popup = { mode: 'edit', id: h.id, rect: (e.currentTarget as HTMLElement).getBoundingClientRect() } }}>
                      <span class="txt">{h.text}</span>
                      {#if h.note}<span class="nt"><Icon name="note" size={12} /> {h.note}</span>{/if}
                      <small>{h.label}</small>
                    </button>
                  </li>
                {/each}
              </ul>
            {:else}
              <div class="empty">No highlights yet.<br />Select text in the document and pick a color.</div>
            {/if}
            {#if inkPages.length}
              <div class="sub-head">Drawings</div>
              <ul class="items">
                {#each inkPages as [page, n]}
                  <li>
                    <button class="item" onclick={() => pick(() => viewer?.goToPage(page))}>
                      <Icon name="pen" size={14} />
                      <span class="lbl">Page {page}</span>
                      <small>{n} stroke{n > 1 ? 's' : ''}</small>
                    </button>
                    <button class="icon-btn del" title="Clear drawings on this page" onclick={() => clearPageInk(page)}><Icon name="x" size={14} /></button>
                  </li>
                {/each}
              </ul>
            {/if}
          {/if}
        </div>
      </aside>
      {#if !narrow}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="resizer" onpointerdown={startResize}></div>
      {/if}
    {/if}

    <section class="stage" style:background={isPdf ? 'var(--reader-bg)' : readerTheme.bg}>
      {#if error}
        <div class="error"><Icon name="alert" size={28} /><p>{error}</p><button class="btn ghost" onclick={close}>Back to library</button></div>
      {:else if file}
        {#if isPdf}
          <PdfView bind:this={viewer} {file} initial={book.position} {annotations} {zoom}
            dim={s.theme === 'dark' && s.dimPdfInDark}
            onready={onReady} onrelocate={onRelocate} onselect={onSelect}
            onannotationclick={onAnnotationClick} onscale={(v) => (scale = v)} onzoom={(z) => (zoom = z)}
            onerror={(m) => (error = m)}
            {tool} {pen} oninkadd={addInk} onerase={eraseInk} />
          {#if tool === 'pen' || tool === 'marker'}
            <div class="penbar" role="toolbar" aria-label="Pen options">
              {#each tool === 'pen' ? PEN_COLORS : HIGHLIGHT_COLORS.map((c) => c.value) as c}
                <button class="sw" class:on={pen.color === c} style:background={c} aria-label="Color {c}"
                  onclick={() => (tool === 'pen' ? (s.penColor = c) : (s.markerColor = c))}></button>
              {/each}
              <span class="sep"></span>
              {#each tool === 'pen' ? PEN_WIDTHS : MARKER_WIDTHS as w, i}
                <button class="wd" class:on={pen.width === w} title={['Thin', 'Medium', 'Thick'][i]}
                  onclick={() => (tool === 'pen' ? (s.penWidth = w) : (s.markerWidth = w))}>
                  <span style:height="{2 + i * 3}px" style:background={pen.color} style:opacity={tool === 'marker' ? 0.5 : 1}></span>
                </button>
              {/each}
            </div>
          {:else if tool === 'eraser'}
            <div class="penbar hint">{isTouchUI ? 'Tap or drag over a stroke to erase it' : 'Click or drag over a stroke to erase it · Esc to stop'}</div>
          {/if}
        {:else}
          <FoliateView bind:this={viewer} {file} initial={book.position} {annotations}
            theme={readerTheme} fontSize={s.fontSize} lineHeight={s.lineHeight} flow={s.flow}
            onready={onReady} onrelocate={onRelocate} onselect={onSelect}
            onannotationclick={onAnnotationClick} onkey={onKey}
            onerror={(m) => (error = m)} />
          {#if s.flow === 'paginated'}
            <button class="edge left" aria-label="Previous page" onclick={() => viewer?.prev()}><Icon name="back" size={22} /></button>
            <button class="edge right" aria-label="Next page" onclick={() => viewer?.next()}><Icon name="next" size={22} /></button>
          {/if}
        {/if}
      {:else}
        <div class="loading">Opening…</div>
      {/if}
    </section>
  </div>

  <footer class="foot">
    <span class="loc">{loc?.label ?? ''}</span>
    {#if !isPdf && loc}
      <input type="range" class="prog" min="0" max="1" step="0.001" value={loc.progress}
        onchange={(e) => viewer?.goToFraction(Number((e.target as HTMLInputElement).value))} aria-label="Progress" />
    {:else}
      <div class="prog-bar"><div style:width="{(loc?.progress ?? 0) * 100}%"></div></div>
    {/if}
    <span class="pct">{Math.round((loc?.progress ?? 0) * 100)}%</span>
  </footer>
</div>

{#if menu}
  <ContextMenu {...menu} onclose={() => (menu = null)} />
{/if}
{#if toast}
  <div class="toast">{toast}</div>
{/if}

{#if popup?.mode === 'new'}
  {@const sel = popup.sel}
  <HighlightPopup rect={sel.rect} mode="new"
    oncolor={(c) => addHighlight(sel, c)}
    oncopy={() => { copy(sel.text); popup = null; viewer?.clearSelection() }}
    onclose={() => (popup = null)} />
{:else if popup?.mode === 'edit' && editing}
  {@const a = editing}
  <HighlightPopup rect={popup.rect} mode="edit" color={a.color} note={a.note}
    oncolor={(c) => { updateAnnotation(a.id, { color: c }); popup = null }}
    oncopy={() => { copy(a.text); popup = null }}
    ondelete={() => deleteAnnotation(a.id)}
    onnote={(n) => updateAnnotation(a.id, { note: n.trim() || undefined })}
    onclose={() => (popup = null)} />
{/if}

<style>
  .reader { display: flex; flex-direction: column; height: 100%; }
  .bar {
    display: flex; align-items: center; gap: 6px; padding: 7px 12px;
    border-bottom: 1px solid var(--border); background: var(--bg); flex: none;
  }
  .title { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: 10px; padding: 0 8px; }
  .title .t { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .title .a { color: var(--muted); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex-shrink: 2; }
  .controls { display: contents; }
  .draw-toggle, .theme-compact { display: none; }
  .theme-full { display: contents; }
  .group { display: flex; align-items: center; gap: 2px; padding: 0 6px; border-left: 1px solid var(--border); }
  .page-in { width: 52px; height: 26px; text-align: center; padding: 2px 4px; }
  .of { font-size: 12px; color: var(--muted); padding: 0 4px; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .zoom-lbl { font-size: 12px; color: var(--muted); min-width: 62px; height: 26px; border-radius: 6px; }
  @media (hover: hover) { .zoom-lbl:hover { background: var(--hover); color: var(--text); } }
  .aa { font-family: Georgia, serif; font-size: 17px; font-weight: 600; }
  .aa.sm { font-size: 12px; }

  .body { flex: 1; display: flex; min-height: 0; }
  .side { flex: none; display: flex; flex-direction: column; background: var(--sidebar); min-width: 0; }
  .resizer { width: 5px; margin-left: -2px; margin-right: -3px; cursor: col-resize; z-index: 5; border-left: 1px solid var(--border); }
  .resizer:hover { border-left: 2px solid var(--accent); }
  .tabs { display: flex; gap: 2px; padding: 8px 8px 0; border-bottom: 1px solid var(--border); }
  .tabs button {
    display: flex; align-items: center; gap: 5px; padding: 6px 10px 8px; color: var(--muted);
    border-bottom: 2px solid transparent; font-size: 13px; margin-bottom: -1px;
  }
  .tabs button:hover { color: var(--text); }
  .tabs button.on { color: var(--text); border-bottom-color: var(--accent); }
  .tabs button span:empty { display: none; }
  .tabs button span { font-variant-numeric: tabular-nums; }
  .pane { flex: 1; min-height: 0; overflow-y: auto; }

  .items { list-style: none; margin: 0; padding: 6px; }
  .items li { display: flex; align-items: center; border-radius: 6px; }
  @media (hover: hover) { .items li:hover { background: var(--hover); } }
  .items li.cur { background: var(--active); }
  .item { flex: 1; display: flex; align-items: center; gap: 8px; padding: 7px 8px; text-align: left; min-width: 0; color: var(--accent-ink); }
  .item .lbl { flex: 1; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; }
  .item small { color: var(--muted); font-size: 11px; }
  .del { opacity: 0; height: 24px; min-width: 24px; padding: 0; }
  .items li:hover .del { opacity: 1; }
  @media (hover: none) { .del { opacity: 0.7; } } /* touch: no hover to reveal it */

  .hl-tools { display: flex; align-items: center; justify-content: space-between; padding: 8px 10px 2px; }
  .filters { display: flex; align-items: center; gap: 5px; }
  .f { font-size: 12px; padding: 2px 8px; border-radius: 10px; color: var(--muted); }
  .f.on { background: var(--active); color: var(--text); }
  .f.dot { width: 16px; height: 16px; padding: 0; border-radius: 50%; border: 2px solid transparent; }
  .f.dot.on { border-color: var(--text); }
  .hls { list-style: none; margin: 0; padding: 6px 8px 16px; display: flex; flex-direction: column; gap: 6px; }
  .hl {
    display: flex; flex-direction: column; gap: 4px; width: 100%; text-align: left;
    padding: 8px 10px 8px 12px; border-radius: 6px; background: var(--surface);
    border-left: 4px solid var(--c); box-shadow: 0 1px 2px rgb(0 0 0 / 0.04);
  }
  @media (hover: hover) { .hl:hover { background: var(--hover); } }
  .hl:active { background: var(--hover); }
  .txt { font-size: 13px; line-height: 1.45; display: -webkit-box; -webkit-line-clamp: 5; line-clamp: 5; -webkit-box-orient: vertical; overflow: hidden; }
  .nt { font-size: 12px; color: var(--muted); display: flex; gap: 5px; align-items: baseline; font-style: italic; }
  .hl small { font-size: 11px; color: var(--muted); }
  kbd { font: 11px ui-monospace, monospace; background: var(--hover); border-radius: 4px; padding: 1px 5px; }

  .stage { flex: 1; position: relative; min-width: 0; overflow: hidden; }
  .edge {
    position: absolute; top: 50%; transform: translateY(-50%); width: 36px; height: 80px;
    display: flex; align-items: center; justify-content: center; color: var(--muted);
    opacity: 0; transition: opacity 0.15s; border-radius: 8px; z-index: 2;
  }
  @media (hover: hover) { .edge:hover { opacity: 0.8; background: color-mix(in srgb, var(--hover) 70%, transparent); } }
  .edge.left { left: 6px; }
  .edge.right { right: 6px; }
  .loading, .error { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; color: var(--muted); gap: 8px; }

  .foot {
    flex: none; display: flex; align-items: center; gap: 12px; padding: 4px 14px;
    border-top: 1px solid var(--border); background: var(--bg); font-size: 12px; color: var(--muted);
  }
  .loc { min-width: 0; max-width: 40%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .prog { flex: 1; accent-color: var(--accent); padding: 0; border: none; background: none; height: 14px; }
  .prog-bar { flex: 1; height: 3px; background: var(--hover); border-radius: 2px; overflow: hidden; }
  .prog-bar div { height: 100%; background: var(--accent); }
  .pct { font-variant-numeric: tabular-nums; min-width: 34px; text-align: right; }
  .tools { gap: 0; }
  .penbar {
    position: absolute; top: 10px; left: 50%; transform: translateX(-50%); z-index: 6;
    display: flex; align-items: center; gap: 6px; padding: 6px 10px;
    background: var(--surface); border: 1px solid var(--border); border-radius: 20px; box-shadow: var(--shadow);
  }
  .penbar.hint { font-size: 12px; color: var(--muted); padding: 7px 14px; }
  .penbar .sw { width: 20px; height: 20px; border-radius: 50%; border: 2px solid transparent; }
  .penbar .sw.on { border-color: var(--text); }
  .penbar .sep { width: 1px; height: 18px; background: var(--border); margin: 0 2px; }
  .penbar .wd { width: 30px; height: 24px; border-radius: 6px; display: flex; align-items: center; justify-content: center; }
  .penbar .wd span { width: 18px; border-radius: 3px; display: block; }
  .penbar .wd.on { background: var(--active); }
  .pages-pane { height: 100%; display: flex; flex-direction: column; }
  .pages-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 12px; font-size: 12px; color: var(--muted); border-bottom: 1px solid var(--border); }
  .pages-head input { width: 90px; accent-color: var(--accent); padding: 0; border: none; background: none; }
  .pages-body { flex: 1; min-height: 0; }
  .sub-head { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); padding: 12px 14px 0; }
  .toast {
    position: fixed; bottom: 40px; left: 50%; transform: translateX(-50%); z-index: 50;
    background: var(--surface); border: 1px solid var(--border); box-shadow: var(--shadow);
    padding: 8px 16px; border-radius: 20px; font-size: 13px;
  }
  /* Narrow mouse windows have Ctrl/⌘ Z; touch screens (portrait tablets) need the buttons. */
  @media (max-width: 1100px) and (hover: hover) { .tools button[title^='Undo'], .tools button[title^='Redo'] { display: none; } }
  @media (max-width: 820px) { .hide-sm, .title .a { display: none; } }

  /* Touch: finger-sized controls in the bar, footer and sidebar. */
  @media (pointer: coarse) {
    .bar { padding: 6px 8px; gap: 4px; }
    .page-in { width: 58px; height: 38px; min-height: 0; }
    .of { font-size: 14px; }
    .zoom-lbl { font-size: 14px; height: 40px; min-width: 72px; border-radius: 9px; }
    .tabs button { padding: 10px 12px 11px; font-size: 14px; }
    .item { padding: 11px 10px; }
    .item .lbl { font-size: 14px; }
    .del { height: 38px; min-width: 38px; }
    .hl { padding: 10px 12px 10px 14px; }
    .txt { font-size: 14px; }
    .f { font-size: 13px; padding: 5px 12px; }
    .f.dot { width: 26px; height: 26px; }
    .foot { padding: 6px 14px; font-size: 13px; gap: 14px; }
    .prog { height: 28px; }
    .prog-bar { height: 4px; }
    .penbar { gap: 8px; padding: 8px 12px; border-radius: 26px; }
    .penbar .sw { width: 30px; height: 30px; }
    .penbar .wd { width: 40px; height: 34px; }
    .pages-head input { width: 120px; }
  }

  /* Phones, portrait tablets and touch tablets: two rows.
     Row 1: back, sidebar, title, bookmark, theme. Row 2: page, zoom/text, tools. */
  @media (max-width: 900px), (pointer: coarse) and (max-width: 1200px) {
    .bar { flex-wrap: wrap; row-gap: 2px; }
    .title { order: 0; flex: 1 1 0; padding: 0 4px; }
    .controls {
      order: 2; flex: 1 0 100%; display: flex; flex-wrap: wrap; align-items: center; justify-content: center;
      gap: 2px 0; border-top: 1px solid var(--border); padding-top: 3px; margin: 0 -8px; padding-inline: 4px;
    }
    .controls .group:first-child { border-left: none; }
    .theme-full { display: none; }
    .theme-compact { display: contents; }
    .draw-toggle { display: inline-flex; margin-left: 6px; }
    .tools.collapsed { display: none; }
  }
  @media (max-width: 480px) {
    /* pinch to zoom instead; the label still toggles fit width / fit page */
    .zoom-step { display: none; }
    .group { padding: 0 3px; }
  }

  /* Narrow screens: the sidebar is a drawer over the page. */
  .body { position: relative; }
  .side.overlay {
    position: absolute; z-index: 20; top: 0; bottom: 0; left: 0;
    width: min(360px, 88vw); box-shadow: var(--shadow); border-right: 1px solid var(--border);
    animation: side-in 0.2s ease-out;
  }
  @keyframes side-in { from { transform: translateX(-30px); opacity: 0.3; } }
  .side-scrim { position: absolute; inset: 0; z-index: 19; background: rgb(0 0 0 / 0.25); }
</style>
