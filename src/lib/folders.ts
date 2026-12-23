// Folder import → categories: each first-level subfolder of an imported folder
// becomes a category (created if missing) that holds the books found under it.
// Books directly in the imported folder go to a category named after that folder.
import type { Book } from './db'
import type { PickedFile } from './platform'

/**
 * Category name for a folder: a leading sort number is dropped and underscores
 * become spaces, so "01 First Principles", "01_First_Principles" and
 * "780 - First Principles" all give "First Principles".
 */
export function folderToCategoryName(folder: string): string {
  const name = folder
    .replace(/^\d+(?:\s*[-_.)]\s*|\s+)/, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return name || folder.trim()
}

export interface FolderGroup {
  name: string // category name
  folder: string // original folder name (used for ordering)
  bookIds: string[]
}

/**
 * Group the library books that came from `files` by their first-level folder.
 * Books are matched the same way the importer deduplicates them (source path on
 * desktop, file name + size in the browser), so files that were skipped as
 * already imported are sorted too. Groups follow the folder names' natural
 * order ("2 …" before "10 …").
 */
export function groupByFolder(files: PickedFile[], books: Book[]): FolderGroup[] {
  const byPath = new Map<string, Book>()
  const byNameSize = new Map<string, Book>()
  for (const b of books) {
    const p = b.originalPath ?? b.path
    if (p) byPath.set(p, b)
    byNameSize.set(`${b.fileName}:${b.size}`, b)
  }
  const groups = new Map<string, FolderGroup>()
  for (const f of files) {
    if (!f.folder) continue
    const book = (f.path && byPath.get(f.path)) || byNameSize.get(`${f.name}:${f.size}`)
    if (!book) continue
    const name = folderToCategoryName(f.folder)
    const key = name.toLowerCase()
    const g = groups.get(key) ?? { name, folder: f.folder, bookIds: [] }
    if (!g.bookIds.includes(book.id)) g.bookIds.push(book.id)
    groups.set(key, g)
  }
  return [...groups.values()].sort((a, b) =>
    a.folder.localeCompare(b.folder, undefined, { numeric: true, sensitivity: 'base' }))
}
