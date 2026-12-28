// Which animation belongs to a navigation. No imports and no side effects, so it can be tested
// without a browser; router.js runs the transition and css/motion.css draws it.

const isReader = (path) => /^\/(read|shared)\//.test(path || '');
const isSettings = (path) => /^\/settings(\/|$)/.test(path || '');
const base = (path) => (path || '').split('?')[0];

/**
 * @param from,to route paths, with their query
 * @param back whether the browser went back in history
 * @param sideBySide whether settings shows its list beside the panel (wide screens)
 */
export function transitionKind(from, to, { back = false, sideBySide = false } = {}) {
  if (isReader(from) !== isReader(to)) return isReader(to) ? 'book-open' : 'book-close';
  // The next chapter, or the same page with other filters: nothing moved, so nothing slides.
  if (isReader(to) || base(from) === base(to)) return 'fade';
  if (isSettings(from) && isSettings(to)) return sideBySide ? 'panel' : back ? 'back' : 'forward';
  if (isSettings(to)) return 'settings-in';
  if (isSettings(from)) return 'settings-out';
  return back ? 'back' : 'forward';
}

/**
 * popstate also fires when a link is clicked, not only for back and forward. Entries carry their
 * position; one without a position was just created.
 */
export function historyStep(state, position) {
  const at = state?.flyleafAt;
  return Number.isInteger(at) ? { position: at, back: at < position, created: false }
    : { position: position + 1, back: false, created: true };
}

export const readerBookId = (path) => (path || '').match(/^\/read\/(\d+)/)?.[1] || null;
export const seriesId = (path) => (path || '').match(/^\/series\/(\d+)/)?.[1] || null;

/** Does this link open that book (whatever list or place it opens at)? */
export const opensBook = (href, id) => new RegExp(`^#/read/${id}(?:\\?|$)`).test(href || '');
