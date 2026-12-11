// Choix de la classe (FIE1 à FIE5, FIA3 à FIA5) et, selon la classe, du parcours, du groupe et de
// la langue : à la première connexion, puis depuis le compte. Gardé sur l'appareil seulement.
//
// En trois temps, sur une seule page (4.3.4) :
//   1. la classe : un tableau, une ligne par formation (FIE, FIA), une colonne par année ; FIA3 est
//      sous FIE3, l'année se lit d'un coup d'œil (au lieu de huit grandes cartes dans le désordre) ;
//   2. ses options, juste dessous, en clair et avec une aide (« G1 » ou « G2 » sur ADE) ; une classe
//      sans option le dit ;
//   3. un bouton toujours en vue (collé en bas sur téléphone) qui résume le choix et dit ce qui
//      manque (« Choisis ton groupe ») ; le toucher avant la fin mène à la question à remplir.
// Aucune classe n'est cochée d'avance pour un nouveau venu (une classe sans option se validait sans
// rien toucher). Changer de classe garde le groupe, la langue ou le parcours s'ils y existent.

import { $, $$, h, icon, motionOK } from '../core/dom.js';
import { classes, choicesFor, isComplete, trackLabel, LANGUAGES, classOf } from '../portals/classes.js';

const RULE = {
  groupLanguage: 'Tu verras les cours de ton groupe et de ta langue, et ceux de toute la classe.',
  fie4: 'Tu verras les matières de ton parcours, les cours de ton groupe, et ceux de toute la classe.',
  fie5: 'Tu verras les matières de ton parcours et les cours de toute la promotion.',
};
const ROWS = { FIE: 'Formation initiale', FIA: 'Apprentissage' };
const YEARS = ['1re', '2e', '3e', '4e', '5e'];
const ASK = { track: 'Choisis ton parcours', group: 'Choisis ton groupe', language: 'Choisis ta langue' };

export function createPromo({ onChosen, onCancel, canCancel = () => false }) {
  const screen = $('[data-screen="promo"]');
  const form = $('[data-promo-form]', screen);
  const table = $('[data-promo-grid]', screen);
  const box = $('[data-promo-choices]', screen);
  const s2 = $('[data-promo-s2]', screen);
  const none = $('[data-choice-none]', box);
  const groupHelp = $('[data-group-help]', box);
  const title = $('[data-onb-title]', screen);
  const pill = $('[data-onb-pill]', screen);
  const cta = $('[data-promo-cta]', screen);
  const sum = $('[data-promo-sum]', screen);
  const submit = $('button[type="submit"]', form);
  let doneLabel = 'Accéder à mon tableau de bord';
  const tick = () => $('#tpl-promo-tick').content.firstElementChild.cloneNode(true);

  // Changer de classe depuis le tableau de bord : y revenir sans rien changer (seul « Enregistrer »
  // le permettait, ou le retour du navigateur). Échap fait de même.
  const back = h('button.btn.btn--ghost.btn--sm.pf-back', { type: 'button', hidden: true, on: { click: () => onCancel?.() } }, icon('back', 'ic ic--xs'), 'Retour au tableau de bord');
  $('.onb-head', screen).prepend(back);
  screen.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || back.hidden) return;
    e.preventDefault();
    onCancel?.();
  });

  // ------------------------------------------------------------ 1. la classe

  // Formations (FIE, FIA, puis toute autre lettre) en lignes, années en colonnes.
  const byRow = new Map();
  for (const [key, c] of Object.entries(classes())) {
    const m = /^([A-Z]+)(\d)$/.exec(key);
    const row = m ? m[1] : key;
    if (!byRow.has(row)) byRow.set(row, []);
    byRow.get(row).push({ key, year: m ? Number(m[2]) : 0, label: c.label });
  }
  const rows = [...byRow.keys()].sort((a, b) => (a in ROWS ? Object.keys(ROWS).indexOf(a) : 9) - (b in ROWS ? Object.keys(ROWS).indexOf(b) : 9));
  table.append(h('span.pf-corner', { attrs: { 'aria-hidden': 'true' } }), ...YEARS.map((y) => h('span.pf-year', { text: y, attrs: { 'aria-hidden': 'true' } })));
  for (const row of rows) {
    table.append(h('span.pf-row', {}, h('b', { text: ROWS[row] ?? row }), h('small', { text: row })));
    for (let y = 1; y <= 5; y++) {
      const c = byRow.get(row).find((x) => x.year === y);
      if (!c) {
        table.append(h('span.pf-cell.pf-cell--none', { attrs: { 'aria-hidden': 'true' } }));
        continue;
      }
      table.append(
        h(
          'label.pf-cell',
          { title: c.label },
          h('input', { type: 'radio', name: 'promo', value: c.key }),
          h('span.pf-class', {}, h('b', { text: c.key }), h('span.sr-only', { text: `, ${c.label}` }), h('span.pf-tick', {}, tick())),
        ),
      );
    }
  }

  // ------------------------------------------------------------ 2. les options

  const option = (name, value, label, sub, checked) =>
    h(
      'label.pf-opt',
      {},
      h('input', { type: 'radio', name, value: String(value), checked }),
      h('span.pf-o', {}, h('span.pf-o-t', {}, h('b', { text: label }), sub ? h('small', { text: sub }) : null), h('span.pf-tick', {}, tick())),
    );

  const selected = () => $('input[name="promo"]:checked', form)?.value ?? null;
  let lastPromo = null; // classe d'avant un changement (FIE1 : la langue suit le groupe)
  const value = (name) => $(`input[name="${name}"]:checked`, form)?.value;
  function current() {
    const promo = selected();
    const group = value('group');
    return { promo, choice: { track: value('track'), group: group ? Number(group) : undefined, language: value('language') } };
  }
  /** Cette réponse est-elle remplie pour cette classe ? */
  function answered(kind, promo, choice) {
    if (kind === 'group') return choice.group === 1 || choice.group === 2;
    if (kind === 'language') return choice.language in LANGUAGES;
    if (kind === 'track') return Object.hasOwn(classOf(promo).tracks, choice.track ?? '');
    return false;
  }
  /** Ce qui manque encore, dans l'ordre des questions (« class » : la classe elle-même), ou null. */
  function missing() {
    const { promo, choice } = current();
    if (!promo) return 'class';
    return choicesFor(promo).find((k) => !answered(k, promo, choice)) ?? null;
  }

  function renderChoices(choice = {}) {
    const promo = selected();
    const c = classOf(promo);
    const needed = promo ? choicesFor(promo) : [];
    box.hidden = !promo;
    s2.textContent = promo ? `Tes options en ${promo}` : 'Tes options';
    none.hidden = !promo || needed.length > 0;
    for (const fs of $$('[data-choice]', box)) {
      const kind = fs.dataset.choice;
      fs.hidden = !needed.includes(kind);
      fs.classList.remove('is-missing');
      if (fs.hidden) continue;
      const row = $('[data-choice-row]', fs);
      if (kind === 'track') row.replaceChildren(...Object.keys(c.tracks).map((t) => option('track', t, trackLabel(t), null, choice.track === t)));
      if (kind === 'group') {
        // FIE1 : le groupe va avec la langue (G1 chinois, G2 espagnol).
        row.replaceChildren(...[1, 2].map((g) => option('group', g, `Groupe ${g}`, c.linkedLanguage ? (g === 1 ? 'Chinois' : 'Espagnol') : null, choice.group === g)));
        groupHelp.textContent = c.linkedLanguage
          ? 'Ton groupe va avec ta langue : G1 en chinois, G2 en espagnol. C’est aussi celui écrit sur ADE (« G1 » ou « G2 »).'
          : 'C’est celui écrit dans l’intitulé de tes TD et TP sur ADE : « G1 » ou « G2 ».';
      }
      if (kind === 'language') row.replaceChildren(...Object.entries(LANGUAGES).map(([k, l]) => option('language', k, l, null, choice.language === k)));
    }
    $('[data-choice-rule]', box).textContent = RULE[c?.filter] ?? '';
    update();
  }

  // ------------------------------------------------------------ 3. le bouton

  function update() {
    const { promo, choice } = current();
    const miss = missing();
    // Le résumé : ce qui est déjà choisi (« FIE3 · Groupe 1 · Espagnol »).
    if (!promo) sum.textContent = 'Aucune classe choisie';
    else {
      const c = classOf(promo);
      const said = choicesFor(promo)
        .filter((k) => answered(k, promo, choice))
        .map((k) => (k === 'track' ? trackLabel(choice.track) : k === 'language' ? LANGUAGES[choice.language] : `Groupe ${choice.group}${c.linkedLanguage ? ` · ${choice.group === 1 ? 'Chinois' : 'Espagnol'}` : ''}`));
      sum.textContent = [promo, ...said].join(' · ');
    }
    cta.textContent = miss === 'class' ? 'Choisis ta classe' : miss ? ASK[miss] : doneLabel;
    submit.classList.toggle('is-waiting', Boolean(miss));
    submit.setAttribute('aria-disabled', String(Boolean(miss)));
  }

  /** Mène à la question à remplir (touchée avant la fin) : visible, entourée, et le clavier dessus. */
  function goTo(miss) {
    const target = miss === 'class' ? $('.pf-classes', form) : $(`[data-choice="${miss}"]`, box);
    if (!target) return;
    target.scrollIntoView({ block: 'center', behavior: motionOK() ? 'smooth' : 'auto' });
    target.classList.remove('is-missing');
    void target.offsetWidth; // relance l'animation
    target.classList.add('is-missing');
    $('input', target)?.focus({ preventScroll: true });
  }

  form.addEventListener('change', (e) => {
    if (e.target.name !== 'promo') return update();
    // Nouvelle classe : on garde ce qui y existe encore (groupe, langue, parcours). En FIE1, le groupe
    // dit la langue (G1 chinois, G2 espagnol) : en venant de FIE1, la langue suit le groupe ; en y
    // allant, un groupe qui contredirait la langue choisie n'est pas gardé.
    const before = current().choice;
    const from = classOf(lastPromo);
    if (from?.linkedLanguage && before.group) before.language = before.group === 1 ? 'chinois' : 'espagnol';
    if (classOf(selected())?.linkedLanguage && before.language && before.group !== (before.language === 'chinois' ? 1 : 2)) before.group = undefined;
    lastPromo = selected();
    renderChoices(before);
    if (motionOK()) box.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'ease-out' });
    // Téléphone : les options juste sous le doigt, si elles sont hors de l'écran.
    const top = box.getBoundingClientRect().top;
    if (top > innerHeight * 0.62) scrollBy({ top: top - 96, behavior: motionOK() ? 'smooth' : 'auto' });
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const miss = missing();
    if (miss) return goTo(miss);
    const { promo, choice } = current();
    // Seulement les réponses que cette classe demande : un parcours coché en FIE4 puis laissé pour
    // FIE3 ne part pas avec elle (ni dans les réglages, ni dans la sauvegarde).
    const kept = Object.fromEntries(choicesFor(promo).map((k) => [k, choice[k]]));
    if (promo && isComplete(promo, kept)) onChosen(promo, kept);
  });

  return {
    /** mode : 'first' (première connexion), 'guest' (sans connexion) ou 'change'. current : null pour un nouveau venu. */
    show({ mode, current: promo, choice = {}, firstName }) {
      $$('input[name="promo"]', form).forEach((r) => (r.checked = r.value === promo));
      lastPromo = promo ?? null;
      renderChoices(promo ? choice : {});
      title.textContent =
        mode === 'change' ? 'Ta classe et tes options' : firstName ? `Bienvenue ${firstName}, quelle est ta classe\u00a0?` : 'Quelle est ta classe\u00a0?'; // « ? » jamais seul en bout de ligne
      pill.textContent = mode === 'first' ? 'Connecté · première visite' : mode === 'guest' ? 'Sans connexion' : 'Changer de classe';
      doneLabel = mode === 'change' ? 'Enregistrer' : 'Accéder à mon tableau de bord';
      back.hidden = mode !== 'change' || !onCancel || !canCancel();
      update();
      setTimeout(() => ($('input[name="promo"]:checked', form) ?? $('input[name="promo"]', form))?.focus({ preventScroll: true }), 60);
    },
  };
}
