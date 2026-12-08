// Préférences gardées sur cet appareil (localStorage) : la classe (aussi dans la sauvegarde chiffrée
// quand l'étudiant est connecté, voir core/userdata.js), l'affichage des tuiles,
// la visite guidée vue ou non. Ce stockage-ci ne quitte jamais l'appareil.
// Le stockage peut être indisponible (navigation privée stricte) : l'appli marche alors sans.

const PREFIX = 'hub.';
export const PREF_KEYS = ['promo', 'choice', 'view', 'tourDone', 'edtView', 'feedback', 'evals', 'installSeen', 'seenDay', 'changelogSeen'];

function storage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

// Ce que le TCG (retiré du Hub en 4.0.0) laissait sur l'appareil : préférences du jeu, duels du
// jury en cours, et les adresses des dernières personnes indiquées sur une photo. Effacé au
// démarrage, une fois pour toutes.
const OBSOLETE = ['tcgJoined', 'tcgView', 'tcgSound', 'student', 'tcg.duels', 'tcg.people'];

/** Efface de l'appareil les clés que le Hub n'utilise plus (voir OBSOLETE). */
export function dropObsolete() {
  try {
    for (const k of OBSOLETE) storage()?.removeItem(PREFIX + k);
  } catch {
    // stockage indisponible : rien à effacer
  }
}

/**
 * Marque d'un identifiant (« Accéder à l'administration », « Espace BDE » : ce compte y a droit sur
 * cet appareil). L'identifiant n'est pas gardé en clair : seulement cette empreinte courte (FNV-1a),
 * qui suffit à reconnaître le même compte.
 */
export function loginMark(login) {
  let x = 0x811c9dc5;
  for (const ch of String(login ?? '').trim().toLowerCase()) {
    x ^= ch.codePointAt(0);
    x = Math.imul(x, 0x01000193) >>> 0;
  }
  return login ? `m${x.toString(16).padStart(8, '0')}` : null;
}

export const prefs = {
  get(key, fallback = null) {
    try {
      const raw = storage()?.getItem(PREFIX + key);
      return raw === null || raw === undefined ? fallback : JSON.parse(raw);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      storage()?.setItem(PREFIX + key, JSON.stringify(value));
    } catch {
      // préférence non mémorisée, sans conséquence
    }
  },
};
