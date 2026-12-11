// Volet « Offres » de l'onglet Insertion pro : les offres de stage qu'ISIS publie sur Alumni, lues
// depuis cette page avec la session de l'étudiant (portals/alumni.js). Le Hub vérifie sans bruit, peu
// après son ouverture, que la session ENT ouvre Alumni ; tant que ce n'est pas le cas (compte Alumni
// pas encore activé), le volet est fermé par un cadenas : un clic explique comment s'y connecter,
// avec le lien vers Alumni. État retenu dans le « déjà vu » (alumni : { s: 'ok' | 'activate', t }). Une carte (en bleu), une liste, des filtres qui leur sont propres
// (nouvelles, secteur, contrat, structures qui ont déjà accueilli ISIS) et une fiche par offre :
// annonce, contact, pièce jointe, présentation de l'entreprise, et ce qu'ISIS sait déjà de la
// structure (stages faits là, ou dans la même ville).
//
// Rapide : la dernière liste lue (2 jours au plus) s'affiche tout de suite, relue en arrière-plan.
// Elle est lue en avance peu après l'ouverture du Hub, et le détail des 10 plus récentes aussi.
// Le serveur ne garde que la plus récente vue par quelqu'un (pastille de l'onglet) et la position
// des villes (internal/stages/offers.go).

import { $, $$, h, icon, toast, motionOK, EASE } from '../core/dom.js';
import { copyButton, modal } from '../ui/layout.js';
import { createAttachmentViewer } from '../ui/attachments.js';
import { api } from './api.js';
import { blank } from './model.js';
import * as alumni from '../portals/alumni.js';
import { peek, put } from '../net/cache.js';
import { textToFragment } from '../portals/sanitize.js';
import { seen, markSeen } from '../core/seen.js';
import { onUserData } from '../core/userdata.js';
import { sic, logo, plural, dayLabel, initials, AWAY, mapLevel, zoneNav, appliedChip, appliedBox, fullTitle, overlayFocus } from './kit.js';
import { offerKey, onAppliedChange } from './applied.js';
import { replaceStep } from '../core/nav.js';
import { citiesToAsk, placeOffers, offersIn, isNew, hasNewOffer, newest, sameCompanies, ago, sectorOf, colorOf } from './offers.js';

const MIN = 60e3;
const HOUR = 60 * MIN;
const PLACES = 'stages:offer-places'; // ville → lieu, gardé sur l'appareil (chiffré)
const idle = (fn) => (globalThis.requestIdleCallback ? requestIdleCallback(fn, { timeout: 4000 }) : setTimeout(fn, 1200));
const sameMark = (a, b) => a?.id === b?.id && a?.at === b?.at;

/**
 * c : { o (modes, isSignedIn, onLogin, beforeOpen, onVisit), page, dlg, sheet, fBody, ensureData(),
 * session(fn) (appel à la session de la rubrique, rouverte si elle a expiré), model(), ix(), loadGeo(),
 * available(), openStructure(id), showStages(zone), changed() }
 */
export function createOffres(c) {
  const page = c.page;
  const els = {
    q: $('[data-off-q]', page),
    view: $('[data-off-view]', page),
    filters: $('[data-off-filters]', page),
    crumbs: $('[data-off-crumbs]', page),
    map: $('[data-off-map]', page),
    legend: $('[data-off-legend]', page),
    away: $('[data-off-away]', page),
    title: $('[data-off-title]', page),
    sub: $('[data-off-sub]', page),
    sort: $('[data-off-sort]', page),
    note: $('[data-off-note]', page),
    cards: $('[data-off-cards]', page),
  };

  // state : idle | off (pas choisi) | loading | ready | activate (compte Alumni à activer) | error
  const S = { state: 'idle', list: [], err: null, prev: undefined, server: null, loading: null, stale: false };
  const f = { q: '', sector: new Set(), contract: new Set(), fresh: false, known: false };
  // Sur téléphone, la liste d'abord (la carte est à un geste) : on y vient pour lire les offres.
  const st = { zone: { kind: 'fr' }, view: matchMedia('(max-width: 759.98px)').matches ? 'list' : 'map', sort: 'recent' };
  const extra = new Map(); // lieux des offres absents de la rubrique (ville où personne n'a fait de stage)
  let byCompany = new Map(); // structure de la rubrique → offres en cours
  let geo = null;
  let map = null;
  let built = false;
  let open = false;

  // Alumni relié ? « ok » dès qu'une lecture a réussi ; « activate » : compte à activer sur le site.
  const linkState = () => {
    const v = seen('alumni');
    return v && typeof v === 'object' ? v : null;
  };
  const setLink = (s) => linkState()?.s !== s && markSeen('alumni', { s, t: Date.now() });
  /**
   * Le volet est fermé : Alumni a répondu que le compte est à activer. Tant que la vérification n'a
   * pas répondu, il s'ouvre et montre le chargement (un compte relié ne voit jamais le cadenas).
   */
  const locked = () => c.available() && S.state !== 'ready' && linkState()?.s === 'activate';
  const placeOf = (id) => c.model()?.place(id) ?? extra.get(id);

  // ---------------------------------------------------------------- données
  /** Lieu de chaque offre : appareil d'abord, puis le serveur pour les villes encore inconnues. */
  async function placeAll(list) {
    const kept = { ...(peek(PLACES) ?? {}) };
    const { keys, cities } = citiesToAsk(list);
    const ask = keys.map((k, i) => [k, cities[i]]).filter(([k]) => !kept[k]);
    if (!ask.length) c.ensureData().catch(() => null); // villes toutes connues : on n'attend pas (liens ensuite, modelReady)
    if (ask.length) {
      await c.ensureData().catch(() => null); // session de la rubrique, et ses lieux (même commune, même pastille)
      try {
        const res = await c.session(() => api.offerPlaces(ask.map(([, city]) => city)));
        ask.forEach(([k], i) => res?.places?.[i] && (kept[k] = res.places[i]));
        put(PLACES, kept);
      } catch {} // sans lieu : l'offre est listée, pas sur la carte
    }
    const placed = placeOffers(list, new Map(Object.entries(kept)), (id) => c.model()?.place(id));
    extra.clear();
    for (const { p } of placed) if (!c.model()?.place(p.id)) extra.set(p.id, p);
    return placed;
  }

  /** Ce qu'ISIS sait déjà de chaque offre : stages dans la même structure, ou la même ville. */
  function linkPast() {
    const model = c.model();
    const ix = c.ix();
    byCompany = new Map();
    for (const x of S.list) {
      x.past = model && ix ? sameCompanies(x, ix.companies).slice(0, 3) : [];
      x.cityN = model && !x.p.zone && model.place(x.p.id) ? model.search(blank(), { kind: 'place', id: x.p.id }).zone.stages : 0;
      for (const co of x.past) byCompany.set(co.id, [...(byCompany.get(co.id) ?? []), x]);
    }
  }

  function setList(list, stale) {
    S.list = list;
    S.state = 'ready';
    S.stale = stale;
    S.err = null;
    linkPast();
    render();
    c.changed();
  }

  /**
   * Lit les offres : la liste gardée s'affiche tout de suite, Alumni n'est relu que si elle a plus
   * de `fresh` (30 min à l'ouverture du volet, 6 h pour la lecture en avance).
   */
  function load({ force = false, fresh = 30 * MIN, quiet = false } = {}) {
    if (S.state !== 'ready') {
      const kept = alumni.keptOffers();
      if (kept?.length) placeAll(kept).then((pl) => S.state !== 'ready' && setList(pl, true));
    }
    if (!force && S.state === 'ready' && !S.stale && alumni.offersAge() < fresh) return Promise.resolve();
    S.loading ??= (async () => {
      if (S.state !== 'ready' && !alumni.keptOffers()?.length) {
        S.state = 'loading';
        render();
      }
      try {
        const list = await alumni.offers({ force, fresh: force ? 0 : fresh });
        setLink('ok');
        setList(await placeAll(list), false);
        report(alumni.latestOf(list));
        // Annonces lues en avance : durées sur les cartes, sans voler le focus d'une carte choisie.
        idle(() => alumni.prefetch(S.list, 10).then(() => open && !els.cards.contains(document.activeElement) && render()));
      } catch (err) {
        if (S.state === 'ready') {
          S.stale = true; // la liste gardée reste affichée
          if (!quiet && open) toast(`Offres pas relues : ${err.message}`, 'alert');
        } else {
          S.err = err;
          S.state = err instanceof alumni.NeedsActivation ? 'activate' : 'error';
        }
        if (err instanceof alumni.NeedsActivation) setLink('activate');
      } finally {
        S.loading = null;
      }
      render();
      c.changed();
    })();
    return S.loading;
  }

  // ---------------------------------------------------------------- pastille « nouvelle offre »
  /**
   * La marque du serveur (la plus récente offre vue par quelqu'un) ne compte que si cette offre est
   * dans la liste lue sur Alumni, avec la date qu'Alumni lui donne : une marque inventée (numéro ou
   * date) n'allume aucune pastille et ne cache aucune vraie nouvelle offre.
   */
  function server() {
    const o = S.server && S.list?.find((x) => x.id === S.server.id);
    return o?.at ? { id: o.id, at: o.at } : null;
  }
  /** Une offre plus récente que la dernière vue par cet étudiant. */
  const hasNew = () => c.available() && hasNewOffer(server(), seen('offers'));

  function seeMark(mark) {
    const cur = seen('offers');
    const next = newest(cur, mark);
    if (next && !sameMark(next, cur)) markSeen('offers', next);
    c.changed();
  }

  /** La plus récente lue ici : annoncée au serveur si elle l'est plus que la sienne. */
  async function report(mark) {
    if (!mark) return;
    if (!S.server || !sameMark(newest(S.server, mark), S.server)) {
      try {
        const res = await c.session(() => api.offerSeen(mark));
        if (res?.offer?.id) S.server = { id: res.offer.id, at: res.offer.at };
      } catch {}
    }
    if (open) seeMark(newest(server(), mark));
    else c.changed();
  }
  onUserData(() => c.changed()); // vue sur un autre appareil

  // ---------------------------------------------------------------- filtres et zones
  const fresh = (x) => isNew(x, S.prev);
  function matches(zone = st.zone) {
    return offersIn(S.list, zone, f.q).filter(
      (x) =>
        (!f.sector.size || f.sector.has(sectorOf(x))) &&
        (!f.contract.size || f.contract.has(x.contract || 'Stage')) &&
        (!f.fresh || fresh(x)) &&
        (!f.known || x.past?.length > 0),
    );
  }
  const sorted = (list) => {
    const by = {
      recent: (a, b) => b.at.localeCompare(a.at) || b.id - a.id,
      az: (a, b) => a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' }),
      city: (a, b) => (a.p.n || '').localeCompare(b.p.n || '', 'fr') || b.at.localeCompare(a.at),
    }[st.sort];
    return [...list].sort(by);
  };

  // Carte : zones, fil d'Ariane, remonter d'un niveau (kit.js, commun avec les stages des anciens).
  const nav = zoneNav(() => geo, (id) => placeOf(id));
  const zoneName = nav.name;
  function pick(sel) {
    if (sel.kind === 'place') {
      const p = placeOf(sel.id);
      if (!p) return;
      st.zone = { kind: 'place', id: p.id, dep: p.dep, reg: p.reg };
    } else st.zone = sel;
    render();
    if (matchMedia('(max-width: 899.98px)').matches && sel.kind === 'place') els.title.scrollIntoView({ behavior: motionOK() ? 'smooth' : 'auto', block: 'start' });
  }
  const go = (zone) => ((st.zone = zone), render());
  function up() {
    const z = nav.parent(st.zone);
    if (!z) return false;
    go(z);
    return true;
  }

  // ---------------------------------------------------------------- page
  function build() {
    if (built) return;
    built = true;
    let qTimer;
    els.q.addEventListener('input', () => {
      clearTimeout(qTimer);
      qTimer = setTimeout(() => {
        f.q = els.q.value;
        c.onQuery?.(f.q); // la même recherche suit dans le volet Stages des anciens
        render();
      }, 160);
    });
    $$('[data-off-view-btn]', els.view).forEach((b) => b.addEventListener('click', () => ((st.view = b.dataset.offViewBtn), render())));
    els.sort.addEventListener('change', () => ((st.sort = els.sort.value), render()));
    document.addEventListener('click', (e) => e.target.closest?.('details.stg-f') || $$('details.stg-f[open]', els.filters).forEach((x) => (x.open = false)));
    // Échap dans un menu de filtre : il se ferme (comme dans le volet des anciens), le volet reste.
    els.filters.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const d = e.target.closest('details.stg-f');
      if (d?.open) {
        e.stopPropagation();
        d.open = false;
        $('summary', d).focus();
      }
    });
    c.loadGeo().then((g) => {
      geo = g;
      import('./map.js').then(({ createFranceMap }) => {
        els.map.replaceChildren();
        map = createFranceMap(els.map, geo, { onPick: pick, onUp: up });
        render({ instant: true });
      });
    });
  }

  function chipSwitch(key, on, label, iconName, toggle) {
    return h('button.stg-chip', { type: 'button', data: { offKey: key }, attrs: { 'aria-pressed': String(on) }, on: { click: () => (toggle(), render()) } }, sic(iconName), label);
  }
  function chipMenu(label, key, opts) {
    const set = f[key];
    const pop = h('div.stg-pop', { attrs: { role: 'group', 'aria-label': label } });
    for (const v of opts) {
      const input = h('input', { type: 'checkbox', value: v, checked: set.has(v), on: { change: () => (set[input.checked ? 'add' : 'delete'](v), render()) } });
      pop.append(h('label.stg-opt', {}, input, h('span', { text: v })));
    }
    pop.append(h('button.linklike.stg-pop-clear', { type: 'button', text: 'Effacer', on: { click: () => (set.clear(), render()) } }));
    const first = opts.find((v) => set.has(v));
    const d = h(
      `details.stg-f${set.size ? '.is-on' : ''}`,
      { data: { offKey: key } },
      h('summary.stg-chip', {}, h('span.stg-chip-l', { text: label }), h('span.stg-chip-n', { text: set.size === 0 ? '' : set.size === 1 ? `: ${first}` : ` · ${set.size}` }), icon('chevDown', 'ic ic--xs')),
      pop,
    );
    d.addEventListener('toggle', () => d.open && $$('details.stg-f[open]', els.filters).forEach((x) => x !== d && (x.open = false)));
    return d;
  }

  /** Sélecteur de l'élément des filtres qui a le focus, pour le lui rendre une fois la barre refaite. */
  function focusPath(a) {
    const k = els.filters.contains(a) ? a.closest('[data-off-key]')?.dataset.offKey : null;
    if (!k) return null;
    const at = `[data-off-key="${k}"]`;
    if (a.matches('input')) return `${at} input[value="${CSS.escape(a.value)}"]`;
    if (a.matches('summary')) return `${at} > summary`;
    if (a.matches('.stg-pop-clear')) return `${at} .stg-pop-clear`;
    return at;
  }

  function renderFilters() {
    const openKey = $('details.stg-f[open]', els.filters)?.dataset.offKey;
    const had = focusPath(document.activeElement); // une case cochée au clavier garde le focus
    const news = S.list.filter(fresh).length;
    const sectors = [...new Set(S.list.map(sectorOf))].sort((a, b) => (a === 'Autre') - (b === 'Autre') || a.localeCompare(b, 'fr'));
    const contracts = [...new Set(S.list.map((x) => x.contract || 'Stage'))].sort();
    const known = S.list.filter((x) => x.past?.length).length;
    const any = f.sector.size || f.contract.size || f.fresh || f.known;
    els.filters.replaceChildren(
      ...[
      news ? chipSwitch('fresh', f.fresh, `Nouvelles · ${news}`, 'clock', () => (f.fresh = !f.fresh)) : null,
      sectors.length > 1 ? chipMenu('Secteur', 'sector', sectors) : null,
      contracts.length > 1 ? chipMenu('Contrat', 'contract', contracts) : null,
      known ? chipSwitch('known', f.known, `Déjà accueilli ISIS · ${known}`, 'people', () => (f.known = !f.known)) : null,
      any ? h('button.linklike.stg-reset', { type: 'button', text: 'Tout effacer', data: { offKey: 'reset' }, on: { click: () => (f.sector.clear(), f.contract.clear(), (f.fresh = f.known = false), render()) } }) : null,
      ].filter(Boolean),
    );
    const d = openKey && $(`details[data-off-key="${openKey}"]`, els.filters);
    if (d) d.open = true;
    if (had) ($(had, els.filters) ?? $('button, summary', els.filters) ?? els.q).focus();
  }

  function counts(list) {
    const out = { reg: {}, dep: {}, places: new Map(), away: { om: 0, monde: 0, inconnu: 0 } };
    for (const x of list) {
      const p = x.p;
      if (p.zone) {
        out.away[p.zone] += 1;
        continue;
      }
      out.reg[p.reg] = (out.reg[p.reg] || 0) + 1;
      out.dep[p.dep] = (out.dep[p.dep] || 0) + 1;
      if (typeof p.x !== 'number') continue;
      const cur = out.places.get(p.id) || { id: p.id, name: p.n, x: p.x, y: p.y, dep: p.dep, reg: p.reg, n: 0 };
      cur.n += 1;
      out.places.set(p.id, cur);
    }
    out.places = [...out.places.values()];
    return out;
  }

  const renderCrumbs = () => els.crumbs.replaceChildren(...nav.crumbs(st.zone, go));


  const where = (x) => (x.p.zone === 'monde' ? `${x.p.n} · ${x.p.pays}` : x.p.zone === 'inconnu' ? x.city || 'Lieu non précisé' : x.p.dep ? `${x.p.n} (${x.p.dep})` : x.p.n);
  const extLink = (label, href, cls = 'a.btn.btn--ghost.btn--sm') => h(cls, { href, target: '_blank', rel: 'noopener noreferrer' }, label, icon('ext', 'ic ic--sm'));

  function cardEl(x) {
    const isFresh = fresh(x);
    const d = alumni.keptDetail(x.id);
    const pastN = x.past?.reduce((n, co) => n + co.k.length, 0) ?? 0;
    const applied = appliedChip(offerKey(x.id));
    return h(
      'li.stg-card-li',
      {},
      h(
        `button.stg-card.off-card${isFresh ? '.is-new' : ''}`,
        { type: 'button', data: { offCard: x.id }, on: { click: () => openOffer(x.id) }, attrs: { 'aria-label': `${isFresh ? 'Nouvelle offre : ' : ''}${x.title}, ${x.company}, ${where(x)}${applied ? ', tu y as postulé' : ''}` } },
        logo({ mono: initials(x.company), color: colorOf(x.company), sector: sectorOf(x) }),
        h(
          'span.stg-c-main',
          {},
          h('span.off-c-top', {}, isFresh ? h('span.off-new', { text: 'Nouveau' }) : null, h('span.off-when', { text: `Publiée ${ago(x.at)}` })),
          h('span.stg-c-name', { text: x.title }),
          h('span.stg-c-place.off-c-place', {}, h('b', { text: x.company }), h('span.off-c-where', {}, icon('pin', 'ic ic--xs'), where(x))),
          h(
            'span.stg-c-chips',
            {},
            applied,
            x.contract && x.contract !== 'Stage' ? h('span.stg-c-chip', { text: x.contract }) : null,
            d?.duration ? h('span.stg-c-chip', { text: d.duration }) : null,
            pastN ? h('span.stg-c-n', { text: `ISIS y a fait ${plural(pastN, 'stage')}` }) : x.cityN ? h('span.stg-c-chip', { text: `${plural(x.cityN, 'stage')} d’ISIS dans la ville` }) : null,
          ),
        ),
      ),
    );
  }

  /** Chargement bien visible : roue, ce qui se passe, et des lignes grises à la place du texte. */
  function waitEl(title, sub, lines = 0) {
    return h(
      'div.off-wait',
      { attrs: { role: 'status' } },
      h('div.off-wait-head', {}, h('span.spinner'), h('div', {}, h('b', { text: title }), h('small', { text: sub }))),
      lines ? h('div.off-skel', { attrs: { 'aria-hidden': 'true' } }, ...Array.from({ length: lines }, () => h('i'))) : null,
    );
  }

  function noteEl(text, ...actions) {
    return h('div.off-note', {}, h('p', { text }), actions.length ? h('div.off-acts', {}, ...actions) : null);
  }

  /**
   * « Réessayer », « C'est fait » : la note est refaite pendant la lecture et le bouton disparaît. Le
   * focus va à la note (lue à voix haute), puis au nouveau bouton si la lecture échoue encore, ou au
   * titre des offres si elle réussit.
   */
  async function retryLoad() {
    els.note.tabIndex = -1;
    els.note.focus({ preventScroll: true });
    await load({ force: true });
    if (document.activeElement !== els.note && document.activeElement !== document.body) return; // focus déplacé entre-temps
    const to = S.state === 'ready' ? els.title : els.note.querySelector('button, a');
    if (to === els.title) els.title.tabIndex = -1;
    to?.focus({ preventScroll: true });
  }

  function renderNote() {
    const n = els.note;
    switch (S.state) {
      case 'activate':
        return n.replaceChildren(
          noteEl(
            'Ton compte Alumni n’est pas encore activé. Ouvre Alumni une fois avec ton ENT et accepte ses conditions d’utilisation (c’est à toi de le faire, le Hub ne le fait jamais à ta place), puis reviens ici.',
            extLink('Activer sur Alumni', alumni.alumniLink(), 'a.btn.btn--primary.btn--sm'),
            h('button.btn.btn--ghost.btn--sm', { type: 'button', text: 'C’est fait', on: { click: retryLoad } }),
          ),
        );
      case 'error':
        return n.replaceChildren(noteEl(S.err?.message || 'Alumni n’a pas répondu.', h('button.btn.btn--sm', { type: 'button', text: 'Réessayer', on: { click: retryLoad } }), extLink('Ouvrir Alumni', alumni.listLink())));
      case 'loading':
        return n.replaceChildren(waitEl('Chargement des offres de l’école…', 'Le Hub les lit sur Alumni avec ta session ENT : quelques secondes la première fois.'));
      default:
        return n.replaceChildren(...(S.loading && S.stale ? [h('p.off-loading.is-quiet', {}, h('span.spinner'), ' Mise à jour depuis Alumni…')] : []));
    }
  }

  function render({ instant = false } = {}) {
    if (!built) return;
    renderNote();
    page.dataset.view = st.view;
    els.view.dataset.active = st.view;
    $$('[data-off-view-btn]', els.view).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.offViewBtn === st.view)));
    const ready = S.state === 'ready';
    page.classList.toggle('is-empty', !ready);
    renderFilters();
    const all = ready ? matches({ kind: 'fr' }) : [];
    const cnt = counts(all);
    const keep = overlayFocus(els.map.parentElement);
    renderCrumbs();
    els.away.replaceChildren(
      ...['om', 'monde', 'inconnu']
        .filter((k) => cnt.away[k] > 0)
        .map((k) =>
          h(
            'button.stg-away-b',
            { type: 'button', data: { away: k }, attrs: { 'aria-pressed': String(st.zone.kind === 'away' && st.zone.code === k), 'aria-label': `${AWAY[k].label} : ${plural(cnt.away[k], 'offre')}` }, on: { click: () => pick({ kind: 'away', code: k }) } },
            sic(AWAY[k].icon),
            h('span', { text: AWAY[k].label }),
            h('b', { text: String(cnt.away[k]) }),
          ),
        ),
    );
    els.legend.replaceChildren(...(all.length ? [h('span.stg-legend-l', { text: 'Offres en cours' }), h('span.stg-legend-dot.is-offer', {}, h('i'), 'une ville')] : []));
    // La carte après ses boutons : les noms des villes les évitent (map.js).
    map?.update(cnt, mapLevel(st.zone), { place: st.zone.kind === 'place' ? st.zone.id : null, instant, focus: keep.had });
    keep.restore();
    const here = ready ? sorted(matches()) : [];
    const news = here.filter(fresh).length;
    els.title.textContent = zoneName(st.zone);
    els.sub.textContent = !ready ? '' : here.length ? `${plural(here.length, 'offre')}${news ? ` · ${plural(news, 'nouvelle', 'nouvelles')}` : ''} · publiées par ISIS sur Alumni` : S.list.length ? 'Aucune offre avec ces critères.' : 'Aucune offre de l’école en ce moment.';
    els.cards.replaceChildren(...here.map(cardEl));
    if (S.state === 'loading') els.cards.replaceChildren(...[0, 1, 2, 3].map(() => h('li.stg-card-li', { attrs: { 'aria-hidden': 'true' } }, h('span.stg-card.off-card-skel', {}, h('i'), h('i'), h('i')))));
    if (ready && !here.length) {
      els.cards.append(
        h(
          'li.stg-empty',
          {},
          h('p', { text: S.list.length ? 'Pas d’offre de l’école ici avec ces critères.' : 'Aucune offre de l’école en ce moment (de moins de 6 mois).' }),
          S.list.length ? h('button.btn.btn--sm', { type: 'button', text: `Voir les ${plural(S.list.length, 'offre')}`, on: { click: () => (f.sector.clear(), f.contract.clear(), (f.fresh = f.known = false), (f.q = els.q.value = ''), c.onQuery?.(''), (st.zone = { kind: 'fr' }), render()) } }) : extLink('Voir sur Alumni', alumni.listLink()),
        ),
      );
    }
  }

  // ---------------------------------------------------------------- fiche d'une offre
  let current = null;
  onAppliedChange(() => render()); // repère « Postulé » des cartes (ici, ou depuis un autre appareil)
  const viewer = () => createAttachmentViewer();

  function contactEl(p) {
    const label = [p.civ, p.name].filter(Boolean).join(' ') || 'Contact';
    const rows = [];
    if (p.email) {
      const copy = h('button.icon-btn.icon-btn--sm', { type: 'button', attrs: { 'aria-label': `Copier l’e-mail de ${label}` } }, icon('link', 'ic ic--sm'));
      copy.addEventListener('click', () => copyButton(copy, p.email));
      rows.push(h('p.stg-p-mail', {}, sic('mail', 'ic ic--xs'), h('span.stg-p-addr', { text: p.email }), copy, h('a.icon-btn.icon-btn--sm', { href: `mailto:${p.email}`, attrs: { 'aria-label': `Écrire à ${label}` } }, icon('send', 'ic ic--sm'))));
    }
    if (p.phone) rows.push(h('p.stg-p-mail', {}, sic('phone', 'ic ic--xs'), h('a.stg-p-addr', { href: `tel:${p.phone.replace(/[^\d+]/g, '')}`, text: p.phone })));
    return h('ul.stg-people', {}, h('li.stg-person', {}, h('span.avatar.stg-p-av', { text: initials(p.name || p.email), attrs: { 'aria-hidden': 'true' } }), h('div.stg-p-main', {}, h('p.stg-p-name', {}, h('b', { text: label })), p.role ? h('p.stg-p-role', { text: p.role }) : null, ...rows)));
  }

  /**
   * Ferme la fiche (ou la fenêtre du cadenas), puis fn() une fois son étape retirée de l'historique (core/nav.js : retour
   * asynchrone). Sans cette attente, le volet suivant prenait la place de la fiche dans l'historique :
   * l'adresse restait « #offres » et le navigateur remettait le défilement de la liste des offres.
   */
  function afterSheet(fn, dialog = c.dlg, m = c.sheet) {
    if (!dialog.open) return fn();
    const before = history.state?.hubLayer;
    const t0 = Date.now();
    m.close();
    const wait = () => (history.state?.hubLayer !== before || Date.now() - t0 > 700 ? setTimeout(fn, 0) : setTimeout(wait, 16));
    wait();
  }

  function pastEl(x) {
    const items = [];
    for (const co of x.past ?? []) {
      const p = c.model()?.place(co.p);
      items.push(h('button.stg-chip', { type: 'button', on: { click: () => c.openStructure(co.id) } }, sic('layers', 'ic ic--xs'), `${co.n}${p ? ` · ${p.n}` : ''} · ${plural(co.k.length, 'stage')}`));
    }
    if (x.cityN) items.push(h('button.stg-chip', { type: 'button', on: { click: () => afterSheet(() => c.showStages({ kind: 'place', id: x.p.id, dep: x.p.dep, reg: x.p.reg })) } }, icon('pin', 'ic ic--xs'), `${plural(x.cityN, 'stage')} d’ISIS à ${x.p.n}`));
    return h(
      'section.sheet-section',
      {},
      h('div.sheet-section-head', {}, h('h3', { text: 'Ce qu’ISIS en sait déjà' })),
      items.length
        ? h('div.stg-also', {}, ...items)
        : h('p.hint', { text: 'Aucun étudiant d’ISIS n’a encore fait de stage dans cette structure ni dans cette ville : tu ouvrirais la voie.' }),
    );
  }

  async function openOffer(id) {
    const x = S.list.find((y) => y.id === id);
    if (!x) return;
    current = id;
    const { dlg, fBody } = c;
    const lg = logo({ mono: initials(x.company), color: colorOf(x.company), sector: sectorOf(x) }, 'lg');
    lg.setAttribute('data-stg-f-logo', '');
    $('[data-stg-f-logo]', dlg).replaceWith(lg);
    $('[data-stg-f-title]', dlg).textContent = x.title;
    $('[data-stg-f-sub]', dlg).textContent = [x.company, where(x)].filter(Boolean).join(' · ');
    const chip = (ic, text) => h('li', {}, sic(ic, 'ic ic--xs'), h('span', { text }));
    const facts = h('ul.stg-summary', { attrs: { 'aria-label': 'En bref' } });
    const applied = appliedBox(offerKey(x.id));
    const acts = h('div.off-go', {}, extLink('Postuler sur Alumni', alumni.alumniLink(x.path), 'a.btn.btn--primary'), applied);
    const annonce = h('div.off-desc', {}, alumni.keptDetail(id) ? null : waitEl('Chargement de l’annonce…', 'Lue sur Alumni avec ta session : l’annonce, le contact et la présentation de l’entreprise arrivent.', 4));
    const contact = h('section.sheet-section', { hidden: true }, h('div.sheet-section-head', {}, h('h3', { text: 'Personne à contacter' })));
    const company = h('section.sheet-section', { hidden: true }, h('div.sheet-section-head', {}, h('h3', { text: `L’entreprise${x.company ? ` : ${x.company}` : ''}` })));
    const byBox = h('section.sheet-section', { hidden: !x.by }, h('div.sheet-section-head', {}, h('h3', { text: 'Proposé par' })));
    const showBy = (p) => {
      if (!p?.name) return;
      byBox.hidden = false;
      byBox.replaceChildren(byBox.firstChild, h('ul.stg-people', {}, h('li.stg-person', {}, h('span.avatar.stg-p-av', { text: initials(p.name), attrs: { 'aria-hidden': 'true' } }), h('div.stg-p-main', {}, h('p.stg-p-name', {}, h('b', { text: p.name })), h('p.stg-p-role', { text: p.role || 'Pour l’école, sur Alumni' })))));
    };
    showBy(x.by ? { name: x.by } : null);
    const fill = (d) => {
      facts.replaceChildren(
        ...[
          x.at ? chip('cal', `Publiée ${ago(x.at)}`) : null,
          chip('layers', d?.contract || x.contract || 'Stage'),
          d?.duration ? chip('clock', d.duration) : null,
          d?.until ? chip('cal', `En ligne jusqu’au ${dayLabel(d.until)}`) : null,
          d?.sector || x.sector ? chip(sectorOf(x), d?.sector || x.sector) : null,
          ...(d?.extra ?? []).map((t) => chip('layers', t)),
        ].filter(Boolean),
      );
      if (!d) return;
      if (d.file && !$('[data-off-file]', acts)) {
        const name = decodeURIComponent(d.file.split('/').pop());
        applied.before(h('button.btn', { type: 'button', data: { offFile: '' }, on: { click: () => viewer().viewFile({ name: `Annonce · ${x.company || x.title}`, load: () => alumni.offerFile(d.file), orDownload: true }) } }, icon('clip', 'ic ic--sm'), /\.pdf$/i.test(name) ? 'Pièce jointe (PDF)' : 'Pièce jointe'));
      }
      const parts = [];
      if (d.text) parts.push(textToFragment(d.text));
      if (d.profile) parts.push(h('h4.off-h4', { text: 'Profil recherché' }), textToFragment(d.profile));
      if (!parts.length) parts.push(h('p.hint', { text: d.file ? 'L’annonce est dans la pièce jointe, ci-dessus.' : d.company?.text ? 'Pas de texte d’annonce sur Alumni : la présentation de l’entreprise est plus bas.' : 'Pas de texte d’annonce sur Alumni.' }));
      annonce.replaceChildren(...parts);
      if (d.contact) {
        contact.hidden = false;
        contact.replaceChildren(contact.firstChild, contactEl(d.contact));
      }
      const addr = [d.company?.address, [d.company?.zip, d.company?.city].filter(Boolean).join(' ')].filter(Boolean).join(', ');
      const showCompany = (text) => {
        if (!text && !addr) return;
        company.hidden = false;
        company.replaceChildren(company.firstChild, ...(text ? [h('div.off-desc', {}, textToFragment(text))] : []), ...(addr ? [h('p.hint.off-addr', {}, icon('pin', 'ic ic--xs'), addr)] : []));
      };
      showCompany(d.company?.text);
      showBy(d.by);
      const coId = d.company?.id || x.companyId;
      if (!d.company?.text && coId) {
        alumni
          .companyInfo(coId)
          .then((co) => current === id && showCompany(co.text))
          .catch(() => {});
      }
    };
    fill(alumni.keptDetail(id));
    fBody.replaceChildren(
      facts,
      acts,
      h('section.sheet-section', {}, h('div.sheet-section-head', {}, h('h3', { text: 'L’annonce' })), annonce),
      contact,
      company,
      byBox,
      pastEl(x),
      h('p.hint.off-foot', {}, sic('shield', 'ic ic--xs'), 'Offre publiée pour ISIS sur Alumni, lue avec ta session. Elle n’est gardée que sur cet appareil.'),
    );
    if (!dlg.open) c.sheet.open();
    fBody.scrollTop = 0; // après l'ouverture : fermée, la fiche garde le défilement de la précédente
    fullTitle(dlg, fBody);
    try {
      const d = await alumni.offerDetail(id, x.path);
      if (current !== id || !dlg.open) return;
      fill(d);
    } catch (err) {
      if (current !== id) return;
      // Ce qui empêche la lecture, dit simplement : session de l'université expirée, ou Alumni en panne.
      const why =
        err?.name === 'NotSignedIn'
          ? 'Ta session de l’université a expiré : reconnecte-toi au Hub pour lire l’annonce ici. Elle est aussi sur Alumni.'
          : err?.name === 'PortalDown'
            ? 'Alumni ne répond pas pour l’instant : réessaie plus tard, ou lis l’annonce sur Alumni.'
            : 'L’annonce n’a pas pu être lue ici : elle est sur Alumni.';
      if (!alumni.keptDetail(id)) annonce.replaceChildren(h('p.hint', { text: why }));
    }
  }

  // ---------------------------------------------------------------- volet
  c.o.modes.register('offres', {
    el: page,
    onEnter() {
      open = true;
      c.o.onVisit?.();
      if (motionOK()) page.animate({ opacity: [0, 1], transform: ['translateY(8px)', 'none'] }, { duration: 300, easing: EASE });
      if (S.prev === undefined) S.prev = seen('offers') ?? null; // « Nouveau » : depuis la dernière visite
      seeMark(server());
      build();
      render({ instant: true });
      load();
    },
    onLeave() {
      open = false;
      current = null;
    },
  });

  // ---------------------------------------------------------------- cadenas : Alumni à relier
  let lock = null;
  /** Petite fenêtre : se connecter d'abord à l'Alumni d'ISIS, avec le lien ; « C'est fait » vérifie. */
  function openLock() {
    if (!lock) {
      const status = h('p.off-lock-status', { attrs: { role: 'status' }, hidden: true });
      const retry = h('button.btn.btn--ghost', { type: 'button', text: 'C’est fait' });
      const dialog = h(
        'dialog.sheet.off-lock',
        { attrs: { 'aria-labelledby': 'off-lock-title' } },
        h('span.sheet-grab', { attrs: { 'aria-hidden': 'true' } }),
        h(
          'header.sheet-head',
          {},
          h('span.tile-icon', {}, icon('lock', 'ic')),
          h('div', {}, h('h2', { id: 'off-lock-title', text: 'Connecte-toi d’abord à l’Alumni d’ISIS' }), h('p', { text: 'Les offres de stage de l’école sont réservées à ses membres.' })),
          h('button.icon-btn', { type: 'button', data: { sheetClose: '' }, attrs: { 'aria-label': 'Fermer' } }, icon('x', 'ic')),
        ),
        h(
          'div.sheet-body.off-lock-body',
          {},
          h('ol.off-lock-steps', {}, h('li', { text: 'Clique sur « Aller sur Alumni » et connecte-toi avec ton ENT (« Étudiants ou Personnels »).' }), h('li', { text: 'La première fois, accepte les conditions d’utilisation d’Alumni : c’est à toi de le faire, le Hub ne le fait jamais à ta place.' }), h('li', { text: 'Reviens ici et touche « C’est fait » : le Hub lira les offres pour toi, avec ta session, comme pour Moodle.' })),
          status,
        ),
        h('div.sheet-foot', {}, retry, extLink('Aller sur Alumni', alumni.alumniLink(), 'a.btn.btn--primary')),
      );
      ($('.app') ?? document.body).append(dialog); // dans l'appli : ses couleurs et sa police
      const m = modal(dialog);
      retry.addEventListener('click', async () => {
        retry.disabled = true;
        status.hidden = false;
        status.replaceChildren(h('span.spinner'), ' Vérification sur Alumni…');
        await load({ force: true, quiet: true });
        retry.disabled = false;
        if (S.state === 'ready') {
          status.hidden = true;
          afterSheet(() => enter(), dialog, m); // même attente que pour la fiche : l'adresse suit le volet
        } else {
          status.textContent = S.state === 'activate' ? 'Pas encore : Alumni demande toujours d’activer ton compte (conditions d’utilisation à accepter).' : `Pas encore : ${S.err?.message || 'Alumni n’a pas répondu'}.`;
          retry.focus(); // le bouton, désactivé pendant la vérification, avait perdu le focus (parti hors de la fenêtre)
        }
      });
      lock = { m, status };
    }
    lock.status.hidden = true;
    lock.m.open();
  }

  /** Ouvre le volet (zone de la carte facultative), après connexion s'il le faut. */
  function enter(zone) {
    if (!c.available()) return;
    if (!c.o.isSignedIn()) {
      toast('Connecte-toi pour voir les offres : elles sont lues avec ta session de l’université.', 'lock');
      c.o.onLogin(); // puis l'adresse, sur l'étape de l'écran de connexion (voir stages/app.js)
      return replaceStep(`${location.pathname}${location.search}#offres`);
    }
    if (locked()) return openLock();
    if (zone) st.zone = zone;
    c.o.beforeOpen?.();
    c.o.modes.set('offres');
  }

  return {
    enter,
    openOffer,
    isOpen: () => open,
    escape() {
      if (!up()) c.o.modes.set('hub');
    },
    hasNew,
    locked,
    /** Nombre d'offres (filtre de recherche commun), null tant qu'elles ne sont pas lues. */
    count: (q = f.q) => (S.state === 'ready' ? offersIn(S.list, { kind: 'fr' }, q).length : null),
    /** Offres lues, pour la carte des stages des anciens (anneaux verts) ; [] sinon. */
    list: (q = '') => (S.state === 'ready' ? offersIn(S.list, { kind: 'fr' }, q) : []),
    inZone: (zone, q = '') => (S.state === 'ready' ? offersIn(S.list, zone, q) : []),
    /** Offres en cours d'une structure de la rubrique. */
    forCompany: (id) => byCompany.get(id) ?? [],
    placeOf: (id) => extra.get(id),
    /** Recherche commune aux volets Offres et Stages des anciens. */
    setQuery(q) {
      f.q = q;
      if (els.q.value !== q) els.q.value = q;
      render();
    },
    query: () => f.q,
    /** Données de la rubrique chargées : liens vers les stages déjà faits. */
    modelReady() {
      if (S.state !== 'ready') return;
      S.list = placeOffers(S.list, new Map(Object.entries(peek(PLACES) ?? {})), (id) => c.model()?.place(id));
      linkPast();
      render();
      c.changed();
    },
    setServer(mark) {
      S.server = mark?.id && mark?.at ? { id: mark.id, at: mark.at } : null;
      c.changed();
    },
    /**
     * Peu après l'ouverture du Hub : vérifie qu'Alumni est relié et lit les offres en avance (relues
     * si la liste a plus de 6 h). Un compte à activer n'est revérifié qu'au bout de 12 h.
     */
    prewarm() {
      if (!c.available() || !c.o.isSignedIn()) return;
      const ls = linkState();
      if (ls?.s === 'activate' && Date.now() - ls.t < 12 * HOUR) return c.changed();
      // Le serveur annonce une offre que la liste gardée n'a pas : elle est relue tout de suite (la
      // pastille ne s'allume que pour une offre qu'Alumni a montrée, voir server()).
      const kept = alumni.keptOffers() ?? S.list;
      const announced = Boolean(S.server) && !kept.some((x) => x.id === S.server.id);
      idle(() => load({ fresh: announced ? 0 : 6 * HOUR, quiet: true }));
    },
    reset() {
      alumni.reset();
      Object.assign(S, { state: 'idle', list: [], err: null, prev: undefined, loading: null, stale: false });
      extra.clear();
      byCompany = new Map();
      c.changed();
    },
  };
}
