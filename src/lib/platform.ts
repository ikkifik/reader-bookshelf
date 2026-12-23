// Abstraction over file access: native (Tauri) or browser fallback.
import { db, type Book } from './db'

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
  /** Folder import only: '/'-separated path inside the picked folder ("Sub/name.pdf"). */
  relPath?: string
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

/** The file a backup folder carries its categories, annotations and positions in (see backup.ts). */
export const BACKUP_MANIFEST = 'shelf-reader-backup.json'

export interface FolderPick {
  files: PickedFile[]
  /** Text of the backup manifest when the picked folder is a Shelf Reader backup. */
  backup?: string
}

const isManifest = (name: string) => name.toLowerCase() === BACKUP_MANIFEST

/** Ask for a folder and return every supported document inside it (recursive).
 *  Each file is tagged with the first-level subfolder it sits under, or with the
 *  picked folder's name when it sits directly in it (`folder`), and with its path
 *  inside the picked folder (`relPath`). */
export async function pickFolder(): Promise<FolderPick> {
  if (isAndroid) return pickFolderAndroid()
  if (isDesktop) {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const { readDir, readFile, stat } = await import('@tauri-apps/plugin-fs')
    const { join } = await import('@tauri-apps/api/path')
    const dir = await open({ directory: true })
    if (!dir || Array.isArray(dir)) return { files: [] }
    const out: PickedFile[] = []
    let backup: string | undefined
    const walk = async (d: string, depth: number, rel: string, folder?: string) => {
      if (depth > 6) return
      for (const entry of await readDir(d).catch(() => [])) {
        if (entry.name.startsWith('.')) continue
        const full = await join(d, entry.name)
        if (entry.isDirectory) await walk(full, depth + 1, rel + entry.name + '/', folder ?? entry.name)
        else if (entry.isFile && isSupported(entry.name)) {
          const size = (await stat(full).catch(() => ({ size: 0 }))).size
          out.push({ name: entry.name, path: full, size, folder, relPath: rel + entry.name })
        } else if (entry.isFile && depth === 0 && isManifest(entry.name)) {
          backup = await readFile(full).then((b) => new TextDecoder().decode(b)).catch(() => undefined)
        }
      }
    }
    await walk(dir, 0, '')
    const root = dir.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || undefined
    return { files: out.map((f) => ({ ...f, folder: f.folder ?? root })), backup }
  }
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.webkitdirectory = true
    input.onchange = async () => {
      const all = [...(input.files ?? [])]
      // webkitRelativePath is "picked/sub/…/name.pdf": the second part is the first-level subfolder.
      const partsOf = (f: File) => (f.webkitRelativePath || f.name).split('/')
      const manifest = all.find((f) => { const p = partsOf(f); return p.length === 2 && isManifest(p[1]) })
      resolve({
        files: all.filter((f) => isSupported(f.name)).map((file) => {
          const parts = partsOf(file)
          return {
            name: file.name, size: file.size, file,
            folder: parts.length > 2 ? parts[1] : parts.length > 1 ? parts[0] : undefined,
            relPath: parts.slice(1).join('/') || file.name,
          }
        }),
        backup: manifest ? await manifest.text().catch(() => undefined) : undefined,
      })
    }
    input.click()
  })
}

/** Native helpers in MainActivity.kt (Android only). */
interface AndroidBridge {
  armFolderPick(extensions: string): void
  takeFolderPick(): string
  backupBegin(name: string): void
  backupOpen(rel: string): number
  backupWrite(handle: number, base64: string): boolean
  backupClose(handle: number): boolean
  backupEnd(): void
}
const androidBridge = () => (window as unknown as { ShelfAndroid?: AndroidBridge }).ShelfAndroid

/**
 * Android: the webview ignores `webkitdirectory`, so MainActivity swaps the next
 * file chooser for the system folder picker, walks the folder and returns its
 * documents as a normal multi-file selection. Their folders and relative paths
 * (and the backup manifest, if any) come separately, in the same order, from
 * `takeFolderPick()`.
 */
function pickFolderAndroid(): Promise<FolderPick> {
  const bridge = androidBridge()
  if (!bridge) return Promise.resolve({ files: [] })
  type Info = { files: { name: string; folder: string | null; rel: string }[]; backup?: string }
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    const info = (): Info => {
      try { return JSON.parse(bridge.takeFolderPick()) } catch { return { files: [] } }
    }
    input.onchange = () => {
      const { files: meta, backup } = info()
      const used = new Set<number>()
      const metaOf = (file: File, i: number) => {
        // Same order as the native list; fall back to the first unused entry with that name.
        const j = meta[i]?.name === file.name && !used.has(i) ? i : meta.findIndex((m, k) => !used.has(k) && m.name === file.name)
        if (j < 0) return undefined
        used.add(j)
        return meta[j]
      }
      resolve({
        files: [...(input.files ?? [])]
          .map((file, i) => {
            const m = metaOf(file, i)
            return { name: file.name, size: file.size, file, folder: m?.folder ?? undefined, relPath: m?.rel }
          })
          .filter((f) => isSupported(f.name)),
        backup,
      })
    }
    input.addEventListener('cancel', () => { info(); resolve({ files: [] }) })
    bridge.armFolderPick(SUPPORTED_EXT.join(','))
    input.click()
  })
}

// ---------- backups ----------

/** Where a backup is written. Paths are '/'-separated and relative to the new backup folder. */
export interface BackupTarget {
  /** Human-readable place of the backup folder, for the final message. */
  location: string
  writeBook(book: Book, rel: string): Promise<void>
  writeText(rel: string, text: string): Promise<void>
  close(): Promise<void>
}

/** Ask where to save a backup and create the folder `name` there. Null if cancelled.
 *  Throws if this runtime can't write folders (a browser without showDirectoryPicker). */
export async function pickBackupTarget(name: string): Promise<BackupTarget | null> {
  if (isDesktop) {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const { invoke } = await import('@tauri-apps/api/core')
    const dest = await open({ directory: true, title: 'Choose where to save the backup' })
    if (!dest || Array.isArray(dest)) return null
    const dir = await invoke<string>('export_begin', { dest, name })
    return {
      location: dir.replace(/^\\\\\?\\/, ''), // drop Windows' \\?\ prefix
      writeBook: async (book, rel) => {
        if (!book.path) throw new Error('File not found')
        await invoke('export_copy', { dir, src: book.path, rel })
      },
      writeText: async (rel, text) => { await invoke('export_write_text', { dir, rel, text }) },
      close: async () => {},
    }
  }
  if (isAndroid) {
    const bridge = androidBridge()
    if (!bridge) throw new Error('Backups are not available in this version of the app.')
    const w = window as unknown as { __shelfBackupReady?: (loc: string | null) => void }
    const location = await new Promise<string | null>((resolve) => {
      w.__shelfBackupReady = (loc) => { delete w.__shelfBackupReady; resolve(loc) }
      bridge.backupBegin(name)
    })
    if (!location) return null
    const write = async (rel: string, blob: Blob) => {
      const h = bridge.backupOpen(rel)
      if (h < 0) throw new Error('Could not create the file')
      let ok = false
      try {
        // Book bytes live in IndexedDB: stream them to the native side in base64 chunks.
        const CHUNK = 3 * 1024 * 1024
        for (let i = 0; i < blob.size; i += CHUNK) {
          if (!bridge.backupWrite(h, await toBase64(blob.slice(i, i + CHUNK)))) throw new Error('Could not write the file')
        }
        ok = true
      } finally {
        if (!bridge.backupClose(h) && ok) throw new Error('Could not finish the file')
      }
    }
    return {
      location,
      writeBook: async (book, rel) => write(rel, await loadBookFile(book)),
      writeText: (rel, text) => write(rel, new Blob([text], { type: 'application/json' })),
      close: async () => bridge.backupEnd(),
    }
  }
  // Browser: the File System Access API (Chromium browsers).
  const picker = (window as unknown as { showDirectoryPicker?: (o: object) => Promise<any> }).showDirectoryPicker
  if (!picker) throw new Error('This browser cannot save folders. Use the desktop or Android app, or Chrome or Edge.')
  const parent = await picker({ mode: 'readwrite' }).catch(() => null)
  if (!parent) return null
  let folder = name
  for (let n = 2; await parent.getDirectoryHandle(folder).then(() => true, () => false); n++) folder = `${name} (${n})`
  const root = await parent.getDirectoryHandle(folder, { create: true })
  const write = async (rel: string, data: Blob | string) => {
    const parts = rel.split('/').filter(Boolean)
    let dir = root
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true })
    const fh = await dir.getFileHandle(parts[parts.length - 1], { create: true })
    const out = await fh.createWritable()
    await out.write(data)
    await out.close()
  }
  return {
    location: `${parent.name}/${folder}`,
    writeBook: async (book, rel) => write(rel, await loadBookFile(book)),
    writeText: (rel, text) => write(rel, text),
    close: async () => {},
  }
}

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).slice(String(r.result).indexOf(',') + 1))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })
}

/** Reset library (desktop): delete every file in the app's library folder. */
export async function clearLibraryFolder() {
  if (!isDesktop) return
  const { invoke } = await import('@tauri-apps/api/core')
  await invoke('clear_library')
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
