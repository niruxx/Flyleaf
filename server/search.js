'use strict';

// Match series and individual book titles on the same scale. Creator names
// carry less weight so they cannot outrank close title matches. When a series
// and a book inside another series match equally well, the series' own title wins.

const { q } = require('./db');
const { accessFilter, json } = require('./util');

const { norm, tokens, scoreText, scoreWork } = require('../public/js/search.mjs');

function rankLibrary(user, query, { limit = 500, includeBooks = false } = {}) {
  const toks = tokens(query);
  if (!toks.length) return { seriesIds: [], bookIds: [] };
  const qn = norm(query);
  const score = (value) => scoreText(value, qn, toks);
  const work = (titles, creators) => scoreWork(titles, creators, qn, toks);
  const age = accessFilter(user, 's');
  // Raw LIKE and row limits can discard normalized exact matches. Stream only
  // searchable fields and hydrate the winning books after ranking.
  const bookScores = new Map();
  const books = [];
  const rows = q(`SELECT b.id, b.series_id, b.title, b.author FROM books b
    LEFT JOIN series s ON s.id = b.series_id WHERE b.missing = 0 AND ${age.sql}`);
  for (const r of rows.iterate(...age.args)) {
    const best = work([r.title], [r.author]);
    bookScores.set(r.series_id, Math.max(best, bookScores.get(r.series_id) || 0));
    if (includeBooks && best) books.push({ id: r.id, score: best });
  }
  const scored = [];
  const series = q(`SELECT s.id, s.name, s.localized_name, s.sort_name, s.people
    FROM series s WHERE ${age.sql}`);
  for (const r of series.iterate(...age.args)) {
    // Series without available books are never listed; don't let them use up the limit.
    if (!bookScores.has(r.id)) continue;
    const titles = [r.name, r.localized_name, r.sort_name];
    const own = Math.max(...titles.map(score));
    const best = Math.max(work(titles, json(r.people, []).map((p) => p.name)), bookScores.get(r.id));
    if (best) scored.push({ id: r.id, score: best, own, name: r.name });
  }
  books.sort((a, b) => b.score - a.score);
  scored.sort((a, b) => b.score - a.score || b.own - a.own || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  return {
    seriesIds: scored.slice(0, limit).map((x) => x.id),
    bookIds: books.slice(0, limit).map((x) => x.id),
  };
}

function rankSeries(user, query, options) {
  return rankLibrary(user, query, options).seriesIds;
}

/** Rank arbitrary strings (people, genres) against the query. */
function rankStrings(values, query, limit) {
  const toks = tokens(query);
  const qn = norm(query);
  return [...new Set(values)]
    .map((v) => ({ v, s: scoreText(v, qn, toks) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || String(a.v).localeCompare(String(b.v)))
    .slice(0, limit)
    .map((x) => x.v);
}

module.exports = { norm, tokens, scoreText, rankLibrary, rankSeries, rankStrings };
