const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

async function load() {
  const module = new vm.SourceTextModule(fs.readFileSync('public/js/transitions.js', 'utf8'));
  await module.link(() => { throw new Error('transitions.js must stay free of imports'); });
  await module.evaluate();
  return module.namespace;
}

test('each navigation gets its own transition', async () => {
  const { transitionKind: kind } = await load();
  assert.equal(kind('/series/4', '/read/9?list=2'), 'book-open');
  assert.equal(kind('/read/9', '/series/4', { back: true }), 'book-close');
  assert.equal(kind('/read/9', '/read/10'), 'fade', 'the next chapter does not close the book');
  assert.equal(kind('/library?sort=name', '/library?sort=added'), 'fade');
  assert.equal(kind('/', '/settings'), 'settings-in');
  assert.equal(kind('/settings/account', '/', { back: true }), 'settings-out');
  assert.equal(kind('/settings/account', '/settings/fonts', { sideBySide: true }), 'panel');
  assert.equal(kind('/settings', '/settings/fonts'), 'forward', 'phones show one or the other');
  assert.equal(kind('/settings/fonts', '/settings', { back: true }), 'back');
  assert.equal(kind('/', '/library'), 'forward');
  assert.equal(kind('/library', '/', { back: true }), 'back');
});

test('clicking a link counts as forward although it fires popstate', async () => {
  const { historyStep } = await load();
  const plain = (value) => JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(historyStep(null, 3)), { position: 4, back: false, created: true });
  assert.deepEqual(plain(historyStep({ flyleafAt: 2 }, 3)), { position: 2, back: true, created: false });
  assert.deepEqual(plain(historyStep({ flyleafAt: 4 }, 3)), { position: 4, back: false, created: false });
});

test('covers match only their own book', async () => {
  const { opensBook, readerBookId } = await load();
  assert.equal(opensBook('#/read/12?list=3', '12'), true);
  assert.equal(opensBook('#/read/12', '12'), true);
  assert.equal(opensBook('#/read/123', '12'), false);
  assert.equal(opensBook('#/read/12', readerBookId('/shared/abc')), false);
});

test('every transition kind is drawn', async () => {
  const css = fs.readFileSync('public/css/motion.css', 'utf8');
  const kinds = [...fs.readFileSync('public/js/transitions.js', 'utf8').matchAll(/'(book-\w+|settings-\w+|fade|panel|back|forward)'/g)].map((m) => m[1]);
  assert.ok(new Set(kinds).size >= 8);
  for (const kind of new Set(kinds)) assert.match(css, new RegExp(`data-nav='${kind}'\\]`), kind);
});
