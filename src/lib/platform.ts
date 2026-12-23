// Abstraction over file access: native (Tauri) or browser fallback.
import { db } from './db'

export const isTauri = '__TAURI_INTERNALS__' in window

/**
 * Tauri on Android. The native picker returns `content://` URIs without file
 * names, so Android picks files with the webview's file input (like the
 * browser build) and keeps the bytes in IndexedDB. Folders are picked with
 * MainActivity's help (see `pickFolderAndroid`). No drag-drop, no file manager.
 */
export const isAndroid = isTauri && /Android/i.test(navigator.userAgent)

/** Tauri on Windows, macOS or Linux: real paths and the app's library folder. */
export const isDesktop = isTauri && !isAndroid

/** The main input is a finger (phones, tablets): no hover, no drag-and-drop of books. */
export const isTouchUI = matchMedia('(pointer: coarse)').matches

export const SUPPORTED_EXT = ['pdf', 'epub', 'mobi', 'azw3', 'azw', 'fb2', 'fbz', 'cbz']

export interface PickedFile {
  name: string
  path?: string
  size: number
  file?: File // browser only
  /** Folder import only: the first-level subfolder of the picked folder that holds this file,
   *  or the picked folder's own name for files directly inside it. Used to sort books into categories. */
  folder?: string
}

export function extOf(name: string) {
  const lower = name.toLowerCase()
  if (lower.endsWith('.fb2.zip')) return 'fbz'
  return lower.split('.').pop() ?? ''
}

export const isSupported = (name: string) => SUPPORTED_EXT.includes(extOf(name))

/** Ask the user for documents. */
export async function pickFiles(): Promise<PickedFile[]> {
  if (isDesktop) {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const { stat } = await import('@tauri-apps/plugin-fs')
    const res = await open({
      multiple: true,
      filters: [{ name: 'Documents', extensions: SUPPORTED_EXT }],
    })
    if (!res) return []
    const paths = Array.isArray(res) ? res : [res]
    return Promise.all(paths.map(async (path) => ({
      path,
      name: path.split(/[\\/]/).pop()!,
      size: (await stat(path).catch(() => ({ size: 0 }))).size,
    })))
  }
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    // Android maps extensions to MIME types and greys out ones it doesn't
    // know (azw3, fb2, ...), so it shows every file; the importer rejects
    // unsupported ones.
    if (!isAndroid) input.accept = SUPPORTED_EXT.map((e) => '.' + e).join(',')
    input.onchange = () =>
      resolve([...(input.files ?? [])].map((file) => ({ name: file.name, size: file.size, file })))
    input.click()
  })
}

/** Ask for a folder and return every supported document inside it (recursive).
 *  Each file is tagged with the first-level subfolder it sits under, or with the
 *  picked folder's name when it sits directly in it (`folder`). */
export async function pickFolder(): Promise<PickedFile[]> {
  if (isAndroid) return pickFolderAndroid()
  if (isDesktop) {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const { readDir, stat } = await import('@tauri-apps/plugin-fs')
    const { join } = await import('@tauri-apps/api/path')
    const dir = await open({ directory: true })
    if (!dir || Array.isArray(dir)) return []
    const out: PickedFile[] = []
    const walk = async (d: string, depth: number, folder?: string) => {
      if (depth > 6) return
      for (const entry of await readDir(d).catch(() => [])) {
        if (entry.name.startsWith('.')) continue
        const full = await join(d, entry.name)
        if (entry.isDirectory) await walk(full, depth + 1, folder ?? entry.name)
        else if (entry.isFile && isSupported(entry.name)) {
          const size = (await stat(full).catch(() => ({ size: 0 }))).size
          out.push({ name: entry.name, path: full, size, folder })
        }
      }
    }
    await walk(dir, 0)
    const root = dir.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || undefined
    return out.map((f) => ({ ...f, folder: f.folder ?? root }))
  }
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.webkitdirectory = true
    input.onchange = () =>
      resolve([...(input.files ?? [])].filter((f) => isSupported(f.name))
        .map((file) => {
          // webkitRelativePath is "picked/sub/…/name.pdf": the second part is the first-level subfolder.
          const parts = (file.webkitRelativePath || '').split('/')
          return { name: file.name, size: file.size, file, folder: parts.length > 2 ? parts[1] : parts.length > 1 ? parts[0] : undefined }
        }))
    input.click()
  })
}

/** Native helper in MainActivity.kt (Android only). */
interface FolderPickBridge {
  armFolderPick(extensions: string): void
  takeFolderPick(): string
}

/**
 * Android: the webview ignores `webkitdirectory`, so MainActivity swaps the next
 * file chooser for the system folder picker, walks the folder and returns its
 * documents as a normal multi-file selection. Their folders come separately, in
 * the same order, from `takeFolderPick()`.
 */
function pickFolderAndroid(): Promise<PickedFile[]> {
  const bridge = (window as unknown as { ShelfAndroid?: FolderPickBridge }).ShelfAndroid
  if (!bridge) return Promise.resolve([])
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    const info = (): { name: string; folder: string | null }[] => {
      try { return JSON.parse(bridge.takeFolderPick()) } catch { return [] }
    }
    input.onchange = () => {
      const meta = info()
      const used = new Set<number>()
      const folderOf = (file: File, i: number) => {
        // Same order as the native list; fall back to the first unused entry with that name.
        const j = meta[i]?.name === file.name && !used.has(i) ? i : meta.findIndex((m, k) => !used.has(k) && m.name === file.name)
        if (j < 0) return undefined
        used.add(j)
        return meta[j].folder ?? undefined
      }
      resolve([...(input.files ?? [])]
        .map((file, i) => ({ name: file.name, size: file.size, file, folder: folderOf(file, i) }))
        .filter((f) => isSupported(f.name)))
    }
    input.addEventListener('cancel', () => { info(); resolve([]) })
    bridge.armFolderPick(SUPPORTED_EXT.join(','))
    input.click()
  })
}

/** Load the bytes of a library book as a File object. */
export async function loadBookFile(book: { id: string; path?: string; fileName: string }): Promise<File> {
  if (isTauri && book.path) {
    const { readFile } = await import('@tauri-apps/plugin-fs')
    const bytes = await readFile(book.path)
    return new File([bytes], book.fileName)
  }
  const blob = await db.getBlob('files', book.id)
  if (!blob) throw new Error('File not found')
  return new File([blob], book.fileName)
}

export async function fileExists(path: string) {
  if (!isTauri) return true
  const { exists } = await import('@tauri-apps/plugin-fs')
  return exists(path).catch(() => false)
}

export async function revealInFolder(path: string) {
  if (!isDesktop) return
  const { invoke } = await import('@tauri-apps/api/core')
  await invoke('reveal_in_folder', { path }).catch(console.error)
}

// ---------- app-owned library folder (desktop) ----------

/** Copy a document into the app's library folder; returns the new path. */
export async function importToLibrary(src: string, id: string): Promise<string> {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<string>('import_to_library', { src, id })
}

/** Delete a library copy. The backend refuses paths outside the library folder. */
export async function removeFromLibrary(path: string) {
  if (!isTauri) return
  const { invoke } = await import('@tauri-apps/api/core')
  await invoke('remove_from_library', { path }).catch(console.error)
}

export async function getLibraryDir(): Promise<string | null> {
  if (!isDesktop) return null
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<string>('get_library_dir').catch(() => null)
}

export const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif']

/** Ask the user for an image (used for custom thumbnails). */
export async function pickImage(): Promise<Blob | null> {
  if (isDesktop) {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const { readFile } = await import('@tauri-apps/plugin-fs')
    const path = await open({ multiple: false, filters: [{ name: 'Images', extensions: IMAGE_EXT }] })
    if (!path || Array.isArray(path)) return null
    const ext = extOf(path)
    const type = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`
    return new Blob([await readFile(path)], { type })
  }
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/*'
    input.onchange = () => resolve(input.files?.[0] ?? null)
    input.click()
  })
}
