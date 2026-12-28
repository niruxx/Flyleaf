# Paper & Ink: Flyleaf's design system

Quiet graphite (or warm paper) surfaces, one muted accent, serif headings and covers as the main
colour on the page. The app has one codebase for phones, tablets and desktops; there is no build step.

## Where things are

| File | What it holds |
| --- | --- |
| `public/css/paper-ink.css` | Tokens, the app shell (sidebar, header, phone navigation) and shared controls |
| `public/css/paper-ink-pages.css` | Page layouts: Home, Library, Content Finder, series, settings and the rest |
| `public/css/paper-ink-reader.css` | Reader bars, the docked settings panel, tiles, page previews |
| `m3.css`, `app.css`, `ambience.css`, `motion.css`, `reader.css`, `expressive.css` | Older base styles the three files build on |
| `reading-room.css` | Reading room pages and the e-ink overrides, which win over everything else |

Styles load in that order: base, then `reading-room.css`, then the three `paper-ink` files.
When you add or rename a file, update `SHELL` in `public/sw.js` and raise its `VERSION`.

## Tokens

- **Colour** – use the roles (`--md-surface`, `--md-on-surface`, `--md-primary`, `--line`, `--active`,
  `--sidebar`), never a fixed colour. Every palette shares the same neutral surfaces and brings its own accent;
  the default accent is `#e7aa9b` on `#17181b`. Text and accent pairs are at least 4.5:1 in every built-in theme.
- **Type** – Inter for the interface (`--font`), Lora for headings and titles (`--heading-font`). Ebook fonts
  are the reader's choice.
- **Shape** – `--shape-md` (8px) for controls, `--shape-xl` (12px) for cards and panels. Hairline borders, not shadows.
- **Space** – `--gutter` is the page's side padding; shelves bleed out by the same amount.
- **Motion** – `--dur-ui` (180ms) for controls. Page transitions are named in `js/transitions.js` (opening a book, entering settings…), run by `js/motion.js` and drawn in `css/motion.css`. Reduced motion and *Disable animations* turn it off.

## Layout

- **1024px and up** – persistent sidebar, which collapses to icons (*Collapse sidebar*, or Settings → Appearance).
- **Below 1024px** – the sidebar becomes a drawer. Phones have a bottom bar: Home, Library, Discover, Downloads, More.
  Accounts without Content Finder get Want to read and Bookmarks instead.
- **Readers** – at 1000px and wider (and 480px tall), settings dock beside the page and the page is laid out in the
  space left. On smaller screens they are a bottom sheet. Pages size themselves to `.stage` with `cqw`/`cqh`,
  so nothing in the readers should use `vw`, `vh` or `innerWidth` for page size.
- Touch targets are at least 44px, 48px in the phone readers.

## Preferences

`textScale`, `density`, `sidebarHidden` and `accentFromArt` are saved with the account (`PREF_DEFAULTS` in
`server/auth.js`). The collapsed sidebar is remembered per device.

## Feature checklist

What the redesign had to keep, and where it lives now. Check these after changing the shell or a reader.

| Area | Kept |
| --- | --- |
| Navigation | Every route in `public/js/main.js`; libraries, collections, shelves, genres; admin and permission-only items; skip link |
| Header | Library search with suggestions and `/`, notifications, light/dark, account menu, What's new |
| Home | Continue reading, save, stats, new chapters, recommendations, recently added, saved shelves; Customize (order, hide, sort, compact) |
| Library | Read-state tabs, sort, status/genre/text filters, A–Z, save as shelf, multi-select, endless loading |
| Content Finder | Sources, find a source, source health, genres, filters, sort, recommendations, details, download, follow, plugins |
| Series | Status, want to read, edit menu, chapter order, grid/list, language filter, spoiler protection, details, related, tracking, downloads |
| Ebooks | Search, read aloud, bookmarks, highlights and notes, look-up, contents, parallel reading, themes, fonts, size, spacing, margins, pages/scroll, 1–2 columns, justify, hyphenation |
| Comics, manga, PDF | Direction, single/double/vertical, four fits, splitting, smart spreads, auto-crop, whitening, filters, background, page gap, auto-scroll, zoom, area highlights |
| All readers | Key binds, tap and swipe, auto-hide, immersive, full screen, next/previous book, end screen, share, download, reading profiles |
| Settings | Every setting. E-ink and Disable animations moved to *Accessibility*; Prompt on download and Data saver to *Downloads* |
| Reading room | Fits tonight, journal, stats and goals, year in review, bookmarks and notes, saved offline |
| Admin | Users, libraries, plugins, metadata, server, backup, duplicates, BookDrop, activity center |

## Checks

- `node --experimental-vm-modules --test tests/*.test.cjs`
- `node tests/mobile-layout-check.cjs` (needs Playwright) and `node tests/mobile-header-check.cjs` (needs a browser with remote debugging)
- After changing UI text: `npm run i18n`
