// « Quoi de neuf ? » (pop-up courte, une fois par étudiant et par version) et « Journal des
// versions » (tout le détail, depuis le menu du compte).

import { $, $$, h } from '../core/dom.js';
import { CHANGELOG, LATEST, unseen } from '../core/changelog.js';
import { seen, markSeen } from '../core/seen.js';
import { modal } from './layout.js';
import { tourActive } from './tour.js';

const dateFmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
const when = (iso) => dateFmt.format(new Date(`${iso}T12:00:00`));
const tag = (v) => (v.startsWith('0.') ? `bêta v${v}` : `v${v}`);

export function setupChangelog({ onLaunch, canLaunch = () => true } = {}) {
  const newsDialog = $('dialog[data-news]');
  const launchDialog = $('dialog[data-launch]');
  // Fonction pas ouverte pour ce compte (rubrique Stages fermée par l'administration) :
  // ni l'entrée, ni l'étape, ni la ligne qui en parlent.
  const shown = (only) => !only || canLaunch(only);
  // L'entrée telle que ce compte la voit : elle-même, sa variante « closed » tant que sa fonction est
  // fermée (sans écran de lancement), ou rien.
  const view = (e) => (shown(e.only) ? e : e.closed ? { ...e, ...e.closed, only: undefined, launch: undefined, onlyDetails: e.closed.onlyDetails } : null);
  // Dernière version que ce compte peut voir : c'est elle qu'on marque vue. Une version qui présente
  // une fonction encore fermée (3.0.0 tant que Stages l'est) n'est pas marquée : son écran viendra.
  // Une version discrète (quiet, sans pop-up) n'est jamais celle qu'on marque vue : plus récente
  // qu'une présentation en attente (3.1.0 tant que le simulateur est fermé), elle la ferait sauter.
  const latestShown = () => CHANGELOG.find((e) => !e.quiet && shown(e.only) && (!e.launch?.requires || canLaunch(e.launch.requires)))?.version ?? LATEST;
  const detailsOf = (e) => [...e.details, ...Object.entries(e.onlyDetails ?? {}).flatMap(([k, lines]) => (shown(k) ? lines : []))];
  let go = null; // destination du bouton « Accéder », suivie une fois la fenêtre fermée
  let current = null;
  let queued = []; // deux versions nouvelles d'un coup : l'écran de la suivante, après celui-ci
  const launch = modal(launchDialog, {
    onOpen: () => requestAnimationFrame(() => (launchDialog.scrollTop = 0)),
    onClose() {
      markSeen('changelog', latestShown());
      const to = go;
      go = null;
      if (to) queued = []; // parti vers la nouveauté ou le journal : pas d'autre écran par-dessus
      if (to === 'log') openLog();
      else if (to) onLaunch?.(to);
      else if (queued.length) setTimeout(() => openLaunch(queued.shift()), 450);
    },
  });
  $('[data-launch-go]', launchDialog).addEventListener('click', () => {
    go = current?.launch.go?.to ?? null;
    launch.close();
  });
  $('[data-launch-log]', launchDialog).addEventListener('click', () => {
    go = 'log';
    launch.close();
  });

  /** Écran « nouvelle version » rempli depuis le journal (texte seulement, visuel cloné d'un modèle). */
  function openLaunch(entry) {
    const L = entry.launch;
    current = entry;
    $('[data-launch-chip]', launchDialog).textContent = `Nouveau · ${tag(entry.version)}`;
    const tpl = $(`template[data-launch-art-tpl="${L.art}"]`);
    $('[data-launch-art]', launchDialog).replaceChildren(tpl ? tpl.content.cloneNode(true) : '');
    $('[data-launch-title]', launchDialog).textContent = L.title;
    $('[data-launch-sub]', launchDialog).textContent = L.sub ?? '';
    $('[data-launch-steps]', launchDialog).replaceChildren(
      ...(L.steps ?? []).filter(([, , only]) => shown(only)).slice(0, 3).map(([t, d], i) =>
        h('li', {}, h('span.launch-n', { text: String(i + 1) }), h('div', {}, h('h3', { text: t }), h('p', { text: d })))),
    );
    const priv = $('[data-launch-privacy]', launchDialog);
    priv.hidden = !L.privacy;
    $('span', priv).textContent = L.privacy ?? '';
    const goBtn = $('[data-launch-go]', launchDialog);
    goBtn.hidden = !L.go;
    $('[data-launch-go-label]', goBtn).textContent = L.go?.label ?? 'Accéder';
    launch.open();
  }

  const logDialog = $('dialog[data-changelog]');
  const news = modal(newsDialog, { onClose: () => markSeen('changelog', latestShown()) });
  const log = modal(logDialog, { onClose: () => markSeen('changelog', latestShown()) });

  function openLog() {
    $('[data-changelog-list]', logDialog).replaceChildren(
      ...CHANGELOG.map(view).filter(Boolean).map((e, i) =>
        h('section.log-entry', {},
          h('header.log-head', {},
            h('span.log-ver', { text: tag(e.version) }),
            i === 0 ? h('span.log-now', { text: 'actuelle' }) : null,
            h('time', { text: when(e.date), attrs: { datetime: e.date } })),
          h('h3.log-title', { text: e.title }),
          h('ul.log-points', {}, detailsOf(e).map((d) => h('li', { text: d })))),
      ),
    );
    if (newsDialog.open) news.close();
    log.open();
  }

  function openNews(entries) {
    $('[data-news-sub]', newsDialog).textContent = `Depuis ta dernière visite : ${new Intl.ListFormat('fr', { type: 'conjunction' }).format(entries.map((e) => tag(e.version)))}`;
    $('[data-news-list]', newsDialog).replaceChildren(
      ...entries.map((e) =>
        h('section.news-entry', {},
          h('p.news-ver', { text: `${tag(e.version)} · ${e.title}` }),
          h('ul.news-points', {}, e.short.map((d) => h('li', { text: d })))),
      ),
    );
    news.open();
  }

  $('[data-news-all]', newsDialog).addEventListener('click', openLog);
  $$('[data-open-changelog]').forEach((b) => b.addEventListener('click', openLog));

  return {
    openLog,
    /**
     * À l'arrivée sur le tableau de bord, une fois le « déjà vu » connu. Un nouvel étudiant (visite
     * guidée jamais faite) n'a rien à rattraper : tout est marqué vu sans pop-up. Rend true si un
     * écran des nouveautés va s'afficher (l'invitation à installer attend alors une autre visite).
     */
    maybeShow({ newcomer, still = () => true }) {
      const last = seen('changelog');
      if (newcomer) {
        markSeen('changelog', latestShown());
        return false;
      }
      const entries = unseen(last)
        .map(view)
        .filter((e) => e && !e.quiet);
      if (!entries.length) return false;
      // Version qui présente une fonction pas encore ouverte (rubrique fermée) : rien n'est montré ni
      // marqué vu ; l'écran apparaîtra le jour où la fonction s'ouvre.
      const needs = entries[0].launch?.requires;
      if (needs && !canLaunch(needs)) return false;
      const wait = setInterval(() => {
        if (!still()) return clearInterval(wait); // déconnecté entre-temps : rien par-dessus la suite
        // Visite guidée, fiche ouverte, ou écran du choix de classe : on attend le tableau de bord.
        if (tourActive() || document.querySelector('dialog[open]') || $('[data-screen="dash"]')?.hidden) return;
        clearInterval(wait);
        if (seen('changelog') === latestShown()) return;
        // Écran « nouvelle version » : deux versions nouvelles d'un coup (4.2 et 4.3 publiées
        // ensemble) ont chacune le leur, la plus ancienne d'abord ; au-delà, le changelog.
        const launches = entries[0].launch ? entries.filter((e) => e.launch).slice(0, 2).reverse() : [];
        if (launches.length && launchDialog) {
          queued = launches.slice(1);
          openLaunch(launches[0]);
        } else openNews(entries);
      }, 800);
      return true;
    },
  };
}
