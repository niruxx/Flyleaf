/** Publication statuses in the order the library sorts them. */
export const PUBLICATION_ORDER = ['ongoing', 'completed', 'cancelled', 'hiatus'];

const NAMES = {
  ongoing: ['ongoing', 'on going', 'releasing', 'publishing', 'continuing', 'serializing', 'in progress'],
  completed: ['completed', 'complete', 'finished', 'ended', 'publishing finished'],
  cancelled: ['cancelled', 'canceled', 'discontinued', 'abandoned'],
  hiatus: ['hiatus', 'on hiatus'],
  upcoming: ['upcoming', 'not yet released', 'not yet published'],
};

/** Sources word statuses freely ("On hiatus", "ON_HIATUS"); returns our code, or null if unknown. */
export function publicationStatus(value) {
  const name = String(value ?? '').toLowerCase().replace(/[\s_-]+/g, ' ').trim();
  return Object.keys(NAMES).find((code) => NAMES[code].includes(name)) || null;
}

/** Sort position; anything without a listed status comes last. */
export function publicationRank(status) {
  const i = PUBLICATION_ORDER.indexOf(status);
  return i < 0 ? PUBLICATION_ORDER.length : i;
}
