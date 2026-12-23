// Turns picked files into library entries: metadata + thumbnail.
import { db, uid, type Book, type Format } from './db'
import { extOf, fileExists, importToLibrary, isSupported, isTauri, loadBookFile, type PickedFile } from './platform'
import * as pdfMod from './pdf'
import * as foliateMod from './foliate'

export const THUMB_W = 360

const formatFor = (name: string): Format => {
  const e = extOf(name)
  if (e === 'azw' || e === 'azw3') return 'azw3'
  if (e === 'fbz') return 'fb2'
  return e as Format
}

export async function downscale(blob: Blob, width = THUMB_W): Promise<Blob | null> {
  try {
    const bmp = await createImageBitmap(blob)
    const scale = Math.min(1, width / bmp.width)
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bmp.width * scale)
    canvas.height = Math.round(bmp.height * scale)
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height)
    bmp.close()
    return await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.82))
  } catch {
    return null
  }
}

const stripExt = (name: string) => name.replace(/\.fb2\.zip$/i, '').replace(/\.[^.]+$/, '')

interface Extracted { title?: string; author?: string; thumb?: Blob | null; pageCount?: number }

async function extract(file: File, format: Format): Promise<Extracted> {
  if (format === 'pdf') {
    const { openPdf, renderPageThumb } = pdfMod
    const doc = await openPdf(await file.arrayBuffer())
    try {
      const meta: any = await doc.getMetadata().catch(() => null)
      const thumb = await renderPageThumb(doc, 1, THUMB_W).catch(() => null)
      return {
        title: meta?.info?.Title?.trim(),
        author: meta?.info?.Author?.trim(),
        thumb,
        pageCount: doc.numPages,
      }
    } finally {
      doc.loadingTask.destroy()
    }
  }
  const { makeBook, langStr, contributorStr } = foliateMod
  const book = await makeBook(file)
  const cover = await Promise.resolve(book.getCover?.()).catch(() => null)
  return {
    title: langStr(book.metadata?.title)?.trim(),
    author: contributorStr(book.metadata?.author)?.trim(),
    thumb: cover ? await downscale(cover) : null,
  }
}

export interface ImportResult { added: Book[]; failed: { name: string; reason: string }[]; skipped: number }

export async function importFiles(
  files: PickedFile[],
  existing: Book[],
  onProgress?: (done: number, total: number) => void,
): Promise<ImportResult> {
  const result: ImportResult = { added: [], failed: [], skipped: 0 }
  const known = new Set(existing.flatMap((b) => [b.originalPath ?? b.path, `${b.fileName}:${b.size}`].filter(Boolean) as string[]))
  let done = 0
  for (const f of files) {
    if (!isSupported(f.name)) {
      result.failed.push({ name: f.name, reason: 'Unsupported file type' })
      onProgress?.(++done, files.length)
      continue
    }
    const key = f.path ?? `${f.name}:${f.size}`
    if (known.has(key) || known.has(`${f.name}:${f.size}`)) { result.skipped++; onProgress?.(++done, files.length); continue }
    known.add(key)
    known.add(`${f.name}:${f.size}`) // the same book twice in one import (e.g. a backup with it in two categories)
    const format = formatFor(f.name)
    const book: Book = {
      id: uid(),
      title: stripExt(f.name),
      author: '',
      format,
      fileName: f.name,
      size: f.size,
      addedAt: Date.now(),
      progress: 0,
      categories: [],
    }
    // 1. Store the document in the app's own data (library folder / IndexedDB).
    try {
      if (f.file) await db.putBlob('files', f.file, book.id)
      else if (f.path && isTauri) {
        book.path = await importToLibrary(f.path, book.id)
        book.originalPath = f.path
      } else throw new Error('No file data')
    } catch (e) {
      result.failed.push({ name: f.name, reason: String((e as Error)?.message ?? e) })
      onProgress?.(++done, files.length)
      continue
    }
    // 2. Metadata + thumbnail (best effort: a failure here still keeps the book).
    try {
      const file = f.file ?? (await loadBookFile(book))
      const meta = await extract(file, format)
      if (meta.title) book.title = meta.title
      if (meta.author) book.author = meta.author
      if (meta.pageCount) book.pageCount = meta.pageCount
      if (meta.thumb) await db.putBlob('thumbs', meta.thumb, book.id)
    } catch (e) {
      console.warn('Metadata extraction failed for', f.name, e)
    }
    await db.put('books', book)
    result.added.push(book)
    onProgress?.(++done, files.length)
  }
  return result
}

/** Re-create the automatic thumbnail (used by "Reset thumbnail"). */
export async function generateThumb(book: Book): Promise<Blob | null> {
  const meta = await extract(await loadBookFile(book), book.format)
  return meta.thumb ?? null
}

/**
 * Books imported before v0.2.0 point at the original file. Copy those into the
 * library folder (originals are only read). Returns the books that changed.
 */
export async function migrateToLibrary(books: Book[]): Promise<Book[]> {
  if (!isTauri) return []
  const changed: Book[] = []
  for (const b of books) {
    if (!b.path || b.originalPath) continue
    if (!(await fileExists(b.path))) continue
    try {
      const dest = await importToLibrary(b.path, b.id)
      changed.push({ ...b, originalPath: b.path, path: dest })
    } catch (e) {
      console.warn('Could not copy into library:', b.path, e)
    }
  }
  return changed
}
