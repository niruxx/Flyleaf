// App-wide motion: scroll reveal, cover tilt & sheen, direction-aware page
// transitions and the circular theme reveal. Everything is skipped when the user
// turns animations off or the system asks for reduced motion.

import { motionEnabled } from './theme.js';
import { transitionKind, readerBookId, seriesId, opensBook } from './transitions.js';

const fine = matchMedia('(hover: hover) and (pointer: fine)');

// ---------------------------------------------------------------------------
// Scroll reveal: content below the fold rises in as it scrolls into view.
// (Content visible on arrival is animated by .stagger / .enter instead.)

const REVEAL = [
  '.grid > *', '.shelf > *', '.section', '.settings-group', '.download-row', '.source-card',
  '.resume-card', '.vol-row', '.finder-section', '.upload-row', '.info-card',
].join(',');

let io = null;
let batch = [];
let flush = 0;

function onIntersect(entries) {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    io.unobserve(e.target);
    batch.push(e.target);
  }
  if (batch.length && !flush) {
    flush = requestAnimationFrame(() => {
      // Items that arrive together cascade.
      batch.forEach((el, i) => {
        el.style.setProperty('--reveal-delay', `${Math.min(i, 10) * 35}ms`);
        el.classList.add('revealed');
      });
      batch = [];
      flush = 0;
    });
  }
}

function watch(root) {
  if (!motionEnabled() || !('IntersectionObserver' in window)) return;
  io ||= new IntersectionObserver(onIntersect, { rootMargin: '0px 0px -6% 0px', threshold: 0.01 });
  const vh = innerHeight;
  const els = root.matches?.(REVEAL) ? [root] : [];
  els.push(...(root.querySelectorAll?.(REVEAL) || []));
  for (const el of els) {
    if (el.dataset.revealSeen) continue;
    el.dataset.revealSeen = '1';
    // Only hide what starts off-screen, so nothing visible ever flickers.
    const top = el.getBoundingClientRect().top;
    if (top > vh) {
      el.classList.add('reveal');
      io.observe(el);
    }
  }
}

function initReveal() {
  const view = document.getElementById('view');
  if (!view) return;
  let pending = new Set();
  let raf = 0;
  new MutationObserver((records) => {
    for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1) pending.add(n);
    if (!raf) {
      raf = requestAnimationFrame(() => {
        raf = 0;
        const nodes = pending;
        pending = new Set();
        for (const n of nodes) if (n.isConnected) watch(n);
      });
    }
  }).observe(view, { childList: true, subtree: true });
}

// ---------------------------------------------------------------------------
// Cover tilt & sheen on hover (mouse only).

function initTilt() {
  let current = null;
  let raf = 0;
  let last = null;
  const reset = (el) => {
    el.style.removeProperty('--rx');
    el.style.removeProperty('--ry');
    el.classList.remove('tilting');
  };
  document.addEventListener('pointermove', (e) => {
    if (!fine.matches || !motionEnabled() || e.pointerType !== 'mouse') return;
    const cover = e.target.closest?.('.tile .cover, .series-hero .cover-col .cover, .finder-detail-top .cover');
    if (current && current !== cover) reset(current);
    current = cover;
    if (!cover) return;
    last = e;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      if (!current || !last) return;
      const r = current.getBoundingClientRect();
      const x = (last.clientX - r.left) / r.width;
      const y = (last.clientY - r.top) / r.height;
      current.classList.add('tilting');
      current.style.setProperty('--rx', `${((0.5 - y) * 7).toFixed(2)}deg`);
      current.style.setProperty('--ry', `${((x - 0.5) * 9).toFixed(2)}deg`);
      current.style.setProperty('--mx', `${(x * 100).toFixed(1)}%`);
      current.style.setProperty('--my', `${(y * 100).toFixed(1)}%`);
    });
  }, { passive: true });
  document.addEventListener('pointerleave', () => current && reset(current), true);
  document.addEventListener('scroll', () => current && reset(current), { passive: true, capture: true });
}

// ---------------------------------------------------------------------------
// Page transitions. The kind of navigation goes on <html data-nav>, and css/motion.css animates it.
// Books grow out of their cover when opened and shrink back into it when closed.

let clicked = null; // the last link or button used: which of several covers to grow from
let fromArtwork = false; // the open book was started from the artwork of its series page
let cleanUp = null;

const onScreen = (el) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
};

function bookCover(id) {
  const view = document.getElementById('view');
  const links = [...view.querySelectorAll('a[href^="#/read/"]')].filter((a) => opensBook(a.getAttribute('href'), id));
  if (clicked?.isConnected) links.sort((a, b) => b.contains(clicked) - a.contains(clicked));
  const covers = links.map((a) => a.querySelector('.cover') || a.closest('.tile, .resume-card')?.querySelector('.cover'));
  const art = view.querySelector('.series-hero .cover');
  return (fromArtwork ? [art, ...covers] : [...covers, art]).find((el) => el && onScreen(el)) || null;
}

/** Entrance animations would leave the cover half transparent when the transition hands over. */
function settle(el) {
  for (let node = el; node && node.id !== 'view'; node = node.parentElement) {
    for (const a of node.getAnimations()) if (a.effect?.getComputedTiming().endTime !== Infinity) a.finish();
  }
}

/**
 * Run `update` (which draws the next page) as an animated transition.
 * Resolves once the new page is in place, not when the animation ends.
 */
export async function transition({ from, to, back }, update) {
  cleanUp?.();
  const root = document.documentElement;
  const shown = (selector) => Boolean(document.querySelector(selector)?.getClientRects().length);
  const kind = transitionKind(from, to, { back, sideBySide: shown('.settings-nav') && shown('.settings-panel') });

  if (!document.startViewTransition) {
    // Older browsers: a plain fade.
    const view = document.getElementById('view');
    await view.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 110, fill: 'forwards' }).finished
      .then((a) => a.cancel()).catch(() => {});
    const drawn = update();
    view.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
    return drawn;
  }

  const named = new Map();
  const name = (el, value) => {
    if (!el) return;
    if (!named.has(el)) named.set(el, el.style.viewTransitionName);
    el.style.viewTransitionName = value;
  };
  const finish = () => {
    if (cleanUp !== finish) return;
    cleanUp = null;
    for (const [el, before] of named) el.style.viewTransitionName = before;
    delete root.dataset.nav;
  };
  cleanUp = finish;
  root.dataset.nav = kind;
  if (kind === 'book-open') fromArtwork = Boolean(clicked?.isConnected && clicked.closest('.series-hero'));
  if (kind === 'book-open') name(bookCover(readerBookId(to)), 'book-page');
  const art = document.querySelector('.series-hero .cover');
  // Scrolled past the artwork: don't fly it in from outside the screen.
  if (art && !onScreen(art)) name(art, 'none');

  let ready;
  const drawn = new Promise((resolve) => (ready = resolve));
  const vt = document.startViewTransition(async () => {
    // Snapshot once the new page has content, or after a short cap: pages show skeletons while
    // loading, so the screen never freezes waiting on the network. Closing a book waits a little
    // longer, so there is a cover to land on.
    await Promise.race([update(), new Promise((r) => setTimeout(r, kind === 'book-close' ? 240 : 140))]);
    if (cleanUp === finish) {
      const landing = kind === 'book-close' ? bookCover(readerBookId(from))
        : seriesId(from) && !seriesId(to) ? document.querySelector(`#view a.tile[href="#/series/${seriesId(from)}"] .cover`) : null;
      if (landing && onScreen(landing)) {
        settle(landing);
        name(landing, kind === 'book-close' ? 'book-page' : 'hero-cover');
      }
    }
    ready();
  });
  vt.ready.catch(() => {}); // skipped, because another navigation started or the tab is hidden
  vt.updateCallbackDone.catch(() => {}).then(ready);
  vt.finished.catch(() => {}).then(finish);
  await drawn;
}

/** Animate a change to the frame around the page, like collapsing the sidebar. */
export function reshape(change) {
  if (!document.startViewTransition || !motionEnabled()) return change();
  cleanUp?.();
  const root = document.documentElement;
  const finish = () => {
    if (cleanUp !== finish) return;
    cleanUp = null;
    delete root.dataset.nav;
  };
  cleanUp = finish;
  root.dataset.nav = 'frame';
  const vt = document.startViewTransition(change);
  vt.ready.catch(() => {});
  vt.finished.catch(() => {}).then(finish);
}

// ---------------------------------------------------------------------------
// Theme changes ripple out from where you clicked.

export function themeReveal(event, change) {
  const reduce = !motionEnabled() || !document.startViewTransition;
  if (reduce) return change();
  const x = event?.clientX ?? innerWidth - 40;
  const y = event?.clientY ?? 32;
  const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  cleanUp?.();
  document.documentElement.dataset.nav = 'theme';
  const vt = document.startViewTransition(() => change());
  vt.ready.then(() => {
    document.documentElement.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
      { duration: 520, easing: 'cubic-bezier(0.2, 0, 0, 1)', pseudoElement: '::view-transition-new(root)' },
    );
  }).catch(() => {});
  vt.finished.catch(() => {}).then(() => document.documentElement.dataset.nav === 'theme' && delete document.documentElement.dataset.nav);
}

// ---------------------------------------------------------------------------
// Closing animations for dialogs, sheets, menus and snackbars.

/** Play the element's exit animation (class `leaving`), then run `done`. */
export function leave(el, done) {
  if (!el?.isConnected || !motionEnabled()) return done();
  if (el.classList.contains('leaving')) return;
  el.classList.add('leaving');
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    done();
  };
  el.addEventListener('animationend', (e) => e.target === el && finish());
  setTimeout(finish, 320); // in case the animation never runs
}

export function initMotion() {
  // Where transitions exist they bring the reader in, so it needs no entrance of its own.
  document.documentElement.classList.toggle('page-transitions', Boolean(document.startViewTransition));
  document.addEventListener('click', (e) => { clicked = e.target.closest?.('a, button') || null; }, true);
  initReveal();
  initTilt();
}
