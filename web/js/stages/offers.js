// Rubrique Stages : les offres de stage de l'école (lues sur Alumni, portals/alumni.js), rangées
// pour la carte, le bandeau du haut et la fiche d'une offre. Fonctions pures, sans le navigateur :
// testées sous Node (test/stages-offers.test.js).

import { fold } from './model.js';

const DAY = 864e5;

/** Offre en France (le serveur situe sa ville) ; l'étranger se place sans lui. */
export const inFrance = (o) => !o.country || o.country === 'FR';

/** Villes à faire situer par le serveur, une fois chacune, dans l'ordre. */
export function citiesToAsk(list) {
  const keys = [];
  const cities = [];
  for (const o of list) {
    if (!inFrance(o) || !o.city) continue;
    const k = `${fold(o.city)}|${o.zip}`;
    if (keys.includes(k)) continue;
    keys.push(k);
    cities.push(o.zip ? { city: o.city, zip: o.zip } : { city: o.city });
  }
  return { keys, cities };
}

/**
 * Chaque offre reçoit son lieu `p` : celui de la rubrique s'il y est déjà (même commune), sinon celui
 * du serveur, l'étranger, ou « lieu non renseigné ». `found` : clé de ville → lieu du serveur.
 * `known(id)` : lieu de la rubrique (ou undefined). Rend les offres complétées (texte de recherche).
 */
export function placeOffers(list, found, known = () => undefined) {
  return list.map((o) => {
    let p;
    if (!inFrance(o)) {
      const n = o.city || o.countryName || 'Étranger';
      p = known(`abroad:${fold(n)}`) ?? { id: `abroad:${fold(n)}`, n, zone: 'monde', pays: o.countryName || o.country, iso: o.country };
    } else {
      const s = o.city ? found.get(`${fold(o.city)}|${o.zip}`) : null;
      p = s ? (known(s.id) ?? s) : { id: 'none:offres', n: o.city || 'Lieu non renseigné', zone: 'inconnu' };
    }
    return { ...o, p, text: fold([o.title, o.company, o.city, o.sector, p.n, p.pays].filter(Boolean).join(' ')) };
  });
}

/** Une offre est dans la zone choisie sur la carte (France : toutes, outre-mer et étranger compris). */
export function inZone(p, zone) {
  if (!zone || zone.kind === 'fr') return true;
  if (zone.kind === 'reg') return p.reg === zone.code && !p.zone;
  if (zone.kind === 'dep') return p.dep === zone.code && !p.zone;
  if (zone.kind === 'place') return p.id === zone.id;
  if (zone.kind === 'away') return p.zone === zone.code;
  return false;
}

/** Offres d'une zone qui répondent à la recherche (mots du titre, de la structure, de la ville). */
export function offersIn(list, zone, q = '') {
  const words = fold(q).trim().split(/\s+/).filter((w) => w.length >= 2);
  return list.filter((o) => inZone(o.p, zone) && words.every((w) => o.text.includes(w)));
}

/**
 * Ajoute les offres aux pastilles de la carte (counts.places de model.search) : `o` offres par ville,
 * y compris dans une ville où personne n'a encore fait de stage.
 */
export function withOffers(counts, list) {
  const places = counts.places.map((p) => ({ ...p, o: 0 }));
  const by = new Map(places.map((p) => [p.id, p]));
  for (const { p } of list) {
    if (p.zone || typeof p.x !== 'number' || typeof p.y !== 'number') continue;
    let cur = by.get(p.id);
    if (!cur) {
      cur = { id: p.id, name: p.n, x: p.x, y: p.y, dep: p.dep, reg: p.reg, n: 0, cos: 0, o: 0 };
      by.set(p.id, cur);
      places.push(cur);
    }
    cur.o += 1;
  }
  return { ...counts, places, offers: list.length };
}

const after = (o, m) => o.at > m.at || (o.at === m.at && o.id > m.id);

/** Nouvelle : publiée après la dernière offre vue ; à la première visite, depuis moins de 7 jours. */
export function isNew(o, prev, now = Date.now()) {
  if (!o.at) return false;
  if (prev?.at) return after(o, prev);
  const t = Date.parse(o.at.replace(' ', 'T'));
  return Number.isFinite(t) && now - t < 7 * DAY;
}

/** La pastille de l'onglet : une offre plus récente que la dernière vue (ou jamais rien vu). */
export function hasNewOffer(server, seen) {
  if (!server?.id || !server.at) return false;
  if (!seen?.at) return true;
  return server.id !== seen.id && after(server, seen);
}

/** La plus récente de deux marques { id, at } (l'une ou l'autre peut manquer). */
export function newest(a, b) {
  if (!a?.at) return b?.at ? b : null;
  if (!b?.at) return a;
  return after(b, a) ? b : a;
}

const coKey = (s) =>
  fold(s)
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(sa|sas|sasu|sarl|groupe|group|france|the)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Structures de la rubrique qui portent le nom de celle de l'offre (ou un de leurs autres noms) :
 * celles de la même ville d'abord, puis celles qui ont accueilli le plus de stages.
 */
export function sameCompanies(o, companies = []) {
  const k = coKey(o.company);
  if (k.length < 3) return [];
  const names = (c) => [c.n, ...(c.variants || []), ...(c.sites || [])].map(coKey).filter(Boolean);
  // Un nom dans l'autre, par mots entiers : « entreprise demo 1 » n'est pas « entreprise demo 11 »,
  // ni « pharma » la « pharmacie centrale ».
  const within = (a, b) => ` ${a} `.includes(` ${b} `);
  const like = (n) => n === k || (n.length >= 6 && k.length >= 6 && (within(n, k) || within(k, n)));
  return companies
    .filter((c) => names(c).some(like))
    .sort((a, b) => (b.p === o.p?.id) - (a.p === o.p?.id) || b.k.length - a.k.length);
}

/** « il y a 3 jours », « hier », « aujourd'hui » : date de publication d'une offre. */
export function ago(at, now = Date.now()) {
  const t = Date.parse(String(at).replace(' ', 'T'));
  if (!Number.isFinite(t)) return '';
  const d0 = new Date(now);
  d0.setHours(0, 0, 0, 0);
  const d1 = new Date(t);
  d1.setHours(0, 0, 0, 0);
  const days = Math.round((d0 - d1) / DAY);
  if (days <= 0) return 'aujourd’hui';
  if (days === 1) return 'hier';
  if (days < 7) return `il y a ${days} jours`;
  if (days < 14) return 'il y a une semaine';
  if (days < 60) return `il y a ${Math.floor(days / 7)} semaines`;
  return `il y a ${Math.floor(days / 30)} mois`;
}

// Secteur de la rubrique (pictogramme du logo) d'après celui d'Alumni, la structure et le titre.
const SECTORS = [
  ['Santé', /sante|hopital|hospitalier|\bchu\b|\bch\b|clinique|medic|patient|soin/],
  ['Pharmacie', /pharma|laboratoire/],
  ['Numérique', /informatique|\besn\b|numerique|logiciel|\bit\b|data|digital|software/],
  ['Recherche', /recherche|irit|inserm|cnrs|inria|laboratoire de/],
  ['Enseignement', /universit|enseignement|ecole|formation/],
  ['Industrie', /industri/],
  ['Public', /public|administration|agence|ministere|federation|collectivite/],
];
export function sectorOf(o) {
  const t = fold([o.sector, o.company, o.title].filter(Boolean).join(' '));
  return SECTORS.find(([, re]) => re.test(t))?.[0] ?? 'Autre';
}

/** Couleur du logo (une des 12), toujours la même pour une structure. */
export function colorOf(name) {
  let n = 0;
  for (const ch of fold(name)) n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  return n % 12;
}
