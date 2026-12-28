'use strict';

const normalize = (value) => String(value || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const isWriter = (role) => /writer|author|story/i.test(role || '');

// "Oda Eiichiro", "Oda, Eiichiro" and "Eiichiro Oda" are the same person.
function nameKeys(name) {
  const words = String(name || '').split(/[^\p{L}\p{N}\p{M}]+/u).filter(Boolean);
  return [words, [...words.slice(1), ...words.slice(0, 1)], [...words.slice(-1), ...words.slice(0, -1)]]
    .map((w) => normalize(w.join(''))).filter(Boolean);
}

// Automatic matches must be unambiguous. Fuzzy results remain available for manual selection.
function bestMatch(name, results, people = []) {
  const wanted = normalize(name);
  const writers = new Set(people.filter((p) => isWriter(p.role)).flatMap((p) => nameKeys(p.name)));
  const titled = results.filter((r) => wanted && [r.title, ...(r.altTitles || [])].some((t) => normalize(t) === wanted));
  const only = (list) => {
    const unique = [...new Map(list.map((r) => [r.id, r])).values()];
    return unique.length === 1 ? unique[0] : null;
  };
  if (!writers.size) return only(titled);
  const known = (p) => nameKeys(p.name).some((k) => writers.has(k));
  // ComicVine lists everyone as "Creator": enough to confirm a writer, not to rule one out.
  const confirmed = titled.filter((r) => (r.people || []).some((p) => (isWriter(p.role) || p.role === 'Creator') && known(p)));
  if (confirmed.length) return only(confirmed);
  // Several providers leave credits out of search results. Missing is not conflicting.
  return only(titled.filter((r) => !(r.people || []).some((p) => isWriter(p.role))));
}

function creditRoles(role) {
  const value = String(role || '').replace(/\s*\(.*\)/, '').trim().toLowerCase();
  const relators = { trl: 'Translator', edt: 'Editor', clr: 'Colorist', ink: 'Inker', clb: 'Contributor' };
  if (relators[value]) return [relators[value]];
  const roles = [];
  if (/writer|author|story|original|^aut$/.test(value)) roles.push('Writer');
  if (/art|illustrat|^ill$/.test(value)) roles.push('Artist');
  return roles.length ? roles : [String(role || '').replace(/\s*\(.*\)/, '') || 'Writer'];
}

module.exports = { bestMatch, creditRoles, isWriter };
