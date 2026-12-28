import { t, plural } from '../i18n.js';
// "Details" for one book or volume: file, metadata and your reading history.

import { api, can, downloadUrl } from '../api.js';
import { session, navigate, isAdmin } from '../router.js';
import { h, icon, button, cover, dialog, formatBytes, formatDuration, timeAgo, copyText, loading, stagger } from '../ui.js';
import { positionHistory } from './position-history.js';
import { editReflection } from './reflection.js';
import { seriesCard } from './cards.js';
import { languageName } from '../languages.js';

const FORMAT_LABEL = {
  epub: 'EPUB', mobi: 'MOBI', azw3: 'AZW3', fb2: 'FB2', get txt() { return t('Plain text'); }, get docx() { return t('Word (DOCX)'); }, get rtf() { return t('Rich text (RTF)'); }, pdf: 'PDF',
  get cbz() { return t('Comic archive (CBZ)'); }, get cbr() { return t('Comic archive (CBR)'); }, get cb7() { return t('Comic archive (CB7)'); }, get cbt() { return t('Comic archive (CBT)'); }, get folder() { return t('Image folder'); },
};
const date = (ts) => (ts ? new Date(ts).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
const day = (d) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—');

/** Circular progress that sweeps to its value. */
function ring(percent) {
  const r = 34;
  const c = 2 * Math.PI * r;
  const pct = Math.round(percent * 100);
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 80 80');
  for (const cls of ['ring-track', 'ring-arc']) {
    const circle = document.createElementNS(NS, 'circle');
    for (const [k, v] of Object.entries({ class: cls, cx: 40, cy: 40, r })) circle.setAttribute(k, v);
    svg.append(circle);
  }
  const arc = svg.lastChild;
  arc.style.strokeDasharray = `${c}`;
  arc.style.strokeDashoffset = `${c}`;
  requestAnimationFrame(() => requestAnimationFrame(() => (arc.style.strokeDashoffset = `${c * (1 - percent)}`)));
  return h('div.ring', svg, h('div.ring-label', h('strong', `${pct}%`), h('span', pct >= 100 ? 'finished' : 'read')));
}

function facts(rows) {
  return h('div.info-facts', rows.filter(Boolean).map(([k, v, opts = {}]) =>
    h('div.info-fact', h('div.k', k), h('div.v', opts.mono ? h('span.mono', v) : v, opts.copy && h('button.copy-mini', { type: 'button', title: t('Copy'), onclick: () => copyText(opts.copy) }, icon('content_copy'))))));
}

export async function showBookInfo(bookId) {
  const body = h('div.book-info', loading());
  await dialog({
    label: t('Details'),
    className: 'wide fullscreen-compact info-dialog',
    showClose: true,
    content: body,
    onOpen: async (dlg, close) => {
      let b;
      try {
        b = await api.bookInfo(bookId);
      } catch (e) {
        body.replaceChildren(h('div.form-error', icon('error'), e.message));
        return;
      }
      body.replaceChildren(render(b, close));
    },
  });
}

function render(b, close) {
  const r = b.reading;
  const m = b.meta;
  const writers = (m.people || []).filter((p) => /writer|author|story/i.test(p.role)).map((p) => p.name);
  const artists = (m.people || []).filter((p) => !/writer|author|story/i.test(p.role)).map((p) => `${p.name}${p.role ? ` (${p.role})` : ''}`);
  const started = r.percent > 0 || r.seconds > 0;
  const readLabel = r.finished ? t('Read again') : started ? t('Continue') : t('Read');

  const chips = [
    h('span.mini-chip', icon('description'), FORMAT_LABEL[b.format] || b.format.toUpperCase()),
    b.pageCount ? h('span.mini-chip', icon('auto_stories'), t('{pageCount} pages', { pageCount: b.pageCount })) : null,
    b.size ? h('span.mini-chip', icon('hard_drive'), formatBytes(b.size)) : null,
    h('span.mini-chip', icon('translate'), languageName(m.language) || t('Unknown language')),
  ];

  const readingFacts = facts([
    [t('Started'), r.startedAt ? date(r.startedAt) : t('Not yet')],
    [t('Last read'), r.lastReadAt ? timeAgo(r.lastReadAt) : '—'],
    [t('Time spent'), r.seconds ? formatDuration(r.seconds) : '—'],
    [t('Reading days'), r.days ? plural(r.days, '{days} day{value2}', '{days} days{value2}', { days: r.days, value2: r.firstDay && r.firstDay !== r.lastDay ? ` · ${day(r.firstDay)} – ${day(r.lastDay)}` : '' }) : '—'],
    r.remainingSeconds && [t('Time left'), t('about {value} at your pace', { value: formatDuration(r.remainingSeconds) })],
    b.engine === 'pages' && r.page != null && b.pageCount && [t('Position'), t('Page {value} of {pageCount}', { value: r.page + 1, pageCount: b.pageCount })],
    [t('Highlights & notes'), String(r.highlights)],
    [t('Bookmarks'), String(r.bookmarks)],
  ]);

  const metaFacts = facts([
    b.series && b.series !== b.title && [t('Series'), b.series],
    b.volume != null && [t('Volume'), String(b.volume)],
    b.chapter != null && [t('Chapter'), String(b.chapter)],
    writers.length && [t('Written by'), writers.join(', ')],
    artists.length && [t('Art & more'), artists.join(', ')],
    m.publisher && [t('Publisher'), m.publisher],
    m.year && [t('Published'), String(m.year)],
    m.isbn && ['ISBN', h('a', { href: `https://openlibrary.org/isbn/${m.isbn}`, target: '_blank', rel: 'noopener noreferrer' }, m.isbn), { copy: m.isbn }],
    m.ageRating && [t('Age rating'), m.ageRating],
  ]);

  const fileFacts = facts([
    [t('File name'), b.file.name, { mono: true, copy: b.file.name }],
    isAdmin() && b.file.path && [t('Location'), b.file.path, { mono: true, copy: b.file.path }],
    !isAdmin() && [t('Folder'), b.file.relPath.split(/[\\/]/).slice(0, -1).join('/') || '/', { mono: true }],
    b.library && [t('Library'), h('a', { href: `#/library/${b.library.id}`, onclick: () => close() }, b.library.name)],
    [t('Format'), FORMAT_LABEL[b.format] || b.format],
    [t('Size'), b.size ? t('{value} ({value2} bytes)', { value: formatBytes(b.size), value2: b.size.toLocaleString() }) : '—'],
    [t('Added'), `${date(b.file.addedAt)} · ${timeAgo(b.file.addedAt)}`],
    [t('File modified'), date(b.file.modifiedAt)],
  ]);

  const genres = [...(m.genres || []), ...(m.tags || [])].slice(0, 16);

  return h('div.info-body',
    h('div.info-top',
      cover({ ...b, title: b.label }, { showProgress: false }),
      h('div.info-headline',
        b.series && b.series !== b.title && h('a.label-large.info-series', { href: `#/series/${b.seriesId}`, onclick: () => close() }, b.series),
        h('h2.headline-small', b.title),
        writers.length > 0 && h('p.title-small.muted', writers.join(', ')),
        h('div.info-chips', chips),
        h('div.info-actions',
          button(readLabel, { icon: r.finished ? 'replay' : 'play_arrow', onclick: () => {
            close();
            navigate(`/read/${b.id}`);
          } }),
          button(t('Reading positions'), { variant: 'text', icon: 'history', onclick: () => positionHistory(b) }),
          button(t('Reflect'), { variant: 'text', icon: 'edit_note', onclick: () => editReflection({ book: b }) }),
          can(session.user, 'download') && h('a.btn.tonal.state', { href: downloadUrl(b), download: '' }, icon('download'), t('Download')),
          can(session.user, 'download') && ['mobi', 'azw3'].includes(b.format) && h('a.btn.tonal.state', { href: `${downloadUrl(b)}?format=epub`, download: '' }, icon('download'), t('Download EPUB for KOReader')),
        ),
      ),
      ring(r.finished ? 1 : r.percent),
    ),
    b.description && h('p.body-medium.info-desc', b.description),
    genres.length > 0 && h('div.chip-set.info-genres', genres.map((g) => h('span.chip.static', g))),
    h('div.info-grid',
      h('section.info-card', h('h3', icon('schedule'), t('Your reading')), readingFacts),
      metaFacts.children.length > 0 && h('section.info-card', h('h3', icon('library_books'), t('About this book')), metaFacts),
      h('section.info-card.wide', h('h3', icon('folder_open'), t('File')), fileFacts),
    ),
    recommendations(b, close),
  );
}

/** "You might also like": series similar to this book's, loaded after the sheet opens. */
function recommendations(b, close) {
  const section = h('section.info-recs', { hidden: true });
  if (!b.seriesId) return section;
  api.similarSeries(b.seriesId, 12).then((list) => {
    if (!list.length) return;
    const shelf = stagger(h('div.shelf', list.map((s) => seriesCard(s))));
    // Opening a suggestion leaves the sheet.
    shelf.addEventListener('click', (e) => e.target.closest('a[href^="#/series/"]') && close());
    section.append(h('h3', icon('recommend'), t('You might also like')), shelf);
    section.hidden = false;
  }).catch(() => {});
  return section;
}
