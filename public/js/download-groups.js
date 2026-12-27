/** Keep different sources, libraries and owners separate even when titles match. */
export function groupDownloads(rows, direction = 'asc') {
  const compare = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;
  const statusRank = { ongoing: 0, completed: 1, cancelled: 2, hiatus: 3 };
  const groups = new Map();
  for (const row of rows) {
    const title = row.bookTitle || row.title || '';
    const key = JSON.stringify([row.userId, row.libraryId, row.plugin, row.sourceId || title.trim().toLowerCase()]);
    if (!groups.has(key)) groups.set(key, { key, title, cover: row.cover || null, status: null, rows: [] });
    const group = groups.get(key);
    group.cover ||= row.cover || null;
    // Downloads queued before statuses were saved have none; use any row that knows it.
    group.status ||= row.publicationStatus || null;
    group.rows.push(row);
  }
  const order = direction === 'desc' ? -1 : 1;
  return [...groups.values()].sort((a, b) => direction === 'publication_status'
    ? ((statusRank[a.status] ?? 4) - (statusRank[b.status] ?? 4) || compare(a.title, b.title) || compare(a.key, b.key))
    : order * compare(a.title, b.title) || compare(a.key, b.key)).map(group => ({
    ...group,
    rows: group.rows.sort((a, b) => order * (compare(a.fileTitle || a.title, b.fileTitle || b.title) || a.id - b.id)),
  }));
}
