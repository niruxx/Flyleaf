import { t, plural } from '../i18n.js';
// Series overview: artwork, title, creators, links, actions, status, tags,
// genres, people, publication info, summary, related series and volumes.

import { api, can, seriesDownloadUrl } from '../api.js';
import { isAdmin, navigate, render, session, currentRoute, rememberView, previousPath } from '../router.js';
import { spoilerHiddenIds } from '../spoilers.js';
import { spoilerGuard } from '../components/spoiler-guard.js';
import { prefs, setPref } from '../prefs.js';
import { h, icon, iconButton, button, cover, menu, snackbar, stagger, emptyState, skeleton, STATUS_LABEL, USER_STATUS, timeAgo, formatBytes, formatDuration, segmented, toggleSwitch } from '../ui.js';
import { volumeCard, seriesCard } from '../components/cards.js';
import { seriesActions, bookActions, addToCollection, sendTo, download, canDownload } from '../components/actions.js';
import { RELATION_LABEL } from '../components/editors.js';
import { languageCodes, languageName } from '../languages.js';
import { findSeriesSource } from '../components/finder-links.js';

const LINK_ICON = { MyAnimeList: 'tv', AniList: 'stacks', MangaDex: 'auto_stories', MangaUpdates: 'update', ComicVine: 'local_library', Goodreads: 'reviews', 'Open Library': 'local_library', 'Google Books': 'book_2', Kitsu: 'pets', Amazon: 'shopping_bag', BookWalker: 'storefront', Wikipedia: 'public' };

export async function seriesView(view, params, stale) {
  const page = h('div.page.series-page');
  view.append(page);
  page.append(skeleton('series'));
  const s = await api.series(params.id).catch((e) => (e.status === 404 ? null : Promise.reject(e)));
  if (stale()) return;
  page.replaceChildren();
  if (!s) return page.append(emptyState('search_off', t('Series not found'), t('It may have been removed, or it’s outside your age restriction.'), h('a.btn.tonal', { href: '#/library' }, t('Browse library'))));

  const p = prefs();
  let protectSpoilers = Boolean(p.spoilerSafe);
  const protectedBooks = spoilerHiddenIds(s.books);
  const revealedBooks = new Set();
  const reload = () => render();
  const started = s.books.some((b) => b.progress);
  const next = s.books.find((b) => b.id === s.nextBookId);
  const progress = Math.round(s.progress * 100);

  // ----- Hero -----
  const art = cover({ ...s, title: s.name }, { showProgress: false, eager: true });
  art.style.viewTransitionName = 'hero-cover';
  art.addEventListener('click', () => s.blur && art.classList.toggle('blurred'));
  if (s.blur) art.title = t('Tap to reveal');

  const writers = s.people.filter((x) => /writer|author|story|creator/i.test(x.role));
  const creators = (writers.length ? writers : s.people).slice(0, 4);

  const lone = s.count === 1;
  let readLabel = t('Start reading');
  let readIcon = 'play_arrow';
  if (next?.progress && !next.progress.finished) readLabel = lone ? t('Continue reading') : t('Continue {label}', { label: next.label });
  else if (started && s.readCount === s.count) {
    readLabel = t('Read again');
    readIcon = 'replay';
  } else if (started && next && !lone) readLabel = t('Read {label}', { label: next.label });
  else if (s.count > 1 && next) readLabel = t('Start {label}', { label: next.label });

  const wantBtn = iconButton('bookmark', s.wantToRead ? t('Remove from Want to read') : t('Want to read'), async () => {
    s.wantToRead = !s.wantToRead;
    await api.setSeriesUser(s.id, { wantToRead: s.wantToRead });
    drawWant();
    snackbar(s.wantToRead ? t('Added to Want to read') : t('Removed from Want to read'));
  }, 'outlined');
  const drawWant = () => {
    wantBtn.setAttribute('aria-pressed', String(Boolean(s.wantToRead)));
    wantBtn.title = s.wantToRead ? t('Remove from Want to read') : t('Want to read');
    wantBtn.setAttribute('aria-label', wantBtn.title);
    wantBtn.querySelector('.icon').classList.toggle('filled', Boolean(s.wantToRead));
  };
  drawWant();

  // "Edit" button: admin metadata tools + download options (per spec).
  const editBtn = button(isAdmin() ? t('Edit') : t('Options'), { variant: 'outlined', icon: isAdmin() ? 'edit' : 'tune' });
  editBtn.append(icon('arrow_drop_down'));
  editBtn.addEventListener('click', () => {
    const items = [];
    if (isAdmin()) {
      items.push(
        { label: t('Edit metadata'), icon: 'edit_note', onClick: () => import('../components/editors.js').then((m) => m.editSeries(s.id).then(reload)) },
        { label: t('Fetch metadata online'), icon: 'travel_explore', onClick: () => import('../components/editors.js').then((m) => m.fetchMetadata(s).then(reload)) },
        { label: t('Change artwork'), icon: 'image', onClick: () => import('../components/editors.js').then((m) => m.editSeries(s.id).then(reload)) },
        { label: t('Refresh from files'), icon: 'refresh', onClick: async () => { await api.refreshSeries(s.id); snackbar(t('Metadata re-read from files')); reload(); } },
        '-',
      );
    }
    if (canDownload()) {
      items.push(
        { header: t('Download') },
        { label: t('Download whole series (.zip)'), icon: 'folder_zip', onClick: () => download(seriesDownloadUrl(s.id), t('{name} – all volumes', { name: s.name })) },
        ...s.books.slice(0, 40).map((b) => ({ label: protectSpoilers && protectedBooks.has(b.id) && !revealedBooks.has(b.id) ? t('Future volume') : b.label, icon: 'download', trailing: b.format.toUpperCase(), onClick: () => download(`/api/books/${b.id}/download`, b.label, b.size) })),
        '-',
        { label: t('Send to…'), icon: 'send_to_mobile', onClick: () => sendTo({ series: s }) },
      );
    }
    items.push(
      { label: t('Add to category'), icon: 'playlist_add', onClick: () => addToCollection([s.id], `“${s.name}”`).then(reload) },
      { label: s.userBlur ? t('Unblur artwork') : t('Blur artwork (NSFW)'), icon: s.userBlur ? 'visibility' : 'visibility_off', onClick: async () => { await api.setSeriesUser(s.id, { blur: !s.userBlur }); reload(); } },
      { label: t('Reading profile…'), icon: 'chrome_reader_mode', onClick: () => pickProfile(s) },
    );
    menu(editBtn, items);
  });

  const moreBtn = iconButton('more_vert', t('More'), () => seriesActions(moreBtn, { ...s, blur: s.userBlur }, { onChange: reload }));

  // ----- Status + user tags -----
  async function setStatus(value) {
    await api.setSeriesUser(s.id, { status: value });
    s.userStatus = value;
    drawStatus();
  }
  const statusRow = h('div.chip-set', USER_STATUS.map((u) =>
    h('button.chip.state', { type: 'button', dataset: { status: u.value }, onclick: () => setStatus(s.userStatus === u.value ? null : u.value) }, icon(u.icon), u.label)));
  const statusBtn = h('button.btn.outlined.state.status-button', { type: 'button', 'aria-haspopup': 'menu', onclick: () => menu(statusBtn, [
    ...USER_STATUS.map((u) => ({ label: u.label, icon: u.icon, checked: s.userStatus === u.value, onClick: () => setStatus(u.value) })),
    s.userStatus && '-',
    s.userStatus && { label: t('Clear status'), icon: 'close', onClick: () => setStatus(null) },
  ], { label: t('Your status') }) });
  function drawStatus() {
    const now = USER_STATUS.find((u) => u.value === s.userStatus);
    statusBtn.replaceChildren(icon(now?.icon || 'auto_stories'), now?.label || t('Set status'), icon('expand_more'));
    for (const c of statusRow.children) c.setAttribute('aria-pressed', String(c.dataset.status === s.userStatus));
  }
  drawStatus();
  const tagSet = h('div.chip-set');
  const renderTags = () => {
    tagSet.replaceChildren(
      ...s.userTags.map((localT, i) => h('span.chip.input-chip.selected',
        h('a', { href: `#/tag/${encodeURIComponent(localT)}`, style: { color: 'inherit', textDecoration: 'none' } }, `#${localT}`),
        h('button', { type: 'button', 'aria-label': t('Remove tag {t}', { t: localT }), onclick: async () => {
          s.userTags.splice(i, 1);
          await api.setSeriesUser(s.id, { tags: s.userTags });
          renderTags();
        } }, icon('close')))),
      h('button.chip.state', { type: 'button', onclick: addTag }, icon('add'), t('Add tag')),
    );
  };
  async function addTag() {
    const existing = await api.userTags().catch(() => []);
    const input = h('input', { type: 'text', placeholder: t('New tag'), list: 'tag-suggest', style: { border: 'none', outline: 'none', background: 'transparent', width: '120px', fontSize: '14px' } });
    const chip = h('span.chip.selected', icon('sell'), input, h('datalist#tag-suggest', existing.map((localT) => h('option', { value: localT.name }))));
    tagSet.lastChild.replaceWith(chip);
    input.focus();
    const commit = async () => {
      const v = input.value.trim().replace(/^#/, '');
      if (v && !s.userTags.includes(v)) {
        s.userTags.push(v);
        await api.setSeriesUser(s.id, { tags: s.userTags });
      }
      renderTags();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') commit();
      if (e.key === 'Escape') renderTags();
    });
    input.addEventListener('blur', commit);
  }
  renderTags();

  // ----- Facts -----
  const st = s.stats || {};
  const FMT = (f) => f.toUpperCase();
  const facts = [
    [t('Publication'), s.status ? h('span.status-pill', { class: s.status }, STATUS_LABEL[s.status]) : t('Unknown')],
    s.year && [t('Released'), String(s.year)],
    s.publisher && [t('Publisher'), s.publisher],
    [t('Age rating'), s.ageRatingLabel],
    [t('In library'), plural(s.count, '{count} item', '{count} items', { count: s.count })],
    ...['volume', 'chapter'].map((kind) => {
      const g = numberGaps(s.books.filter((b) => !b.special && (kind === 'chapter' ? b.chapter != null : b.volume != null && b.chapter == null)).map((b) => b[kind]));
      return g && [kind === 'volume' ? t('Volumes') : t('Chapters'), t('{ranges}{value}', { ranges: g.ranges, value: g.missing.length ? t(' · missing {missingText}', { missingText: g.missingText }) : '' })];
    }),
    [t('Your progress'), s.readCount ? t('{readCount} of {count} read', { readCount: s.readCount, count: s.count }) : started ? t('Started') : t('Not started')],
    s.language && [t('Language'), languageName(s.language)],
    [t('Languages available in this series'), [...new Set(s.books.flatMap((b) => languageCodes(b.language)))].map(languageName).join(', ') || t('Unknown language')],
    s.lastRead && [t('Last read'), timeAgo(s.lastRead)],
    st.secondsRead > 0 && [t('Time spent reading'), plural(st.daysRead, '{value} over {daysRead} day', '{value} over {daysRead} days', { value: formatDuration(st.secondsRead), daysRead: st.daysRead })],
    st.highlights + st.bookmarks > 0 && [t('Your notes'), t('{highlights} highlights · {bookmarks} bookmarks', { highlights: st.highlights, bookmarks: st.bookmarks })],
    st.formats?.length > 0 && [t('Formats'), st.formats.map((f) => (st.formats.length > 1 ? `${FMT(f.format)} ×${f.count}` : FMT(f.format))).join(', ')],
    st.size > 0 && [t('Size on disk'), formatBytes(st.size)],
    st.pages > 0 && [t('Pages'), st.pages.toLocaleString()],
    st.firstAdded && [t('Added'), new Date(st.firstAdded).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })],
    st.lastAdded && st.lastAdded - st.firstAdded > 86400_000 && [t('Newest file'), timeAgo(st.lastAdded)],
    st.folder && [t('Folder'), h('span.mono', st.folder)],
  ].filter(Boolean);

  // ----- Summary -----
  let summary = null;
  if (s.summary) {
    const text = h('p.summary.clamped.body-large', s.summary);
    text.addEventListener('click', () => text.classList.toggle('clamped'));
    summary = h('div.summary-wrap', text);
    if (p.spoilerSafe && !started) {
      summary = h('details.summary-wrap', h('summary', t('Reveal series summary')), text);
    } else if (p.blurUnreadSummaries && !started) {
      text.classList.add('spoiler');
      const reveal = button(t('Show summary'), { variant: 'tonal', icon: 'visibility', onclick: () => {
        text.classList.remove('spoiler');
        reveal.parentElement.remove();
      } });
      summary.append(h('div.reveal', reveal));
    }
  }

  const eyebrow = h('div.eyebrow',
    h('a', { href: `#/library/${s.libraryId}` }, s.libraryName),
    s.collections.map((c) => [h('span', '·'), h('a', { href: `#/collection/${c.id}` }, c.name)]),
  );

  const rating = s.externalRating;
  const heroMeta = [
    s.year && String(s.year),
    s.language && languageName(s.language),
    s.ageRating != null && s.ageRatingLabel,
    rating?.average && `★ ${rating.average.toFixed(1)}`,
    ...(s.genres || []).slice(0, 3),
  ].filter(Boolean);
  // Wide screens have room for the summary beside the cover; phones keep it under Details.
  const wide = matchMedia('(min-width: 840px)').matches;
  const info = h('div.info',
    eyebrow,
    h('h1', s.name),
    s.localizedName && s.localizedName !== s.name && h('div.alt', s.localizedName),
    creators.length > 0 && h('div.creators', t('by '), creators.map((c, i) => [i ? ', ' : '', h('a', { href: `#/person/${encodeURIComponent(c.name)}` }, c.name)])),
    heroMeta.length > 0 && h('div.hero-meta', heroMeta.map((x) => h('span', x))),
    statusBtn,
    s.progress > 0 && h('div.series-progress',
      h('div.progress', { role: 'progressbar', 'aria-label': t('Reading progress'), 'aria-valuenow': progress, 'aria-valuemin': 0, 'aria-valuemax': 100 }, h('span', { style: { width: `${progress}%` } })),
      h('span.label-medium.muted', `${progress}%`)),
    h('div.actions',
      s.count > 0 && next && h('a.btn.filled.large.state', { href: `#/read/${next.id}`, onclick: async (e) => {
        if (readIcon === 'replay') {
          e.preventDefault();
          await api.setSeriesFinished(s.id, false);
          navigate(`/read/${s.books[0].id}`);
        }
      } }, icon(readIcon), h('span', readLabel)),
      wantBtn,
      editBtn,
      moreBtn,
    ),
    wide && summary,
  );
  const seriesDetails = h('section.series-details',
    h('div.series-detail-grid', h('div.series-detail-main',
    !wide && summary && h('div.info-block', h('span.label', t('Summary')), summary),
    h('div.info-block', h('span.label', t('Your status')), statusRow),
    h('div.info-block', h('span.label', t('Your tags')), tagSet),
    s.links.length > 0 && h('div.info-block', h('span.label', t('Links')), h('div.chip-set', s.links.map((l) =>
      h('a.chip.link-chip.state', { href: l.url, target: '_blank', rel: 'noopener noreferrer' }, icon(LINK_ICON[l.source] || 'open_in_new'), l.source)))),
    s.genres.length > 0 && h('div.info-block', h('span.label', t('Genres')),
      h('div.chip-set', s.genres.map((g) => h('a.chip.genre-chip.state', { href: `#/genre/${encodeURIComponent(g)}` }, g)))),
    s.tags.length > 0 && h('div.info-block', h('span.label', t('Tags')),
      h('div.chip-set', s.tags.slice(0, 24).map((localT) => h('span.chip', localT)))),
    s.people.length > 0 && h('div.info-block', h('span.label', t('Writers & artists')),
      h('div.people', s.people.map((x) =>
        h('a.person', { href: `#/person/${encodeURIComponent(x.name)}` }, h('span.avatar', x.name[0]), h('span', h('div.n', x.name), h('div.r', x.role))))))),
    h('dl.series-facts', facts.map(([k, v]) => h('div', h('dt', k), h('dd', v))))),
  );

  const scape = h('div.scape');
  // The artwork again, blurred, behind the title. Same switch as the colour tint.
  const backdrop = p.colorScape !== false && !p.einkMode && s.coverUrl && !s.blur
    && h('div.series-backdrop', { 'aria-hidden': 'true', style: { '--art': `url("${s.coverUrl}")` } });
  if (backdrop) page.append(backdrop);
  page.append(h('div.series-view', scape, h('section.series-hero.enter', h('div.cover-col', art), info)));
  if (p.accentFromArt && !p.einkMode) applyColorScape(art, scape, page);

  // ----- New chapters (series downloaded with Content Finder) -----
  const following = can(session.user, 'contentFinder') && followPanel(s);

  // ----- Related -----
  let related;
  if (s.relations.length) {
    const grid = stagger(h('div.grid', s.relations.map((r) => {
      const card = seriesCard(r.series, { onChange: reload });
      card.querySelector('.t-sub').textContent = t(RELATION_LABEL[r.kind] || r.kind);
      return card;
    })));
    related = h('details.section', { open: !p.collapseRelationships },
      h('summary.section-head', { style: { cursor: 'pointer', listStyle: 'none' } }, h('h2', t('Related series')), icon('expand_more')),
      grid,
    );
  }

  // ----- Volumes -----
  const groups = [
    [t('Volumes'), s.books.filter((b) => !b.special && b.volume != null && b.chapter == null)],
    [t('Chapters'), s.books.filter((b) => !b.special && b.chapter != null)],
    [s.kind === 'books' ? t('Books') : t('Other'), s.books.filter((b) => !b.special && b.volume == null && b.chapter == null)],
    [t('Specials'), s.books.filter((b) => b.special)],
  ].filter(([, list]) => list.length);
  const single = groups.length === 1;
  // Grid of covers, or a detailed list with format, pages, size and progress.
  const remembered = rememberView(currentRoute(), () => ({ scroll: window.scrollY, layout, language: selectedLanguage, tab, reversed }));
  let reversed = Boolean(remembered?.reversed);
  let layout = remembered?.layout || readVolLayout(matchMedia('(max-width: 599px)').matches || s.books.some((b) => b.chapter != null) ? 'list' : 'grid');
  let selectedLanguage = remembered?.language || '';
  const availableLanguages = [...new Set(s.books.flatMap((b) => languageCodes(b.language)))];
  const languageFilter = h('select', { 'aria-label': t('Filter by language'), onchange: (e) => {
    selectedLanguage = e.target.value;
    drawVolumes();
  } }, h('option', { value: '' }, t('All languages')), availableLanguages.map((code) => h('option', { value: code }, languageName(code))),
  s.books.some((b) => !languageCodes(b.language).length) && h('option', { value: '?' }, t('Unknown language')));
  const volumes = h('div');
  // A note above volumes or chapters with gaps ("Missing: 5, 7–9").
  const gapNote = (label, list) => {
    const kind = label === 'Volumes' ? 'volume' : label === 'Chapters' ? 'chapter' : null;
    const g = kind && numberGaps(list.map((b) => b[kind]));
    return g?.missing.length > 0 && h('div.gap-note', icon('report'),
      t('Missing {value} {missingText} (you have {ranges})', { value: kind === 'volume' ? (g.missing.length === 1 ? t('volume') : t('volumes')) : (g.missing.length === 1 ? t('chapter') : t('chapters')), missingText: g.missingText, ranges: g.ranges }));
  };
  const guardedVolume = (b, asList) => {
    const build = () => asList ? volumeRow(b, s, reload) : volumeCard(b, { series: s, onChange: reload });
    return protectSpoilers && protectedBooks.has(b.id) && !revealedBooks.has(b.id)
      ? spoilerGuard(b, s.books.indexOf(b), build, { list: asList, onReveal: () => revealedBooks.add(b.id) }) : build();
  };
  const ordered = (list) => (reversed ? [...list].reverse() : list);
  const drawVolumes = () => volumes.replaceChildren(...groups.map(([label, list]) => [label, list.filter((b) => !selectedLanguage || (selectedLanguage === '?' ? !languageCodes(b.language).length : languageCodes(b.language).includes(selectedLanguage)))])
    .filter(([, list]) => list.length).map(([label, list]) =>
    h('div.vol-group', !single && h('h3.title-medium', { style: { margin: '0 0 12px' } }, label), gapNote(label, list),
      layout === 'list'
        ? stagger(h('div.vol-list', ordered(list).map((b) => guardedVolume(b, true))))
        : stagger(h('div.grid', ordered(list).map((b) => guardedVolume(b, false)))))));
  drawVolumes();
  languageFilter.value = selectedLanguage;
  const layoutToggle = segmented([
    { value: 'grid', icon: 'grid_view', label: '', title: t('Covers') },
    { value: 'list', icon: 'view_list', label: '', title: t('Details') },
  ], layout, (v) => {
    layout = v;
    saveVolLayout(v);
    drawVolumes();
  });
  layoutToggle.classList.add('compact');
  const orderBtn = button(t('Order'), { variant: 'outlined', icon: 'swap_vert', 'aria-pressed': String(reversed), title: t('Reverse the order'), onclick: () => {
    reversed = !reversed;
    orderBtn.setAttribute('aria-pressed', String(reversed));
    drawVolumes();
  } });
  const volumesTitle = h('p.series-count', [plural(s.count, '{count} item', '{count} items', { count: s.count }), s.status && STATUS_LABEL[s.status]].filter(Boolean).join(' · '));
  const reviews = h('section.section.reviews');
  const panes = {
    books: h('section.series-volumes', { id: 'series-books', role: 'tabpanel', 'aria-labelledby': 'tab-books' },
      h('div.series-toolbar', volumesTitle, availableLanguages.length > 1 && languageFilter,
        s.books.length > 1 && orderBtn, layoutToggle),
      s.books.length > 1 && h('label.check.spoiler-toggle', toggleSwitch(protectSpoilers, value => { protectSpoilers = value; setPref('spoilerSafe', value); drawVolumes(); }, t('Protect future titles and covers')), t('Protect future titles and covers')),
      volumes),
    details: h('div', { id: 'series-details', role: 'tabpanel', 'aria-labelledby': 'tab-details' }, seriesDetails, reviews),
  };
  let tab = remembered?.tab || 'books';
  const tabs = h('div.tabbar.series-tabs', { role: 'tablist', 'aria-label': t('Series sections') },
    [['books', t('In this series')], ['details', t('Details')]].map(([id, label]) => h('button', {
      type: 'button', role: 'tab', id: `tab-${id}`, 'aria-controls': `series-${id}`, dataset: { tab: id }, onclick: () => openTab(id),
      onkeydown: (e) => {
        if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
        e.preventDefault();
        openTab(id === 'books' ? 'details' : 'books');
        tabs.querySelector('[aria-selected="true"]').focus();
      },
    }, label)));
  function openTab(id, animate = true) {
    tab = id;
    for (const b of tabs.children) {
      b.setAttribute('aria-selected', String(b.dataset.tab === id));
      b.tabIndex = b.dataset.tab === id ? 0 : -1;
    }
    for (const [key, pane] of Object.entries(panes)) {
      pane.classList.toggle('enter', animate && key === id);
      pane.hidden = key !== id;
    }
  }
  openTab(tab, false);
  page.append(tabs, panes.books, panes.details, ...[following, related].filter(Boolean));
  if (remembered) requestAnimationFrame(() => {
    if (stale()) return;
    window.scrollTo(0, remembered.scroll);
    const lastBook = previousPath()?.match(/^\/read\/(\d+)/)?.[1];
    if (lastBook) volumes.querySelector(`a[href="#/read/${lastBook}"]`)?.focus({ preventScroll: true });
  });

  // ----- Ratings & reviews -----
  api.reviews(s.id).then((r) => reviews.isConnected && renderReviews(reviews, s, r)).catch(() => {});

  // ----- More like this -----
  // Loaded after the page shows: series sharing genres, tags and creators, best first.
  const more = h('section.section.more-like', { hidden: true });
  page.append(more);
  api.similarSeries(s.id, 18).then((list) => {
    if (!list.length || !more.isConnected) return;
    more.append(
      h('div.section-head', h('h2', t('More like this'))),
      stagger(h('div.grid', list.map((x) => seriesCard(x)))),
    );
    more.hidden = false;
  }).catch(() => {});
}

/**
 * Which whole numbers are missing between the lowest and highest of `nums` (half-numbers like
 * 10.5 count as present but don't create gaps). Returns { ranges: "1–4, 6", missing: [5],
 * missingText: "5" }, or null with fewer than two numbered items.
 */
export function numberGaps(nums) {
  const have = [...new Set(nums.filter((n) => n != null && Number.isFinite(Number(n))).map(Number))].sort((a, b) => a - b);
  if (have.length < 2) return null;
  const whole = new Set(have.filter(Number.isInteger));
  const lo = Math.ceil(have[0]);
  const hi = Math.floor(have.at(-1));
  const missing = [];
  // Very long runs (chapter 1 to 1200) are checked too, but only the first 200 gaps are kept.
  for (let n = lo; n <= hi && missing.length < 200; n++) if (!whole.has(n)) missing.push(n);
  const compact = (list) => {
    const out = [];
    for (let i = 0; i < list.length; i++) {
      let j = i;
      while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++;
      out.push(j > i ? `${list[i]}–${list[j]}` : String(list[i]));
      i = j;
    }
    return out;
  };
  const ranges = compact([...whole].sort((a, b) => a - b));
  const missingParts = compact(missing);
  return {
    ranges: ranges.length > 6 ? `${ranges.slice(0, 6).join(', ')}, …` : ranges.join(', '),
    missing,
    missingText: missingParts.length > 8 ? t('{value} and more', { value: missingParts.slice(0, 8).join(', ') }) : missingParts.join(', '),
  };
}

/** Star i (1–5) for a 1–10 rating: filled, half or empty. */
const starIcon = (rating, i) => (rating >= i * 2 ? icon('star', 'filled') : rating === i * 2 - 1 ? icon('star_half', 'filled') : icon('star'));

/** Stars for a 1–10 (half-star) rating. */
function stars(rating) {
  const out = h('span.stars', { title: t('{value} of 5 stars', { value: rating / 2 }) });
  for (let i = 1; i <= 5; i++) out.append(starIcon(rating, i));
  return out;
}

/** Tap a star for a whole star, tap it again for half. */
function starInput(value, onChange) {
  const wrap = h('span.stars.input', { role: 'radiogroup', 'aria-label': t('Your rating') });
  const draw = () => wrap.replaceChildren(...[1, 2, 3, 4, 5].map((i) =>
    h('button', { type: 'button', 'aria-label': `${i} ${i === 1 ? 'star' : 'stars'}`, onclick: () => {
      value = value === i * 2 ? i * 2 - 1 : value === i * 2 - 1 && i === 1 ? null : i * 2;
      draw();
      onChange(value);
    } }, starIcon(value, i))));
  draw();
  return wrap;
}

function renderReviews(section, s, r) {
  const mine = r.mine || { rating: null, body: '', spoiler: false };
  let rating = mine.rating;
  const text = h('textarea.review-input', { rows: 3, maxlength: 5000, placeholder: t('What did you think? (optional)') });
  text.value = mine.body || '';
  const spoiler = h('input', { type: 'checkbox', checked: mine.spoiler });
  const save = button(r.mine ? t('Update review') : t('Post'), { variant: 'tonal', icon: 'rate_review', onclick: async () => {
    const next = await api.saveReview(s.id, { rating, body: text.value, spoiler: spoiler.checked });
    snackbar(rating || text.value.trim() ? t('Review saved') : t('Review removed'));
    renderReviews(section, s, next);
  } });
  const remove = r.mine && button(t('Delete'), { variant: 'text', icon: 'delete', onclick: async () => {
    renderReviews(section, s, await api.deleteReview(s.id));
    snackbar(t('Review removed'));
  } });

  const others = r.reviews.filter((x) => !x.mine);
  const external = s.externalRating;
  const sources = s.links.filter((link) => ['Google Books', 'Open Library', 'Amazon'].includes(link.source));
  // The DOM's replaceChildren would print `false`; h() skips it.
  section.replaceChildren(h('div',
    h('div.section-head', h('h2', t('Ratings & reviews'))),
    external && h('div.rating-summary',
      h('span.big', external.average.toFixed(1)),
      h('div', stars(Math.round(external.average * 2)), h('div.body-small.muted', external.source || t('External rating (edited)'),
        external.count && ` · ${plural(external.count, '{count} rating', '{count} ratings', { count: external.count })}`))),
    sources.length > 0 && h('div.chip-set', sources.map((link) =>
      h('a.chip.state', { href: link.url, target: '_blank', rel: 'noopener noreferrer' }, icon('open_in_new'), link.source))),
    r.count > 0 && h('div.rating-summary',
      h('span.big', (r.average / 2).toFixed(1)),
      h('div', stars(Math.round(r.average)), h('div.body-small.muted', plural(r.count, '{count} rating on this server', '{count} ratings on this server', { count: r.count })))),
    h('div.review',
      h('div.review-head', h('div.who.title-small', r.mine ? t('Your review') : t('Rate this series')), starInput(rating, (v) => (rating = v))),
      text,
      h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginTop: '8px' } },
        h('label.check', { style: { flex: '1' } }, spoiler, t('Contains spoilers')),
        remove, save)),
    others.length > 0 && h('div.review-list', { style: { marginTop: '12px' } }, others.map((x) => {
      const body = x.body && h(`p.review-body.body-medium${x.spoiler ? '.spoiler' : ''}`, { title: x.spoiler ? t('Spoiler – tap to reveal') : null, onclick: (e) => e.currentTarget.classList.remove('spoiler') }, x.body);
      return h('div.review',
        h('div.review-head',
          avatarFor(x.user),
          h('div.who', h('div.title-small', x.user.displayName), h('div.body-small.muted', timeAgo(x.updatedAt))),
          x.rating && stars(x.rating),
          isAdmin() && iconButton('delete', t('Remove this review'), async () => {
            renderReviews(section, s, await api.removeReview(s.id, x.user.id));
            snackbar(t('Review removed'));
          })),
        body);
    }))));
}

const avatarFor = (u) => h('span.avatar', { style: { width: '32px', height: '32px', fontSize: '14px', flex: 'none', backgroundImage: u.avatarUrl ? `url("${u.avatarUrl}")` : null, backgroundSize: 'cover' } }, u.avatarUrl ? '' : (u.displayName || '?')[0].toUpperCase());

const VOL_LAYOUT = 'flyleaf.volumeLayout';
/** The layout you last chose, or `fallback` (a list for chapters and phones) until you choose. */
function readVolLayout(fallback) {
  try {
    const saved = localStorage.getItem(VOL_LAYOUT);
    return saved === 'list' || saved === 'grid' ? saved : fallback;
  } catch {
    return fallback;
  }
}
function saveVolLayout(v) {
  try {
    localStorage.setItem(VOL_LAYOUT, v);
  } catch {}
}

/** One volume in the detailed list. */
function volumeRow(b, s, onChange) {
  const p = b.progress;
  const pct = p?.finished ? 100 : Math.round((p?.percent || 0) * 100);
  const meta = [
    b.format.toUpperCase(),
    languageName(b.language),
    b.pageCount ? t('{pageCount} pages', { pageCount: b.pageCount }) : null,
    b.size ? formatBytes(b.size) : null,
    t('added {value}', { value: timeAgo(b.addedAt) }),
  ].filter(Boolean).join(' · ');
  const info = iconButton('info', t('Details'), (e) => {
    e.preventDefault();
    e.stopPropagation();
    import('../components/book-info.js').then((m) => m.showBookInfo(b.id));
  });
  const more = iconButton('more_vert', t('More actions'), (e) => {
    e.preventDefault();
    e.stopPropagation();
    bookActions(more, b, { series: s, onChange });
  });
  const get = canDownload() && iconButton('download', t('Download {title}', { title: b.label }), (e) => {
    e.preventDefault();
    e.stopPropagation();
    download(`/api/books/${b.id}/download`, b.label, b.size);
  });
  return h('a.vol-row.state', { href: `#/read/${b.id}` },
    cover({ ...b, title: b.label }, { showProgress: false }),
    h('div.vol-text',
      h('div.vol-title', b.label, b.label !== b.title && s.kind !== 'books' ? h('span.muted', ` · ${b.title}`) : null),
      h('div.vol-meta', meta),
      h('div.vol-progress',
        p?.finished
          ? h('span.mini-chip', icon('check'), t('Finished'))
          : pct > 0
            ? [h('div.progress', h('span', { style: { width: `${pct}%` } })), h('span.label-small', `${pct}%${p?.updatedAt ? ` · ${timeAgo(p.updatedAt)}` : ''}`)]
            : h('span.label-small.muted', t('Not started'))),
    ),
    info,
    get,
    more,
  );
}

/** Kavita-style "colour scape": tint the page with colours sampled from the artwork. */
function applyColorScape(art, scape, page) {
  const img = art.querySelector('img');
  if (!img) return;
  const run = () => {
    try {
      const c = document.createElement('canvas');
      c.width = c.height = 24;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, 24, 24);
      const d = ctx.getImageData(0, 0, 24, 24).data;
      const buckets = new Map();
      for (let i = 0; i < d.length; i += 4) {
        const [r, g, b] = [d[i], d[i + 1], d[i + 2]];
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const sat = max ? (max - min) / max : 0;
        if (sat < 0.25 || max < 40) continue;
        const hue = Math.round(rgbHue(r, g, b) / 30) * 30;
        const e = buckets.get(hue) || { weight: 0, count: 0, r: 0, g: 0, b: 0 };
        e.weight += sat;
        e.count++;
        e.r += r;
        e.g += g;
        e.b += b;
        buckets.set(hue, e);
      }
      const top = [...buckets.values()].sort((a, b) => b.weight - a.weight).slice(0, 2);
      if (!top.length) return;
      const avg = (e) => ({ r: e.r / e.count, g: e.g / e.count, b: e.b / e.count });
      const c1 = avg(top[0]);
      const c2 = top[1] ? avg(top[1]) : c1;
      scape.style.setProperty('--scape-1', `rgb(${c1.r | 0} ${c1.g | 0} ${c1.b | 0})`);
      scape.style.setProperty('--scape-2', `rgb(${c2.r | 0} ${c2.g | 0} ${c2.b | 0})`);
      scape.classList.add('on');
      // Re-seed the Material colour scheme for this page from the artwork.
      page.style.setProperty('--seed-hue', String(Math.round(rgbHue(c1.r, c1.g, c1.b))));
      page.classList.add('reseed');
    } catch {}
  };
  if (img.complete && img.naturalWidth) run();
  else img.addEventListener('load', run, { once: true });
}

function rgbHue(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (!d) return 0;
  let hue;
  if (max === r) hue = ((g - b) / d) % 6;
  else if (max === g) hue = (b - r) / d + 2;
  else hue = (r - g) / d + 4;
  hue *= 60;
  return hue < 0 ? hue + 360 : hue;
}

async function pickProfile(s) {
  const { profiles } = await api.profiles();
  const m = menu(document.activeElement || document.body, [
    { header: t('Reading profile for this series') },
    { label: t('Use library default'), icon: 'restart_alt', onClick: async () => { await api.setSeriesProfile(s.id, null); snackbar(t('Using the library’s profile')); } },
    ...profiles.map((p) => ({ label: p.name, icon: 'chrome_reader_mode', onClick: async () => { await api.setSeriesProfile(s.id, p.id); snackbar(t('“{name}” will be used for this series', { name: p.name })); } })),
  ]);
  return m;
}


// ---------------------------------------------------------------------------
// New chapters: follow the series on the source it was downloaded from, switch auto-download on
// or off, and watch what's downloading for it right now.

function followPanel(s) {
  const box = h('section.section.follow-panel', { hidden: true });
  let timer = null;
  let wasActive = false;

  async function load() {
    clearTimeout(timer);
    let d;
    try {
      d = await api.seriesFollow(s.id);
    } catch {
      return;
    }
    draw(d);
    // Poll while something is downloading; once it all finishes, offer to show the new files.
    if (d.active.length) timer = setTimeout(() => box.isConnected && load(), 3000);
    else if (wasActive) snackbar(t('New chapters downloaded'), { action: t('Show'), onAction: () => render() });
    wasActive = d.active.length > 0;
  }

  function draw(d) {
    const match = button(d.source?.sourceId ? t('Change source') : t('Find source'), { variant: 'text', icon: 'link',
      onclick: () => findSeriesSource(s, load, d.source?.plugin).catch(e => snackbar(e.message)) });
    if (!d.source) {
      box.replaceChildren(h('div.section-head', h('h2', t('Content Finder source')), match));
      box.hidden = false;
      return;
    }
    const f = d.follow;
    const head = h('div.section-head', h('h2', t('New chapters')), h('span.mini-chip', icon('extension'), d.source.title || d.source.name),
      d.source.sourceId && h('a.btn.text.state', { href: `#/finder?${new URLSearchParams({ source: d.source.plugin, item: d.source.sourceId })}` }, t('View source')), match,
      d.source.linked && button(t('Remove source link'), { variant: 'text', icon: 'link_off', onclick: async () => {
        try { await api.unlinkFinderSource(s.id); load(); } catch (e) { snackbar(e.message); }
      } }));
    let body;
    if (!f) {
      let auto = true;
      const follow = button(t('Follow'), { icon: 'add_alert', onclick: async () => {
        follow.disabled = true;
        try {
          const r = await api.followSeries(s.id, auto);
          snackbar(r.found ? plural(r.found, 'Following – found {found} new chapter{value2}', 'Following – found {found} new chapters{value2}', { found: r.found, value2: auto ? t(', downloading now') : '' }) : t('Following – you’ll get new chapters as they come out'));
          load();
        } catch (err) {
          snackbar(err.message, { duration: 6000 });
          follow.disabled = false;
        }
      } });
      body = h('div.follow-card',
        icon('notifications_none'),
        h('div.text',
          h('div.body-large', t('Get new chapters automatically')),
          h('div.body-small.muted', t('Follow this entry to check for new chapters every few hours.')),
          h('label.follow-auto', toggleSwitch(true, (v) => (auto = v), t('Download new chapters automatically')), h('span.body-medium', t('Download them automatically')))),
        h('div.follow-actions', follow));
    } else {
      const status = [
        f.lastCheckedAt ? t('checked {value}', { value: timeAgo(f.lastCheckedAt) }) : t('not checked yet'),
        f.lastNewAt && t('last new chapter {value}', { value: timeAgo(f.lastNewAt) }),
        f.library && t('saves to {library}', { library: f.library }),
      ].filter(Boolean).join(' · ');
      const check = button(t('Check now'), { variant: 'text', icon: 'refresh', onclick: async () => {
        check.disabled = true;
        try {
          const r = await api.checkFollow(f.id);
          snackbar(r.found ? plural(r.found, 'Found {found} new chapter', 'Found {found} new chapters', { found: r.found }) : t('No new chapters yet'));
          load();
        } catch (err) {
          snackbar(err.message, { duration: 6000 });
        } finally {
          check.disabled = false;
        }
      } });
      body = h('div.follow-card.following',
        icon('notifications_active', 'filled'),
        h('div.text',
          h('div.body-large', t('Following')),
          h('div.body-small.muted', status),
          f.lastError && h('div.body-small', { style: { color: 'var(--md-error)' } }, t('Last check failed: {lastError}', { lastError: f.lastError })),
          h('label.follow-auto',
            toggleSwitch(f.autoDownload, async (v) => {
              try {
                await api.updateFollow(f.id, { autoDownload: v });
                snackbar(v ? t('New chapters will download automatically') : t('New chapters will show in Updates without downloading'));
              } catch (err) {
                snackbar(err.message, { duration: 6000 });
              }
            }, t('Download new chapters automatically')),
            h('span.body-medium', t('Download new chapters automatically')))),
        h('div.follow-actions', check,
          iconButton('notifications_off', t('Unfollow'), async () => {
            await api.unfollow(f.id);
            snackbar(t('Unfollowed'));
            load();
          })));
    }

    const active = d.active.length > 0 && h('div.follow-downloads',
      h('div.label-large', h('span.pulse-dot'), plural(d.active.length, 'Downloading {length} file', 'Downloading {length} files', { length: d.active.length })),
      ...d.active.map((a) => {
        const pct = a.total ? Math.round((a.received / a.total) * 100) : null;
        const state = a.status === 'queued' ? t('Waiting in the queue') : pct != null ? t('{pct}% · {value} of {value2}', { pct: pct, value: formatBytes(a.received), value2: formatBytes(a.total) }) : formatBytes(a.received || 0);
        return h('div.follow-dl',
          h('div.text',
            h('div.body-medium', a.label),
            h('div.body-small.muted', [state, !a.mine && a.by && t('for {by}', { by: a.by })].filter(Boolean).join(' · '))),
          h('div.progress', { class: pct == null ? 'indeterminate' : '' }, h('span', { style: { width: pct != null ? `${pct}%` : '' } })));
      }));
    const recent = f && d.updates.length > 0 && h('div.follow-updates',
      h('div.label-large', t('Recently found')),
      ...d.updates.map((u) => h('div.body-small', icon(u.queued ? 'download_done' : 'new_releases'), `${u.label} · ${timeAgo(u.foundAt)}${u.queued ? '' : t(' · not downloaded')}`)));

    box.replaceChildren(...[head, body, active, recent].filter(Boolean));
    box.hidden = false;
  }

  load();
  return box;
}
