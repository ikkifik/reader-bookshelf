<div align="center">

<img src="app-icon/icon.svg" alt="Shelf Reader icon" width="112" height="112" />

# Shelf Reader

**A calm, tiny reader for your PDFs and ebooks.**<br />
Warm colors for long reading sessions. Your books stay on your device.

![Windows](https://img.shields.io/badge/Windows-f2a93b?style=flat-square&logo=windows&logoColor=262420&labelColor=faf6ee)
![macOS](https://img.shields.io/badge/macOS-f2a93b?style=flat-square&logo=apple&logoColor=262420&labelColor=faf6ee)
![Linux](https://img.shields.io/badge/Linux-f2a93b?style=flat-square&logo=linux&logoColor=262420&labelColor=faf6ee)
![Android](https://img.shields.io/badge/Android-f2a93b?style=flat-square&logo=android&logoColor=262420&labelColor=faf6ee)
<br />
![Tauri 2](https://img.shields.io/badge/Tauri-2-262420?style=flat-square&logo=tauri&logoColor=f2a93b)
![Svelte 5](https://img.shields.io/badge/Svelte-5-262420?style=flat-square&logo=svelte&logoColor=f2a93b)
![Installer size](https://img.shields.io/badge/Windows_installer-~4.5_MB-262420?style=flat-square)
[![Version 0.10.1](https://img.shields.io/badge/version-0.10.1-f2a93b?style=flat-square&labelColor=262420)](CHANGELOG.md)

**PDF** · **EPUB** · **MOBI** · **AZW3 / AZW** · **FB2 / FBZ** · **CBZ**

[Features](#features) · [Themes](#easy-on-the-eyes) · [Keyboard](#keyboard) · [Build it](#build-it-yourself) · [Your data](#your-data)

</div>

---

## Why Shelf Reader?

<table>
<tr>
<td width="33%" valign="top">

### 🪶 Tiny
Uses the system's own webview instead of bundling a browser. The Windows installer is about **4.5 MB** and the Android APK about **9 MB**.

</td>
<td width="33%" valign="top">

### 🍯 Calm
Honey-amber accents on warm paper, parchment or soft black. No harsh pure white, no glaring blue. Built for reading for hours.

</td>
<td width="33%" valign="top">

### 🔒 Yours
No account, no cloud. Books, highlights and drawings stay on your device, and your original files are never changed.

</td>
</tr>
</table>

## Features

### 📚 A library that sorts itself
- **Thumbnail grid or details list**, sortable by name, author, format, progress, size, date added or last read, with instant search.
- **Add files, whole folders, or drag and drop** them onto the window.
- **Folders become categories.** Add a folder and each subfolder turns into a category: `01 First Principles/` becomes *First Principles*. Books sitting directly in the folder get a category named after it. This works on desktop, Android and in the browser.
- **Now Reading keeps you focused.** Put the two or three books you're actually reading on a short shelf at the top of the sidebar, marked with a small amber target. The app opens there, so the rest of your library waits quietly instead of pulling at you. It gently asks before the list grows past three.
- **All documents is your inbox.** It lists only the books you haven't put in a category yet, so the shelf stays tidy. Searching from there still covers the whole library.
- A book can live in several categories. Drag it onto one, right-click it, or long-press it on a touch screen.
- **Your order, your way.** Drag categories up and down the sidebar to arrange them (on a touch screen, hold one for a moment, then drag).
- **Back up, restore and reset.** The Library menu (the box icon at the bottom of the sidebar) saves your whole library as a plain folder, with **one folder per category** plus a small file that keeps your highlights, bookmarks, drawings, reading positions and covers. Restore by picking that folder, or start over with **Reset library**.
- **Custom covers:** pick any image, use a page of the PDF, or keep the automatic cover.

### 📖 Reading
- A sidebar with **Outline**, **Pages** (scrollable, resizable PDF page previews), **Bookmarks** and **Highlights**.
- **PDF:** fit width or fit page, zoom, and an optional page-dimming mode for the dark theme.
- **Ebooks:** adjustable font size, and paginated (two columns on wide windows) or scrolling layout.
- Remembers where you stopped in every book, and shows your progress in the library.

### ✍️ Annotating
- **Highlights** in eight Zotero-style colors. Tap one to recolor it, add a note, copy it or delete it. Filter by color, or copy them all as Markdown.
- **Draw on PDFs** with a pen, a highlighter pen and an eraser, in several colors and widths, with undo and redo. Your drawings also show in the page previews.
- **Bookmarks** with one shortcut (`Ctrl/⌘ D`), listed in the sidebar so you can jump straight back.

### 📱 Made for touch too
- On phones and tablets, menus open as bottom sheets and the sidebars slide in as drawers.
- **Long-press** to select books, then **Categorize**, **Remove** or add them to **Now Reading** all at once.
- **Pinch to zoom** in PDFs, and use the Android **Back** button to close whatever is open.
- Follows your screen rotation, and keeps clear of the status bar, camera cutout and keyboard.

## Easy on the eyes

Three themes, one honey-amber accent:

| Theme | Page | Text | Accent |
| --- | --- | --- | --- |
| ☀️ **Light** | ![#faf6ee](https://img.shields.io/badge/%23faf6ee-faf6ee?style=flat-square) | ![#262420](https://img.shields.io/badge/%23262420-262420?style=flat-square) | ![#f2a93b](https://img.shields.io/badge/%23f2a93b-f2a93b?style=flat-square) |
| 📜 **Sepia** | ![#f3e8d2](https://img.shields.io/badge/%23f3e8d2-f3e8d2?style=flat-square) | ![#3e3325](https://img.shields.io/badge/%233e3325-3e3325?style=flat-square) | ![#e8952e](https://img.shields.io/badge/%23e8952e-e8952e?style=flat-square) |
| 🌙 **Dark** | ![#1a1917](https://img.shields.io/badge/%231a1917-1a1917?style=flat-square) | ![#ede6d8](https://img.shields.io/badge/%23ede6d8-ede6d8?style=flat-square) | ![#f4b350](https://img.shields.io/badge/%23f4b350-f4b350?style=flat-square) |

Ebook pages follow the theme you pick. PDFs keep their own colors, with an optional dimming mode for night reading.

## Keyboard

| Key | Action |
| --- | --- |
| `←` / `→`, `PgUp` / `PgDn` | Previous / next page |
| `Space` | Next page (ebooks) |
| `↑` / `↓` | Previous / next page (ebooks in page layout) |
| `Ctrl/⌘ +`, `-`, `0` | Zoom (PDF) or font size (ebooks) |
| `Ctrl/⌘ D` | Toggle bookmark |
| `Ctrl/⌘ \` | Toggle sidebar |
| `V` / `P` / `M` / `E` | Select / pen / highlighter / eraser (PDF) |
| `Ctrl/⌘ Z`, `Ctrl/⌘ Shift Z` or `Ctrl/⌘ Y` | Undo / redo annotations |
| `Esc` | Close a popup, leave drawing mode, or go back to the library |

In the library, `Ctrl/⌘ A` selects every book in view, `Delete` removes the selected books, and `Esc` ends the selection.

## Build it yourself

You need **Node 18+**. For the desktop app, you also need [Rust](https://rustup.rs) and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your OS.

```bash
npm install          # also copies the pdf.js assets into public/pdfjs
npm run tauri dev    # desktop app with hot reload
npm run tauri build  # installers: .msi/.exe, .dmg/.app, .deb/.AppImage/.rpm
npm run dev          # browser-only mode at http://localhost:1420, no Rust needed
npm run check        # type check
```

Build each platform's installer on that platform, or in CI (for example with `tauri-apps/tauri-action`).

**Android:** `npm run android:build` makes an arm64 APK on Windows. It needs Java 17 and the Android SDK and NDK; [CLAUDE.md](CLAUDE.md) describes the setup. Without a signing key in `android-signing/`, the APK is built unsigned.

## Your data

- **Desktop:** imported documents are copied into the app's own library folder, so moving or deleting the originals doesn't break your shelf:
  - Windows: `%APPDATA%\app.shelfreader.desktop\library`
  - macOS: `~/Library/Application Support/app.shelfreader.desktop/library`
  - Linux: `~/.local/share/app.shelfreader.desktop/library`
- **Android and browser:** documents are stored inside the app.
- The library list, categories, highlights, drawings and bookmarks live in the app's local database (IndexedDB).
- Your original files are only read, never modified or deleted.

## Built with

- [**Tauri 2**](https://tauri.app): a small Rust shell around the system webview
- [**Svelte 5**](https://svelte.dev): compiles to small, plain JavaScript
- [**pdf.js**](https://mozilla.github.io/pdf.js/) renders PDFs
- [**foliate-js**](https://github.com/johnfactotum/foliate-js) renders EPUB, MOBI, AZW3, FB2 and CBZ

See [CHANGELOG.md](CHANGELOG.md) for what's new in each version.
