// Données personnelles créées dans ISIS Hub : notes saisies, examens marqués, étiquettes et règles
// des mails. Rangées par rubrique ({ ts, data }), gardées chiffrées sur l'appareil et, une fois
// connecté, synchronisées dans la sauvegarde anonyme (net/sync.js) : retrouvées sur tous les
// appareils, illisibles et impossibles à relier à quelqu'un côté serveur.
//
// Fusion : chaque rubrique garde la version la plus récente (horodatage de la dernière
// modification). Une rubrique touchée sur deux appareils hors ligne garde la dernière, sauf celles
// qui se fusionnent entrée par entrée (mergeEntries : « J'ai postulé »).

import * as sync from '../net/sync.js';

// profile : classe et options (groupe, langue, parcours), pour ne plus les redemander sur un autre appareil.
// memos : notes personnelles sur les cours (fiche d'une séance).
// seen : déjà vu (visite guidée, installation, dernière version présentée), une fois par étudiant.
// feedback : jetons « Mes propositions » (suivi des retours envoyés).
// rendus : échéances Moodle masquées à la main (identifiant de l'événement → jour du masquage).
// cours : éléments des cours Moodle déjà vus (identifiants seulement), pour signaler les nouveautés.
// postule : offres et structures où tu as coché « J'ai postulé » (clé → jour), voir stages/applied.js.
// bde : événements du BDE masqués (identifiants), et tous masqués ou non (voir ui/bde.js).
export const SECTIONS = ['notes', 'evals', 'mail', 'profile', 'memos', 'seen', 'feedback', 'rendus', 'cours', 'postule', 'bde'];

let local = { sections: {} };
let vault = null;
let cred = null;
let visitKey = null; // jetons de fréquentation (net/sync.js)
let examKey = null; // votes anonymes « examen » (net/sync.js)
let remoteV = 0;
let pushTimer = null;
let pushing = null;
let status = 'off'; // 'off' | 'syncing' | 'ok' | 'error'
let pulled = false; // la sauvegarde du serveur a été lue au moins une fois depuis la connexion
let mayCreate = false; // connexion voulue : la prochaine écriture peut remplacer une sauvegarde effacée
let createProof = null; // preuve de création rendue avec la clé de compte (net/sync.js)
const listeners = new Set();
const statusListeners = new Set();

const setStatus = (s) => {
  status = s;
  statusListeners.forEach((fn) => fn(s));
};
export const syncStatus = () => status;
export const onSyncStatus = (fn) => statusListeners.add(fn);
/** Appelé quand une rubrique change depuis un autre appareil (après synchronisation). */
export const onUserData = (fn) => listeners.add(fn);

function sanitizeLocal(raw) {
  const out = { sections: {} };
  for (const k of SECTIONS) {
    const s = raw?.sections?.[k];
    if (s && typeof s === 'object' && Number.isFinite(s.ts)) out.sections[k] = { ts: s.ts, data: s.data ?? null };
  }
  return out;
}

// Déconnexion faite dans un autre onglet (disconnect, stored = false) : cet onglet n'écrit plus la copie
// de l'appareil jusqu'à la prochaine connexion. Elle appartient peut-être déjà au compte suivant.
let detached = false;
const persist = () => !detached && vault?.saveUserData(local);

/** Charge la copie de l'appareil. `migrate` : données anciennes à reprendre si la rubrique est vide. */
export async function initUserData(v, migrate = {}) {
  vault = v;
  local = sanitizeLocal(await v.loadUserData().catch(() => null));
  let changed = false;
  for (const [k, data] of Object.entries(migrate)) {
    if (!local.sections[k] && data !== null && data !== undefined) {
      local.sections[k] = { ts: 1, data }; // ancien : perd face à toute modification récente
      changed = true;
    }
  }
  if (changed) persist();
}

export const get = (section) => local.sections[section]?.data ?? null;

export function set(section, data) {
  local.sections[section] = { ts: Date.now(), data };
  persist();
  schedulePush();
}

// ------------------------------------------------------------ synchronisation

// Rubriques fusionnées entrée par entrée : fn(copie de l'appareil, copie de la sauvegarde) → fusion,
// la même dans les deux sens. Sans elle, toute la rubrique la plus récente gagne.
const mergers = new Map();
export const mergeEntries = (section, fn) => mergers.set(section, fn);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function merge(remote) {
  const touched = [];
  for (const k of SECTIONS) {
    const r = remote?.sections?.[k];
    const l = local.sections[k];
    if (!r || !Number.isFinite(r.ts)) continue;
    const fn = mergers.get(k);
    if (fn && l) {
      const data = fn(l.data, r.data ?? null);
      const toLocal = !same(data, l.data);
      const toRemote = !same(data, r.data ?? null);
      // Ce que la sauvegarde n'a pas encore : plus récent qu'elle, donc renvoyé (needsPush).
      if (toLocal || toRemote) local.sections[k] = { ts: toRemote ? Math.max(l.ts, r.ts + 1) : r.ts, data };
      if (toLocal) touched.push(k);
    } else if (!l || r.ts > l.ts) {
      local.sections[k] = { ts: r.ts, data: r.data ?? null };
      touched.push(k);
    }
  }
  return touched;
}
const needsPush = (remote) => SECTIONS.some((k) => local.sections[k] && (!remote?.sections?.[k] || local.sections[k].ts > remote.sections[k].ts));

function schedulePush() {
  if (!cred) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    pushNow().catch(() => {});
  }, 1500);
}

async function pushNow() {
  if (!cred) return;
  if (pushing) return pushing;
  pushing = (async () => {
    setStatus('syncing');
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        const res = await sync.push(cred, remoteV, local, { fresh: mayCreate && remoteV === 0, create: createProof });
        if (res.ok) {
          remoteV = res.v;
          mayCreate = false;
          setStatus('ok');
          return;
        }
        // Un autre appareil a écrit entre-temps : on fusionne puis on réessaie.
        remoteV = res.v;
        const touched = merge(sanitizeLocal(res.value));
        persist();
        if (touched.length) listeners.forEach((fn) => fn(touched));
      }
      throw new Error('conflits répétés');
    } catch (err) {
      if (err instanceof sync.Deleted) return void erased();
      setStatus('error');
      throw err;
    } finally {
      pushing = null;
    }
  })();
  return pushing;
}

/**
 * Sauvegarde effacée (410) : la copie de cet appareil l'est aussi, jamais renvoyée. Sans connexion
 * voulue, la sauvegarde est débranchée et son secret oublié ; après une connexion (mayCreate), elle
 * repart vide et se recrée à la prochaine modification.
 */
function erased() {
  local = { sections: {} };
  persist();
  listeners.forEach((fn) => fn([...SECTIONS]));
  if (mayCreate) {
    remoteV = 0;
    pulled = true;
    setStatus('ok');
    return;
  }
  disconnect({ wipeLocal: true });
  vault?.forgetSync?.();
}

/**
 * Branche la sauvegarde avec le secret de l'appareil (tiré de la clé de compte). `fresh` : juste
 * après une connexion (clé de compte reçue du serveur) ; seule une telle connexion peut recréer une
 * sauvegarde effacée, et elle repart vide.
 */
export async function connect(secret, { fresh = false, create = null } = {}) {
  detached = false; // nouvelle connexion dans cet onglet : il retrouve la copie de l'appareil
  cred = await sync.credentials(secret);
  createProof = create;
  visitKey = await sync.visitKey(secret).catch(() => null);
  examKey = await sync.examKey(secret).catch(() => null);
  mayCreate = fresh;
  setStatus('syncing');
  try {
    const remote = await sync.pull(cred);
    remoteV = remote?.v ?? 0;
    const touched = merge(sanitizeLocal(remote?.value));
    pulled = true;
    persist();
    if (touched.length) listeners.forEach((fn) => fn(touched));
    if (!remote || needsPush(sanitizeLocal(remote.value))) await pushNow();
    else setStatus('ok');
  } catch (err) {
    if (err instanceof sync.Deleted) return void erased();
    setStatus('error');
    throw err;
  }
}

/** Relit la sauvegarde (retour sur l'onglet) pour voir ce qu'un autre appareil a changé. */
export async function refresh() {
  if (!cred || pushing) return;
  try {
    const remote = await sync.pull(cred);
    if (!remote || remote.v === remoteV) return;
    if (!cred) return; // débranchée entre-temps
    remoteV = remote.v;
    const touched = merge(sanitizeLocal(remote.value));
    persist();
    if (touched.length) listeners.forEach((fn) => fn(touched));
    if (needsPush(sanitizeLocal(remote.value))) await pushNow();
  } catch (err) {
    if (err instanceof sync.Deleted) return void erased();
    setStatus('error');
  }
}

/**
 * Envoie tout de suite ce qui attendait son envoi (1,5 s après une modification) : à appeler avant
 * disconnect(), sinon une note saisie juste avant « Se déconnecter » n'atteignait pas la sauvegarde.
 */
export async function flush() {
  if (!cred) return;
  if (pushTimer) {
    clearTimeout(pushTimer);
    pushTimer = null;
    return pushNow().catch(() => {});
  }
  if (pushing) await pushing.catch(() => {});
}

/**
 * Déconnexion : la copie de l'appareil est effacée ; la sauvegarde reste (chiffrée) sur le serveur.
 * stored = false : seulement la copie en mémoire de cet onglet (déconnexion faite dans un autre onglet,
 * qui efface lui-même l'appareil).
 */
export function disconnect({ wipeLocal = true, stored = true } = {}) {
  clearTimeout(pushTimer);
  cred = null;
  visitKey = null;
  examKey = null;
  remoteV = 0;
  pulled = false;
  mayCreate = false;
  createProof = null;
  setStatus('off');
  detached = !stored;
  if (wipeLocal) {
    local = { sections: {} };
    if (stored) vault?.saveUserData(null);
    listeners.forEach((fn) => fn([...SECTIONS]));
  }
}

/** « Supprimer mes données » : efface la sauvegarde du serveur et la copie de l'appareil. */
export async function eraseEverywhere() {
  if (cred) await sync.erase(cred);
  disconnect();
}

export const isConnected = () => Boolean(cred);
/** Sauvegarde branchée ET lue : les données affichées sont celles du serveur. */
export const isReady = () => Boolean(cred) && pulled;
/** Identifiant anonyme de la sauvegarde (affiché dans Transparence). */
export const syncId = () => cred?.id ?? null;

/** Jeton de fréquentation du jour (compte connecté seulement), sinon null. */
export const visitToken = async (day) => (cred && visitKey ? sync.visitToken(visitKey, day).catch(() => null) : null);

/** Jeton de vote « examen » pour une séance (compte connecté seulement), sinon null. */
export const examToken = async (uid) => (cred && examKey ? sync.examToken(examKey, uid).catch(() => null) : null);
