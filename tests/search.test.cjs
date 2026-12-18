const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

test('rank normalized book titles before partial series matches and limit only after ranking', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flyleaf-search-'));
  process.env.FLYLEAF_DATA_DIR = dir;
  const { db } = require('../server/db');
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true }); });
  const { rankLibrary } = require('../server/search');
  db.exec(`
    INSERT INTO libraries(id,name,path,kind,created_at) VALUES (1,'Books','/books','books',0);
    INSERT INTO series(id,library_id,key,name,created_at,updated_at) VALUES
      (1,1,'a','Cafe Society Companion',0,0), (2,1,'b','Stories',0,0),
      (3,1,'c','The Cafe Society',0,0);
    WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<401)
    INSERT INTO books(library_id,series_id,path,rel_path,format,title,added_at,updated_at)
      SELECT 1,1,i,i,'epub','Cafe Society Companion',0,0 FROM n;
    INSERT INTO books(id,library_id,series_id,path,rel_path,format,title,added_at,updated_at)
      VALUES (402,1,2,'exact','exact','epub','Café—Society!',0,0);
  `);
  const options = { limit: 2, includeBooks: true };
  const result = rankLibrary({}, 'cafe society', options);
  assert.deepEqual(result.seriesIds, [2, 3]);
  assert.equal(result.bookIds[0], 402);
  assert.deepEqual(rankLibrary({ visibleLibraryIds: [] }, 'cafe society', options), { seriesIds: [], bookIds: [] });
});
