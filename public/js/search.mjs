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

/** 0–100: how well `text` matches the query. 0 = not a match. */
export function scoreText(text, qn, toks) {
  const t = norm(text);
  if (!t || !qn) return 0;
  if (t === qn) return 100;
  // Ignore a leading article or a hyphen rendered as a space.
  if (t.replace(/^(the|an|a) /, '') === qn.replace(/^(the|an|a) /, '')
      || t.replaceAll(' ', '') === qn.replaceAll(' ', '')) return 96;
  if (t.startsWith(qn + ' ')) return 92 - Math.min(3, (t.length - qn.length) / 16);
  if (t.startsWith(qn)) return 88 - Math.min(10, (t.length - qn.length) / 8);
  if (t.includes(` ${qn}`)) return 72;
  if (toks.every((w) => startsWord(t, w))) return 55;
  return 0;
}
