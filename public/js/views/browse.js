import { t, plural } from '../i18n.js';
// Series grids: a library, all series, Want to read, a genre, a person, a tag,
// a collection, or search results – with filters, sorting and infinite scroll.

import { api, can } from '../api.js';
import { onLeave, isAdmin, navigate, render, session, currentRoute, rememberView } from '../router.js';
import { h, icon, iconButton, button, emptyState, menu, store, snackbar, stagger, pageBanner, confirmDialog, formDialog, field, STATUS_LABEL, USER_STATUS, skeleton, cover } from '../ui.js';
import { seriesCard } from '../components/cards.js';
import { refreshShell } from '../shell.js';
import { scanIndicator } from './scan.js';
import { storageNotice } from '../components/library-storage.js';
import { rescanFinderLinks, reviewFinderLinks } from '../components/finder-links.js';
import { catalogPrefs } from '../catalog-prefs.js';

const PAGE = 90;
const SORTS = [
  { value: 'relevance', get label() { return t('Best match'); }, search: true },
  { value: 'name', get label() { return t('Title A–Z'); } },
  { value: 'name_desc', get label() { return t('Title Z–A'); } },
  { value: 'author', get label() { return t('Author'); } },
  { value: 'added', get label() { return t('Recently added'); } },
  { value: 'read', get label() { return t('Recently read'); } },
  { value: 'year', get label() { return t('Release year'); } },
  { value: 'updated', get label() { return t('Recently updated'); } },
  { value: 'pub_status', get label() { return t('Publication status'); } },
];
const LETTERS = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
const READ_FILTERS = [
  { value: '', get label() { return t('All'); } },
  { value: 'unread', get label() { return t('Unread'); } },
  { value: 'reading', get label() { return t('In progress'); } },
  { value: 'completed', get label() { return t('Completed'); } },
];

/** Build the route handler for one kind of series list. */
function browse(kind) {
  return async (view, params, stale) => {
    const page = h('div.page.library-page');
    view.append(page);
    const fixed = {};
    let title = t('All series');
    let sub = null;
    const headActions = [];
    let initial = {}; // a smart filter's saved choices
    let shelf = null;
    let library = null;

    switch (kind) {
      case 'library': {
        if (params.id) {
          // The admin can open users' personal libraries from the admin panel.
          const libs = await api.libraries(isAdmin() ? 'all' : undefined);
          const lib = libs.find((l) => l.id === Number(params.id));
          if (!lib) return navigate('/library', { replace: true });
          library = lib;
          fixed.library = lib.id;
          title = lib.name;
          sub = t('{value}{seriesCount} series · {value2} · {value3}', { value: lib.personal ? (lib.own ? t('Your library · ') : t('{ownerName}’s personal library · ', { ownerName: lib.ownerName })) : '', seriesCount: lib.seriesCount, value2: lib.kind === 'books' ? t('Books') : lib.kind === 'manga' ? t('Manga') : t('Comics'), value3: { books: t('Regular books'), kavita: t('Kavita-style (file names)'), komga: 'Komga-style (folders)' }[lib.mode] || lib.mode });
          if (isAdmin()) {
            headActions.push(scanIndicator(() => load(true)));
            headActions.push(iconButton('sync', t('Scan for new files'), async () => {
              await api.scanLibrary(lib.id);
              snackbar(t('Scanning {name}…', { name: lib.name }));
            }));
            headActions.push(iconButton('travel_explore', t('Match metadata online'), async () => {
              await api.matchLibrary(lib.id);
              snackbar(t('Looking up metadata for unmatched series…'));
            }));
          }
          if (lib.writable && can(session.user, 'contentFinder')) headActions.push(
            iconButton('link', t('Rescan Content Finder links'), () => rescanFinderLinks(lib)),
            iconButton('link_off', t('Review missing Content Finder links'), () => reviewFinderLinks(lib)));
        }
        break;
      }
      case 'want':
        fixed.want = 1;
        title = t('Want to read');
        sub = t('Series you’ve saved for later');
        break;
      case 'genre':
        fixed.genre = params.name;
        title = params.name;
        sub = t('Genre');
        break;
      case 'person':
        fixed.person = params.name;
        title = params.name;
        sub = t('Writer / artist');
        break;
      case 'tag':
        fixed.userTag = params.name;
        title = `#${params.name}`;
        sub = t('Your tag');
        break;
      case 'search':
        fixed.q = params.query.get('q') || '';
        title = t('Results for “{q}”', { q: fixed.q });
        break;
      case 'shelf': {
        shelf = (await api.smartFilters()).find((x) => x.id === Number(params.id));
        if (!shelf) return page.append(emptyState('search_off', t('Shelf not found'), t('It may have been deleted.')));
        const f = shelf.filter;
        for (const k of ['library', 'kind', 'tag', 'userTag', 'person', 'want', 'collection', 'q']) if (f[k] != null) fixed[k] = f[k];
        initial = { read: f.read || '', status: f.status || '', userStatus: f.userStatus || '', genres: f.genre || [], text: f.text || '', sort: f.sort };
        title = shelf.name;
        sub = describeFilter(f);
        headActions.push(iconButton('edit', t('Edit shelf'), () => editShelf(shelf)));
        headActions.push(iconButton('delete', t('Delete shelf'), async () => {
          if (!(await confirmDialog({ title: t('Delete “{name}”?', { name: shelf.name }), message: t('Only the shelf goes – the series stay in your library.'), confirm: t('Delete'), danger: true }))) return;
          await api.deleteSmartFilter(shelf.id);
          refreshShell();
          navigate('/', { replace: true });
        }));
        break;
      }
      case 'collection': {
        const c = await api.collection(params.id).catch(() => null);
        if (!c) return page.append(emptyState('search_off', t('Collection not found')));
        fixed.collection = c.id;
        title = c.name;
        sub = c.summary || t('{count} series{value}', { count: c.count, value: c.promoted ? t(' · shared with everyone') : '' });
        if (c.owned) {
          headActions.push(iconButton('edit', t('Edit collection'), async () => {
            const name = field(t('Name'), { value: c.name, required: true });
            const summary = field(t('Description'), { value: c.summary || '', multiline: true });
            const promote = h('input', { type: 'checkbox', checked: c.promoted });
            await formDialog({
              title: t('Edit collection'),
              fields: [name, summary, isAdmin() && h('label.check', promote, t('Share with all users'))],
              onSubmit: () => api.updateCollection(c.id, { name: name.input.value, summary: summary.input.value, promoted: promote.checked }),
            });
            refreshShell();
            render();
          }));
          headActions.push(iconButton('delete', t('Delete collection'), async () => {
            if (!(await confirmDialog({ title: t('Delete “{name}”?', { name: c.name }), message: t('The series stay in your library.'), confirm: t('Delete'), danger: true }))) return;
            await api.deleteCollection(c.id);
            refreshShell();
            navigate('/collections', { replace: true });
          }));
        }
        break;
      }
    }
    if (stale()) return;

    const prefKey = kind === 'library' ? `browse.library.${session.user?.id ?? 'guest'}` : `browse.${kind}`;
    const saved = JSON.parse(store.get(prefKey, kind === 'library' ? store.get('browse.library', 'null') : 'null')) || {};
    const catalog = catalogPrefs(session.user);
    const memory = rememberView(currentRoute(), () => ({ state: { ...state }, scroll: window.scrollY, filtersOpen: filters.open, defaultSort: catalog.sort }));
    const restored = kind !== 'library' || memory?.defaultSort === catalog.sort ? memory : null;
    const sorts = SORTS.filter((s) => !s.search || kind === 'search');
    const state = {
      // Search results start with the best matches; other lists remember the last sort.
      sort: params.query.get('sort') || initial.sort || (kind === 'library' && catalog.sort !== 'default' ? catalog.sort : null) || (kind === 'search' ? 'relevance' : saved.sort) || (kind === 'want' ? 'want' : 'name'),
      letter: '',
      read: initial.read || '',
      status: initial.status || '',
      userStatus: initial.userStatus || '',
      genres: initial.genres || [],
      text: initial.text || '',
      offset: 0,
      ...restored?.state,
    };
    const persist = () => kind !== 'search' && kind !== 'shelf' && store.set(prefKey, JSON.stringify({ sort: state.sort }));

    const BANNER = {
      library: params.id ? ['local_library', t('Library')] : ['collections_bookmark', t('Everything you can read')],
      want: ['bookmark_heart', t('Saved for later')],
      genre: ['category', t('Genre')],
      person: ['person', t('Writer / artist')],
      tag: ['sell', t('Your tag')],
      search: ['search', t('Search')],
      collection: ['collections_bookmark', t('Collection')],
      shelf: ['filter_alt', t('Smart shelf')],
    }[kind];
    // The eyebrow already names genres, people and tags, so their detail line is the count.
    const banner = pageBanner({ icon: BANNER[0], eyebrow: BANNER[1], title, sub: ['genre', 'person', 'tag'].includes(kind) ? null : sub, actions: headActions });
    page.append(banner);
    if (library?.storageUnavailable) page.append(storageNotice(library, render));

    // Toolbar
    const readRow = h('div.chip-row', READ_FILTERS.map((f) =>
      h('button.chip.state', { type: 'button', 'aria-pressed': String(f.value === state.read), onclick: (e) => {
        state.read = f.value;
        for (const c of readRow.children) c.setAttribute('aria-pressed', String(c === e.currentTarget));
        load();
      } }, f.label),
    ));
    const filterChip = (label, getLabel, items, onPick) => {
      const chip = h('button.chip.state.has-menu', { type: 'button', 'aria-pressed': String(getLabel() !== label) }, h('span', getLabel()), icon('arrow_drop_down'));
      chip.addEventListener('click', () => menu(chip, items().map((it) => ({ ...it, onClick: () => {
        onPick(it.value);
        chip.firstChild.textContent = getLabel();
        chip.setAttribute('aria-pressed', String(Boolean(it.value)));
        load();
      } }))));
      return chip;
    };
    const statusChip = filterChip(t('Publication'), () => STATUS_LABEL[state.status] || t('Publication'),
      () => [{ value: '', label: t('Any status'), checked: !state.status }, ...Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label, checked: state.status === value }))],
      (v) => (state.status = v));
    const userStatusChip = filterChip(t('My status'), () => USER_STATUS.find((u) => u.value === state.userStatus)?.label || t('My status'),
      () => [{ value: '', label: t('Any'), checked: !state.userStatus }, ...USER_STATUS.map((u) => ({ value: u.value, label: u.label, icon: u.icon, checked: state.userStatus === u.value }))],
      (v) => (state.userStatus = v));
    let genreList = [];
    api.genres().then((g) => (genreList = g)).catch(() => {});
    const genreChip = h('button.chip.state.has-menu', { type: 'button' }, h('span', t('Genres')), icon('arrow_drop_down'));
    genreChip.addEventListener('click', () => {
      menu(genreChip, [
        { label: t('Clear genres'), icon: 'filter_alt_off', disabled: !state.genres.length, onClick: () => { state.genres = []; updateGenreChip(); load(); } },
        '-',
        ...genreList.map((g) => ({
          label: g.name,
          trailing: String(g.count),
          checked: state.genres.includes(g.name),
          onClick: () => {
            state.genres = state.genres.includes(g.name) ? state.genres.filter((x) => x !== g.name) : [...state.genres, g.name];
            updateGenreChip();
            load();
          },
        })),
      ]);
    });
    const updateGenreChip = () => {
      genreChip.firstChild.textContent = state.genres.length ? t('Genres · {length}', { length: state.genres.length }) : t('Genres');
      genreChip.setAttribute('aria-pressed', String(state.genres.length > 0));
    };
    updateGenreChip();
    const bookText = field(t('Text inside books'), { type: 'search', value: state.text, maxlength: 200 });
    const resetFilters = button(t('Clear filters'), { variant: 'text', icon: 'filter_alt_off', onclick: clearFilters });
    function clearFilters() {
      Object.assign(state, { read: '', status: '', userStatus: '', genres: [], text: '' });
      for (const [i, item] of [...readRow.children].entries()) item.setAttribute('aria-pressed', String(!READ_FILTERS[i].value));
      for (const [chip, label] of [[statusChip, t('Publication')], [userStatusChip, t('My status')]]) {
        chip.firstChild.textContent = label;
        chip.setAttribute('aria-pressed', 'false');
      }
      updateGenreChip();
      bookText.input.value = '';
      load().catch((error) => snackbar(error.message));
    }
    function applyBookText(e) {
      e.preventDefault();
      const text = bookText.input.value.trim();
      if (text === state.text) return;
      state.text = text;
      load().catch((error) => snackbar(error.message));
    }
    const textFilter = h('form.library-filter-options.book-text-filter', { onsubmit: applyBookText },
      bookText, button(t('Apply'), { type: 'submit', variant: 'tonal' }));
    // The current choices as a saved query (what GET /series takes).
    const currentFilter = () => ({
      ...fixed,
      read: state.read || undefined,
      status: state.status || undefined,
      userStatus: state.userStatus || undefined,
      genre: fixed.genre ? [fixed.genre, ...state.genres] : state.genres,
      text: state.text || undefined,
      sort: state.sort,
    });
    const saveShelf = shelf
      ? iconButton('save', t('Save these filters to the shelf'), async () => {
        try {
          await api.updateSmartFilter(shelf.id, { filter: { ...currentFilter(), genre: state.genres } });
          snackbar(t('Shelf updated'));
        } catch (e) {
          snackbar(e.message);
        }
      })
      : iconButton('bookmark_add', t('Save as a shelf on Home'), () => newShelf(currentFilter(), title));
    // The label is its own node: clicks append a ripple, so lastChild isn't the text.
    const sortLabel = h('span', (sorts.find((s) => s.value === state.sort) || { label: t('Date added') }).label);
    const sortBtn = button(sortLabel, { variant: 'text', icon: 'sort' });
    sortBtn.addEventListener('click', () =>
      menu(sortBtn, sorts.map((s) => ({
        label: s.label,
        checked: s.value === state.sort,
        onClick: () => {
          state.sort = s.value;
          sortLabel.textContent = s.label;
          persist();
          updateLetters();
          load();
        },
      }))),
    );
    const count = h('span.label-large.muted');
    const filterText = h('span', t('Filters'));
    const filters = h('details.library-filters', { open: restored?.filtersOpen ?? Boolean(state.status || state.userStatus || state.genres.length || state.text) },
      h('summary', icon('tune'), filterText, icon('expand_more')),
      h('div.library-filter-panel', h('div.library-filter-options', statusChip, userStatusChip, kind !== 'genre' && genreChip, resetFilters), textFilter));
    page.append(h('div.library-controls', h('div.toolbar.enter', readRow, h('div.spacer'), sortBtn, saveShelf), filters));

    // A–Z jump bar, shown while sorted by title.
    const letterBar = h('nav.letter-bar.enter', { 'aria-label': t('Jump to letter') },
      h('button.letter.state', { type: 'button', 'aria-pressed': String(!state.letter), title: t('All'), onclick: () => pickLetter('') }, t('All')),
      LETTERS.map((l) => h('button.letter.state', { type: 'button', 'aria-pressed': String(state.letter === l), 'data-letter': l, onclick: () => pickLetter(l) }, l)));
    const pickLetter = (l) => {
      state.letter = state.letter === l ? '' : l;
      for (const b of letterBar.children) b.setAttribute('aria-pressed', String((b.dataset.letter || '') === state.letter));
      load();
    };
    const updateLetters = () => {
      letterBar.hidden = !['name', 'name_desc'].includes(state.sort);
      if (letterBar.hidden && state.letter) pickLetter(state.letter);
    };
    updateLetters();
    page.append(letterBar);

    const results = h('div');
    const selected = new Set();
    let selecting = false;
    const selectionCount = h('span.label-large');
    const selectionBar = h('div.toolbar', { hidden: true }, selectionCount,
      button(t('Select loaded series'), { variant: 'text', onclick: () => {
        for (const input of results.querySelectorAll('input[data-series]')) { input.checked = true; selected.add(Number(input.dataset.series)); }
        updateSelection();
      } }),
      button(t('Edit selected'), { onclick: async () => {
        if (!selected.size) return;
        const collections = (await api.collections()).filter((c) => c.owned);
        const collection = field(t('Add to collection'), { options: [{ value: '', label: t('Leave unchanged') }, ...collections.map((c) => ({ value: c.id, label: c.name }))] });
        const fields = [collection];
        const edits = {};
        if (isAdmin()) {
          for (const key of ['genres', 'tags']) {
            const value = field(key === 'genres' ? t('Genres') : t('Tags'), { support: t('Comma-separated names. Replaces existing values.') });
            const enabled = h('input', { type: 'checkbox', 'aria-label': t('Change {field}', { field: key }) });
            fields.push(h('label.setting-row', enabled, t('Change {field}', { field: key })), value);
            edits[key] = { enabled, value };
          }
          edits.ageRating = field(t('Age rating'), { options: [{ value: '', label: t('Leave unchanged') }, { value: 'null', label: t('Unknown') }, ...[0, 1, 2, 3].map((value) => ({ value, label: ['Everyone', 'Teen', 'Mature', 'Adults'][value] }))] });
          fields.push(edits.ageRating);
        }
        await formDialog({ title: t('Bulk edit'), fields, submit: t('Apply'), onSubmit: async () => {
          const body = { ids: [...selected] };
          if (collection.input.value) body.collectionId = Number(collection.input.value);
          for (const key of ['genres', 'tags']) if (edits[key]?.enabled.checked) body[key] = edits[key].value.input.value.split(',').map((v) => v.trim()).filter(Boolean);
          const age = edits.ageRating?.input.value;
          if (age) body.ageRating = age === 'null' ? null : Number(age);
          await api.bulkEditSeries(body);
        } });
        selected.clear(); updateSelection(); load(true); refreshShell();
      } }));
    function updateSelection() { selectionCount.textContent = t('{count} selected', { count: selected.size }); }
    const selectButton = button(t('Select series'), { variant: 'text', icon: 'checklist', onclick: () => {
      selecting = !selecting; selectionBar.hidden = !selecting; selectButton.setAttribute('aria-pressed', String(selecting));
      selected.clear(); updateSelection(); load(true);
    }, 'aria-pressed': 'false' });
    const resultsBar = h('div.library-results-bar', count, selectButton);
    count.setAttribute('aria-live', 'polite');
    page.append(resultsBar, selectionBar);
    function card(s) {
      const content = seriesCard(s, { onChange: () => load(true) });
      if (!selecting) return content;
      return h('div', h('label.setting-row', h('input', { type: 'checkbox', checked: selected.has(s.id), dataset: { series: s.id },
        onchange: (e) => { e.target.checked ? selected.add(s.id) : selected.delete(s.id); updateSelection(); } }), t('Select {name}', { name: s.name })), content);
    }
    const sentinel = h('div', { style: { height: '1px' } });
    // Search: matches inside the books' text, above the series that match by name.
    if (kind === 'search' && fixed.q) page.append(insideBooks(fixed.q));
    page.append(results, sentinel);

    let hasMore = false;
    let busy = false;
    let reqId = 0;
    let restoring = Boolean(restored);
    const io = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting && hasMore && !busy && !restoring) loadMore().catch(error => snackbar(error.message));
    }, { rootMargin: '800px' });
    io.observe(sentinel);
    onLeave(() => io.disconnect());

    const query = () => ({
      ...currentFilter(),
      letter: state.letter || undefined,
      limit: PAGE,
    });

    async function load(quiet = false) {
      const activeFilters = Number(Boolean(state.status)) + Number(Boolean(state.userStatus)) + state.genres.length + Number(Boolean(state.text));
      filterText.textContent = activeFilters ? t('Filters ({n})', { n: activeFilters }) : t('Filters');
      resetFilters.disabled = !(activeFilters || state.read);
      const id = ++reqId;
      state.offset = 0;
      hasMore = false;
      if (!quiet) results.replaceChildren(skeleton('grid'));
      const data = await api.seriesList(query());
      if (id !== reqId || stale()) return;
      results.replaceChildren();
      count.textContent = t('{length}{value} series', { length: data.items.length, value: data.hasMore ? '+' : '' });
      if (!state.offset && !banner.dataset.art) {
        banner.dataset.art = '1';
        if (catalog.showCovers) banner.setArt(data.items.filter((s) => !s.blur).map((s) => s.coverUrl));
        if (['genre', 'person', 'tag', 'search'].includes(kind) || (kind === 'library' && !params.id)) banner.setSub(data.items.length ? t('{length}{value} series', { length: data.items.length, value: data.hasMore ? '+' : '' }) : kind === 'search' ? null : t('Nothing yet'));
      }
      if (!data.items.length) return results.append(noResults());
      results.append(stagger(h('div.grid', data.items.map(card))));
      hasMore = data.hasMore;
      state.offset = data.items.length;
    }

    async function loadMore() {
      busy = true;
      const id = reqId;
      const data = await api.seriesList({ ...query(), offset: state.offset }).finally(() => { busy = false; });
      if (id !== reqId || stale()) return;
      results.querySelector('.grid')?.append(...data.items.map(card));
      hasMore = data.hasMore;
      state.offset += data.items.length;
      count.textContent = t('{offset}{value} series', { offset: state.offset, value: hasMore ? '+' : '' });
    }

    const noResults = () => {
      if (state.letter) return emptyState('sort_by_alpha', t('Nothing under “{letter}”', { letter: state.letter }), t('Pick another letter, or All.'),
        button(t('Show all'), { variant: 'tonal', onclick: () => pickLetter('') }));
      if (state.read || state.status || state.userStatus || state.genres.length || state.text) return emptyState('filter_alt_off', t('No matches'), t('Try removing some filters.'),
        button(t('Clear filters'), { variant: 'tonal', icon: 'filter_alt_off', onclick: clearFilters }));
      switch (kind) {
        case 'want':
          return emptyState('bookmark_heart', t('Nothing saved yet'), t('Use “Want to read” on any series to save it here.'));
        case 'collection':
          return emptyState('collections_bookmark', t('This collection is empty'), t('Add series from their ⋮ menu → “Add to category”.'));
        case 'search':
          return emptyState('search_off', t('No series match'), t('Try another title, author or genre.'));
        default:
          return emptyState('folder_open', t('Nothing here yet'), isAdmin() ? t('Files are picked up when the library is scanned.') : t('Check back later.'));
      }
    };

    await load();
    if (restored && !stale()) {
      try {
        const request = reqId;
        while (request === reqId && !stale() && hasMore && state.offset && state.offset < restored.state.offset) await loadMore();
        if (!stale() && request === reqId) window.scrollTo(0, restored.scroll);
      } finally { restoring = false; }
    }
  };
}

/** A snippet from the server, with \u0001…\u0002 around the matches, as text and <mark>s. */
function snippetEl(s) {
  const out = h('span.ft-snippet');
  for (const [i, part] of String(s).split(/\u0001|\u0002/).entries()) out.append(i % 2 ? h('mark', part) : part);
  return out;
}

/** “Inside books”: full-text matches for a search, each opening the book at that spot. */
function insideBooks(term) {
  const section = h('section.section.ft-results', { hidden: true });
  api.fulltext(term, 20).then(({ results, status }) => {
    if (!section.isConnected) return;
    const note = status.pending > 0 ? h('p.body-small.muted', plural(status.pending, 'Still indexing {pending} book – more matches may turn up.', 'Still indexing {pending} books – more matches may turn up.', { pending: status.pending })) : null;
    if (!results.length) {
      if (note) {
        section.append(note);
        section.hidden = false;
      }
      return;
    }
    // The series search may have come up empty; say so less bluntly when the text matched.
    section.classList.add('has-results');
    const total = results.reduce((a, r) => a + r.total, 0);
    section.append(...[
      h('div.section-head', h('h2.with-icon', h('span.sec-icon', icon('manage_search')), t('Inside books'), h('span.sec-count', `${total}${total >= 600 ? '+' : ''}`))),
      note,
      stagger(h('div.ft-list', results.map(({ book, hits, total: n }) => {
        const open = (hit) => `#/read/${book.id}?loc=${encodeURIComponent(hit.section)}&q=${encodeURIComponent(term)}`;
        return h('div.ft-book',
          h('a.ft-cover', { href: open(hits[0]) }, cover(book, { showProgress: false })),
          h('div.ft-body',
            h('a.ft-title.title-small', { href: open(hits[0]) }, book.series && book.series !== book.title ? `${book.series} · ${book.label || book.title}` : book.title),
            h('div.body-small.muted', `${n} ${n === 1 ? 'match' : 'matches'}${book.author ? ` · ${book.author}` : ''}`),
            hits.map((hit) => h('a.ft-hit.state', { href: open(hit) }, h('span.ft-where', hit.label), snippetEl(hit.snippet)))));
      }))),
    ].filter(Boolean));
    section.hidden = false;
  }).catch(() => {});
  return section;
}

// ---------------------------------------------------------------------------
// Smart filters ("shelves"): a saved list query, shown on Home and in the drawer.

const READ_LABEL = { get unread() { return t('Unread'); }, get reading() { return t('In progress'); }, get completed() { return t('Completed'); } };

/** "Unread · Ongoing · Action, Comedy" */
function describeFilter(f) {
  return [
    f.q && `“${f.q}”`,
    f.text && t('Book text: {text}', { text: f.text }),
    f.want && t('Want to read'),
    f.person,
    f.userTag && `#${f.userTag}`,
    READ_LABEL[f.read],
    STATUS_LABEL[f.status],
    USER_STATUS.find((u) => u.value === f.userStatus)?.label,
    f.genre?.length && f.genre.join(', '),
  ].filter(Boolean).join(' · ') || t('Everything');
}

async function shelfFields(s) {
  const name = field(t('Shelf name'), { value: s.name, required: true });
  const home = h('input', { type: 'checkbox', checked: s.onHome });
  const drawer = h('input', { type: 'checkbox', checked: s.inDrawer });
  return { name, home, drawer, fields: [name, h('label.check', home, t('Show on Home')), h('label.check', drawer, t('Show in the side menu'))] };
}

async function newShelf(filter, title) {
  const hasFilter = Object.entries(filter).some(([k, v]) => k !== 'sort' && v != null && v !== '' && !(Array.isArray(v) && !v.length));
  if (!hasFilter) return snackbar(t('Pick some filters first – unread, a status or genres – then save them as a shelf.'), { duration: 5000 });
  const suggested = [title !== 'All series' ? title : null, READ_LABEL[filter.read], STATUS_LABEL[filter.status], filter.genre?.length ? filter.genre.slice(0, 2).join(' & ') : null, filter.text].filter(Boolean).join(' · ');
  const f = await shelfFields({ name: suggested.slice(0, 80), onHome: true, inDrawer: true });
  let created = null;
  await formDialog({
    title: t('Save as a shelf'),
    icon: 'bookmark_add',
    fields: [h('p.body-medium.muted', t('Keeps this list – {value} – up to date as your library changes.', { value: describeFilter(filter) })), ...f.fields],
    submit: t('Save'),
    onSubmit: async () => {
      created = await api.createSmartFilter({ name: f.name.input.value, filter, onHome: f.home.checked, inDrawer: f.drawer.checked });
    },
  });
  if (!created) return;
  refreshShell();
  snackbar(t('Shelf saved'), { action: t('Open'), onAction: () => navigate(`/shelf/${created.id}`) });
}

async function editShelf(s) {
  const f = await shelfFields(s);
  await formDialog({
    title: t('Edit shelf'),
    icon: 'edit',
    fields: f.fields,
    onSubmit: () => api.updateSmartFilter(s.id, { name: f.name.input.value, onHome: f.home.checked, inDrawer: f.drawer.checked }),
  });
  refreshShell();
  render();
}

export const shelfView = browse('shelf');
export const libraryView = browse('library');
export const wantView = browse('want');
export const genreView = browse('genre');
export const personView = browse('person');
export const tagView = browse('tag');
export const searchView = browse('search');
export const collectionView = browse('collection');
