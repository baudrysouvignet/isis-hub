// Rubrique Stages d'ISIS Hub : les stages faits par les étudiants d'ISIS, sur une carte de France
// (région, département, ville), en liste, avec une recherche et des filtres. Une fiche par structure :
// les stages faits là (sujets, périodes, niveaux), les maîtres de stage et les contacts RH, avec
// leurs adresses. Anonyme : aucun nom d'étudiant (le serveur les efface dès le dépôt).
//
// Fermée tant que l'administration ne l'ouvre pas. Les données ne viennent que du serveur, à une
// session ouverte par un ticket CAS : l'index (recherche, carte) n'a aucune adresse e-mail, les
// contacts d'une structure se lisent fiche par fiche. Rien n'est gardé, ni sur l'appareil ni sur le
// serveur, de qui consulte ni de ce qui est ouvert : seule l'ouverture de la rubrique est comptée,
// anonymement, comme une visite du Hub (onVisit).
//
// Volet « Stages des anciens étudiants » de l'onglet Insertion pro. Le volet « Offres » (offres.js) partage ses données,
// sa carte et sa fiche : une ville où l'école propose une offre a un anneau bleu, une structure qui
// recrute le dit sur sa carte et sur sa fiche, et une offre dit ce qu'ISIS sait déjà de la structure.

import { $, $$, h, icon, toast, motionOK, EASE } from '../core/dom.js';
import { prefs } from '../core/store.js';
import { modal, copyButton } from '../ui/layout.js';
import { api, StagesError } from './api.js';
import { createModel, blank, yearLabel, DURATIONS, STATUTS } from './model.js';
import { sic, logo, monthLabel, plural, dayLabel, initials, AWAY, mapLevel, zoneNav, appliedChip, appliedBox, fullTitle, overlayFocus } from './kit.js';
import { companyKey, onAppliedChange } from './applied.js';
import { whenKnown } from '../core/seen.js';
import { withOffers } from './offers.js';
import { createOffres } from './offres.js';
import { replaceStep } from '../core/nav.js';

const levelsLabel = (ls) => (ls.length ? `FIE ${ls.join(' · ')}` : '');
const span = (a, b) => (a == null ? '' : a === b ? yearLabel(a) : `${yearLabel(a)} → ${yearLabel(b)}`);
/** Première phrase de la mission (150 caractères au plus). */
const subject = (mi) => {
  if (!mi) return '';
  const first = mi
    .split(/(?<=[.!?;])\s+|\n+/)[0]
    .trim()
    .replace(/\s*[;:,]$/, ''); // « …des admissions; » : la phrase coupée ne finit pas sur un point-virgule
  return first.length > 150 ? `${first.slice(0, 147).replace(/\s+\S*$/, '')}…` : first;
};
/** Site saisi sans protocole : https:// (le serveur n'accepte que http(s) ou un nom de domaine). */
const webHref = (w) => (/^https?:\/\//i.test(w) ? w : `https://${w}`);


/**
 * o : { app, modes, isSignedIn(), onLogin(), getTicket(), promo(), beforeOpen(), onAvailable(on),
 * onVisit() }
 */
export function createStages(o) {
  const page = $('#stages');
  const els = {
    q: $('[data-stg-q]', page),
    view: $('[data-stg-view]', page),
    filters: $('[data-stg-filters]', page),
    ftoggle: $('[data-stg-ftoggle]', page),
    fcount: $('[data-stg-fcount]', page),
    crumbs: $('[data-stg-crumbs]', page),
    map: $('[data-stg-map]', page),
    legend: $('[data-stg-legend]', page),
    away: $('[data-stg-away]', page),
    title: $('[data-stg-res-title]', page),
    sub: $('[data-stg-res-sub]', page),
    sort: $('[data-stg-sort]', page),
    cards: $('[data-stg-cards]', page),
    pager: $('[data-stg-pager]', page),
    foot: $('[data-stg-foot]', page),
    hiring: $('[data-stg-hiring]', page),
  };

  let available = false; // rubrique ouverte (ou aperçu de l'administration sur cet appareil)
  let open = false;
  let built = false;
  let geo = null;
  let model = null;
  let ix = null;
  let loading = null;
  let failed = null; // dernière erreur de chargement
  let map = null;
  const contacts = new Map(); // structure → Map(contact → { mail, chk }), lue fiche par fiche
  const st = { f: blank(), zone: { kind: 'fr' }, view: 'map', page: 0, sort: 'count' };

  // ---------------------------------------------------------------- données
  /**
   * Un appel qui exige la session de la rubrique (cookie, 30 jours). Perdue entre-temps (expirée,
   * fermée par le serveur), elle est rouverte une fois par un ticket CAS, sans rien demander : la
   * fiche ne disait plus que « Connecte-toi pour voir les stages » à un étudiant connecté.
   */
  let rejoin = null;
  async function withSession(fn) {
    try {
      return await fn();
    } catch (err) {
      if (!(err instanceof StagesError) || err.status !== 401 || !o.isSignedIn()) throw err;
      await (rejoin ??= (async () => api.join(await o.getTicket()))().finally(() => (rejoin = null)));
      return fn();
    }
  }

  /** Session (ticket CAS si besoin), index, puis géométrie de la carte. */
  function ensureData() {
    if (model) return Promise.resolve(model);
    loading ??= (async () => {
      try {
        ix = await withSession(() => api.index());
        geo ??= await import('./geo.js');
        model = createModel(ix, geo);
        failed = null;
        queueMicrotask(() => offres.modelReady()); // offres : liens vers les stages déjà faits
        return model;
      } catch (err) {
        failed = err;
        throw err;
      } finally {
        loading = null;
      }
    })();
    return loading;
  }

  async function structureContacts(id) {
    if (contacts.has(id)) return contacts.get(id);
    const res = await withSession(() => api.structure(id));
    const m = new Map((res.contacts ?? []).map((c) => [c.id, c]));
    contacts.set(id, m);
    return m;
  }

  // ---------------------------------------------------------------- rubrique
  o.modes.register('stages', {
    el: page,
    onEnter() {
      open = true;
      o.onVisit?.();
      if (motionOK()) page.animate({ opacity: [0, 1], transform: ['translateY(8px)', 'none'] }, { duration: 300, easing: EASE });
      show();
    },
    onLeave() {
      open = false;
    },
  });

  function enter() {
    if (!available) return;
    if (!o.isSignedIn()) {
      toast('Connecte-toi pour voir les stages : ils sont réservés aux étudiants d’ISIS.', 'lock');
      // Après onLogin : l'adresse va à l'étape de l'écran de connexion (core/nav.js), pas à celle d'une
      // vue qui se ferme (plein écran, Mes notes…), sinon « #stages » était perdu à la connexion.
      o.onLogin();
      return replaceStep(`${location.pathname}${location.search}#stages`);
    }
    o.beforeOpen?.();
    o.modes.set('stages');
  }

  /** Affiche la page (chargement, erreur ou résultats). */
  async function show() {
    if (!model) {
      els.title.textContent = 'Stages';
      els.sub.textContent = '';
      els.cards.replaceChildren(h('li.stg-empty', {}, h('span.spinner'), h('p', { text: 'Chargement des stages…' })));
      try {
        await ensureData();
      } catch (err) {
        return showError(err);
      }
    }
    build();
    render({ instant: true });
  }

  function showError(err) {
    const closed = err instanceof StagesError && err.status === 404;
    els.title.textContent = closed ? 'Rubrique fermée' : 'Stages indisponibles';
    els.sub.textContent = '';
    els.cards.replaceChildren(
      h(
        'li.stg-empty',
        {},
        h('p', { text: closed ? (prefs.get('stages-apercu') === true ? 'Aperçu : ouvre d’abord l’administration sur cet appareil (sa session dure 8 heures), puis reviens ici.' : 'La rubrique Stages n’est pas ouverte pour l’instant.') : err?.message || 'Les stages n’ont pas pu être chargés.' }),
        closed ? null : h('button.btn.btn--sm', { type: 'button', text: 'Réessayer', on: { click: show } }),
      ),
    );
  }

  // ---------------------------------------------------------------- page
  const myLevel = () => Number(String(o.promo?.() || '').match(/FI[AE]\s*(\d)/i)?.[1]) || null;
  const GROUPS = () => [
    { key: 'level', label: 'Niveau', opts: model.levels.map((v) => [v, `FIE ${v}`]), hint: 'FIE 1 et 2 : stages de découverte ; FIE 3 à 5 : stages d’ingénieur.' },
    { key: 'year', label: 'Année', opts: model.years.map((v) => [v, yearLabel(v)]) },
    { key: 'promo', label: 'Promo', opts: model.promos.map((v) => [v, `Promo ${v}`]) },
    { key: 'sector', label: 'Secteur', opts: model.sectors.map((v) => [v, v]) },
    { key: 'statut', label: 'Structure', opts: [...STATUTS.map((v) => [v, v]), ['Autre', 'Non précisée']] },
    { key: 'dur', label: 'Durée', opts: DURATIONS.map((d) => [d.id, d.label]) },
  ];

  function mountMap() {
    import('./map.js').then(({ createFranceMap }) => {
      els.map.replaceChildren();
      map = createFranceMap(els.map, geo, { onPick: pick, onUp: up });
      render({ instant: true });
    });
  }

  let wired = false;
  function build() {
    if (built) return;
    built = true;
    buildFilters();
    mountMap();
    renderFoot();
    if (wired) return;
    wired = true;
    let qTimer;
    els.q.addEventListener('input', () => {
      clearTimeout(qTimer);
      qTimer = setTimeout(() => {
        st.f.q = els.q.value;
        st.page = 0;
        offres.setQuery(st.f.q); // recherche commune aux volets Offres et Stages des anciens
        render();
        o.onOffers?.();
      }, 160);
    });
    $$('[data-stg-view-btn]', els.view).forEach((b) =>
      b.addEventListener('click', () => {
        st.view = b.dataset.stgViewBtn;
        render();
      }),
    );
    els.sort.addEventListener('change', () => {
      st.sort = els.sort.value;
      st.page = 0;
      render();
    });
    els.ftoggle.addEventListener('click', () => {
      const on = els.ftoggle.getAttribute('aria-expanded') !== 'true';
      els.ftoggle.setAttribute('aria-expanded', String(on));
      els.filters.classList.toggle('is-open', on);
    });
  }

  function renderFoot() {
    const m = ix.meta ?? {};
    const builtOn = ix.built ? new Date(`${ix.built}T12:00:00`).toLocaleDateString('fr-FR') : '';
    els.foot.replaceChildren(
      sic('shield'),
      h(
        'span',
        {},
        `Données : ${plural(model.count, 'stage')}${ix.source ? ` (${ix.source})` : ''}, nettoyées le ${builtOn}${m.merged ? ` : ${m.merged} doublons réunis` : ''}${m.mergedContacts ? `, ${m.mergedContacts} contacts saisis deux fois réunis` : ''}. Seules les informations utiles pour chercher un stage sont gardées. Pas d’export : 12 structures par page, contacts lisibles fiche par fiche. Rien n’est gardé sur ce que tu consultes. Offres de l’école : lues sur Alumni avec ta session ; le serveur ne garde que la dernière parue (pour la pastille) et la position des villes (API Découpage administratif, geo.api.gouv.fr). Carte : Natural Earth (domaine public), communes INSEE, coordonnées GeoNames (CC BY 4.0).`,
      ),
    );
  }

  let filtersWired = false;
  function buildFilters() {
    const row = [];
    const ml = myLevel();
    if (ml) row.push(h('button.stg-chip.stg-chip--me', { type: 'button', attrs: { 'aria-pressed': 'false' }, data: { stgMe: ml }, on: { click: () => toggleMe(ml) } }, sic('people'), `Comme moi : FIE ${ml}`));
    for (const g of GROUPS()) {
      const pop = h('div.stg-pop', { attrs: { role: 'group', 'aria-label': g.label } });
      if (g.hint) pop.append(h('p.stg-pop-hint', { text: g.hint }));
      for (const [v, label] of g.opts) {
        const input = h('input', { type: 'checkbox', value: String(v), on: { change: () => setOpt(g.key, v, input.checked) } });
        pop.append(h('label.stg-opt', {}, input, h('span', { text: label })));
      }
      pop.append(h('button.linklike.stg-pop-clear', { type: 'button', text: 'Effacer', on: { click: () => clearKey(g.key) } }));
      const d = h('details.stg-f', { data: { stgF: g.key } }, h('summary.stg-chip', {}, h('span.stg-chip-l', { text: g.label }), h('span.stg-chip-n', { data: { n: '' } }), icon('chevDown', 'ic ic--xs')), pop);
      d.addEventListener('toggle', () => d.open && $$('details.stg-f[open]', els.filters).forEach((x) => x !== d && (x.open = false)));
      row.push(d);
    }
    const sw = (key, label, iconName) =>
      h('button.stg-chip', { type: 'button', attrs: { 'aria-pressed': 'false' }, data: { stgSw: key }, on: { click: () => ((st.f[key] = !st.f[key]), (st.page = 0), render()) } }, sic(iconName), label);
    row.push(sw('paid', 'Gratifiés', 'coin'), sw('contact', 'Avec contact', 'mail'));
    row.push(h('button.linklike.stg-reset', { type: 'button', text: 'Tout effacer', data: { stgReset: '' }, hidden: true, on: { click: resetAll } }));
    els.filters.replaceChildren(...row);
    if (filtersWired) return;
    filtersWired = true;
    document.addEventListener('click', (e) => e.target.closest?.('details.stg-f') || $$('details.stg-f[open]', els.filters).forEach((x) => (x.open = false)));
    els.filters.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const d = e.target.closest('details.stg-f');
      if (d?.open) {
        e.stopPropagation();
        d.open = false;
        $('summary', d).focus();
      }
    });
  }
  function toggleMe(level) {
    const on = !(st.f.level.size === 1 && st.f.level.has(level));
    st.f.level = new Set(on ? [level] : []);
    st.page = 0;
    render();
  }
  function setOpt(key, v, on) {
    st.f[key][on ? 'add' : 'delete'](v);
    st.page = 0;
    render();
  }
  function clearKey(key) {
    st.f[key].clear();
    st.page = 0;
    render();
  }
  function resetAll() {
    const q = st.f.q;
    st.f = blank();
    st.f.q = q;
    st.page = 0;
    render();
  }
  /** Recherche effacée (commune aux volets Offres et Stages des anciens). */
  function clearQuery() {
    els.q.value = '';
    st.f.q = '';
    st.page = 0;
    offres.setQuery('');
    render();
    o.onOffers?.();
    els.q.focus();
  }
  function syncFilters() {
    let n = 0;
    for (const g of GROUPS()) {
      const d = $(`[data-stg-f="${g.key}"]`, els.filters);
      const set = st.f[g.key];
      n += set.size ? 1 : 0;
      d.classList.toggle('is-on', set.size > 0);
      $$('input', d).forEach((i) => (i.checked = set.has(g.key === 'sector' || g.key === 'statut' || g.key === 'dur' ? i.value : Number(i.value))));
      const first = g.opts.find(([v]) => set.has(v));
      $('[data-n]', d).textContent = set.size === 0 ? '' : set.size === 1 ? `: ${first?.[1] ?? ''}` : ` · ${set.size}`;
    }
    for (const b of $$('[data-stg-sw]', els.filters)) {
      const on = st.f[b.dataset.stgSw];
      b.setAttribute('aria-pressed', String(on));
      n += on ? 1 : 0;
    }
    const me = $('[data-stg-me]', els.filters);
    me?.setAttribute('aria-pressed', String(st.f.level.size === 1 && st.f.level.has(Number(me.dataset.stgMe))));
    $('[data-stg-reset]', els.filters).hidden = n === 0;
    els.fcount.hidden = n === 0;
    els.fcount.textContent = String(n);
  }

  // Carte : zones, fil d'Ariane, remonter d'un niveau (kit.js, commun avec les offres).
  const nav = zoneNav(() => geo, (id) => placeOf(id));
  const DEP = nav.deps;
  function pick(sel) {
    if (sel.kind === 'place') {
      const p = placeOf(sel.id);
      st.zone = { kind: 'place', id: p.id, dep: p.dep, reg: p.reg };
    } else st.zone = sel;
    st.page = 0;
    render();
    if (matchMedia('(max-width: 899.98px)').matches && sel.kind === 'place') els.title.scrollIntoView({ behavior: motionOK() ? 'smooth' : 'auto', block: 'start' });
  }
  const zoneName = nav.name;
  const placeLine = (p) =>
    !p ? '' : p.zone === 'monde' || p.zone === 'om' ? `${p.n} · ${p.pays}` : p.zone === 'inconnu' ? 'Lieu non renseigné' : `${p.n} · ${nav.dep(p.dep)?.n ?? ''} (${p.dep})`;

  const go = (zone) => ((st.zone = zone), (st.page = 0), render());
  /** Remonter d'un niveau (ville → département → région → France). */
  function up() {
    const z = nav.parent(st.zone);
    if (!z) return false;
    go(z);
    return true;
  }

  const renderCrumbs = () => els.crumbs.replaceChildren(...nav.crumbs(st.zone, go));

  function renderAway(counts) {
    els.away.replaceChildren(
      ...['om', 'monde', 'inconnu']
        .filter((k) => counts.away[k] > 0)
        .map((k) =>
          h(
            'button.stg-away-b',
            { type: 'button', data: { away: k }, attrs: { 'aria-pressed': String(st.zone.kind === 'away' && st.zone.code === k), 'aria-label': `${AWAY[k].label} : ${plural(counts.away[k], 'stage')}` }, on: { click: () => pick({ kind: 'away', code: k }) } },
            sic(AWAY[k].icon),
            h('span', { text: AWAY[k].label }),
            h('b', { text: String(counts.away[k]) }),
          ),
        ),
    );
  }

  function renderLegend(counts) {
    const lv = mapLevel(st.zone);
    const dep = DEP();
    const vals =
      lv.kind === 'fr'
        ? Object.values(counts.reg)
        : Object.entries(counts.dep)
            .filter(([d]) => (lv.kind === 'reg' ? dep.get(d)?.r === lv.code : dep.get(d)?.r === dep.get(lv.code).r))
            .map(([, n]) => n);
    const max = Math.max(0, ...vals);
    if (!max) return els.legend.replaceChildren();
    els.legend.replaceChildren(
      h('span.stg-legend-l', { text: lv.kind === 'fr' ? 'Stages par région' : 'Stages par département' }),
      h('span.stg-legend-bar', {}, ...[1, 2, 3, 4, 5].map((q) => h(`i.q${q}`))),
      h('span.stg-legend-n', { text: '1' }),
      h('span.stg-legend-n', { text: String(max) }),
      h('span.stg-legend-dot', {}, h('i'), 'une ville'),
      ...(offres.list().some((x) => !x.p.zone) ? [h('span.stg-legend-dot.is-offer', {}, h('i'), 'offre en cours')] : []),
    );
  }

  function cardEl(it) {
    const chips = [
      h('span.stg-c-n', { text: it.n === it.total ? plural(it.n, 'stage') : `${it.n} sur ${plural(it.total, 'stage')}` }),
      it.levels.length ? h('span.stg-c-chip', { text: levelsLabel(it.levels) }) : null,
      it.from ? h('span.stg-c-chip', { text: span(it.from, it.to) }) : null,
    ];
    const hires = offres.forCompany(it.id).length;
    if (hires) chips.unshift(h('span.stg-c-hire', {}, icon('briefcase', 'ic ic--xs'), hires > 1 ? `${hires} offres en cours` : 'Recrute en ce moment'));
    const applied = appliedChip(companyKey(it.name, it.place?.id));
    chips.unshift(applied);
    return h(
      'li.stg-card-li',
      {},
      h(
        'button.stg-card',
        { type: 'button', data: { stgCard: it.id }, on: { click: () => openSheet(it.id, it.stageIds) }, attrs: { 'aria-label': `${it.name}, ${placeLine(it.place)}, ${plural(it.n, 'stage')}${hires ? ', recrute en ce moment' : ''}${applied ? ', tu y as postulé' : ''}` } },
        logo(it),
        h(
          'span.stg-c-main',
          {},
          h('span.stg-c-name', { text: it.name }),
          h('span.stg-c-place', {}, icon('pin', 'ic ic--xs'), placeLine(it.place)),
          h('span.stg-c-chips', {}, ...chips),
          it.mission ? h('span.stg-c-mission', { text: it.mission }) : h('span.stg-c-mission.is-empty', { text: 'Mission non décrite dans la fiche' }),
        ),
        h('span.stg-c-side', {}, h('span.stg-c-sector', { text: it.sector }), it.paid ? h('span.stg-c-paid', { attrs: { title: 'Au moins un stage gratifié' } }, sic('coin', 'ic ic--xs'), 'Gratifié') : null),
      ),
    );
  }

  function renderPager(res) {
    if (res.pages <= 1) return els.pager.replaceChildren();
    const go = (p) => {
      st.page = p;
      render();
      els.title.scrollIntoView({ behavior: motionOK() ? 'smooth' : 'auto', block: 'start' });
      // Les boutons de pages sont refaits : le focus va au titre des résultats (sinon en haut de la page).
      els.title.tabIndex = -1;
      els.title.focus({ preventScroll: true });
    };
    els.pager.replaceChildren(
      h('button.btn.btn--ghost.btn--sm', { type: 'button', disabled: res.page === 0, on: { click: () => go(res.page - 1) } }, icon('back', 'ic ic--sm'), 'Précédent'),
      h('span.stg-pager-l', { text: `Page ${res.page + 1} sur ${res.pages}`, attrs: { 'aria-live': 'polite' } }),
      h('button.btn.btn--ghost.btn--sm', { type: 'button', disabled: res.page >= res.pages - 1, on: { click: () => go(res.page + 1) } }, 'Suivant', icon('arrRight', 'ic ic--sm')),
    );
  }

  function render({ instant = false } = {}) {
    if (!built || !model) return;
    const res = model.search(st.f, st.zone, { page: st.page, sort: st.sort });
    st.page = res.page;
    syncFilters();
    page.dataset.view = st.view;
    els.view.dataset.active = st.view;
    $$('[data-stg-view-btn]', els.view).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.stgViewBtn === st.view)));
    const keep = overlayFocus(els.map.parentElement);
    renderCrumbs();
    renderAway(res.counts);
    renderLegend(res.counts);
    // La carte après ses boutons : les noms des villes les évitent (map.js).
    map?.update(withOffers(res.counts, offres.list(st.f.q)), mapLevel(st.zone), { place: st.zone.kind === 'place' ? st.zone.id : null, instant, focus: keep.had });
    keep.restore();
    const offersHere = offres.inZone(st.zone, st.f.q).length;
    renderHiring(offersHere);
    els.title.textContent = zoneName(st.zone);
    els.sub.textContent = res.zone.companies
      ? `${plural(res.zone.companies, 'structure')} · ${plural(res.zone.stages, 'stage')}${st.zone.kind === 'fr' && res.counts.total > res.zone.stages ? ` (et ${res.counts.total - res.zone.stages} hors métropole)` : ''}`
      : offersHere
        ? `Pas encore de stage d’ISIS ici · ${plural(offersHere, 'offre')} de l’école.`
        : 'Aucun stage avec ces critères.';
    els.cards.replaceChildren(...res.items.map(cardEl));
    if (!res.items.length) {
      // Ce qui vide la liste : la zone, les filtres, ou la recherche seule (« Effacer les filtres »
      // gardait la recherche et ne changeait alors rien).
      const q = st.f.q.trim();
      const filtered = ['level', 'year', 'promo', 'sector', 'statut', 'dur'].some((k) => st.f[k].size) || st.f.paid || st.f.contact;
      const [label, act] =
        st.zone.kind !== 'fr'
          ? ['Chercher dans toute la France', () => ((st.zone = { kind: 'fr' }), (st.page = 0), render())]
          : filtered
            ? ['Effacer les filtres', resetAll]
            : q
              ? ['Effacer la recherche', clearQuery]
              : [null, null];
      els.cards.append(
        h(
          'li.stg-empty',
          {},
          h('p', { text: offersHere ? 'Personne d’ISIS n’a encore fait de stage ici.' : q && !filtered && st.zone.kind === 'fr' ? `Aucun stage ne correspond à «\u00a0${q}\u00a0».` : 'Rien ici avec ces filtres.' }),
          label ? h('button.btn.btn--sm', { type: 'button', text: label, on: { click: act } }) : null,
        ),
      );
    }
    renderPager(res);
  }

  // ---------------------------------------------------------------- fiche d'une structure
  const dlg = $('[data-stg-sheet]');
  // La carte qui a ouvert la fiche (structure ou offre) : la liste est souvent refaite pendant que la
  // fiche est ouverte (« J'ai postulé », offres relues), et le navigateur ne retrouve plus la carte
  // d'origine. Le focus revient alors sur la nouvelle carte du même élément, pas en haut de la page.
  let opener = null;
  const keyOf = (el) => {
    const card = el?.closest?.('[data-stg-card], [data-off-card]');
    return card ? (card.dataset.stgCard ? `[data-stg-card="${CSS.escape(card.dataset.stgCard)}"]` : `[data-off-card="${CSS.escape(card.dataset.offCard)}"]`) : null;
  };
  const sheetModal = modal(dlg, {
    onClose() {
      const a = document.activeElement;
      if (opener && (!a || a === document.body || dlg.contains(a))) $(opener)?.focus({ preventScroll: true });
      opener = null;
    },
  });
  const sheet = {
    open() {
      if (!dlg.open) opener = keyOf(document.activeElement);
      sheetModal.open();
    },
    close: sheetModal.close,
  };
  const fBody = $('[data-stg-f-body]', dlg);
  let current = null; // { id, matchIds }
  onAppliedChange(() => render()); // repère « Postulé » des cartes (ici, ou depuis un autre appareil)

  /** Une personne (maître de stage, RH), avec son adresse, de quoi la copier et lui écrire. */
  function personEl(p, metaText, pending) {
    let mailRow;
    if (pending && p.hasMail) mailRow = h('p.stg-p-mail.is-none', {}, h('span.spinner'), 'Adresse en cours de lecture…');
    else if (!p.mail) mailRow = h('p.stg-p-mail.is-none', { text: p.hasMail ? 'Adresse indisponible pour l’instant' : 'Pas d’e-mail dans la fiche' });
    else {
      const copy = h('button.icon-btn.icon-btn--sm', { type: 'button', attrs: { 'aria-label': `Copier l’e-mail de ${p.name}` } }, icon('link', 'ic ic--sm'));
      copy.addEventListener('click', () => copyButton(copy, p.mail));
      mailRow = h(
        'p.stg-p-mail',
        {},
        sic('mail', 'ic ic--xs'),
        h('span.stg-p-addr', { text: p.mail }),
        copy,
        h('a.icon-btn.icon-btn--sm', { href: `mailto:${p.mail}`, attrs: { 'aria-label': `Écrire à ${p.name}` } }, icon('send', 'ic ic--sm')),
      );
    }
    const flags = [];
    if (p.mail && p.generic) flags.push(h('span.stg-flag', { text: 'Boîte de service' }));
    if (p.mail && p.chk) flags.push(h('span.stg-flag.stg-flag--warn', { text: 'Adresse qui ne porte pas son nom' }));
    if (p.last && p.last < '2025-01') flags.push(h('span.stg-flag', { text: `Dernier stage en ${monthLabel(p.last)} : a pu changer de poste` }));
    return h(
      'li.stg-person',
      {},
      h('span.avatar.stg-p-av', { text: initials(p.name), attrs: { 'aria-hidden': 'true' } }),
      h(
        'div.stg-p-main',
        {},
        h('p.stg-p-name', {}, h('b', { text: [p.civ, p.name].filter(Boolean).join(' ') || 'Nom non renseigné' })),
        p.role ? h('p.stg-p-role', { text: p.role }) : null,
        metaText ? h('p.stg-p-meta', { text: metaText }) : null,
        mailRow,
        flags.length ? h('p.stg-p-flags', {}, ...flags) : null,
      ),
    );
  }

  function contactsSection(d, full) {
    const people = d.people.map((p) => {
      const role = [...p.kinds].map((k) => (k === 'maitre' ? 'Maître de stage' : 'Responsable / RH')).join(' et ');
      const years = [...p.years].sort();
      const meta = [role, p.n > 1 ? `${p.n} stagiaires encadrés` : null, years.length ? (years.length > 1 ? `${yearLabel(years[0])} → ${yearLabel(years.at(-1))}` : yearLabel(years[0])) : null].filter(Boolean).join(' · ');
      return personEl(model.contact(p.id, full), meta, !full);
    });
    return h(
      'section.sheet-section.stg-s-contacts',
      { data: { stgContacts: '' } },
      h('div.sheet-section-head', {}, h('h3', { text: `Contacts (${people.length})` })),
      people.length ? h('ul.stg-people', {}, ...people) : h('p.hint', { text: 'Aucun contact dans les fiches de cette structure.' }),
      people.length ? h('p.hint.stg-contact-note', {}, sic('shield', 'ic ic--xs'), 'Écris avec ta boîte de l’université : dis que tu es à ISIS et que des étudiants de l’école y ont déjà fait leur stage.') : null,
    );
  }

  /** Un stage : son sujet d'abord, puis le niveau, l'année, la durée (jamais qui l'a fait). */
  function stageEl(s, d) {
    const head = [s.wk ? plural(s.wk, 'semaine') : null, s.d ? `dès ${monthLabel(s.d)}` : null, s.g ? 'gratifié' : null].filter(Boolean).join(' · ');
    const sub = subject(s.mi);
    return h(
      'li',
      { class: s.match ? '' : 'is-dim' },
      h(
        'button.stg-stage',
        { type: 'button', data: { stgStage: s.id }, on: { click: () => openStage(s.id, d) } },
        h('span.stg-st-badge', { attrs: { 'aria-hidden': 'true' } }, h('b', { text: s.f ? `FIE ${s.f}` : 'Stage' }), s.au ? h('small', { text: yearLabel(s.au) }) : null),
        h(
          'span.stg-st-main',
          {},
          sub ? h('b.stg-st-mi', { text: sub }) : h('b.stg-st-mi.is-empty', { text: 'Sujet non décrit' }),
          head ? h('span.stg-st-head', { text: head }) : null,
          s.tutor ? h('span.stg-st-tut', {}, icon('user', 'ic ic--xs'), `Maître de stage : ${s.tutor}`) : null,
        ),
        icon('chevRight', 'ic ic--sm stg-st-go'),
      ),
    );
  }

  /** En un coup d'œil : combien de stages, depuis quand, gratifiés, quelle durée. */
  function summaryEl(d) {
    const years = d.stages.map((s) => s.au).filter(Boolean).sort();
    const weeks = d.stages.map((s) => s.wk).filter(Boolean).sort((a, b) => a - b);
    const chips = [
      [sic('layers', 'ic ic--xs'), plural(d.k.length, 'stage')],
      years.length ? [sic('cal', 'ic ic--xs'), years[0] === years.at(-1) ? yearLabel(years[0]) : `${yearLabel(years[0])} → ${yearLabel(years.at(-1))}`] : null,
      weeks.length ? [sic('clock', 'ic ic--xs'), `${weeks[Math.floor(weeks.length / 2)]} semaines en général`] : null,
      [sic('coin', 'ic ic--xs'), d.paid ? `${d.paid} gratifié${d.paid > 1 ? 's' : ''}` : 'gratification non indiquée'],
    ].filter(Boolean);
    return h('ul.stg-summary', { attrs: { 'aria-label': 'En bref' } }, ...chips.map(([ic, text]) => h('li', {}, ic, h('span', { text }))));
  }

  /** En tête de la fiche d'une structure : ses offres en cours, publiées par l'école. */
  function hiringBanner(id) {
    const hires = offres.forCompany(id);
    if (!hires.length) return null;
    return h(
      'div.off-banner',
      {},
      h('span.off-banner-ic', { attrs: { 'aria-hidden': 'true' } }, icon('briefcase', 'ic')),
      h(
        'div.off-banner-t',
        {},
        h('b', { text: hires.length > 1 ? `Elle propose ${hires.length} stages en ce moment` : 'Elle propose un stage en ce moment' }),
        ...hires.slice(0, 3).map((x) => h('button.off-banner-l', { type: 'button', on: { click: () => offres.openOffer(x.id) } }, h('span', { text: `${x.title}${x.p?.n ? ` · ${x.p.n}` : ''}` }), icon('arrRight', 'ic ic--xs'))),
      ),
    );
  }

  function setHead(d) {
    const lg = logo(d, 'lg');
    lg.setAttribute('data-stg-f-logo', '');
    $('[data-stg-f-logo]', dlg).replaceWith(lg);
    $('[data-stg-f-title]', dlg).textContent = d.n;
    $('[data-stg-f-sub]', dlg).textContent = [placeLine(d.place), d.s, d.st].filter(Boolean).join(' · ');
  }

  async function openSheet(id, matchIds) {
    const d = model?.detail(id, matchIds);
    if (!d) return;
    current = { id, matchIds };
    setHead(d);
    const matched = d.stages.filter((s) => s.match);
    const others = d.stages.filter((s) => !s.match);
    const info = [];
    const addr = [d.a, [d.cp, d.place?.n].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    if (addr) info.push(h('li', {}, icon('pin', 'ic ic--sm'), h('span', { text: addr })));
    if (d.w) info.push(h('li', {}, sic('web'), h('a', { href: webHref(d.w), target: '_blank', rel: 'noopener noreferrer', text: d.w })));
    if (d.t) info.push(h('li', {}, sic('phone'), h('a', { href: `tel:${d.t.replace(/[^\d+]/g, '')}`, text: `${d.t} (standard)` })));
    if (d.naf) info.push(h('li', {}, sic('layers'), h('span', { text: `Activité : ${d.naf}` })));
    info.push(h('li', {}, sic('coin'), h('span', { text: d.paid ? `${d.paid} stage${d.paid > 1 ? 's' : ''} gratifié${d.paid > 1 ? 's' : ''} sur ${d.k.length}` : `Aucun des ${plural(d.k.length, 'stage')} n’indique de gratification` })));
    const full = contacts.get(id) ?? null;
    const body = [
      hiringBanner(id),
      appliedBox(companyKey(d.n, d.p)),
      summaryEl(d),
      h(
        'section.sheet-section',
        {},
        h('div.sheet-section-head', {}, h('h3', { text: `Les stages faits ici (${d.k.length})` })),
        h('p.hint', { text: matched.length < d.stages.length ? `${plural(matched.length, 'stage correspond', 'stages correspondent')} à ta recherche, les autres sont plus bas. Touche un stage pour sa fiche complète.` : 'Touche un stage pour sa fiche complète : dates, missions, maître de stage.' }),
        h('ol.stg-stages', {}, ...matched.map((s) => stageEl(s, d))),
        others.length ? h('details.stg-more', {}, h('summary', { text: `Les ${plural(others.length, 'autre stage', 'autres stages')} de cette structure` }), h('ol.stg-stages', {}, ...others.map((s) => stageEl(s, d)))) : null,
      ),
      contactsSection(d, full),
      h('section.sheet-section', {}, h('div.sheet-section-head', {}, h('h3', { text: 'La structure' })), h('ul.stg-info', {}, ...info)),
    ];
    if (d.variants?.length > 1) body.push(h('section.sheet-section.stg-s-variants', {}, h('h3', { text: 'Fiches réunies ici' }), h('p.hint', { text: `Saisie sous ${d.variants.length} noms dans le logiciel de stages : ${d.variants.join(' · ')}.` })));
    if (d.also.length) body.push(h('section.sheet-section', {}, h('h3', { text: 'Aussi ailleurs' }), h('div.stg-also', {}, ...d.also.map((a) => h('button.stg-chip', { type: 'button', on: { click: () => openSheet(a.id) } }, icon('pin', 'ic ic--xs'), `${a.place} · ${plural(a.n, 'stage')}`)))));
    fBody.replaceChildren(...body.filter(Boolean));
    if (!dlg.open) sheet.open();
    fBody.scrollTop = 0; // après l'ouverture : fermée, la fiche garde le défilement de la précédente
    fullTitle(dlg, fBody);
    if (full) return;
    // Contacts de la structure : un appel par fiche ouverte (adresses comprises).
    try {
      const got = await structureContacts(id);
      if (current?.id !== id || !dlg.open) return;
      $('[data-stg-contacts]', fBody)?.replaceWith(contactsSection(d, got));
    } catch (err) {
      if (current?.id !== id) return;
      $('[data-stg-contacts]', fBody)?.replaceWith(contactsSection(d, new Map()));
      toast(err.message || 'Contacts indisponibles pour l’instant.', 'alert');
    }
  }

  function openStage(sid, d) {
    const full = contacts.get(d.id) ?? new Map();
    const s = model.stage(sid, full);
    if (!s) return;
    const back = h('button.btn.btn--ghost.btn--sm.stg-back', { type: 'button' }, icon('back', 'ic ic--sm'), `Retour aux ${plural(d.k.length, 'stage')} de la structure`);
    back.addEventListener('click', () => {
      openSheet(current.id, current.matchIds);
      requestAnimationFrame(() => fBody.querySelector(`[data-stg-stage="${sid}"]`)?.focus());
    });
    const facts = [];
    const fact = (label, value, iconName, wide) => value && facts.push(h(`div.stg-fact${wide ? '.stg-fact--wide' : ''}`, {}, h('dt', {}, sic(iconName, 'ic ic--xs'), label), h('dd', { text: value })));
    fact('Dates', s.db && s.df ? `Du ${dayLabel(s.db)} au ${dayLabel(s.df)}` : s.db ? `À partir du ${dayLabel(s.db)}` : s.d ? `À partir de ${monthLabel(s.d)}` : '', 'cal', true);
    fact('Durée', s.wk ? plural(s.wk, 'semaine') : '', 'clock');
    fact('Année', [s.au ? yearLabel(s.au) : null, s.f ? `FIE ${s.f}` : null, s.pr ? `promo ${s.pr}` : null].filter(Boolean).join(' · '), 'people');
    fact('Gratification', s.g ? 'Oui' : 'Non indiquée', 'coin');
    if (s.ob === false) fact('Type', 'Stage facultatif', 'layers');
    const addr = [s.company.a, [s.company.cp, s.place?.n].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    fact('Lieu', addr, 'map', true);
    const team = [];
    if (s.tutor) team.push(personEl(s.tutor, 'Maître de stage'));
    if (s.hr) team.push(personEl(s.hr, 'Responsable / RH'));
    const body = [
      back,
      h(
        'section.sheet-section.stg-s-stage',
        {},
        h('div.stg-stage-who', {}, h('span.stg-st-badge', { attrs: { 'aria-hidden': 'true' } }, h('b', { text: s.f ? `FIE ${s.f}` : 'Stage' }), s.au ? h('small', { text: yearLabel(s.au) }) : null), h('div', {}, h('h3', { text: subject(s.mi) || `Stage chez ${d.n}`, attrs: { tabindex: '-1' } }), h('p.hint', { text: `Stage chez ${d.n}` }))),
        h('dl.stg-facts', {}, ...facts),
      ),
      h(
        'section.sheet-section',
        {},
        h('div.sheet-section-head', {}, h('h3', { text: 'Missions' })),
        s.mi ? h('p.stg-st-full', { text: s.mi }) : h('p.hint', { text: 'Mission non décrite dans la fiche.' }),
        s.th ? h('p.stg-st-th', {}, h('b', { text: 'Thèmes : ' }), s.th) : null,
      ),
      h('section.sheet-section.stg-s-contacts', {}, h('div.sheet-section-head', {}, h('h3', { text: 'Encadrement' })), team.length ? h('ul.stg-people', {}, ...team) : h('p.hint', { text: 'Ni maître de stage ni responsable dans la fiche.' })),
    ];
    fBody.replaceChildren(...body.filter(Boolean));
    fBody.scrollTop = 0;
    fullTitle(dlg, fBody);
    fBody.querySelector('h3[tabindex]')?.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------- volet Offres (offres.js)
  const offres = createOffres({
    o,
    page: $('#offres'),
    dlg,
    sheet,
    fBody,
    ensureData,
    session: withSession,
    model: () => model,
    ix: () => ix,
    loadGeo: async () => (geo ??= await import('./geo.js')),
    available: () => available,
    openStructure: (id) => ensureData().then(() => openSheet(id), () => {}),
    showStages(zone) {
      st.zone = zone;
      st.page = 0;
      if (o.modes.current() === 'stages') render();
      else enter();
    },
    changed() {
      if (built && open) render();
      o.onOffers?.();
    },
    onQuery(q) {
      st.f.q = q;
      els.q.value = q;
      st.page = 0;
      o.onOffers?.();
    },
  });
  const placeOf = (id) => model?.place(id) ?? offres.placeOf(id);

  /** En tête des résultats : les offres de l'école dans la zone choisie, un clic pour les voir. */
  function renderHiring(n) {
    if (!els.hiring) return;
    els.hiring.hidden = !n;
    if (!n) return els.hiring.replaceChildren();
    els.hiring.replaceChildren(
      h('button.off-link', { type: 'button', on: { click: () => offres.enter(st.zone.kind === 'fr' ? { kind: 'fr' } : st.zone) } }, icon('briefcase', 'ic ic--sm'), h('span', { text: `${plural(n, 'offre')} de l’école ${st.zone.kind === 'fr' ? 'en ce moment' : 'ici'}` }), icon('arrRight', 'ic ic--sm')),
    );
  }

  // ---------------------------------------------------------------- tuile du tableau de bord
  // ---------------------------------------------------------------- ouverture par l'administration
  function setAvailable(on) {
    available = on;
    o.onAvailable?.(on);
  }

  let statusReady = null;
  function checkStatus() {
    statusReady = (async () => {
      // Aperçu (appareil de l'administrateur, choisi depuis l'administration) : la rubrique se montre
      // ici avant d'être ouverte à tous ; le serveur ne la sert qu'aux identifiants de l'administration.
      const preview = prefs.get('stages-apercu') === true;
      let enabled = false;
      try {
        const res = await api.status();
        enabled = Boolean(res.enabled);
        offres.setServer(res.offer);
      } catch {
        enabled = false;
      }
      setAvailable(enabled || preview);
      // Rubrique ouverte et compte connecté : vérification d'Alumni et lecture des offres en avance
      // (signedIn() peut arriver avant cette réponse du serveur : elle relance ici).
      whenKnown(o.isSignedIn()).then(() => (o.onAvailable?.(available), o.isSignedIn() && offres.prewarm()));
      if (location.hash === '#stages' && available && o.isSignedIn()) setTimeout(enter, 50);
      if (location.hash === '#offres' && available && o.isSignedIn()) setTimeout(() => offres.enter(), 50);
    })();
    return statusReady;
  }

  return {
    checkStatus,
    /** État de la rubrique connu (ouverte ou non), 3 s au plus. */
    whenReady: () => Promise.race([statusReady ?? Promise.resolve(), new Promise((r) => setTimeout(r, 3000))]),
    enter,
    isOpen: () => open,
    available: () => available,
    /** Volet Offres (offres.js) : enter, isOpen, escape, hasNew, count… */
    offres,
    /** Stages des anciens qui répondent à la recherche commune (null avant le chargement). */
    count: (q = st.f.q) => (model ? model.search({ ...blank(), q }, { kind: 'fr' }).counts.total : null),
    /** Échap : remonter d'un niveau sur la carte, puis revenir au Hub. */
    escape() {
      if (!up()) o.modes.set('hub');
    },
    /** Connexion au Hub (rien à préparer : les données se chargent à l'ouverture). */
    signedIn() {
      whenKnown(true).then(() => (o.onAvailable?.(available), offres.prewarm())); // « déjà vu » de ce compte, puis lecture en avance
    },
    /** Déconnexion : session et données oubliées, retour au Hub. */
    /** here : déconnexion faite dans un autre onglet, qui a déjà fermé la session ; ici, la mémoire seulement. */
    async signedOut({ here = false } = {}) {
      if (open || offres.isOpen()) o.modes.set('hub'); // volet Offres compris : l'adresse ne garde pas « #offres »
      // Toujours : la session (cookie) peut exister sans que la rubrique ait été ouverte ici.
      if (!here) await api.leave().catch(() => {});
      model = ix = null;
      contacts.clear();
      failed = null;
      offres.reset();
      built = false;
      map = null;
      els.map.replaceChildren();
      st.f = blank();
      st.zone = { kind: 'fr' };
    },
    /** Classe changée : « Comme moi » suit. */
    refresh() {
      if (built) {
        buildFilters();
        render();
      }
    },
  };
}
