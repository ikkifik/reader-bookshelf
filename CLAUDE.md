# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Shelf Reader is a lightweight, cross-platform desktop reader for PDF, EPUB, MOBI, AZW3/AZW, FB2/FBZ and CBZ. It is built with Tauri 2 (Rust shell, system webview) and a Svelte 5 frontend (runes, TypeScript, no UI framework). The two core priorities are a small footprint and calm, soft colors suited to long reading sessions, so avoid adding heavy dependencies.

## Commands

```bash
npm install            # postinstall copies pdf.js cmaps/fonts/wasm into public/pdfjs (gitignored)
npm run dev            # browser-only mode on http://localhost:1420 (no Rust needed)
npm run tauri dev      # desktop app (needs Rust + Tauri prerequisites)
npm run tauri build    # platform installers → src-tauri/target/release/bundle/ (build each OS on that OS)
npm run build          # frontend only → dist/
npm run check          # svelte-check type check (the only static check; there is no test suite or linter)
```

The many `class:`/`{@const}`/`use:` "deprecated" warnings from svelte-check are expected with this Svelte version. Only errors matter. The Vite config silences the `*_deprecated` warnings at build time.

## Versioning & changelog (required)

On **every** change: bump the version by semver according to the size of the change (patch = fixes and tweaks, minor = new features, major = breaking changes or overhauls), keep it identical in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, and add a dated entry to `CHANGELOG.md` (Keep a Changelog format).

## Architecture

**Two runtimes, one codebase.** `src/lib/platform.ts` detects Tauri (`__TAURI_INTERNALS__`) and switches behavior:
- Tauri: on import the Rust command `import_to_library` copies the file to `<app data>/library/<bookId>.<ext>` (temp `.part` file, then rename). `book.path` is that copy and `book.originalPath` is the source, which must never be written to or deleted. `migrateToLibrary` (run in `app.load()`) copies books from before v0.2.0 that still point at originals. Files are read with `@tauri-apps/plugin-fs`. `remove_from_library` refuses paths outside the library folder. Picking files and folders uses `plugin-dialog`, and OS drag-drop comes from `getCurrentWebview().onDragDropEvent` (in `Library.svelte`).
- Browser: the file bytes are copied into IndexedDB (`files` store) and read back from there.
Anything that touches files must go through `platform.ts`.

**Persistence** (`src/lib/db.ts`): a single IndexedDB database `shelf-reader` with stores `books`, `categories`, `annotations` (indexed by `bookId`), `files` and `thumbs`. Blobs **must** be stored with `db.putBlob`/`db.getBlob` (as `{type, data: ArrayBuffer}`) because WebKit, which is the Tauri webview on macOS and Linux, can refuse to store `Blob` objects. `db.put` JSON-round-trips values to strip Svelte proxies. Settings live in `localStorage` (see `state.svelte.ts`). Changing the stored shapes needs a `DB_VERSION` bump and a migration.

**State** (`src/lib/state.svelte.ts`): a singleton `app` class with `$state` fields (books, categories, thumbnail object URLs, settings, `openBookId`). `App.svelte` shows the `Reader` when `openBookId` is set and the `Library` otherwise. Mutate books through `app.updateBook` so the change is persisted.

**Two viewer engines behind one interface** (`src/lib/viewer.ts`): `Reader.svelte` owns the sidebar, annotations, bookmarks and the popup, and talks to whichever viewer is mounted through the same props and callbacks (`onready`, `onrelocate`, `onselect`, `onannotationclick`) and the same methods (`goTo`, `next`, `prev`, `clearSelection`).
- `PdfView.svelte` is a custom pdf.js viewer: a continuous-scroll page list where an IntersectionObserver lazily renders and frees each page's canvas and `TextLayer`. Highlights are Svelte-rendered divs positioned with page-normalized rects. The required subset of pdf.js `.textLayer` CSS is inlined, because the full `pdf_viewer.css` is not imported. Dark "dim" mode inverts the canvas only.
- `FoliateView.svelte` wraps the `<foliate-view>` custom element from foliate-js. Theme, font size and line height are injected through `renderer.setStyles(css)`. Highlights are drawn through foliate's overlayer (`addAnnotation` / `draw-annotation`). Selections are captured from each section's iframe document in the `load` event, and rects are offset by `frameElement` to get window coordinates.
- Drawing (PDF only) lives in `PdfView`: one SVG `.ink-layer` per page (viewBox `1000 × 1000·h/w`), active only when `tool !== 'select'`. Strokes are `type: 'ink'` annotations with an `InkAnchor` (flat normalized points; width in thousandths of page width). Path and hit-test helpers are in `src/lib/ink.ts`, also used by `PageThumbs` to draw annotations over the previews. Undo and redo in `Reader.svelte` wrap every annotation add and remove (`commit`/`undo`/`redo`). Route new annotation mutations through `commit` so they stay undoable.
- Anchors and positions (`db.ts`): PDF uses `{kind:'pdf', page, rects|offset}` and foliate uses `{kind:'cfi', cfi}`. `RelocateInfo.contains()` decides whether a bookmark is on the current page.

**foliate-js** is installed from GitHub (`github:johnfactotum/foliate-js`). Local fixes to it live in `patches/` (patch-package, applied on `postinstall`). To change it, edit `node_modules/foliate-js`, then run `npx patch-package foliate-js --exclude '\.DS_Store|package\.json$'`. It is plain JS without types, so imports carry `// @ts-ignore`. Its own PDF adapter is stubbed out in `vite.config.ts` (`stub-foliate-pdf` plugin → `src/lib/foliate-pdf-stub.js`) because PDFs always go through `PdfView`. Don't route PDFs through foliate.

**Import pipeline** (`src/lib/importer.ts`): deduplicates by path (or name plus size in the browser), extracts the title, author and page count, and stores a JPEG thumbnail of about 280px (the PDF's first page, or the foliate cover).

**UI conventions**: theme palettes are CSS variables in `src/app.css` (`[data-theme=light|sepia|dark]`), and the reflowable-book page colors are mirrored in `readerTheme` in `Reader.svelte`. Icons are inline SVG paths in `Icon.svelte`. Use `src/lib/dialog.svelte.ts` (`confirmDialog`, `promptDialog`, `alertDialog`, `dialog.open`) instead of `alert`/`confirm`/`prompt`, which are unreliable in native webviews.

**Rust side** (`src-tauri/src/lib.rs`) is minimal: it registers the dialog and fs plugins and two commands, `reveal_in_folder` and `open_url` (the latter allows http, https and mailto only). File-system permissions are declared in `src-tauri/capabilities/default.json` (read-only fs, scope `**`). Plugin permissions need a matching capability entry. File writes and deletes are done only by the Rust commands, not by fs-plugin write permissions, which keeps them confined to the library folder. The CSP is in `tauri.conf.json`, and blob iframes and workers and `wasm-unsafe-eval` are required by foliate-js and pdf.js.
