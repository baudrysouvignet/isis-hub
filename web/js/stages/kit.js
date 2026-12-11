// Rubrique Stages et volet Offres : pictogrammes, logos et libellés communs.

import { h, icon } from '../core/dom.js';
import { appliedOn, setApplied, onAppliedChange } from './applied.js';

const NS = 'http://www.w3.org/2000/svg';
// Pictogrammes propres à la rubrique (secteurs, lieux, contacts) : « C… » trace un cercle.
export const ICONS = {
  Santé: ['M9.5 4.5h5v5h5v5h-5v5h-5v-5h-5v-5h5z'],
  Pharmacie: ['M9 3.5h6M10 3.5v5.2L5.6 17a2.5 2.5 0 0 0 2.2 3.5h8.4a2.5 2.5 0 0 0 2.2-3.5L14 8.7V3.5', 'M7.5 14h9'],
  Numérique: ['M8.5 8l-4 4 4 4M15.5 8l4 4-4 4M13.5 5.5l-3 13'],
  Recherche: ['M10.5 17a6.5 6.5 0 1 1 0-13 6.5 6.5 0 0 1 0 13z', 'M15.5 15.5L20 20'],
  Enseignement: ['M2.5 9.5L12 5l9.5 4.5L12 14z', 'M6.5 11.5V16c1.5 1.6 3.4 2.5 5.5 2.5s4-.9 5.5-2.5v-4.5'],
  Industrie: ['M3.5 20.5v-9l5 3v-3l5 3v-3l5 3v6z', 'M16.5 9V3.5h3v7'],
  Public: ['M3.5 9.5L12 4.5l8.5 5', 'M5.5 10v8M10 10v8M14 10v8M18.5 10v8M3.5 20.5h17'],
  Commerce: ['M5 8h14l-1 12.5H6z', 'M9 8V6.5a3 3 0 0 1 6 0V8'],
  Social: ['M12 20s-7.5-4.5-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.5-7.5 10-7.5 10z'],
  Services: ['M3.5 8h17v11.5h-17z', 'M9 8V5.5h6V8M3.5 13h17'],
  'Sport & culture': ['M12 4l2.4 5 5.4.6-4 3.7 1.1 5.4L12 16l-4.9 2.7 1.1-5.4-4-3.7 5.4-.6z'],
  Autre: ['M6 12h.01M12 12h.01M18 12h.01'],
  map: ['M9 4.5l-5.5 2v13l5.5-2 6 2 5.5-2v-13l-5.5 2z', 'M9 4.5v13M15 6.5v13'],
  globe: ['M3.5 12h17', 'M12 3.5c2.4 2.5 3.6 5.3 3.6 8.5s-1.2 6-3.6 8.5c-2.4-2.5-3.6-5.3-3.6-8.5s1.2-6 3.6-8.5z', 'C12 12 8.5'],
  island: ['M4 18.5c2.5-1.5 5-1.5 8 0s5.5 1.5 8 0', 'M12 15.5V9M12 9C10 6 7 6 5.5 7.5M12 9c2-3 5-3 6.5-1.5M12 9c-1-2.5-.5-4.5 1-5.5'],
  question: ['M9.5 9a2.5 2.5 0 1 1 3.6 2.2c-.7.4-1.1 1-1.1 1.8v.5M12 16.5v.1', 'C12 12 8.5'],
  mail: ['M3.5 6.5h17v11h-17z', 'M3.5 7l8.5 6.5L20.5 7'],
  phone: ['M8 3.5H5.5a1.5 1.5 0 0 0-1.5 1.6C4.6 13.4 10.6 19.4 18.9 20a1.5 1.5 0 0 0 1.6-1.5V16l-4-1.5-2 2a12 12 0 0 1-5.5-5.5l2-2z'],
  web: ['C12 12 8.5', 'M3.5 12h17M12 3.5c2.4 2.5 3.6 5.3 3.6 8.5s-1.2 6-3.6 8.5c-2.4-2.5-3.6-5.3-3.6-8.5s1.2-6 3.6-8.5z'],
  coin: ['C12 12 8.5', 'M14.5 9.5c-.5-1-1.5-1.5-2.5-1.5-1.5 0-2.5.8-2.5 2s1 1.6 2.5 2 2.5.9 2.5 2-1 2-2.5 2c-1.1 0-2.1-.5-2.6-1.5M12 6.5V8M12 16v1.5'],
  shield: ['M12 3.5l7 2.5v5.5c0 4.5-3 8-7 9.5-4-1.5-7-5-7-9.5V6z', 'M9 12l2 2 4-4'],
  people: ['C9 8.5 3', 'M3.5 19.5a5.5 5.5 0 0 1 11 0M15.5 5.8a3 3 0 0 1 0 5.4M17.5 14.5a5.5 5.5 0 0 1 3 5'],
  clock: ['C12 12 8.5', 'M12 7.5V12l3 2'],
  cal: ['M4.5 6.5h15v13h-15z', 'M4.5 10.5h15M8.5 4v4M15.5 4v4'],
  layers: ['M12 4l8.5 4.5L12 13 3.5 8.5z', 'M3.5 12.5L12 17l8.5-4.5M3.5 16.5L12 21l8.5-4.5'],
};
export function sic(name, cls = 'ic ic--sm') {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', cls);
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of ICONS[name] || ICONS.Autre) {
    let e;
    if (d.startsWith('C')) {
      const [cx, cy, r] = d.slice(1).trim().split(' ');
      e = document.createElementNS(NS, 'circle');
      e.setAttribute('cx', cx);
      e.setAttribute('cy', cy);
      e.setAttribute('r', r);
    } else {
      e = document.createElementNS(NS, 'path');
      e.setAttribute('d', d);
    }
    svg.append(e);
  }
  return svg;
}

/** Logo d'une structure : monogramme sur une des 12 couleurs, pictogramme du secteur en coin. */
export function logo(c, size = '') {
  const mono = c.mono ?? c.m;
  return h(
    `span.stg-logo.lg-${c.color ?? c.c}${size ? `.stg-logo--${size}` : ''}`,
    { attrs: { 'aria-hidden': 'true' } },
    h('span.stg-logo-m', { text: mono, class: mono.length > 2 ? 'is-long' : '' }),
    h('span.stg-logo-s', {}, sic(c.sector ?? c.s, 'ic')),
  );
}

export const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
export const MONTHS_LONG = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
export const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
export const monthLabel = (ym) => (ym ? `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}` : '');
export const plural = (n, one, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;
export const dayLabel = (iso) => {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${DAYS[dt.getUTCDay()]} ${d === 1 ? '1er' : d} ${MONTHS_LONG[m - 1]} ${y}`;
};
export const initials = (name) =>
  (name || '?')
    .split(/[\s-]+/)
    .filter(Boolean)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

/**
 * Fiche ouverte : si le titre (et sa ligne de lieu) est coupé dans l'en-tête (téléphone, titre très
 * long, stages.css), il est redonné en entier en tête du corps de la fiche.
 */
export function fullTitle(dlg, body) {
  body.querySelector(':scope > .stg-f-full')?.remove();
  const t = dlg.querySelector('[data-stg-f-title]');
  const sub = dlg.querySelector('[data-stg-f-sub]');
  const cut = (e) => e && e.scrollHeight > e.clientHeight + 2;
  if (!cut(t) && !cut(sub)) return;
  body.prepend(h('p.stg-f-full', { attrs: { 'aria-hidden': 'true' } }, t.textContent, h('br'), h('small.hint', { text: sub?.textContent ?? '' })));
}

export const AWAY = {
  om: { label: 'Outre-mer', icon: 'island' },
  monde: { label: 'À l’étranger', icon: 'globe' },
  inconnu: { label: 'Lieu non renseigné', icon: 'question' },
};

// ---------------------------------------------------------------- zones de la carte
// Zone : { kind: 'fr' } | { kind: 'reg', code } | { kind: 'dep', code } | { kind: 'place', id, dep, reg }
// | { kind: 'away', code } (outre-mer, étranger, lieu non renseigné).

/** Ce que montre la carte pour une zone : une ville dans son département, hors métropole la France. */
export const mapLevel = (z) => (z.kind === 'place' ? { kind: 'dep', code: z.dep } : z.kind === 'away' ? { kind: 'fr' } : z);

/**
 * Navigation dans la carte, commune aux stages des anciens et aux offres : nom d'une zone, zone du
 * dessus, fil d'Ariane. `geo()` : régions et départements (chargés à la demande) ; `placeOf(id)` :
 * une ville.
 */
export function zoneNav(geo, placeOf) {
  let seen = null;
  let maps = { dep: new Map(), reg: new Map() };
  const lookup = () => {
    const g = geo();
    if (g && g !== seen) {
      seen = g;
      maps = { dep: new Map(g.DEPTS.map((d) => [d.c, d])), reg: new Map(g.REGIONS.map((r) => [r.c, r])) };
    }
    return maps;
  };
  const dep = (code) => lookup().dep.get(code);
  const reg = (code) => lookup().reg.get(code);

  function name(z) {
    if (z.kind === 'reg') return reg(z.code)?.n ?? '';
    if (z.kind === 'dep') return `${dep(z.code)?.n ?? ''} (${z.code})`;
    if (z.kind === 'place') return placeOf(z.id)?.n ?? '';
    if (z.kind === 'away') return AWAY[z.code].label;
    return 'Toute la France';
  }

  /** La zone du dessus (ville → département → région → France), ou null en France. */
  function parent(z) {
    if (z.kind === 'place') return { kind: 'dep', code: z.dep };
    if (z.kind === 'dep') return { kind: 'reg', code: dep(z.code)?.r };
    if (z.kind === 'reg' || z.kind === 'away') return { kind: 'fr' };
    return null;
  }

  /** Fil d'Ariane de z : [bouton « Remonter » (ou pictogramme de la carte), liste]. go(zone) : y aller. */
  function crumbs(z, go) {
    const trail = [{ label: 'France', zone: { kind: 'fr' } }];
    if (z.kind === 'away') trail.push({ label: AWAY[z.code].label, zone: z });
    const r = z.kind === 'reg' ? z.code : z.kind === 'dep' ? dep(z.code)?.r : z.kind === 'place' ? z.reg : null;
    const d = z.kind === 'dep' ? z.code : z.kind === 'place' ? z.dep : null;
    if (r) trail.push({ label: reg(r)?.n ?? '', zone: { kind: 'reg', code: r } });
    if (d) trail.push({ label: dep(d)?.n ?? '', zone: { kind: 'dep', code: d } });
    if (z.kind === 'place') trail.push({ label: placeOf(z.id)?.n ?? '', zone: z });
    const list = h('ol.stg-crumbs-l');
    trail.forEach((t, i) => {
      const here = i === trail.length - 1;
      list.append(
        h(
          'li',
          {},
          here
            ? h('span.stg-crumb.is-here', { text: t.label, attrs: { 'aria-current': 'location' } })
            : h('button.stg-crumb', { type: 'button', text: t.label, on: { click: () => go(t.zone) } }),
        ),
      );
    });
    const back = h('button.icon-btn.stg-crumbs-back', { type: 'button', attrs: { 'aria-label': 'Remonter d’un niveau' }, on: { click: () => go(parent(z)) } }, icon('back', 'ic ic--sm'));
    return [trail.length > 1 ? back : sic('map'), list];
  }

  return { dep, reg, deps: () => lookup().dep, name, parent, crumbs };
}

/**
 * Le focus est-il sur la carte ou sur un de ses boutons (fil d'Ariane, outre-mer…), refaits à chaque
 * rendu ? Avant de les refaire : `had` (pour map.update) et `restore()`, qui rend le focus au bouton
 * équivalent si la carte ne l'a pas pris (clavier : Entrée sur « À l'étranger » ne le perd plus).
 */
export function overlayFocus(wrap) {
  const a = document.activeElement;
  if (!wrap?.contains(a)) return { had: false, restore() {} };
  const b = a.closest('.stg-away-b');
  const sel = b ? `.stg-away-b[data-away="${b.dataset.away}"]` : a.closest('.stg-crumbs') ? '.stg-crumbs-back, .stg-crumb' : null;
  return { had: true, restore: () => sel && !wrap.contains(document.activeElement) && wrap.querySelector(sel)?.focus({ preventScroll: true }) };
}

// ---------------------------------------------------------------- « J'ai postulé » (applied.js)

/** Repère « Postulé » d'une carte (offre ou structure), sinon null. */
export const appliedChip = (key) => (appliedOn(key) ? h('span.stg-c-applied', {}, icon('check', 'ic ic--xs'), 'Postulé') : null);

const boxes = new Map(); // case affichée → sa mise à jour, si la marque change (autre appareil)
onAppliedChange(() => boxes.forEach((sync) => sync()));

/** Case « J'ai postulé » d'une fiche, avec le jour où elle a été cochée. */
export function appliedBox(key) {
  const input = h('input', { type: 'checkbox' });
  const when = h('span.stg-applied-d');
  const box = h('label.stg-applied', {}, input, h('span.stg-applied-t', {}, h('b', { text: 'J’ai postulé' }), when));
  const sync = () => {
    const d = appliedOn(key);
    input.checked = Boolean(d);
    box.classList.toggle('is-on', Boolean(d));
    const [y, m, day] = (d ?? '').split('-').map(Number);
    when.textContent = d ? `le ${day === 1 ? '1er' : day} ${MONTHS_LONG[m - 1]}${y !== new Date().getFullYear() ? ` ${y}` : ''}` : '';
  };
  input.addEventListener('change', () => setApplied(key, input.checked));
  for (const b of boxes.keys()) if (!b.isConnected) boxes.delete(b); // fiches refermées ou remplacées
  boxes.set(box, sync);
  sync();
  return box;
}
