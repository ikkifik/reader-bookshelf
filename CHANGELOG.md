# Changelog

All notable changes to Shelf Reader are recorded here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/):

- **MAJOR** (`x.0.0`): big overhauls or breaking changes, such as a new storage format that needs migration or a redesigned UI.
- **MINOR** (`0.x.0`): new features that are backwards compatible.
- **PATCH** (`0.0.x`): bug fixes, small tweaks, styling and performance improvements.

The version is kept in sync in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`.

## [Unreleased]

## [0.2.0] - 2026-12-22

### Added
- **Drawing on PDF pages:** pen, highlighter pen and eraser tools with 6 pen colors, 8 marker colors and 3 widths. Strokes scale with zoom and are saved per page.
- **Undo and redo** (Ctrl/⌘ Z, Ctrl/⌘ Shift Z or Ctrl/⌘ Y) for drawings, highlights and bookmarks.
- Tool shortcuts: V select, P pen, M highlighter, E eraser, Esc back to select.
- A "Drawings" list in the Highlights tab, with jump-to-page and per-page clearing.
- **Custom thumbnails:** right-click a book and choose *Change thumbnail…* to pick an image, or *Reset / Generate thumbnail* to go back to the automatic one. In the reader, right-click a page preview and choose *Use as library thumbnail*.
- Generated typographic covers (title and author in a soft per-book color) for documents without a cover.
- "Open library folder" button in the library sidebar (desktop).
- An import summary listing any files that could not be added, with the reason.

### Changed
- **Imported documents are now copied into the app's own library folder** (`<app data>/library`). Originals are only read and are never moved, modified or deleted. Copies are written to a temporary `.part` file first, so an interrupted import never leaves a broken book.
- Books imported by earlier versions are copied into the library folder automatically on first launch.
- Removing a book deletes the app's copy. The backend refuses to delete anything outside the library folder.
- PDF sidebar: **Pages** is now the default tab. Previews are sharper, resizable (slider), arranged in a grid when the sidebar is wide, show highlights, drawings and bookmarks, and follow the reading position.
- The context menu item "Show in folder" became "Show original file".

## [0.1.1] - 2026-12-22

First build and verification inside the native desktop app.

### Fixed
- Closing a book no longer throws `null is not an object (book.id)`: the Reader now captures its book once at mount.
- Patched foliate-js so it no longer crashes (`documentElement` of null) when a section resizes after being unloaded. The patch lives in `patches/` and is reapplied automatically by `patch-package` on `npm install`.

### Changed
- `postinstall` now runs `patch-package` before copying the pdf.js assets.

## [0.1.0] - 2026-12-22

First release.

### Added
- Tauri 2 + Svelte 5 desktop app shell for macOS, Windows and Linux.
- Support for PDF (pdf.js) and EPUB, MOBI, AZW3/AZW, FB2/FBZ and CBZ (foliate-js).
- Library with a thumbnail grid and a sortable details list (name, author, format, progress, size, date added, last read), plus search.
- Import by file picker, by folder (recursive scan), or by drag and drop. Title, author, cover and thumbnails are extracted automatically.
- Categories: create, rename and delete them. Assign books by drag and drop or the right-click menu. Multi-select with Ctrl/⌘ or Shift.
- Reader sidebar with Outline, Pages (PDF thumbnails), Bookmarks and Highlights tabs, and a resizable width.
- Zotero-style highlights in eight colors, with notes, recolor, copy, delete, filter by color, and "copy all as Markdown".
- Bookmarks (Ctrl/⌘ D) and automatic resume of the last reading position and progress.
- Light, sepia and dark themes with soft, low-contrast palettes, and optional PDF page dimming in dark mode.
- PDF zoom (fit width, fit page, custom). Font size and paginated or scrolling mode for reflowable books.
- Keyboard shortcuts for navigation, zoom, bookmarks and the sidebar.
- In-app dialogs (native `prompt`/`confirm` are unreliable in system webviews).
