// « J'ai postulé » : une case sur la fiche d'une offre de l'école ou d'une structure des stages des
// anciens, et un repère « Postulé » sur sa carte. Rangé dans les données personnelles
// (core/userdata.js, rubrique « postule ») : chiffré sur l'appareil et dans la sauvegarde anonyme,
// retrouvé sur tous tes appareils. Le serveur du Hub ne voit jamais où tu as postulé.
//
// Entre appareils, la fusion se fait case par case (mergeApplied) : coché sur le téléphone, une
// autre case cochée sur l'ordinateur, les deux restent ; le dernier changement d'une même case gagne,
// décochée comprise (une case décochée est retenue un an, pour que les autres appareils la décochent).
//
// Clés stables : « o:<id Alumni> » pour une offre, « e:<nom>@<commune> » pour une structure (son
// identifiant change quand l'administration redépose le fichier des stages). Sans le navigateur :
// testé sous Node (test/stages.test.js).

import * as UD from '../core/userdata.js';
import { todayKey } from '../core/dates.js';
import { fold } from './model.js';

const SECTION = 'postule';
const MAX = 300; // au-delà, les changements les plus anciens partent (la sauvegarde reste petite)
const KEEP = 365 * 86_400_000; // une case décochée est retenue un an
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const offerKey = (id) => `o:${String(id).slice(0, 40)}`;
export const companyKey = (name, placeId) => `e:${fold(name).replace(/\s+/g, ' ').trim().slice(0, 60)}@${String(placeId ?? '').slice(0, 40)}`;

/** Entrées valides { clé: { d: jour coché | null, t: date du changement (ms) } } d'une valeur lue. */
const entries = (v) =>
  Object.entries(v && typeof v === 'object' && !Array.isArray(v) ? v : {}).filter(
    ([k, e]) => k.length <= 110 && e && typeof e === 'object' && Number.isFinite(e.t) && (e.d === null || (typeof e.d === 'string' && DAY.test(e.d))),
  );

/**
 * Fusion de deux copies (cet appareil, la sauvegarde) : chaque case garde son dernier changement,
 * sur n'importe quel appareil. Même résultat dans les deux sens, pour que les appareils s'accordent.
 */
export function mergeApplied(a, b, now = Date.now()) {
  const out = new Map();
  for (const [k, e] of [...entries(a), ...entries(b)]) {
    const cur = out.get(k);
    if (!cur || e.t > cur.t || (e.t === cur.t && String(e.d) > String(cur.d))) out.set(k, { d: e.d, t: e.t });
  }
  const kept = [...out]
    .filter(([, e]) => e.d || now - e.t < KEEP)
    .sort((x, y) => y[1].t - x[1].t || (x[0] < y[0] ? -1 : 1))
    .slice(0, MAX);
  return Object.fromEntries(kept);
}
UD.mergeEntries(SECTION, mergeApplied);

const all = () => {
  const v = UD.get(SECTION);
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
};

/** Jour où la case a été cochée (« 2026-12-04 »), sinon null. */
export const appliedOn = (key) => {
  const e = all()[key];
  return e && typeof e.d === 'string' && DAY.test(e.d) ? e.d : null;
};

// Prévenus quand une case change (ici, ou sur un autre appareil après synchronisation).
const listeners = new Set();
export const onAppliedChange = (fn) => listeners.add(fn);
UD.onUserData((touched) => touched.includes(SECTION) && listeners.forEach((fn) => fn()));

/** Coche (jour d'aujourd'hui) ou décoche. */
export function setApplied(key, on) {
  if (Boolean(appliedOn(key)) === Boolean(on)) return;
  const t = Math.max(Date.now(), (all()[key]?.t ?? 0) + 1); // toujours après le changement d'avant, même d'un appareil en avance
  UD.set(SECTION, mergeApplied(all(), { [key]: { d: on ? todayKey() : null, t } }));
  listeners.forEach((fn) => fn());
}
