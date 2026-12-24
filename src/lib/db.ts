// Tiny promise wrapper around IndexedDB. Works the same in the Tauri webview
// (data lives in the app's data directory) and in a plain browser.

export type Format = 'pdf' | 'epub' | 'mobi' | 'azw3' | 'fb2' | 'cbz'

export type Position =
  | { kind: 'pdf'; page: number; offset?: number }
  | { kind: 'cfi'; cfi: string }

export interface Book {
  id: string
  title: string
  author: string
  format: Format
  fileName: string
  path?: string // absolute path of the library copy (desktop build)
  originalPath?: string // where the file was imported from (never modified)
  customThumb?: boolean // thumbnail chosen by the user
  size: number
  addedAt: number
  lastOpenedAt?: number
  progress: number // 0..1
  position?: Position
  categories: string[]
  /** In Now Reading (the short list of books being read right now): when it was added. */
  nowReading?: number
  pageCount?: number
  missing?: boolean
}

export interface Category {
  id: string
  name: string
  createdAt: number
  /** Position in the sidebar (0 = top). Missing on categories from before v0.9.0: `app.load` fills it in. */
  order?: number
}

export type Anchor =
  | { kind: 'pdf'; page: number; rects: [number, number, number, number][] }
  | { kind: 'cfi'; cfi: string }

/** A freehand stroke. Points are flat [x0,y0,x1,y1,…] normalized to the page (0..1).
 *  width is in thousandths of the page width so strokes scale with zoom. */
export interface InkAnchor {
  kind: 'ink'
  page: number
  points: number[]
  width: number
  marker?: boolean // translucent highlighter stroke
}

export interface Annotation {
  id: string
  bookId: string
  type: 'highlight' | 'bookmark' | 'ink'
  color?: string
  text: string
  note?: string
  label?: string // e.g. "Page 12" or chapter name
  anchor: Anchor | Position | InkAnchor
  sortKey: number // page or fraction, used for ordering
  createdAt: number
}

const DB_NAME = 'shelf-reader'
const DB_VERSION = 1
type StoreName = 'books' | 'categories' | 'annotations' | 'files' | 'thumbs'

let dbPromise: Promise<IDBDatabase> | null = null

function open(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      db.createObjectStore('books', { keyPath: 'id' })
      db.createObjectStore('categories', { keyPath: 'id' })
      const ann = db.createObjectStore('annotations', { keyPath: 'id' })
      ann.createIndex('bookId', 'bookId')
      db.createObjectStore('files') // id -> Blob (browser build only)
      db.createObjectStore('thumbs') // id -> Blob
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  return dbPromise
}

const wrap = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })

async function store(name: StoreName, mode: IDBTransactionMode = 'readonly') {
  const db = await open()
  return db.transaction(name, mode).objectStore(name)
}

export const db = {
  async all<T>(name: StoreName): Promise<T[]> {
    return wrap((await store(name)).getAll()) as Promise<T[]>
  },
  async get<T>(name: StoreName, key: string): Promise<T | undefined> {
    return wrap((await store(name)).get(key)) as Promise<T | undefined>
  },
  async put(name: StoreName, value: unknown, key?: string) {
    // JSON round-trip strips Svelte proxies so IndexedDB can store them
    const plain = JSON.parse(JSON.stringify(value))
    return wrap((await store(name, 'readwrite')).put(plain, key))
  },
  /** Blobs are stored as ArrayBuffers: WebKit can't always persist Blob objects. */
  async putBlob(name: 'files' | 'thumbs', blob: Blob, key: string) {
    const record = { type: blob.type, data: await blob.arrayBuffer() }
    return wrap((await store(name, 'readwrite')).put(record, key))
  },
  async getBlob(name: 'files' | 'thumbs', key: string): Promise<Blob | undefined> {
    const r = await wrap((await store(name)).get(key)) as { type: string; data: ArrayBuffer } | Blob | undefined
    if (!r) return undefined
    return r instanceof Blob ? r : new Blob([r.data], { type: r.type })
  },
  async delete(name: StoreName, key: string) {
    return wrap((await store(name, 'readwrite')).delete(key))
  },
  async clear(name: StoreName) {
    return wrap((await store(name, 'readwrite')).clear())
  },
  async annotationsFor(bookId: string): Promise<Annotation[]> {
    const s = await store('annotations')
    return wrap(s.index('bookId').getAll(bookId)) as Promise<Annotation[]>
  },
}

export const uid = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
