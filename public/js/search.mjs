/** Lower-case, accent-free text for comparisons ("Pokémon" → "pokemon"). */
export function norm(s) {
  return String(s || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function tokens(query) {
  return [...new Set(norm(query).split(' ').filter(Boolean))].slice(0, 8);
}

/** Does `word` start a word somewhere in normalised text `t`? */
const startsWord = (t, word) => t.startsWith(word) || t.includes(` ${word}`);

/** Is `phrase` in `t` as whole words, not just the start of longer ones? */
const hasWords = (t, phrase) => ` ${t} `.includes(` ${phrase} `);

/** 0–100: how well `text` matches the query. 0 = not a match. */
export function scoreText(text, qn, toks) {
  const t = norm(text);
  if (!t || !qn) return 0;
  if (t === qn) return 100;
  // Ignore a leading article or a hyphen rendered as a space.
  if (t.replace(/^(the|an|a) /, '') === qn.replace(/^(the|an|a) /, '')
      || t.replaceAll(' ', '') === qn.replaceAll(' ', '')) return 96;
  if (t.startsWith(qn + ' ')) return 92 - Math.min(3, (t.length - qn.length) / 16);
  // Whole words come before words that merely begin with the query ("cat" → "Category").
  if (hasWords(t, qn)) return 84;
  if (toks.every((w) => hasWords(t, w))) return 74;
  if (t.startsWith(qn)) return 58 - Math.min(10, (t.length - qn.length) / 8);
  if (startsWord(t, qn)) return 45;
  if (toks.every((w) => startsWord(t, w))) return 40;
  return 0;
}

/** Score a work by its titles and creators, including queries that mix both ("dune herbert"). */
export function scoreWork(titles, creators, qn, toks) {
  const best = Math.max(0, ...titles.map((v) => scoreText(v, qn, toks)), ...creators.map((v) => scoreText(v, qn, toks) * 0.7));
  if (best || !toks.length) return best;
  const all = norm([...titles, ...creators].filter(Boolean).join(' '));
  if (toks.every((w) => hasWords(all, w))) return 65;
  return toks.every((w) => startsWord(all, w)) ? 35 : 0;
}
