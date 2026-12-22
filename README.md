# Shelf Reader

A lightweight, cross-platform desktop reader for documents and ebooks, with soft light, sepia and dark themes for long reading sessions.

**Formats:** PDF · EPUB · MOBI · AZW3 / AZW · FB2 / FBZ · CBZ

## Features

- **Library**: thumbnail grid or a details list (name, author, format, progress, size, date added, last read). It is sortable and searchable, and you can add files, whole folders, or drag and drop.
- **Categories**: group documents you want to focus on. Drag books onto a category, or right-click a book. A book can be in several categories.
- **Reader**: a sidebar with **Outline**, **Pages** (scrollable, resizable PDF page previews), **Bookmarks** and **Highlights** tabs, plus the document on the right.
- **Drawing (PDF)**: pen, highlighter pen and eraser with colors and widths, plus undo and redo. Drawings show in the page previews.
- **Custom thumbnails**: pick any image, use a PDF page, or keep the automatic cover.
- **Highlights**: eight Zotero-style colors. Click a highlight to recolor it, add a note, copy it or delete it. You can filter by color and copy all highlights as Markdown.
- **Bookmarks**: toggle with `Ctrl/⌘ D` and jump back from the sidebar.
- Remembers your reading position and progress for each book.
- PDF: fit width or fit page, zoom, and an optional page-dimming mode for dark theme.
- Reflowable books: font size, and paginated (two columns on wide windows) or scrolling mode.

### Keyboard

| Key | Action |
| --- | --- |
| `←` / `→`, `PgUp` / `PgDn` | Previous / next page |
| `Ctrl/⌘ +`, `-`, `0` | Zoom (PDF) or font size (ebooks) |
| `Ctrl/⌘ D` | Toggle bookmark |
| `Ctrl/⌘ \` | Toggle sidebar |
| `V` / `P` / `M` / `E` | Select / pen / highlighter / eraser (PDF) |
| `Ctrl/⌘ Z`, `Ctrl/⌘ Shift Z` | Undo / redo annotations |
| `Esc` | Close popup, leave drawing mode, or go back to the library |

## Tech

- [Tauri 2](https://tauri.app): native webview shell, so the installer is a few MB (no bundled Chromium)
- [Svelte 5](https://svelte.dev): compiles to small vanilla JS
- [pdf.js](https://mozilla.github.io/pdf.js/) renders PDFs; [foliate-js](https://github.com/johnfactotum/foliate-js) renders EPUB, MOBI, AZW3, FB2 and CBZ
- **Your data:** imported documents are copied into the app's library folder (`~/Library/Application Support/app.shelfreader.desktop/library` on macOS, `%APPDATA%\app.shelfreader.desktop\library` on Windows, `~/.local/share/app.shelfreader.desktop/library` on Linux). Your original files are never modified or deleted. The library list, highlights, drawings and bookmarks are stored in the app's IndexedDB.

## Development

Prerequisites: Node 18+, and for the desktop app [Rust](https://rustup.rs) plus the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your OS.

```bash
npm install          # also copies pdf.js assets into public/pdfjs
npm run tauri dev    # desktop app with hot reload
npm run tauri build  # installers: .dmg/.app, .msi/.exe, .deb/.AppImage/.rpm
npm run dev          # browser-only mode (files are stored in IndexedDB)
npm run check        # type-check
```

Build each platform's installer on that platform (or in CI, for example with `tauri-apps/tauri-action`).

## Future Update (TO-DO)
- [ ] Add mobile support, especially for tablet.
- [ ] xxxx