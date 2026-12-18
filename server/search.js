'use strict';

// Match series and individual book titles on the same scale. Creator names
// carry less weight so they cannot outrank close title matches.

const { q } = require('./db');
const { accessFilter, json } = require('./util');

const { norm, tokens, scoreText } = require('../public/js/search.mjs');

function rankLibrary(user, query, { limit = 500, includeBooks = false } = {}) {
  const toks = tokens(query);
  if (!toks.length) return { seriesIds: [], bookIds: [] };
  const qn = norm(query);
  const score = (value) => scoreText(value, qn, toks);
  const age = accessFilter(user, 's');
  // Raw LIKE and row limits can discard normalized exact matches. Stream only
  // searchable fields and hydrate the winning books after ranking.
  const bookScores = new Map();
  const books = [];
  const rows = q(`SELECT b.id, b.series_id, b.title, b.author FROM books b
    LEFT JOIN series s ON s.id = b.series_id WHERE b.missing = 0 AND ${age.sql}`);
  for (const r of rows.iterate(...age.args)) {
    const title = score(r.title);
    if (title > (bookScores.get(r.series_id) || 0)) bookScores.set(r.series_id, title);
    if (includeBooks) {
      const best = Math.max(title, score(r.author) * 0.7);
      if (best) books.push({ id: r.id, score: best });
    }
  }
  const scored = [];
  const series = q(`SELECT s.id, s.name, s.localized_name, s.sort_name, s.people
    FROM series s WHERE ${age.sql}`);
  for (const r of series.iterate(...age.args)) {
    const best = Math.max(
      score(r.name), score(r.localized_name), score(r.sort_name),
      bookScores.get(r.id) || 0,
      ...json(r.people, []).map((p) => score(p.name) * 0.7),
    );
    if (best) scored.push({ id: r.id, score: best, name: r.name });
  }
  books.sort((a, b) => b.score - a.score);
  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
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
