# Changelog

All notable changes to Shelf Reader are recorded here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/):

- **MAJOR** (`x.0.0`): big overhauls or breaking changes, such as a new storage format that needs migration or a redesigned UI.
- **MINOR** (`0.x.0`): new features that are backwards compatible.
- **PATCH** (`0.0.x`): bug fixes, small tweaks, styling and performance improvements.

The version is kept in sync in `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and the version badge in `README.md`.

## [Unreleased]

## [0.10.1] - 2026-12-25

### Changed
- **README brought up to date:** a version badge, pinch-to-zoom and multi-book actions (Categorize, Remove, Now Reading) in the touch section, and the missing shortcuts: `Ctrl/⌘ Y` for redo, `Space` and `↑`/`↓` for ebook pages, and the library's `Ctrl/⌘ A`, `Delete` and `Esc`.

### Removed
- Housekeeping after a project-wide check: two unused icons, and the `serde`/`serde_json` entries in `Cargo.toml` that the app never used directly (Tauri still brings them in itself). Nothing changes for readers.

## [0.10.0] - 2026-12-24

### Added
- **Now Reading:** a short, focused shelf for the few books you're actually reading right now, so the rest of the library can wait without pulling at you.
  - **Now Reading** sits at the top of the sidebar, with its count. When it has books, the app opens on it.
  - Add or remove a book with **Add to Now Reading** in its menu (right-click, or long-press in selection mode), or with the **Now Reading** button in the selection bar. Several books at once work too.
  - These books carry a small amber target badge on their cover, and a target icon in the details list.
  - The list shows the book you read most recently first.
  - **A gentle limit:** adding a fourth book asks "Keep it short?" first, with an **Add anyway** button. It never blocks you.
  - Backups keep which books are in Now Reading.

## [0.9.0] - 2026-12-23

### Added
- **Reorder categories by dragging:** arrange the category list in the sidebar however you like.
  - **Mouse:** press a category and drag it up or down. A plain click still opens it.
  - **Touch:** hold a category for a moment until it lifts, then drag it. A normal swipe still scrolls the list, and holding and letting go without moving still opens the Rename / Delete menu.
  - The list rearranges live while you drag and scrolls when you reach its top or bottom edge. The new order is saved when you let go and kept in backups.
  - **Move up / Move down** in a category's menu move it one place at a time.

### Changed
- New categories (made by hand, from folders, or from a backup) are added at the bottom of the list. Existing categories keep their current order.

## [0.8.0] - 2026-12-23

### Added
- **Back up library:** the new **Library** button in the sidebar footer (the box icon next to the theme switch) saves the whole library into a new `Shelf Reader backup <date>` folder wherever you choose. Every category becomes a folder holding copies of its books, so the backup is easy to browse without the app. A book in several categories is copied into each one, and books without a category sit at the top. `shelf-reader-backup.json` next to them keeps the categories, reading positions, highlights, bookmarks, drawings and custom covers. Works on desktop, on Android, and in Chromium browsers.
- **Restore from a backup:** pick a backup folder (from the Library menu, or with **Add folder**). The books are imported, and the app offers to restore their categories, positions, highlights, bookmarks, drawings and covers exactly. Books already in the library are matched instead of duplicated, and restoring the same backup twice doesn't double anything.
- **Reset library:** deletes every book with its highlights, bookmarks, drawings, positions and covers, plus all categories. You type `RESET` to confirm. Original files are never touched, and settings such as the theme are kept. On desktop this also empties the app's library folder.

### Fixed
- Importing the same file twice in one go (for example from two folders) no longer adds it twice on desktop.

## [0.7.1] - 2026-12-23

### Changed
- **New README:** a header with the app icon and platform badges, a short "why" section (tiny, calm, yours), features grouped by library, reading, annotating and touch, the three theme palettes as color swatches, and clearer build and data-location sections. No changes to the app itself.

## [0.7.0] - 2026-12-23

### Changed
- **All documents shows only uncategorized books:** once a book is in a category, it leaves **All documents** and lives in its category (or categories) instead. The count next to All documents counts only the uncategorized books. Removing a book from its last category, or deleting the category, brings it back to All documents.
  - A search typed while **All documents** is open still looks through the whole library, so categorized books are easy to find.
  - **Recently read** and **Not started** still show every matching book.
  - When every book is in a category, All documents says so instead of showing an empty page.

## [0.6.0] - 2026-12-23

### Added
- **Add folder on Android:** the library's **Add folder** button now works in the Android app. It opens the system folder picker, finds every supported document in the folder and its subfolders, and offers to sort them into categories named after their folders, as on desktop. Files are read straight from the folder and copied into the app, and the originals are never changed.

### Changed
- **The picked folder's own name becomes a category too:** documents that sit directly in the folder you add (not in a subfolder) now go to a category named after that folder. Adding `Physics/` full of PDFs gives a *Physics* category. Before, only subfolders became categories. This applies on every platform.
- The "Sort into categories?" prompt is worded for folders in general instead of only subfolders.

## [0.5.0] - 2026-12-23

### Added
- **Folders become categories:** when you **Add folder**, each first-level subfolder can become a category holding the documents found under it. The app asks first and lists every category with its document count, marking the ones it will create. Existing categories are reused, matched by name and ignoring case.
  - A leading sort number and underscores are dropped from the folder name, so `01 First Principles` or `01_First_Principles` becomes the category *First Principles*. New categories follow the folders' natural order (`2 …` before `10 …`) in the sidebar.
  - Documents already in the library (skipped as duplicates) are sorted too, so re-adding an organized folder fixes up its categories.
  - Works in the desktop app and in browser mode.

### Changed
- When some files fail to import, the error now appears after the progress overlay closes, and it waits for you before the categories prompt opens (one dialog at a time).

## [0.4.2] - 2026-12-23

### Changed
- **App icon in the new palette:** the open book now sits on a honey-amber tile (`#f6b84e` → `#e08a1f`) with pastel pages and a soft-black bookmark ribbon, instead of the sage-green tile and orange ribbon. This covers every platform: the Android launcher (adaptive and themed icons), Windows, macOS, Linux, the browser favicon and the logo in the library sidebar.

## [0.4.1] - 2026-12-23

### Changed
- **New color palette:** the sage-green accent is replaced by **honey amber**, with soft ink black and pastel paper white, in all three themes.
  - **Light:** warm paper white (`#faf6ee`), near-black text (`#262420`), amber accent (`#f2a93b`).
  - **Sepia:** deeper parchment with an orange-amber accent (`#e8952e`).
  - **Dark:** warm black (`#1a1917`), pastel-white text (`#ede6d8`), golden accent (`#f4b350`).
- Main buttons and selection ticks show dark text on amber instead of white, so they stay readable.
- Accent text and icons (active category, category chips, bookmarks, checkmarks, current page) use a deeper burnt-orange shade that passes a 4.5:1 contrast check on the page background.
- Generated covers for books without a thumbnail use warm honey-to-peach tones instead of random hues.
- Ebook page colors and links follow the new palette.
- The Android window background matches it, so the status and navigation bar areas stay seamless.

## [0.4.0] - 2026-12-23

### Added
- **Selection mode on touch screens:** long-press a book to select it. While selecting, a tap adds or removes a book, and another long-press opens the menu for the whole selection. A selection bar offers **Select all**, **Categorize**, **Remove** and **More**. Select all takes every document in the current view: the open category, Recently read, Not started or All documents, narrowed by the search box. A **Select** button in the library toolbar starts selection mode too, also with a mouse, and the book menu has a **Select** entry.
- **Categorize** opens a list of categories with checkmarks that stay open, so you can add or remove several categories in one go.
- **Pinch to zoom** in PDFs on touch screens. The spot under your fingers stays in place.
- **Back button** (Android, and the browser's Back) closes the topmost thing that is open, in this order: a menu or dialog, the highlight popup, the sidebar or category drawer, selection mode, then the open book. Only after that does it leave the app.

### Changed
- **Touch-sized controls:** on touch screens, toolbar buttons, menu items, inputs, highlight colors and pen options are about 42px, text is a bit larger, and there is no blue flash or "stuck" hover color after a tap.
- **Library on phones and portrait tablets** (narrower than 900px):
  - The categories sidebar is a slide-in drawer, opened with the ☰ button.
  - The toolbar has two rows: title, Select and Add on the first; search, sort and view on the second.
  - Sorting is a single button that opens a menu.
  - The grid always fits at least two columns.
  - The details view shows the title with author, format and progress underneath instead of seven cramped columns.
- **Reader on phones and touch tablets:**
  - The top bar has two rows: back, sidebar, title, bookmark and theme on the first; page, zoom or text size, and tools on the second.
  - The PDF drawing tools hide behind one **Draw** button.
  - The theme switch is a single button that cycles through the themes.
  - On phones the zoom −/+ buttons give way to pinching.
- **Reader sidebar on narrow screens** slides over the page instead of squeezing it, starts closed, and closes after you pick a chapter, page, bookmark or highlight.
- **Menus on phones** open as a bottom sheet.
- PDF pages use more of a phone's width (8px margins instead of 24px).
- Touch hints in the library and reader describe taps and long-presses instead of right-clicks and keyboard shortcuts.

### Fixed
- Zooming far into a PDF on a phone could create canvases too big for its memory. Page canvases are now capped at about 6 megapixels on touch devices (16 on desktop), and the sharpness drops slightly only at very high zoom.

## [0.3.3] - 2026-12-22

### Fixed
- The PDF reader's **Undo/Redo** buttons were hidden on screens narrower than 1100px, which included portrait tablets, where there are no keyboard shortcuts. They now stay visible on touch screens and are only hidden in narrow mouse-driven windows.

## [0.3.2] - 2026-12-22

### Changed
- **New app icon:** a refined open book on a soft sage gradient, with page thickness, faint text lines and an orange bookmark ribbon. It is used on Windows, macOS and Linux, as the browser favicon and as the logo in the library sidebar.
- **Android:** the launcher showed Tauri's default logo. It now shows the app's own icon as a proper adaptive icon, so it fills Samsung's rounded square and any other launcher shape, plus a monochrome version for Android 13+ themed icons.
- Icon sources live in `app-icon/` (SVG). Run `npm run icons` to regenerate every platform's icons from them.
- **Android:** the app explicitly supports portrait and landscape in all four directions (`screenOrientation="fullUser"`), following the system's auto-rotate setting. An open book stays open while the screen rotates.

## [0.3.1] - 2026-12-22

### Fixed
- **Highlighting on touch screens:** selecting text with a long-press (or dragging the selection handles) now opens the highlight popup in both the PDF and the ebook reader. Touch selections end in `pointercancel`, so the readers now also watch `selectionchange` for touch and pen input. Mouse behavior is unchanged.
- On touch screens the highlight popup opens below the selection, so it no longer sits under the system's Copy/Share bar.
- **Android Back button** now closes the open book and returns to the library (saving the reading position) instead of closing the app. In the browser version, the browser's Back button does the same.
- The library toolbar wraps onto a second line in narrow windows and on portrait tablets, so the **Add files** button and the view switches are never cut off.

## [0.3.0] - 2026-12-22

### Added
- **Android app** (tested build target: arm64 tablets and phones, Android 7+). Build it on Windows with `npm run android:build` (see `scripts/build-android.ps1`); the APK is signed with the key in `android-signing/` (gitignored).
- On Android, books are picked with the system file picker and stored in the app's own database, as in the browser version. Links in books open in the system browser.
- The app keeps clear of Android's status bar, navigation bar, camera cutout and on-screen keyboard, and the bar areas use the app's background color.

### Changed
- The importer now refuses unsupported file types with a clear reason instead of trying to open them.
- On touch screens, the delete buttons in the reader's bookmark and highlight lists stay visible (there is no hover to reveal them).
- Desktop-only actions (Add folder, drag and drop, Show original file, Open library folder) are hidden on Android, and hints say "long-press" instead of "right-click".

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
