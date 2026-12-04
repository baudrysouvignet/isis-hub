// Ambiances de saison : laquelle se montre, d'après les réglages de l'administration (api/content,
// « seasons ») et la date de l'appareil de l'étudiant (minuit chez lui). Code pur, testé sous Node
// (test/seasons.test.js).
//
// Réglage d'une ambiance : { mode: 'on' } toujours, ou { mode: 'auto', from: 'MM-JJ', to: 'MM-JJ' }
// chaque année, jours compris, sans année : elle revient d'elle-même. « to » avant « from » : à
// cheval sur deux années (du 31 décembre au 10 janvier).

/** Ambiances connues, de la plus prioritaire à égalité à la moins. */
export const AMBIANCES = ['nouvelan', 'noel'];

const DAY = 86_400_000;
const parse = (s) => {
  const m = /^(\d{2})-(\d{2})$/.exec(s ?? '');
  return m ? { month: Number(m[1]), day: Number(m[2]) } : null;
};
const key = (month, day) => month * 100 + day;

/** L'ambiance est-elle de saison ce jour-là ? */
export function inSeason(se, now = new Date()) {
  if (se?.mode === 'on') return true;
  const a = parse(se?.from);
  const b = parse(se?.to);
  if (se?.mode !== 'auto' || !a || !b) return false;
  const d = key(now.getMonth() + 1, now.getDate());
  const from = key(a.month, a.day);
  const to = key(b.month, b.day);
  return from <= to ? d >= from && d <= to : d >= from || d <= to;
}

/** Jours depuis le début de sa période (la plus récemment commencée l'emporte). */
function sinceStart(se, now) {
  const a = parse(se.from);
  if (se.mode !== 'auto' || !a) return Infinity; // « toujours » : après toute ambiance datée
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let start = new Date(now.getFullYear(), a.month - 1, a.day);
  if (start > today) start = new Date(now.getFullYear() - 1, a.month - 1, a.day);
  return Math.round((today - start) / DAY);
}

/**
 * L'ambiance du jour, ou null. Deux à la fois (Noël jusqu'au 5 janvier, Nouvel An dès le 1er) :
 * celle dont la période a commencé le plus récemment.
 */
export function activeAmbiance(seasons, now = new Date()) {
  let best = null;
  let age = Infinity;
  for (const id of AMBIANCES) {
    const se = seasons?.[id];
    if (!inSeason(se, now)) continue;
    const a = sinceStart(se, now);
    if (best === null || a < age) [best, age] = [id, a];
  }
  return best;
}

/** Millisecondes jusqu'au prochain minuit de l'appareil (une ambiance change à minuit). */
export function untilMidnight(now = new Date()) {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1) - now;
}

/** L'année fêtée : la suivante en décembre (la veille du Nouvel An), sinon celle en cours. */
export const yearOf = (now = new Date()) => (now.getMonth() === 11 ? now.getFullYear() + 1 : now.getFullYear());
