<script lang="ts">
  import { onDestroy, onMount } from 'svelte'
  import { app, FORMAT_LABEL, formatDate, formatSize, type SortKey } from '../lib/state.svelte'
  import type { Book } from '../lib/db'
  import { downscale, generateThumb, importFiles } from '../lib/importer'
  import { groupByFolder } from '../lib/folders'
  import { backupFolderName, parseBackup, restoreBackup, writeBackup } from '../lib/backup'
  import { getLibraryDir, isDesktop, isSupported, isTouchUI, pickBackupTarget, pickFiles, pickFolder, pickImage, revealInFolder, type PickedFile } from '../lib/platform'
  import { onBack } from '../lib/back'
  import Icon from './Icon.svelte'
  import ThemeSwitch from './ThemeSwitch.svelte'
  import ContextMenu, { type MenuItem } from './ContextMenu.svelte'
  import { alertDialog, confirmDialog, dialog, promptDialog } from '../lib/dialog.svelte'

  type Filter = { kind: 'now' } | { kind: 'all' } | { kind: 'recent' } | { kind: 'unread' } | { kind: 'cat'; id: string }

  // Open on Now Reading when it has books: start from what you're reading, not the whole shelf.
  let filter = $state<Filter>(app.books.some((b) => b.nowReading) ? { kind: 'now' } : { kind: 'all' })
  let query = $state('')
  let selected = $state<Set<string>>(new Set())
  /** Selection mode (long-press on touch, or the Select button): taps toggle books. */
  let selectMode = $state(false)
  /** Category drawer on narrow screens. */
  let navOpen = $state(false)
  let menu = $state<{ x: number; y: number; title?: string; items: MenuItem[] | (() => MenuItem[]) } | null>(null)
  let importing = $state<{ done: number; total: number } | null>(null)
  /** Progress of a long library action (backup), shown in the toast. */
  let busy = $state<string | null>(null)
  let newCat = $state<string | null>(null)
  let renaming = $state<string | null>(null)
  let renameValue = $state('')
  let dropHover = $state(false)
  let dragCatHover = $state<string | null>(null)

  const s = app.settings

  /** Books in at least one (existing) category. All documents hides them, except while searching. */
  const isCategorized = $derived.by(() => {
    const ids = new Set(app.categories.map((c) => c.id))
    return (b: Book) => b.categories.some((c) => ids.has(c))
  })
  const uncategorizedCount = $derived(app.books.filter((b) => !isCategorized(b)).length)
  const nowCount = $derived(app.books.filter((b) => b.nowReading).length)

  const filtered = $derived.by(() => {
    let list = app.books
    const q = query.trim().toLowerCase()
    // A search from All documents covers the whole library, so categorized books stay findable.
    if (filter.kind === 'all' && !q) list = list.filter((b) => !isCategorized(b))
    else if (filter.kind === 'now') {
      // Most recently read first, then the most recently added.
      const at = (b: Book) => b.lastOpenedAt ?? b.nowReading ?? 0
      return list.filter((b) => b.nowReading && (!q || (b.title + ' ' + b.author + ' ' + b.fileName).toLowerCase().includes(q)))
        .sort((a, b) => at(b) - at(a))
    }
    else if (filter.kind === 'recent') list = list.filter((b) => b.lastOpenedAt)
    else if (filter.kind === 'unread') list = list.filter((b) => !b.lastOpenedAt)
    else if (filter.kind === 'cat') {
      const id = filter.id
      list = list.filter((b) => b.categories.includes(id))
    }
    if (q) list = list.filter((b) => (b.title + ' ' + b.author + ' ' + b.fileName).toLowerCase().includes(q))
    const key: SortKey = filter.kind === 'recent' ? 'lastOpenedAt' : s.sortKey
    const dir = filter.kind === 'recent' ? -1 : s.sortDir
    return [...list].sort((a, b) => {
      const va = a[key] ?? 0, vb = b[key] ?? 0
      const r = typeof va === 'string' ? va.localeCompare(vb as string, undefined, { numeric: true }) : (va as number) - (vb as number)
      return r * dir
    })
  })

  const heading = $derived(
    filter.kind === 'now' ? 'Now Reading'
    : filter.kind === 'all' ? 'All documents'
    : filter.kind === 'recent' ? 'Recently read'
    : filter.kind === 'unread' ? 'Not started'
    : app.categories.find((c) => c.id === (filter as any).id)?.name ?? 'Category',
  )

  const counts = $derived.by(() => {
    const m: Record<string, number> = {}
    for (const b of app.books) for (const c of b.categories) m[c] = (m[c] ?? 0) + 1
    return m
  })

  const allSelected = $derived(filtered.length > 0 && filtered.every((b) => selected.has(b.id)))

  // Android Back leaves selection mode / closes the drawer before leaving the app.
  $effect(() => { if (selectMode) return onBack(exitSelect) })
  $effect(() => { if (navOpen) return onBack(() => (navOpen = false)) })

  function setFilter(f: Filter) {
    filter = f
    navOpen = false
    if (selectMode) exitSelect()
  }

  function exitSelect() {
    selectMode = false
    selected = new Set()
  }

  function toggle(id: string) {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    selected = next
    if (!next.size) selectMode = false // deselected the last one: done selecting
  }

  /** Select every document in the current view (category, filter and search). */
  function selectAll() {
    selected = allSelected ? new Set() : new Set(filtered.map((b) => b.id))
  }

  /** Add folder (also how a backup is restored: its folder carries the backup manifest). */
  async function importFolder() {
    navOpen = false
    const { files, backup } = await pickFolder()
    await doImport(files, backup)
  }

  async function doImport(files: PickedFile[], backup?: string) {
    if (!files.length) return
    importing = { done: 0, total: files.length }
    let failed: { name: string; reason: string }[] = []
    try {
      const res = await importFiles(files, app.books, (done, total) => (importing = { done, total }))
      failed = res.failed
      app.addBooks(res.added)
      if (filter.kind === 'cat' && res.added.length) {
        await app.toggleCategory(res.added.map((b) => b.id), filter.id, true)
      }
    } finally {
      importing = null
    }
    // Awaited: opening another dialog would dismiss this one.
    if (failed.length) {
      await alertDialog(`${failed.length} file${failed.length > 1 ? 's' : ''} could not be added`,
        failed.map((f) => `• ${f.name}: ${f.reason}`).join('\n'))
    }
    if (await restoreFrom(files, backup)) return
    await sortIntoFolderCategories(files)
  }

  /** A backup folder was imported: offer to restore its categories, positions and annotations. */
  async function restoreFrom(files: PickedFile[], text?: string) {
    const m = parseBackup(text)
    if (!m) return false
    const ok = await confirmDialog(
      'Restore this backup?',
      `This folder is a Shelf Reader backup from ${new Date(m.createdAt).toLocaleDateString()}. ` +
        `Restore the categories, reading positions, highlights, bookmarks and drawings of its ${nDocs(m.books.length)}?`,
      'Restore',
    )
    if (!ok) return false
    const { restored, missing } = await restoreBackup(m, files)
    await alertDialog('Backup restored', `Restored ${nDocs(restored)}.` +
      (missing ? ` ${nDocs(missing)} from the backup could not be found in this folder or the library.` : ''))
    return true
  }

  /** Library menu (sidebar footer): back up, restore, reset. */
  function libraryMenu(e: MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    menu = { x: r.left, y: r.top - 8, title: 'Library', items: [
      { label: 'Back up library…', icon: 'download', action: backupLibrary },
      { label: 'Restore from a backup…', icon: 'upload', action: importFolder },
      { sep: true },
      { label: 'Reset library…', icon: 'trash', danger: true, action: resetLibrary },
    ] }
  }

  async function backupLibrary() {
    navOpen = false
    if (!app.books.length) { alertDialog('Nothing to back up', 'Your library is empty.'); return }
    let target
    try {
      target = await pickBackupTarget(backupFolderName())
    } catch (e) {
      alertDialog('Backup not available', String((e as Error)?.message ?? e))
      return
    }
    if (!target) return
    busy = 'Backing up…'
    let res
    try {
      res = await writeBackup(target, (done, total) => (busy = `Backing up ${done} / ${total}…`))
    } catch (e) {
      busy = null
      await alertDialog('Backup failed', String((e as Error)?.message ?? e))
      return
    } finally {
      busy = null
    }
    await alertDialog(
      res.failed.length ? 'Backup finished with problems' : 'Backup complete',
      `Saved ${nDocs(res.saved)} to:\n${target.location}\n\n` +
        'Each category is a folder. To restore, choose Restore from a backup (or Add folder) and pick this folder.' +
        (res.failed.length ? `\n\nThese files could not be saved:\n${res.failed.map((f) => `• ${f.name}: ${f.reason}`).join('\n')}` : ''),
    )
  }

  async function resetLibrary() {
    navOpen = false
    const n = app.books.length
    if (!n && !app.categories.length) { alertDialog('Nothing to reset', 'Your library is already empty.'); return }
    const r = await dialog.open({
      title: 'Reset library?',
      message: `This permanently deletes ${n ? `all ${nDocs(n)}` : 'everything'} from Shelf Reader, with their highlights, bookmarks, ` +
        'drawings, reading positions, covers and all categories. Your original files are not touched, and settings such as the theme are kept.' +
        '\n\nMake a backup first if you may want them back.',
      fields: [{ key: 'v', label: 'Type RESET to confirm', value: '', placeholder: 'RESET' }],
      okLabel: 'Reset library',
      danger: true,
    })
    if (!r) return
    if (r.v.trim().toUpperCase() !== 'RESET') { alertDialog('Library not reset', 'The confirmation text did not match, so nothing was deleted.'); return }
    exitSelect()
    setFilter({ kind: 'all' })
    await app.resetLibrary()
  }

  /** Folder import: offer to put the books of each folder (the first-level subfolders, plus the
   *  picked folder itself for loose files) into a category of the same name. */
  async function sortIntoFolderCategories(files: PickedFile[]) {
    const groups = groupByFolder(files, app.books)
    if (!groups.length) return
    const existing = (name: string) => app.categories.find((c) => c.name.toLowerCase() === name.toLowerCase())
    const fresh = groups.filter((g) => !existing(g.name)).length
    const lines = groups.map((g) => `• ${g.name} (${g.bookIds.length})${existing(g.name) ? '' : ', new'}`)
    const ok = await confirmDialog(
      'Sort into categories?',
      (groups.length > 1
        ? `Put the documents of these ${groups.length} folders in categories with the same names?`
        : `Put these documents in a category named after their folder?`) +
        (fresh ? ` ${fresh} new categor${fresh > 1 ? 'ies' : 'y'} will be created.` : '') +
        `\n\n${lines.join('\n')}`,
      'Sort into categories',
    )
    if (!ok) return
    // New categories go to the bottom of the sidebar, in the folders' order.
    for (const g of groups) {
      const cat = existing(g.name) ?? (await app.addCategory(g.name))
      await app.toggleCategory(g.bookIds, cat.id, true)
    }
  }

  function open(b: Book) {
    if (selectMode) exitSelect()
    if (b.missing) {
      alertDialog('File not found', `The file could not be found. It may have been moved, renamed or deleted:\n\n${b.path}`)
      return
    }
    app.openBookId = b.id
  }

  // ---- long-press (touch, pen) ----
  // Timed here rather than left to the contextmenu event: iOS never sends one
  // and Android sends it late. Whichever comes first wins, once per press.
  let lastPointer = 'mouse'
  let suppressClick = false // the click that ends a long-press
  let pressHandled = false
  let press: { x: number; y: number; timer: ReturnType<typeof setTimeout> } | null = null

  function onItemPointerDown(e: PointerEvent, b: Book) {
    lastPointer = e.pointerType
    suppressClick = false
    pressHandled = false
    cancelPress()
    if (e.pointerType === 'mouse') return
    const x = e.clientX, y = e.clientY
    press = { x, y, timer: setTimeout(() => { press = null; longPress(b, x, y) }, 500) }
  }
  function onItemPointerMove(e: PointerEvent) {
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) cancelPress()
  }
  function cancelPress() {
    if (press) { clearTimeout(press.timer); press = null }
  }

  /**
   * The first long-press starts selection mode with that book; in selection
   * mode it opens the menu for the whole selection.
   */
  function longPress(b: Book, x: number, y: number) {
    if (pressHandled) return
    pressHandled = suppressClick = true
    if (!selectMode) {
      selectMode = true
      selected = new Set([b.id])
      return
    }
    if (!selected.has(b.id)) selected = new Set([...selected, b.id])
    bookMenu({ x, y }, b)
  }

  function onItemClick(e: MouseEvent, b: Book) {
    if (suppressClick) { suppressClick = false; return } // the long-press that just selected it
    if (selectMode) toggle(b.id)
    else if (e.metaKey || e.ctrlKey || e.shiftKey) {
      const next = new Set(selected)
      if (e.shiftKey && selected.size) {
        const ids = filtered.map((x) => x.id)
        const last = ids.indexOf([...selected].at(-1)!)
        const cur = ids.indexOf(b.id)
        for (const id of ids.slice(Math.min(last, cur), Math.max(last, cur) + 1)) next.add(id)
      } else if (next.has(b.id)) next.delete(b.id)
      else next.add(b.id)
      selected = next
    } else if (selected.size) {
      selected = new Set()
    } else open(b)
  }

  /** Right-click (mouse): the menu. Touch: Android's own long-press. */
  function onItemContext(e: MouseEvent, b: Book) {
    e.preventDefault()
    const pt = (e as PointerEvent).pointerType || lastPointer
    if (pt === 'touch' || pt === 'pen') {
      cancelPress()
      longPress(b, e.clientX, e.clientY)
    } else bookMenu({ x: e.clientX, y: e.clientY }, b)
  }

  /** Where a menu opened from a toolbar button should appear. */
  function below(e: MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    return { x: r.left, y: r.bottom + 4 }
  }

  const nDocs = (n: number) => `${n} document${n === 1 ? '' : 's'}`

  /** Category toggles for these books (checked = every one of them has it). */
  function categoryItems(ids: string[]): MenuItem[] {
    const items: MenuItem[] = []
    for (const c of app.categories) {
      const all = ids.every((id) => app.books.find((x) => x.id === id)?.categories.includes(c.id))
      items.push({ label: c.name, icon: 'tag', checked: all, keepOpen: true, action: () => app.toggleCategory(ids, c.id, !all) })
    }
    items.push({ label: 'New category…', icon: 'plus', action: async () => {
      const name = await promptDialog('New category', 'Name', '', 'Create')
      if (name?.trim()) { const c = await app.addCategory(name); await app.toggleCategory(ids, c.id, true) }
    } })
    return items
  }

  function categorizeMenu(e: MouseEvent) {
    const ids = [...selected]
    if (!ids.length) return
    menu = { ...below(e), title: `Categories for ${nDocs(ids.length)}`, items: () => categoryItems(ids) }
  }

  function sortMenu(e: MouseEvent) {
    menu = { ...below(e), title: 'Sort by', items: () => [
      ...columns.map((c) => ({ label: c.label, checked: s.sortKey === c.key, action: () => { if (s.sortKey !== c.key) setSort(c.key) } })),
      { sep: true },
      { label: 'Ascending', icon: 'chevronDown', checked: s.sortDir === 1, action: () => (s.sortDir = 1) },
      { label: 'Descending', icon: 'chevronDown', checked: s.sortDir === -1, action: () => (s.sortDir = -1) },
    ] }
  }

  function bookMenu(at: { x: number; y: number }, b: Book) {
    const ids = selected.has(b.id) ? [...selected] : [b.id]
    menu = { ...at, title: ids.length === 1 ? b.title : nDocs(ids.length), items: () => bookMenuItems(b, ids) }
  }

  /** Past this many, adding to Now Reading asks first (a nudge, never a block). */
  const NOW_READING_SOFT_LIMIT = 3
  const allNowReading = (ids: string[]) => ids.length > 0 && ids.every((id) => app.books.find((x) => x.id === id)?.nowReading)

  async function setNowReading(ids: string[], on: boolean) {
    if (on) {
      const adding = ids.filter((id) => !app.books.find((x) => x.id === id)?.nowReading).length
      const total = nowCount + adding
      if (adding && total > NOW_READING_SOFT_LIMIT) {
        const ok = await confirmDialog(
          'Keep it short?',
          `Now Reading would hold ${total} books. A short list, two or three at a time, makes it easier to stay focused and actually finish them.` +
            '\n\nYou can always swap a book out later.',
          'Add anyway',
        )
        if (!ok) return
      }
    }
    await app.setNowReading(ids, on)
  }

  function bookMenuItems(b: Book, ids: string[]): MenuItem[] {
    const single = ids.length === 1
    const items: MenuItem[] = []
    if (single) items.push({ label: 'Open', icon: 'book', action: () => open(b) })
    const isNow = allNowReading(ids)
    items.push({ label: isNow ? 'Remove from Now Reading' : 'Add to Now Reading', icon: 'focus', action: () => setNowReading(ids, !isNow) })
    if (!selectMode) items.push({ label: 'Select', icon: 'select', action: () => { selectMode = true; selected = new Set(ids) } })
    if (single && isDesktop && b.originalPath) items.push({ label: 'Show original file', icon: 'reveal', action: () => revealInFolder(b.originalPath!) })
    if (single) items.push({ label: 'Edit details…', icon: 'edit', action: () => editDetails(b) })
    if (single) items.push({ label: 'Change thumbnail…', icon: 'image', action: () => changeThumb(b) })
    if (single && (b.customThumb || !app.thumbs[b.id])) items.push({ label: b.customThumb ? 'Reset thumbnail' : 'Generate thumbnail', icon: 'refresh', action: () => resetThumb(b) })
    items.push({ sep: true }, { heading: 'Categories' }, ...categoryItems(ids))
    if (single && b.progress > 0) {
      items.push({ sep: true }, { label: 'Mark as unread', icon: 'clock', action: () => app.updateBook(b.id, { progress: 0, position: undefined, lastOpenedAt: undefined }) })
    }
    items.push({ sep: true }, {
      label: ids.length > 1 ? `Remove ${ids.length} from library` : 'Remove from library',
      icon: 'trash', danger: true,
      action: () => removeBooks(ids),
    })
    return items
  }

  async function removeBooks(ids: string[]) {
    const msg = ids.length > 1
      ? `Remove ${ids.length} documents from the library? Their highlights, drawings and bookmarks, and the app's copies of the files, will be deleted. Your original files are not touched.`
      : "Remove this document from the library? Its highlights, drawings and bookmarks, and the app's copy of the file, will be deleted. Your original file is not touched."
    if (!(await confirmDialog('Remove from library', msg, 'Remove', true))) return
    await app.removeBooks(ids)
    exitSelect()
  }

  async function changeThumb(b: Book) {
    const img = await pickImage()
    if (!img) return
    const small = await downscale(img)
    if (!small) return alertDialog('Unsupported image', 'That image could not be read. Try a PNG or JPEG file.')
    await app.setThumb(b.id, small, true)
  }

  async function resetThumb(b: Book) {
    try {
      await app.setThumb(b.id, await generateThumb(b), false)
    } catch {
      alertDialog('Thumbnail', 'A thumbnail could not be generated for this document. You can choose an image instead.')
    }
  }

  // Soft, stable color per book for generated covers: warm hues only
  // (orange to honey, 18–52°) to match the amber palette.
  const coverHue = (id: string) => 18 + ([...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 997, 7) % 35)

  async function editDetails(b: Book) {
    const r = await dialog.open({
      title: 'Edit details', okLabel: 'Save',
      fields: [{ key: 'title', label: 'Title', value: b.title }, { key: 'author', label: 'Author', value: b.author }],
    })
    if (r) app.updateBook(b.id, { title: r.title.trim() || b.title, author: r.author.trim() })
  }

  // ---- category reordering: drag with the mouse, or hold and drag on touch ----
  /** The category being dragged and the place it would land (live preview). */
  let catDrag = $state<{ id: string; to: number } | null>(null)
  /** Touch: held long enough to pick up (shown lifted), not moved yet. */
  let catLifted = $state<string | null>(null)
  let catsEl: HTMLDivElement | undefined = $state()
  let catPress: {
    id: string; pointerId: number; touch: boolean; x: number; y: number; lastY: number
    armed: boolean; timer?: ReturnType<typeof setTimeout>; slots: number[]; raf?: number
  } | null = null
  let catSuppressClick = false
  let catPressEndedAt = 0

  const catList = $derived.by(() => {
    const d = catDrag
    if (!d) return app.categories
    const moving = app.categories.find((c) => c.id === d.id)
    if (!moving) return app.categories
    const list = app.categories.filter((c) => c.id !== d.id)
    list.splice(d.to, 0, moving)
    return list
  })

  function onCatPointerDown(e: PointerEvent, id: string) {
    if (renaming || (e.pointerType === 'mouse' && e.button !== 0) || app.categories.length < 2) return
    endCatPress()
    catSuppressClick = false
    const touch = e.pointerType !== 'mouse'
    const p: NonNullable<typeof catPress> = { id, pointerId: e.pointerId, touch, x: e.clientX, y: e.clientY, lastY: e.clientY, armed: !touch, slots: [] }
    if (touch) {
      // Hold still to pick it up; moving first is a scroll.
      p.timer = setTimeout(() => {
        if (catPress !== p) return
        p.armed = true
        catLifted = id
        navigator.vibrate?.(12)
      }, 350)
    }
    catPress = p
    window.addEventListener('pointermove', onCatPointerMove)
    window.addEventListener('pointerup', onCatPointerUp)
    window.addEventListener('pointercancel', endCatPress)
    window.addEventListener('touchmove', blockTouchScroll, { passive: false })
  }

  function blockTouchScroll(e: TouchEvent) {
    if (catPress?.armed) e.preventDefault() // the finger is dragging a category, not scrolling
  }

  function onCatPointerMove(e: PointerEvent) {
    const p = catPress
    if (!p || e.pointerId !== p.pointerId) return
    p.lastY = e.clientY
    if (!catDrag) {
      const moved = Math.hypot(e.clientX - p.x, e.clientY - p.y)
      if (!p.armed) { if (moved > 10) endCatPress(); return }
      if (moved < 6) return
      startCatDrag(p)
    }
    updateCatTarget()
  }

  function startCatDrag(p: NonNullable<typeof catPress>) {
    if (!catsEl) return
    // Row centres in the list's content coordinates, in the current order.
    p.slots = [...catsEl.querySelectorAll<HTMLElement>('[data-cat]')].map((r) => r.offsetTop + r.offsetHeight / 2)
    const from = app.categories.findIndex((c) => c.id === p.id)
    if (from < 0 || p.slots.length !== app.categories.length) { endCatPress(); return }
    catDrag = { id: p.id, to: from }
    catLifted = null
    catSuppressClick = true
    const tick = () => { autoScrollCats(); p.raf = requestAnimationFrame(tick) }
    p.raf = requestAnimationFrame(tick)
  }

  function updateCatTarget() {
    const p = catPress
    if (!p || !catDrag || !catsEl) return
    const y = p.lastY - catsEl.getBoundingClientRect().top + catsEl.scrollTop
    let best = 0
    for (let i = 1; i < p.slots.length; i++) if (Math.abs(y - p.slots[i]) < Math.abs(y - p.slots[best])) best = i
    if (best !== catDrag.to) catDrag = { id: catDrag.id, to: best }
  }

  /** Scroll the list while the dragged row is held near its top or bottom edge. */
  function autoScrollCats() {
    const p = catPress
    if (!p || !catsEl) return
    const r = catsEl.getBoundingClientRect()
    const edge = 32
    const dy = p.lastY < r.top + edge ? -(r.top + edge - p.lastY) / 4 : p.lastY > r.bottom - edge ? (p.lastY - (r.bottom - edge)) / 4 : 0
    if (dy) { catsEl.scrollTop += dy; updateCatTarget() }
  }

  function onCatPointerUp(e: PointerEvent) {
    const p = catPress
    if (!p || e.pointerId !== p.pointerId) return
    if (catDrag) {
      const ids = catList.map((c) => c.id)
      endCatPress()
      app.reorderCategories(ids)
      return
    }
    if (p.touch && p.armed) {
      // Held and lifted without moving: the category menu, as a long-press always did.
      catSuppressClick = true
      endCatPress()
      catMenuAt(e.clientX, e.clientY, p.id)
      return
    }
    endCatPress()
  }

  function endCatPress() {
    const p = catPress
    if (p) {
      clearTimeout(p.timer)
      if (p.raf) cancelAnimationFrame(p.raf)
      if (p.armed && p.touch) catPressEndedAt = performance.now() // Android's own long-press menu may still follow
    }
    catPress = null
    catDrag = null
    catLifted = null
    window.removeEventListener('pointermove', onCatPointerMove)
    window.removeEventListener('pointerup', onCatPointerUp)
    window.removeEventListener('pointercancel', endCatPress)
    window.removeEventListener('touchmove', blockTouchScroll)
  }

  function onCatClick(id: string) {
    if (catSuppressClick) { catSuppressClick = false; return } // the click that ends a drag or a hold
    setFilter({ kind: 'cat', id })
  }

  onDestroy(endCatPress)

  function catMenu(e: MouseEvent, id: string) {
    e.preventDefault()
    // Touch: the long-press is timed by the reorder code (hold still and lift to get here).
    if (catPress || catDrag || performance.now() - catPressEndedAt < 800) return
    catMenuAt(e.clientX, e.clientY, id)
  }

  function catMenuAt(x: number, y: number, id: string) {
    const i = app.categories.findIndex((c) => c.id === id)
    menu = {
      x, y, title: app.categories[i]?.name, items: [
        { label: 'Rename', icon: 'edit', action: () => { renaming = id; renameValue = app.categories.find((c) => c.id === id)!.name } },
        ...(i > 0 ? [{ label: 'Move up', icon: 'chevronUp', action: () => app.moveCategory(id, -1) }] : []),
        ...(i < app.categories.length - 1 ? [{ label: 'Move down', icon: 'chevronDown', action: () => app.moveCategory(id, 1) }] : []),
        { label: 'Delete category', icon: 'trash', danger: true, action: async () => {
          if (await confirmDialog('Delete category', 'Delete this category? The documents stay in your library.', 'Delete', true)) {
            app.deleteCategory(id)
            if (filter.kind === 'cat' && filter.id === id) setFilter({ kind: 'all' })
          }
        } },
      ],
    }
  }

  async function commitNewCat() {
    if (newCat?.trim()) {
      const c = await app.addCategory(newCat)
      setFilter({ kind: 'cat', id: c.id })
    }
    newCat = null
  }

  function commitRename() {
    if (renaming && renameValue.trim()) app.renameCategory(renaming, renameValue)
    renaming = null
  }

  function setSort(key: SortKey) {
    if (s.sortKey === key) s.sortDir = (s.sortDir * -1) as 1 | -1
    else { s.sortKey = key; s.sortDir = key === 'title' || key === 'author' || key === 'format' ? 1 : -1 }
  }

  // ---- drag books onto categories ----
  function onDragStart(e: DragEvent, b: Book) {
    const ids = selected.has(b.id) ? [...selected] : [b.id]
    e.dataTransfer!.setData('application/x-shelf-books', JSON.stringify(ids))
    e.dataTransfer!.effectAllowed = 'copy'
  }
  function onCatDrop(e: DragEvent, catId: string) {
    e.preventDefault()
    dragCatHover = null
    const raw = e.dataTransfer?.getData('application/x-shelf-books')
    if (raw) app.toggleCategory(JSON.parse(raw), catId, true)
  }

  // ---- drop files from the OS ----
  function onWindowDrop(e: DragEvent) {
    if (e.dataTransfer?.types.includes('application/x-shelf-books')) return
    e.preventDefault()
    dropHover = false
    if (isDesktop) return // handled by native drag-drop event below
    const files = [...(e.dataTransfer?.files ?? [])].filter((f) => isSupported(f.name))
    doImport(files.map((file) => ({ name: file.name, size: file.size, file })))
  }

  onMount(() => {
    if (!isDesktop) return
    let unlisten: (() => void) | undefined
    ;(async () => {
      const { getCurrentWebview } = await import('@tauri-apps/api/webview')
      const { stat } = await import('@tauri-apps/plugin-fs')
      unlisten = await getCurrentWebview().onDragDropEvent(async (ev) => {
        const p = ev.payload
        if (p.type === 'enter' || p.type === 'over') dropHover = true
        else if (p.type === 'leave') dropHover = false
        else if (p.type === 'drop') {
          dropHover = false
          const files = await Promise.all(p.paths.filter(isSupported).map(async (path) => ({
            path, name: path.split(/[\\/]/).pop()!, size: (await stat(path).catch(() => ({ size: 0 }))).size,
          })))
          doImport(files)
        }
      })
    })()
    return () => unlisten?.()
  })

  function onKey(e: KeyboardEvent) {
    if ((e.target as HTMLElement).tagName === 'INPUT') return
    if ((e.metaKey || e.ctrlKey) && e.key === 'a') { e.preventDefault(); selected = new Set(filtered.map((b) => b.id)) }
    else if (e.key === 'Escape') { if (navOpen) navOpen = false; else exitSelect() }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && selected.size) removeBooks([...selected])
  }

  const columns: { key: SortKey; label: string; cls: string }[] = [
    { key: 'title', label: 'Name', cls: 'c-title' },
    { key: 'author', label: 'Author', cls: 'c-author' },
    { key: 'format', label: 'Format', cls: 'c-format' },
    { key: 'progress', label: 'Progress', cls: 'c-progress' },
    { key: 'size', label: 'Size', cls: 'c-size' },
    { key: 'addedAt', label: 'Added', cls: 'c-date' },
    { key: 'lastOpenedAt', label: 'Last read', cls: 'c-date' },
  ]
</script>

<svelte:window
  onkeydown={onKey}
  ondragover={(e) => { if (!e.dataTransfer?.types.includes('application/x-shelf-books')) { e.preventDefault(); dropHover = true } }}
  ondragleave={(e) => { if (!e.relatedTarget) dropHover = false }}
  ondrop={onWindowDrop}
/>

<div class="layout">
  {#if navOpen}
    <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
    <div class="scrim" onclick={() => (navOpen = false)}></div>
  {/if}
  <aside class="nav" class:open={navOpen} style:width="{s.sidebarWidth - 30}px">
    <div class="brand"><img src="/icon.svg" alt="" width="22" height="22" /> Shelf Reader</div>

    <div class="section">
      <button class="nav-item now" class:on={filter.kind === 'now'} onclick={() => setFilter({ kind: 'now' })}
        title={isTouchUI ? undefined : 'The few books you are reading right now'}>
        <Icon name="focus" size={16} /> <span>Now Reading</span> <em>{nowCount || ''}</em>
      </button>
      <button class="nav-item" class:on={filter.kind === 'all'} onclick={() => setFilter({ kind: 'all' })}>
        <Icon name="library" size={16} /> <span>All documents</span> <em>{uncategorizedCount}</em>
      </button>
      <button class="nav-item" class:on={filter.kind === 'recent'} onclick={() => setFilter({ kind: 'recent' })}>
        <Icon name="clock" size={16} /> <span>Recently read</span>
      </button>
      <button class="nav-item" class:on={filter.kind === 'unread'} onclick={() => setFilter({ kind: 'unread' })}>
        <Icon name="bookmark" size={16} /> <span>Not started</span>
      </button>
    </div>

    <div class="section-head">
      <span>Categories</span>
      <button class="icon-btn small" title="New category" onclick={() => (newCat = '')}><Icon name="plus" size={15} /></button>
    </div>
    <div class="section cats" class:reordering={catDrag} bind:this={catsEl}>
      {#each catList as c (c.id)}
        {#if renaming === c.id}
          <!-- svelte-ignore a11y_autofocus -->
          <input class="cat-input" bind:value={renameValue} autofocus
            onkeydown={(e) => { if (e.key === 'Enter') commitRename(); if (e.key === 'Escape') renaming = null }}
            onblur={commitRename} />
        {:else}
          <button class="nav-item" class:on={filter.kind === 'cat' && filter.id === c.id}
            class:drop={dragCatHover === c.id}
            class:dragging={catDrag?.id === c.id} class:lifted={catLifted === c.id}
            data-cat={c.id} title={isTouchUI ? undefined : 'Drag to reorder'}
            onpointerdown={(e) => onCatPointerDown(e, c.id)}
            onclick={() => onCatClick(c.id)}
            oncontextmenu={(e) => catMenu(e, c.id)}
            ondblclick={() => { renaming = c.id; renameValue = c.name }}
            ondragover={(e) => { e.preventDefault(); dragCatHover = c.id }}
            ondragleave={() => (dragCatHover = null)}
            ondrop={(e) => onCatDrop(e, c.id)}>
            <Icon name="tag" size={15} /> <span>{c.name}</span> <em>{counts[c.id] ?? 0}</em>
          </button>
        {/if}
      {/each}
      {#if newCat !== null}
        <!-- svelte-ignore a11y_autofocus -->
        <input class="cat-input" placeholder="Category name" bind:value={newCat} autofocus
          onkeydown={(e) => { if (e.key === 'Enter') commitNewCat(); if (e.key === 'Escape') newCat = null }}
          onblur={commitNewCat} />
      {:else if !app.categories.length}
        <p class="hint">Group documents you want to focus on. {isTouchUI ? 'Long‑press a book to select it, then tap Categorize. Long‑press a category to rename it, or hold and drag it to change the order.' : 'Drag books here, or right‑click a book.'}</p>
      {/if}
    </div>

    <div class="nav-foot">
      <ThemeSwitch />
      <button class="icon-btn" title="Back up, restore or reset the library" aria-label="Library actions" onclick={libraryMenu}><Icon name="archive" size={15} /></button>
      {#if isDesktop}
        <button class="icon-btn" title="Open the library folder (the app's copies of your documents)"
          onclick={async () => { const d = await getLibraryDir(); if (d) revealInFolder(d) }}><Icon name="folder" size={15} /></button>
      {/if}
    </div>
  </aside>

  <main class="content">
    <header class="toolbar">
      <button class="icon-btn menu-btn" title="Categories" aria-label="Show categories" onclick={() => (navOpen = true)}><Icon name="menu" /></button>
      <h1>{heading}</h1>
      <div class="search">
        <Icon name="search" size={15} />
        <input type="search" placeholder="Search title or author" bind:value={query} enterkeyhint="search" />
      </div>
      <div class="spacer"></div>
      <div class="view-tools">
        {#if s.viewMode === 'grid'}
          <select class="wide-only" bind:value={s.sortKey} title="Sort by">
            {#each columns as c}<option value={c.key}>{c.label}</option>{/each}
          </select>
          <button class="icon-btn wide-only" title="Sort direction" onclick={() => (s.sortDir = (s.sortDir * -1) as 1 | -1)}>
            <span class="dir">{s.sortDir === 1 ? '↑' : '↓'}</span>
          </button>
          <input type="range" min="110" max="230" bind:value={s.gridSize} title="Thumbnail size" class="size-range wide-only" />
        {/if}
        <button class="icon-btn narrow-only" title="Sort" aria-label="Sort" onclick={sortMenu}><Icon name="sort" /></button>
        <div class="seg">
          <button class:on={s.viewMode === 'grid'} title="Thumbnail view" onclick={() => (s.viewMode = 'grid')}><Icon name="grid" size={15} /></button>
          <button class:on={s.viewMode === 'list'} title="Details view" onclick={() => (s.viewMode = 'list')}><Icon name="list" size={15} /></button>
        </div>
      </div>
      <div class="actions">
        {#if app.books.length}
          <button class="icon-btn" class:on={selectMode} title="Select documents" aria-label="Select documents" aria-pressed={selectMode}
            onclick={() => (selectMode ? exitSelect() : (selectMode = true))}><Icon name="select" size={16} /></button>
        {/if}
        <button class="btn ghost" title="Add folder" onclick={importFolder}><Icon name="folder" size={15} /> <span class="lbl">Add folder</span></button>
        <button class="btn" title="Add files" onclick={async () => doImport(await pickFiles())}><Icon name="plus" size={15} /> <span class="lbl">Add files</span></button>
      </div>
      <div class="break"></div>
    </header>

    {#if selectMode || selected.size}
      {@const first = app.books.find((b) => selected.has(b.id))}
      {@const selNow = allNowReading([...selected])}
      <div class="selbar" role="toolbar" aria-label="Selection">
        <button class="icon-btn" title="Done" aria-label="Leave selection" onclick={exitSelect}><Icon name="x" size={16} /></button>
        <span class="count">{selected.size ? `${selected.size} selected` : 'Tap documents to select'}</span>
        <button class="icon-btn" class:on={allSelected} title={allSelected ? 'Deselect all' : 'Select all in this view'} onclick={selectAll}>
          <Icon name="selectAll" size={16} /> <span class="lbl">{allSelected ? 'None' : 'All'}</span>
        </button>
        <button class="icon-btn" class:on={selNow} title={selNow ? 'Remove from Now Reading' : 'Add to Now Reading'} disabled={!selected.size}
          onclick={() => setNowReading([...selected], !selNow)}><Icon name="focus" size={16} /> <span class="lbl">Now Reading</span></button>
        <button class="icon-btn" title="Categories" disabled={!selected.size} onclick={categorizeMenu}><Icon name="tag" size={16} /> <span class="lbl">Categorize</span></button>
        <button class="icon-btn" title="Remove from library" disabled={!selected.size} onclick={() => removeBooks([...selected])}><Icon name="trash" size={16} /> <span class="lbl">Remove</span></button>
        <button class="icon-btn" title="More" aria-label="More actions" disabled={!first} onclick={(e) => first && bookMenu(below(e), first)}><Icon name="more" size={16} /></button>
      </div>
    {/if}

    <div class="scroller">
      {#if !app.books.length}
        <div class="welcome">
          <Icon name="book" size={44} />
          <h2>Your shelf is empty</h2>
          <p>Add PDF, EPUB, MOBI, AZW3, FB2 or CBZ files.{#if !isTouchUI}<br />You can also drop files anywhere in this window.{/if}</p>
          <div class="row">
            <button class="btn" onclick={async () => doImport(await pickFiles())}><Icon name="plus" size={15} /> Add files</button>
            <button class="btn ghost" onclick={importFolder}><Icon name="folder" size={15} /> Add a folder</button>
          </div>
        </div>
      {:else if !filtered.length}
        <div class="empty">{query ? 'No documents match your search.' : filter.kind === 'now' ? `Pick the few books you're reading right now, and keep everything else out of sight. ${isTouchUI ? 'Long‑press a book, then tap Now Reading.' : 'Right‑click a book and choose Add to Now Reading.'} Two or three at a time is plenty.` : filter.kind === 'cat' ? (isTouchUI ? 'No documents in this category yet. Long‑press a book in All documents to select it, then tap Categorize.' : 'No documents in this category yet. Drag books onto the category or right‑click a book.') : filter.kind === 'all' ? 'Every document is in a category. Open a category to see its documents, or search to look through the whole library.' : 'Nothing here yet.'}</div>
      {:else if s.viewMode === 'grid'}
        <div class="grid" class:selecting={selectMode} style:--w="{s.gridSize}px">
          {#each filtered as b (b.id)}
            <button class="card" class:sel={selected.has(b.id)} class:missing={b.missing}
              draggable={!isTouchUI} ondragstart={(e) => onDragStart(e, b)}
              onpointerdown={(e) => onItemPointerDown(e, b)} onpointermove={onItemPointerMove}
              onpointerup={cancelPress} onpointercancel={cancelPress} onpointerleave={cancelPress}
              onclick={(e) => onItemClick(e, b)} oncontextmenu={(e) => onItemContext(e, b)}
              title={isTouchUI ? undefined : `${b.title}${b.author ? ' — ' + b.author : ''}`}
              aria-pressed={selectMode ? selected.has(b.id) : undefined}>
              <div class="cover">
                {#if app.thumbs[b.id]}
                  <img src={app.thumbs[b.id]} alt="" loading="lazy" decoding="async" draggable="false" />
                {:else}
                  <div class="placeholder" style:--h={coverHue(b.id)}>
                    <span class="pt">{b.title}</span>
                    {#if b.author}<span class="pa">{b.author}</span>{/if}
                  </div>
                {/if}
                <span class="badge">{FORMAT_LABEL[b.format]}</span>
                {#if b.missing}<span class="warn" title="File missing"><Icon name="alert" size={14} /></span>{/if}
                {#if b.nowReading}<span class="now-mark" title="Now Reading"><Icon name="focus" size={13} /></span>{/if}
                {#if selectMode}<span class="check" class:on={selected.has(b.id)}><Icon name="check" size={14} /></span>{/if}
                {#if b.progress > 0}
                  <div class="bar"><div style:width="{Math.round(b.progress * 100)}%"></div></div>
                {/if}
              </div>
              <div class="meta">
                <div class="t">{b.title}</div>
                <div class="a">{b.author || '\u00a0'}</div>
              </div>
            </button>
          {/each}
        </div>
      {:else}
        <table class="table" class:selecting={selectMode}>
          <thead>
            <tr>
              {#each columns as c}
                <th class={c.cls} onclick={() => setSort(c.key)}>
                  {c.label}
                  {#if s.sortKey === c.key}<span class="arrow">{s.sortDir === 1 ? '▲' : '▼'}</span>{/if}
                </th>
              {/each}
            </tr>
          </thead>
          <tbody>
            {#each filtered as b (b.id)}
              <tr class:sel={selected.has(b.id)} class:missing={b.missing}
                draggable={!isTouchUI} ondragstart={(e) => onDragStart(e, b)}
                onpointerdown={(e) => onItemPointerDown(e, b)} onpointermove={onItemPointerMove}
                onpointerup={cancelPress} onpointercancel={cancelPress} onpointerleave={cancelPress}
                onclick={(e) => onItemClick(e, b)} oncontextmenu={(e) => onItemContext(e, b)}>
                <td class="c-title">
                  <div class="name">
                    {#if selectMode}<span class="check" class:on={selected.has(b.id)}><Icon name="check" size={14} /></span>{/if}
                    {#if app.thumbs[b.id]}<img src={app.thumbs[b.id]} alt="" loading="lazy" decoding="async" draggable="false" />{:else}<span class="mini"><Icon name="file" size={14} /></span>{/if}
                    <span class="nm">
                      <span class="nt">{#if b.nowReading}<span class="now-ic" title="Now Reading"><Icon name="focus" size={12} /></span>{/if}{b.title}</span>
                      <small class="sub">{[b.author, FORMAT_LABEL[b.format], b.progress > 0 ? Math.round(b.progress * 100) + '%' : ''].filter(Boolean).join(' · ')}</small>
                    </span>
                    {#if b.categories.length}
                      <span class="chips">
                        {#each b.categories as cid}{@const c = app.categories.find((x) => x.id === cid)}{#if c}<span class="chip">{c.name}</span>{/if}{/each}
                      </span>
                    {/if}
                  </div>
                </td>
                <td class="c-author">{b.author || '—'}</td>
                <td class="c-format"><span class="fmt">{FORMAT_LABEL[b.format]}</span></td>
                <td class="c-progress">
                  {#if b.progress > 0}<div class="pbar"><div style:width="{Math.round(b.progress * 100)}%"></div></div><small>{Math.round(b.progress * 100)}%</small>{:else}<small>—</small>{/if}
                </td>
                <td class="c-size">{formatSize(b.size)}</td>
                <td class="c-date">{formatDate(b.addedAt)}</td>
                <td class="c-date">{formatDate(b.lastOpenedAt)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      {/if}
    </div>
  </main>
</div>

{#if importing}
  <div class="toast">Importing {importing.done} / {importing.total}…</div>
{:else if busy}
  <div class="toast">{busy}</div>
{/if}
{#if dropHover}
  <div class="dropzone"><div><Icon name="plus" size={28} /><p>Drop documents to add them</p></div></div>
{/if}
{#if menu}
  <ContextMenu {...menu} onclose={() => (menu = null)} />
{/if}

<style>
  .layout { display: flex; height: 100%; }

  .nav {
    flex: none;
    min-width: 200px;
    max-width: 280px;
    background: var(--sidebar);
    border-right: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    padding: 14px 10px 10px;
  }
  .brand { display: flex; align-items: center; gap: 9px; font-weight: 600; font-size: 15px; padding: 2px 8px 16px; }
  .section { display: flex; flex-direction: column; gap: 1px; }
  .cats { overflow-y: auto; flex: 1; min-height: 0; }
  .section-head {
    display: flex; align-items: center; justify-content: space-between;
    font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted);
    padding: 18px 4px 4px 10px;
  }
  .icon-btn.small { height: 24px; min-width: 24px; padding: 0; }
  .nav-item {
    display: flex; align-items: center; gap: 9px;
    padding: 6px 10px; border-radius: 7px; text-align: left; color: var(--text);
  }
  .nav-item span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .nav-item em { font-style: normal; font-size: 12px; color: var(--muted); }
  .nav-item :global(svg) { color: var(--muted); flex: none; }
  @media (hover: hover) { .nav-item:hover { background: var(--hover); } }
  .nav-item:active { background: var(--hover); }
  .nav-item.on { background: var(--active); }
  .nav-item.on :global(svg) { color: var(--accent-ink); }
  .nav-item.drop { outline: 2px dashed var(--accent-ink); background: var(--accent-soft); }
  .cats .nav-item { user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
  .cats { position: relative; } /* offsetParent of the rows, for the drag slots */
  .nav-item.lifted { background: var(--active); transform: scale(1.02); transition: transform 0.12s; }
  .nav-item.dragging {
    background: var(--surface); box-shadow: var(--shadow); outline: 1.5px solid var(--accent-ink);
    position: relative; z-index: 1; cursor: grabbing;
  }
  .cats.reordering { cursor: grabbing; }
  .cat-input { margin: 2px 0; padding: 5px 9px; }
  .hint { font-size: 12px; color: var(--muted); padding: 4px 10px; margin: 0; line-height: 1.5; }
  .nav-foot { padding-top: 10px; display: flex; justify-content: center; align-items: center; gap: 6px; }

  .content { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .toolbar {
    display: flex; align-items: center; gap: 8px;
    flex-wrap: wrap; /* narrow windows: wrap instead of cutting off buttons */
    padding: 12px 20px; border-bottom: 1px solid var(--border);
  }
  h1 { font-size: 17px; font-weight: 600; margin: 0 10px 0 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .search { display: flex; align-items: center; gap: 6px; position: relative; color: var(--muted); }
  .search :global(svg) { position: absolute; left: 9px; pointer-events: none; }
  .search input { padding-left: 30px; width: 240px; }
  .spacer { flex: 1; }
  .view-tools, .actions { display: flex; align-items: center; gap: 8px; }
  .menu-btn, .narrow-only, .break { display: none; }
  select { padding: 4px 6px; height: 30px; }
  .size-range { width: 80px; accent-color: var(--accent); padding: 0; border: none; background: none; }

  .selbar {
    display: flex; align-items: center; gap: 4px; padding: 5px 14px;
    background: var(--accent-soft); border-bottom: 1px solid var(--border); font-size: 13px;
  }
  .selbar .count { flex: 1; min-width: 0; margin: 0 6px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .selbar .icon-btn { color: var(--text); }
  .selbar .icon-btn.on { background: var(--surface); }

  .scroller { flex: 1; overflow: auto; overscroll-behavior: contain; }
  .scrim { display: none; }

  .welcome { display: flex; flex-direction: column; align-items: center; padding: 12vh 20px; color: var(--muted); text-align: center; }
  .welcome h2 { color: var(--text); font-weight: 600; margin: 14px 0 6px; }
  .welcome p { margin: 0 0 18px; line-height: 1.6; }
  .row { display: flex; gap: 8px; }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(var(--w), 1fr));
    gap: 22px 18px;
    padding: 20px;
  }
  .card {
    display: flex; flex-direction: column; text-align: left; border-radius: 8px; padding: 6px;
    -webkit-touch-callout: none; touch-action: manipulation;
    transition: transform 0.12s;
  }
  @media (hover: hover) { .card:hover { background: var(--hover); } }
  .card:active { transform: scale(0.98); }
  .card.sel { background: var(--accent-soft); outline: 2px solid var(--accent); }
  .card.missing { opacity: 0.5; }
  .cover {
    position: relative; aspect-ratio: 2 / 3; border-radius: 5px; overflow: hidden;
    background: var(--surface); box-shadow: var(--shadow);
  }
  .cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .placeholder {
    height: 100%; display: flex; flex-direction: column; justify-content: center; gap: 10px; padding: 16px 14px;
    background: linear-gradient(165deg, hsl(var(--h) 70% 90%), hsl(calc(var(--h) + 8) 62% 78%));
    color: hsl(var(--h) 35% 18%); text-align: center; overflow: hidden; word-break: break-word;
    border-left: 6px solid hsl(var(--h) 55% 62%);
  }
  :global([data-theme='dark']) .placeholder {
    background: linear-gradient(165deg, hsl(var(--h) 22% 27%), hsl(calc(var(--h) + 8) 18% 19%));
    color: hsl(var(--h) 45% 86%); border-left-color: hsl(var(--h) 50% 50%);
  }
  .pt { font-family: Georgia, 'Times New Roman', serif; font-weight: 600; font-size: 14px; line-height: 1.25;
    display: -webkit-box; -webkit-line-clamp: 5; line-clamp: 5; -webkit-box-orient: vertical; overflow: hidden; }
  .pa { font-size: 11px; opacity: 0.75; }
  .badge {
    position: absolute; top: 6px; right: 6px; font-size: 10px; font-weight: 600; letter-spacing: 0.03em;
    background: rgb(0 0 0 / 0.5); color: #fff; padding: 1px 6px; border-radius: 4px;
  }
  .check {
    display: flex; align-items: center; justify-content: center; flex: none;
    width: 24px; height: 24px; border-radius: 50%; color: transparent;
    background: rgb(255 255 255 / 0.85); border: 2px solid rgb(0 0 0 / 0.35);
  }
  .check.on { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
  .cover .check { position: absolute; top: 6px; left: 6px; box-shadow: 0 1px 3px rgb(0 0 0 / 0.25); }
  .grid.selecting .card:not(.sel) .cover img, .grid.selecting .card:not(.sel) .placeholder { opacity: 0.85; }
  .now-mark {
    position: absolute; left: 6px; bottom: 10px; width: 22px; height: 22px; border-radius: 50%;
    display: flex; align-items: center; justify-content: center;
    background: var(--accent); color: var(--on-accent); box-shadow: 0 1px 3px rgb(0 0 0 / 0.3);
  }
  .now-ic { color: var(--accent-ink); margin-right: 5px; vertical-align: -1px; display: inline-flex; }
  .nav-item.now :global(svg) { color: var(--accent-ink); }
  .warn { position: absolute; top: 6px; left: 6px; color: #fff; background: var(--danger); border-radius: 4px; padding: 2px; display: flex; }
  .bar { position: absolute; left: 0; right: 0; bottom: 0; height: 4px; background: rgb(0 0 0 / 0.2); }
  .bar div { height: 100%; background: var(--accent); }
  .meta { padding: 8px 2px 0; min-width: 0; }
  .t { font-weight: 500; font-size: 13px; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .a { font-size: 12px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

  .table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th {
    position: sticky; top: 0; z-index: 1; background: var(--bg);
    text-align: left; font-weight: 500; color: var(--muted); font-size: 12px;
    padding: 9px 10px; border-bottom: 1px solid var(--border); cursor: pointer; white-space: nowrap;
  }
  th:hover { color: var(--text); }
  th:first-child, td:first-child { padding-left: 20px; }
  .arrow { font-size: 9px; margin-left: 4px; }
  td { padding: 6px 10px; border-bottom: 1px solid color-mix(in srgb, var(--border) 60%, transparent); white-space: nowrap; }
  @media (hover: hover) { tr:hover td { background: var(--hover); } }
  tbody tr { -webkit-touch-callout: none; }
  tr.sel td { background: var(--accent-soft); }
  tr.missing { opacity: 0.5; }
  .c-title { width: 40%; max-width: 0; }
  .c-author { max-width: 180px; overflow: hidden; text-overflow: ellipsis; }
  .name { display: flex; align-items: center; gap: 10px; overflow: hidden; }
  .nm { display: flex; flex-direction: column; min-width: 0; overflow: hidden; }
  .nt { overflow: hidden; text-overflow: ellipsis; }
  .sub { display: none; font-size: 12px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; }
  .name img { width: 22px; height: 30px; object-fit: cover; border-radius: 2px; flex: none; }
  .mini { width: 22px; height: 30px; display: flex; align-items: center; justify-content: center; background: var(--hover); border-radius: 2px; flex: none; color: var(--muted); }
  .chips { display: flex; gap: 4px; flex: none; }
  .chip { font-size: 11px; background: var(--accent-soft); color: var(--accent-ink); padding: 0 6px; border-radius: 9px; }
  .fmt { font-size: 11px; font-weight: 600; color: var(--muted); border: 1px solid var(--border); border-radius: 4px; padding: 0 5px; }
  .c-progress { width: 120px; }
  .c-progress small { color: var(--muted); }
  .pbar { display: inline-block; vertical-align: middle; width: 60px; height: 4px; border-radius: 2px; background: var(--hover); margin-right: 6px; overflow: hidden; }
  .pbar div { height: 100%; background: var(--accent); }
  .c-size, .c-date { color: var(--muted); }

  .toast {
    position: fixed; bottom: 18px; left: 50%; transform: translateX(-50%);
    background: var(--surface); border: 1px solid var(--border); box-shadow: var(--shadow);
    padding: 8px 16px; border-radius: 20px; font-size: 13px; z-index: 50;
  }
  /* ---- narrow windows, phones and portrait tablets ---- */
  @media (max-width: 900px) {
    /* the categories become a drawer */
    .nav {
      position: fixed; z-index: 40; top: 0; bottom: 0; left: 0;
      width: min(300px, 85vw) !important; max-width: none;
      transform: translateX(-104%); transition: transform 0.22s ease;
      box-shadow: var(--shadow); border-right: none;
    }
    .nav.open { transform: none; }
    .scrim { display: block; position: fixed; inset: 0; z-index: 39; background: rgb(0 0 0 / 0.28); }
    .menu-btn { display: inline-flex; margin-left: -6px; }

    /* toolbar: [☰ title … select add] / [search … sort view] */
    .toolbar { padding: 8px 12px; gap: 6px 6px; }
    h1 { flex: 1 1 0; order: 0; margin: 0; }
    .actions { order: 1; gap: 6px; }
    .break { display: block; order: 2; flex-basis: 100%; height: 0; }
    .search { order: 3; flex: 1 1 160px; }
    .search input { width: 100%; }
    .spacer { display: none; }
    .view-tools { order: 4; gap: 6px; }
    .wide-only { display: none; }
    .narrow-only { display: inline-flex; }
    .selbar { padding: 4px 8px; }

    .grid {
      grid-template-columns: repeat(auto-fill, minmax(min(var(--w), calc(50% - 6px)), 1fr));
      gap: 16px 10px; padding: 12px;
    }
    .card { padding: 4px; }
  }
  @media (max-width: 600px) {
    .actions .lbl, .selbar .lbl { display: none; }
    .actions .btn { padding: 0 11px; }
    /* list view: title, with author/format/progress underneath */
    .c-author, .c-format, .c-progress, .c-size, .c-date { display: none; }
    .c-title { width: auto; max-width: none; }
    th:first-child, td:first-child { padding-left: 12px; }
    td { padding: 8px 12px; }
    .sub { display: block; }
    .chips { display: none; }
    .name img, .mini { width: 30px; height: 42px; }
  }
  @media (pointer: coarse) {
    h1 { font-size: 19px; }
    .nav { padding-top: 18px; }
    .nav-item { padding: 11px 12px; gap: 12px; font-size: 15px; border-radius: 10px; }
    .section-head { padding-top: 22px; font-size: 12px; }
    .icon-btn.small { height: 34px; min-width: 34px; }
    .cat-input { padding: 9px 12px; }
    select { height: 42px; }
    .check { width: 26px; height: 26px; }
    .t { font-size: 14px; }
    .a { font-size: 13px; }
    .pt { font-size: 15px; }
    .badge { font-size: 11px; }
    .bar { height: 5px; }
    td { padding-top: 9px; padding-bottom: 9px; }
    .toast { bottom: 24px; font-size: 14px; padding: 10px 18px; }
  }

  .dropzone {
    position: fixed; inset: 10px; z-index: 60; pointer-events: none;
    border: 2px dashed var(--accent-ink); border-radius: 14px;
    background: color-mix(in srgb, var(--accent-soft) 70%, transparent);
    display: flex; align-items: center; justify-content: center; color: var(--accent-ink); text-align: center;
  }
</style>
