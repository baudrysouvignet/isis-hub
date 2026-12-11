// Onglet « Insertion pro » de l'en-tête : trois volets, chacun sa rubrique (ui/modes.js).
//   - Offres : les offres de stage de l'école, lues sur Alumni (stages/offres.js) ;
//   - Stages des anciens étudiants : les stages faits par les étudiants d'ISIS, sur la carte (stages/app.js) ;
//   - Salaires : le simulateur, d'après les alumni (salaires/app.js).
// Une barre en haut des trois passe de l'un à l'autre, avec leur nombre (la recherche, commune aux
// deux premiers, s'y reflète). L'onglet ouvre le plus utile : les offres s'il y en a une nouvelle,
// sinon le dernier volet ouvert (les offres, la première fois). Pastille bleue : nouvelle offre.
// Offres sous cadenas tant qu'Alumni n'est pas relié : l'onglet ouvre alors les stages des anciens,
// et un clic sur « Offres » explique comment se connecter à Alumni.
// L'onglet n'apparaît que si un volet au moins est ouvert par l'administration.

import { $, h, icon } from '../core/dom.js';
import { prefs } from '../core/store.js';

export function createInsertion({ modes, stages, salaires }) {
  const nav = $('[data-ip-nav]');
  const dot = $('[data-stg-dot]');
  const tab = $('#tab-stg');
  const VOLETS = [
    { key: 'offres', short: 'Offres', long: 'Offres de stage', icon: 'briefcase', ok: () => stages.available(), go: () => stages.offres.enter(), n: () => stages.offres.count() },
    { key: 'stages', short: 'Stages des anciens', long: 'Stages des anciens étudiants', icon: 'pin', ok: () => stages.available(), go: () => stages.enter(), n: () => stages.count() },
    { key: 'salaires', short: 'Salaires', long: 'Simulateur de salaire', icon: 'chart', ok: () => salaires.available(), go: () => salaires.enter(), n: () => null },
  ];
  const PRO = new Set(VOLETS.map((v) => v.key));
  const btn = {};

  nav.replaceChildren(
    h(
      'div.ip-seg',
      {},
      ...VOLETS.map((v) => {
        btn[v.key] = h(
          'button.ip-b',
          { type: 'button', data: { ip: v.key }, on: { click: () => modes.current() !== v.key && v.go() } },
          icon(v.icon, 'ic ic--sm'),
          h('span.ip-l', {}, h('span.ip-long', { text: v.long }), h('span.ip-short', { text: v.short })),
          h('span.ip-n', { data: { ipN: '' } }),
          v.key === 'offres' ? h('span.ip-lock', { data: { ipLock: '' }, hidden: true, attrs: { 'aria-hidden': 'true' } }, icon('lock', 'ic ic--xs')) : null,
          v.key === 'offres' ? h('span.ip-dot', { data: { ipDot: '' }, hidden: true, attrs: { 'aria-hidden': 'true' } }) : null,
        );
        return btn[v.key];
      }),
    ),
  );

  function sync() {
    const shown = VOLETS.filter((v) => v.ok());
    modes.setTab('stages', shown.length > 0);
    const cur = modes.current();
    nav.hidden = !PRO.has(cur) || shown.length < 2;
    const fresh = stages.offres.hasNew();
    const locked = stages.offres.locked();
    for (const v of VOLETS) {
      const b = btn[v.key];
      b.hidden = !v.ok();
      if (v.key === cur) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
      const n = v.key === 'offres' && locked ? null : v.n();
      b.querySelector('[data-ip-n]').textContent = n == null ? '' : String(n);
      const lockNote = v.key === 'offres' && locked ? ', verrouillé : connecte-toi d’abord à Alumni' : '';
      b.setAttribute('aria-label', `${v.long}${n == null ? '' : ` : ${n}`}${lockNote}${v.key === 'offres' && fresh ? ', nouvelle offre' : ''}`);
    }
    btn.offres.querySelector('[data-ip-lock]').hidden = !locked;
    btn.offres.classList.toggle('is-locked', locked);
    btn.offres.querySelector('[data-ip-dot]').hidden = !fresh;
    if (dot) dot.hidden = !fresh;
    tab?.setAttribute('aria-description', fresh ? 'Nouvelle offre de stage de l’école' : '');
  }

  /** Onglet de l'en-tête : le volet le plus utile. */
  function enter() {
    const shown = VOLETS.filter((v) => v.ok());
    if (!shown.length) return;
    const last = prefs.get('ipLast');
    // Offres sous cadenas : on ouvre ce qui se lit (les stages des anciens), pas la fenêtre du cadenas.
    const open = stages.offres.locked() ? shown.filter((x) => x.key !== 'offres') : shown;
    const v = (stages.offres.hasNew() && open.find((x) => x.key === 'offres')) || open.find((x) => x.key === last) || open[0] || shown[0];
    v.go();
  }
  modes.onTab('stages', enter);
  modes.onChange((name) => {
    if (PRO.has(name)) prefs.set('ipLast', name);
    sync();
  });
  sync();

  return { sync, enter };
}
