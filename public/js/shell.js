// App chrome: top app bar with centred search, navigation drawer, bottom navigation.

import { api, can } from './api.js';
import { session, navigate, onRoute, isAdmin, previousPath } from './router.js';
import { h, icon, iconButton, menu, cover, fillAvatar, timeAgo, store } from './ui.js';
import { prefs, setPref, setTheme } from './prefs.js';
import { isDark, themeState } from './theme.js';
import { themeReveal, reshape, leave } from './motion.js';
import { offlineSupported } from './offline.js';
import { t } from './i18n.js';

let drawerData = { libraries: [], collections: [], genres: [], filters: [] };
let showAllGenres = false;
let drawerTrigger;

function setDrawer(open, { trigger, restoreFocus = true } = {}) {
  const drawer = document.querySelector('.drawer');
  const modal = matchMedia('(max-width: 1023px)').matches;
  const expanded = modal && open;
  const wasOpen = document.body.classList.contains('drawer-open') || Boolean(drawerTrigger);
  document.body.classList.toggle('drawer-open', expanded);
  for (const control of document.querySelectorAll('.menu-toggle, .mobile-menu-toggle')) control.setAttribute('aria-expanded', String(expanded));
  for (const el of document.querySelectorAll('.app-bar, .bottom-nav, #view, .skip-link')) el.inert = expanded;
  drawer.inert = modal && !expanded;
  if (expanded && trigger) {
    drawerTrigger = trigger;
    (drawer.querySelector('[aria-current="page"]') || drawer.querySelector('.drawer-close'))?.focus();
  } else if (!expanded && wasOpen) {
    if (restoreFocus && drawerTrigger?.getClientRects().length) drawerTrigger.focus();
    drawerTrigger = null;
  }
}

/** `again`: the language changed – redraw the shell's text without adding listeners twice. */
export function initShell({ again = false } = {}) {
  translateStatic();
  if (again) {
    buildSearch(document.querySelector('.app-search'));
    if (session.user) refreshShell();
    return;
  }
  for (const control of document.querySelectorAll('.menu-toggle, .mobile-menu-toggle')) {
    control.addEventListener('click', () => {
      closeNotes();
      setDrawer(true, { trigger: control });
    });
  }
  document.querySelector('.scrim').addEventListener('click', () => setDrawer(false));
  document.querySelector('.drawer').addEventListener('click', (event) => {
    const link = event.target.closest('a[data-to]');
    if (drawerTrigger && link?.hash === (location.hash || '#/')) setDrawer(false);
  });
  document.querySelector('.nav-back')?.addEventListener('click', goBack);
  const drawerMedia = matchMedia('(max-width: 1023px)');
  drawerMedia.addEventListener('change', () => setDrawer(false));
  setDrawer(false);
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setDrawer(false);
    if (e.key === 'Tab' && document.body.classList.contains('drawer-open')) {
      const items = [...document.querySelector('.drawer').querySelectorAll('a[href], button:not([disabled]), summary')].filter((item) => item.getClientRects().length);
      const first = items[0], last = items.at(-1);
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    }
  });
  addEventListener('scroll', () => document.body.classList.toggle('scrolled', scrollY > 4), { passive: true });

  document.querySelector('.skip-link')?.addEventListener('click', (event) => {
    event.preventDefault();
    document.getElementById('view').focus();
  });
  buildSearch(document.querySelector('.app-search'));
  onRoute(({ r, full }) => {
    const fromDrawer = Boolean(drawerTrigger);
    setDrawer(false, { restoreFocus: false });
    if (r.bare) return;
    if (fromDrawer) document.getElementById('view').focus({ preventScroll: true });
    highlight(full);
    // New genres, libraries and collections show up without a reload (after scans,
    // metadata edits, uploads…): re-check on navigation, at most every 10 seconds.
    if (Date.now() - lastDrawerCheck > 10_000) refreshDrawer();
    closeNotes();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    refreshDrawer();
    refreshBell();
  });
  setInterval(() => document.visibilityState === 'visible' && refreshDrawer(), 60_000);
}

/** Text that's in index.html rather than built here: the phone's bottom bar and tooltips. */
function translateStatic() {
  const skip = document.querySelector('.skip-link');
  if (skip) skip.textContent = t('Skip to content');
  buildBottomNav();
  for (const attr of ['aria-label', 'title']) document.querySelector('.nav-back')?.setAttribute(attr, t('Back'));
  document.querySelector('.menu-toggle')?.setAttribute('aria-label', t('Open navigation'));
  document.querySelector('.menu-toggle')?.setAttribute('title', t('Menu'));
  document.querySelector('.drawer')?.setAttribute('aria-label', t('Library navigation'));
  document.querySelector('.brand')?.setAttribute('aria-label', t('Flyleaf home'));
}

/** The phone's bottom bar. Accounts without Content Finder get their own shelves in its place. */
function buildBottomNav() {
  const nav = document.querySelector('.bottom-nav');
  if (!nav) return;
  const finder = !session.user || can(session.user, 'contentFinder');
  const items = [
    ['home', '/', 'home', t('Home')],
    ['library', '/library', 'local_library', t('Library')],
    ...(finder
      ? [['finder', '/finder', 'explore', t('Discover')], ['downloads', '/finder/downloads', 'download', t('Downloads')]]
      : [['want', '/want-to-read', 'bookmark', t('Want to read')], ['bookmarks', '/bookmarks', 'bookmarks', t('Bookmarks')]]),
  ];
  const more = nav.querySelector('.mobile-menu-toggle');
  for (const a of nav.querySelectorAll('a')) a.remove();
  more.before(...items.map(([key, to, ic, label]) => h('a', { href: `#${to}`, dataset: { nav: key } }, h('span.pill.state', icon(ic)), h('span.nav-label', label))));
  more.lastChild.replaceWith(h('span.nav-label', t('More')));
}

// Pages reached from a tab: phones show a back arrow for them instead of the logo.
const TOP_LEVEL = ['/', '/library', '/finder', '/finder/downloads', '/want-to-read', '/bookmarks', '/settings', '/search'];
function parentPath(path) {
  const root = path.split('/')[1];
  return { settings: '/settings', finder: '/finder', collection: '/collections', 'reading-list': '/reading-lists', stats: path === '/stats' ? '/' : '/stats', admin: '/settings', series: '/library', genre: '/library', person: '/library', tag: '/library', shelf: '/library', library: '/library' }[root] || '/';
}
function goBack() {
  const here = (location.hash.replace(/^#/, '') || '/').split('?')[0];
  const before = previousPath();
  // Return to the page you came from, unless that was the reader or there is none.
  if (before && !before.startsWith('/read/') && before !== here && history.length > 1) history.back();
  else navigate(parentPath(here));
}

/** Icon-only sidebar on desktop. Remembered per device, like the window size it depends on. */
export const sidebarRail = () => document.documentElement.dataset.sidebar === 'rail';
export function setSidebarRail(on, after) {
  store.set('sidebar', on ? 'rail' : null);
  reshape(() => {
    if (on) document.documentElement.dataset.sidebar = 'rail';
    else delete document.documentElement.dataset.sidebar;
    buildDrawer();
    after?.();
  });
}

/** Optional sidebar groups, in order: Settings → Appearance can hide them. */
export const SIDEBAR_GROUPS = [
  ['libraries', () => t('Libraries')], ['collections', () => t('Collections')], ['shelves', () => t('Shelves')],
  ['reading', () => t('Reading')], ['discover', () => t('Discover')], ['genres', () => t('Genres')],
];
export const hiddenSidebarGroups = () => (Array.isArray(prefs().sidebarHidden) ? prefs().sidebarHidden : []);
export function hideSidebarGroup(id, hidden) {
  const rest = hiddenSidebarGroups().filter((x) => x !== id);
  setPref('sidebarHidden', hidden ? [...rest, id] : rest);
  buildDrawer();
}

let lastDrawerCheck = 0;
/** Reload the drawer's libraries, collections and genres; redraw only if something changed. */
export async function refreshDrawer() {
  if (!session.user) return;
  lastDrawerCheck = Date.now();
  try {
    const [libraries, collections, genres, filters] = await Promise.all([api.libraries(), api.collections(), api.genres(), api.smartFilters().catch(() => [])]);
    const next = { libraries, collections, genres, filters };
    if (JSON.stringify(next) === JSON.stringify(drawerData)) return;
    drawerData = next;
    buildDrawer();
    highlight(location.hash.replace(/^#/, '') || '/');
  } catch {}
}

/** Redraw the top-bar account button (e.g. after changing the profile picture). */
export function refreshAvatarInShell() {
  buildEnd(document.querySelector('.app-bar .end'));
}

/** Rebuild account-dependent chrome (after sign-in, or when libraries/collections change). */
export async function refreshShell() {
  if (!session.user) return;
  buildBottomNav();
  buildEnd(document.querySelector('.app-bar .end'));
  lastDrawerCheck = Date.now();
  try {
    const [libraries, collections, genres, filters] = await Promise.all([api.libraries(), api.collections(), api.genres(), api.smartFilters().catch(() => [])]);
    drawerData = { libraries, collections, genres, filters };
  } catch {}
  buildDrawer();
  highlight(location.hash.replace(/^#/, '') || '/');
}

// ---------------------------------------------------------------------------
// Top bar actions

function buildEnd(end) {
  const u = session.user;
  const toggle = iconButton(isDark() ? 'light_mode' : 'dark_mode', t('Toggle dark mode'), (e) => {
    // The new theme spreads out in a circle from the button.
    themeReveal(e, () => {
      setTheme({ mode: isDark() ? 'light' : 'dark' });
      toggle.querySelector('.icon').textContent = isDark() ? 'light_mode' : 'dark_mode';
    });
  });
  const avatar = fillAvatar(h('button.avatar', { type: 'button', title: u.displayName, 'aria-label': t('Account menu') }), u);
  avatar.addEventListener('click', () => {
    const mode = themeState().mode;
    menu(avatar, [
      { header: `${u.displayName} · ${u.role === 'admin' ? t('Admin') : t('Guest')}` },
      { label: t('Account settings'), icon: 'manage_accounts', onClick: () => navigate('/settings/account') },
      { label: t('Reading stats'), icon: 'insights', onClick: () => navigate('/stats') },
      { label: t('What’s new'), icon: 'campaign', onClick: () => navigate('/whats-new') },
      '-',
      { label: t('Light'), icon: 'light_mode', checked: mode === 'light', onClick: () => setTheme({ mode: 'light' }) },
      { label: t('Dark'), icon: 'dark_mode', checked: mode === 'dark', onClick: () => setTheme({ mode: 'dark' }) },
      { label: t('System'), icon: 'contrast', checked: mode === 'system', onClick: () => setTheme({ mode: 'system' }) },
      '-',
      { label: t('Sign out'), icon: 'logout', onClick: signOut },
    ]);
  });
  // Phones: the search field opens over the bar from this button.
  const find = iconButton('search', t('Search'), () => {
    const host = document.querySelector('.app-search');
    host.classList.add('expanded');
    host.querySelector('input').focus();
  }, 'search-open');
  toggle.classList.add('theme-toggle');
  end.replaceChildren(find, bellButton(), toggle, avatar);
  refreshBell();
}

// ---------------------------------------------------------------------------
// Notifications bell

let bell = null;
let bellTimer = null;
let notePanel = null;

function bellButton() {
  bell = h('button.icon-btn.state.bell', { type: 'button', title: t('Notifications'), 'aria-label': t('Notifications'), 'aria-haspopup': 'dialog', onclick: () => (notePanel ? closeNotes() : openNotes()) },
    icon('notifications'), h('span.bell-badge', { hidden: true }));
  return bell;
}

/** Update the unread count on the bell. Polled once a minute while the app is visible. */
export async function refreshBell() {
  clearTimeout(bellTimer);
  if (!session.user || !bell) return;
  bellTimer = setTimeout(() => document.visibilityState === 'visible' ? refreshBell() : (bellTimer = setTimeout(refreshBell, 60_000)), 60_000);
  let r;
  try {
    r = await api.unreadNotifications();
  } catch {
    return;
  }
  setBadge(r.unread);
}

function setBadge(n) {
  if (!bell) return;
  const badge = bell.querySelector('.bell-badge');
  const was = Number(badge.textContent || 0);
  badge.hidden = !n;
  badge.textContent = n > 99 ? '99+' : String(n);
  bell.setAttribute('aria-label', n ? t('Notifications, {n} unread', { n }) : t('Notifications'));
  bell.querySelector('.icon').textContent = n ? 'notifications_active' : 'notifications';
  // A little ring when something new arrives.
  if (n > was) {
    bell.classList.remove('ringing');
    void bell.offsetWidth;
    bell.classList.add('ringing');
  }
}

const NOTE_ICON = { newChapters: 'auto_stories', downloads: 'download_done', downloadFailed: 'error', newBooks: 'library_add', admin: 'admin_panel_settings', security: 'gpp_maybe' };

async function openNotes() {
  const list = h('div.note-list', h('div.note-empty', h('div.spinner')));
  const markAll = h('button.btn.text.state', { type: 'button', onclick: async () => {
    setBadge((await api.readNotifications()).unread);
    for (const n of list.querySelectorAll('.note.unread')) n.classList.remove('unread');
  } }, t('Mark all read'));
  const clearAll = iconButton('delete_sweep', t('Clear all'), async () => {
    await api.clearNotifications();
    setBadge(0);
    draw([]);
  });
  notePanel = h('div.note-panel', { role: 'dialog', 'aria-label': t('Notifications') },
    h('div.note-head', h('h2.title-medium', t('Notifications')), markAll, clearAll),
    list,
    h('a.note-foot.state', { href: '#/settings/notifications', onclick: closeNotes }, icon('tune'), t('Notification settings')));
  document.body.append(notePanel);
  bell.classList.add('selected');
  setTimeout(() => {
    addEventListener('pointerdown', outside, true);
    addEventListener('keydown', escape);
  });

  function draw(items) {
    list.replaceChildren(...(items.length ? items.map((n) => {
      const el = h(`a.note.state${n.read ? '' : '.unread'}`, {
        href: n.url ? n.url.replace(/^\/(?=#)/, '') : '#/',
        onclick: () => {
          if (!n.read) api.readNotifications([n.id]).then((r) => setBadge(r.unread)).catch(() => {});
          closeNotes();
        },
      },
      n.image ? h('span.note-art', { style: { backgroundImage: `url("${n.image}")` } }) : h('span.note-icon', icon(NOTE_ICON[n.kind] || 'notifications')),
      h('div.note-text', h('div.note-title', n.title), n.body && h('div.note-body', n.body), h('div.note-time', timeAgo(n.createdAt))),
      !n.read && h('span.note-dot'));
      return el;
    }) : [h('div.note-empty', icon('notifications_off'), h('div.title-small', t('You’re all caught up')), h('div.body-small', t('New chapters, finished downloads and other news show up here.')))]));
  }
  try {
    const r = await api.notifications(60);
    draw(r.items);
    setBadge(r.unread);
  } catch (e) {
    list.replaceChildren(h('div.note-empty', icon('cloud_off'), h('div.body-small', e.message)));
  }
}

function outside(e) {
  if (notePanel && !notePanel.contains(e.target) && !bell.contains(e.target)) closeNotes();
}
function escape(e) {
  if (e.key === 'Escape') closeNotes();
}
function closeNotes() {
  removeEventListener('pointerdown', outside, true);
  removeEventListener('keydown', escape);
  bell?.classList.remove('selected');
  const p = notePanel;
  notePanel = null;
  if (!p) return;
  p.classList.add('closing');
  setTimeout(() => p.remove(), 160);
}

export async function signOut() {
  await api.logout().catch(() => {});
  session.user = null;
  import('./offline.js').then(({ rememberUser }) => rememberUser(null));
  navigate('/login', { replace: true });
}

// ---------------------------------------------------------------------------
// Search with live suggestions

function buildSearch(host) {
  const input = h('input', { type: 'search', placeholder: t('Search your library'), 'aria-label': t('Search'), autocomplete: 'off', enterkeyhint: 'search' });
  const clear = iconButton('close', t('Clear search'), () => {
    input.value = '';
    close();
    input.focus();
  });
  clear.hidden = true;
  const kbd = h('kbd', '/');
  const bar = h('div.search-bar', icon('search'), input, kbd, clear);
  const collapse = iconButton('arrow_back', t('Close'), () => {
    close();
    host.classList.remove('expanded');
    document.querySelector('.search-open')?.focus();
  }, 'search-collapse');
  bar.prepend(collapse);
  host.replaceChildren(bar);

  let panel = null;
  let items = [];
  let active = -1;
  let timer;
  let req = 0;

  function close() {
    const closing = panel;
    panel = null;
    if (closing) {
      closing.inert = true;
      leave(closing, () => closing.remove());
    }
    host.classList.remove('open');
    active = -1;
  }
  function go(to) {
    close();
    host.classList.remove('expanded');
    input.blur();
    navigate(to);
  }

  async function suggest() {
    const term = input.value.trim();
    clear.hidden = !term;
    kbd.hidden = Boolean(term);
    if (!term) return close();
    const id = ++req;
    let r;
    try {
      r = await api.search(term, 6);
    } catch {
      return;
    }
    if (id !== req) return;
    items = [];
    const groups = [];
    const add = (label, rows) => rows.length && groups.push(h('div.group-label', label), ...rows);
    add(t('Series'), r.series.map((s) => item(cover(s, { showProgress: false }), s.name, [s.authors.join(', '), s.libraryName].filter(Boolean).join(' · '), `/series/${s.id}`)));
    add(t('Books'), r.books.map((b) => item(cover(b, { showProgress: false }), b.label, b.series || b.author || '', `/read/${b.id}`)));
    add(t('People'), r.people.map((p) => item(null, p, t('Creator'), `/person/${encodeURIComponent(p)}`, 'person')));
    add(t('Genres'), r.genres.map((g) => item(null, g, t('Genre'), `/genre/${encodeURIComponent(g)}`, 'sell')));
    add(t('Collections'), r.collections.map((c) => item(null, c.name, t('Collection'), `/collection/${c.id}`, 'collections_bookmark')));
    const all = item(null, t('Search for “{term}”', { term }), t('See all results'), `/search?q=${encodeURIComponent(term)}`, 'search');
    if (!panel) {
      panel = h('div.search-panel', { role: 'listbox' });
      host.append(panel);
      host.classList.add('open');
    }
    panel.replaceChildren(...groups, h('hr.divider', { style: { margin: '6px 0' } }), all);
    active = -1;
  }

  function item(thumb, title, sub, to, ic) {
    const el = h('button.list-item.state', { type: 'button', role: 'option', onclick: () => go(to) },
      thumb ? h('div.thumb', thumb) : icon(ic || 'search'),
      h('div.text', h('div.headline', { style: { fontSize: '15px' } }, title), sub && h('div.supporting', { style: { fontSize: '13px' } }, sub)),
    );
    el.dataset.to = to;
    items.push(el);
    return el;
  }

  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(suggest, 180);
  });
  input.addEventListener('focus', () => input.value.trim() && suggest());
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!items.length) return;
      e.preventDefault();
      items[active]?.classList.remove('active');
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[active].classList.add('active');
      items[active].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const term = input.value.trim();
      if (active >= 0 && items[active]) go(items[active].dataset.to);
      else if (term) go(`/search?q=${encodeURIComponent(term)}`);
    } else if (e.key === 'Escape') {
      close();
      host.classList.remove('expanded');
      input.blur();
    }
  });
  document.addEventListener('pointerdown', (e) => {
    if (host.contains(e.target)) return;
    if (panel) close();
    if (!input.value) host.classList.remove('expanded');
  });
  // "/" focuses search from anywhere.
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !e.target.closest('input, textarea, select, [contenteditable]') && !document.body.matches('.bare, .drawer-open')) {
      e.preventDefault();
      input.focus();
    }
  });
}

// ---------------------------------------------------------------------------
// Drawer

const GENRE_LIMIT = 8;
const COLLECTION_LIMIT = 5;
let showAllCollections = false;
const KIND_ICON = { books: 'menu_book', manga: 'auto_stories', comics: 'photo_library' };

function navItem(to, ic, label, count, extra = {}) {
  return h('a.nav-item', { href: `#${to}`, dataset: { to }, title: sidebarRail() ? label : null, ...extra }, ic ? icon(ic) : h('span.dot'), h('span.label', label), count != null && h('span.count', String(count)));
}

const drawerGroups = new Map();
function buildDrawer() {
  const d = drawerData;
  const drawer = document.querySelector('.drawer');
  const active = drawer.contains(document.activeElement) ? document.activeElement : null;
  const scrollTop = drawer.querySelector('.drawer-scroll')?.scrollTop || 0;
  const hue = (s) => [...String(s).toLowerCase()].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
  const mine = d.libraries.filter((l) => l.own);
  const shared = d.libraries.filter((l) => !l.personal);
  const rail = sidebarRail();
  const hidden = hiddenSidebarGroups();
  // The icon rail has no headings to open a group from, so everything in it is shown.
  const group = (id, label, children, open = true) => {
    if (hidden.includes(id)) return null;
    const detail = h('details.drawer-group', { open: rail || (drawerGroups.get(id) ?? open), dataset: { group: id } },
      h('summary', h('span', label), icon('expand_more')),
      h('div.drawer-group-items', children.flat(Infinity).filter(Boolean)));
    detail.addEventListener('toggle', () => sidebarRail() || drawerGroups.set(id, detail.open));
    return detail;
  };
  const newCollection = h('button.nav-item.state', { type: 'button', onclick: async () => {
    const { newCollection } = await import('./components/actions.js');
    const id = await newCollection();
    if (id) navigate(`/collection/${id}`);
  } }, icon('add'), h('span.label', t('New collection')));
  const discovery = [
    can(session.user, 'contentFinder') && navItem('/finder', 'explore', t('Content Finder')),
    can(session.user, 'contentFinder') && navItem('/finder/following', 'group', t('Following')),
    can(session.user, 'contentFinder') && navItem('/finder/downloads', 'download', t('Downloads')),
    can(session.user, 'upload') && navItem('/upload', 'upload', t('Upload')),
    isAdmin() && navItem('/admin/book-drop', 'move_to_inbox', t('BookDrop')),
  ].filter(Boolean);
  drawer.replaceChildren(
    h('div.drawer-mobile-head', h('span', t('Menu')), iconButton('close', t('Close'), () => setDrawer(false), 'drawer-close')),
    h('div.drawer-scroll',
      h('div.drawer-primary',
        navItem('/', 'home', t('Home')),
        navItem('/library', 'local_library', t('Library')),
        navItem('/want-to-read', 'bookmark', t('Want to read')),
        navItem('/bookmarks', 'sticky_note_2', t('Bookmarks & notes'))),
      (mine.length + shared.length > 0) && group('libraries', t('Libraries'), [
        mine.length > 0 && h('div.drawer-sublabel', t('My libraries')),
        mine.map((l) => navItem(`/library/${l.id}`, KIND_ICON[l.kind], l.name, l.seriesCount)),
        mine.length > 0 && shared.length > 0 && h('div.drawer-sublabel', t('Shared libraries')),
        shared.map((l) => navItem(`/library/${l.id}`, KIND_ICON[l.kind], l.name, l.seriesCount)),
      ]),
      group('collections', t('Collections'), [
        navItem('/collections', 'grid_view', t('Collections')),
        navItem('/reading-lists', 'format_list_numbered', t('Reading lists')),
        (showAllCollections ? d.collections : d.collections.slice(0, COLLECTION_LIMIT)).map((c) => navItem(`/collection/${c.id}`, c.promoted ? 'public' : 'collections_bookmark', c.name, c.count)),
        d.collections.length > COLLECTION_LIMIT && h('button.nav-item.more-toggle', { type: 'button', onclick: () => {
          showAllCollections = !showAllCollections;
          buildDrawer();
        } }, icon(showAllCollections ? 'expand_less' : 'expand_more'), h('span.label', showAllCollections ? t('Show fewer') : t('Show all {n} collections', { n: d.collections.length }))),
        newCollection,
      ]),
      d.filters.some((f) => f.inDrawer) && group('shelves', t('Shelves'), d.filters.filter((f) => f.inDrawer).map((f) => navItem(`/shelf/${f.id}`, 'filter_alt', f.name))),
      group('reading', t('Reading'), [
        navItem('/tonight', 'bedtime', t('Fits tonight')),
        navItem('/journal', 'edit_note', t('Reading journal')),
        navItem('/stats', 'insights', t('Reading stats')),
        offlineSupported() && navItem('/offline', 'offline_pin', t('Saved offline')),
      ]),
      discovery.length > 0 && group('discover', t('Discover'), discovery),
      d.genres.length > 0 && group('genres', t('Genres'), [
        (showAllGenres ? d.genres : d.genres.slice(0, GENRE_LIMIT)).map((g) => navItem(`/genre/${encodeURIComponent(g.name)}`, null, g.name, g.count, { style: { '--dot': `oklch(0.7 0.13 ${hue(g.name)})` } })),
        d.genres.length > GENRE_LIMIT && h('button.nav-item.more-toggle', { type: 'button', onclick: () => {
          showAllGenres = !showAllGenres;
          buildDrawer();
        } }, icon(showAllGenres ? 'expand_less' : 'expand_more'), h('span.label', showAllGenres ? t('Show fewer') : t('Show all {n} genres', { n: d.genres.length }))),
      ], false)),
    h('div.drawer-footer',
      navItem('/activity', 'pending_actions', t('Activity center')),
      navItem('/settings', 'settings', t('Settings')),
      isAdmin() && navItem('/settings/libraries', 'layers', t('Manage libraries')),
      !isAdmin() && session.user?.homeDir && navItem('/settings/mylibs', 'folder_special', t('My libraries')),
      h('button.nav-item.rail-toggle', { type: 'button', title: rail ? t('Expand sidebar') : null, onclick: () => {
        setSidebarRail(!sidebarRail(), () => document.querySelector('.rail-toggle')?.focus());
      } }, icon(rail ? 'left_panel_open' : 'left_panel_close'), h('span.label', rail ? t('Expand sidebar') : t('Collapse sidebar')))),
  );
  highlight(location.hash.replace(/^#/, '') || '/');
  drawer.querySelector('.drawer-scroll').scrollTop = scrollTop;
  if (active) {
    const replacement = active.dataset.to
      ? [...drawer.querySelectorAll('[data-to]')].find((item) => item.dataset.to === active.dataset.to)
      : active.tagName === 'SUMMARY' ? drawer.querySelector(`[data-group="${active.parentElement.dataset.group}"] > summary`)
      : active.classList.contains('more-toggle') ? drawer.querySelector('.more-toggle') : drawer.querySelector('.drawer-close');
    if (replacement?.getClientRects().length) replacement.focus();
  }
  refreshDownloadsBadge();
}

let badgeTimer = null;
/** How many downloads failed, on the Downloads menu item. Rechecked while downloads are running. */
export async function refreshDownloadsBadge() {
  clearTimeout(badgeTimer);
  if (!session.user || !can(session.user, 'contentFinder')) return;
  let s;
  try {
    s = await api.downloadsSummary();
  } catch {
    return;
  }
  for (const a of document.querySelectorAll('.nav-item[data-to="/finder/downloads"]')) {
    a.querySelector('.count')?.remove();
    if (s.failed) a.append(h('span.count.alert', { title: t('{failed} failed', { failed: s.failed }) }, String(s.failed)));
    a.setAttribute('aria-label', s.failed ? t('Downloads, {failed} failed', { failed: s.failed }) : t('Downloads'));
  }
  if (s.active) badgeTimer = setTimeout(refreshDownloadsBadge, 15_000);
}

function highlight(path) {
  const base = path.split('?')[0];
  const root = base.split('/')[1] || '';
  for (const a of document.querySelectorAll('.drawer .nav-item[data-to]')) {
    const to = a.dataset.to;
    const on = to === base || (to === '/settings' && root === 'settings' && !['/settings/libraries', '/settings/mylibs'].includes(base));
    if (on) {
      a.setAttribute('aria-current', 'page');
      const group = a.closest('details');
      if (group) group.open = true;
    }
    else if ((to === '/library' && ['library', 'series', 'genre', 'person', 'tag', 'search', 'shelf'].includes(root)) ||
      (to === '/reading-lists' && root === 'reading-list')) a.setAttribute('aria-current', 'location');
    else a.removeAttribute('aria-current');
  }
  document.body.dataset.page = root || 'home';
  document.body.classList.toggle('subpage', !TOP_LEVEL.includes(base));
  const navKey = base === '/finder/downloads' ? 'downloads' : { '': 'home', library: 'library', series: 'library', genre: 'library', person: 'library', collection: 'library', collections: 'library', shelf: 'library', 'reading-lists': 'library', 'reading-list': 'library', search: 'library', recommended: 'home', 'want-to-read': 'want', bookmarks: 'bookmarks', finder: 'finder' }[root];
  for (const a of document.querySelectorAll('.bottom-nav a')) {
    if (a.dataset.nav === navKey) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
}


/** Called once a user is known (boot, sign-in, setup). */
export function afterSignIn() {
  import('./prefs.js').then(({ applyUserPrefs }) => applyUserPrefs());
  // Remembered so the app can still open (to saved books) without a connection.
  import('./offline.js').then(({ rememberUser, flushProgress }) => {
    rememberUser(session.user);
    flushProgress();
  });
  refreshShell();
  // After an update: a small card with what changed (once per version).
  setTimeout(() => import('./whatsnew.js').then((m) => m.maybeShowWhatsNew()).catch(() => {}), 1500);
}
