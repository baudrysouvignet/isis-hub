// Sauvegarde anonyme et chiffrée (voir internal/feedback/vault.go et vaultkey.go).
//
// Règle n° 1 : rien n'est tiré du mot de passe. Après la connexion, la page obtient un ticket CAS,
// le serveur le fait valider par l'université et rend une clé de compte k (tirée de son poivre et
// de l'identifiant que l'université a confirmé). La page en tire un secret de 96 octets (HKDF) :
//   - id   = SHA-256(secret[0:32]) en hexadécimal : le nom de l'enregistrement sur le serveur ;
//   - auth = secret[32:64] : la preuve demandée pour lire ou écrire ;
//   - clé  = secret[64:96] : chiffre les données (AES-GCM 256) avant qu'elles quittent l'appareil.
// Le serveur ne reçoit que id, auth et des octets chiffrés. Le secret est gardé chiffré sur
// l'appareil pour les ouvertures suivantes ; le mot de passe n'intervient nulle part.

const enc = new TextEncoder();
const dec = new TextDecoder();

const hex = (b) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
const b64url = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const b64 = (b) => {
  const u = new Uint8Array(b);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
};
export const unb64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));

const unb64url = (t) => unb64(t.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(t.length / 4) * 4, '='));

/**
 * Clé de compte : donnée par le serveur contre un ticket CAS que l'université valide, avec la
 * preuve de création de la sauvegarde (c) : { k, c }.
 */
export async function accountKey(ticket) {
  const res = await fetch('api/vault/key', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticket }),
    credentials: 'omit',
    cache: 'no-store',
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || typeof body?.k !== 'string') throw new Error(body?.error || `HTTP ${res.status}`);
  // admin, bde : rôles du compte (menu), dits par le serveur avec la clé, rien de plus envoyé.
  return { k: body.k, c: typeof body.c === 'string' ? body.c : null, admin: body.admin === true, bde: body.bde === true, login: typeof body.login === 'string' ? body.login : '' };
}

/**
 * Rôles du compte seulement (menu : administration, Espace BDE), sans clé : redemandés à l'ouverture
 * de la page. Même preuve que la clé de compte (ticket validé par l'université) ; rien n'est gardé.
 */
export async function accountRoles(ticket) {
  const res = await fetch('api/account/roles', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticket }),
    credentials: 'omit',
    cache: 'no-store',
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || typeof body?.login !== 'string') throw new Error(body?.error || `HTTP ${res.status}`);
  return { admin: body.admin === true, bde: body.bde === true, login: body.login };
}

/** Secret de 96 octets de la sauvegarde, tiré de la clé de compte (jamais du mot de passe). */
export async function accountSecret(k) {
  const base = await crypto.subtle.importKey('raw', unb64url(k), 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode('isis-hub/sync/v3') }, base, 768);
  return new Uint8Array(bits);
}

/** Identifiants publics et clé non exportable tirés du secret. */
export async function credentials(secret) {
  const s = new Uint8Array(secret);
  const id = hex(await crypto.subtle.digest('SHA-256', s.slice(0, 32)));
  const auth = b64url(s.slice(32, 64));
  const key = await crypto.subtle.importKey('raw', s.slice(64, 96), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  return { id, auth, key };
}

/**
 * Clé des jetons de fréquentation (HKDF du secret, séparée des trois autres usages) : le jeton du
 * jour = HMAC(clé, jour), tronqué à 16 octets. Même compte → même jeton toute la journée sur tous
 * ses appareils ; d'un jour à l'autre, rien ne relie deux jetons ; le serveur ne peut le recalculer.
 */
export async function visitKey(secret) {
  const base = await crypto.subtle.importKey('raw', new Uint8Array(secret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode('isis-hub/visit/v1') },
    base,
    { name: 'HMAC', hash: 'SHA-256', length: 256 },
    false,
    ['sign'],
  );
}

export async function visitToken(key, day) {
  const mac = await crypto.subtle.sign('HMAC', key, enc.encode(`isis-hub/visit/v1:${day}`));
  return b64url(new Uint8Array(mac).slice(0, 16));
}

/**
 * Clé des votes d'examen (HKDF du secret, encore un usage séparé) : le jeton d'une séance =
 * HMAC(clé, identifiant ADE de la séance), tronqué à 16 octets. Même compte → même jeton pour cette
 * séance sur tous ses appareils (un seul vote) ; deux séances → deux jetons sans lien entre eux.
 * Le serveur ne peut ni le recalculer, ni le relier à la sauvegarde ou au jeton du jour.
 */
export async function examKey(secret) {
  const base = await crypto.subtle.importKey('raw', new Uint8Array(secret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode('isis-hub/exam/v1') },
    base,
    { name: 'HMAC', hash: 'SHA-256', length: 256 },
    false,
    ['sign'],
  );
}

export async function examToken(key, uid) {
  const mac = await crypto.subtle.sign('HMAC', key, enc.encode(`isis-hub/exam/v1:${uid}`));
  return b64url(new Uint8Array(mac).slice(0, 16));
}

/** Chiffre un objet : IV aléatoire + AES-GCM, lié à l'identifiant de l'enregistrement. */
export async function seal(cred, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(cred.id) }, cred.key, enc.encode(JSON.stringify(value))));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return b64(out);
}

export async function open(cred, data) {
  const raw = unb64(data);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12), additionalData: enc.encode(cred.id) }, cred.key, raw.slice(12));
  return JSON.parse(dec.decode(pt));
}

async function call(cred, op, extra = {}) {
  const res = await fetch('api/vault', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ op, id: cred.id, auth: cred.auth, s: 3, ...extra }),
    credentials: 'omit',
    cache: 'no-store',
  });
  const body = res.status === 204 ? null : await res.json().catch(() => null);
  return { status: res.status, body };
}

/**
 * La sauvegarde a été effacée (« Supprimer mes données », depuis cet appareil ou un autre) : le
 * serveur n'en garde qu'une pierre tombale et répond 410. La page efface alors sa copie au lieu de
 * tout recréer avec ce qu'elle avait gardé.
 */
export class Deleted extends Error {
  constructor() {
    super('sauvegarde effacée depuis un autre appareil');
    this.name = 'Deleted';
  }
}

/** Lit la sauvegarde : { v, value } ou null s'il n'y en a pas encore. */
export async function pull(cred) {
  const { status, body } = await call(cred, 'read');
  if (status === 404) return null;
  if (status === 410) throw new Deleted();
  if (status !== 200) throw new Error(body?.error || `HTTP ${status}`);
  return { v: body.v, value: await open(cred, body.data) };
}

/**
 * Écrit la sauvegarde si la version attendue est la bonne ; sinon rend la version du serveur.
 * `fresh` : création voulue après une connexion, qui remplace une sauvegarde effacée.
 */
export async function push(cred, v, value, { fresh = false, create = null } = {}) {
  const extra = { v, data: await seal(cred, value), ...(fresh && { fresh: true }), ...(v === 0 && create && { c: create }) };
  const { status, body } = await call(cred, 'write', extra);
  if (status === 200) return { ok: true, v: body.v };
  if (status === 410) throw new Deleted();
  // Conflit : version du serveur à fusionner (vide si la sauvegarde n'existe plus, ex. effacée
  // depuis un autre appareil : la page la recrée en version 0).
  if (status === 409) return { ok: false, v: body.v, value: body.data ? await open(cred, body.data) : null };
  throw new Error(body?.error || `HTTP ${status}`);
}

export async function erase(cred) {
  const { status, body } = await call(cred, 'delete');
  if (status !== 204 && status !== 404) throw new Error(body?.error || `HTTP ${status}`);
}
