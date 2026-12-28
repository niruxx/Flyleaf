import { t } from './i18n.js';
// Hash router, shared session state and animated route transitions.

import { motionEnabled } from './theme.js';
import { transition } from './motion.js';
import { historyStep } from './transitions.js';

export const session = { user: null };

const routes = [];
let leaveHandlers = [];
let renderToken = 0;
let currentPath = null;
let prevPath = null;
let readReturnPath = null;
const listeners = new Set();
const viewStates = new Map();
let viewAccount;

export function rememberView(key, snapshot) {
  const account = session.user?.id;
  onLeave(() => {
    if (account == null || session.user?.id !== account) return;
    viewStates.delete(key);
    viewStates.set(key, snapshot());
    if (viewStates.size > 40) viewStates.delete(viewStates.keys().next().value);
  });
  return viewStates.get(key);
}

/** The route shown before the current one (null on first load). */
export const previousPath = () => prevPath;
export const readerReturnPath = () => readReturnPath;
export const currentRoute = () => currentPath;
/** Called after every route render with the matched route info. */
export const onRoute = (fn) => listeners.add(fn);

export function route(pattern, handler, { bare = false, nav = null, auth = true } = {}) {
  const keys = [];
  const re = new RegExp(
    `^${pattern.replace(/\/:(\w+)\??/g, (m, k) => {
      keys.push(k);
      return m.endsWith('?') ? '(?:/([^/]+))?' : '/([^/]+)';
    })}/?$`,
  );
  routes.push({ re, keys, handler, bare, nav, auth });
}

/** Register cleanup for the current view (event listeners, timers…). */
export function onLeave(fn) {
  leaveHandlers.push(fn);
}

// Every history entry carries its position, to tell going back from going forward.
let position = history.state?.flyleafAt ?? 0;
let goingBack = false;
const place = () => ({ flyleafAt: position });

export function navigate(path, { replace = false } = {}) {
  const hash = `#${path}`;
  if (replace) history.replaceState(place(), '', hash);
  else if (location.hash !== hash) {
    position++;
    history.pushState(place(), '', hash);
  }
  render();
}

export const isAdmin = () => session.user?.role === 'admin';
export const prefs = () => session.user?.prefs || {};

function resolve() {
  const [path = '/', query = ''] = (location.hash.replace(/^#/, '') || '/').split('?');
  const params = { query: new URLSearchParams(query) };
  for (const r of routes) {
    const m = path.match(r.re);
    if (m) {
      r.keys.forEach((k, i) => (params[k] = m[i + 1] != null ? decodeURIComponent(m[i + 1]) : undefined));
      return { r, params, path, full: location.hash.replace(/^#/, '') || '/' };
    }
  }
  return null;
}

export async function render() {
  const token = ++renderToken;
  const back = goingBack;
  goingBack = false;
  if (history.state?.flyleafAt == null) history.replaceState(place(), '');
  const match = resolve();
  if (!match) return navigate('/', { replace: true });
  if (match.r.auth && !session.user) return navigate('/login', { replace: true });
  // New accounts go through the setup wizard first.
  if (session.user?.prefs?.onboarded === false && match.path !== '/welcome' && match.r.auth) return navigate('/welcome', { replace: true });

  const run = async () => {
    if (token !== renderToken) return; // a newer navigation took over before this one was drawn
    for (const fn of leaveHandlers.splice(0)) {
      try {
        fn();
      } catch (e) {
        console.error(e);
      }
    }
    if (viewAccount !== session.user?.id) {
      viewStates.clear();
      readReturnPath = null;
      viewAccount = session.user?.id;
    }
    if (match.full !== currentPath) {
      if (match.path.startsWith('/read/') && !currentPath?.startsWith('/read/')) {
        readReturnPath = currentPath && routes.some(r => r.auth && !r.bare && r.re.test(currentPath.split('?')[0])) ? currentPath : null;
      }
      prevPath = currentPath;
      currentPath = match.full;
    }
    // Dialogs, sheets and menus live on <body>; don't let them leak into the next page.
    document.querySelectorAll('dialog[open]').forEach((d) => d.close());
    document.querySelectorAll('.menu, .sel-toolbar').forEach((m) => m.remove());
    document.body.classList.toggle('bare', match.r.bare);
    document.body.classList.remove('drawer-open');
    const view = document.getElementById('view');
    view.replaceChildren();
    window.scrollTo(0, 0);
    for (const fn of listeners) fn(match);
    try {
      await match.r.handler(view, match.params, () => token !== renderToken);
    } catch (err) {
      console.error(err);
      if (token !== renderToken) return;
      const { h, icon } = await import('./ui.js');
      view.replaceChildren(
        h('div.empty', icon('error'), h('h2.title-large', t('Something went wrong')), h('p.body-medium', err.message), h('a.btn.tonal', { href: '#/' }, t('Go home'))),
      );
    }
  };

  if (currentPath !== null && motionEnabled()) await transition({ from: currentPath, to: match.full, back }, run);
  else await run();
}

addEventListener('popstate', () => {
  const step = historyStep(history.state, position);
  position = step.position;
  goingBack = step.back;
  if (step.created) history.replaceState(place(), '');
  render();
});
history.scrollRestoration = 'manual';
