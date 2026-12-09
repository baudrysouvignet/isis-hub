// Visio de l'université (bbb.univ-jfc.fr : BigBlueButton, interface Greenlight 3) : une salle par
// réunion, créée depuis l'éditeur de mail avec le compte de l'étudiant.
//
// La visio se connecte par le CAS de l'université (OpenID Connect) : la session déjà ouverte dans
// le Hub suffit, sans mot de passe. Tout passe par le tunnel chiffré, comme pour la messagerie :
// ISIS Hub ne voit ni la salle, ni son lien, ni à qui il part.

import { HOSTS } from './config.js';
import { http } from '../net/http.js';

const BASE = HOSTS.bbb;
const HOST = new URL(BASE).hostname;
let csrf = null; // jeton anti-falsification de la session Greenlight (balise meta de la page)

const tokenIn = (html) => /<meta name="csrf-token" content="([^"]+)"/.exec(html)?.[1] ?? null;
const ROOM_RE = /^\/rooms\/(\w{3}(?:-\w{3}){2,3})$/;

export class VisioSessionLost extends Error {
  constructor() {
    super('Ta session de l’université a expiré : reconnecte-toi au Hub, puis recommence.');
    this.name = 'VisioSessionLost';
  }
}

/** Page d'accueil de la visio : son jeton anti-falsification, lié à la session (cookie). */
async function loadToken() {
  const res = await http(`${BASE}/`);
  csrf = tokenIn(await res.text());
  if (!csrf) throw new Error('La visio de l’université n’a pas répondu comme prévu.');
}

async function api(path, { method = 'GET', body } = {}) {
  const res = await http(`${BASE}/api/v1/${path}`, {
    method,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-CSRF-Token': csrf ?? '' },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  const json = res.status === 204 ? null : await res.json().catch(() => null);
  return { status: res.status, data: json?.data, errors: Array.isArray(json?.errors) ? json.errors : [] };
}

/** Compte de la visio connecté, ou null. */
async function me() {
  const r = await api('sessions.json');
  return r.status === 200 && r.data?.id && r.data.signed_in !== false ? r.data : null;
}

/**
 * Connexion unique : le formulaire « Se connecter » de la visio mène au CAS, qui reconnaît la
 * session du Hub et renvoie aussitôt vers la visio. Le premier passage crée le compte de visio de
 * l'étudiant, comme sur le site.
 */
async function signIn() {
  await loadToken();
  const res = await http(`${BASE}/auth/openid_connect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ authenticity_token: csrf }).toString(),
  });
  // Formulaire de connexion du CAS au bout des redirections : plus de session de l'université.
  if (new URL(res.url).hostname !== HOST) throw new VisioSessionLost();
  if (/\/pending\b/.test(new URL(res.url).pathname)) throw new Error('Ton compte de visio attend d’être validé par l’université.');
  csrf = tokenIn(await res.text()) ?? null;
  if (!csrf) await loadToken();
}

/** Compte de visio prêt (session gardée dans le tunnel, sinon connexion unique par le CAS). */
async function account() {
  if (csrf) {
    const user = await me().catch(() => null);
    if (user) return user;
  }
  await signIn();
  const user = await me();
  if (!user) throw new Error('Connexion à la visio de l’université impossible.');
  return user;
}

const roomName = (name) => {
  const n = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
  return n.length >= 2 ? n : 'Réunion';
};

/**
 * Nouvelle salle de visio, nommée `name` : rend { id, url } (url : le lien d'invitation, à mettre
 * dans le mail). Le premier arrivé peut lancer la réunion : personne n'attend l'organisateur.
 */
export async function createMeeting(name) {
  let user = await account();
  let r = await api('rooms.json', { method: 'POST', body: { room: { name: roomName(name), user_id: user.id } } });
  if (r.status === 401 || r.status === 422) {
    // Session ou jeton périmé entre-temps : une reconnexion, une seule nouvelle tentative.
    csrf = null;
    user = await account();
    r = await api('rooms.json', { method: 'POST', body: { room: { name: roomName(name), user_id: user.id } } });
  }
  const id = r.status === 201 && typeof r.data === 'string' ? ROOM_RE.exec(r.data)?.[1] : null;
  if (!id) {
    const why = r.errors.find((e) => typeof e === 'string');
    throw new Error(why ? `La visio a refusé la salle : ${why}` : `La visio de l’université n’a pas créé la salle (HTTP ${r.status}).`);
  }
  // Réglage permis par l'université (« facultatif ») ; s'il était refusé, la salle reste valable.
  await api(`room_settings/${id}.json`, { method: 'PATCH', body: { room_setting: { settingName: 'glAnyoneCanStart', settingValue: true } } }).catch(() => null);
  return { id, url: `${BASE}/rooms/${id}/join` };
}

/** Déconnexion du Hub : le jeton est oublié avec les cookies du tunnel. */
export const forgetVisio = () => {
  csrf = null;
};
