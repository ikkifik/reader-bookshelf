import { db, uid, type Book, type Category } from './db'
import { clearLibraryFolder, fileExists, isTauri, removeFromLibrary } from './platform'
import { migrateToLibrary } from './importer'

export type Theme = 'light' | 'sepia' | 'dark'
export type ViewMode = 'grid' | 'list'
export type SortKey = 'title' | 'author' | 'format' | 'addedAt' | 'lastOpenedAt' | 'progress' | 'size'

export interface Settings {
  theme: Theme
  viewMode: ViewMode
  sortKey: SortKey
  sortDir: 1 | -1
  gridSize: number
  sidebarWidth: number
  sidebarOpen: boolean
  fontSize: number // % for reflowable books
  lineHeight: number
  flow: 'paginated' | 'scrolled'
  dimPdfInDark: boolean
  highlightColor: string
  penColor: string
  penWidth: number // thousandths of page width
  markerColor: string
  markerWidth: number
  thumbSize: number // sidebar page preview width (px)
}

const defaults: Settings = {
  theme: 'light',
  viewMode: 'grid',
  sortKey: 'addedAt',
  sortDir: -1,
  gridSize: 150,
  sidebarWidth: 270,
  sidebarOpen: true,
  fontSize: 100,
  lineHeight: 1.5,
  flow: 'paginated',
  dimPdfInDark: true,
  highlightColor: '#ffd400',
  penColor: '#2b2b2b',
  penWidth: 2.5,
  markerColor: '#ffd400',
  markerWidth: 14,
  thumbSize: 150,
}

function loadSettings(): Settings {
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem('settings') ?? '{}') }
  } catch {
    return { ...defaults }
  }
}

class AppState {
  books = $state<Book[]>([])
  categories = $state<Category[]>([])
  thumbs = $state<Record<string, string>>({}) // id -> object URL
  settings = $state<Settings>(loadSettings())
  openBookId = $state<string | null>(null)
  ready = $state(false)

  openBook = $derived(this.books.find((b) => b.id === this.openBookId) ?? null)

  constructor() {
    $effect.root(() => {
      $effect(() => {
        localStorage.setItem('settings', JSON.stringify(this.settings))
        document.documentElement.dataset.theme = this.settings.theme
      })
    })
  }

  async load() {
    const [books, categories] = await Promise.all([
      db.all<Book>('books'),
      db.all<Category>('categories'),
    ])
    this.books = books
    // Sidebar order: `order`, then (for categories from before v0.9.0) creation time.
    this.categories = categories.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || a.createdAt - b.createdAt)
    for (const [i, c] of this.categories.entries()) {
      if (c.order !== i) { c.order = i; await db.put('categories', $state.snapshot(c)) }
    }
    this.ready = true
    for (const b of books) this.loadThumb(b.id)
    if (isTauri) {
      // Copy books imported before v0.2.0 into the app's library folder.
      for (const nb of await migrateToLibrary($state.snapshot(this.books) as Book[])) {
        await this.updateBook(nb.id, { path: nb.path, originalPath: nb.originalPath })
      }
      for (const b of this.books) {
        if (b.path) fileExists(b.path).then((ok) => { b.missing = !ok })
      }
    }
  }

  /** Replace a book's thumbnail (custom = chosen by the user). */
  async setThumb(id: string, blob: Blob | null, custom: boolean) {
    if (blob) await db.putBlob('thumbs', blob, id)
    else await db.delete('thumbs', id)
    if (this.thumbs[id]) URL.revokeObjectURL(this.thumbs[id])
    if (blob) this.thumbs[id] = URL.createObjectURL(blob)
    else delete this.thumbs[id]
    await this.updateBook(id, { customThumb: custom })
  }

  async loadThumb(id: string) {
    const blob = await db.getBlob('thumbs', id)
    if (blob) this.thumbs[id] = URL.createObjectURL(blob)
  }

  addBooks(books: Book[]) {
    this.books.push(...books)
    for (const b of books) this.loadThumb(b.id)
  }

  async updateBook(id: string, patch: Partial<Book>) {
    const b = this.books.find((x) => x.id === id)
    if (!b) return
    Object.assign(b, patch)
    const { missing: _, ...rest } = $state.snapshot(b)
    await db.put('books', rest)
  }

  /** Add books to Now Reading (keeping when they were first added) or take them out. */
  async setNowReading(ids: string[], on: boolean) {
    for (const id of ids) {
      const b = this.books.find((x) => x.id === id)
      if (b && !!b.nowReading !== on) await this.updateBook(id, { nowReading: on ? Date.now() : undefined })
    }
  }

  async removeBooks(ids: string[]) {
    for (const id of ids) {
      const path = this.books.find((b) => b.id === id)?.path
      if (path) await removeFromLibrary(path) // only ever deletes inside the library folder
      await db.delete('books', id)
      await db.delete('files', id)
      await db.delete('thumbs', id)
      for (const a of await db.annotationsFor(id)) await db.delete('annotations', a.id)
      if (this.thumbs[id]) URL.revokeObjectURL(this.thumbs[id])
    }
    this.books = this.books.filter((b) => !ids.includes(b.id))
  }

  /** Reset library: delete every book (with its file, thumbnail, highlights, bookmarks
   *  and drawings) and every category. Settings are kept; originals are never touched. */
  async resetLibrary() {
    this.openBookId = null
    await clearLibraryFolder() // desktop: the app's own copies only
    for (const store of ['books', 'categories', 'annotations', 'files', 'thumbs'] as const) await db.clear(store)
    for (const url of Object.values(this.thumbs)) URL.revokeObjectURL(url)
    this.thumbs = {}
    this.books = []
    this.categories = []
  }

  /** Adds a category at the bottom of the sidebar. */
  async addCategory(name: string) {
    const order = Math.max(-1, ...this.categories.map((c) => c.order ?? -1)) + 1
    const c: Category = { id: uid(), name: name.trim(), createdAt: Date.now(), order }
    this.categories.push(c)
    await db.put('categories', c)
    return c
  }

  /** Put the categories in this order (ids; any not listed keep their place after them). */
  async reorderCategories(ids: string[]) {
    const pos = new Map(ids.map((id, i) => [id, i]))
    const next = [...this.categories].sort((a, b) => (pos.get(a.id) ?? Infinity) - (pos.get(b.id) ?? Infinity))
    this.categories = next
    for (const [i, c] of next.entries()) {
      if (c.order !== i) { c.order = i; await db.put('categories', $state.snapshot(c)) }
    }
  }

  /** Move a category one place up (-1) or down (+1). */
  async moveCategory(id: string, delta: -1 | 1) {
    const ids = this.categories.map((c) => c.id)
    const i = ids.indexOf(id)
    const j = i + delta
    if (i < 0 || j < 0 || j >= ids.length) return
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
    await this.reorderCategories(ids)
  }

  async renameCategory(id: string, name: string) {
    const c = this.categories.find((x) => x.id === id)
    if (!c) return
    c.name = name.trim()
    await db.put('categories', $state.snapshot(c))
  }

  async deleteCategory(id: string) {
    this.categories = this.categories.filter((c) => c.id !== id)
    await db.delete('categories', id)
    for (const b of this.books.filter((b) => b.categories.includes(id))) {
      await this.updateBook(b.id, { categories: b.categories.filter((c) => c !== id) })
    }
  }

  async toggleCategory(bookIds: string[], catId: string, on?: boolean) {
    for (const id of bookIds) {
      const b = this.books.find((x) => x.id === id)
      if (!b) continue
      const has = b.categories.includes(catId)
      const want = on ?? !has
      if (want === has) continue
      await this.updateBook(id, {
        categories: want ? [...b.categories, catId] : b.categories.filter((c) => c !== catId),
      })
    }
  }
}

export const app = new AppState()

export const HIGHLIGHT_COLORS = [
  { name: 'Yellow', value: '#ffd400' },
  { name: 'Red', value: '#ff6666' },
  { name: 'Green', value: '#5fb236' },
  { name: 'Blue', value: '#2ea8e5' },
  { name: 'Purple', value: '#a28ae5' },
  { name: 'Magenta', value: '#e56eee' },
  { name: 'Orange', value: '#f19837' },
  { name: 'Gray', value: '#aaaaaa' },
]

export const FORMAT_LABEL: Record<string, string> = {
  pdf: 'PDF', epub: 'EPUB', mobi: 'MOBI', azw3: 'AZW3', fb2: 'FB2', cbz: 'CBZ',
}

export function formatSize(bytes: number) {
  if (!bytes) return '—'
  const u = ['B', 'KB', 'MB', 'GB']
  let i = 0
  while (bytes >= 1024 && i < u.length - 1) { bytes /= 1024; i++ }
  return `${bytes.toFixed(i ? 1 : 0)} ${u[i]}`
}

export function formatDate(ts?: number) {
  if (!ts) return '—'
  return new Date(ts).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}
