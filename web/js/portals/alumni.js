// Alumni (alumni.univ-jfc.fr), le réseau des diplômés de l'INU Champollion : ISIS y publie ses
// offres de stage, avec « [ISIS] » dans le titre. La page les lit avec la session Alumni de
// l'étudiant, ouverte par le CAS comme celle de Moodle (bouton « Étudiants ou Personnels » du site),
// et fait les mêmes demandes que le site : la recherche des offres, puis le détail d'une offre.
// Le serveur d'ISIS Hub ne lit jamais Alumni.
//
// Un compte Alumni s'active une seule fois, sur le site, en acceptant ses conditions d'utilisation.
// ISIS Hub ne les accepte jamais à la place de l'étudiant : il le lui propose (NeedsActivation).

import { HOSTS, PortalDown, notSignedInOrDown } from './config.js';
import { http } from '../net/http.js';
import { cached, cachedAt, peek } from '../net/cache.js';
import { casSessionAlive } from './cas.js';
import { parse } from './sanitize.js';

const BASE = HOSTS.alumni;
const CAS_HOST = new URL(HOSTS.cas).hostname;
const MIN = 60e3;
const DAY = 1440 * MIN;
const PAGE = 50; // offres par demande
const MAX = 200; // offres lues au plus

/** « [ISIS] » dans le titre : une offre publiée par l'école. */
export const TAG = /\[\s*isis\s*\]/i;

/** Compte Alumni à activer sur le site (conditions d'utilisation à accepter, une fois). */
export class NeedsActivation extends Error {
  constructor() {
    super('Ton compte Alumni n’est pas encore activé.');
    this.name = 'NeedsActivation';
  }
}

/** Lien vers Alumni par sa connexion ENT, qui ramène ensuite à `path` (une offre, la liste…). */
export const alumniLink = (path = '/jobboard/index/index') => `${BASE}/authentication/index/caslogin?ssoPostLoginRedirection=${encodeURIComponent(path)}`;
/** Les offres de l'école sur Alumni (liste filtrée sur « [ISIS] »). */
export const listLink = () => alumniLink('/jobboard/index/index?jobTitle=%5BISIS%5D');

// Jeton anti-CSRF de la session Alumni : le site l'écrit dans chaque page et le joint à ses demandes.
// En mémoire seulement, relu à chaque ouverture de session.
let csrf = null;
let opened = false; // session ouverte par cette page depuis son chargement

export function reset() {
  csrf = null;
  opened = false;
  token = null;
  opening = null;
}

const XHR = { Accept: 'application/json, text/plain, */*', 'X-Requested-With': 'XMLHttpRequest' };
const readCsrf = (html) => /var token = "([0-9a-f]{32,128})"/.exec(html)?.[1] ?? null;

/**
 * Connexion ENT du site : le CAS reconnaît la session du Hub et renvoie vers Alumni, connecté. Une
 * seule à la fois : la fiche d'une offre lit l'API et la page ensemble, et les deux trouvaient la
 * session expirée en même temps (deux passages par le CAS pour rien).
 */
let opening = null;
const openSession = () => (opening ??= connect().finally(() => (opening = null)));

async function connect() {
  const res = await http(alumniLink());
  if (res.status >= 500) throw new PortalDown('Alumni', `HTTP ${res.status}`);
  const html = await res.text();
  if (new URL(res.url).hostname === CAS_HOST) throw await notSignedInOrDown('Alumni', '', casSessionAlive); // le CAS redemande le mot de passe
  if (!/"isLoggedIn":true/.test(html)) throw new NeedsActivation(); // « Configuration de votre compte » : CGU à accepter
  csrf = readCsrf(html);
  opened = true;
}

/** Corps de la recherche, encodé comme le fait le site. */
export function searchBody(from = 0, size = PAGE) {
  return new URLSearchParams([
    ['entities_list', 'Job'],
    ['q[title,company_name]', '[ISIS]'],
    ['from', String(from)],
    ['size', String(size)],
    ['shouldDisplayEmptyFacets', '0'],
  ]).toString();
}

async function searchPage(from) {
  const headers = { ...XHR, 'Content-Type': 'application/x-www-form-urlencoded' };
  if (csrf) headers['X-CSRF-TOKEN'] = csrf;
  const res = await http(`${BASE}/fullsearch.php`, { method: 'POST', idempotent: true, headers, body: searchBody(from) });
  if (res.status >= 500) throw new PortalDown('Alumni', `HTTP ${res.status}`);
  if (!res.ok || res.redirected) return null; // page de connexion : pas de session
  try {
    const data = await res.json();
    return Array.isArray(data?.results) && Number.isFinite(data.hits) ? data : null;
  } catch {
    return null;
  }
}

async function fetchAll() {
  let first = await searchPage(0);
  // Rien, ou rien d'utile, sans session ouverte ici : on passe par la connexion ENT, une fois.
  if (!first || (!first.hits && !opened)) {
    await openSession();
    first = await searchPage(0);
  }
  if (!first) throw new PortalDown('Alumni', 'réponse inattendue');
  const all = [...first.results];
  for (let from = PAGE; from < Math.min(first.hits, MAX); from += PAGE) {
    const next = await searchPage(from);
    if (!next) break;
    all.push(...next.results);
  }
  return toOffers(all);
}

/** Les offres de l'école, relues sur Alumni si la liste gardée a plus de `fresh` ms (30 min). */
export const offers = ({ force = false, fresh = 30 * MIN } = {}) => cached('alumni:offers', fresh, fetchAll, { force });

/** La dernière liste lue (2 jours au plus) : montrée tout de suite, pendant que la page relit Alumni. */
export function keptOffers(now = Date.now()) {
  const v = peek('alumni:offers', 2 * DAY);
  return Array.isArray(v) ? v.filter((o) => !o.at || !tooOld(o.at, now)) : null;
}
/** Âge de la liste gardée (ms), Infinity s'il n'y en a pas. */
export const offersAge = () => {
  const t = cachedAt('alumni:offers');
  return t ? Date.now() - t : Infinity;
};

// ---------------------------------------------------------------- lecture (fonctions pures)

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
/** « POITIERS » → « Poitiers » ; un nom déjà en minuscules reste tel quel. */
const titleCase = (s) => (s && s === s.toUpperCase() && /\p{Lu}/u.test(s) ? s.toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()) : s);

/** Chemin de l'offre sur Alumni (sans la langue), vérifié ; sinon la liste des offres. */
export function offerPath(link, id) {
  const m = /^\/(?:[a-z]{2}\/)?(jobboard\/offer\/[a-z0-9-]+\/[a-z0-9-]*\/(\d+))$/i.exec(String(link ?? ''));
  return m && Number(m[2]) === id ? `/${m[1]}` : '/jobboard/index/index?jobTitle=%5BISIS%5D';
}

/** Une offre de plus de 6 mois n'est plus d'actualité (même règle sur le serveur, offers.go). */
export const MAX_AGE_MONTHS = 6;
const tooOld = (at, now) => {
  const t = Date.parse(at.replace(' ', 'T'));
  const limit = new Date(now);
  limit.setMonth(limit.getMonth() - MAX_AGE_MONTHS);
  return Number.isFinite(t) && t < limit.getTime();
};

/**
 * Résultats de la recherche → offres de l'école d'actualité (moins de 6 mois), les plus récentes
 * d'abord, doublons retirés.
 */
export function toOffers(results = [], now = Date.now()) {
  const out = new Map();
  for (const r of results) {
    const id = Number(r?.job_id) || Number(/^Job_(\d+)/.exec(String(r?.id ?? ''))?.[1]);
    const title = clean(r?.title);
    if (!Number.isSafeInteger(id) || id <= 0 || out.has(id) || !TAG.test(title)) continue;
    const at = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(r.published_on ?? '') ? r.published_on : '';
    if (at && tooOld(at, now)) continue;
    const country = /^[a-z]{2}$/i.test(r.country_iso ?? '') ? r.country_iso.toUpperCase() : '';
    out.set(id, {
      id,
      title: clean(title.replace(TAG, '').replace(/^[\s:–—-]+/, '')) || title,
      company: clean(r.company_name),
      city: titleCase(clean(r.city)),
      zip: /^\d{5}$/.test(r.zip ?? '') ? r.zip : '',
      country,
      countryName: clean(r.country),
      at,
      contract: clean(r.contract),
      sector: clean(r.sector),
      path: offerPath(r.link, id),
      by: clean(r.author), // la personne de l'école qui a publié l'annonce
      companyId: Number(/\/(\d+)$/.exec(String(r.company_link ?? ''))?.[1]) || 0,
    });
  }
  return [...out.values()].sort((a, b) => b.at.localeCompare(a.at) || b.id - a.id);
}

/**
 * La plus récente (date de publication, puis numéro) : { id, at }, ou null. Une offre datée dans le
 * futur (horloge d'Alumni, saisie erronée) n'est pas retenue : gardée comme « dernière vue », elle
 * cachait les vraies nouvelles offres jusqu'à sa date (le serveur la refuse aussi, offers.go).
 */
export function latestOf(list = [], now = Date.now()) {
  let m = null;
  const ahead = (at) => Date.parse(at.replace(' ', 'T')) > now + 5 * MIN;
  for (const o of list) if (o.at && !ahead(o.at) && (!m || o.at > m.at || (o.at === m.at && o.id > m.id))) m = { id: o.id, at: o.at };
  return m;
}

// ---------------------------------------------------------------- détail d'une offre

// Jeton de l'API du site, délivré à la session Alumni : en mémoire, 4 minutes.
let token = null;
async function apiToken(retry = true) {
  if (token && Date.now() - token.at < 4 * MIN) return token.v;
  const res = await http(`${BASE}/auth/token`, { headers: XHR });
  if (res.status >= 500) throw new PortalDown('Alumni', `HTTP ${res.status}`);
  const v = res.ok ? (await res.json().catch(() => null))?.token : null;
  if (typeof v === 'string' && v) {
    token = { v, at: Date.now() };
    return v;
  }
  if (retry) {
    await openSession(); // session Alumni expirée : reconnexion ENT, une fois
    return apiToken(false);
  }
  throw new Error('Alumni ne donne pas le détail des offres pour l’instant.');
}

/** Une demande à l'API du site (/api/v2/…), comme le fait sa page. */
async function api(path) {
  for (let attempt = 0; ; attempt++) {
    const res = await http(`${BASE}/api/v2/${path}`, { headers: { ...XHR, Authorization: await apiToken() } });
    if (res.status >= 500) throw new PortalDown('Alumni', `HTTP ${res.status}`);
    if (res.status === 401 && attempt === 0) {
      token = null;
      continue;
    }
    if (!res.ok) throw new Error(`Alumni n’a pas répondu (HTTP ${res.status}).`);
    return res.json();
  }
}

/**
 * Détail d'une offre (gardé 2 jours), de deux sources lues ensemble, comme les montre le site :
 * l'API (durée, contrat, fin de publication, pièce jointe, contact) et la page de l'offre, qui seule
 * a la présentation de l'entreprise rédigée pour l'annonce, « Proposé par » et le reste d'« En bref ».
 * Une des deux qui manque n'empêche pas l'autre.
 */
export function offerDetail(id, path = '') {
  if (!Number.isSafeInteger(id) || id <= 0) return Promise.reject(new Error('offre inconnue'));
  return cached(`alumni:offer2:${id}`, 2 * DAY, async () => {
    const [a, p] = await Promise.allSettled([api(`career/job/${id}`), offerPage(path, id)]);
    if (a.status === 'rejected' && p.status === 'rejected') throw a.reason;
    return mergeDetail(a.status === 'fulfilled' ? toDetail(a.value, htmlText) : null, p.status === 'fulfilled' ? p.value : null);
  });
}

/** Page de l'offre sur Alumni (HTML, lu dans un document inerte) → ce qu'elle seule contient. */
async function offerPage(path, id) {
  if (!new RegExp(`^/jobboard/offer/[a-z0-9-]+/[a-z0-9-]*/${id}$`, 'i').test(path)) throw new Error('page de l’offre inconnue');
  const get = () => http(`${BASE}/fr${path}`);
  let res = await get();
  if (/login|sso-login/.test(new URL(res.url).pathname)) {
    await openSession();
    res = await get();
  }
  if (res.status >= 500) throw new PortalDown('Alumni', `HTTP ${res.status}`);
  if (!res.ok) throw new Error(`Alumni n’a pas donné la page de l’offre (HTTP ${res.status}).`);
  return readPage(parse(stripActive(await res.text())));
}

/**
 * Le HTML d'Alumni sans ce que le Hub ne lit jamais (scripts, styles, liens, attributs « on… » et
 * « style ») : analysé ainsi, rien n'y est même proposé au navigateur, qui sinon signale chaque
 * gestionnaire et chaque style en ligne bloqués par la politique de sécurité de la page.
 */
export function stripActive(html) {
  return String(html ?? '')
    .replace(/<(script|style|noscript|template|iframe|object|embed|svg)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(?:link|meta|base)\b[^>]*>/gi, '')
    .replace(/\s(?:on[a-z]+|style)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
}

/** Document de la page d'une offre → { text, company, by, contact, bref } (rien d'autre n'est lu). */
export function readPage(doc) {
  const side = (title) => [...doc.querySelectorAll('h3')].find((h) => h.textContent.trim() === title)?.closest('.pb-6') ?? null;
  let by = null;
  try {
    const p = JSON.parse(doc.querySelector('[data-person]')?.getAttribute('data-person') || 'null');
    if (p?.display_name) by = { name: clean(p.display_name), role: clean(p.job_title) };
  } catch {}
  let contact = null;
  const box = side('Personne à contacter');
  if (box) {
    const mail = box.querySelector('a[href^="mailto:"]')?.getAttribute('href')?.slice(7).trim() ?? '';
    const tel = box.querySelector('a[href^="tel:"]')?.textContent ?? '';
    const name = clean(box.querySelector('.main-text-card')?.textContent);
    const civ = /^(M\.|Mme|Mlle)\s+/.exec(name)?.[1] ?? '';
    const email = MAIL.test(mail) ? mail : '';
    const phone = /^[+\d][\d\s.()-]{5,24}$/.test(tel.trim()) ? clean(tel) : '';
    if (name || email || phone) contact = { civ, name: name.slice(civ.length).trim(), role: '', email, phone };
  }
  const bref = [...(side('En bref')?.querySelectorAll('.iconText') ?? [])].map((e) => ({ icon: e.previousElementSibling?.className ?? '', text: clean(e.textContent) })).filter((b) => b.text);
  return {
    text: nodeText(doc.getElementById('bodyContent_description')),
    company: nodeText(doc.getElementById('bodyContent_companyInformation')),
    by,
    contact,
    bref,
  };
}

const NO_DETAIL = { text: '', profile: '', duration: '', contract: '', sector: '', until: '', file: '', company: { id: 0, name: '', text: '', address: '', zip: '', city: '' }, contact: null };

/** Les deux sources réunies : l'API d'abord pour ce qu'elle a, la page pour le reste. */
export function mergeDetail(a, p) {
  const d = a ?? NO_DETAIL;
  const bref = p?.bref ?? [];
  const contract = d.contract || bref.find((b) => /briefcase/.test(b.icon))?.text || '';
  const duration = d.duration || bref.find((b) => /timer|clock/.test(b.icon))?.text || '';
  return {
    ...d,
    text: d.text || p?.text || '',
    contract,
    duration,
    company: { ...d.company, text: p?.company || d.company.text || '' },
    contact: d.contact || p?.contact || null,
    by: p?.by ?? null,
    // Le reste d'« En bref » (télétravail, niveau…) : le contrat et la durée y sont déjà, une fois.
    extra: bref.filter((b) => !/briefcase|timer|clock/.test(b.icon)).map((b) => b.text).filter((t) => t !== contract && t !== duration && t !== d.sector),
  };
}
/** Détail déjà lu (2 jours au plus), pour ouvrir la fiche sans attendre. */
export const keptDetail = (id) => peek(`alumni:offer2:${id}`, 2 * DAY);

/** Fiche de l'entreprise sur Alumni (gardée 7 jours) : sa présentation, quand l'offre n'en a pas. */
export function companyInfo(id) {
  if (!Number.isSafeInteger(id) || id <= 0) return Promise.reject(new Error('entreprise inconnue'));
  return cached(`alumni:company:${id}`, 7 * DAY, async () => toCompany(await api(`business/company/${id}`), htmlText));
}

/**
 * Lit en avance le détail des offres les plus récentes (10), une à la fois, pour que leur fiche
 * s'ouvre sans attendre. S'arrête à la première erreur (Alumni indisponible).
 */
export async function prefetch(list, n = 10) {
  for (const o of list.slice(0, n)) {
    if (keptDetail(o.id)) continue;
    try {
      await offerDetail(o.id, o.path);
    } catch {
      return;
    }
  }
}

/** Pièce jointe d'une annonce (sur Alumni seulement, en HTTPS) : { bytes, name }. */
export async function offerFile(url) {
  const u = fileUrl(url);
  if (!u) throw new Error('pièce jointe introuvable');
  const get = () => http(u, { timeout: 180_000 });
  let res = await get();
  if (res.redirected && /login/.test(new URL(res.url).pathname)) {
    await openSession();
    res = await get();
  }
  if (res.status >= 500) throw new PortalDown('Alumni', `HTTP ${res.status}`);
  if (!res.ok) throw new Error(`Alumni n’a pas donné la pièce jointe (HTTP ${res.status}).`);
  return { bytes: res.bytes(), name: decodeURIComponent(u.split('/').pop()) };
}

/** Lien d'une pièce jointe d'Alumni, ramené en HTTPS ; vide s'il mène ailleurs. */
export function fileUrl(u) {
  const m = /^https?:\/\/alumni\.univ-jfc\.fr(\/medias\/[\w/.-]+\.(?:pdf|docx?|odt|png|jpe?g))$/i.exec(String(u ?? ''));
  return m ? `${BASE}${m[1]}` : '';
}

const label = (x) => clean(x?.name?.fr ?? x?.name?.en ?? (typeof x?.name === 'string' ? x.name : ''));
const MAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i;

/** Réponse de l'API pour une offre → ce que la fiche affiche. */
export function toDetail(j, text = (s) => clean(s)) {
  const e = j?._embedded ?? {};
  const r = e.recruiter ?? {};
  const name = clean([r.firstname, r.lastname].filter(Boolean).join(' '));
  const email = MAIL.test(String(r.email ?? '').trim()) ? r.email.trim() : '';
  const phone = /^[+\d][\d\s.()-]{5,24}$/.test(String(r.phone ?? '').trim()) ? clean(r.phone) : '';
  const co = e.company ?? {};
  return {
    text: text(j?.description),
    profile: text(j?.candidate_profile),
    duration: label(e.duration),
    contract: label(e.contract),
    sector: label(e.sector),
    until: /^\d{4}-\d\d-\d\d/.test(j?.unpublished_at ?? '') ? j.unpublished_at.slice(0, 10) : '',
    file: fileUrl(j?.description_file),
    company: {
      id: Number(co.id) || 0,
      name: clean(co.name),
      text: text(co.description),
      address: clean([co.address, co.address_optional].filter(Boolean).join(', ')),
      zip: /^\d{5}$/.test(co.zip ?? '') ? co.zip : '',
      city: titleCase(clean(co.city)),
    },
    // Personne à contacter, telle qu'Alumni la montre à ses membres (gardée sur l'appareil seulement).
    contact: name || email || phone ? { civ: { MALE: 'M.', FEMALE: 'Mme' }[r._embedded?.civility?.name] ?? '', name, role: clean(r.function), email, phone } : null,
  };
}

/** Réponse de l'API pour une entreprise → sa présentation. */
export function toCompany(j, text = (s) => clean(s)) {
  return { text: text(j?.description) || text(j?.provided_description) };
}

const BLOCK = new Set(['P', 'DIV', 'UL', 'OL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TABLE', 'TR', 'SECTION', 'ARTICLE', 'BLOCKQUOTE']);

/** HTML de l'annonce → texte (paragraphes, puces), analysé dans un document inerte (sanitize.js). */
export function htmlText(html) {
  if (typeof html !== 'string' || !html.trim()) return '';
  const doc = parse(stripActive(html));
  return nodeText(doc.body ?? doc);
}

/** Texte d'un élément (paragraphes, puces), 8 000 caractères au plus. */
function nodeText(el) {
  if (!el) return '';
  let out = '';
  const walk = (node) => {
    for (const c of node.childNodes) {
      if (c.nodeType === 3) out += c.nodeValue.replace(/\s+/g, ' ');
      if (c.nodeType !== 1 || c.tagName === 'SCRIPT' || c.tagName === 'STYLE') continue;
      if (c.tagName === 'BR') out += '\n';
      else if (c.tagName === 'LI') out += '\n• ';
      else if (BLOCK.has(c.tagName)) out += '\n\n';
      walk(c);
      if (BLOCK.has(c.tagName)) out += '\n\n';
    }
  };
  walk(el);
  return out
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 8000);
}
