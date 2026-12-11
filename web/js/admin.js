// Administration d'ISIS Hub, par rubrique : Vue d'ensemble (fréquentation, parcours, à traiter),
// Retours des étudiants, Contenu du Hub (raccourcis, ambiance, emplois du temps, notes) et Carrière
// (Stages, simulateur de salaire).
//
// Cette page n'est servie qu'avec une session administrateur, ouverte par le CAS de l'université
// pour un identifiant de ADMIN_USERS (voir internal/feedback/cas.go). La session est un cookie
// HttpOnly (SameSite=Strict) ; chaque appel porte en plus l'en-tête X-Hub-Admin, qu'un autre site ne
// peut pas ajouter. Tout ce qui vient des étudiants ou des fichiers est affiché comme du texte.
//
// Design : maquette « Admin ISIS Hub · maquette ».

import { $, $$, h, icon, toast, motionOK, EASE } from './core/dom.js';
import { setupGradesAdmin } from './admin-grades.js';
import { setupCareer } from './admin-career.js';
import { setupOverview } from './admin-overview.js';
import { setupFeedback } from './admin-feedback.js';
import { setupBdeAdmin } from './admin-bde.js';
import { applyTheme } from './core/theme.js';
import { prefs, loginMark } from './core/store.js';
import { MONTHS } from './core/dates.js';
import { inSeason } from './core/seasons.js';

applyTheme(); // même thème que le Hub (choisi dans le menu du compte)

if (window.top !== window.self) throw new Error('Refus d’affichage dans un cadre.');

const app = $('.app');

// Retour d'une nouvelle connexion (session expirée, voir leave) : la rubrique où l'on était.
try {
  const back = sessionStorage.getItem('adm-back');
  sessionStorage.removeItem('adm-back');
  if (back && !location.hash) history.replaceState(null, '', back);
} catch {
  // stockage de session indisponible : vue d'ensemble
}

let leaving = false;
/**
 * Session absente ou expirée : la page d'administration n'existe plus, retour à l'accueil, qui en
 * rouvre une par le CAS et revient ici, à la même rubrique.
 */
const leave = () => {
  leaving = true;
  try {
    sessionStorage.setItem('adm-back', location.hash);
  } catch {
    // tant pis : retour à la vue d'ensemble
  }
  location.assign('./#admin');
};

/**
 * Session terminée alors que des modifications attendent (ou qu'un envoi vient d'échouer) : pas de
 * départ, qui les perdrait. Un bandeau le dit et rouvre la session dans un autre onglet (le cookie
 * vaut pour tous) ; au retour sur cet onglet, il disparaît dès que la session est rouverte.
 */
let lostBar = null;
function sessionLost() {
  if (lostBar) return;
  lostBar = h(
    'div.adm-lost',
    { role: 'alert' },
    icon('lock', 'ic ic--sm'),
    h('p', {}, h('b', { text: 'Session d’administration terminée.' }), ' Rien n’a été enregistré depuis, mais tes modifications sont encore là. Rouvre la session dans un autre onglet, puis reviens ici pour enregistrer de nouveau.'),
    h('a.btn.btn--primary.btn--sm', { href: './#admin', target: '_blank', rel: 'noopener', text: 'Rouvrir la session' }),
  );
  $('.adx-main').prepend(lostBar); // collé sous l'en-tête (admin.css) : visible sans faire défiler
}
async function checkBack() {
  if (!lostBar || document.visibilityState !== 'visible') return;
  const ok = await fetch('api/admin/me', { headers: { 'X-Hub-Admin': '1' }, credentials: 'same-origin', cache: 'no-store' })
    .then((r) => r.ok)
    .catch(() => false);
  if (!ok || !lostBar) return;
  lostBar.remove();
  lostBar = null;
  toast('Session rouverte : tu peux enregistrer de nouveau.', 'check');
}
document.addEventListener('visibilitychange', checkBack);
addEventListener('focus', checkBack);

let ambDirty = false; // ambiance réglée mais pas enregistrée (remis à zéro par renderAmbiances)
/**
 * Modifications pas encore enregistrées (répartition, raccourcis, réponses aux retours, retouches de
 * Carrière, maquette de notes, ambiances, compte du BDE en cours d'ajout).
 */
const unsaved = () => classesDirty || linksDirty() || feedback.dirty() || career.dirty() || gradesAdmin.dirty() || ambDirty || bdeAdmin.dirty();
/** Session perdue : départ vers la reconnexion, ou bandeau si un envoi vient d'échouer ou que des saisies attendent. */
const lostSession = (sending = false) => (sending || unsaved() ? sessionLost() : leave());

async function api(path, body) {
  const res = await fetch(`api/admin/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'X-Hub-Admin': '1', ...(body !== undefined && { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
    cache: 'no-store',
  }).catch(() => {
    // Hors ligne, serveur arrêté : « Failed to fetch » ne disait rien.
    throw new Error(body === undefined ? 'serveur injoignable (hors ligne ?)' : 'serveur injoignable (hors ligne ?), rien n’a été enregistré');
  });
  const data = await res.json().catch(() => ({}));
  // 401 : session absente ou expirée ; 404 « inconnu » : administration coupée. Un autre 404
  // (« proposition introuvable », supprimée dans un autre onglet) est une erreur ordinaire.
  if (res.status === 401 || (res.status === 404 && (!data.error || data.error === 'inconnu'))) {
    if (body === undefined && !unsaved()) leave();
    else sessionLost();
    throw Object.assign(new Error('session d’administration terminée'), { status: res.status });
  }
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status });
  return data;
}

// Quitter la page (lien, rechargement, onglet fermé) avec des modifications pas enregistrées : le
// navigateur demande confirmation. Pas pendant le retour automatique vers la connexion.
addEventListener('beforeunload', (e) => {
  if (leaving || !unsaved()) return;
  e.preventDefault();
  e.returnValue = '';
});

// ------------------------------------------------------------ cadre : rubriques

const NS = 'http://www.w3.org/2000/svg';
const IC = {
  overview: ['M4 13.5h4V20H4zM10 9h4v11h-4zM16 4h4v16h-4z'],
  inbox: ['M3 13l3-8h12l3 8v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', 'M3 13h5l1.5 2.5h5L16 13h5'],
  grid: ['M3.5 3.5h7v9h-7zM13.5 3.5h7v5h-7zM3.5 15.5h7v5h-7zM13.5 11.5h7v9h-7z'],
  career: ['M3 7h18v13H3z', 'M8.5 7V5.5a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2V7M3 12.5h18'],
  arrowUp: ['M12 19V5M6 11l6-6 6 6'],
  arrowDown: ['M12 5v14M6 13l6 6 6-6'],
};
function ic(name, cls = 'ic') {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('class', cls);
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  for (const d of IC[name]) {
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', d);
    s.append(p);
  }
  return s;
}

const RUBRIQUES = [
  { id: 'vue', name: 'Vue d’ensemble', short: 'Accueil', icon: 'overview' },
  { id: 'retours', name: 'Retours des étudiants', nav: 'Retours', short: 'Retours', icon: 'inbox' },
  { id: 'hub', name: 'Contenu du Hub', short: 'Hub', icon: 'grid' },
  { id: 'carriere', name: 'Carrière', short: 'Carrière', icon: 'career' },
];
// Anciennes adresses (onglets jusqu'à la 3.0) : la rubrique qui les contient désormais.
// « #salaires » (lien « à traiter ») : Carrière, onglet du simulateur.
const OLD = { feedback: ['retours'], stats: ['vue'], stages: ['carriere'], salaires: ['carriere', 'salaires'], links: ['hub', 'links'], ambiance: ['hub', 'amb'], classes: ['hub', 'tt'], grades: ['hub', 'gr'] };

const badges = {};
for (const nav of $$('[data-adm-nav]'))
  for (const r of RUBRIQUES) {
    const b = h('span.adm-badge', { hidden: true });
    (badges[r.id] ??= []).push(b);
    nav.append(h('a.adm-nav-a', { href: `#${r.id}`, data: { r: r.id } }, ic(r.icon), h('span.adm-nav-l', {}, h('span.adm-nav-full', { text: r.nav || r.name }), h('span.adm-nav-short', { text: r.short })), b));
  }

/** Pastille « à traiter » d'une rubrique (0 : cachée). */
function setBadge(id, n) {
  for (const b of badges[id] ?? []) {
    b.hidden = !n;
    b.textContent = n > 99 ? '99+' : String(n);
    b.setAttribute('aria-label', `${n} à traiter`);
  }
}

const shown = new Set();
let pendingAcc = null; // module demandé par l'adresse (#classes…), montré une fois la page chargée
function go(first = false) {
  let id = location.hash.slice(1);
  let acc = null;
  if (OLD[id]) {
    [id, acc] = OLD[id];
    history.replaceState(null, '', `#${id}`);
  }
  if (!RUBRIQUES.some((r) => r.id === id)) id = 'vue';
  for (const a of $$('.adm-nav-a')) a.dataset.r === id ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
  let page;
  for (const p of $$('[data-adm-page]')) {
    p.hidden = p.dataset.admPage !== id;
    if (!p.hidden) page = p;
  }
  document.title = `${RUBRIQUES.find((r) => r.id === id).name} · Admin ISIS Hub`;
  onShow(id, !shown.has(id), acc);
  shown.add(id);
  if (acc) {
    const d = $(`[data-acc="${acc}"]`);
    if (d) {
      d.open = true;
      // À l'ouverture de la page, après le chargement (le contenu au-dessus change encore de hauteur).
      if (first) pendingAcc = d;
      else setTimeout(() => d.scrollIntoView({ block: 'start', behavior: motionOK() ? 'smooth' : 'auto' }), 50);
    }
  }
  if (first) return;
  app.classList.remove('rt-open');
  window.scrollTo(0, 0);
  $('h1', page)?.focus({ preventScroll: true });
  if (motionOK()) page.animate({ opacity: [0, 1], transform: ['translateY(6px)', 'none'] }, { duration: 240, easing: EASE });
}
addEventListener('hashchange', () => go());

function onShow(id, firstTime, acc) {
  if (id === 'vue' && !firstTime) overview.load();
  if (id === 'retours' && !firstTime) feedback.refresh(); // un autre onglet a pu répondre ou supprimer
  if (id === 'carriere') career.show(acc);
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !lostBar && location.hash === '#retours') feedback.refresh();
});

$('[data-adm-logout]').addEventListener('click', async () => {
  if (unsaved() && !confirm('Des modifications ne sont pas enregistrées. Te déconnecter quand même ?')) return;
  leaving = true;
  await api('logout', {}).catch(() => {});
  location.assign('./');
});

// ------------------------------------------------------------ à traiter (vue d'ensemble, pastilles)

const todo = { retours: 0, stages: 0, salaires: 0 };
function syncTodo() {
  setBadge('retours', todo.retours);
  setBadge('carriere', todo.stages + todo.salaires);
  overview.setTodo([
    { n: todo.retours, title: `${todo.retours} ${todo.retours > 1 ? 'retours nouveaux' : 'retour nouveau'}`, sub: 'Lire et répondre', href: '#retours', icon: 'inbox' },
    { n: todo.stages, title: `${todo.stages} ${todo.stages > 1 ? 'fiches de stage incomplètes' : 'fiche de stage incomplète'}`, sub: 'Compléter', href: '#carriere', icon: 'briefcase' },
    { n: todo.salaires, title: `${todo.salaires} ${todo.salaires > 1 ? 'éléments' : 'élément'} du sondage à vérifier`, sub: 'Totaux sous le fixe, conseils à relire', href: '#salaires', icon: 'chart' },
  ]);
}

// ------------------------------------------------------------ rubriques

const overview = setupOverview({ root: $('[data-ov]'), api, onError: (err) => toast(`Fréquentation indisponible : ${err.message}`, 'alert') });
const feedback = setupFeedback({
  root: $('[data-fb]'),
  app,
  api,
  onCount: (n) => {
    todo.retours = n;
    syncTodo();
  },
});
const career = setupCareer({
  root: $('[data-career]'),
  onLeave: () => lostSession(), // (retouches en cours : bandeau, rien n'est perdu)
  onCounts: (_, c) => {
    todo.stages = c.stages;
    todo.salaires = c.salaires;
    syncTodo();
  },
});

// ------------------------------------------------------------ contenu du Hub : répartition des emplois du temps

const MODES = {
  all: 'Toutes les séances (pas de choix)',
  groupLanguage: 'Groupe (et langue)',
  fie4: 'Parcours et groupe (codes de la maquette)',
  fie5: 'Parcours (codes de la maquette)',
};
let classes = null; // répartition en vigueur (api/classes)
let classesDirty = false; // le formulaire a changé depuis son dernier affichage
// Codes ADE tout juste enregistrés : le serveur lit leur emploi du temps en arrière-plan, leurs dates
// arrivent quelques secondes après (relues par refreshAutoDates).
let pendingRes = new Set();
const allResources = (d) => new Set(Object.values(d?.classes ?? {}).flatMap((c) => [...(c.resources ?? []), ...(c.semesters ?? []).flatMap((s) => s.resources ?? [])]));
const chev = (select) => h('div.select-wrap', {}, select, icon('chevDown', 'ic ic--sm select-chev'));
const lines = (text) => text.split(/[\n,;]+/).map((x) => x.trim().toUpperCase()).filter(Boolean);
const input = (value, attrs = {}) => h('input.input', { type: 'text', value: value ?? '', attrs });
const field = (label, control, hint) => h('label.adm-field', {}, h('span.label', { text: label }), control, hint ? h('small', { text: hint }) : '');

// Chaque règle n'apparaît qu'une fois : l'année a ses parcours (identifiant, nom), ses alias et
// l'année de ses codes ; chaque semestre a son code d'emploi du temps, ses dates, son repère des
// cours communs et les codes de matières de chaque parcours. Le serveur garde le même format
// qu'avant : la classe reprend les règles du premier semestre, le second n'enregistre que les siennes.

let tidSeq = 0; // identifiant stable d'un parcours dans l'éditeur (son nom peut changer)

/** Un parcours de l'année : identifiant et nom affiché (ses codes se donnent par semestre). */
function trackRow(key = '', label = '', onChange) {
  const k = input(key, { 'data-track-key': '', placeholder: 'ia', maxlength: '24' });
  const l = input(label, { 'data-track-label': '', placeholder: 'Données de santé & IA', maxlength: '40' });
  const row = h(
    'div.adm-track.adm-track--slim',
    { data: { tid: String(++tidSeq) } },
    field('Parcours (identifiant)', k),
    field('Nom affiché', l),
    h('button.btn.btn--sm.btn--ghost', { type: 'button', text: 'Retirer le parcours', on: { click: () => (row.remove(), onChange?.()) } }),
  );
  k.addEventListener('input', () => onChange?.());
  l.addEventListener('input', () => onChange?.());
  return row;
}

/** Numéros des deux semestres d'une année d'après le nom de la classe (FIE4 → 7 et 8), sinon []. */
const yearSemesters = (key) => {
  const level = Number(/(\d)\s*$/.exec(key ?? '')?.[1]) || 0;
  return level ? [2 * level - 1, 2 * level] : [];
};

/**
 * Les deux semestres d'une année, tels que l'éditeur les montre : ceux de la classe s'il y en a. Ce
 * que la classe garde pour toute l'année va au premier : ses codes ADE (le premier au semestre impair,
 * le second au pair, le surplus au premier), son repère des cours communs et les codes de ses
 * parcours. Le second ne montre que ses propres règles.
 */
function yearRows(key, c) {
  const nums = yearSemesters(key);
  const given = [...(c.semesters ?? [])].sort((a, b) => a.n - b.n).map((x) => ({ ...x, resources: [...(x.resources ?? [])], tracks: { ...(x.tracks ?? {}) } }));
  const rows = [];
  for (let i = 0; i < Math.max(2, nums.length ? 0 : given.length); i++) {
    const want = nums[i];
    rows.push((want ? given.find((x) => x.n === want) : given[i]) ?? (want ? { n: want, resources: [], tracks: {} } : { resources: [], tracks: {} }));
  }
  if (nums.length) for (const x of given) if (!nums.includes(x.n)) rows.push(x);
  const used = new Set(rows.flatMap((x) => x.resources));
  const left = (c.resources ?? []).filter((r) => !used.has(r));
  for (const x of rows) if (left.length && !x.resources.length) x.resources = [left.shift()];
  if (left.length) rows[0].resources.push(...left);
  rows[0].common ||= c.common ?? '';
  rows[0].tracks = { ...(c.tracks ?? {}), ...rows[0].tracks };
  return rows;
}

const semInit = new WeakMap(); // semestre de l'éditeur → ses règles de départ (repère, codes par parcours)

const frDay = (iso) => (iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '');

/**
 * Un semestre : numéro, code d'emploi du temps, dates, « en stage », et ses règles (classCard).
 * Dates automatiques par défaut (4.3.5) : le serveur les lit dans l'export ADE du code du semestre
 * (premier et dernier jour de cours, internal/calendar/semesters.go) et les tient à jour ; décocher
 * pour en saisir (elles remplacent alors celles d'ADE).
 */
function semesterRow(s = {}, pos = 0) {
  const detected = s.auto ? { start: s.start ?? '', end: s.end ?? '' } : null;
  const savedRes = (s.resources ?? []).join(', ');
  const pending = Boolean(s.auto) && (s.resources ?? []).some((r) => pendingRes.has(r));
  const resIn = input(savedRes, { 'data-sem-res': '', placeholder: 'Code ADE, en chiffres', inputmode: 'numeric' });
  const startIn = h('input.input', { type: 'date', value: s.start ?? '', data: { semStart: '' } });
  const endIn = h('input.input', { type: 'date', value: s.end ?? '', data: { semEnd: '' } });
  const autoBox = h('input', { type: 'checkbox', checked: Boolean(s.auto) || (!s.start && !s.end), data: { semAuto: '' } });
  const autoLabel = h('label.check.adm-sem-auto', {}, autoBox, h('span.check-box', { attrs: { 'aria-hidden': 'true' } }), h('span.check-text', { text: 'Dates automatiques, d’après l’emploi du temps' }));
  const autoNote = h('p.hint.adm-sem-note', { attrs: { 'aria-live': 'polite' } });
  // Ce que disent les dates grisées : lues dans les cours de CE code, ou seulement déduites (pas de
  // code, ou un code sans cours : stage), ou pas encore lues (code tout juste enregistré).
  const autoText = () => {
    const code = resIn.value.trim();
    if (code !== savedRes) return code ? 'Nouveau code : ses dates seront lues dans ADE à l’enregistrement.' : pos ? 'Sans code d’emploi du temps : à l’enregistrement, ce semestre suivra le précédent jusqu’à la fin de l’année.' : 'Sans code d’emploi du temps, pas de dates : donne le code ADE de ce semestre.';
    if (pending) return 'Code tout juste enregistré : lecture de son emploi du temps dans ADE…';
    const range = detected?.start ? `du ${frDay(detected.start)} au ${frDay(detected.end)}` : '';
    if (!code) {
      if (range) return `Sans code d’emploi du temps : ${range}, à la suite du semestre précédent jusqu’à la fin de l’année. Donne son code ADE pour des dates exactes.`;
      return pos ? 'Sans code d’emploi du temps : à l’enregistrement, ce semestre suivra le précédent jusqu’à la fin de l’année.' : 'Sans code d’emploi du temps, pas de dates : donne le code ADE de ce semestre.';
    }
    if (range && detected.end === classes?.season?.last) return `Lues dans ADE : ${range}. Aucun cours pour ce code (stage ?) : il suit le semestre précédent jusqu’à la fin de l’année. Elles suivent ADE toutes seules.`;
    if (range) return `Lues dans ADE : ${range} (premier et dernier jour de cours de ce code, limite entre les deux semestres là où leurs cours se séparent). Elles suivent ADE toutes seules.`;
    if (detected) return 'Pas de dates lues pour ce code : pas encore de cours dans ADE (emploi du temps pas encore publié, ADE injoignable), ou des cours mêlés à ceux de l’autre semestre (vérifie le code). Elles viendront toutes seules dès que ses cours seront lisibles.';
    return 'Les dates viendront de l’emploi du temps une fois enregistré.';
  };
  let typed = null; // dates saisies, rendues si l'on décoche de nouveau
  const paintAuto = () => {
    const on = autoBox.checked;
    if (on && !startIn.disabled) typed = { start: startIn.value, end: endIn.value };
    startIn.disabled = endIn.disabled = on;
    if (on) {
      // Grisées : celles d'ADE, ou rien (jamais des dates saisies qui ne serviront pas).
      startIn.value = detected?.start ?? '';
      endIn.value = detected?.end ?? '';
    } else if (typed) {
      startIn.value = typed.start;
      endIn.value = typed.end;
    }
    autoNote.textContent = on ? autoText() : 'Dates saisies : elles remplacent celles de l’emploi du temps. Donne son début et sa fin.';
  };
  autoBox.addEventListener('change', paintAuto);
  resIn.addEventListener('input', paintAuto);
  const num = h('input.input', { type: 'text', value: s.n ? `S${s.n}` : '', data: { semN: '' }, attrs: { placeholder: pos ? 'S8' : 'S7', maxlength: '3', 'aria-label': 'Numéro du semestre' } });
  const title = h('b.adm-sem-t');
  const paint = () => {
    const n = num.value.trim().toUpperCase().replace(/^S/, '');
    title.textContent = n ? `Semestre ${n}` : pos ? 'Second semestre' : 'Premier semestre';
  };
  num.addEventListener('input', paint);
  paint();
  const row = h(
    'div.adm-sem',
    { data: { semPos: String(pos) } },
    h('div.adm-sem-head', {}, title, h('label.adm-sem-n', {}, h('span.label', { text: 'Numéro' }), num)),
    field('Code de l’emploi du temps', resIn, 'La ressource ADE de ce semestre.'),
    autoLabel,
    h('div.adm-grid2', {}, field('Début', startIn), field('Fin (comprise)', endIn)),
    autoNote,
    h('label.check.adm-sem-stage', {}, h('input', { type: 'checkbox', checked: Boolean(s.stage), data: { semStage: '' } }), h('span.check-box', { attrs: { 'aria-hidden': 'true' } }), h('span.check-text', { text: 'En stage : pas de cours' })),
    h('div.adm-sem-rules'),
  );
  semInit.set(row, { common: s.common ?? '', tracks: { ...(s.tracks ?? {}) } });
  paintAuto();
  return row;
}

const semNum = (row) => $('[data-sem-n]', row).value.trim().toUpperCase().replace(/^S/, '');

function classCard(key, c) {
  const mode = h('select.input.select', { data: { mode: '' } }, ...Object.entries(MODES).map(([v, l]) => h('option', { value: v, text: l, selected: v === c.filter })));
  const semRows = yearRows(key, c).map((s, i) => semesterRow(s, i));
  const semesters = h(
    'div.adm-sems',
    {},
    h('p.adm-sems-h', {}, h('b', { text: 'Les deux semestres de l’année' }), h('small', { text: ' · chacun a son code d’emploi du temps (ADE) et, pour les parcours, son repère des cours communs et les codes de ses matières. Leurs dates servent à l’emploi du temps, à Moodle et aux notes : par défaut, elles sont lues dans ADE et suivent ses changements ; décoche « Dates automatiques » pour les saisir.' })),
    h('div.adm-sems-row', {}, ...semRows),
  );
  const trackDefs = () => $$('.adm-track', tracks).map((r) => ({ tid: r.dataset.tid, key: $('[data-track-key]', r).value.trim().toLowerCase(), label: $('[data-track-label]', r).value.trim() }));

  /** Règles de chaque semestre selon le mode et les parcours de l'année (valeurs gardées en route). */
  function syncRules() {
    const m = mode.value;
    const defs = trackDefs();
    const firstN = semNum(semRows[0]);
    semRows.forEach((row, i) => {
      const box = $('.adm-sem-rules', row);
      const init = semInit.get(row);
      const vals = {};
      $$('[data-sem-tid]', box).forEach((ta) => (vals[ta.dataset.semTid] = ta.value));
      const common = $('[data-sem-common]', box)?.value ?? init.common;
      const n = semNum(row);
      const later = i > 0;
      box.replaceChildren(
        ...(m === 'fie4'
          ? [field('Repère des cours communs', input(common, { 'data-sem-common': '', placeholder: later ? `Vide : celui du semestre ${firstN}` : `ISIS-FIE4-SEMESTRE${n || 7}`, maxlength: '60' }), later ? 'Seulement s’il change ce semestre-là.' : 'Repère des séances communes à tous les parcours.')]
          : []),
        ...(m === 'fie4' || m === 'fie5'
          ? defs.map((d) =>
              field(
                `Codes du parcours ${d.label || d.key || 'sans nom'}`,
                h('textarea.input.textarea', { rows: 4, value: vals[d.tid] ?? (init.tracks[d.key] ?? []).join('\n'), data: { semTid: d.tid }, attrs: { placeholder: later ? `Vide : ceux du semestre ${firstN}` : 'E4-1-DI-1\nE4-1-DI-2' } }),
                later ? 'Seulement s’ils changent ce semestre-là.' : 'Un code par ligne, comme dans la maquette.',
              ),
            )
          : []),
      );
    });
  }

  const tracks = h('div.adm-tracks', {}, ...Object.keys(c.tracks ?? {}).map((t) => trackRow(t, classes.trackLabels?.[t] ?? '', syncRules)));
  const aliases = Object.entries(c.aliases ?? {}).map(([a, b]) => `${a} = ${b}`).join('\n');
  const extra = {
    groupLanguage: h(
      'div.adm-mode',
      {},
      h('label.check', {}, h('input', { type: 'checkbox', checked: Boolean(c.linkedLanguage), data: { linked: '' } }), h('span.check-box', { attrs: { 'aria-hidden': 'true' } }), h('span.check-text', { text: 'Langue liée au groupe (groupe 1 = chinois, groupe 2 = espagnol)' })),
    ),
    tracks: h(
      'div.adm-mode',
      {},
      h(
        'div.adm-grid2',
        {},
        field('Année dans les codes', input(c.codeYear ?? '', { 'data-code-year': '', inputmode: 'numeric', maxlength: '1', placeholder: '4' }), 'E4-1-… → 4'),
        field('Alias de codes', h('textarea.input.textarea', { rows: 3, value: aliases, data: { aliases: '' }, attrs: { placeholder: 'E4-1-PROJET = E4-1-PRJ-1' } }), 'Un par ligne : code ADE = code de la maquette.'),
      ),
      h('p.adm-sems-h', {}, h('b', { text: 'Parcours de l’année' }), h('small', { text: ' · les codes des matières de chacun se donnent par semestre, plus bas.' })),
      tracks,
      h('button.btn.btn--sm', { type: 'button', text: 'Ajouter un parcours', on: { click: () => (tracks.append(trackRow('', '', syncRules)), syncRules()) } }),
    ),
  };
  const modeBox = h('div');
  const showMode = () => {
    modeBox.replaceChildren(mode.value === 'groupLanguage' ? extra.groupLanguage : mode.value === 'fie4' || mode.value === 'fie5' ? extra.tracks : '');
    syncRules();
  };
  mode.addEventListener('change', showMode);
  semRows.forEach((row) => $('[data-sem-n]', row).addEventListener('change', syncRules));
  // Nouvelle classe : ses deux numéros de semestre suivent son nom (FIE4 → S7 et S8) tant qu'ils sont vides.
  const keyInput = input(key, { 'data-key': '', placeholder: 'FIE4', maxlength: '7' });
  keyInput.addEventListener('input', () => {
    const nums = yearSemesters(keyInput.value.trim().toUpperCase());
    semRows.forEach((row, i) => {
      const n = $('[data-sem-n]', row);
      if (nums[i] && !n.value.trim()) {
        n.value = `S${nums[i]}`;
        n.dispatchEvent(new Event('input'));
      }
    });
    syncRules();
  });
  const card = h(
    'details.adm-class',
    { data: { classKey: key } },
    h('summary', {}, h('b', { text: key || 'Nouvelle classe' }), h('span', { text: ` · ${c.label ?? ''} · ${MODES[c.filter] ?? ''}` })),
    h(
      'div.adm-grid3',
      {},
      field('Classe', keyInput, 'Lettres puis chiffre, ex. FIE4.'),
      field('Description', input(c.label, { 'data-label': '', placeholder: '4e année · cycle ingénieur', maxlength: '60' })),
    ),
    field('Répartition', chev(mode)),
    modeBox,
    semesters,
    h('button.btn.btn--sm.btn--ghost', {
      type: 'button',
      text: `Retirer ${key || 'cette classe'}`,
      on: {
        click: () => {
          if (!confirm(key ? `Retirer la classe ${key} ? Elle disparaît à l’enregistrement de la répartition.` : 'Retirer cette nouvelle classe ?')) return;
          card.remove();
          classesDirty = true;
        },
      },
    }),
  );
  showMode();
  return card;
}

function renderClasses() {
  // Les classes ouvertes le restent (après « Enregistrer » ou « Annuler les modifications »).
  const open = new Set($$('.adm-class[open]').map((c) => $('[data-key]', c)?.value.trim().toUpperCase() || c.dataset.classKey));
  $('[data-adm-season]').replaceChildren(
    h(
      'div.adm-grid3',
      {},
      field('Projet ADE de l’année', input(classes.projectId, { 'data-project': '', inputmode: 'numeric' }), '10 pour 2026-2027.'),
      field('Début de l’année', input(classes.season?.first, { 'data-first': '', placeholder: 'AAAA-MM-JJ' }), 'Période des abonnements d’agenda.'),
      field('Fin de l’année', input(classes.season?.last, { 'data-last': '', placeholder: 'AAAA-MM-JJ' })),
    ),
  );
  $('[data-adm-classes]').replaceChildren(
    ...Object.entries(classes.classes).map(([k, c]) => {
      const card = classCard(k, c);
      card.open = open.has(k);
      return card;
    }),
  );
  classesDirty = false;
  const n = Object.keys(classes.classes).length;
  $('[data-acc-sub="tt"]').textContent = `${n} ${n > 1 ? 'classes' : 'classe'} · deux semestres par année, leurs codes d’emploi du temps et leurs règles`;
}

/**
 * Relit le formulaire, au format du serveur : la classe reprend le code des deux semestres
 * (resources), le repère et les codes des parcours du premier (de l'autre s'il n'en a pas) ; un
 * semestre daté n'enregistre que ce qui diffère. Les erreurs de fond sont vérifiées par le serveur.
 */
function readClasses() {
  const out = {
    projectId: Number($('[data-project]').value),
    season: { first: $('[data-first]').value.trim(), last: $('[data-last]').value.trim() },
    trackLabels: { ...classes.trackLabels },
    classes: {},
  };
  for (const card of $$('.adm-class')) {
    const key = $('[data-key]', card).value.trim().toUpperCase();
    if (!key) throw new Error('une classe n’a pas de nom');
    if (out.classes[key]) throw new Error(`la classe ${key} apparaît deux fois`);
    const c = {
      label: $('[data-label]', card).value.trim(),
      resources: [],
      filter: $('[data-mode]', card).value,
    };
    const parcours = c.filter === 'fie4' || c.filter === 'fie5';
    const defs = parcours
      ? $$('.adm-track', card)
          .map((r) => ({ tid: r.dataset.tid, key: $('[data-track-key]', r).value.trim().toLowerCase(), label: $('[data-track-label]', r).value.trim() }))
          .filter((d) => d.key)
      : [];
    const sems = $$('.adm-sem', card).map((row) => {
      const raw = $('[data-sem-res]', row).value;
      const res = raw.split(/[\s,;]+/).filter(Boolean).map(Number);
      if (res.some((r) => !Number.isInteger(r) || r <= 0)) throw new Error(`${key} : code d’emploi du temps « ${raw} » à écrire en chiffres`);
      return {
        n: Number(semNum(row)),
        auto: $('[data-sem-auto]', row).checked,
        start: $('[data-sem-start]', row).value,
        end: $('[data-sem-end]', row).value,
        res,
        stage: $('[data-sem-stage]', row).checked,
        common: $('[data-sem-common]', row)?.value.trim().toUpperCase() ?? '',
        tracks: Object.fromEntries(defs.map((d) => [d.key, lines($(`[data-sem-tid="${d.tid}"]`, row)?.value ?? '')])),
      };
    });
    for (const s of sems) c.resources.push(...s.res.filter((r) => !c.resources.includes(r)));
    if (c.filter === 'groupLanguage' && $('[data-linked]', card)?.checked) c.linkedLanguage = true;
    if (parcours) {
      c.codeYear = Number($('[data-code-year]', card).value);
      c.aliases = {};
      for (const line of $('[data-aliases]', card).value.split('\n')) {
        if (!line.trim()) continue;
        const [a, b] = line.split(/=|→/).map((x) => x?.trim().toUpperCase());
        if (!a || !b) throw new Error(`${key} : alias « ${line} » à écrire « ANCIEN = NOUVEAU »`);
        c.aliases[a] = b;
      }
      if (c.filter === 'fie4') c.common = sems[0]?.common || sems.find((s) => s.common)?.common || '';
      c.tracks = {};
      for (const d of defs) {
        if (d.label) out.trackLabels[d.key] = d.label;
        const codes = sems[0]?.tracks[d.key]?.length ? sems[0].tracks[d.key] : (sems.find((s) => s.tracks[d.key]?.length)?.tracks[d.key] ?? []);
        if (!codes.length) throw new Error(`${key} : parcours ${d.label || d.key} sans code de matière (premier semestre)`);
        c.tracks[d.key] = codes;
      }
    }
    c.semesters = [];
    for (const s of sems) {
      const own = {};
      if (c.filter === 'fie4' && s.common && s.common !== c.common) own.common = s.common;
      for (const d of defs) {
        const v = s.tracks[d.key];
        if (v?.length && v.join('\n') !== c.tracks[d.key].join('\n')) (own.tracks ??= {})[d.key] = v;
      }
      if (s.auto) {
        // Dates lues dans ADE par le serveur : rien de saisi.
        if (!Number.isInteger(s.n) || !s.n) throw new Error(`${key} : un semestre sans numéro (S8)`);
        c.semesters.push({ n: s.n, start: '', end: '', auto: true, ...(s.res.length && { resources: s.res }), ...(s.stage && { stage: true }), ...own });
        continue;
      }
      // Dates automatiques décochées sans dates : le semestre ne serait pas enregistré (son code
      // servirait toute l'année) et reviendrait coché au prochain affichage, sans dates nulle part.
      if (!s.start && !s.end) throw new Error(`${key}, S${s.n || '?'} : donne son début et sa fin, ou coche « Dates automatiques »`);
      if (!Number.isInteger(s.n) || !s.n || !s.start || !s.end) throw new Error(`${key} : un semestre sans numéro (S8) ou sans ses deux dates`);
      if (s.start > s.end) throw new Error(`${key}, S${s.n} : sa fin (${frDay(s.end)}) est avant son début (${frDay(s.start)})`);
      c.semesters.push({ n: s.n, start: s.start, end: s.end, ...(s.res.length && { resources: s.res }), ...(s.stage && { stage: true }), ...own });
    }
    c.semesters.sort((a, b) => a.n - b.n);
    if (!c.semesters.length) delete c.semesters;
    out.classes[key] = c;
  }
  return out;
}

/**
 * Codes ADE tout juste enregistrés : le serveur lit leur emploi du temps en arrière-plan. Leurs dates
 * sont relues quelques secondes plus tard, tant que le formulaire n'a pas changé entre-temps.
 */
let autoTimer;
let classesSaves = 0; // enregistrements de la répartition : une relecture partie avant l'un d'eux est périmée
function refreshAutoDates(tries = 3) {
  clearTimeout(autoTimer);
  if (!pendingRes.size) return;
  autoTimer = setTimeout(async () => {
    if (classesDirty) return; // ne pas écraser ce qui est en cours de saisie
    const saves = classesSaves;
    const fresh = await fetch('api/classes', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    // Enregistrement fait pendant la relecture : sa réponse, plus récente, reste affichée (la
    // relecture revenue après lui réaffichait l'ancien état).
    if (!fresh || classesDirty || saves !== classesSaves) return;
    const sig = (d) => JSON.stringify(Object.entries(d.classes).map(([k, c]) => [k, (c.semesters ?? []).map((s) => [s.n, s.start, s.end])]));
    const changed = sig(fresh) !== sig(classes);
    if (changed || tries <= 1) {
      pendingRes = new Set();
      classes = fresh;
      renderClasses();
    } else refreshAutoDates(tries - 1);
  }, 3500);
}

$('[data-adm-classes-save]').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  let data;
  try {
    data = readClasses();
  } catch (err) {
    return toast(`À corriger : ${err.message}`, 'alert');
  }
  const before = allResources(classes);
  btn.disabled = true;
  classesSaves++;
  try {
    classes = await api('classes', data);
    pendingRes = new Set([...allResources(classes)].filter((r) => !before.has(r)));
    renderClasses();
    refreshAutoDates();
    toast('Répartition enregistrée : elle s’applique dès maintenant aux emplois du temps', 'check');
  } catch (err) {
    toast(`Refusée : ${err.message}`, 'alert');
  } finally {
    btn.disabled = false;
  }
});
$('[data-adm-classes-reset]').addEventListener('click', () => renderClasses());
$('[data-adm-class-add]').addEventListener('click', () => {
  const card = classCard('', { label: '', resources: [], filter: 'all' });
  card.open = true;
  $('[data-adm-classes]').append(card);
  classesDirty = true;
  $('[data-key]', card).focus();
});
// Toute saisie dans la répartition (année, classes, semestres) : pas encore enregistrée.
for (const ev of ['input', 'change']) $('[data-acc="tt"] .adm-acc-b').addEventListener(ev, () => (classesDirty = true));

// ------------------------------------------------------------ contenu du Hub : raccourcis

let content = { links: [] };
let links = [];
const linkOut = (list) => list.map((l) => ({ title: (l.title ?? '').trim(), subtitle: (l.subtitle ?? '').trim(), url: (l.url ?? '').trim() }));
/** Raccourcis changés (ajoutés, retirés, déplacés, modifiés) et pas encore enregistrés. */
const linksDirty = () => JSON.stringify(linkOut(links)) !== JSON.stringify(linkOut(content.links ?? []));

function renderLinks() {
  const box = $('[data-adm-links]');
  box.replaceChildren(
    ...links.map((l, i) => {
      const f = (name, placeholder, max) =>
        h('input.input', {
          type: name === 'url' ? 'url' : 'text',
          placeholder,
          value: l[name] ?? '',
          data: { linkField: name },
          attrs: { maxlength: String(max), 'aria-label': `${placeholder}, raccourci ${i + 1}` },
          on: {
            input: (e) => {
              l[name] = e.target.value;
              e.target.removeAttribute('aria-invalid');
            },
          },
        });
      const mv = (d) => {
        const j = i + d;
        if (j < 0 || j >= links.length) return;
        [links[i], links[j]] = [links[j], links[i]];
        renderLinks();
        $$('.adm-link')[j]?.querySelector(d < 0 ? '[data-up]' : '[data-down]')?.focus();
      };
      return h(
        'li.adm-link',
        {},
        h('span.adm-link-n', { text: String(i + 1) }),
        f('title', 'Titre (ex. Izly)', 40),
        f('subtitle', 'Sous-titre (facultatif)', 80),
        f('url', 'https://…', 500),
        h(
          'span.adm-link-a',
          {},
          h('button.icon-btn', { type: 'button', disabled: i === 0, data: { up: '' }, attrs: { 'aria-label': `Monter ${l.title || 'ce raccourci'}` }, on: { click: () => mv(-1) } }, ic('arrowUp', 'ic ic--sm')),
          h('button.icon-btn', { type: 'button', disabled: i === links.length - 1, data: { down: '' }, attrs: { 'aria-label': `Descendre ${l.title || 'ce raccourci'}` }, on: { click: () => mv(1) } }, ic('arrowDown', 'ic ic--sm')),
          h('button.icon-btn', { type: 'button', attrs: { 'aria-label': `Retirer ${l.title || 'ce raccourci'}` }, on: { click: () => (links.splice(i, 1), renderLinks()) } }, icon('trash', 'ic ic--sm')),
        ),
      );
    }),
  );
  $('[data-acc-sub="links"]').textContent = `${links.length} ${links.length > 1 ? 'liens' : 'lien'} · barre du bas du tableau de bord`;
}

$('[data-adm-link-add]').addEventListener('click', () => {
  if (links.length >= 12) return toast('12 raccourcis au maximum.', 'alert');
  links.push({ title: '', subtitle: '', url: 'https://' });
  renderLinks();
  $$('.adm-link').at(-1)?.querySelector('input')?.focus();
});
$('[data-adm-links-save]').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  const out = linkOut(links);
  // Les mêmes règles que le serveur (content.go, SetLinks), dites sur le champ à corriger.
  const bad = out.findIndex((l) => !l.title || !/^https:\/\/[^\s/?#@]+(?:[/?#]\S*)?$/i.test(l.url));
  if (bad >= 0) {
    const name = out[bad].title ? 'url' : 'title';
    const field = $$('.adm-link')[bad]?.querySelector(`[data-link-field="${name}"]`);
    field?.setAttribute('aria-invalid', 'true');
    field?.focus();
    return toast(`Raccourci ${bad + 1} : ${name === 'title' ? 'donne-lui un titre' : 'son adresse doit commencer par https:// (ex. https://www.izly.fr/)'}.`, 'alert');
  }
  btn.disabled = true;
  try {
    content = await api('links', { links: out });
    links = (content.links ?? []).map((l) => ({ ...l }));
    renderLinks();
    toast('Raccourcis enregistrés : les étudiants les voient au prochain chargement', 'check');
  } catch (err) {
    toast(`Refusés : ${err.message}`, 'alert');
  } finally {
    btn.disabled = false;
  }
});

// ------------------------------------------------------------ contenu du Hub : ambiances de saison
// Chacune coupée, toujours visible, ou programmée chaque année entre deux dates (jour et mois, sans
// année : elle revient d'elle-même ; la page compare avec la date de l'appareil de l'étudiant,
// core/seasons.js). Aperçu : sur cet appareil seulement (préférence locale, rien n'est envoyé).

const AMBS = [
  {
    id: 'noel',
    title: 'Noël',
    from: '12-01',
    to: '12-31',
    art: 'M12 2.5v19M4.2 7l15.6 10M4.2 17L19.8 7M9.5 4l2.5 2.5L14.5 4M9.5 20l2.5-2.5 2.5 2.5',
    text: 'Neige qui tombe et se pose sur les bentos, que la souris ou le doigt chasse ; une guirlande et un brin de houx dans l’en-tête. Avec « mouvement réduit », seulement la neige posée.',
  },
  {
    id: 'nouvelan',
    title: 'Nouvel An',
    from: '01-01',
    to: '01-10',
    art: 'M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6zM18.5 14.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8zM5.5 15.5l.6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5-1.5-.6 1.5-.6z',
    text: 'L’année en or à côté du logo. À sa première visite pendant la période, chaque étudiant voit un feu d’artifice qui écrit l’année (une fois par an, tous appareils confondus) ; il peut le revoir depuis le menu de son compte. Avec « mouvement réduit », l’année en fondu, sans animation.',
  },
];
let seasons = {}; // toutes les ambiances, coupées comprises (api/admin/ambiance)
const previewing = (id) => prefs.get('ambiance-apercu') === id;
const dayLabel = (md) => {
  const [m, d] = md.split('-').map(Number);
  return `${d === 1 ? '1er' : d} ${MONTHS[m - 1]}`;
};
const pad2 = (n) => String(n).padStart(2, '0');

function artSvg(d) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}

function stateOf(se) {
  if (se?.mode === 'on') return { on: true, text: 'Visible par tout le monde, toute l’année' };
  if (se?.mode === 'auto') {
    const now = inSeason(se);
    return { on: now, text: `Chaque année, du ${dayLabel(se.from)} au ${dayLabel(se.to)} · ${now ? 'visible en ce moment' : 'pas en ce moment'}` };
  }
  return { on: false, text: 'Coupée' };
}

/** Jour et mois (sans année) : deux listes ; get() rend « MM-JJ ». */
function dayPicker(md, label) {
  const [m, d] = md.split('-').map(Number);
  const days = h('select.input.select', { attrs: { 'aria-label': `${label} : jour` } }, ...Array.from({ length: 31 }, (_, i) => h('option', { value: pad2(i + 1), text: String(i + 1) })));
  const months = h('select.input.select', { attrs: { 'aria-label': `${label} : mois` } }, ...MONTHS.map((name, i) => h('option', { value: pad2(i + 1), text: name })));
  days.value = pad2(d);
  months.value = pad2(m);
  return { el: h('span.adm-amb-day', {}, chev(days), chev(months)), get: () => `${months.value}-${days.value}` };
}

function ambCard(a) {
  const se = seasons[a.id] ?? { mode: 'off', from: a.from, to: a.to }; // dates proposées tant que rien n'est réglé
  const st = stateOf(se);
  const preview = h('button.btn.btn--sm', { type: 'button', text: previewing(a.id) ? 'Arrêter l’aperçu' : 'Aperçu sur cet appareil' });
  preview.addEventListener('click', () => {
    if (previewing(a.id)) {
      prefs.set('ambiance-apercu', null);
      return renderAmbiances();
    }
    prefs.set('ambiance-apercu', a.id);
    renderAmbiances();
    window.open('./', '_blank', 'noopener');
  });
  const mode = h(
    'select.input.select',
    { attrs: { 'aria-label': `Quand montrer l’ambiance ${a.title}` } },
    ...[['off', 'Coupée'], ['auto', 'Chaque année, à ses dates'], ['on', 'Toute l’année']].map(([value, text]) => h('option', { value, text })),
  );
  mode.value = se.mode;
  const from = dayPicker(se.from, 'Début');
  const to = dayPicker(se.to, 'Fin');
  const dates = h('span.adm-amb-dates', {}, 'du ', from.el, ' au ', to.el, ' inclus');
  const sync = () => (dates.hidden = mode.value !== 'auto');
  mode.addEventListener('change', sync);
  sync();
  const save = h('button.btn.btn--primary.btn--sm', { type: 'button', text: 'Enregistrer' });
  save.addEventListener('click', async () => {
    const body = { id: a.id, mode: mode.value, from: from.get(), to: to.get() };
    const ask =
      body.mode === 'on'
        ? `Montrer l’ambiance « ${a.title} » à tout le monde, toute l’année ? Aucune annonce.`
        : `Montrer l’ambiance « ${a.title} » à tout le monde chaque année, du ${dayLabel(body.from)} au ${dayLabel(body.to)} ? Aucune annonce.`;
    if (body.mode !== 'off' && !confirm(ask)) return;
    save.disabled = true;
    try {
      seasons = await api('ambiance', body);
      renderAmbiances();
      toast(body.mode === 'off' ? `${a.title} : coupée.` : `${a.title} : enregistrée. Les étudiants la voient à ses dates, au prochain chargement du Hub.`, 'check');
    } catch (err) {
      toast(`Refusé : ${err.message}`, 'alert');
    } finally {
      save.disabled = false;
    }
  });
  return h(
    'div.adm-amb-card',
    {},
    h(
      'div.adm-amb',
      {},
      h('div.adm-amb-art', { class: `adm-amb-art--${a.id}`, attrs: { 'aria-hidden': 'true' } }, artSvg(a.art)),
      h('div.adm-amb-t', {}, h('b', { text: a.title }), h('span', { text: a.text }), h('span.adm-amb-state', { class: st.on ? 'is-on' : '', text: st.text })),
      h('div.adm-amb-acts', {}, preview),
    ),
    h('div.adm-amb-plan', {}, h('label.adm-field', {}, h('small', { text: 'Quand' }), chev(mode)), dates, save),
  );
}

for (const ev of ['input', 'change']) $('[data-amb-list]')?.addEventListener(ev, () => (ambDirty = true));
function renderAmbiances() {
  ambDirty = false;
  $('[data-amb-list]').replaceChildren(...AMBS.map(ambCard));
  $('[data-acc-sub="amb"]').textContent = AMBS.map((a) => {
    const se = seasons[a.id];
    return `${a.title} : ${!se || se.mode === 'off' ? 'coupée' : se.mode === 'on' ? 'toute l’année' : `du ${dayLabel(se.from)} au ${dayLabel(se.to)}`}`;
  }).join(' · ');
}

const gradesAdmin = setupGradesAdmin({ api, getClasses: () => classes });
const bdeAdmin = setupBdeAdmin({ onSessionLost: lostSession });

// ------------------------------------------------------------ départ

go(true);

async function load() {
  const me = await api('me');
  $('[data-adm-user]').textContent = me.user;
  // Sur cet appareil, le Hub montrera « Accéder à l'administration » dans le menu de ce compte.
  if (me.user) prefs.set('admin-of', loginMark(me.user));
  career.counts();
  syncTodo();
  await feedback.load().catch((err) => toast(`Retours indisponibles : ${err.message}`, 'alert'));
  overview.load();
  [classes, content] = await Promise.all([fetch('api/classes', { cache: 'no-store' }).then((r) => r.json()), fetch('api/content', { cache: 'no-store' }).then((r) => r.json())]);
  links = (content.links ?? []).map((l) => ({ ...l }));
  renderClasses();
  renderLinks();
  seasons = await api('ambiance').catch(() => ({}));
  renderAmbiances();
  await gradesAdmin.load().catch((err) => toast(`Maquettes de notes indisponibles : ${err.message}`, 'alert'));
  bdeAdmin.load();
  pendingAcc?.scrollIntoView({ block: 'start' });
  pendingAcc = null;
}

load().catch((err) => toast(`Chargement impossible : ${err.message}`, 'alert'));
fetch('api/migration/status', { headers: { 'X-Hub-Admin': '1' }, cache: 'no-store' }).then((r) => r.ok && import('./migration/admin.js').then((m) => m.default(r))).catch(() => {}); // MIGRATION (temporaire) : voir internal/migration/RETRAIT.md
