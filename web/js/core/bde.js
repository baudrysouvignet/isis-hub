// Événements du BDE : logique pure (testée sous Node), pour l'emploi du temps et l'Espace BDE.
//
// Dans la grille (8 h – 19 h), un événement ne recouvre jamais un cours : s'il en croise un, il
// devient un couloir étroit à droite de la colonne ; sur un créneau libre, il prend toute la largeur.
// Après 19 h, il passe dans la bande « Soir » sous la grille ; un événement à cheval sur 19 h
// commence dans la grille et continue dans la bande. Jamais deux événements du BDE en même temps.

export const GRID_START = 8 * 60;
export const GRID_END = 19 * 60;

export const toMin = (hm) => {
  const [h, m] = String(hm).split(':').map(Number);
  return h * 60 + m;
};
export const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
/** « 20 h 30 », « 19 h ». */
export const timeLabel = (t) => {
  const m = typeof t === 'number' ? t : toMin(t);
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}` : ''}`;
};
export const rangeLabel = (e) => `${timeLabel(e.start)} – ${timeLabel(e.end)}`;

/** Deux événements le même jour dont les horaires se croisent (comme le serveur, bde.Overlaps). */
export const overlaps = (a, b) => a.day === b.day && toMin(a.start) < toMin(b.end) && toMin(b.start) < toMin(a.end);

/** Ce que voit l'étudiant : rien s'il a tout masqué, sinon sans ceux qu'il a masqués un par un. */
export const visible = (events, prefs = {}) => (prefs?.off ? [] : events.filter((e) => !(prefs?.hidden ?? []).includes(e.id)));

/** Partie de l'événement dans la grille (minutes), ou null s'il commence à 19 h ou après. */
export function gridPart(e) {
  const start = Math.max(toMin(e.start), GRID_START);
  const end = Math.min(toMin(e.end), GRID_END);
  return start < end ? { start, end } : null;
}
/** L'événement va-t-il après 19 h (bande « Soir ») ? */
export const inEvening = (e) => toMin(e.end) > GRID_END;
/** Commence-t-il avant 19 h (alors la bande dit « jusqu'à … », sa suite) ? */
export const continues = (e) => toMin(e.start) < GRID_END && inEvening(e);

/** Couloir étroit si la partie dans la grille croise un cours ({ startMin, endMin }), sinon pleine largeur. */
export const crossesCourse = (part, courses) => Boolean(part) && courses.some((c) => c.startMin < part.end && part.start < c.endMin);

/** Ce soir : événements du jour qui vont après 19 h et ne sont pas finis, du plus tôt au plus tard. */
export const tonight = (events, today, nowMin) =>
  events.filter((e) => e.day === today && inEvening(e) && toMin(e.end) > nowMin).sort((a, b) => toMin(a.start) - toMin(b.start));

/**
 * Créneau libre le plus proche pour `cand`, même durée, même jour : juste après un événement avec
 * lequel il se chevauche, sinon juste avant ; jamais avant 8 h ni après 23 h 59. null s'il n'y en a pas.
 */
export function freeSlot(events, cand) {
  const dur = Math.max(30, toMin(cand.end) - toMin(cand.start));
  const others = events.filter((e) => e.id !== cand.id);
  const free = (s) => s >= GRID_START && s + dur <= 23 * 60 + 59 && !others.some((e) => overlaps(e, { day: cand.day, start: hm(s), end: hm(s + dur) }));
  const clashes = others.filter((e) => overlaps(e, cand));
  const s = clashes.flatMap((c) => [toMin(c.end) + 15, toMin(c.start) - 15 - dur]).find(free);
  return s === undefined ? null : { start: hm(s), end: hm(s + dur) };
}
