const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flyleaf-search-'));
process.env.FLYLEAF_DATA_DIR = dir;
const { db } = require('../server/db');
// The logger may still be opening its file when the last test ends.
process.on('exit', () => { db.close(); fs.rmSync(dir, { recursive: true }); });
const { rankLibrary } = require('../server/search');

test('rank normalized book titles before partial series matches and limit only after ranking', () => {
  db.exec(`
    INSERT INTO libraries(id,name,path,kind,created_at) VALUES (1,'Books','/books','books',0);
    INSERT INTO series(id,library_id,key,name,created_at,updated_at) VALUES
      (1,1,'a','Cafe Society Companion',0,0), (2,1,'b','Stories',0,0),
      (3,1,'c','The Cafe Society',0,0);
    WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<401)
    INSERT INTO books(library_id,series_id,path,rel_path,format,title,added_at,updated_at)
      SELECT 1,1,i,i,'epub','Cafe Society Companion',0,0 FROM n;
    INSERT INTO books(id,library_id,series_id,path,rel_path,format,title,added_at,updated_at)
      VALUES (402,1,2,'exact','exact','epub','Café—Society!',0,0), (403,1,3,'own','own','epub','Volume 1',0,0);
  `);
  const options = { limit: 2, includeBooks: true };
  const result = rankLibrary({}, 'cafe society', options);
  assert.deepEqual(result.seriesIds, [2, 3]);
  assert.equal(result.bookIds[0], 402);
  assert.deepEqual(rankLibrary({ visibleLibraryIds: [] }, 'cafe society', options), { seriesIds: [], bookIds: [] });
});

test('series titles win ties, unavailable series are skipped, and OPDS search is ranked', async () => {
  db.exec(`
    INSERT INTO series(id,library_id,key,name,created_at,updated_at) VALUES
      (11,1,'k','Arrakis Tales',0,0), (12,1,'l','Dune',0,0),
      (13,1,'m','Dune',0,0), (14,1,'n','Children of Dune',0,0);
    INSERT INTO books(library_id,series_id,path,rel_path,format,title,missing,added_at,updated_at) VALUES
      (1,11,'k','k','epub','Dune',0,0,0), (1,12,'l','l','epub','Volume 1',0,0,0),
      (1,13,'m','m','epub','Dune',1,0,0), (1,14,'n','n','epub','Volume 1',0,0,0);
  `);
  assert.deepEqual(rankLibrary({}, 'dune', { limit: 3 }).seriesIds, [12, 11, 14]);

  const { router } = require('../server/opds');
  const search = (route, query) => new Promise((resolve, reject) => {
    const layer = router.stack.find((l) => l.route?.path === route);
    const res = { type() { return this; }, set() { return this; }, setHeader() {}, send: resolve, json: resolve, end: resolve };
    try {
      layer.route.stack[0].handle({ query, params: {}, base: '/opds/k', originalUrl: '/opds/k/search',
        user: { id: 1, prefs: {}, permissions: {} } }, res);
    } catch (e) { reject(e); }
  });
  for (const [route, param] of [['/:key/search', 'q'], ['/:key/v2/search', 'query']]) {
    const found = await search(route, { [param]: 'dune' });
    const body = typeof found === 'string' ? found : JSON.stringify(found);
    const ids = [...body.matchAll(/\/series\/(\d+)"/g)].map((m) => Number(m[1]));
    assert.deepEqual([...new Set(ids)], [12, 11, 14], route);
  }
});

test('whole words beat word beginnings, and a query can mix title and author', () => {
  const { scoreText, scoreWork, norm, tokens } = require('../public/js/search.mjs');
  const score = (text, query) => scoreText(text, norm(query), tokens(query));
  const order = ['Cat', 'Cat Stories', 'The Black Cat', 'Category Theory', 'The Catalogue'];
  assert.deepEqual([...order].reverse().sort((a, b) => score(b, 'cat') - score(a, 'cat')), order);
  assert.equal(score('Education', 'cat'), 0);
  const work = (query) => scoreWork(['Dune'], ['Frank Herbert'], norm(query), tokens(query));
  assert.ok(work('dune herbert') > 0);
  assert.equal(work('dune asimov'), 0);
  assert.ok(work('dune') > work('frank herbert') && work('frank herbert') > work('dune herbert'));
});
