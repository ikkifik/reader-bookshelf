<script lang="ts">
  import { onMount } from 'svelte'
  import { app, FORMAT_LABEL, formatDate, formatSize, type SortKey } from '../lib/state.svelte'
  import type { Book } from '../lib/db'
  import { downscale, generateThumb, importFiles } from '../lib/importer'
  import { getLibraryDir, isSupported, isTauri, pickFiles, pickFolder, pickImage, revealInFolder, type PickedFile } from '../lib/platform'
  import Icon from './Icon.svelte'
  import ThemeSwitch from './ThemeSwitch.svelte'
  import ContextMenu, { type MenuItem } from './ContextMenu.svelte'
  import { alertDialog, confirmDialog, dialog, promptDialog } from '../lib/dialog.svelte'

  type Filter = { kind: 'all' } | { kind: 'recent' } | { kind: 'unread' } | { kind: 'cat'; id: string }

  let filter = $state<Filter>({ kind: 'all' })
  let query = $state('')
  let selected = $state<Set<string>>(new Set())
  let menu = $state<{ x: number; y: number; items: MenuItem[] } | null>(null)
  let importing = $state<{ done: number; total: number } | null>(null)
  let newCat = $state<string | null>(null)
  let renaming = $state<string | null>(null)
  let renameValue = $state('')
  let dropHover = $state(false)
  let dragCatHover = $state<string | null>(null)

  const s = app.settings

  const filtered = $derived.by(() => {
    let list = app.books
    if (filter.kind === 'recent') list = list.filter((b) => b.lastOpenedAt)
    else if (filter.kind === 'unread') list = list.filter((b) => !b.lastOpenedAt)
    else if (filter.kind === 'cat') {
      const id = filter.id
      list = list.filter((b) => b.categories.includes(id))
    }
    const q = query.trim().toLowerCase()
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
    filter.kind === 'all' ? 'All documents'
    : filter.kind === 'recent' ? 'Recently read'
    : filter.kind === 'unread' ? 'Not started'
    : app.categories.find((c) => c.id === (filter as any).id)?.name ?? 'Category',
  )

  const countFor = (catId: string) => app.books.filter((b) => b.categories.includes(catId)).length

  async function doImport(files: PickedFile[]) {
    if (!files.length) return
    importing = { done: 0, total: files.length }
    try {
      const { added, failed } = await importFiles(files, app.books, (done, total) => (importing = { done, total }))
      app.addBooks(added)
      if (failed.length) {
        alertDialog(`${failed.length} file${failed.length > 1 ? 's' : ''} could not be added`,
          failed.map((f) => `• ${f.name}: ${f.reason}`).join('\n'))
      }
      if (filter.kind === 'cat' && added.length) {
        await app.toggleCategory(added.map((b) => b.id), filter.id, true)
      }
    } finally {
      importing = null
    }
  }

  function open(b: Book) {
    if (b.missing) {
      alertDialog('File not found', `The file could not be found. It may have been moved, renamed or deleted:\n\n${b.path}`)
      return
    }
    app.openBookId = b.id
  }

  function onItemClick(e: MouseEvent, b: Book) {
    if (e.metaKey || e.ctrlKey || e.shiftKey) {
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

  function bookMenu(e: MouseEvent, b: Book) {
    e.preventDefault()
    const ids = selected.has(b.id) ? [...selected] : [b.id]
    const single = ids.length === 1
    const items: MenuItem[] = []
    if (single) items.push({ label: 'Open', icon: 'book', action: () => open(b) })
    if (single && isTauri && b.originalPath) items.push({ label: 'Show original file', icon: 'reveal', action: () => revealInFolder(b.originalPath!) })
    if (single) items.push({ label: 'Edit details…', icon: 'edit', action: () => editDetails(b) })
    if (single) items.push({ label: 'Change thumbnail…', icon: 'image', action: () => changeThumb(b) })
    if (single && (b.customThumb || !app.thumbs[b.id])) items.push({ label: b.customThumb ? 'Reset thumbnail' : 'Generate thumbnail', icon: 'refresh', action: () => resetThumb(b) })
    items.push({ sep: true }, { heading: 'Categories' })
    for (const c of app.categories) {
      const all = ids.every((id) => app.books.find((x) => x.id === id)?.categories.includes(c.id))
      items.push({ label: c.name, icon: 'tag', checked: all, action: () => app.toggleCategory(ids, c.id, !all) })
    }
    items.push({ label: 'New category…', icon: 'plus', action: async () => {
      const name = await promptDialog('New category', 'Name', '', 'Create')
      if (name?.trim()) { const c = await app.addCategory(name); await app.toggleCategory(ids, c.id, true) }
    } })
    if (single && b.progress > 0) {
      items.push({ sep: true }, { label: 'Mark as unread', icon: 'clock', action: () => app.updateBook(b.id, { progress: 0, position: undefined, lastOpenedAt: undefined }) })
    }
    items.push({ sep: true }, {
      label: ids.length > 1 ? `Remove ${ids.length} from library` : 'Remove from library',
      icon: 'trash', danger: true,
      action: () => removeBooks(ids),
    })
    menu = { x: e.clientX, y: e.clientY, items }
  }

  async function removeBooks(ids: string[]) {
    const msg = ids.length > 1
      ? `Remove ${ids.length} documents from the library? Their highlights, drawings and bookmarks, and the app's copies of the files, will be deleted. Your original files are not touched.`
      : "Remove this document from the library? Its highlights, drawings and bookmarks, and the app's copy of the file, will be deleted. Your original file is not touched."
    if (!(await confirmDialog('Remove from library', msg, 'Remove', true))) return
    await app.removeBooks(ids)
    selected = new Set()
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

  // Soft, stable color per book for generated covers.
  const coverHue = (id: string) => [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)

  async function editDetails(b: Book) {
    const r = await dialog.open({
      title: 'Edit details', okLabel: 'Save',
      fields: [{ key: 'title', label: 'Title', value: b.title }, { key: 'author', label: 'Author', value: b.author }],
    })
    if (r) app.updateBook(b.id, { title: r.title.trim() || b.title, author: r.author.trim() })
  }

  function catMenu(e: MouseEvent, id: string) {
    e.preventDefault()
    menu = {
      x: e.clientX, y: e.clientY, items: [
        { label: 'Rename', icon: 'edit', action: () => { renaming = id; renameValue = app.categories.find((c) => c.id === id)!.name } },
        { label: 'Delete category', icon: 'trash', danger: true, action: async () => {
          if (await confirmDialog('Delete category', 'Delete this category? The documents stay in your library.', 'Delete', true)) {
            app.deleteCategory(id)
            if (filter.kind === 'cat' && filter.id === id) filter = { kind: 'all' }
          }
        } },
      ],
    }
  }

  async function commitNewCat() {
    if (newCat?.trim()) {
      const c = await app.addCategory(newCat)
      filter = { kind: 'cat', id: c.id }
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
    if (isTauri) return // handled by native drag-drop event below
    const files = [...(e.dataTransfer?.files ?? [])].filter((f) => isSupported(f.name))
    doImport(files.map((file) => ({ name: file.name, size: file.size, file })))
  }

  onMount(() => {
    if (!isTauri) return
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
    else if (e.key === 'Escape') selected = new Set()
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
  <aside class="nav" style:width="{s.sidebarWidth - 30}px">
    <div class="brand"><img src="/icon.svg" alt="" width="22" height="22" /> Shelf Reader</div>

    <div class="section">
      <button class="nav-item" class:on={filter.kind === 'all'} onclick={() => (filter = { kind: 'all' })}>
        <Icon name="library" size={16} /> <span>All documents</span> <em>{app.books.length}</em>
      </button>
      <button class="nav-item" class:on={filter.kind === 'recent'} onclick={() => (filter = { kind: 'recent' })}>
        <Icon name="clock" size={16} /> <span>Recently read</span>
      </button>
      <button class="nav-item" class:on={filter.kind === 'unread'} onclick={() => (filter = { kind: 'unread' })}>
        <Icon name="bookmark" size={16} /> <span>Not started</span>
      </button>
    </div>

    <div class="section-head">
      <span>Categories</span>
      <button class="icon-btn small" title="New category" onclick={() => (newCat = '')}><Icon name="plus" size={15} /></button>
    </div>
    <div class="section cats">
      {#each app.categories as c (c.id)}
        {#if renaming === c.id}
          <!-- svelte-ignore a11y_autofocus -->
          <input class="cat-input" bind:value={renameValue} autofocus
            onkeydown={(e) => { if (e.key === 'Enter') commitRename(); if (e.key === 'Escape') renaming = null }}
            onblur={commitRename} />
        {:else}
          <button class="nav-item" class:on={filter.kind === 'cat' && filter.id === c.id}
            class:drop={dragCatHover === c.id}
            onclick={() => (filter = { kind: 'cat', id: c.id })}
            oncontextmenu={(e) => catMenu(e, c.id)}
            ondblclick={() => { renaming = c.id; renameValue = c.name }}
            ondragover={(e) => { e.preventDefault(); dragCatHover = c.id }}
            ondragleave={() => (dragCatHover = null)}
            ondrop={(e) => onCatDrop(e, c.id)}>
            <Icon name="tag" size={15} /> <span>{c.name}</span> <em>{countFor(c.id)}</em>
          </button>
        {/if}
      {/each}
      {#if newCat !== null}
        <!-- svelte-ignore a11y_autofocus -->
        <input class="cat-input" placeholder="Category name" bind:value={newCat} autofocus
          onkeydown={(e) => { if (e.key === 'Enter') commitNewCat(); if (e.key === 'Escape') newCat = null }}
          onblur={commitNewCat} />
      {:else if !app.categories.length}
        <p class="hint">Group documents you want to focus on. Drag books here, or right‑click a book.</p>
      {/if}
    </div>

    <div class="nav-foot">
      <ThemeSwitch />
      {#if isTauri}
        <button class="icon-btn" title="Open the library folder (the app's copies of your documents)"
          onclick={async () => { const d = await getLibraryDir(); if (d) revealInFolder(d) }}><Icon name="folder" size={15} /></button>
      {/if}
    </div>
  </aside>

  <main class="content">
    <header class="toolbar">
      <h1>{heading}</h1>
      <div class="search">
        <Icon name="search" size={15} />
        <input placeholder="Search title or author" bind:value={query} />
      </div>
      <div class="spacer"></div>
      {#if s.viewMode === 'grid'}
        <select bind:value={s.sortKey} title="Sort by">
          {#each columns as c}<option value={c.key}>{c.label}</option>{/each}
        </select>
        <button class="icon-btn" title="Sort direction" onclick={() => (s.sortDir = (s.sortDir * -1) as 1 | -1)}>
          <span class="dir">{s.sortDir === 1 ? '↑' : '↓'}</span>
        </button>
        <input type="range" min="110" max="230" bind:value={s.gridSize} title="Thumbnail size" class="size-range" />
      {/if}
      <div class="seg">
        <button class:on={s.viewMode === 'grid'} title="Thumbnail view" onclick={() => (s.viewMode = 'grid')}><Icon name="grid" size={15} /></button>
        <button class:on={s.viewMode === 'list'} title="Details view" onclick={() => (s.viewMode = 'list')}><Icon name="list" size={15} /></button>
      </div>
      <button class="btn ghost" onclick={async () => doImport(await pickFolder())}><Icon name="folder" size={15} /> Add folder</button>
      <button class="btn" onclick={async () => doImport(await pickFiles())}><Icon name="plus" size={15} /> Add files</button>
    </header>

    {#if selected.size}
      <div class="selbar">
        <span>{selected.size} selected</span>
        <button class="icon-btn" onclick={(e) => bookMenu(e, app.books.find((b) => selected.has(b.id))!)}><Icon name="tag" size={15} /> Categorize…</button>
        <button class="icon-btn" onclick={() => removeBooks([...selected])}><Icon name="trash" size={15} /> Remove</button>
        <button class="icon-btn" onclick={() => (selected = new Set())}><Icon name="x" size={15} /> Clear</button>
      </div>
    {/if}

    <div class="scroller">
      {#if !app.books.length}
        <div class="welcome">
          <Icon name="book" size={44} />
          <h2>Your shelf is empty</h2>
          <p>Add PDF, EPUB, MOBI, AZW3, FB2 or CBZ files.<br />You can also drop files anywhere in this window.</p>
          <div class="row">
            <button class="btn" onclick={async () => doImport(await pickFiles())}><Icon name="plus" size={15} /> Add files</button>
            <button class="btn ghost" onclick={async () => doImport(await pickFolder())}><Icon name="folder" size={15} /> Add a folder</button>
          </div>
        </div>
      {:else if !filtered.length}
        <div class="empty">{query ? 'No documents match your search.' : filter.kind === 'cat' ? 'No documents in this category yet. Drag books onto the category or right‑click a book.' : 'Nothing here yet.'}</div>
      {:else if s.viewMode === 'grid'}
        <div class="grid" style:--w="{s.gridSize}px">
          {#each filtered as b (b.id)}
            <button class="card" class:sel={selected.has(b.id)} class:missing={b.missing}
              draggable="true" ondragstart={(e) => onDragStart(e, b)}
              onclick={(e) => onItemClick(e, b)} oncontextmenu={(e) => bookMenu(e, b)}
              title="{b.title}{b.author ? ' — ' + b.author : ''}">
              <div class="cover">
                {#if app.thumbs[b.id]}
                  <img src={app.thumbs[b.id]} alt="" loading="lazy" draggable="false" />
                {:else}
                  <div class="placeholder" style:--h={coverHue(b.id)}>
                    <span class="pt">{b.title}</span>
                    {#if b.author}<span class="pa">{b.author}</span>{/if}
                  </div>
                {/if}
                <span class="badge">{FORMAT_LABEL[b.format]}</span>
                {#if b.missing}<span class="warn" title="File missing"><Icon name="alert" size={14} /></span>{/if}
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
        <table class="table">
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
                draggable="true" ondragstart={(e) => onDragStart(e, b)}
                onclick={(e) => onItemClick(e, b)} oncontextmenu={(e) => bookMenu(e, b)}>
                <td class="c-title">
                  <div class="name">
                    {#if app.thumbs[b.id]}<img src={app.thumbs[b.id]} alt="" loading="lazy" draggable="false" />{:else}<span class="mini"><Icon name="file" size={14} /></span>{/if}
                    <span>{b.title}</span>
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
  .nav-item:hover { background: var(--hover); }
  .nav-item.on { background: var(--active); }
  .nav-item.on :global(svg) { color: var(--accent); }
  .nav-item.drop { outline: 2px dashed var(--accent); background: var(--accent-soft); }
  .cat-input { margin: 2px 0; padding: 5px 9px; }
  .hint { font-size: 12px; color: var(--muted); padding: 4px 10px; margin: 0; line-height: 1.5; }
  .nav-foot { padding-top: 10px; display: flex; justify-content: center; align-items: center; gap: 6px; }

  .content { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .toolbar {
    display: flex; align-items: center; gap: 8px;
    padding: 12px 20px; border-bottom: 1px solid var(--border);
  }
  h1 { font-size: 17px; font-weight: 600; margin: 0 10px 0 0; white-space: nowrap; }
  .search { display: flex; align-items: center; gap: 6px; position: relative; color: var(--muted); }
  .search :global(svg) { position: absolute; left: 9px; }
  .search input { padding-left: 30px; width: 240px; }
  .spacer { flex: 1; }
  select { padding: 4px 6px; height: 30px; }
  .size-range { width: 80px; accent-color: var(--accent); padding: 0; border: none; background: none; }

  .selbar {
    display: flex; align-items: center; gap: 6px; padding: 6px 20px;
    background: var(--accent-soft); border-bottom: 1px solid var(--border); font-size: 13px;
  }
  .selbar span { margin-right: 8px; font-weight: 500; }

  .scroller { flex: 1; overflow: auto; }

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
  .card { display: flex; flex-direction: column; text-align: left; border-radius: 8px; padding: 6px; }
  .card:hover { background: var(--hover); }
  .card.sel { background: var(--accent-soft); outline: 2px solid var(--accent); }
  .card.missing { opacity: 0.5; }
  .cover {
    position: relative; aspect-ratio: 2 / 3; border-radius: 5px; overflow: hidden;
    background: var(--surface); box-shadow: var(--shadow);
  }
  .cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .placeholder {
    height: 100%; display: flex; flex-direction: column; justify-content: center; gap: 10px; padding: 16px 14px;
    background: linear-gradient(165deg, hsl(var(--h) 32% 82%), hsl(calc(var(--h) + 25) 28% 70%));
    color: hsl(var(--h) 25% 22%); text-align: center; overflow: hidden; word-break: break-word;
    border-left: 6px solid hsl(var(--h) 25% 58%);
  }
  :global([data-theme='dark']) .placeholder {
    background: linear-gradient(165deg, hsl(var(--h) 18% 34%), hsl(calc(var(--h) + 25) 16% 26%));
    color: hsl(var(--h) 25% 88%); border-left-color: hsl(var(--h) 20% 45%);
  }
  .pt { font-family: Georgia, 'Times New Roman', serif; font-weight: 600; font-size: 14px; line-height: 1.25;
    display: -webkit-box; -webkit-line-clamp: 5; line-clamp: 5; -webkit-box-orient: vertical; overflow: hidden; }
  .pa { font-size: 11px; opacity: 0.75; }
  .badge {
    position: absolute; top: 6px; right: 6px; font-size: 10px; font-weight: 600; letter-spacing: 0.03em;
    background: rgb(0 0 0 / 0.5); color: #fff; padding: 1px 6px; border-radius: 4px;
  }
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
  tr:hover td { background: var(--hover); }
  tr.sel td { background: var(--accent-soft); }
  tr.missing { opacity: 0.5; }
  .c-title { width: 40%; max-width: 0; }
  .c-author { max-width: 180px; overflow: hidden; text-overflow: ellipsis; }
  .name { display: flex; align-items: center; gap: 10px; overflow: hidden; }
  .name > span:not(.mini):not(.chips) { overflow: hidden; text-overflow: ellipsis; }
  .name img { width: 22px; height: 30px; object-fit: cover; border-radius: 2px; flex: none; }
  .mini { width: 22px; height: 30px; display: flex; align-items: center; justify-content: center; background: var(--hover); border-radius: 2px; flex: none; color: var(--muted); }
  .chips { display: flex; gap: 4px; flex: none; }
  .chip { font-size: 11px; background: var(--accent-soft); color: var(--accent); padding: 0 6px; border-radius: 9px; }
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
  .dropzone {
    position: fixed; inset: 10px; z-index: 60; pointer-events: none;
    border: 2px dashed var(--accent); border-radius: 14px;
    background: color-mix(in srgb, var(--accent-soft) 70%, transparent);
    display: flex; align-items: center; justify-content: center; color: var(--accent); text-align: center;
  }
</style>
