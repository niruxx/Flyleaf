'use strict';

const fsp = require('node:fs/promises');
const path = require('node:path');
const { readZipFile } = require('./archive');
const { quietly } = require('./log');
const { creditRoles } = require('./metadata-match');

// ---------------------------------------------------------------------------
// Tiny XML helpers – good enough for OPF and ComicInfo, which are simple.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decodeXml(s) {
  return String(s)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
      if (e[0] === '#') {
        const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .trim();
}

function attrs(tag) {
  const out = {};
  for (const m of tag.matchAll(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
    out[m[1].toLowerCase()] = decodeXml(m[3] ?? m[4]);
  }
  return out;
}

/** All elements named `name` (namespace prefix optional) as {attrs, text}. */
function elements(xml, name) {
  const re = new RegExp(`<(?:[\\w-]+:)?${name}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>)`, 'gi');
  return [...xml.matchAll(re)].map((m) => ({ attrs: attrs(m[1] || ''), text: m[2] != null ? decodeXml(m[2]) : '' }));
}

const first = (xml, name) => elements(xml, name)[0]?.text || null;

function stripHtml(s) {
  if (!s) return null;
  const text = decodeXml(s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n\n').replace(/<[^>]+>/g, ''))
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text || null;
}

// ---------------------------------------------------------------------------
// Filenames

function titleFromFilename(file, isDir = false) {
  let base = path.basename(file);
  if (!isDir) base = base.replace(/\.[^.]+$/, '');
  return base.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim() || base;
}

/** Guess a volume/chapter/issue number from a title. */
function numberFromTitle(title) {
  const tagged = title.match(/(?:\b(?:vol(?:ume)?|v|ch(?:apter)?|c|issue|book|part)\.?\s*|#)(\d+(?:\.\d+)?)/i);
  if (tagged) return Number(tagged[1]);
  const all = [...title.matchAll(/(\d+(?:\.\d+)?)/g)];
  if (!all.length) return null;
  const n = Number(all[all.length - 1][1]);
  // Ignore things that look like years.
  return n >= 1900 && n <= 2100 && all.length > 1 ? Number(all[all.length - 2][1]) : n;
}

// ---------------------------------------------------------------------------
// EPUB

async function epubMetadata(file) {
  const container = await readZipFile(file, 'META-INF/container.xml');
  if (!container) throw new Error('Missing container.xml');
  const rootfile = elements(container.toString('utf8'), 'rootfile')[0]?.attrs['full-path'];
  if (!rootfile) throw new Error('Missing rootfile');
  const opfBuf = await readZipFile(file, rootfile);
  if (!opfBuf) throw new Error('Missing OPF');
  const opf = opfBuf.toString('utf8');
  const opfDir = path.posix.dirname(rootfile);

  const metas = elements(opf, 'meta');
  const metaByName = (n) => metas.find((m) => m.attrs.name === n)?.attrs.content || null;
  const metaByProp = (p) => metas.find((m) => m.attrs.property === p)?.text || null;

  const creatorEls = [...elements(opf, 'creator').map((c) => ({ ...c, defaultRole: 'aut' })),
    ...elements(opf, 'contributor').map((c) => ({ ...c, defaultRole: 'Contributor' }))];
  const people = creatorEls
    .filter((c) => c.text)
    .flatMap((c) => {
      const refined = metas.filter((m) => c.attrs.id && m.attrs.refines === `#${c.attrs.id}` && m.attrs.property === 'role').map((m) => m.text);
      const roles = refined.length ? refined : [c.attrs['opf:role'] || c.attrs.role || c.defaultRole];
      // "bkp" is the program that made the file (Calibre adds itself), not a person.
      return [...new Set(roles.filter((r) => r !== 'bkp').flatMap(creditRoles))].map((role) => ({ name: c.text, role }));
    });
  const creators = [...new Set(people.filter((p) => p.role === 'Writer').map((p) => p.name))];
  const series = metaByName('calibre:series') || metaByProp('belongs-to-collection');
  const seriesIndex = metaByName('calibre:series_index') || metaByProp('group-position');
  const date = first(opf, 'date');
  const isbn = findIsbn(elements(opf, 'identifier').map((e) => `${e.attrs['opf:scheme'] || ''} ${e.text || ''}`));
  const links = [...elements(opf, 'source'), ...elements(opf, 'identifier')]
    .map((e) => e.text)
    .filter((t) => /^https?:\/\//i.test(t || ''));

  // Locate the cover image.
  const items = elements(opf, 'item').map((i) => i.attrs);
  const coverId = metaByName('cover');
  let coverItem =
    items.find((i) => (i.properties || '').split(/\s+/).includes('cover-image')) ||
    (coverId && items.find((i) => i.id === coverId)) ||
    items.find((i) => /image\//.test(i['media-type'] || '') && /cover/i.test(`${i.id} ${i.href}`));
  if (coverItem && !/image\//.test(coverItem['media-type'] || '')) coverItem = null;

  let cover = null;
  if (coverItem) {
    const href = decodeURIComponent(coverItem.href);
    const coverPath = opfDir === '.' ? href : path.posix.join(opfDir, href);
    cover = await readZipFile(file, path.posix.normalize(coverPath)).catch(() => null);
  }

  return {
    title: first(opf, 'title'),
    author: creators.join(', ') || null,
    people,
    description: stripHtml(first(opf, 'description')),
    series: series || null,
    seriesIndex: seriesIndex != null && seriesIndex !== '' ? Number(seriesIndex) : null,
    subjects: elements(opf, 'subject').map((s) => s.text).filter(Boolean),
    publisher: first(opf, 'publisher'),
    year: date ? Number(String(date).slice(0, 4)) || null : null,
    language: first(opf, 'language'),
    isbn,
    links,
    cover,
  };
}

/** The first valid ISBN-10/13 among identifier strings ("urn:isbn:…", "ISBN 978…"). */
function findIsbn(values) {
  for (const v of values) {
    const digits = String(v).replace(/^.*?(?:isbn[:\s]*)/i, '').replace(/[^0-9Xx]/g, '');
    if (digits.length === 13 && /^97[89]/.test(digits) && isbn13ok(digits)) return digits;
    if (digits.length === 10 && isbn10ok(digits)) return digits.toUpperCase();
  }
  return null;
}
const isbn13ok = (d) => [...d].reduce((a, c, i) => a + Number(c) * (i % 2 ? 3 : 1), 0) % 10 === 0;
const isbn10ok = (d) => [...d].reduce((a, c, i) => a + (c.toUpperCase() === 'X' ? 10 : Number(c)) * (10 - i), 0) % 11 === 0;

// ---------------------------------------------------------------------------
// PDF (metadata + page count only; covers are rendered client-side)

let pdfjsPromise;
async function pdfMetadata(file) {
  // pdf.js prints polyfill warnings when imported in Node; keep them out of the terminal.
  pdfjsPromise ??= quietly(() => import('pdfjs-dist/legacy/build/pdf.mjs'));
  const pdfjs = await pdfjsPromise;
  const data = new Uint8Array(await fsp.readFile(file));
  return quietly(async () => {
    const task = pdfjs.getDocument({ data, isEvalSupported: false, disableFontFace: true, verbosity: 0 });
    const doc = await task.promise;
    try {
      const { info } = await doc.getMetadata().catch(() => ({ info: {} }));
      return {
        title: info?.Title?.trim() || null,
        author: info?.Author?.trim() || null,
        pageCount: doc.numPages,
      };
    } finally {
      await task.destroy();
    }
  });
}

// ---------------------------------------------------------------------------
// ComicInfo.xml

const ROLES = [
  ['Writer', 'Writer'],
  ['Penciller', 'Artist'],
  ['Inker', 'Inker'],
  ['Colorist', 'Colorist'],
  ['Letterer', 'Letterer'],
  ['CoverArtist', 'Cover artist'],
  ['Editor', 'Editor'],
  ['Translator', 'Translator'],
];
const splitList = (s) => (s ? s.split(/[,;]/).map((x) => x.trim()).filter(Boolean) : []);

function parseComicInfo(xml) {
  if (!xml) return {};
  const get = (n) => first(xml, n);
  const num = (v) => (v != null && v !== '' && !Number.isNaN(Number(v)) ? Number(v) : null);
  const people = [];
  for (const [tag, role] of ROLES) for (const name of splitList(get(tag))) people.push({ name, role });
  return {
    title: get('Title'),
    series: get('Series'),
    localizedSeries: get('LocalizedSeries'),
    number: num(get('Number')),
    volume: num(get('Volume')),
    count: num(get('Count')),
    author: people.filter((p) => p.role === 'Writer').map((p) => p.name).join(', ') || null,
    people,
    description: stripHtml(get('Summary')),
    genres: splitList(get('Genre')),
    tags: splitList(get('Tags')),
    publisher: get('Publisher'),
    year: num(get('Year')),
    language: get('LanguageISO'),
    ageRating: get('AgeRating'),
    links: splitList(get('Web')).filter((u) => /^https?:\/\//i.test(u)),
    manga: /^yes/i.test(get('Manga') || ''),
    isbn: findIsbn([get('GTIN') || '']),
  };
}

module.exports = {
  elements,
  decodeXml,
  titleFromFilename,
  numberFromTitle,
  epubMetadata,
  pdfMetadata,
  parseComicInfo,
  findIsbn,
};
