// « Retour » dans le Hub (web/js/core/nav.js), sur un historique simulé qui se comporte comme celui
// de Chrome : history.back() part plus tard, et son point d'arrivée est compté depuis l'entrée où l'on
// était à l'appel. Avec ce comportement, un calque fermé puis un autre ouvert dans le même tour faisait
// quitter le Hub au « Retour » suivant (revue du 10/12, H1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const entries = [{ state: null, url: 'https://hub.test/' }];
let index = 0;
const listeners = [];
globalThis.window = { addEventListener: (type, fn) => type === 'popstate' && listeners.push(fn) };
globalThis.location = {
  get href() {
    return entries[index].url;
  },
};
globalThis.history = {
  get state() {
    return entries[index].state;
  },
  pushState(state, _title, url) {
    entries.splice(index + 1);
    entries.push({ state: structuredClone(state), url: new URL(url ?? entries[index].url, entries[index].url).href });
    index++;
  },
  replaceState(state, _title, url) {
    entries[index] = { state: structuredClone(state), url: url ? new URL(url, entries[index].url).href : entries[index].url };
  },
  go(delta) {
    const target = index + delta; // compté depuis l'entrée de l'appel, comme Chrome
    setTimeout(() => traverse(target), 1);
  },
  back() {
    this.go(-1);
  },
};
function traverse(target) {
  if (target < 0 || target >= entries.length || target === index) return;
  index = target;
  const e = { state: entries[index].state, stopImmediatePropagation() { this.stopped = true; } };
  for (const fn of listeners) {
    fn(e);
    if (e.stopped) break;
  }
}
const userBack = () => traverse(index - 1); // flèche du navigateur, geste du téléphone
const userForward = () => traverse(index + 1);
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 3));
};

const { openLayer, closeLayer, pushStep, popStep, replaceStep } = await import('../web/js/core/nav.js');

test('nav : un calque fermé puis un autre ouvert dans le même tour, « Retour » ne quitte plus le Hub', async () => {
  const base = index;
  const closed = [];
  const a = openLayer(() => closed.push('a'));
  await settle();
  closeLayer(a); // plein écran replié par « Changer de classe » : retour asynchrone
  const b = openLayer(() => closed.push('b')); // écran des classes : son étape attend l'arrivée du retour
  await settle();
  assert.equal(index, base + 1, 'une seule étape au-dessus de la page');
  assert.equal(history.state.hubLayer, b);
  userBack();
  await settle();
  assert.deepEqual(closed, ['b'], '« Retour » ferme l’écran des classes');
  assert.equal(index, base, 'et revient à la page, sans la quitter');
});

test('nav : un calque fermé sous un autre ne laisse pas d’étape morte (mail sous l’éditeur)', async () => {
  const base = index;
  const closed = [];
  const reader = openLayer(() => closed.push('lecteur'));
  const editor = openLayer(() => closed.push('éditeur'));
  await settle();
  assert.equal(index, base + 2);
  closeLayer(reader); // le lecteur se ferme par le code, l'éditeur reste
  await settle();
  assert.equal(index, base + 1, 'l’étape du lecteur a quitté l’historique');
  assert.equal(history.state.hubLayer, editor);
  userBack();
  await settle();
  assert.deepEqual(closed, ['éditeur'], 'le premier « Retour » ferme l’éditeur');
  assert.equal(index, base);
});

test('nav : « Retour » ferme le calque du dessus seulement', async () => {
  const base = index;
  const closed = [];
  const a = openLayer(() => closed.push('a'));
  openLayer(() => closed.push('b'));
  await settle();
  userBack();
  await settle();
  assert.deepEqual(closed, ['b']);
  assert.equal(history.state.hubLayer, a);
  userBack();
  await settle();
  assert.deepEqual(closed, ['b', 'a']);
  assert.equal(index, base);
});

test('nav : pages de la vue Moodle (pushStep, popStep, fermeture)', async () => {
  const base = index;
  const backs = [];
  const back = (st) => backs.push(st?.mc ?? 'page');
  pushStep('moodle', { mc: 'home' }, 'https://hub.test/#moodle', back);
  pushStep('moodle', { mc: 'course', id: 7 }, 'https://hub.test/#moodle/7', back);
  await settle();
  assert.equal(index, base + 2);
  assert.equal(location.href, 'https://hub.test/#moodle/7');
  popStep('moodle'); // bouton « ← » : retour à l'accueil Moodle, sans rappel
  await settle();
  assert.equal(history.state.mc, 'home');
  assert.deepEqual(backs, []);
  pushStep('moodle', { mc: 'course', id: 8 }, 'https://hub.test/#moodle/8', back);
  await settle();
  userBack(); // « Retour » du navigateur : la vue reçoit l'état d'arrivée
  await settle();
  assert.deepEqual(backs, ['home']);
  closeLayer('moodle'); // « Fermer »
  await settle();
  assert.equal(index, base);
  assert.equal(location.href, 'https://hub.test/');
});

test('nav : l’adresse changée pendant un retour va à la bonne entrée', async () => {
  const base = index;
  const a = openLayer(() => {});
  await settle();
  closeLayer(a);
  replaceStep('https://hub.test/#stages'); // « Connecte-toi pour voir les stages » : pas sur l'étape qui part
  await settle();
  assert.equal(index, base);
  assert.equal(entries[base].url, 'https://hub.test/#stages');
  replaceStep('https://hub.test/');
  await settle();
});

test('nav : « Suivant » vers un calque fermé ne le rouvre pas', async () => {
  const base = index;
  let opened = 0;
  openLayer(() => opened++);
  await settle();
  userBack();
  await settle();
  assert.equal(opened, 1);
  userForward(); // étape morte devant : on redescend
  await settle();
  assert.equal(index, base);
  assert.equal(opened, 1);
});

// Les autres points de la revue du 10/12, gardés dans le code tel qu'il est servi.
const src = (p) => readFileSync(new URL(`../web/${p}`, import.meta.url), 'utf8');

test('revue du 10/12 : déconnexion ailleurs, premiers pas, moteur de connexion, tuile Notes', () => {
  const main = src('js/main.js');
  // M1 : l'onglet qui reçoit l'avis oublie sa mémoire, sans réseau ni effacement de l'appareil.
  const elsewhere = main.slice(main.indexOf('function signedOutElsewhere()'), main.indexOf("addEventListener('storage'"));
  assert.ok(elsewhere.length > 200, 'signedOutElsewhere existe');
  for (const banned of ['casLogout', 'endServerSessions', 'vault.clear', 'forgetSync', 'forgetLocal', "prefs.set(", 'clearCache', 'jar.clear', 'await ']) {
    assert.ok(!elsewhere.includes(banned), `pas de ${banned} dans l'onglet passif`);
  }
  assert.match(elsewhere, /UD\.disconnect\(\{ wipeLocal: true, stored: false \}\)/);
  assert.match(elsewhere, /stages\?\.signedOut\(\{ here: true \}\)/);
  assert.match(main, /e\.key === 'hub\.logout-at' && e\.newValue && state\.signedIn && !loggingOut\) signedOutElsewhere\(\)/);
  assert.match(src('js/core/userdata.js'), /const persist = \(\) => !detached && vault\?\.saveUserData\(local\);/);
  assert.match(src('js/stages/app.js'), /if \(!here\) await api\.leave\(\)/);
  // L4 : la session accueillie est un numéro, une session perdue au démarrage n'empêche plus les premiers pas.
  assert.match(main, /if \(welcomedSeq === sessionSeq\) return;\s*welcomedSeq = sessionSeq;/);
  // L3 : un moteur de connexion qui ne démarre pas n'est pas annoncé comme une panne du CAS.
  assert.match(src('js/ui/login.js'), /error\.name === 'PortalUnreachable' && error\.code === 'engine'/);
  // L5 : sauvegarde en train de se brancher (« off » avec des clés) : « Récupération… », pas « injoignable ».
  assert.match(src('js/ui/notes.js'), /\['syncing', 'off'\]\.includes\(UD\.syncStatus\(\)\) \? 'loading' : 'error'/);
});
