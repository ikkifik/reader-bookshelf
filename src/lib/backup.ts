// Backup and restore. A backup is a plain folder: every book is copied into a
// subfolder named after each of its categories (books without a category sit at
// the top), so it can also be read without the app. `shelf-reader-backup.json`
// next to them keeps what the files can't: categories, reading positions,
// highlights, bookmarks, drawings and custom covers. Restoring is a folder
// import of that folder (pickFolder reads the manifest) followed by `restoreBackup`.
import { db, type Annotation, type Book, type Position } from './db'
import { app } from './state.svelte'
import { BACKUP_MANIFEST, type BackupTarget, type PickedFile } from './platform'
import { bookMatcher } from './folders'

export interface BackupBook {
  /** Where the book's copies are in the backup ('/'-separated, one per category). */
  files: string[]
  fileName: string
  size: number
  title: string
  author: string
  addedAt: number
  lastOpenedAt?: number
  progress: number
  position?: Position
  pageCount?: number
  /** Category names. */
  categories: string[]
  /** In Now Reading since (missing in backups from before v0.10.0). */
  nowReading?: number
  annotations: Omit<Annotation, 'bookId'>[]
  /** Custom cover as a data URL (automatic covers are rebuilt on import). */
  cover?: string
}

export interface BackupManifest {
  format: 'shelf-reader-backup'
  version: 1
  createdAt: number
  /** Category names in sidebar order. */
  categories: string[]
  books: BackupBook[]
}

/** Folder name for a new backup, e.g. "Shelf Reader backup 2026-12-23". */
export function backupFolderName(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0')
  return `Shelf Reader backup ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i

/** A file or folder name that is valid on Windows, macOS, Linux and Android. */
export function safeName(name: string, fallback: string): string {
  let s = name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '')
  if (s.startsWith('.')) s = '_' + s.slice(1) // hidden entries are skipped on import
  if (RESERVED.test(s)) s = '_' + s
  if (s.length > 120) {
    const [stem, ext] = splitExt(s)
    s = stem.slice(0, 120 - ext.length).trimEnd() + ext
  }
  return s || fallback
}

/** "a.pdf" → ["a", ".pdf"], "a.fb2.zip" → ["a", ".fb2.zip"]. */
function splitExt(name: string): [string, string] {
  const m = name.match(/^(.+?)((?:\.fb2)?\.[^.]+)$/i)
  return m ? [m[1], m[2]] : [name, '']
}

/** Backup paths for every book: one per category folder, names made unique per folder. */
function planPaths(books: Book[]): Map<string, string[]> {
  const folderOf = new Map<string, string>() // category id → folder name
  const canon = new Map<string, string>() // lower-case folder → the spelling used
  for (const c of app.categories) {
    const f = safeName(c.name, 'Category')
    if (!canon.has(f.toLowerCase())) canon.set(f.toLowerCase(), f)
    folderOf.set(c.id, canon.get(f.toLowerCase())!)
  }
  const taken = new Map<string, Set<string>>() // folder → lower-case names in it
  const out = new Map<string, string[]>()
  for (const b of books) {
    const folders = [...new Set(b.categories.map((id) => folderOf.get(id)).filter((f): f is string => !!f))]
    if (!folders.length) folders.push('')
    const rels: string[] = []
    for (const folder of folders) {
      const names = taken.get(folder.toLowerCase()) ?? new Set<string>()
      taken.set(folder.toLowerCase(), names)
      const base = safeName(b.fileName, 'document')
      const [stem, ext] = splitExt(base)
      let name = base
      for (let n = 2; names.has(name.toLowerCase()) || (!folder && name.toLowerCase() === BACKUP_MANIFEST); n++) name = `${stem} (${n})${ext}`
      names.add(name.toLowerCase())
      rels.push(folder ? `${folder}/${name}` : name)
    }
    out.set(b.id, rels)
  }
  return out
}

export interface BackupResult {
  saved: number
  failed: { name: string; reason: string }[]
}

/** Copy every book into `target`, by category, and write the manifest. */
export async function writeBackup(target: BackupTarget, onProgress?: (done: number, total: number) => void): Promise<BackupResult> {
  const books = [...app.books]
  const paths = planPaths(books)
  const total = [...paths.values()].reduce((n, r) => n + r.length, 0)
  const catName = new Map(app.categories.map((c) => [c.id, c.name]))
  const result: BackupResult = { saved: 0, failed: [] }
  const manifest: BackupManifest = {
    format: 'shelf-reader-backup',
    version: 1,
    createdAt: Date.now(),
    categories: app.categories.map((c) => c.name),
    books: [],
  }
  let done = 0
  try {
    for (const b of books) {
      const files: string[] = []
      for (const rel of paths.get(b.id) ?? []) {
        try {
          await target.writeBook(b, rel)
          files.push(rel)
        } catch (e) {
          result.failed.push({ name: rel, reason: String((e as Error)?.message ?? e) })
        }
        onProgress?.(++done, total)
      }
      if (!files.length) continue
      result.saved++
      const cover = b.customThumb ? await db.getBlob('thumbs', b.id) : undefined
      manifest.books.push({
        files,
        fileName: b.fileName,
        size: b.size,
        title: b.title,
        author: b.author,
        addedAt: b.addedAt,
        lastOpenedAt: b.lastOpenedAt,
        progress: b.progress,
        position: b.position,
        pageCount: b.pageCount,
        categories: b.categories.map((id) => catName.get(id)).filter((n): n is string => !!n),
        nowReading: b.nowReading,
        annotations: (await db.annotationsFor(b.id)).map(({ bookId: _, ...a }) => a),
        cover: cover ? await toDataUrl(cover) : undefined,
      })
    }
    await target.writeText(BACKUP_MANIFEST, JSON.stringify(manifest, null, 1))
  } finally {
    await target.close()
  }
  return result
}

/** The manifest, if `text` is a Shelf Reader backup manifest. */
export function parseBackup(text: string | undefined): BackupManifest | null {
  if (!text) return null
  try {
    const m = JSON.parse(text)
    return m?.format === 'shelf-reader-backup' && Array.isArray(m.books) ? (m as BackupManifest) : null
  } catch {
    return null
  }
}

/**
 * Apply a backup to the books that a folder import of the backup produced (or
 * found already in the library): categories, positions, annotations, covers.
 * Running it twice changes nothing more: annotations keep their ids.
 */
export async function restoreBackup(m: BackupManifest, files: PickedFile[]): Promise<{ restored: number; missing: number }> {
  const find = bookMatcher(app.books)
  const byRel = new Map(files.filter((f) => f.relPath).map((f) => [f.relPath!.toLowerCase(), f]))
  // Categories: reuse same-named ones, create the rest in the backup's order.
  const catId = new Map<string, string>()
  for (const name of m.categories ?? []) {
    if (!name?.trim() || catId.has(name.toLowerCase())) continue
    const cat = app.categories.find((c) => c.name.toLowerCase() === name.trim().toLowerCase()) ?? (await app.addCategory(name))
    catId.set(name.toLowerCase(), cat.id)
  }
  let restored = 0
  let missing = 0
  for (const e of m.books) {
    let book: Book | undefined
    for (const rel of e.files ?? []) {
      const f = byRel.get(rel.toLowerCase())
      book = f && find(f)
      if (book) break
    }
    if (!book) { missing++; continue }
    const cats = new Set(book.categories)
    for (const n of e.categories ?? []) {
      const id = catId.get(n.toLowerCase())
      if (id) cats.add(id)
    }
    await app.updateBook(book.id, {
      title: e.title || book.title,
      author: e.author ?? book.author,
      addedAt: e.addedAt || book.addedAt,
      lastOpenedAt: e.lastOpenedAt,
      progress: e.progress ?? 0,
      position: e.position,
      pageCount: e.pageCount ?? book.pageCount,
      categories: [...cats],
      nowReading: e.nowReading ?? book.nowReading,
    })
    for (const a of e.annotations ?? []) await db.put('annotations', { ...a, bookId: book.id })
    const cover = e.cover ? fromDataUrl(e.cover) : null
    if (cover) await app.setThumb(book.id, cover, true)
    restored++
  }
  return { restored, missing }
}

function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })
}

function fromDataUrl(url: string): Blob | null {
  const m = url.match(/^data:([^;,]*);base64,(.*)$/)
  if (!m) return null
  try {
    const bin = atob(m[2])
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return new Blob([bytes], { type: m[1] || 'image/jpeg' })
  } catch {
    return null
  }
}
