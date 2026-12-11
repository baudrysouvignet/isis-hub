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

/** Jour (AAAA-MM-JJ) un an après `day` : le plus tard qu'un événement peut être publié (comme le serveur). */
export const yearAfter = (day) => `${Number(day.slice(0, 4)) + 1}${day.slice(4)}`;

/**
 * Ce que le serveur refuserait (internal/bde, clean), dit dès la saisie plutôt qu'à la publication :
 * { field, msg } du premier problème, ou null. Le titre vide n'est signalé qu'à l'envoi (`sending`),
 * pas pendant qu'on remplit le formulaire.
 */
export function problem(v, today, nowMin, sending = false) {
  const named = { title: 'Le titre', place: 'Le lieu', address: 'L’adresse', price: 'Le prix', desc: 'La description' };
  for (const [k, what] of Object.entries(named)) if (/[<>]/.test(v[k] ?? '')) return { field: k, msg: `${what} ne peut pas contenir < ni >.` };
  if (sending && !String(v.title ?? '').trim()) return { field: 'title', msg: 'Donne un titre à l’événement.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.day ?? '')) return sending ? { field: 'day', msg: 'Choisis le jour de l’événement.' } : null;
  if (v.day < today) return { field: 'day', msg: 'Ce jour est déjà passé.' };
  if (v.day > yearAfter(today)) return { field: 'day', msg: 'Un an à l’avance au plus.' };
  if (!/^\d{2}:\d{2}$/.test(v.start ?? '') || !/^\d{2}:\d{2}$/.test(v.end ?? '')) return sending ? { field: 'start', msg: 'Indique l’heure d’arrivée et l’heure de fin.' } : null;
  if (toMin(v.end) <= toMin(v.start)) return { field: 'end', msg: 'La fin doit venir après l’arrivée, le même jour (une soirée finit au plus tard à 23 h 59).' };
  if (v.day === today && toMin(v.end) <= nowMin) return { field: 'end', msg: 'Cet événement est déjà terminé : choisis une heure de fin à venir.' };
  const desc = String(v.desc ?? '');
  if (desc.split('\n').length > 7) return { field: 'desc', msg: 'La description : 7 lignes au plus.' };
  if (v.link && !/^https:\/\/[^\s/?#]+/i.test(v.link)) return { field: 'link', msg: 'Le lien de réservation doit commencer par https:// (ex. https://billetterie.exemple.fr).' };
  return null;
}

/**
 * Créneau libre le plus proche pour `cand`, même durée, même jour : juste après un événement avec
 * lequel il se chevauche, sinon juste avant ; jamais avant 8 h ni après 23 h 59, ni avant `notBefore`
 * (minutes : l'heure qu'il est, quand c'est aujourd'hui). null s'il n'y en a pas.
 */
export function freeSlot(events, cand, notBefore = 0) {
  const dur = Math.max(30, toMin(cand.end) - toMin(cand.start));
  const others = events.filter((e) => e.id !== cand.id);
  const free = (s) => s >= Math.max(GRID_START, notBefore) && s + dur <= 23 * 60 + 59 && !others.some((e) => overlaps(e, { day: cand.day, start: hm(s), end: hm(s + dur) }));
  const clashes = others.filter((e) => overlaps(e, cand));
  const s = clashes.flatMap((c) => [toMin(c.end) + 15, toMin(c.start) - 15 - dur]).find(free);
  return s === undefined ? null : { start: hm(s), end: hm(s + dur) };
}
