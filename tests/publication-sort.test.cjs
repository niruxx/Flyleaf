const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

test('publication status groups series before pagination, sorting titles within groups', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flyleaf-sort-'));
  process.env.FLYLEAF_DATA_DIR = dir;
  const { db } = require('../server/db');
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true }); });
  const { listSeries } = require('../server/serialize');
  db.exec(`
    INSERT INTO libraries(id,name,path,kind,created_at) VALUES (1,'Books','/books','books',0);
    INSERT INTO series(library_id,key,name,status,created_at,updated_at) VALUES
      (1,'a','Alpha',NULL,0,0), (1,'b','Beta','hiatus',0,0),
      (1,'c','Charlie','cancelled',0,0), (1,'d','Delta','completed',0,0),
      (1,'z','Zulu','ongoing',0,0), (1,'e','Echo','ongoing',0,0);
    INSERT INTO books(library_id,series_id,path,rel_path,format,title,added_at,updated_at)
      SELECT library_id,id,key,key,'epub',name,0,0 FROM series;
  `);
  const page = offset => listSeries({ id: 1 }, { sort: 'pub_status', limit: 3, offset }).items.map(s => s.name);
  assert.deepEqual(page(0), ['Echo', 'Zulu', 'Delta']);
  assert.deepEqual(page(3), ['Charlie', 'Beta', 'Alpha']);
});
