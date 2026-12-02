// Administration · Cartes TCG : lancement du jeu (réglages, vagues et leurs dates), modération
// des propositions (on valide par défaut, on bloque ce qui insulte, dénigre ou expose quelqu'un),
// cartes signalées par les joueurs, et aperçu de l'impression d'une vague.
//
// Appels à /api/tcg/admin/… avec la session administrateur (cookie HttpOnly) et l'en-tête
// X-Hub-Admin. Tout ce qui vient des étudiants est affiché comme du texte.

import { $, $$, h, toast, isTyping, motionOK, lockScroll } from './core/dom.js';
import { cardEl, ic, rchip, RLABEL, RARITIES, CATS, ago, dayLong, hourText, plural } from './tcg/ui.js';
import { peoplePicker } from './tcg/people.js';
import { mailBridge } from './tcg/mailbridge.js';
import { sendConsentMails, mailText, MAIL_SUBJECT } from './tcg/consent.js';

const REASONS = {
  injure: ['Injurieux ou dénigrant', 'Ta carte vise ou rabaisse quelqu’un. Le TCG reste bienveillant : propose une autre version, on la validera avec plaisir.'],
  reconnaissable: ['Personne reconnaissable sans accord', 'On reconnaît quelqu’un sur la photo sans être sûrs de son accord. Renvoie-la avec son accord, ou choisis une autre photo !'],
  prive: ['Données privées', 'La carte montre des informations privées (notes, mails, adresse…). Retire-les et renvoie-la !'],
  choquant: ['Contenu choquant ou illégal', 'Cette carte ne peut pas entrer dans le jeu. Propose-nous autre chose !'],
  illisible: ['Photo illisible', 'On ne voit pas bien la photo : renvoie une version plus nette !'],
  doublon: ['Doublon', 'Cette carte existe déjà, dans le jeu ou en proposition. Une autre idée ?'],
  autre: ['Autre', ''],
};
const REPORTS = { moque: 'Se moque de quelqu’un', reconnaissable: 'Personne reconnaissable sans accord', prive: 'Données privées', choquant: 'Contenu choquant', pasdrole: 'Pas drôle', autre: 'Autre' };
// Courbes des statistiques : clé du serveur, onglet, unité (« 12 venus »).
const SERIES = [
  ['visitors', 'Venus', ['joueur venu', 'joueurs venus']],
  ['boosters', 'Boosters', ['booster ouvert', 'boosters ouverts']],
  ['series', 'Jury', ['série classée', 'séries classées']],
  ['proposals', 'Propositions', ['carte proposée', 'cartes proposées']],
  ['joined', 'Inscriptions', ['nouveau joueur', 'nouveaux joueurs']],
  ['trades', 'Échanges', ['échange conclu', 'échanges conclus']],
];
const dayDate = (d) => new Date(`${d}T12:00:00`);
const shortDay = (d) => dayDate(d).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
const n0 = (n) => (n ?? 0).toLocaleString('fr-FR');

const FILTERS = [
  ['pending', 'À valider', 'clock', 'tad-kpi--pending'],
  ['consent', 'En attente d’accord', 'person', 'tad-kpi--consent'],
  ['reports', 'Signalées', 'flag', 'tad-kpi--reports'],
  ['validated', 'Validées', 'check', 'tad-kpi--validated'],
  ['blocked', 'Bloquées', 'x', 'tad-kpi--blocked'],
  ['deck', 'Deck', 'cards', 'tad-kpi--deck'],
];

const pad = (n) => String(n).padStart(2, '0');
/** Date → valeur d'un champ datetime-local (heure de l'appareil). */
const toLocal = (d) => {
  if (!d) return '';
  const x = new Date(d);
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}T${pad(x.getHours())}:${pad(x.getMinutes())}`;
};
const fromLocal = (v) => (v ? new Date(v).toISOString() : '0001-01-01T00:00:00Z');
const when = (d) => `${dayLong(d).replace(/(^|\s)1 (?=\S)/, '$11er ')} à ${hourText(d)}`; // « mardi 1er décembre à 9 h »
const btn = (cls, text, icon, on) => {
  const b = h(`button.btn${cls ? '.' + cls.split(' ').join('.') : ''}`, { type: 'button' }, icon ? ic(icon) : null, h('span', { text }));
  if (on) b.addEventListener('click', on);
  return b;
};

export function setupTcgAdmin({ root, onCount, onLeave }) {
  async function tapi(path, body) {
    const res = await fetch(`api/tcg/admin/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'X-Hub-Admin': '1', ...(body !== undefined && { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
      cache: 'no-store',
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      onLeave?.();
      throw new Error('session terminée');
    }
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  let ov = null; // vue d'ensemble
  let st = null; // statistiques
  let metric = 'visitors';
  let filter = 'pending';
  let cards = [];
  let current = null;
  let mode = ''; // '' | block | edit | validate | people
  let shown = false;
  let printWave = 0;
  let view = 'main'; // main (lancement et modération) | scores (détail des scores)
  let rewardsOpen = false; // bloc des récompenses déplié
  let rewardsAll = false; // tous les joueurs, pas seulement les premiers
  let scoreQuery = '';

  const launch = h('section.tad-launch');
  const statsBox = h('div.tad-box.tad-stats');
  const mailing = h('section.tad-mailing', { hidden: true });
  const withdrawnBox = h('section.tad-withdrawn', { hidden: true, attrs: { 'aria-live': 'polite' } });
  // Recherche dans le deck (titre, auteur, numéro), gardée d'un affichage à l'autre.
  const deckQ = h('input.tad-deck-input', { type: 'search', placeholder: 'Chercher une carte, un auteur, un numéro…', attrs: { 'aria-label': 'Chercher dans le deck' } });
  deckQ.addEventListener('input', () => renderList());
  const kpis = h('div.tad-kpis', { attrs: { role: 'tablist', 'aria-label': 'Filtrer' } });
  const queueBar = h('div.tfq-entry', { hidden: true });
  const rewardsBox = h('div.tad-rewards-wrap');
  const list = h('ul.tad-list', { attrs: { 'aria-label': 'Propositions' } });
  const detail = h('section.tad-detail', { tabIndex: -1, attrs: { 'aria-label': 'Détail' } });
  const grid = h('div.tad-grid', {}, list, detail);
  const main = h(
    'div.tad-main',
    { id: 'tad-v-main', attrs: { role: 'tabpanel', 'aria-labelledby': 'tad-t-main' } },
    launch,
    h('div.tad-policy', {}, h('span.tad-policy-ic', {}, ic('check', 'ic')), h('p', {}, h('b', { text: 'Chaque carte attend ta validation avant d’aller au jury.' }), ' En validant, indique qui est sur la photo : la carte attend alors l’accord de chacun et passe au jury d’elle-même à la dernière réponse. On bloque seulement ce qui insulte, dénigre ou expose quelqu’un.')),
    withdrawnBox,
    mailing,
    queueBar,
    kpis,
    grid,
    h('p.tad-keys', {}, h('kbd', { text: 'F' }), ' mode file · ', h('kbd', { text: 'V' }), ' valider · ', h('kbd', { text: 'B' }), ' bloquer · ', h('kbd', { text: '↑' }), ' ', h('kbd', { text: '↓' }), ' naviguer'),
  );
  const scoresView = h('section.tad-scores', { id: 'tad-v-scores', hidden: true, attrs: { role: 'tabpanel', 'aria-labelledby': 'tad-t-scores' } });
  // Deux vues : le lancement et la modération (comme avant), et le détail des scores du classement.
  const VIEWS = [
    ['main', 'Lancement et modération', 'cards'],
    ['scores', 'Détail des scores', 'podium'],
  ];
  const viewBtns = VIEWS.map(([k, label, icon]) => {
    const b = h('button.tad-seg-b', { type: 'button', id: `tad-t-${k}`, attrs: { role: 'tab', 'aria-controls': `tad-v-${k}` } }, ic(icon), h('span', { text: label }));
    b.addEventListener('click', () => setView(k));
    b.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      const next = VIEWS[(VIEWS.findIndex(([x]) => x === k) + (e.key === 'ArrowRight' ? 1 : VIEWS.length - 1)) % VIEWS.length][0];
      setView(next);
      $(`#tad-t-${next}`, root)?.focus();
    });
    return b;
  });
  function setView(k) {
    view = k;
    viewBtns.forEach((b, i) => {
      const on = VIEWS[i][0] === k;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    });
    main.hidden = k !== 'main';
    scoresView.hidden = k !== 'scores';
    if (k === 'scores') loadScores();
  }
  root.replaceChildren(h('div.tad-wrap', {}, h('div.tad-seg.tad-views', { attrs: { role: 'tablist', 'aria-label': 'Cartes TCG' } }, ...viewBtns), main, scoresView));
  setView('main');

  // ---------------------------------------------------------------- vue d'ensemble, lancement
  async function loadOverview() {
    ov = await tapi('overview');
    const c = ov.counts ?? {};
    onCount?.((c.pending ?? 0) + (c.reports ?? 0) + (ov.withdrawn?.length ?? 0));
    renderQueueEntry();
    renderWithdrawn();
    return ov;
  }

  // Accords retirés : prévenu à chaque fois, même pour une carte déjà en jeu et tirée. La carte est
  // déjà retirée (ou bloquée) par le serveur ; « Vu » range l'alerte.
  function renderWithdrawn() {
    const items = ov?.withdrawn ?? [];
    withdrawnBox.hidden = !items.length;
    if (!items.length) return withdrawnBox.replaceChildren();
    const li = (w) => {
      const what =
        w.status === 'removed'
          ? `Elle était en jeu (vague ${w.wave}${w.issued ? `, ${plural(w.issued, 'exemplaire tiré', 'exemplaires tirés')}${w.holders ? ` chez ${plural(w.holders, 'joueur')}` : ''}` : ', jamais tirée'}) : elle est retirée du jeu et masquée pour tout le monde.`
          : 'Pas encore imprimée : elle est bloquée et ne passera pas au jury.';
      const see = btn('btn--sm', 'Voir la carte', 'arrow', () => {
        filter = w.status === 'removed' ? 'deck' : 'blocked';
        current = w.id;
        mode = '';
        loadCards(true).then(() => grid.classList.add('is-detail'));
      });
      const ok = btn('btn--sm btn--ghost', 'Vu', 'check', async () => {
        try {
          await tapi(`card/${w.id}`, { action: 'seen' });
          await loadOverview();
        } catch (e) {
          toast(e.message, 'alert');
        }
      });
      return h('li', {}, h('span.tad-thumb', {}, w.thumb ? h('img', { alt: '', src: w.thumb }) : null), h('div', {}, h('b', { text: `« ${w.title} »` }), h('p', { text: what }), h('small.tad-withdrawn-at', { text: `Accord retiré ${ago(w.at)}` })), h('div.tad-row', {}, see, ok));
    };
    withdrawnBox.replaceChildren(
      h('div.tad-withdrawn-h', {}, ic('alert'), h('b', { text: items.length > 1 ? `${items.length} accords retirés` : 'Accord retiré' }), h('span', { text: 'Une personne sur la photo ne veut plus y apparaître.' })),
      h('ul', {}, ...items.map(li)),
    );
  }

  // ---------------------------------------------------------------- statistiques
  async function loadStats() {
    try {
      st = await tapi('stats');
    } catch {
      st = null;
    }
  }

  function renderStats() {
    if (!st) {
      statsBox.replaceChildren(h('h3.tad-sub', { text: 'Statistiques' }), h('p.tad-help', { text: 'Statistiques indisponibles pour l’instant.' }));
      return;
    }
    const days = st.days ?? [];
    const last = days[days.length - 1] ?? {};
    const kpi = (label, value, sub) => h('div.tad-mini', {}, h('span', { text: label }), h('b', { text: n0(value) }), sub ? h('small', { text: sub }) : null);
    const used = (ov?.used ?? 0) / (1024 * 1024);
    const tiles = h(
      'div.tad-minis.tad-minis--stats',
      {},
      kpi('Joueurs inscrits', st.players, `+${n0(st.joined7)} cette semaine`),
      kpi('Venus aujourd’hui', st.today, `${n0(st.week)} sur 7 jours · ${n0(st.month)} sur 30`),
      kpi('Ont voté au jury', st.jurors, plural(st.series, 'série classée', 'séries classées')),
      kpi('Boosters ouverts', st.boosters, `${n0(last.boosters)} aujourd’hui`),
      kpi('Échanges conclus', st.trades, `${plural(st.collectors, 'joueur a', 'joueurs ont')} des cartes`),
      kpi('Créateurs', st.creators, plural(st.proposals, 'proposition', 'propositions')),
      h('div.tad-mini', {}, h('span', { text: 'Photos' }), h('b', { text: `${used < 10 ? used.toFixed(1) : Math.round(used)} Mo` }), h('small', { text: ov?.storage === 'r2' ? 'Cloudflare R2' : 'dossier de données du serveur' })),
    );

    // Graphique : une courbe à la fois (30 derniers jours), barres d'une seule couleur.
    const [, , unit] = SERIES.find(([k]) => k === metric) ?? SERIES[0];
    const values = days.map((d) => d[metric] ?? 0);
    const max = Math.max(1, ...values);
    const total = values.reduce((a, b) => a + b, 0);
    const tabs = h(
      'div.tad-seg',
      { attrs: { role: 'tablist', 'aria-label': 'Courbe' } },
      ...SERIES.map(([k, label]) => {
        const b = h(`button.tad-seg-b${k === metric ? '.is-on' : ''}`, { type: 'button', text: label, attrs: { role: 'tab', 'aria-selected': String(k === metric) } });
        b.addEventListener('click', () => {
          metric = k;
          renderStats();
        });
        return b;
      }),
    );
    const plot = h('div.tad-plot', { attrs: { role: 'list', 'aria-label': `${plural(total, unit[0], unit[1])} sur 30 jours` } });
    days.forEach((d, i) => {
      const v = values[i];
      const tip = `${shortDay(d.day)} : ${plural(v, unit[0], unit[1])}`;
      const bar = h(`span.tad-bar${v ? '' : '.is-zero'}${i === days.length - 1 ? '.is-today' : ''}`, { tabIndex: 0, data: { tip }, attrs: { role: 'listitem', 'aria-label': tip } }, h('i'));
      bar.style.setProperty('--bh', `${((v / max) * 100).toFixed(1)}%`);
      if (i > days.length - 8) bar.classList.add('is-end'); // infobulle calée à droite
      plot.append(bar);
    });
    const chart = h(
      'div.tad-chart',
      {},
      tabs,
      h('div.tad-chart-head', {}, h('div', {}, h('b.tad-chart-total', { text: n0(total) }), h('span', { text: ` ${total > 1 ? unit[1] : unit[0]} sur 30 jours` })), h('span.tad-chart-max', { text: `max ${n0(max === 1 && !values.some(Boolean) ? 0 : max)} / jour` })),
      plot,
      h('div.tad-chart-axis', {}, h('span', { text: days[0] ? shortDay(days[0].day) : '' }), h('span', { text: 'aujourd’hui' })),
    );

    // Vagues.
    const cols = [
      ['Vague', (w) => `V${w.n}${w.printed ? '' : ' · à venir'}`],
      ['Cartes', (w) => n0(w.cards)],
      ['Jurés', (w) => n0(w.jurors)],
      ['Séries', (w) => n0(w.series)],
      ['Boosters', (w) => (w.printed ? n0(w.boosters) : '–')],
      ['Exemplaires tirés', (w) => (w.printed ? n0(w.copies) : '–')],
      ['Répliques', (w) => (w.printed ? n0(w.replicas) : '–')],
      ['Découvertes', (w) => (w.printed ? `${n0(w.discovered)}/${n0(w.cards)}` : '–')],
      ['Collectionneurs', (w) => (w.printed ? n0(w.collectors) : '–')],
    ];
    const table = (st.waves ?? []).length
      ? h(
          'div.tad-tablewrap',
          {},
          h(
            'table.tad-table',
            {},
            h('thead', {}, h('tr', {}, ...cols.map(([t]) => h('th', { text: t, attrs: { scope: 'col' } })))),
            h('tbody', {}, ...st.waves.map((w) => h('tr', {}, ...cols.map(([, f], i) => h(i ? 'td' : 'th', { text: f(w), attrs: i ? {} : { scope: 'row' } }))))),
          ),
        )
      : h('p.tad-help', { text: 'Aucune vague pour l’instant.' });

    const since = st.since ? `depuis le ${dayDate(st.since).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}` : 'depuis cette version';
    statsBox.replaceChildren(
      h('header.tad-stats-head', {}, h('h3.tad-sub', { text: 'Statistiques' }), btn('btn--ghost btn--sm', 'Actualiser', 'loop', async (e) => {
        const b = e.currentTarget;
        b.disabled = true;
        await loadStats();
        renderStats();
      })),
      tiles,
      chart,
      h('h4.tad-sub.tad-sub--sm', { text: 'Par vague' }),
      table,
      h('p.tad-help', { text: `Boosters : ouverts pendant la vague, de sa sortie à la suivante. Jours du calendrier, de minuit à minuit (heure de Paris) ; venues, inscriptions, propositions, séries et échanges sont comptés jour par jour ${since}. Rien que des nombres : aucun pseudo, rien qui dise qui est venu.` }),
    );
  }

  function renderLaunch() {
    const s = ov.season;
    const waves = ov.waves ?? [];
    const first = waves[0];
    const phase = ov.phase;
    const status =
      phase === 'live'
        ? h('span.tad-state.tad-state--validated', {}, ic('check'), `En jeu · ${plural(waves.filter((w) => w.printed).length, 'vague imprimée', 'vagues imprimées')}`)
        : phase === 'soon'
          ? h('span.tad-state.tad-state--soon', {}, ic('clock'), `Bientôt · sortie le ${when(waves.find((w) => !w.printed)?.releaseAt ?? first.releaseAt)}`)
          : h('span.tad-state.tad-state--off', {}, ic('eye'), s.enabled ? 'Visible, mais aucune vague programmée' : 'Masqué aux étudiants');

    // Étapes du lancement.
    const steps = [
      [Boolean(first), 'Programme la vague 1', 'Sa date de sortie est celle du compte à rebours de la page d’attente.'],
      [s.enabled, 'Rends le TCG visible', 'La bascule Hub / TCG apparaît alors pour tous (« bientôt » avant la sortie).'],
      [(ov.counts.accepted ?? 0) + (ov.counts.printed ?? 0) > 0, 'Valide les propositions', 'Seules les cartes validées passent au jury puis à l’impression.'],
      [phase === 'live', 'Sortie de la vague 1', 'À sa date, la vague s’imprime seule avec les cartes les plus attendues (ou « Imprimer maintenant »).'],
    ];
    const checklist = h('ol.tad-steps', {}, ...steps.map(([done, t, p]) => h(`li${done ? '.is-done' : ''}`, {}, h('span.tad-step-ic', {}, ic(done ? 'check' : 'clock')), h('div', {}, h('b', { text: t }), h('span', { text: p })))));

    // Réglages de la saison.
    const enabled = h('input', { type: 'checkbox', checked: s.enabled });
    const name = h('input.input', { value: s.name, maxLength: 30 });
    const perDay = h('input.input', { type: 'number', min: 1, max: 10, value: s.perDay });
    const pace = h('input.input', { type: 'number', min: 1, max: 90, value: s.paceDays });
    const auto = h('input', { type: 'checkbox', checked: s.autoWeekly });
    const runs = {};
    for (const r of ['rare', 'epique', 'legendaire', 'unique']) runs[r] = h('input.input', { type: 'number', min: 1, max: 1000, value: s.runs?.[r] ?? 1 });
    const field = (label, input, help) => h('label.field', {}, h('span.label', { text: label }), input, help ? h('span.tad-help', { text: help }) : null);
    const sw = (label, input, help) => h('label.menu-switch.tad-switch', {}, h('span', {}, h('b', { text: label }), help ? h('small', { text: help }) : null), input, h('span.switch', { attrs: { 'aria-hidden': 'true' } }));
    const save = btn('btn--primary btn--sm', 'Enregistrer les réglages', 'check', async () => {
      save.disabled = true;
      try {
        await tapi('season', {
          enabled: enabled.checked,
          name: name.value,
          perDay: Number(perDay.value),
          paceDays: Number(pace.value),
          autoWeekly: auto.checked,
          runs: { commune: 0, rare: Number(runs.rare.value), epique: Number(runs.epique.value), legendaire: Number(runs.legendaire.value), unique: Number(runs.unique.value) },
        });
        toast(enabled.checked ? 'Réglages enregistrés : le TCG est visible des étudiants.' : 'Réglages enregistrés : le TCG est masqué.', 'check');
        await refreshAll();
      } catch (e) {
        toast(e.message, 'alert');
      } finally {
        save.disabled = false;
      }
    });
    const season = h(
      'div.tad-season',
      {},
      sw('TCG visible des étudiants', enabled, 'Masqué, rien n’apparaît dans le Hub.'),
      sw('Une vague chaque semaine', auto, 'À chaque sortie, la vague suivante est programmée 7 jours plus tard.'),
      h('div.tad-fields', {}, field('Nom de la saison', name), field('Propositions par jour et par joueur', perDay), field('Jours pour distribuer les cartes rares', pace, 'Après sa sortie, les exemplaires numérotés d’une vague sont répartis sur cette durée.')),
      h('div.tad-fields.tad-fields--runs', {}, ...['rare', 'epique', 'legendaire', 'unique'].map((r) => field(`${RLABEL[r]} · exemplaires`, runs[r]))),
      h('div.tad-row', {}, save),
    );

    // Vagues.
    const wl = h('ul.tad-waves');
    for (const w of waves) {
      const now = Date.now();
      const juryOpen = w.juryFrom && now >= new Date(w.juryFrom) && now < new Date(w.juryUntil);
      const state = w.printed ? `Imprimée · ${plural(w.total, 'carte')} · ${w.discovered} découvertes` : juryOpen ? `Jury en cours · ${ov.juries?.[w.n] ?? 0} jurés` : 'Programmée';
      const acts = h('div.tad-wave-acts');
      if (!w.printed) {
        acts.append(btn('btn--sm', 'Dates', 'pen', () => waveForm(w)), btn('btn--sm', 'Aperçu de l’impression', 'eye', () => preview(w.n)));
        if (!waves.some((x) => x.n < w.n && !x.printed)) acts.append(btn('btn--ghost btn--sm tad-no', 'Supprimer', 'trash', () => removeWave(w.n)));
      }
      wl.append(
        h(
          `li.tad-wave${w.printed ? '.is-printed' : ''}`,
          {},
          h('div', {}, h('b', { text: `Vague ${w.n}` }), h('span', { text: ` · sortie le ${when(w.releaseAt)}` }), h('small', { text: state })),
          !w.printed && w.juryFrom ? h('p.tad-help', { text: `Jury du ${when(w.juryFrom)} au ${when(w.juryUntil)}${w.proposalsUntil ? ` · propositions jusqu’au ${when(w.proposalsUntil)}` : ''} · ${w.perDay ? `${w.perDay} propositions par jour` : `${s.perDay} propositions par jour (saison)`} · ${w.size} cartes au plus` }) : null,
          acts,
        ),
      );
    }
    const add = btn(first ? 'btn--sm' : 'btn--primary', first ? `Programmer la vague ${waves.length + 1}` : 'Créer la vague 1 (lancement)', 'plus', () => waveForm(null));
    const pv = h('div.tad-print', { hidden: true });

    renderStats();

    launch.replaceChildren(
      h('header.tad-launch-head', {}, h('div', {}, h('h2.tad-h', { text: 'Lancement et vagues' }), h('p.tad-help', { text: 'Les dates sont à l’heure de cet appareil.' })), status),
      checklist,
      statsBox,
      h('details.tad-box', { open: !s.enabled || !first }, h('summary', {}, ic('pen'), 'Réglages de la saison'), season),
      adventBox(),
      exportBox(),
      moveBox(),
      rewardsBox,
      h('div.tad-box', {}, h('h3.tad-sub', { text: 'Vagues' }), waves.length ? wl : h('p.tad-help', { text: 'Aucune vague : crée la vague 1 pour fixer la date de lancement affichée aux étudiants.' }), h('div.tad-row.tad-row--start', {}, add), pv),
    );
    if (printWave) preview(printWave);
    loadRewards();
  }

  // ---------------------------------------------------------------- calendrier de l'Avent
  // Du 1er au 24 décembre (3.2.0) : ce que donne chaque fenêtre, le même pour tous, et combien de
  // joueurs l'ont ouverte (des totaux, jamais qui).
  // ---------------------------------------------------------------- export du jeu
  // L'archive du jeu, quand on veut : tcg.json (tout le jeu, en JSON), les sauvegardes du jour et les
  // images (celles de R2 comprises). Elle s'importe dans le nouveau site du jeu, par exemple sur un
  // poste de développement (isis-tcg import). La clé du jeu n'est jamais dans l'archive : elle
  // s'affiche à part, sur demande.
  function exportBox() {
    const dl = btn('btn--primary btn--sm', 'Télécharger l’export', 'download', async () => {
      dl.disabled = true;
      const label = dl.querySelector('span');
      label.textContent = 'Préparation…';
      try {
        const res = await fetch('api/tcg/admin/export', { headers: { 'X-Hub-Admin': '1' }, credentials: 'same-origin', cache: 'no-store' });
        if (res.status === 401) {
          onLeave?.();
          throw new Error('session terminée');
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        const stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
        const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? `isis-tcg-${stamp}.tar.gz`;
        const url = URL.createObjectURL(blob);
        const a = h('a', { href: url, download: name, hidden: true });
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        toast(`Export téléchargé : ${name} (${Math.max(1, Math.round(blob.size / 1024))} Ko).`, 'check');
      } catch (e) {
        toast(`Export impossible : ${e.message}`, 'alert');
      } finally {
        dl.disabled = false;
        label.textContent = 'Télécharger l’export';
      }
    });
    const keyOut = h('p.tad-key', { hidden: true });
    const show = btn('btn--ghost btn--sm', 'Afficher la clé du jeu', 'eye', async () => {
      if (!keyOut.hidden) {
        keyOut.hidden = true;
        keyOut.textContent = '';
        show.querySelector('span').textContent = 'Afficher la clé du jeu';
        return;
      }
      if (!confirm('Afficher la clé du jeu ? Avec elle et l’archive, on peut relier les comptes aux identifiants : ne la colle que dans le TCG_KEY de ton propre site ou de ton poste, jamais à côté de l’archive ni dans un dépôt.')) return;
      try {
        const { key } = await tapi('key');
        keyOut.textContent = key;
        keyOut.hidden = false;
        show.querySelector('span').textContent = 'Masquer la clé';
      } catch (e) {
        toast(e.message, 'alert');
      }
    });
    return h(
      'details.tad-box.tad-export',
      {},
      h('summary', {}, ic('download'), 'Exporter le jeu'),
      h('p.tad-help', { text: 'Tout le jeu dans une archive : tcg.json (joueurs, cartes, collections, en JSON), les sauvegardes du jour et les images. Elle s’importe dans le nouveau site d’ISIS TCG (isis-tcg import), par exemple pour essayer la migration sur ton poste. L’archive ne contient aucun identifiant ni adresse : seulement des empreintes.' }),
      h('div.tad-row.tad-row--start', {}, dl, show),
      keyOut,
      h('p.tad-help', { text: 'La clé du jeu (TCG_KEY) est nécessaire pour importer l’archive et retrouver les comptes. Elle reste à part de l’archive.' }),
    );
  }

  function adventBox() {
    const a = ov?.advent;
    if (!a?.days?.length || (!a.on && !a.cards)) return null;
    const gift = (g) => (g.length > 1 ? `${g.length} boosters` : g[0] >= 4 ? '1 booster' : plural(g[0], 'carte'));
    const late = a.grace > 0 ? `Une fenêtre ratée s’ouvre encore ${plural(a.grace, 'jour')}.` : 'Une fenêtre ne s’ouvre que le jour même.';
    return h(
      'div.tad-box.tad-adv',
      {},
      h('h3.tad-sub', {}, ic('gift'), h('span', { text: 'Calendrier de l’Avent' })),
      h('p.tad-help', { text: `Du 1er au 24 décembre, une fenêtre par jour pour chaque joueur, à minuit, tirée au taux d’un booster. ${late} Le contenu est le même pour tous et ne se découvre qu’en ouvrant (sauf le 24). ${plural(a.cards, 'carte donnée', 'cartes données')} jusqu’ici.` }),
      h(
        'ol.tad-adv-l',
        {},
        ...a.days.map((d) => h(`li${d.day === a.today ? '.is-today' : ''}${d.day > a.today ? '.is-later' : ''}`, {}, h('b', { text: String(d.day) }), h('span', { text: gift(d.gift) }), h('small', { text: d.day > a.today ? '—' : plural(d.opened, 'joueur') }))),
      ),
    );
  }

  // ---------------------------------------------------------------- déménagement du jeu
  // Départ d'ISIS TCG sur son propre site (tcg/move.go) : les comptes que le nouveau site saura
  // retrouver, et la phase, choisie ici : préparation, annonce, migration (lecture seule), déménagé.
  const MOVE_PHASES = [
    ['', 'Préparation', 'Rien n’est montré aux joueurs. Toi seul vois l’encart dans le jeu, pour l’essayer.'],
    ['announce', 'Annonce', 'Chaque joueur voit la date. À sa venue (Hub ou jeu), un code de récupération lui est créé et montré, et on lui demande de le garder. Le jeu continue normalement.'],
    ['frozen', 'Migration', 'Le jeu passe en lecture seule : plus de boosters, d’échanges, de propositions, de votes ni de nouveaux joueurs, et l’administration ne change plus rien. C’est le moment de l’export (tcg-export).'],
    ['moved', 'Déménagé', 'Le jeu reste figé ici et l’encart envoie vers le nouveau site.'],
  ];
  function moveBox() {
    const m = ov?.move;
    if (!m) return null;
    let pick = m.phase || '';
    const at = h('input.input', { type: 'datetime-local', value: toLocal(m.at) });
    const url = h('input.input', { type: 'url', value: m.url || '', placeholder: 'https://tcg.exemple.fr', maxLength: 200, attrs: { inputmode: 'url', autocomplete: 'off' } });
    const field = (label, input, help) => h('label.field', {}, h('span.label', { text: label }), input, help ? h('span.tad-help', { text: help }) : null);
    const phases = h('div.tad-move-ph', { attrs: { role: 'radiogroup', 'aria-label': 'Phase du déménagement' } });
    for (const [k, label, help] of MOVE_PHASES) {
      const b = h(`button.tad-move-p${k === pick ? '.is-on' : ''}${k === (m.phase || '') ? '.is-now' : ''}`, { type: 'button', attrs: { role: 'radio', 'aria-checked': String(k === pick) } }, h('b', { text: label }), h('small', { text: help }), k === (m.phase || '') ? h('span.tad-move-now', { text: 'En cours' }) : null);
      b.addEventListener('click', () => {
        pick = k;
        for (const x of phases.children) {
          x.classList.toggle('is-on', x === b);
          x.setAttribute('aria-checked', String(x === b));
        }
        apply.querySelector('span').textContent = pick === (m.phase || '') ? 'Enregistrer' : `Passer en phase « ${label} »`;
      });
      phases.append(b);
    }
    const apply = btn('btn--primary btn--sm', 'Enregistrer', 'check', async () => {
      const label = MOVE_PHASES.find((p) => p[0] === pick)[1];
      if (pick && !at.value) return toast('Choisis la date de la migration.', 'alert');
      if (pick === 'moved' && !url.value.trim()) return toast('Indique l’adresse du nouveau site.', 'alert');
      if ((pick === 'frozen' || pick === 'moved') && pick !== m.phase && !confirm(`Passer en phase « ${label} » ? Le jeu passe aussitôt en lecture seule pour tout le monde : plus aucun booster, échange ni proposition ici. Tu pourras revenir en arrière.`)) return;
      apply.disabled = true;
      try {
        await tapi('move', { phase: pick, at: fromLocal(at.value), url: url.value.trim() });
        toast(pick === (m.phase || '') ? 'Déménagement enregistré.' : `Phase « ${label} » en place.`, 'check');
        await refreshAll();
      } catch (e) {
        toast(e.message, 'alert');
        apply.disabled = false;
      }
    });
    const pct = (n, of = m.players) => (of ? ` (${Math.round((100 * n) / of)} %)` : '');
    const row = (cls, icon, big, text) => h(`li.${cls}`, {}, ic(icon), h('b', { text: big }), h('span', { text }));
    const now = MOVE_PHASES.find((p) => p[0] === (m.phase || ''));
    return h(
      'details.tad-box.tad-move',
      { open: Boolean(m.phase) },
      h('summary', {}, ic('send'), 'Déménagement du jeu', m.phase ? h('span.tad-move-chip', { text: now[1] }) : null),
      h('p.tad-help', { text: 'Le nouveau site retrouvera un compte par son code de récupération, que chaque joueur reçoit pendant l’annonce (créé après validation par le CAS), ou par l’adresse étudiante que la page du Hub y a reliée. Seules des empreintes sont gardées : ces chiffres ne disent pas qui.' }),
      h(
        'ul.tad-move-l',
        {},
        row('is-ok', 'lock', `${n0(m.code)} / ${n0(m.players)}`, `comptes avec un code de récupération${pct(m.code)}, dont ${n0(m.saved)} que le joueur dit avoir gardés${pct(m.saved, m.code)}`),
        row('is-ok', 'check', n0(m.mail), `reliés à une adresse étudiante${pct(m.mail)}`),
        row(m.neither ? 'is-warn' : 'is-ok', 'alert', n0(m.neither), `sans code ni adresse${m.neither ? `, dont ${n0(m.neitherActive)} venus ces 30 derniers jours` : ''} : sans le Hub, ils ne pourraient plus être retrouvés`),
      ),
      h('p.tad-help', { text: m.phase ? `Phase « ${now[1]} » depuis le ${when(m.since)}.` : 'Phase « Préparation » : les joueurs ne voient rien.' }),
      phases,
      h('div.tad-fields', {}, field('Date de la migration', at, 'Début de la lecture seule, annoncé aux joueurs.'), field('Adresse du nouveau site', url, 'Montrée aux joueurs ; le lien s’ouvre en phase « Déménagé ».')),
      h('div.tad-row', {}, apply),
    );
  }

  // ---------------------------------------------------------------- récompenses de lancement
  // Chaque soir de jury (minuit), le classement des créateurs : 1er 5 cartes, 2e 4, 3e 3, 4e-13e 1 ;
  // un booster par participant (r.partSize cartes). Avant la sortie : à ce jour. Après : attribuées, et ouvertes.
  async function loadRewards() {
    let r;
    try {
      r = await tapi('rewards');
    } catch {
      rewardsBox.hidden = true;
      return;
    }
    rewardsBox.hidden = false;
    const rows = [...(r.rows ?? [])].sort((a, b) => b.cards - a.cards || a.pseudo.localeCompare(b.pseudo, 'fr'));
    const place = (n) => (n === 1 ? '1er' : `${n}e`);
    // Replié par défaut, et seulement les premiers une fois déplié : la liste peut être longue.
    const FIRST = 10;
    const shownRows = rewardsAll ? rows : rows.slice(0, FIRST);
    const more =
      rows.length > FIRST
        ? btn('btn--ghost btn--sm tad-more', rewardsAll ? `Seulement les ${FIRST} premiers` : `Voir les ${rows.length} joueurs`, rewardsAll ? 'up' : 'down', () => {
            rewardsAll = !rewardsAll;
            loadRewards();
          })
        : null;
    const list = rows.length
      ? h(
          'div.tad-tablewrap',
          {},
          h(
            'table.tad-table',
            {},
            h('thead', {}, h('tr', {}, ...['Joueur', 'Participation', 'Soirs classés', 'Cartes bonus', r.granted ? 'Ouvertes' : null].filter(Boolean).map((t) => h('th', { text: t, attrs: { scope: 'col' } })))),
            h(
              'tbody',
              {},
              ...shownRows.map((x) =>
                h('tr', {}, h('th', { text: x.pseudo, attrs: { scope: 'row' } }), h('td', { text: x.participant ? 'oui' : '–' }), h('td', { text: (x.nights ?? []).map((n) => place(n.rank)).join(' · ') || '–' }), h('td', { text: n0(x.cards) }), r.granted ? h('td', { text: n0(x.opened) }) : null),
              ),
            ),
          ),
        )
      : h('p.tad-help', { text: 'Aucune récompense pour l’instant : elles commencent au premier soir de jury.' });
    // Le podium de chaque soir, tel que le serveur le reconstitue : pour vérifier « le podium d'hier soir ».
    const nights = (r.podiums ?? []).length
      ? h(
          'ol.tad-nights',
          {},
          ...[...r.podiums].reverse().map((n) => h('li', {}, h('b', { text: `Soir du ${dayDate(n.day).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })}` }), h('span', { text: n.top.length ? n.top.map((p, i) => `${place(n.places?.[i] ?? i + 1)} ${p}`).join(' · ') : 'personne au classement' }))),
        )
      : null;
    const box = h(
      'details.tad-box.tad-rewards-d',
      { open: rewardsOpen },
      h(
        'summary',
        {},
        ic('gift'),
        h('span.tad-rewards-t', {}, h('span', { text: r.granted ? 'Récompenses de lancement · attribuées' : 'Récompenses de lancement · à ce jour' }), h('small', { text: `${plural(r.cards, 'carte bonus', 'cartes bonus')} · ${plural(rows.length, 'joueur')} · ${plural(r.nights, 'soir compté', 'soirs comptés')}` })),
        ic('chev', 'ic ic--sm tad-rewards-chev'),
      ),
      h(
        'div.tad-rewards',
        {},
        h('p.tad-help', { text: `${plural(r.cards, 'carte bonus', 'cartes bonus')} pour ${plural(rows.length, 'joueur')} sur ${n0(r.players)}. Chaque soir où la promo a voté, à minuit, le podium du jour (les points gagnés dans la journée, chaque journée repart de zéro) : 1er 5 cartes, 2e 4, 3e 3, du 4e au 13e 1, ex æquo compris ; ${r.partSize ?? 2} cartes par participant (carte validée ou série du jury). ${r.maxNights} meilleurs soirs au plus par joueur. Attribuées d’elles-mêmes à la sortie de la vague 1, valables 24 h.` }),
        nights ? h('h4.tad-sub.tad-sub--sm', { text: 'Podium de chaque journée (points gagnés ce jour-là, à minuit)' }) : null,
        nights,
        rows.length ? h('h4.tad-sub.tad-sub--sm', { text: rewardsAll || rows.length <= FIRST ? 'Cartes bonus par joueur' : `Cartes bonus · les ${FIRST} premiers sur ${rows.length}` }) : null,
        list,
        more,
      ),
    );
    box.addEventListener('toggle', () => (rewardsOpen = box.open));
    // Podium « Depuis le début » (3.1.3) : un booster avec une épique garantie, donné une seule fois.
    const top = r.top;
    const topBox = h(
      'div.tad-box.tad-top',
      {},
      h('h3.tad-sub', {}, ic('podium'), h('span', { text: 'Boosters du podium « Depuis le début »' })),
      h('p.tad-help', { text: top?.at ? `Donnés le ${when(top.at)}, une seule fois : 1er 5 cartes, 2e 4, 3e 3, une épique garantie dans chacun, valables 7 jours.` : 'Donnés une seule fois, dès que le jeu est en cours : 1er 5 cartes, 2e 4, 3e 3, une épique garantie dans chacun, valables 7 jours.' }),
      top?.rows?.length ? h('ul.tad-top-l', {}, ...top.rows.map((x) => h('li', {}, h('b', { text: `${place(x.place)} ${x.pseudo}` }), h('span', { text: ` · ${plural(x.size, 'carte')} · ${x.opened ? `ouvert le ${when(x.opened)}` : new Date(x.until) > Date.now() ? `à ouvrir avant le ${when(x.until)}` : 'expiré'}` })))) : null,
    );
    rewardsBox.replaceChildren(box, topBox);
  }

  // ---------------------------------------------------------------- détail des scores
  // Le classement des créateurs (podium du TCG), joueur par joueur : sa place, ses points, et ce
  // que rapporte chacune de ses cartes. Points et places viennent du serveur (mêmes calculs que le
  // podium) ; les joueurs, eux, ne voient jamais un score.
  const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const pts = (n) => (n > 0 ? `+${n0(n)}` : n < 0 ? `−${n0(-n)}` : '0');
  const rlabels = (r, n) => (n > 1 ? `${RLABEL[r]}s` : RLABEL[r]);
  const nth = (n) => (n === 1 ? '1er' : `${n}e`);
  let scores = null;
  let scoreMode = null; // day (podium du jour) | all (depuis le début)

  async function loadScores() {
    if (!scores) scoresView.replaceChildren(h('p.tad-help', { text: 'Chargement du détail des scores…' }));
    try {
      scores = await tapi('scores');
    } catch (e) {
      scoresView.replaceChildren(h('p.tad-help', { text: `Détail des scores indisponible : ${e.message}` }));
      return;
    }
    renderScores();
  }

  /** Ce que vaut une carte, en clair. */
  function cardWhy(c, s) {
    const pen = (wave) => (c.penalty ? ` · dernier quart du jury de la vague ${wave} (${n0(s.validated)} − ${n0(-s.penalty)})` : '');
    if (c.status === 'printed') return `En jeu · ${RLABEL[c.rarity] ?? 'rareté inconnue'}${c.wave ? ` · vague ${c.wave}` : ''}${pen(c.wave)}`;
    if (c.status === 'accepted' || c.status === 'consent') {
      let base;
      if (c.status === 'consent') base = 'Validée · attend l’accord des personnes sur la photo';
      else if (c.planned && c.few) base = `Validée · rareté prévue ${RLABEL[c.rarity]}, comptée dès ${plural(s.planVotes, 'classement')} au jury (${n0(c.votes)} pour l’instant)`;
      else if (c.planned) base = `Validée · rareté prévue ${RLABEL[c.rarity]} · ${nth(c.place)} de l’aperçu de la vague ${c.wave}`;
      else if (c.out) base = `Validée · pas retenue dans l’aperçu de la vague ${c.wave} (${nth(c.place)}${s.nextSize ? `, ${s.nextSize} cartes au plus` : ''})`;
      else base = 'Validée · aucune vague prévue pour l’instant';
      return base + pen(s.penaltyWave);
    }
    if (c.status === 'pending') return 'À valider · ne compte qu’une fois validée';
    if (c.status === 'blocked') return 'Bloquée · ne compte pas';
    return 'Retirée du jeu · ne compte pas';
  }

  /** Résumé d'un joueur : « 2 Épiques +18 · 1 Rare prévue +5 · 3 validées +3 · 1 en bas du jury −1 ». */
  function breakdown(row) {
    const parts = [];
    const sum = (list) => pts(list.reduce((a, c) => a + c.points, 0));
    const group = (list, suffix) => {
      const by = {};
      for (const c of list) (by[c.rarity] ??= []).push(c);
      for (const r of [...RARITIES].reverse()) if (by[r]) parts.push(`${by[r].length} ${rlabels(r, by[r].length)}${suffix(by[r].length)} ${sum(by[r])}`);
    };
    group(row.cards.filter((c) => c.status === 'printed' && !c.penalty), () => '');
    group(row.cards.filter((c) => c.planned && !c.few && !c.penalty), (n) => (n > 1 ? ' prévues' : ' prévue'));
    const valid = row.cards.filter((c) => (c.status === 'accepted' || c.status === 'consent') && !(c.planned && !c.few) && !c.penalty);
    if (valid.length) parts.push(`${plural(valid.length, 'validée', 'validées')} ${sum(valid)}`);
    const pen = row.cards.filter((c) => c.penalty);
    if (pen.length) parts.push(`${n0(pen.length)} en bas du jury ${sum(pen)}`);
    const zero = row.cards.filter((c) => !['printed', 'accepted', 'consent'].includes(c.status));
    if (zero.length) parts.push(`${n0(zero.length)} sans points`);
    return parts.join(' · ');
  }

  /** Pourquoi une carte a gagné ou perdu des points aujourd'hui (scores du jour). */
  function dayWhy(c) {
    const desc = (v) => (v.printed ? `en jeu · ${RLABEL[v.rarity]}` : v.planned && !v.few ? `rareté prévue ${RLABEL[v.rarity]}` : v.planned ? `rareté prévue ${RLABEL[v.rarity]}, pas encore assez classée` : v.out ? 'pas retenue dans l’aperçu' : 'validée');
    const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
    if (!c.before) return ['Validée aujourd’hui', desc(c.after) === 'validée' ? '' : desc(c.after), c.after.penalty ? 'dernier quart du jury' : ''].filter(Boolean).join(' · ');
    if (!c.after) return 'Ne compte plus (bloquée ou retirée)';
    const b = c.before;
    const a = c.after;
    const parts = [];
    if (!b.penalty && a.penalty) parts.push('entrée dans le dernier quart du jury');
    if (b.penalty && !a.penalty) parts.push('sortie du dernier quart du jury');
    if (b.few && !a.few && a.planned) parts.push(`assez classée au jury : compte selon sa rareté prévue (${RLABEL[a.rarity]})`);
    else if (b.rarity && a.rarity && b.rarity !== a.rarity) parts.push(`rareté prévue ${RLABEL[b.rarity]} → ${RLABEL[a.rarity]}`);
    if (!b.printed && a.printed) parts.push(`imprimée · ${RLABEL[a.rarity]}`);
    if (b.out !== a.out) parts.push(a.out ? 'sortie de l’aperçu (au-delà de la taille de la vague)' : 'entrée dans l’aperçu de la vague');
    return cap(parts.join(' · ') || `${pts(b.points)} → ${pts(a.points)}`);
  }

  /** Résumé du jour d'un créateur : « 3 validées aujourd'hui +3 · 2 montées au jury +8 · 1 en baisse −4 ». */
  function dayBreakdown(row) {
    const sum = (list) => pts(list.reduce((t, c) => t + c.delta, 0));
    const fresh = row.cards.filter((c) => !c.before);
    const up = row.cards.filter((c) => c.before && c.delta > 0);
    const down = row.cards.filter((c) => c.before && c.delta < 0);
    return [
      fresh.length ? `${plural(fresh.length, 'validée aujourd’hui', 'validées aujourd’hui')} ${sum(fresh)}` : '',
      up.length ? `${plural(up.length, 'carte en hausse', 'cartes en hausse')} ${sum(up)}` : '',
      down.length ? `${plural(down.length, 'carte en baisse', 'cartes en baisse')} ${sum(down)}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }

  function renderScores() {
    const s = scores;
    const rows = s.rows ?? [];
    const dayRows = s.day ?? [];
    scoreMode ??= s.dayGifts ? 'day' : 'all';
    const daily = scoreMode === 'day';
    const modes = h(
      'div.tad-seg.tad-sc-modes',
      { attrs: { role: 'tablist', 'aria-label': 'Scores' } },
      ...[
        ['day', 'Aujourd’hui'],
        ['all', 'Depuis le début'],
      ].map(([k, label]) => {
        const b = h(`button.tad-seg-b${k === scoreMode ? '.is-on' : ''}`, { type: 'button', text: label, attrs: { role: 'tab', 'aria-selected': String(k === scoreMode) } });
        b.addEventListener('click', () => {
          scoreMode = k;
          renderScores();
        });
        return b;
      }),
    );
    const ranked = rows.filter((r) => r.rank);
    const penalized = rows.reduce((a, r) => a + r.cards.filter((c) => c.penalty).length, 0);
    const rankText = (r) => (r.rank ? `${nth(r.rank)}${r.tied ? ' ex æquo' : ''}` : 'Hors classement');
    const why = (r) => {
      if (r.rank) return null;
      if (r.muted) return 'propositions suspendues';
      if (!r.cards.some((c) => ['printed', 'accepted', 'consent'].includes(c.status))) return 'aucune carte validée';
      return 'score nul ou négatif';
    };

    const scale = h(
      'ul.tad-scale',
      { attrs: { 'aria-label': 'Barème' } },
      ...RARITIES.map((r) => h('li', {}, `${RLABEL[r]} `, h('b', { text: pts(s.rarity?.[r] ?? 0) }))),
      h('li', {}, `Validée : moins de ${plural(s.planVotes, 'classement')}, pas retenue ou en attente d’accord `, h('b', { text: pts(s.validated) })),
      h('li', {}, `Commune ou pas retenue, dernier quart du jury${s.penaltyWave ? ` de la vague ${s.penaltyWave}` : ''} `, h('b', { text: pts(s.validated + s.penalty) })),
      h('li', {}, 'À valider, bloquée, retirée ', h('b', { text: '0' })),
    );

    const search = h('input.input.tad-sc-search', { type: 'search', placeholder: 'Rechercher un joueur', value: scoreQuery, attrs: { 'aria-label': 'Rechercher un joueur' } });
    const count = h('span.tad-help');
    const ul = h('ul.tad-sc-list', { attrs: { 'aria-label': 'Créateurs' } });
    const paintDay = () => {
      const q = fold(scoreQuery.trim());
      const shownRows = q ? dayRows.filter((r) => fold(r.pseudo).includes(q)) : dayRows;
      const onPodium = dayRows.filter((r) => r.place).length;
      count.textContent = q ? `${plural(shownRows.length, 'créateur trouvé', 'créateurs trouvés')} sur ${n0(dayRows.length)}` : `${plural(dayRows.length, 'créateur a bougé', 'créateurs ont bougé')} depuis minuit · ${plural(onPodium, 'au podium du jour', 'au podium du jour')}`;
      ul.replaceChildren(
        ...shownRows.map((r) =>
          h(
            'li',
            {},
            h(
              `details.tad-sc${r.place && r.place <= s.podium ? '.is-podium' : ''}${r.place ? '' : '.is-out'}`,
              {},
              h(
                'summary',
                {},
                h('span.tad-sc-rank', { text: r.place ? `${nth(r.place)}${r.tied ? ' ex æquo' : ''} du jour` : r.gain < 0 ? 'En baisse' : 'Rien gagné' }),
                h('span.tad-sc-who', {}, h('b', { text: r.pseudo }), h('span', { text: dayBreakdown(r) || 'Aucune carte n’a bougé' })),
                h(`span.tad-sc-pts${r.gain < 0 ? '.is-neg' : ''}`, {}, pts(r.gain), h('small', { text: 'aujourd’hui' })),
              ),
              h(
                'ol.tad-sc-cards',
                { attrs: { 'aria-label': `Cartes de ${r.pseudo} qui ont bougé aujourd’hui` } },
                ...r.cards.map((c) => h('li', {}, h('span.tad-sc-c', {}, h('b', { text: c.title || 'Sans titre' }), h('span', { text: dayWhy(c) })), h(`span.tad-sc-p${c.delta > 0 ? '.is-pos' : c.delta < 0 ? '.is-neg' : '.is-zero'}`, { text: pts(c.delta) }))),
              ),
            ),
          ),
        ),
      );
      if (!shownRows.length) ul.append(h('li.tad-help', { text: dayRows.length ? 'Aucun joueur ne correspond.' : 'Personne n’a encore gagné ni perdu de points depuis minuit.' }));
    };
    const paint = () => {
      if (daily) return paintDay();
      const q = fold(scoreQuery.trim());
      const shownRows = q ? rows.filter((r) => fold(r.pseudo).includes(q)) : rows;
      count.textContent = q ? `${plural(shownRows.length, 'créateur trouvé', 'créateurs trouvés')} sur ${n0(rows.length)}` : `${plural(rows.length, 'créateur')} · ${plural(ranked.length, 'classé', 'classés')}`;
      ul.replaceChildren(
        ...shownRows.map((r) => {
          const off = why(r);
          return h(
            `li`,
            {},
            h(
              `details.tad-sc${r.rank && r.rank <= s.podium ? '.is-podium' : ''}${r.rank ? '' : '.is-out'}`,
              {},
              h(
                'summary',
                {},
                h('span.tad-sc-rank', { text: rankText(r) }),
                h('span.tad-sc-who', {}, h('b', { text: r.pseudo }), h('span', { text: [off ? off[0].toUpperCase() + off.slice(1) : null, r.today ? `Aujourd’hui ${pts(r.today)}${r.dayRank ? ` (${nth(r.dayRank)} du jour)` : ''}` : null, breakdown(r)].filter(Boolean).join(' · ') || 'Aucune carte' })),
                h(`span.tad-sc-pts${r.score < 0 ? '.is-neg' : ''}`, {}, n0(r.score), h('small', { text: 'points' })),
              ),
              h(
                'ol.tad-sc-cards',
                { attrs: { 'aria-label': `Cartes de ${r.pseudo}` } },
                ...r.cards.map((c) => h('li', {}, h('span.tad-sc-c', {}, h('b', { text: c.title || 'Sans titre' }), h('span', { text: cardWhy(c, s) })), h(`span.tad-sc-p${c.points > 0 ? '.is-pos' : c.points < 0 ? '.is-neg' : '.is-zero'}`, { text: pts(c.points) }))),
              ),
            ),
          );
        }),
      );
      if (!shownRows.length) ul.append(h('li.tad-help', { text: rows.length ? 'Aucun joueur ne correspond.' : 'Aucune carte proposée pour l’instant.' }));
    };
    search.addEventListener('input', () => {
      scoreQuery = search.value;
      paint();
    });
    paint();

    const leader = dayRows.find((r) => r.place === 1);
    const minis = daily
      ? h(
          'div.tad-minis',
          {},
          h('div.tad-mini', {}, h('span', { text: 'En tête aujourd’hui' }), h('b', { text: leader ? pts(leader.gain) : '–' }), h('small', { text: leader ? `points · ${dayRows.filter((r) => r.place === 1).map((r) => r.pseudo).join(', ')}` : 'personne pour l’instant' })),
          h('div.tad-mini', {}, h('span', { text: 'Au podium du jour' }), h('b', { text: n0(dayRows.filter((r) => r.place && r.place <= s.podium).length) }), h('small', { text: s.dayGifts ? 'boosters bonus à minuit' : 'pas de cadeau ce soir' })),
          h('div.tad-mini', {}, h('span', { text: 'Depuis' }), h('b', { text: s.dayFrom ? hourText(s.dayFrom) : '0 h' }), h('small', { text: s.dayFrom ? `minuit, ${dayLong(s.dayFrom)} (heure de Paris)` : 'minuit' })),
        )
      : null;
    scoresView.replaceChildren(
      h(
        'header.tad-launch-head',
        {},
        h('div', {}, h('h2.tad-h', { text: 'Détail des scores' }), h('p.tad-help', { text: `Le classement des créateurs (podium du TCG), avec les points de chacun et ce que rapporte chaque carte${s.dayGifts ? ', et les points gagnés aujourd’hui (le podium du jour, qui donne les boosters bonus à minuit)' : ''}. Visible ici seulement : les joueurs ne voient que les podiums et leur place, jamais un score.` })),
        btn('btn--ghost btn--sm', 'Actualiser', 'loop', async (e) => {
          e.currentTarget.disabled = true;
          await loadScores();
        }),
      ),
      modes,
      minis ??
      h(
        'div.tad-minis',
        {},
        h('div.tad-mini', {}, h('span', { text: 'Créateurs classés' }), h('b', { text: n0(ranked.length) }), h('small', { text: `sur ${plural(rows.length, 'créateur')}` })),
        h('div.tad-mini', {}, h('span', { text: 'En tête' }), h('b', { text: ranked[0] ? n0(ranked[0].score) : '–' }), h('small', { text: ranked[0] ? `points · ${ranked[0].pseudo}` : 'personne n’est classé' })),
        h('div.tad-mini', {}, h('span', { text: 'Cartes en bas du jury' }), h('b', { text: n0(penalized) }), h('small', { text: s.penaltyWave ? `jury de la vague ${s.penaltyWave} · ${pts(s.validated + s.penalty)} chacune` : 'pas encore de jury' })),
      ),
      h('details.tad-box.tad-scale-d', {}, h('summary', {}, ic('info'), 'Barème : comment les points se comptent', ic('chev', 'ic ic--sm tad-rewards-chev')), scale, h('p.tad-help', { text: `Une carte compte selon sa rareté : celle qu’elle a une fois imprimée, et avant l’impression celle que lui donne l’aperçu de la vague ${s.nextWave || 'à venir'} (le calcul de l’impression, d’après le jury), dès ${plural(s.planVotes, 'classement')} au jury. Le classement d’avant l’impression est donc celui d’après. Seule pénalité : une carte commune ou pas retenue que le jury de sa vague place dans son dernier quart (au moins ${plural(s.minVotes, 'classement')}, score négatif). Classés : au moins une carte validée, un score positif et des propositions non suspendues. Même score, même place (ex æquo) ; à égalité, l’ordre d’affichage : le plus de cartes validées, puis la première validée le plus tôt.` })),
      h('div.tad-sc-tools', {}, search, count),
      ul,
    );
  }

  /** Formulaire de dates d'une vague (nouvelle si w est null). */
  function waveForm(w) {
    const waves = ov.waves ?? [];
    const prev = [...waves].reverse().find((x) => !w || x.n < w.n);
    let rel;
    let juryFrom;
    let juryUntil;
    let props;
    if (w) [rel, juryFrom, juryUntil, props] = [w.releaseAt, w.juryFrom, w.juryUntil, w.proposalsUntil];
    else {
      // Par défaut : sortie un lundi à 6 h, jury du lundi précédent au dimanche 20 h.
      const base = prev ? new Date(prev.releaseAt) : new Date();
      const r = new Date(base);
      r.setDate(r.getDate() + (prev ? 7 : 14));
      r.setDate(r.getDate() + ((8 - r.getDay()) % 7));
      r.setHours(6, 0, 0, 0);
      const ju = new Date(r);
      ju.setDate(ju.getDate() - 1);
      ju.setHours(20, 0, 0, 0);
      const jf = new Date(r);
      jf.setDate(jf.getDate() - 7);
      const pu = new Date(jf);
      pu.setDate(pu.getDate() - 1);
      pu.setHours(20, 0, 0, 0);
      [rel, juryFrom, juryUntil, props] = [r, jf, ju, prev ? ju : pu];
    }
    const i = (v) => h('input.input', { type: 'datetime-local', value: toLocal(v) });
    const f = { props: i(props), jf: i(juryFrom), ju: i(juryUntil), rel: i(rel), size: h('input.input', { type: 'number', min: 3, max: 200, value: w?.size ?? 50 }), perDay: h('input.input', { type: 'number', min: 0, max: 20, value: w ? (w.perDay ?? 0) : (waves.length ? 0 : 10) }) };
    const field = (label, input, help) => h('label.field', {}, h('span.label', { text: label }), input, help ? h('span.tad-help', { text: help }) : null);
    const n = w?.n ?? waves.length + 1;
    const box = h('form.tad-edit.tad-waveform', { noValidate: true });
    const err = h('p.tad-help.tad-err', { hidden: true, attrs: { role: 'alert' } });
    box.append(
      h('h3.tad-sub', { text: w ? `Vague ${n} : dates` : n === 1 ? 'Vague 1 : le lancement' : `Vague ${n}` }),
      h(
        'div.tad-fields',
        {},
        field('Propositions jusqu’au', f.props, 'Affiché sur la page d’attente.'),
        field('Jury : début', f.jf, 'Chacun classe 5 cartes validées.'),
        field('Jury : fin', f.ju),
        field(n === 1 ? 'Lancement (sortie de la vague 1)' : 'Sortie de la vague', f.rel, n === 1 ? 'Compte à rebours de la page d’attente, premier booster.' : 'Impression automatique à cette heure.'),
        field('Cartes au plus', f.size),
        field('Propositions par jour pendant cette vague', f.perDay, `0 = réglage de la saison (${ov.season.perDay} par jour).${n === 1 ? ' Vague 1 : 10 par jour pour bien remplir le lancement.' : ''}`),
      ),
      err,
      h('div.tad-row', {}, btn('btn--ghost', 'Annuler', null, () => box.remove()), h('button.btn.btn--primary', { type: 'submit' }, ic('check'), h('span', { text: 'Enregistrer la vague' }))),
    );
    box.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.hidden = true;
      try {
        await tapi('wave', { n: w?.n ?? 0, proposalsUntil: fromLocal(f.props.value), juryFrom: fromLocal(f.jf.value), juryUntil: fromLocal(f.ju.value), releaseAt: fromLocal(f.rel.value), size: Number(f.size.value), perDay: Number(f.perDay.value) || 0 });
        toast(`Vague ${n} enregistrée.`, 'check');
        await refreshAll();
      } catch (ex) {
        err.textContent = ex.message;
        err.hidden = false;
      }
    });
    $('.tad-waveform', launch)?.remove();
    $('.tad-box .tad-row--start', launch).before(box);
    box.querySelector('input').focus();
  }

  async function removeWave(n) {
    if (!confirm(`Supprimer la vague ${n} ? Les votes de son jury seront oubliés.`)) return;
    try {
      await tapi(`wave/${n}/delete`, {});
      toast(`Vague ${n} supprimée.`, 'check');
      await refreshAll();
    } catch (e) {
      toast(e.message, 'alert');
    }
  }

  /** Aperçu de l'impression : cartes validées classées par le jury, rareté prévue, retouches. */
  async function preview(n) {
    const box = $('.tad-print', launch);
    if (!box) return;
    printWave = n;
    box.hidden = false;
    box.replaceChildren(h('p.tad-help', { text: 'Chargement de l’aperçu…' }));
    let data;
    try {
      data = await tapi(`wave/${n}/preview`);
    } catch (e) {
      box.replaceChildren(h('p.tad-help', { text: e.message }));
      return;
    }
    const picked = data.cards.filter((c) => c.planned && c.planned !== 'out');
    const mix = RARITIES.slice()
      .reverse()
      .map((r) => [r, picked.filter((c) => c.planned === r).length])
      .filter(([, k]) => k);
    const rows = h('ol.tad-plan');
    data.cards.forEach((c, i) => {
      const sel = h('select.input.select.select--sm', { attrs: { 'aria-label': `Rareté de « ${c.title} »` } });
      sel.append(h('option', { value: '', text: c.override ? 'Automatique' : `Automatique (${c.planned ? RLABEL[c.planned] : 'non retenue'})` }));
      for (const r of RARITIES) sel.append(h('option', { value: r, text: RLABEL[r], selected: c.override && c.planned === r }));
      sel.append(h('option', { value: 'out', text: 'Écartée', selected: c.override && !c.planned }));
      sel.addEventListener('change', async () => {
        try {
          await tapi(`wave/${n}/rarity`, { card: c.id, rarity: sel.value });
          preview(n);
        } catch (e) {
          toast(e.message, 'alert');
        }
      });
      rows.append(
        h(
          `li${c.planned ? '' : '.is-out'}`,
          {},
          h('span.tad-rank', { text: String(i + 1) }),
          h('span.tad-thumb', {}, h('img', { alt: '', src: c.thumb })),
          h('span.tad-it', {}, h('b', { text: c.title }), h('span', { text: `${c.author.pseudo} · jury ${c.jury >= 0 ? '+' : ''}${c.jury.toFixed(2)} (${plural(c.juryN, 'classement')})` })),
          h('span', {}, c.planned ? rchip(c.planned) : h('span.tad-pill.tad-pill--blocked', { text: 'Non retenue' }), ' ', consentPill(c)),
          sel,
        ),
      );
    });
    const print = btn('btn--primary', `Imprimer la vague ${n} maintenant`, 'check', async () => {
      if (!confirm(`Imprimer la vague ${n} maintenant avec ${plural(picked.length, 'carte')} ? Les boosters s’ouvrent aussitôt ; c’est définitif.`)) return;
      try {
        await tapi(`wave/${n}/print`, {});
        printWave = 0;
        toast(`Vague ${n} imprimée : elle est en jeu.`, 'check');
        await refreshAll();
      } catch (e) {
        toast(e.message, 'alert');
      }
    });
    box.replaceChildren(
      h('h3.tad-sub', { text: `Aperçu de l’impression · vague ${n}` }),
      h('p.tad-help', { text: `Cartes validées, de la plus attendue par le jury à la moins attendue : les premières deviennent les plus rares. ${data.wave.size} cartes au plus. Sans impression manuelle, la vague s’imprime seule le ${when(data.wave.releaseAt)}.` }),
      quantities(n, data),
      picked.length ? h('p.tad-mix', {}, ...mix.map(([r, k]) => h('span', {}, rchip(r), ` × ${k}`))) : h('p.tad-help', { text: 'Aucune carte validée pour l’instant.' }),
      data.cards.length ? rows : null,
      h('div.tad-row', {}, btn('btn--ghost btn--sm', 'Fermer l’aperçu', null, () => ((printWave = 0), (box.hidden = true))), picked.length ? print : null),
    );
  }

  /**
   * Quantités de la vague, réglables jusqu'à l'impression : cartes au plus, cartes par rareté
   * (automatique, ou choisies : les communes complètent) et exemplaires de chaque carte.
   */
  function quantities(n, data) {
    const RARE = ['unique', 'legendaire', 'epique', 'rare'];
    const num = (value, label, { min = 0, max = 200, disabled = false } = {}) =>
      h('input.input.tad-qn', { type: 'number', value: String(value), min: String(min), max: String(max), step: '1', disabled, attrs: { inputmode: 'numeric', 'aria-label': label } });
    const size = num(data.wave.size, 'Cartes dans la vague, au plus', { min: 3 });
    const auto = h('input', { type: 'checkbox', checked: !data.custom });
    const counts = Object.fromEntries(RARE.map((r) => [r, num(data.mix[r] ?? 0, `Cartes ${RLABEL[r]}`, { disabled: !data.custom })]));
    const runs = Object.fromEntries(['legendaire', 'epique', 'rare'].map((r) => [r, num(data.runs[r], `Exemplaires de chaque carte ${RLABEL[r]}`, { min: 1, max: 500 })]));
    const communes = h('b.tad-q-rest');
    const paint = () => {
      const avail = Math.min(data.cards.filter((c) => !c.override || c.planned).length, Number(size.value) || 0);
      const used = RARE.reduce((a, r) => a + (auto.checked ? (data.auto[r] ?? 0) : Number(counts[r].value) || 0), 0);
      if (auto.checked) for (const r of RARE) counts[r].value = String(data.auto[r] ?? 0);
      communes.textContent = String(Math.max(0, avail - used));
      for (const r of RARE) counts[r].disabled = auto.checked;
    };
    [size, ...Object.values(counts)].forEach((i) => i.addEventListener('input', paint));
    auto.addEventListener('change', paint);
    const rows = RARE.map((r) => h('div.tad-q-row', {}, rchip(r), counts[r], r === 'unique' ? h('span.tad-q-run', { text: '1 exemplaire' }) : h('label.tad-q-run', {}, runs[r], h('span', { text: 'exemplaires chacune' }))));
    rows.push(h('div.tad-q-row', {}, rchip('commune'), communes, h('span.tad-q-run', { text: 'le reste · tirage illimité' })));
    const apply = btn('btn--primary btn--sm', 'Appliquer', 'check', async () => {
      const body = { size: Number(size.value) || 0, mix: auto.checked ? null : Object.fromEntries(RARE.map((r) => [r, Number(counts[r].value) || 0])), runs: Object.fromEntries(Object.entries(runs).map(([r, i]) => [r, Number(i.value) || 0])) };
      try {
        await tapi(`wave/${n}/mix`, body);
        toast('Quantités enregistrées : l’aperçu est à jour.', 'check');
        preview(n);
      } catch (e) {
        toast(e.message, 'alert');
      }
    });
    paint();
    return h(
      'details.tad-q',
      { open: data.custom || Object.keys(data.wave.runs ?? {}).length > 0 },
      h('summary', {}, h('b', { text: 'Quantités à imprimer' }), h('span', { text: data.custom ? 'choisies' : 'automatiques' })),
      h('div.tad-q-body', {}, h('label.tad-q-size', {}, h('span', { text: 'Cartes dans la vague (au plus)' }), size), h('label.tad-q-auto', {}, auto, h('span', { text: 'Répartition automatique (les plus attendues deviennent les plus rares)' })), ...rows, h('p.tad-help', { text: 'Rien n’est imprimé avant « Imprimer » ou la date de sortie : tu peux changer ces nombres jusque-là. Les exemplaires valent pour cette vague seulement.' }), h('div.tad-row', {}, apply)),
    );
  }

  // ---------------------------------------------------------------- modération
  function renderKpis() {
    const c = ov.counts ?? {};
    const n = { pending: c.pending ?? 0, consent: c.consent ?? 0, reports: c.reports ?? 0, validated: (c.accepted ?? 0) + (c.printed ?? 0), blocked: c.blocked ?? 0, deck: c.deck ?? 0 };
    kpis.replaceChildren(
      ...FILTERS.map(([k, label, icon, cls]) => {
        const b = h(`button.tad-kpi.${cls}${k === filter ? '.is-on' : ''}`, { type: 'button', attrs: { role: 'tab', 'aria-selected': String(k === filter) } }, h('span.tad-kpi-l', {}, ic(icon), label), h('b', { text: String(n[k]) }));
        b.addEventListener('click', () => {
          filter = k;
          current = null;
          mode = '';
          loadCards();
        });
        return b;
      }),
    );
  }

  async function loadCards(keep) {
    renderKpis();
    try {
      cards = (await tapi(`cards?filter=${filter}`)) ?? [];
      if (filter === 'reports') cards = cards.concat((await tapi('cards?filter=removed')) ?? []);
    } catch (e) {
      cards = [];
      toast(e.message, 'alert');
    }
    if (!keep || !cards.some((c) => c.id === current)) current = cards[0]?.id ?? null;
    renderList();
    renderDetail();
  }

  function renderList() {
    list.replaceChildren();
    let shownCards = cards;
    if (filter === 'deck') {
      // Le deck : toutes les cartes imprimées, par vague et numéro, en jeu ou retirées.
      const live = cards.filter((c) => c.status === 'printed').length;
      list.append(h('li.tad-deck-q', {}, deckQ, h('small', { text: `${plural(live, 'carte en jeu', 'cartes en jeu')}${cards.length > live ? ` · ${plural(cards.length - live, 'retirée')}` : ''}` })));
      const q = fold(deckQ.value.trim());
      if (q) shownCards = cards.filter((c) => fold(`${c.title} ${c.author.pseudo} #${String(c.no).padStart(3, '0')} v${c.wave}`).includes(q));
    }
    if (!shownCards.length) {
      const empty = { pending: 'Rien à valider. Les nouvelles propositions arrivent ici.', consent: 'Aucune carte n’attend d’accord.', reports: 'Aucune carte signalée.', validated: 'Aucune carte validée pour l’instant.', blocked: 'Aucune carte bloquée.', deck: cards.length ? 'Aucune carte ne correspond.' : 'Aucune carte imprimée pour l’instant.' }[filter];
      list.append(h('li.tad-empty', {}, ic('check', 'ic'), h('p', { text: empty })));
      return;
    }
    for (const c of shownCards) {
      let tag = null;
      if (filter === 'pending' && c.flags?.length) tag = h('span.tad-flag', {}, ic('alert', 'ic ic--xs'), 'À vérifier');
      else if (filter === 'reports') tag = c.status === 'removed' ? h('span.tad-pill.tad-pill--blocked', { text: 'Retirée' }) : h('span.tad-flag', {}, ic('flag', 'ic ic--xs'), plural(c.reportN, 'signalement'));
      else if (filter === 'validated') tag = h('span.tad-pill.tad-pill--ok', { text: c.status === 'printed' ? `V${c.wave}` : 'Validée' });
      else if (filter === 'blocked') tag = h('span.tad-pill.tad-pill--blocked', { text: 'Bloquée' });
      else if (filter === 'consent') tag = consentPill(c);
      else if (filter === 'deck') tag = c.status === 'removed' ? h('span.tad-pill.tad-pill--blocked', { text: 'Retirée' }) : rchip(c.rarity);
      let sub = filter === 'reports' && c.lastReport ? `${c.author.pseudo} · ${ago(c.lastReport)}` : `${c.author.pseudo} · ${ago(c.created)}`;
      if (filter === 'deck') sub = `V${c.wave} · n° ${String(c.no).padStart(3, '0')} · ${c.author.pseudo} · ${c.run ? `${c.issued} / ${c.run} tirés` : `${c.issued} tirées`}`;
      const b = h(`button.tad-item${c.id === current ? '.is-on' : ''}`, { type: 'button', data: { tad: c.id } }, h('span.tad-thumb', {}, c.thumb ? h('img', { alt: '', src: c.thumb }) : null), h('span.tad-it', {}, h('b', { text: c.title }), h('span', {}, sub, ' ', filter === 'consent' ? null : consentPill(c))), tag);
      b.addEventListener('click', () => {
        current = c.id;
        mode = '';
        renderList();
        renderDetail();
        grid.classList.add('is-detail');
        detail.focus({ preventScroll: true });
      });
      list.append(h('li', {}, b));
    }
  }

  async function act(id, body, msg) {
    try {
      await tapi(`card/${id}`, body);
      toast(msg, 'check');
      const idx = cards.findIndex((c) => c.id === id);
      mode = '';
      await loadOverview();
      await loadCards(true);
      // Après une décision, on passe à la carte suivante de la file.
      if (!cards.some((c) => c.id === id) || filter !== 'pending') {
        current = cards[Math.min(idx, cards.length - 1)]?.id ?? null;
        renderList();
        renderDetail();
      }
      renderLaunch();
    } catch (e) {
      toast(e.message, 'alert');
    }
  }

  function renderDetail() {
    const c = cards.find((x) => x.id === current);
    if (!c) {
      detail.replaceChildren(h('div.tad-none', {}, ic('cards', 'ic'), h('p', { text: 'Choisis une carte dans la liste.' })));
      return;
    }
    const printed = c.status === 'printed' || c.status === 'removed';
    const view = { ...c, author: c.author.pseudo, img: c.img, thumb: c.thumb, removed: false, total: c.total };
    const card = printed ? cardEl(view, { size: 'lg' }) : cardEl(view, { size: 'lg', mystery: true });
    const dl = h('dl.tad-dl');
    const row = (dt, dd) => dl.append(h('dt', { text: dt }), h('dd', {}, dd));
    row('Auteur', h('span.tad-author', {}, h('span.tav.tav--sm', { text: c.author.pseudo.slice(0, 2).toUpperCase() }), c.author.pseudo, c.author.muted ? h('small', { text: ' · propositions suspendues' }) : null));
    row('Historique', `${plural(c.author.validated, 'validée')} · ${plural(c.author.blocked, 'bloquée')}`);
    row('Catégorie', CATS[c.cat] ?? c.cat);
    if (c.consent) row('Sur la photo', h('span', {}, consentPill(c), ' ', `${c.consent.ok} / ${plural(c.consent.total, 'personne')} d’accord`));
    if (printed) {
      row('Rareté', rchip(c.rarity));
      row('En jeu', `Vague ${c.wave} · n° ${String(c.no).padStart(3, '0')} · ${c.run ? `${c.issued} / ${c.run} tirés` : `${c.issued} tirées`}`);
    } else if (c.status === 'accepted') row('Jury', c.juryN ? `${c.jury >= 0 ? '+' : ''}${c.jury.toFixed(2)} · ${plural(c.juryN, 'classement')}` : 'pas encore classée');

    const info = h('div.tad-info', {}, h('p.tad-kick', { text: `P-${String(c.num).padStart(4, '0')} · envoyée ${ago(c.created)}${c.edited ? ' · texte corrigé' : ''}` }), h('h2.tad-h', { text: c.title }), h('p.tad-desc', { text: c.desc }), dl);
    if (c.flags?.length) info.append(h('div.tad-flags', {}, h('p', {}, ic('alert'), h('b', { text: 'Points à vérifier' }), h('small', { text: ' · repérés automatiquement, à toi de juger' })), h('ul', {}, ...c.flags.map((f) => h('li', { text: f })))));
    if (c.reportN || (c.status === 'removed' && c.reports)) {
      info.append(h('ul.tad-reports', {}, ...Object.entries(c.reports ?? {}).map(([k, n]) => h('li', {}, h('b', { text: `×${n}` }), REPORTS[k] ?? k))));
    }
    if (c.status === 'blocked') info.append(h('p.tad-state.tad-state--blocked', {}, ic('x'), `Bloquée · ${c.reason === 'personne' ? 'refusée par une personne sur la photo' : (REASONS[c.reason]?.[0] ?? c.reason)}${c.message ? ` : « ${c.message} »` : ''}`));
    if (c.status === 'accepted') info.append(h('p.tad-state.tad-state--validated', {}, ic('check'), 'Validée · elle passera au jury'));
    if (c.status === 'consent') info.append(h('p.tad-state.tad-state--soon', {}, ic('person'), c.consent?.no ? 'Validée · une personne a refusé : à toi de décider' : 'Validée · en attente de l’accord des personnes sur la photo'));
    if (c.consent?.people?.length) info.append(peopleList(c));

    const acts = h('div.tad-acts');
    const validate = () => ((mode = 'validate'), renderDetail());
    if (c.status === 'pending') acts.append(btn('btn--primary btn--lg tad-ok', 'Valider', 'check', validate), btn('btn--lg tad-no', 'Bloquer…', 'x', () => ((mode = 'block'), renderDetail())));
    if (c.status === 'consent')
      acts.append(
        btn('btn--primary', 'Valider sans attendre', 'check', () => {
          if (confirm('Valider sans attendre les réponses manquantes ? La carte passe au jury.')) act(c.id, { action: 'force' }, 'Carte validée : elle passera au jury.');
        }),
      );
    if (c.status === 'consent' || c.status === 'accepted' || c.status === 'printed') acts.append(btn('', 'Ajouter des personnes…', 'person', () => ((mode = 'people'), renderDetail())));
    if (c.status === 'accepted' || c.status === 'consent') acts.append(btn('tad-no', 'Bloquer…', 'x', () => ((mode = 'block'), renderDetail())));
    if (c.status === 'blocked' && !c.img) acts.append(h('p.tad-help', { text: 'Photo effacée (bloquée depuis plus de 7 jours).' }));
    if (c.status === 'removed' && !c.img) acts.append(h('p.tad-help', { text: 'Photo effacée (retirée depuis plus de 30 jours) : elle ne peut plus revenir en jeu.' }));
    else if (c.status === 'blocked' && c.reason === 'personne') acts.append(h('p.tad-help', { text: 'Bloquée automatiquement : une personne sur la photo a refusé. Elle ne peut pas être validée ; sa photo est effacée au bout de 7 jours.' }));
    else if (c.status === 'blocked') acts.append(btn('btn--primary', 'Débloquer et valider', 'check', validate));
    if (c.status === 'printed' && c.reportN) acts.append(btn('btn--primary', 'Garder la carte', 'check', () => act(c.id, { action: 'keep' }, 'Carte gardée : signalements classés.')));
    if (c.status === 'printed')
      acts.append(
        btn('tad-no', 'Retirer du jeu', 'x', () => {
          if (confirm(`Retirer « ${c.title} » du jeu ? Elle disparaît pour tout le monde, même chez celles et ceux qui l’ont déjà tirée : collections, décompte, échanges et tirage. Tu pourras la remettre en jeu pendant 30 jours.`)) act(c.id, { action: 'remove' }, 'Carte retirée du jeu : masquée pour tout le monde.');
        }),
      );
    if (c.status === 'removed' && c.reason === 'personne') acts.append(h('p.tad-help', { text: 'Accord retiré par une personne sur la photo : la carte est masquée pour tout le monde et ne peut pas revenir en jeu.' }));
    else if (c.status === 'removed') acts.append(btn('', 'Remettre en jeu', 'loop', () => act(c.id, { action: 'restore' }, 'Carte remise en jeu : elle revient chez ceux qui l’avaient.')));
    if (c.status !== 'removed') acts.append(btn('btn--ghost', 'Corriger le texte', 'pen', () => ((mode = 'edit'), renderDetail())));
    if (c.author.id)
      acts.append(
        btn('btn--ghost btn--sm', c.author.muted ? 'Rétablir ses propositions' : 'Suspendre ses propositions', null, async () => {
          if (!c.author.muted && !confirm(`Suspendre les propositions de ${c.author.pseudo} ? Ses cartes déjà en jeu restent.`)) return;
          try {
            await tapi(`player/${c.author.id}/mute`, { on: !c.author.muted });
            toast(c.author.muted ? 'Propositions rétablies.' : 'Propositions suspendues.', 'check');
            await loadCards(true);
          } catch (e) {
            toast(e.message, 'alert');
          }
        }),
      );
    info.append(acts);
    if (c.status === 'printed' || c.status === 'removed') info.append(h('p.tad-help', { text: 'Retirer : la carte disparaît pour tout le monde, même si elle a déjà été tirée (collections, décompte, échanges, tirage). Les exemplaires restent enregistrés : « Remettre en jeu » les rend à leurs propriétaires. La photo n’est plus servie à personne ; elle est effacée du stockage après 30 jours, et la carte ne peut plus revenir ensuite.' }));
    if (mode === 'block') info.append(blockForm(c));
    if (mode === 'validate' || mode === 'people') info.append(peopleForm(c, mode));
    if (mode === 'edit') info.append(editForm(c));

    const back = btn('btn--sm tad-back', 'Liste', 'back', () => grid.classList.remove('is-detail'));
    detail.replaceChildren(back, h('div.tad-body', {}, h('div.tad-preview', {}, card, h('p.tad-cap', { text: printed ? 'La carte telle qu’elle est en jeu' : 'Aperçu tel qu’il apparaîtra dans le jeu' })), info));
  }

  function blockForm(c) {
    const form = h('form.tad-block', { noValidate: true });
    const set = h('fieldset.tad-reasons', {}, h('legend.label', { text: 'Motif' }));
    const msg = h('textarea.input.textarea', { rows: 3, id: 'tad-msg', maxLength: 400 });
    let first = true;
    for (const [k, [label, text]] of Object.entries(REASONS)) {
      const input = h('input', { type: 'radio', name: 'tad-r', value: k, checked: first });
      if (first) msg.value = text;
      first = false;
      input.addEventListener('change', () => (msg.value = text));
      set.append(h('label.tad-reason', {}, input, h('span', { text: label })));
    }
    form.append(
      set,
      h('div.field', {}, h('label.label', { htmlFor: 'tad-msg', text: 'Message à l’auteur' }), msg, h('p.tad-help', { text: 'Visible dans « Mes propositions ». Reste bienveillant : la personne peut renvoyer une autre version.' })),
      h('div.tad-row', {}, btn('btn--ghost', 'Annuler', null, () => ((mode = ''), renderDetail())), h('button.btn.tad-no.tad-no--solid', { type: 'submit' }, ic('x'), h('span', { text: 'Confirmer le blocage' }))),
    );
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      act(c.id, { action: 'block', reason: form.querySelector('input[name="tad-r"]:checked').value, message: msg.value }, 'Carte bloquée : l’auteur voit ton message.');
    });
    requestAnimationFrame(() => form.querySelector('input').focus());
    return form;
  }

  // Personnes indiquées sur la photo : état de chacune, et « Retirer » (sans bloquer la carte).
  function peopleList(c) {
    const STATE = { ok: ['is-ok', 'check', 'd’accord'], no: ['is-no', 'x', 'a refusé'], waiting: ['is-wait', 'clock', 'prévenue, sans réponse'], toSend: ['is-send', 'send', 'mail à envoyer'] };
    return h(
      'ul.tad-people',
      {},
      ...c.consent.people.map((p) => {
        const [cls, icon, label] = STATE[p.state] ?? STATE.toSend;
        const rm =
          c.status === 'removed'
            ? null
            : btn('btn--ghost btn--sm', 'Retirer', null, () => {
                if (confirm(`Ne plus demander l’accord de ${p.hint} pour cette carte ? Elle n’est pas bloquée pour autant.`)) act(c.id, { action: 'untag', key: p.key }, 'Personne retirée de la carte.').then(loadMailing);
              });
        return h(`li.${cls}`, {}, ic(icon, 'ic ic--xs'), h('span.tad-people-h', { text: p.hint }), h('span.tad-people-s', { text: `${label}${p.by ? ` · ${p.by}` : ''}` }), rm);
      }),
    );
  }

  // « Y a-t-il des personnes sur la photo ? » : personne → validée ; sinon elle attend leur accord.
  function peopleForm(c, kind) {
    // Dès qu'un nom est saisi (ou indiqué par l'auteur), « Personne : valider » disparaît.
    let none = null;
    let withPeople = null;
    const sync = () => {
      if (!none || !withPeople) return;
      const named = picker.count() > 0;
      none.hidden = named;
      withPeople.classList.toggle('btn--primary', named || kind === 'people');
    };
    const picker = peoplePicker({
      id: 'tad-people',
      initial: kind === 'validate' ? (c.proposed ?? []) : [],
      search: async (q) => (await mailBridge()).searchContacts(q, 12),
      recent: async () => (await mailBridge()).recentRecipients(),
      onChange: () => sync(),
      onType: () => sync(),
    });
    const form = h('form.tad-peopleform', { noValidate: true });
    const submit = (alone) => {
      const people = alone ? [] : picker.list();
      if (people === null) return;
      if (!alone && !people.length) return toast('Ajoute au moins une personne, ou choisis « Personne : valider ».', 'alert');
      const msg = kind === 'people' ? 'Personnes ajoutées : leur accord est demandé.' : people.length ? `Carte validée : elle attend l’accord de ${plural(people.length, 'personne')}.` : 'Carte validée : elle passera au jury.';
      act(c.id, { action: kind, people: people.join(',') }, msg).then(loadMailing);
    };
    none = btn('btn--primary btn--lg tad-ok', 'Personne : valider', 'check', () => submit(true));
    withPeople = h('button.btn.btn--lg', { type: 'submit' }, ic('person'), h('span', { text: kind === 'people' ? 'Ajouter et demander leur accord' : 'Valider et demander leur accord' }));
    sync();
    form.append(
      h('p.label', { text: kind === 'people' ? 'Qui ajouter sur la photo ?' : 'Y a-t-il des personnes reconnaissables sur la photo ?' }),
      kind === 'validate' && c.proposed?.length ? h('p.tad-help', { text: `L’auteur a indiqué ${plural(c.proposed.length, 'personne')} : vérifie la liste, retire ou ajoute qui il faut.` }) : null,
      h('label.tad-help', { htmlFor: 'tad-people', text: 'Nom ou adresse de l’université : suggestions de l’annuaire, comme pour un mail. 10 personnes au plus.' }),
      picker.el,
      h('div.tad-row', {}, btn('btn--ghost', 'Annuler', null, () => ((mode = ''), renderDetail())), kind === 'validate' ? none : null, withPeople),
      h('p.tad-help', { text: 'Elles reçoivent un mail depuis ta messagerie (copie cachée, quand tu cliques sur « Envoyer les mails ») et répondent dans le TCG. La carte passe au jury dès que toutes ont accepté.' }),
    );
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      submit(false);
    });
    requestAnimationFrame(() => (kind === 'validate' && !none.hidden ? none.focus() : picker.focus()));
    return form;
  }

  // ---------------------------------------------------------------- mails d'accord
  let mailState = null;
  async function loadMailing() {
    try {
      mailState = await tapi('mailing');
    } catch {
      mailState = null;
    }
    renderMailing();
  }

  function renderMailing() {
    const m = mailState;
    if (!m || (!m.targets.length && !m.waiting && !m.sent)) {
      mailing.replaceChildren();
      mailing.hidden = true;
      return;
    }
    mailing.hidden = false;
    const n = m.targets.length;
    // Rien ne part tout seul : le mail part quand tu cliques, depuis ta messagerie.
    // Une personne prévenue il y a moins de 24 h (pour une autre carte) attend : elle n'est pas dans la liste.
    const wait = m.held ? ` ${plural(m.held, 'personne')} déjà ${m.held > 1 ? 'prévenues' : 'prévenue'} il y a moins de 24 h ${m.held > 1 ? 'attendent' : 'attend'} (à partir du ${when(m.next)}).` : '';
    const status = `${n ? `${plural(n, 'personne')} à prévenir.` : 'Personne à prévenir pour l’instant.'}${wait}${m.last ? ` Dernier envoi le ${when(m.last)}.` : ''}`;
    const send = btn('btn--primary', n ? `Envoyer les mails (${n})` : 'Envoyer les mails', 'send', () => sendNow(send));
    send.disabled = !n;
    mailing.replaceChildren(
      h('div.tad-mailing-h', {}, ic('send'), h('b', { text: 'Mails d’accord' }), h('span', { text: `${m.waiting} sans réponse · ${m.ok} d’accord · ${m.no} refus` })),
      h('p.tad-help', { text: status }),
      n ? h('details.tad-mailing-more', {}, h('summary', { text: 'Voir les adresses et le mail' }), h('ul', {}, ...m.targets.map((t) => h('li', { text: `${t.email} · ${plural(t.cards, 'carte')}` }))), h('p', {}, h('b', { text: MAIL_SUBJECT })), h('pre.tad-mailing-text', { text: mailText('') })) : null,
      h('div.tad-row', {}, send),
    );
  }

  async function sendNow(b) {
    if (!confirm(`Envoyer le mail d’accord depuis ta messagerie à ${plural(mailState.targets.length, 'personne')}, en copie cachée ?`)) return;
    b.disabled = true;
    const label = b.querySelector('span');
    try {
      const mail = await mailBridge();
      const me = await mail.me();
      if (!me.address) throw new Error('adresse de ta messagerie introuvable');
      const sent = await sendConsentMails({ m: mailState, me: me.address, name: me.name, send: (msg) => mail.send(msg), markSent: (keys) => tapi('mailing/sent', { keys, force: true }), onProgress: (k, total) => (label.textContent = `Envoi… ${k} / ${total}`) });
      toast(`Mail envoyé à ${plural(sent, 'personne')}, en copie cachée.`, 'check');
    } catch (err) {
      toast(`Envoi impossible : ${err.message}`, 'alert');
    }
    await loadMailing();
  }

  function editForm(c) {
    const form = h('form.tad-edit', { noValidate: true });
    const title = h('input.input', { value: c.title, maxLength: 28, id: 'tad-et' });
    const desc = h('textarea.input.textarea', { rows: 3, maxLength: 160, value: c.desc, id: 'tad-ed' });
    const cat = h('select.input.select', { id: 'tad-ec' }, ...Object.entries(CATS).map(([k, v]) => h('option', { value: k, text: v, selected: k === c.cat })));
    form.append(
      h('div.field', {}, h('label.label', { htmlFor: 'tad-et', text: 'Titre (28 caractères)' }), title),
      h('div.field', {}, h('label.label', { htmlFor: 'tad-ed', text: 'Description (160 caractères)' }), desc),
      h('div.field', {}, h('label.label', { htmlFor: 'tad-ec', text: 'Catégorie' }), cat),
      h('div.tad-row', {}, btn('btn--ghost', 'Annuler', null, () => ((mode = ''), renderDetail())), h('button.btn.btn--primary', { type: 'submit' }, ic('check'), h('span', { text: 'Enregistrer le texte' }))),
    );
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      act(c.id, { action: 'edit', title: title.value, desc: desc.value, cat: cat.value }, 'Texte corrigé.');
    });
    requestAnimationFrame(() => title.focus());
    return form;
  }

  // Raccourcis : F mode file, V valider, B bloquer, ↑ ↓ naviguer (onglet TCG affiché, vue de
  // modération, hors saisie).
  document.addEventListener('keydown', (e) => {
    if (view !== 'main' || root.closest('[hidden]') || isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey || mode || queueOpen) return;
    if ((e.key === 'f' || e.key === 'F') && (ov?.counts?.pending ?? 0) > 0) {
      e.preventDefault();
      openQueue();
      return;
    }
    const c = cards.find((x) => x.id === current);
    if (!c) return;
    const i = cards.indexOf(c);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const next = cards[i + (e.key === 'ArrowDown' ? 1 : -1)];
      if (!next) return;
      e.preventDefault();
      current = next.id;
      renderList();
      renderDetail();
      list.querySelector('.is-on')?.scrollIntoView({ block: 'nearest' });
    } else if ((e.key === 'v' || e.key === 'V') && (c.status === 'pending' || (c.status === 'blocked' && c.reason !== 'personne'))) {
      e.preventDefault();
      mode = 'validate';
      renderDetail();
    } else if ((e.key === 'b' || e.key === 'B') && (c.status === 'pending' || c.status === 'accepted' || c.status === 'consent')) {
      e.preventDefault();
      mode = 'block';
      renderDetail();
    }
  });

  // ---------------------------------------------------------------- mode file
  // Une carte à la fois, en plein écran : grande carte, texte, signaux repérés, personnes
  // indiquées ; Valider / Bloquer (motif en un geste), passage seul à la suivante, compteur,
  // « Annuler » de la dernière décision. Au clavier : V ou Entrée valider, B bloquer puis 1 à 7,
  // → passer, Z annuler, Échap fermer. Au doigt : les gros boutons du bas, à portée du pouce.
  let queueOpen = false;
  function renderQueueEntry() {
    const n = ov?.counts?.pending ?? 0;
    queueBar.hidden = !n;
    if (!n) return;
    queueBar.replaceChildren(
      h('div.tfq-entry-t', {}, h('b', { text: plural(n, 'carte à valider', 'cartes à valider') }), h('span', { text: 'Une à la fois, en plein écran, au clavier comme au doigt.' })),
      btn('btn--primary', 'Mode file', 'cards', () => openQueue()),
    );
  }

  async function openQueue() {
    if (queueOpen) return;
    queueOpen = true;
    let items = [];
    try {
      items = (await tapi('cards?filter=pending')) ?? [];
    } catch (e) {
      queueOpen = false;
      return toast(e.message, 'alert');
    }
    const total = items.length;
    let done = 0;
    let idx = 0;
    let reasons = false; // motifs affichés
    let editPeople = null; // sélecteur de personnes ouvert
    let busy = false;
    const history = []; // décisions (pour « Annuler »)
    const back = document.activeElement;

    const count = h('b.tfq-count');
    const bar = h('i');
    const undoBtn = btn('btn--ghost btn--sm tfq-undo', 'Annuler', 'undo', () => undo());
    const close = h('button.tfq-x', { type: 'button', attrs: { 'aria-label': 'Fermer le mode file' } }, ic('x'));
    const stage = h('div.tfq-stage', { attrs: { 'aria-live': 'polite' } });
    const foot = h('div.tfq-foot');
    const layer = h(
      'div.tfq',
      { attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'File de validation' }, tabIndex: -1 },
      h('header.tfq-top', {}, h('div.tfq-prog', {}, h('span', {}, count), h('span.tfq-bar', { attrs: { 'aria-hidden': 'true' } }, bar)), undoBtn, close),
      stage,
      foot,
    );
    (document.querySelector('.app') ?? document.body).append(layer); // dans .app : variables du thème, au-dessus de la page
    lockScroll(true);
    layer.focus({ preventScroll: true });

    const left = () => items.length;
    function paintTop() {
      count.textContent = left() ? `${plural(left(), 'carte restante', 'cartes restantes')}` : 'File terminée';
      bar.style.setProperty('--pw', `${total ? Math.round(((total - left()) / total) * 100) : 100}%`);
      undoBtn.disabled = !history.length || busy;
    }

    function shut() {
      queueOpen = false;
      document.removeEventListener('keydown', onKey, true);
      layer.remove();
      lockScroll(false);
      back?.focus?.({ preventScroll: true });
      refreshAll().catch(() => {});
    }
    close.addEventListener('click', shut);

    function render(dir = 0) {
      paintTop();
      reasons = false;
      editPeople = null;
      if (!items.length) {
        stage.replaceChildren(h('div.tfq-done', {}, h('span.tfq-done-ic', {}, ic('check', 'ic')), h('h2', { text: done ? 'File terminée' : 'Rien à valider' }), h('p', { text: done ? `${plural(done, 'décision', 'décisions')} dans cette file. Les nouvelles propositions arriveront ici.` : 'Les nouvelles propositions arriveront ici.' })));
        foot.replaceChildren(btn('btn--primary btn--lg', 'Fermer', 'check', shut));
        return;
      }
      if (idx >= items.length) idx = 0;
      const c = items[idx];
      const view = { ...c, author: c.author.pseudo, removed: false };
      const card = cardEl(view, { size: 'lg', mystery: true, live: true });
      const people = c.proposed ?? [];
      const peopleBox = h('div.tfq-people', {}, h('p.tfq-label', {}, ic('person', 'ic ic--xs'), people.length ? `${plural(people.length, 'personne indiquée', 'personnes indiquées')} par l’auteur` : 'Personne indiquée par l’auteur'), people.length ? h('ul.tfq-chips', {}, ...people.map((a) => h('li', { text: a }))) : h('p.tfq-muted', { text: 'Si quelqu’un est reconnaissable, ajoute-le : sa carte attendra son accord.' }));
      const editBtn = h('button.tfq-link', { type: 'button', text: people.length ? 'Modifier les personnes' : 'Ajouter des personnes' });
      editBtn.addEventListener('click', () => openPeople(c, peopleBox));
      peopleBox.append(editBtn);
      const flags = c.flags?.length ? h('div.tfq-flags', {}, h('p.tfq-label', {}, ic('alert', 'ic ic--xs'), 'Repéré automatiquement · à toi de juger'), h('ul', {}, ...c.flags.map((f) => h('li', { text: f })))) : h('p.tfq-clean', {}, ic('check', 'ic ic--xs'), 'Aucun signal repéré automatiquement');
      const info = h(
        'div.tfq-info',
        {},
        h('p.tfq-kick', { text: `P-${String(c.num).padStart(4, '0')} · ${CATS[c.cat] ?? c.cat} · envoyée ${ago(c.created)}${c.edited ? ' · texte corrigé' : ''}` }),
        h('h2.tfq-title', { text: c.title }),
        h('p.tfq-desc', { text: c.desc }),
        h('p.tfq-author', {}, h('span.tav.tav--sm', { text: c.author.pseudo.slice(0, 2).toUpperCase() }), h('span', {}, h('b', { text: c.author.pseudo }), ` · ${plural(c.author.validated, 'validée')} · ${plural(c.author.blocked, 'bloquée')}${c.author.muted ? ' · propositions suspendues' : ''}`)),
        flags,
        peopleBox,
      );
      const slide = h('article.tfq-card', {}, h('div.tfq-art', {}, card), info);
      stage.replaceChildren(slide);
      if (dir && motionOK()) slide.animate([{ opacity: 0, transform: `translateX(${dir * 40}px)` }, { opacity: 1, transform: 'none' }], { duration: 240, easing: 'cubic-bezier(.2,.8,.2,1)' });
      paintFoot(c);
    }

    function paintFoot(c) {
      if (reasons) {
        const chips = h('div.tfq-reasons', { attrs: { role: 'group', 'aria-label': 'Motif du blocage' } });
        Object.entries(REASONS).forEach(([k, [label, text]], i) => {
          const b = h('button.tfq-reason', { type: 'button' }, h('kbd', { text: String(i + 1) }), h('span', { text: label }));
          b.addEventListener('click', () => (k === 'autre' ? otherReason(c) : decide(c, { action: 'block', reason: k, message: text }, 'Bloquée')));
          chips.append(b);
        });
        foot.replaceChildren(h('p.tfq-label', { text: 'Motif (un geste) · le message bienveillant à l’auteur part avec' }), chips, btn('btn--ghost tfq-cancel', 'Retour', 'back', () => ((reasons = false), paintFoot(c))));
        return;
      }
      const skip = btn('btn--ghost tfq-skip', 'Passer', 'arrow', () => skipCard());
      skip.disabled = items.length < 2;
      foot.replaceChildren(
        h(
          'div.tfq-acts',
          {},
          btn('btn--lg tfq-no', 'Bloquer', 'x', () => ((reasons = true), paintFoot(c))),
          btn('btn--primary btn--lg tfq-ok', 'Valider', 'check', () => validate(c)),
        ),
        h('div.tfq-sub', {}, skip, h('p.tfq-keys', {}, h('kbd', { text: 'V' }), ' valider · ', h('kbd', { text: 'B' }), ' bloquer · ', h('kbd', { text: '→' }), ' passer · ', h('kbd', { text: 'Z' }), ' annuler')),
      );
    }

    function openPeople(c, box) {
      editPeople = peoplePicker({
        id: 'tfq-people',
        initial: c.proposed ?? [],
        search: async (q) => (await mailBridge()).searchContacts(q, 12),
        recent: async () => (await mailBridge()).recentRecipients(),
      });
      box.replaceChildren(h('label.tfq-label', { htmlFor: 'tfq-people', text: 'Personnes reconnaissables sur la photo (adresses de l’université)' }), editPeople.el, h('p.tfq-muted', { text: 'Valider enverra leur demande d’accord ; la carte passera au jury à la dernière réponse.' }));
      editPeople.focus();
    }

    function otherReason(c) {
      const msg = h('textarea.input.textarea', { rows: 3, maxLength: 400, attrs: { 'aria-label': 'Message à l’auteur' } });
      const send = btn('btn--lg tfq-no', 'Bloquer avec ce message', 'x', () => decide(c, { action: 'block', reason: 'autre', message: msg.value }, 'Bloquée'));
      foot.replaceChildren(h('p.tfq-label', { text: 'Autre motif : écris un message bienveillant à l’auteur' }), msg, h('div.tfq-acts', {}, btn('btn--ghost', 'Retour', 'back', () => paintFoot(c)), send));
      msg.focus();
    }

    function validate(c) {
      const people = editPeople ? editPeople.list() : (c.proposed ?? []);
      if (people === null) return toast('Une adresse n’est pas valide (adresses de l’université seulement).', 'alert');
      decide(c, { action: 'validate', people: people.join(',') }, people.length ? `Validée · accord demandé à ${plural(people.length, 'personne')}` : 'Validée');
    }

    async function decide(c, body, label) {
      if (busy) return;
      busy = true;
      paintTop();
      try {
        await tapi(`card/${c.id}`, body);
        history.push({ card: c, label });
        items.splice(idx, 1);
        done++;
        toast(`${label} : « ${c.title} ».`, body.action === 'block' ? 'x' : 'check');
        busy = false;
        render(1);
        loadOverview().catch(() => {});
        if (body.action === 'validate' && body.people) loadMailing();
      } catch (e) {
        busy = false;
        paintTop();
        toast(e.message, 'alert');
      }
    }

    async function undo() {
      const last = history[history.length - 1];
      if (!last || busy) return;
      busy = true;
      paintTop();
      try {
        await tapi(`card/${last.card.id}`, { action: 'reopen' });
        history.pop();
        done--;
        const fresh = ((await tapi('cards?filter=pending')) ?? []).find((x) => x.id === last.card.id) ?? last.card;
        items.splice(idx, 0, fresh);
        toast(`Décision annulée : « ${last.card.title} » revient à valider.`, 'restore');
        busy = false;
        render(-1);
        loadOverview().catch(() => {});
      } catch (e) {
        busy = false;
        paintTop();
        toast(e.message, 'alert');
      }
    }

    function skipCard() {
      if (items.length < 2) return;
      items.push(items.splice(idx, 1)[0]);
      render(1);
    }

    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (reasons) {
          reasons = false;
          paintFoot(items[idx]);
        } else shut();
        return;
      }
      if (isTyping(e.target) || e.metaKey || e.altKey || busy) return;
      const c = items[idx];
      if ((e.key === 'z' || e.key === 'Z') && !e.shiftKey) {
        e.preventDefault();
        undo();
        return;
      }
      if (!c || e.ctrlKey) return;
      if (reasons) {
        const k = Object.keys(REASONS)[Number(e.key) - 1];
        if (k) {
          e.preventDefault();
          if (k === 'autre') otherReason(c);
          else decide(c, { action: 'block', reason: k, message: REASONS[k][1] }, 'Bloquée');
        }
        return;
      }
      if (e.key === 'v' || e.key === 'V' || e.key === 'Enter') {
        if (e.key === 'Enter' && e.target.closest?.('button')) return;
        e.preventDefault();
        validate(c);
      } else if (e.key === 'b' || e.key === 'B') {
        e.preventDefault();
        reasons = true;
        paintFoot(c);
      } else if (e.key === 'ArrowRight' || e.key === 's' || e.key === 'S') {
        e.preventDefault();
        skipCard();
      }
    };
    document.addEventListener('keydown', onKey, true);
    if (motionOK()) layer.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200 });
    render();
  }

  async function refreshAll() {
    await Promise.all([loadOverview(), loadStats()]);
    renderLaunch();
    await loadCards(true);
    await loadMailing();
  }

  return {
    /** Nombre à traiter (onglet), sans tout charger. */
    counts: () => loadOverview().catch(() => {}),
    async show() {
      if (shown) return;
      shown = true;
      try {
        await refreshAll();
      } catch (e) {
        shown = false;
        toast(`TCG indisponible : ${e.message}`, 'alert');
      }
    },
  };
}

/** Accords des personnes sur la photo : « 2/2 », « 1/2 », « Refus » (rien si personne n'est indiqué). */
function consentPill(c) {
  const k = c.consent;
  if (!k?.total) return null;
  const cls = k.no ? 'is-no' : k.ok === k.total ? 'is-ok' : 'is-wait';
  const text = k.no ? 'Refus' : `${k.ok}/${k.total} d’accord`;
  return h(`span.tad-consent.${cls}`, { attrs: { title: 'Accord des personnes indiquées sur la photo' } }, ic('person', 'ic ic--xs'), text);
}
