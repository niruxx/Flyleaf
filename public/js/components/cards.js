import { t, plural } from '../i18n.js';
// Series cards, volume cards and "continue reading" cards.

import { h, icon, cover, markHero, onContext, timeAgo } from '../ui.js';
import { seriesActions, bookActions } from './actions.js';
import { languageBadge } from './language-badge.js';
import { contentRatingBadge } from './content-rating-badge.js';
import { session } from '../router.js';
import { catalogPrefs } from '../catalog-prefs.js';

const artwork = item => catalogPrefs(session.user).showCovers ? item : { ...item, coverUrl: null };

function moreButton(onOpen) {
  return h('button.more', {
    type: 'button',
    'aria-label': t('More actions'),
    title: t('More actions'),
    onclick: (e) => {
      e.preventDefault();
      e.stopPropagation();
      onOpen(e.currentTarget);
    },
  }, icon('more_vert'));
}

export function seriesCard(s, { onChange } = {}) {
  const unread = s.count != null ? s.count - (s.readCount || 0) : null;
  const finished = s.count > 0 && unread === 0;
  const coverEl = cover({ ...artwork(s), title: s.name }, { finished, count: unread > 0 && s.count > 1 ? unread : undefined });
  const sub = [s.authors?.[0], s.count != null ? plural(s.count, '{count} item', '{count} items', { count: s.count }) : null].filter(Boolean).join(' · ');
  const el = h('a.tile', { href: `#/series/${s.id}`, title: s.name, onclick: () => markHero(coverEl) },
    coverEl,
    moreButton((btn) => seriesActions(btn, s, { onChange })),
    h('div.t-title', s.name),
    h('div.card-badges', languageBadge(s.languages), contentRatingBadge(s)),
    h('div.t-sub', sub || s.libraryName || ''),
  );
  onContext(el, (at) => seriesActions(el, s, { onChange, at }));
  return el;
}

export function volumeCard(b, { series, onChange } = {}) {
  const p = b.progress;
  let sub;
  if (p?.finished) sub = t('Finished');
  else if (p && p.percent > 0) sub = `${Math.round(p.percent * 100)}% · ${timeAgo(p.updatedAt)}`;
  else if (b.format === 'audio') sub = b.pageCount > 1 ? t('Audiobook · {pageCount} tracks', { pageCount: b.pageCount }) : t('Audiobook');
  else if (b.pageCount) sub = t('{pageCount} pages', { pageCount: b.pageCount });
  else sub = b.format.toUpperCase();
  const el = h('a.tile', { href: `#/read/${b.id}`, title: b.title },
    cover({ ...artwork(b), title: b.label }),
    moreButton((btn) => bookActions(btn, b, { series, onChange })),
    h('div.t-title', b.label),
    h('div.card-badges', languageBadge(b.language), contentRatingBadge(b)),
    h('div.t-sub', sub),
  );
  onContext(el, (at) => bookActions(el, b, { series, onChange, at }));
  return el;
}

/** Where you are in a book, in a few words: the page for comics and PDFs, the unit for series. */
export function readingPosition(book) {
  const p = book.progress;
  const unit = book.series && book.label !== book.series && book.label !== book.title ? book.label : null;
  const page = book.engine === 'pages' && book.pageCount && p?.page != null
    ? t('Page {value} of {pageCount}', { value: p.page + 1, pageCount: book.pageCount }) : null;
  return unit || page || book.author || '';
}

/** A cover on the “Continue reading” shelf. The cover resumes; the title opens the series. */
export function resumeCard(book, { onChange } = {}) {
  const pct = Math.round((book.progress?.percent || 0) * 100);
  const title = book.series || book.title;
  const el = h('article.tile.resume-tile', { title: `${title} · ${timeAgo(book.progress?.updatedAt)}` },
    h('a.resume-cover', { href: `#/read/${book.id}`, 'aria-label': t('Resume {title}', { title }) },
      cover({ ...artwork(book), title }, { showProgress: false }),
      h('span.resume-play', icon('play_arrow', 'filled'))),
    moreButton((btn) => bookActions(btn, book, { onChange })),
    h('a.t-title', { href: book.seriesId ? `#/series/${book.seriesId}` : `#/read/${book.id}` }, title),
    h('div.t-sub', readingPosition(book)),
    h('div.resume-progress', { role: 'progressbar', 'aria-label': t('Reading progress'), 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100 },
      h('div.progress', h('span', { style: { width: `${pct}%` } })), h('span', `${pct}%`)),
  );
  onContext(el, (at) => bookActions(el, book, { onChange, at }));
  return el;
}
