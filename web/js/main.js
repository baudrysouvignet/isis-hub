// ISIS Hub : démarrage et enchaînement des écrans (connexion → classe → tableau de bord).

import { $, $$, toast, lockScroll } from './core/dom.js';
import * as D from './core/dates.js';
import { prefs, dropObsolete, loginMark } from './core/store.js';
import { applyTheme, setTheme, themeOf, onThemeChange } from './core/theme.js';
import { openVault } from './net/vault.js';
import { initCache, clearCache } from './net/cache.js';
import { http, jar, ready } from './net/engine.js';
import { useTransport } from './net/http.js';
import { loadClasses, classOf, isComplete, choiceLabel } from './portals/classes.js';
import { casLogin, casLogout, hasCasSession, adminTicket } from './portals/cas.js';
import { forgetVisio } from './portals/bbb.js';
import * as moodle from './portals/moodle.js';
import * as mail from './portals/mail.js';
import { createMatcher } from './portals/match.js';
import { createLogin } from './ui/login.js';
import { setupInfinite } from './ui/infinite.js';
import { createLoginAlerts } from './core/loginalerts.js';
import * as MP from './core/mailprefs.js';
import { createPromo } from './ui/promo.js';
import { createSchedule } from './ui/schedule.js';
import { createBde } from './ui/bde.js';
import { createMails } from './ui/mails.js';
import { createMoodle } from './ui/moodle.js';
import { createMoodleView } from './ui/moodle-view.js';
import { createDeadlines } from './ui/deadlines.js';
import { setupMenus, setupBento, setupIcal, anyMenuOpen, closeMenus } from './ui/layout.js';
import { createComposer } from './ui/composer.js';
import { createCourseSheet } from './ui/course.js';
import { createCrousSheet, menus as crousMenus } from './ui/crous.js';
import { setupMailRules } from './ui/mailrules.js';
import { setupInstall } from './ui/install.js';
import { setupChangelog } from './ui/changelog.js';
import { seen, whenKnown, adoptLocal, forgetLocal } from './core/seen.js';
import { AMBIANCES, activeAmbiance, untilMidnight } from './core/seasons.js';
import { countVisit, countPage } from './core/stats.js';
import { watchUpdates } from './core/update.js';
import { initMailPrefs, resetMailPrefs } from './core/mailprefs.js';
import * as UD from './core/userdata.js';
import { isEval, loadSignals, onSignals, withdrawVotes } from './core/evals.js';
import { onMemosChange } from './core/memos.js';
import { accountKey, accountRoles, accountSecret } from './net/sync.js';
import { createNotes } from './ui/notes.js';
import { setupFeedback } from './ui/feedback.js';
import { fetchContent, renderLinks } from './ui/content.js';
import { setupTransparency, versionLabel } from './ui/transparency.js';
import { startTour, tourActive } from './ui/tour.js';
import { openLayer, closeLayer } from './core/nav.js';
import { createStages } from './stages/app.js';
import { createSalaires } from './salaires/app.js';
import { createModes } from './ui/modes.js';
import { createInsertion } from './ui/insertion.js';

// Thème (clair, sombre, ou comme l'appareil) : appliqué tout de suite, choisi dans le menu du compte.
applyTheme();
function paintThemeMenu() {
  for (const b of $$('[data-theme-set]')) b.setAttribute('aria-checked', String(b.dataset.themeSet === themeOf()));
}
paintThemeMenu();
onThemeChange(paintThemeMenu);
for (const b of $$('[data-theme-set]')) b.addEventListener('click', () => setTheme(b.dataset.themeSet));

if (window.top !== window.self) throw new Error('ISIS Hub refuse de s’afficher dans un cadre.');

const app = $('.app');
// Calque ouvert (mail, éditeur, notes…) ou messagerie en plein écran : la barre d'onglets et le crédit,
// effacés à l'écran (opacité 0), ne sont plus atteignables au clavier ni par un lecteur d'écran.
new MutationObserver(() => {
  const covered = app.classList.contains('has-overlay') || app.classList.contains('mail-expanded');
  for (const el of $$('.dock, .credit')) el.inert = covered;
}).observe(app, { attributes: true, attributeFilter: ['class'] });
useTransport(http);
dropObsolete(); // restes du TCG sur cet appareil (core/store.js)

await loadClasses();
const savedPromo = prefs.get('promo');
const savedChoice = prefs.get('choice', {}) ?? {};
const state = {
  // Une classe n'est retenue que si ses choix (groupe, parcours, langue) sont complets.
  promo: classOf(savedPromo) && isComplete(savedPromo, savedChoice) ? savedPromo : null,
  choice: savedChoice,
  signedIn: false,
  user: null, // { name, email, login } lu dans la messagerie, en mémoire seulement
  username: '',
  screen: 'boot',
};

const vault = await openVault();
jar.replace(await vault.load());
jar.onchange = () => vault.save(jar.toJSON());
state.signedIn = hasCasSession(jar);
// Plus de session CAS : les cookies qui restent (Moodle, messagerie, Alumni…) sont ceux du compte
// d'avant. Gardés, ils ouvriraient ses portails à la personne qui se connecte ensuite.
if (!state.signedIn) jar.clear();
// Cache des portails (Moodle par matière…), chiffré comme la session ; vide sans session.
initCache(state.signedIn ? await vault.loadCache() : {}, (entries) => vault.saveCache(entries));
// Données personnelles (notes, examens marqués, règles de mails) : chiffrées sur l'appareil, puis
// synchronisées dans la sauvegarde anonyme dès qu'un secret de connexion est connu. Les anciens
// emplacements (avant la sauvegarde) sont repris une fois puis effacés.
await UD.initUserData(vault, {
  evals: prefs.get('evals'),
  mail: await vault.loadMailPrefs(),
  profile: state.signedIn && state.promo ? { promo: state.promo, choice: state.choice } : null,
});
prefs.set('evals', null);
vault.forgetMailPrefs();
initMailPrefs();
connectSaved().catch(() => {});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  UD.refresh();
  refreshRoles(); // retour sur l'appli : au plus une fois par heure
});

const sameBits = (a, b) => Boolean(a && b) && a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Sauvegarde anonyme : son secret vient de la clé de compte, que le serveur ne donne qu'après avoir
 * fait valider un ticket CAS par l'université (feedback/vaultkey.go). Rien n'est tiré du mot de passe.
 */
/** Secret de la sauvegarde (tiré de la clé de compte) et preuve de création : { bits, c }. */
const fetchSecret = async () => {
  const { k, c, admin, bde: bdeRole, login } = await accountKey(await adminTicket());
  rememberRoles({ admin, bde: bdeRole, login });
  return { bits: await accountSecret(k), c };
};

/** Marque du compte connecté : celle gardée depuis la connexion (identifiant validé par l'université). */
const myMark = () => (state.signedIn ? prefs.get('account-mark', null) ?? (state.username ? loginMark(state.username) : null) : null);

/**
 * Rôles du compte (administration, BDE), dits par le serveur avec la clé de compte à la connexion,
 * puis redemandés à l'ouverture de la page : les entrées du menu apparaissent d'elles-mêmes.
 */
// Déclaré tôt : une session perdue ou des rôles appris pendant le chargement le touchent déjà.
let bde; // événements du BDE (emploi du temps) et Espace BDE
let rolesAt = 0; // dernière fois que les rôles ont été appris (ms)
// Page prête (fin de ce module) : avant, les menus n'existent pas encore ; enterDashboard les montre
// d'après les rôles déjà gardés.
let booted = false;
// Déconnecté depuis un autre onglet (signedOutElsewhere) : cet onglet ne réécrit plus l'appareil.
let detachedHere = false;
function rememberRoles({ admin, bde: bdeRole, login }) {
  rolesAt = Date.now();
  if (login) prefs.set('account-mark', loginMark(login));
  const mark = myMark();
  if (!mark) return;
  prefs.set('admin-of', admin ? mark : null);
  prefs.set('bde-of', bdeRole ? mark : null);
  if (!booted) return;
  syncAdminMenu();
  bde?.syncMenu();
}

/** Ouverture de la page : branche la sauvegarde avec le secret gardé sur l'appareil. */
async function connectSaved() {
  const saved = await vault.loadSync();
  // Connecté sans sauvegarde branchée : la clé de compte suffit, pas besoin du mot de passe.
  if (!saved) return state.signedIn ? startSync() : undefined;
  // Secret gardé avant la 4.0.0 (sans preuve de création) : connecté, la page la redemande avec la
  // clé de compte, sinon une sauvegarde disparue ne pourrait plus être recréée.
  if (saved.scheme === 3) return saved.c || !state.signedIn ? UD.connect(saved.bits, { create: saved.c }) : startSync({ sameAccount: true });
  // Secret d'avant la 3.1.2 : il dérivait du mot de passe, il est effacé tout de suite. Connecté au
  // CAS, la page prend le secret de la clé de compte et renvoie ses données (gardées sur l'appareil).
  vault.forgetSync();
  if (state.signedIn) return startSync({ sameAccount: true });
}

/**
 * Après une connexion : secret de la sauvegarde, puis lecture du serveur. Les données de l'appareil
 * ne sont reprises que si elles sont à ce compte (un autre étudiant connecté avant sur cet appareil
 * ne les voit pas fusionnées dans sa sauvegarde).
 */
async function startSync({ sameAccount = false } = {}) {
  try {
    const saved = await vault.loadSync();
    const { bits, c } = await fetchSecret();
    // Données d'un autre compte sur cet appareil : effacées, jamais fusionnées. Un secret d'avant la
    // 3.1.2 ne dit pas à qui il était : effacé aussi, sauf reprise sur place du même compte.
    const other = saved?.scheme === 3 ? !sameBits(saved.bits, bits) : Boolean(saved) && !sameAccount;
    if (other) UD.disconnect({ wipeLocal: true });
    await vault.saveSync(bits, c);
    await UD.connect(bits, { fresh: true, create: c });
  } catch {
    // sauvegarde injoignable : la tuile Notes le dit et propose de réessayer
  }
}

/**
 * Profil sauvegardé (classe, groupe, langue, parcours) : appliqué à la connexion, et quand un autre
 * appareil le change. Rend true si la classe affichée a changé.
 */
function applyProfile() {
  const p = UD.get('profile');
  if (!state.signedIn || !p || !classOf(p.promo) || !isComplete(p.promo, p.choice ?? {})) return false;
  const changed = p.promo !== state.promo || JSON.stringify(p.choice ?? {}) !== JSON.stringify(state.choice);
  state.promo = p.promo;
  state.choice = p.choice ?? {};
  prefs.set('promo', state.promo);
  prefs.set('choice', state.choice);
  return changed;
}
const saveProfile = () => state.signedIn && state.promo && UD.set('profile', { promo: state.promo, choice: state.choice });

// Le moteur TLS (1,4 Mo) se charge dès maintenant, pendant que l'écran s'affiche.
ready().catch(() => {});

// ------------------------------------------------------------------ écrans

function show(screen) {
  state.screen = screen;
  for (const el of $$('[data-screen]')) el.hidden = el.dataset.screen !== screen;
  app.dataset.page = screen;
  if (screen === 'login') {
    login.show();
    infinite.loginShown(); // connexion infinie : identifiant + passkey d'abord
  } else login.hide();
  // Écran de connexion ou des classes : jamais figé par une vue restée ouverte sur le tableau de bord
  // (l'éditeur, gardé pendant une reconnexion, ou une vue qui finit de se fermer). De retour au tableau
  // de bord, une vue encore ouverte refige la page derrière elle.
  lockScroll(screen === 'dash' && (app.classList.contains('has-overlay') || app.classList.contains('has-expanded')), screen !== 'dash');
  window.scrollTo(0, 0);
}

const matcher = createMatcher({ search: (q) => moodle.searchCourses(q), enabled: () => state.signedIn });

/** Après une connexion acceptée par le CAS (mot de passe tapé, ou connexion infinie). */
async function completeLogin(username, password) {
  // Session perdue puis autre compte : le brouillon de mail du compte d'avant est oublié.
  if (state.username && state.username.toLowerCase() !== username.toLowerCase()) composer?.reset();
  if (detachedHere) {
    // Déconnecté depuis un autre onglet (signedOutElsewhere) : cet onglet réécrit de nouveau l'appareil.
    detachedHere = false;
    jar.onchange = () => vault.save(jar.toJSON());
    initCache({}, (entries) => vault.saveCache(entries));
  }
  await vault.save(jar.toJSON());
  state.signedIn = true;
  state.username = username;
  // Marque du compte connecté (jamais l'identifiant) : après un rechargement de la page, la page ne
  // connaît plus l'identifiant tapé, mais sait encore quel compte est là (menus du compte).
  prefs.set('account-mark', loginMark(username));
  // Sauvegarde du serveur lue avant d'entrer : classe et notes suivent l'étudiant d'un appareil à l'autre.
  login.step('Récupération de tes données…');
  await Promise.race([startSync(), new Promise((r) => setTimeout(r, 15_000))]);
  const changed = applyProfile();
  if (!changed && state.promo) saveProfile(); // première connexion avec cette version : la classe part sur le serveur
  if (wantsAdmin) return openAdmin();
  if (!state.promo) {
    const user = await loadUser().catch(() => null);
    promo.show({ mode: 'first', current: guessPromo(), choice: state.choice, firstName: firstName(user?.name) });
    show('promo');
  } else enterDashboard(changed || !dashboardReady);
}

/**
 * Connexion infinie (ui/infinite.js) : identifiants rouverts par la passkey, sur un geste de
 * l'étudiant. Refusés par le CAS : le mot de passe a changé, la connexion infinie est effacée.
 */
async function unlockLogin(username, password) {
  vault.keepOnDevice();
  try {
    await casLogin(jar, username, password);
  } catch (err) {
    if (err.name === 'LoginRefused') {
      await infinite.passwordChanged();
      show('login');
      login.show('Ton mot de passe universitaire a changé : la connexion infinie a été effacée. Connecte-toi avec le nouveau, tu pourras la réactiver.');
    }
    throw err;
  }
  await completeLogin(username, password);
}

const infinite = await setupInfinite({ vault, onUnlock: unlockLogin, onShowLogin: () => show('login') });

// Moodle envoie une alerte « Nouvelle connexion » quand ISIS Hub s'y connecte : seule celle de CET
// appareil, dans la minute et demie, est mise à la corbeille (core/loginalerts.js). Réglable.
const loginAlerts = createLoginAlerts();
moodle.onLogin((at) => {
  if (!MP.loginAlertsOn()) return;
  loginAlerts.noteLogin(at);
  mails?.watchLoginAlerts();
});

const login = createLogin({
  async onSubmit(username, password) {
    // Session gardée sur l'appareil (chiffrée) jusqu'à sa fin côté université ou « Se déconnecter ».
    vault.keepOnDevice();
    await casLogin(jar, username, password);
    // Connexion infinie demandée (case cochée, clé créée et vérifiée) : chiffrée maintenant.
    await infinite.afterPasswordLogin(username, password);
    await completeLogin(username, password);
  },
  onSkip() {
    if (state.promo) enterDashboard();
    else {
      promo.show({ mode: 'guest', current: guessPromo(), choice: state.choice });
      show('promo');
    }
  },
});

const promo = createPromo({
  onChosen(chosen, choice) {
    const changed = chosen !== state.promo || JSON.stringify(choice) !== JSON.stringify(state.choice);
    state.promo = chosen;
    state.choice = choice;
    prefs.set('promo', chosen);
    prefs.set('choice', choice);
    saveProfile(); // connecté : la classe est sauvegardée pour tous ses appareils
    enterDashboard(changed);
  },
  // « Retour au tableau de bord » (changer de classe) : rien ne change. Seulement s'il y en a un.
  canCancel: () => Boolean(state.promo && dashboardReady),
  onCancel: () => enterDashboard(false),
});

// ------------------------------------------------------------- utilisateur

function firstName(name = '') {
  // BlueMind donne « Prénom NOM » ou « NOM Prénom » : on garde le mot qui n'est pas en capitales.
  const words = name.split(/\s+/).filter(Boolean);
  return words.find((w) => /\p{Ll}/u.test(w)) ?? words[0] ?? '';
}
const initials = (name = '') =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('') || '?';
// Rien de coché d'avance pour un nouveau venu : une classe sans option se validait sans rien toucher.
const guessPromo = () => state.promo ?? (classOf(savedPromo) ? savedPromo : null);

async function loadUser() {
  state.user ??= await mail.connect();
  return state.user;
}

function renderHeader() {
  app.dataset.auth = state.signedIn ? 'in' : 'out';
  const detail = state.promo ? choiceLabel(state.promo, state.choice) : '';
  $$('[data-class-chip]').forEach((el) => (el.textContent = state.promo ?? ''));
  $$('[data-class-label]').forEach((el) => (el.textContent = [state.promo, detail].filter(Boolean).join(' · ')));
  const name = state.user?.name || state.username || 'Mon compte';
  $('[data-user-name]').textContent = name;
  $('[data-user-id]').textContent = state.user?.email || state.username || 'connecté';
  $('[data-avatar]').textContent = initials(state.user?.name || state.username);
  $('[data-avatar-btn]').setAttribute('aria-label', `Compte de ${name}`);
}

// ------------------------------------------------------------ tableau de bord

let schedule;
let mails;
let courses;
let composer;
let courseSheet;
let notes;
let dashboardReady = false;
let install;
let changelog;
let bento;
let rendus;
let moodleView;
let stages;
let salaires;
let insertion; // onglet Insertion pro : volets Offres, Stages faits, Salaires
let modes;

// « #bde » : lien que l'administration donne à un compte du BDE. Comme « #admin », seul l'étudiant
// connecté qui l'ouvre envoie un ticket CAS ; l'Espace BDE ne s'ouvre qu'aux comptes du BDE.
let wantsBde = location.hash === '#bde';
if (wantsBde) history.replaceState(null, '', location.pathname + location.search);

function setupDashboard() {
  if (dashboardReady) return;
  dashboardReady = true;
  bde = createBde({
    getTicket: adminTicket,
    mark: () => myMark(),
    onChange: () => schedule?.relayout(),
    isSignedIn: () => state.signedIn, // sans compte : pas d'événements du BDE
  });
  schedule = createSchedule({
    app,
    matcher,
    bde,
    onOpen: (ev) => courseSheet.open(ev),
    onLunch: (day) => crousSheet.open(day),
    onData: () => {
      // Les séances à venir servent aussi à Moodle (cours mis en avant).
      if (state.signedIn) matcher.resolve(schedule.upcoming(new Date(), 21), () => courses.refresh());
      courses?.refresh();
    },
  });
  // Plus de bandeau « Ce soir » au-dessus de la grille : la ligne « BDE » sous la grille le remplace (schedule.js).
  bde.load();
  composer = createComposer({ app, onSessionLost: sessionLost, onDrafts: () => mails?.refreshDrafts() });
  mails = createMails({
    app,
    loginAlerts,
    onSessionLost: sessionLost,
    onLogin: openLogin,
    onReply: (kind, m, text) => composer.respond(kind, m, text),
    onDraft: (m) => composer.editDraft(m),
    onExpand: () => {
      countPage('mails');
      notes?.close();
      if (schedule.isExpanded()) schedule.collapse();
    },
  });
  notes = createNotes({
    app,
    isSignedIn: () => state.signedIn,
    onLogin: openLogin,
    onRetry: () => connectSaved().catch(() => {}),
    async getExams(codes) {
      // Année universitaire en cours (août → juillet) : les blocs ADE déjà lus sont réutilisés.
      const today = D.todayKey();
      const y = Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) < 8 ? 1 : 0);
      const events = await schedule.between(`${y}-08-25`, `${y + 1}-07-31`);
      const exams = {};
      const days = {}; // jours de cours de chaque matière : dates des semestres (voir semesterSpans)
      for (const ev of events) {
        const code = (ev.code || '').toUpperCase();
        if (!code || !codes.has(code)) continue;
        (days[code] ??= []).push(ev.day);
        if (ev.exam || isEval(ev)) (exams[code] ??= []).push(ev.day);
      }
      return { exams, days };
    },
    beforeOpen: () => {
      countPage('notes');
      mails.close();
      if (schedule.isExpanded()) schedule.collapse();
    },
  });
  courseSheet = createCourseSheet({
    notes,
    schedule,
    matcher,
    isSignedIn: () => state.signedIn,
    promo: () => state.promo,
    onWrite: ({ name, subject }) => composer.open({ subject, body: 'Bonjour,\n\n', focusRecipient: name }),
    onEvalChange: () => {
      schedule.rerender();
      notes.refreshExams();
    },
  });
  const crousSheet = createCrousSheet();
  // Menus du Resto U' : dès qu'ils sont connus, les blocs du midi indiquent s'il y a un menu.
  crousMenus().then((m) => m && schedule.rerender());
  // Page restée ouverte : menus relus toutes les 15 minutes, et au retour sur l'onglet (5 min au moins).
  let lastCrous = Date.now();
  const refreshCrous = () => {
    if (document.visibilityState !== 'visible') return;
    lastCrous = Date.now();
    crousMenus(true).then((m) => m && schedule.rerender());
  };
  setInterval(refreshCrous, 15 * 60_000);
  document.addEventListener('visibilitychange', () => Date.now() - lastCrous > 5 * 60_000 && refreshCrous());
  setupMailRules({ onRuleAdded: () => mails.applyRulesNow() });
  install = setupInstall();
  // Écran « nouvelle version » : où mène « Accéder » (launch.go.to dans core/changelog.js).
  const launchTargets = {
    moodle: () => moodleView?.openHome(null),
    stages: () => stages?.enter(),
    offres: () => stages?.offres.enter(),
    salaires: () => salaires?.enter(),
    security: () => transparency.open(),
    compose: () => composer?.open(),
    edt: () => $('.tile--edt')?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    dark: () => {
      setTheme('dark');
      toast('Mode sombre activé · menu du compte → Thème pour revenir à Auto', 'check');
    },
  };
  // Une version qui présente une fonction fermée pour ce compte (Stages ou simulateur pas encore
  // ouverts) attend : ni écran, ni ligne du journal à son sujet.
  const opened = { stages: () => Boolean(stages?.available()), salaires: () => Boolean(salaires?.available()) };
  changelog = setupChangelog({ onLaunch: (to) => launchTargets[to]?.(), canLaunch: (what) => opened[what]?.() ?? true });
  $$('[data-compose]').forEach((b) => b.addEventListener('click', () => composer.open()));
  moodleView = createMoodleView({
    app,
    schedule,
    matcher,
    notes,
    promo: () => state.promo,
    isSignedIn: () => state.signedIn,
    onSessionLost: sessionLost,
    onEnrolled: ({ name, at } = {}) => {
      courses.load();
      // Mail « Bienvenue sur <cours> » de cette inscription : mis à la corbeille en silence (core/loginalerts.js).
      if (name) {
        loginAlerts.noteEnrol(name, at);
        mails?.watchLoginAlerts();
      }
    },
    onWrite: ({ name, subject }) => composer.open({ subject, body: 'Bonjour,\n\n', focusRecipient: name }),
    beforeOpen: () => {
      mails.close();
      notes.close();
      if (schedule.isExpanded()) schedule.collapse();
    },
  });
  courses = createMoodle({ matcher, schedule, onSessionLost: sessionLost, onLogin: openLogin, onCourses: (list) => moodleView.setEnrolled(list), promo: () => state.promo });
  rendus = createDeadlines({ onSessionLost: sessionLost, onLogin: openLogin });
  // Rubriques de l'en-tête : Hub et Insertion pro (bascule).
  modes = createModes({ app });
  // Rubrique Stages : fermée tant que l'administration ne l'ouvre pas (tuile et onglet cachés).
  stages = createStages({
    app,
    modes,
    isSignedIn: () => state.signedIn,
    onLogin: () => openLogin(),
    getTicket: adminTicket,
    promo: () => state.promo,
    beforeOpen: closeViews, // messagerie plein écran comprise : la rubrique défile normalement
    onAvailable: () => (bento?.refresh(), insertion?.sync()),
    onOffers: () => insertion?.sync(),
    // Fréquentation de la rubrique, anonyme comme celle du Hub (jeton du jour, rien de consulté).
    onVisit: () => countPage('stages'),
  });
  // Simulateur de salaire : fermé tant que l'administration ne l'ouvre pas (bouton caché). Les
  // réponses des alumni restent sur le serveur ; la page ne reçoit que des groupes.
  salaires = createSalaires({
    app,
    modes,
    isSignedIn: () => state.signedIn,
    onLogin: () => openLogin(),
    getTicket: adminTicket,
    beforeOpen: closeViews, // messagerie plein écran comprise : la rubrique défile normalement
    onVisit: () => countPage('salaires'),
    onAvailable: () => insertion?.sync(),
  });
  insertion = createInsertion({ modes, stages, salaires });
  setupMenus();
  bento = setupBento();
  stages.checkStatus();
  salaires.checkStatus();
  setupAdminMenu();
  fetchContent().then((content) => {
    renderLinks(content);
    bento.refresh();
    setupSeasons(content?.seasons);
  });
  setupIcal(() => ({ promo: state.promo, choice: state.choice }));
  $$('[data-login-open]').forEach((b) => b.addEventListener('click', openLogin));
  $$('[data-change-class]').forEach((b) =>
    b.addEventListener('click', () => {
      closeViews(); // plein écran, Mes notes, Moodle, messagerie : la page des classes défile normalement
      promo.show({ mode: 'change', current: state.promo, choice: state.choice });
      show('promo');
      backToDash(); // « Retour » : le tableau de bord, sans rien changer
    }),
  );
  $$('[data-logout]').forEach((b) => b.addEventListener('click', () => logout()));
  $$('[data-start-tour]').forEach((b) => b.addEventListener('click', () => startTour(app)));
}

// Ambiance de saison : celle du jour d'après les dates choisies par l'administration
// (core/seasons.js), ou l'aperçu demandé sur cet appareil depuis l'administration. Rien n'est chargé
// hors saison. Revue à minuit (le Hub ouvert le 31 décembre passe à 0 h du décor de Noël au Nouvel
// An, feu d'artifice compris) et au retour sur l'onglet.
let seasonsReady = false;
function setupSeasons(seasons) {
  if (seasonsReady) return;
  seasonsReady = true;
  let current = null; // { id, api }
  const wanted = () => {
    const preview = prefs.get('ambiance-apercu');
    const live = activeAmbiance(seasons);
    if (AMBIANCES.includes(preview)) return { id: preview, preview: preview !== live };
    return live ? { id: live, preview: false } : null;
  };
  async function apply() {
    const want = wanted();
    if ((want?.id ?? null) === (current?.id ?? null)) return;
    current?.api?.stop();
    current = want && { id: want.id, api: null };
    if (!want) return;
    const m = await import('./ui/ambiance.js').catch(() => null);
    if (!m || current?.id !== want.id) return;
    current.api = m.startAmbiance({
      app: $('.app'),
      kind: want.id,
      preview: want.preview,
      signedIn: () => state.signedIn,
      onStopPreview: () => {
        prefs.set('ambiance-apercu', null);
        current = null;
        setTimeout(apply); // après l'arrêt de l'aperçu : l'ambiance du jour, s'il y en a une
      },
    });
  }
  let timer = 0;
  const atMidnight = () => {
    clearTimeout(timer);
    timer = setTimeout(() => (apply(), atMidnight()), Math.min(untilMidnight() + 1000, 6 * 3_600_000));
  };
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && (apply(), atMidnight()));
  apply();
  atMidnight();
}

// Feu d'artifice du Nouvel An en cours (ui/newyear.js) : la visite guidée et les nouveautés attendent.
const afterShow = () =>
  new Promise((resolve) => {
    const check = () => (document.querySelector('.ny-show') ? setTimeout(check, 400) : resolve());
    check();
  });

// Premiers pas, une fois par connexion : visite guidée et installation (une seule fois par
// étudiant, tous appareils confondus), sinon « Quoi de neuf ? » après une mise à jour. On attend
// d'avoir lu la sauvegarde : un nouvel appareil ne doit pas tout reproposer.
// Session en cours (augmente à chaque déconnexion ou session perdue) : les premiers pas d'une
// session finie ne s'affichent pas par-dessus la suivante, ni en mode sans compte.
let sessionSeq = 0;
// Session déjà accueillie. Un numéro plutôt qu'un oui/non : une session perdue pendant l'attente
// (au démarrage) laissait « déjà accueilli », et la reconnexion n'avait plus ni visite, ni nouveautés.
let welcomedSeq = -1;
async function welcome() {
  if (welcomedSeq === sessionSeq) return;
  welcomedSeq = sessionSeq;
  const seq = sessionSeq;
  const alive = () => seq === sessionSeq && state.signedIn;
  const here = () => alive() && state.screen === 'dash';
  await whenKnown(true);
  if (!here()) return void (seq === sessionSeq && (welcomedSeq = -1));
  adoptLocal();
  const newcomer = !seen('tour');
  await afterShow();
  if (newcomer) setTimeout(() => !document.querySelector('dialog[open]') && here() && startTour(app), 600);
  // Une version qui présente Stages ou le simulateur attend de savoir s'ils sont ouverts.
  await Promise.all([stages?.whenReady(), salaires?.whenReady()]);
  await afterShow();
  if (!alive()) return;
  // Après la visite guidée : installer l'application sur le téléphone. Des nouveautés à présenter
  // passent d'abord ; l'invitation attend alors la visite suivante (pas trois fenêtres d'affilée).
  if (!changelog.maybeShow({ newcomer, still: alive })) install.maybeOffer(alive);
}

/**
 * Rôles redemandés à l'ouverture de la page, et au retour sur l'appli au plus une fois par heure : un
 * compte ajouté au BDE après sa connexion voit « Espace BDE » dans son menu sans se reconnecter ni
 * ouvrir de lien (impossible dans l'appli de l'écran d'accueil). Même preuve qu'à la connexion (ticket
 * de l'université) ; le serveur ne rend que les rôles, sans clé, et ne garde rien.
 */
const ROLES_EVERY = 60 * 60_000;
function refreshRoles() {
  if (!state.signedIn || Date.now() - rolesAt < ROLES_EVERY) return;
  rolesAt = Date.now();
  adminTicket()
    .then(accountRoles)
    .then(rememberRoles)
    .catch(() => (rolesAt = Date.now() - ROLES_EVERY + 10 * 60_000)); // session CAS perdue, réseau : dans 10 min
}

async function enterDashboard(promoChanged = true) {
  if (dashLayer) {
    const id = dashLayer;
    dashLayer = null;
    closeLayer(id); // revenu par un bouton : l'étape de « Retour » quitte l'historique
  }
  setupDashboard();
  renderHeader();
  show('dash');
  requestAnimationFrame(() => bento.syncDock()); // onglet du bas : la tuile en haut de l'écran
  setTimeout(() => bento.syncDock(), 300);
  countVisit({ signedIn: state.signedIn, promo: state.promo });
  loadSignals(state.promo, { force: promoChanged }); // examens signalés par la classe
  if (promoChanged || !schedule.started) {
    schedule.started = true;
    schedule.start(state.promo, state.choice);
    notes.load(state.promo, state.choice);
  }
  notes.refresh();
  if (state.signedIn) {
    loadUser()
      .then(renderHeader)
      .catch(() => {});
    mails.load();
    courses.load();
    rendus.load();
    welcome();
  } else {
    mails.showSignedOut(false);
    courses.showSignedOut(false);
    rendus.showSignedOut(false);
  }
  // Rubrique Stages et simulateur : « #stages » ou « #salaires » (retour après connexion) les ouvre.
  if (promoChanged) stages.refresh();
  if (state.signedIn) stages.signedIn();
  if (location.hash === '#stages' && state.signedIn && stages.available()) stages.enter();
  if (location.hash === '#offres' && state.signedIn && stages.available()) stages.offres.enter();
  salaires.handleHash();
  syncAdminMenu();
  bde.syncMenu();
  bde.refresh(); // connecté : les événements du BDE apparaissent dans l'emploi du temps
  refreshRoles();
  if (wantsBde && state.signedIn) {
    wantsBde = false;
    bde.openSpace();
  } else if (wantsBde) openLogin(); // le compte du BDE se connecte d'abord, puis l'Espace s'ouvre
}

function openLogin() {
  const fromDash = state.screen === 'dash';
  closeViews();
  show('login');
  if (fromDash) backToDash(); // « Retour » : l'emploi du temps sans compte, comme avant
}

/**
 * Avant un autre écran (connexion, classes, déconnexion) : ce qui recouvre le tableau de bord se ferme
 * (menus, mail ouvert, messagerie plein écran, Mes notes, Moodle, emploi du temps plein écran). Leurs
 * étapes d'historique partent avant celle du nouvel écran (core/nav.js). L'éditeur, lui, reste ouvert :
 * « Se connecter » le retrouve tel quel après une session perdue (composer.js, keepOnLostSession).
 */
function closeViews() {
  closeMenus();
  if (!dashboardReady) return;
  mails.closeAll();
  notes.close();
  moodleView.close();
  if (schedule.isExpanded()) schedule.collapse();
}

/**
 * Écran de connexion ou de classe ouvert depuis le tableau de bord : « Retour » (navigateur,
 * geste du téléphone) y ramène au lieu de quitter le Hub (core/nav.js). Revenir au tableau de bord
 * par un bouton retire cette étape de l'historique (enterDashboard).
 */
let dashLayer = null;
function backToDash() {
  if (dashLayer) return;
  dashLayer = openLayer(() => {
    dashLayer = null;
    if (state.promo && state.screen !== 'dash') enterDashboard(false);
  });
}

/** Un portail n'accepte plus la session : on repasse en mode déconnecté, sans rien perdre d'autre. */
let lostOnce = false;
/**
 * Sessions que le serveur du Hub a ouvertes pour cet appareil : administration (8 h), Stages et
 * simulateur (30 jours). Fermées à la déconnexion comme à la perte de la session : sur un poste
 * partagé, la personne suivante n'hérite d'aucune.
 */
function endServerSessions() {
  const admin = fetch('api/admin/logout', { method: 'POST', headers: { 'X-Hub-Admin': '1' }, credentials: 'same-origin', cache: 'no-store' }).catch(() => {});
  // Espace BDE : sa session (cookie) ne survit pas à la déconnexion (ordinateur partagé).
  const bdeLeave = fetch('api/bde/leave', { method: 'POST', headers: { 'X-Hub-Bde': '1' }, credentials: 'same-origin', cache: 'no-store' }).catch(() => {});
  return Promise.all([admin, bdeLeave, stages?.signedOut(), salaires?.signedOut()]);
}

function sessionLost() {
  if (lostOnce) return;
  lostOnce = true;
  sessionSeq++;
  state.signedIn = false;
  state.user = null;
  bde?.refresh(); // plus connecté : plus d'événements du BDE
  endServerSessions(); // pas connecté : ni administration, ni stages, ni simulateur
  jar.clear();
  vault.clear();
  clearCache();
  moodle.reset();
  moodleView?.reset();
  mail.reset();
  forgetVisio();
  matcher.clear();
  schedule.rerender();
  renderHeader();
  mails.showSignedOut(true);
  courses.showSignedOut(true);
  rendus.showSignedOut(true);
  notes?.refresh(); // les notes demandent d'être connecté
  // Connexion infinie : reprise sur place (identifiant + passkey), sans passer par l'écran de connexion.
  if (!infinite.offerResume()) toast('Ta session universitaire a expiré : reconnecte-toi pour retrouver mails et Moodle.');
  setTimeout(() => (lostOnce = false), 2000);
}

let loggingOut = false;
async function logout() {
  if (loggingOut) return;
  loggingOut = true;
  sessionSeq++;
  // Les autres onglets ouverts du Hub se déconnectent aussi (seule une heure passe, rien du compte).
  prefs.set('logout-at', Date.now());
  closeViews();
  // Portail ou serveur qui ne répond pas : la déconnexion ne l'attend pas plus de quelques secondes
  // (sinon « Se déconnecter » semblait ne rien faire pendant une minute).
  const atMost = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms))]);
  const slow = setTimeout(() => toast('Déconnexion en cours…', 'lock'), 700); // réseau lent : on le dit
  // Dernières modifications (une note, une étiquette…) envoyées à la sauvegarde avant de la débrancher.
  await atMost(UD.flush(), 4000);
  try {
    await atMost(casLogout(jar), 4000);
  } catch {
    // le CAS injoignable n'empêche pas d'oublier la session ici
  }
  jar.clear();
  vault.clear();
  // Connexion infinie gardée si elle est active : au retour, l'identifiant et la passkey suffisent.
  // Elle s'efface par « Désactiver » (menu du compte, écran de connexion) ou « Supprimer mes données ».
  // Se déconnecter efface de cet appareil les données personnelles (notes, règles, examens marqués)
  // et le secret de la sauvegarde ; la sauvegarde chiffrée reste, retrouvée à la prochaine connexion.
  UD.disconnect({ wipeLocal: true });
  vault.forgetSync();
  forgetLocal();
  prefs.set('feedback', null); // « Mes propositions » : rien ne reste pour la personne suivante
  composer?.reset(); // brouillon, destinataires et pièces jointes oubliés sans demander
  await atMost(endServerSessions(), 4000); // administration, Stages et simulateur : sessions fermées, pages vidées
  resetMailPrefs();
  notes?.load(state.promo, state.choice);
  clearCache();
  moodle.reset();
  moodleView?.reset();
  mail.reset();
  forgetVisio();
  matcher.clear();
  schedule?.rerender();
  state.signedIn = false;
  state.user = null;
  state.username = '';
  prefs.set('account-mark', null);
  rolesAt = 0;
  bde?.refresh(); // déconnecté : l'emploi du temps sans les événements du BDE
  renderHeader();
  mails.showSignedOut(false);
  courses.showSignedOut(false);
  rendus.showSignedOut(false);
  notes?.refresh();
  login.reset(); // identifiant du compte d'avant effacé du formulaire (poste partagé)
  clearTimeout(slow);
  if (!$('[data-toast]').hidden && $('[data-toast]').textContent === 'Déconnexion en cours…') $('[data-toast]').hidden = true;
  closeViews(); // ouverte pendant l'attente : fermée aussi
  show('login');
  loggingOut = false;
}

/**
 * « Se déconnecter » touché dans un autre onglet de cet appareil. Cet onglet-là ferme les sessions
 * (CAS, administration, BDE, Stages, simulateur) et efface l'appareil. Ici, seulement ce que cet
 * onglet garde en mémoire, tout de suite, sans réseau ni effacement : refaire toute la déconnexion,
 * parfois une minute plus tard dans un onglet en arrière-plan, pouvait effacer la session et la
 * sauvegarde de l'étudiant suivant, reconnecté entre-temps dans l'autre onglet (poste partagé).
 */
function signedOutElsewhere() {
  sessionSeq++;
  state.signedIn = false;
  state.user = null;
  state.username = '';
  rolesAt = 0;
  // D'abord, plus rien n'est écrit sur l'appareil depuis cet onglet jusqu'à sa prochaine connexion :
  // session (un cookie d'ADE la réécrivait), réponses des portails, données personnelles (fermer
  // Moodle sur un cours le marque « vu »). L'autre onglet les a effacées ; l'étudiant suivant, peut-être
  // déjà reconnecté, y a peut-être écrit les siennes.
  detachedHere = true;
  jar.onchange = () => {};
  jar.replace([]); // cookies oubliés dans cet onglet seulement
  initCache({}, () => {});
  UD.disconnect({ wipeLocal: true, stored: false });
  closeViews();
  composer?.reset(); // brouillon oublié, comme dans l'onglet d'origine
  stages?.signedOut({ here: true }); // rubrique quittée, données en mémoire oubliées
  if (salaires?.isOpen()) modes.set('hub');
  resetMailPrefs();
  notes?.load(state.promo, state.choice);
  moodle.reset();
  moodleView?.reset();
  mail.reset();
  forgetVisio();
  matcher.clear();
  schedule?.rerender();
  bde?.refresh();
  renderHeader();
  syncAdminMenu();
  bde?.syncMenu();
  if (dashboardReady) {
    mails.showSignedOut(false);
    courses.showSignedOut(false);
    rendus.showSignedOut(false);
  }
  notes?.refresh();
  login.reset();
  show('login');
  toast('Déconnecté dans un autre onglet du Hub.', 'lock');
}

// « Se déconnecter » dans un autre onglet : sur un poste partagé, un onglet resté ouvert gardait
// sinon mails et Moodle lisibles (session en mémoire) et pouvait réécrire tes données sur l'appareil.
addEventListener('storage', (e) => {
  if (e.key === 'hub.logout-at' && e.newValue && state.signedIn && !loggingOut) signedOutElsewhere();
});

// ------------------------------------------------------------ Transparence

const transparency = setupTransparency({ sessionPlace: () => vault.place, syncId: UD.syncId });

// « Supprimer mes données sauvegardées » (Sécurité) : appareil et sauvegarde anonyme. Le serveur
// garde une pierre tombale sans donnée : les autres appareils effacent leur copie à leur tour.
$$('[data-erase-data]').forEach((b) =>
  b.addEventListener('click', async () => {
    if (b.disabled) return;
    // Sans sauvegarde branchée (pas connecté), le serveur n'est pas touché : on le dit avant, et après.
    const everywhere = UD.isConnected();
    const what = 'notes et moyennes saisies, notes de cours, examens marqués, étiquettes et règles de mails, rendus masqués, « J’ai postulé », et la connexion infinie de cet appareil';
    const ask = everywhere
      ? `Effacer tes données enregistrées dans ISIS Hub (${what}), sur cet appareil, dans ta sauvegarde et sur tes autres appareils ? C’est définitif.`
      : state.signedIn
        ? `Ta sauvegarde n’est pas branchée sur cet appareil (déjà effacée, ou injoignable) : seules les données gardées ici seront effacées (${what}). Continuer ?`
        : `Tu n’es pas connecté : seules les données gardées sur cet appareil seront effacées (${what}). Ta sauvegarde reste sur le serveur : connecte-toi pour l’effacer aussi. Continuer ?`;
    if (!confirm(ask)) return;
    b.disabled = true; // un double clic ne relance pas l'effacement
    try {
      await withdrawVotes(state.promo); // votes anonymes des séances à venir retirés aussi
      await UD.eraseEverywhere();
      await infinite.disable();
      vault.forgetSync();
      notes?.load(state.promo, state.choice);
      schedule?.rerender();
      toast(
        everywhere ? 'Tes données ont été effacées, ici et dans ta sauvegarde.' : state.signedIn ? 'Données de cet appareil effacées.' : 'Données de cet appareil effacées. Ta sauvegarde, elle, reste : connecte-toi pour l’effacer.',
        'check',
      );
    } catch (err) {
      toast(`Effacement impossible : ${err.message}`, 'alert');
    } finally {
      b.disabled = false;
    }
  }),
);
// « Une idée ? » : toujours anonyme, rien qui désigne l'étudiant (ui/feedback.js).
let versionText = '';
setupFeedback({ version: () => versionText });
$$('[data-open-transparence]').forEach((b) => b.addEventListener('click', () => transparency.open()));
versionLabel().then((label) => (versionText = label));
// Échap ferme le calque le plus haut.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (anyMenuOpen()) return closeMenus();
  if (document.querySelector('dialog[open]') || tourActive()) return; // géré par « cancel » du dialog
  if (composer?.isOpen()) return; // géré par le compositeur
  if (stages?.isOpen() && !document.activeElement?.closest?.('details.stg-f')) return stages.escape();
  if (stages?.offres.isOpen() && !document.activeElement?.closest?.('details.stg-f')) return stages.offres.escape();
  if (salaires?.isOpen()) return salaires.escape(); // « Comment c'est calculé » ouvert et choisi : il se replie d'abord
  if (moodleView?.isOpen()) return moodleView.close();
  if (mails?.isOpen()) return mails.close();
  if (notes?.isOpen()) return notes.close();
  if (schedule?.isExpanded()) schedule.collapse();
});

// Examens signalés par la classe : relus au retour sur l'onglet (au plus toutes les 2 minutes).
onSignals(() => schedule?.rerender());
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.screen === 'dash') loadSignals(state.promo);
});

// Note de cours écrite ou effacée (ici ou sur un autre appareil) : le repère 📝 suit.
onMemosChange(() => schedule?.rerender());

// Classe changée sur un autre appareil (ou retrouvée dans la sauvegarde) : appliquée ici aussi.
UD.onUserData((touched) => {
  if (!touched.includes('profile') || !applyProfile()) return;
  renderHeader();
  if (state.screen === 'dash') enterDashboard(true);
});

// Nouvelle version publiée : rechargée au retour sur l'onglet si rien n'est en cours, sinon proposée.
watchUpdates({
  busy: () =>
    Boolean(
      composer?.isOpen() ||
        mails?.isOpen() ||
        notes?.isOpen() ||
        moodleView?.isOpen() ||
        document.querySelector('dialog[open]') ||
        tourActive() ||
        (state.screen === 'login' && [...document.querySelectorAll('[data-screen="login"] input')].some((i) => i.value)),
    ),
});

window.addEventListener('unhandledrejection', (e) => {
  console.warn(e.reason);
});

// ------------------------------------------------------------ administration

// « /admin » sans session renvoie ici avec « #admin ». Seul l'étudiant connecté qui l'a demandé
// envoie au serveur un ticket CAS (pour l'ENT) ; le serveur le fait valider par l'université et
// n'ouvre l'administration qu'aux identifiants de ADMIN_USERS. Pour tous les autres, rien ne se
// passe : la page d'administration n'existe pas.
let wantsAdmin = location.hash === '#admin';
if (wantsAdmin) history.replaceState(null, '', location.pathname + location.search);

/** Session d'administration (cookie) à partir d'un ticket CAS ; refusée hors ADMIN_USERS. */
async function openAdminSession() {
  const ticket = await adminTicket();
  const res = await fetch('api/admin/cas', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Hub-Admin': '1' },
    body: JSON.stringify({ ticket }),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (!res.ok) {
    // 403 : refusée (hors ADMIN_USERS) ; 429, 503 : trop d'essais, CAS occupé, à réessayer.
    const data = await res.json().catch(() => ({}));
    throw Object.assign(new Error(data.error || 'Session d’administration refusée.'), { status: res.status });
  }
}

// Menu du compte : « Accéder à l'administration », pour les seuls identifiants de l'administration.
// La page ne connaît pas la liste ADMIN_USERS et ne demande rien au serveur pour le savoir : l'entrée
// se montre si ce compte a déjà ouvert l'administration sur cet appareil (admin.js s'en souvient).
const adminOf = () => prefs.get('admin-of', null);
function syncAdminMenu() {
  const me = state.signedIn ? (state.username || '').toLowerCase() : '';
  if (me && adminOf() === me) prefs.set('admin-of', loginMark(me)); // gardé en clair avant la 4.2 : remplacé
  const mark = myMark();
  const item = $('[data-open-admin]');
  if (item) item.hidden = !mark || adminOf() !== mark;
}
function setupAdminMenu() {
  $('[data-open-admin]')?.addEventListener('click', async (e) => {
    e.preventDefault();
    closeMenus();
    try {
      await openAdminSession();
      location.assign('admin');
    } catch (err) {
      // Seul un refus oublie l'entrée du menu ; trop d'essais ou CAS occupé : à réessayer.
      if (err.status !== 403) return toast(`Administration indisponible pour l’instant : ${err.message}`, 'alert');
      prefs.set('admin-of', null);
      syncAdminMenu();
      toast('Administration refusée pour ce compte.', 'lock');
    }
  });
}

async function openAdmin() {
  wantsAdmin = false;
  try {
    await openAdminSession();
    if (state.username) prefs.set('admin-of', loginMark(state.username));
    return location.assign('admin');
  } catch (err) {
    // Refusé (403) ou ticket indisponible : on reste sur l'accueil, sans message. Trop d'essais ou CAS
    // occupé : l'administrateur le sait (rien n'y dit qui est administrateur).
    if (err.status === 429 || err.status === 503) toast(`Administration indisponible pour l’instant : ${err.message}`, 'alert');
  }
  if (state.promo) enterDashboard();
  else {
    promo.show({ mode: state.signedIn ? 'first' : 'guest', current: guessPromo(), choice: state.choice });
    show('promo');
  }
}

// ------------------------------------------------------------------ départ

if (wantsAdmin && state.signedIn) openAdmin();
else if (wantsAdmin) show('login'); // l'administrateur se connecte d'abord, puis la suite se fait seule
else if (!state.signedIn && infinite.enabled()) show('login'); // connexion infinie : un geste pour reprendre
else if (state.signedIn && !state.promo) {
  promo.show({ mode: 'first', current: guessPromo(), choice: state.choice });
  show('promo');
} else if (state.promo) enterDashboard();
else if (classOf(savedPromo)) {
  // Classe connue mais choix incomplets (nouvelle option, nouvelle année) : on les redemande.
  promo.show({ mode: 'change', current: savedPromo, choice: savedChoice });
  show('promo');
}
else show('login');
booted = true;
