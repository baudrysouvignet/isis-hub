// Retour du navigateur (flèche, geste du téléphone) dans le Hub. Chaque « calque » ouvert (une fiche,
// une rubrique comme Stages ou le simulateur) ajoute une étape à l'historique : « Retour » ferme le
// calque du dessus au lieu de quitter le Hub. Fermé par son propre bouton, un calque retire son étape.
// La vue Moodle pose une étape par page (accueil, cours) avec pushStep et reprend « Retour » elle-même.
//
// Le module tient deux listes : les étapes voulues (une par calque encore ouvert, dans l'ordre) et
// celles qui sont dans l'historique. Après chaque ouverture ou fermeture, l'historique est remis à
// l'image des étapes voulues : retour jusqu'à la dernière étape commune, puis les suivantes reposées.
// Ainsi :
// - history.back() est asynchrone : un calque fermé puis un autre ouvert dans la foulée (« Changer de
//   classe » depuis le plein écran, un cours ouvert depuis Mes notes…) poussait la nouvelle étape avant
//   l'arrivée du retour, qui partait de la mauvaise entrée, et le « Retour » suivant quittait le Hub.
//   Rien n'est plus écrit tant qu'un retour lancé par le Hub n'est pas arrivé ;
// - un calque fermé sous un autre (le mail sous l'éditeur) ne laisse pas d'étape morte : « Retour »
//   ferme toujours le calque du dessus, du premier coup.

const PAGE = Math.random().toString(36).slice(2); // étapes de ce chargement de la page (pas d'un précédent)
const want = []; // étapes des calques ouverts : { n, owner, state, url, back(state), dirty }
const have = []; // étapes présentes dans l'historique, au-dessus de l'entrée de la page
const base = { url: null, dirty: false }; // l'entrée de la page elle-même (son adresse peut changer)
let n = 0;
let seq = 0;
let waiting = 0; // retour lancé par le Hub, pas encore arrivé (minuterie de secours)

const stateOf = (s) => ({ ...s.state, hub: PAGE, hubStep: s.n });

function write(s) {
  try {
    if (s === base) history.replaceState(history.state, '', s.url);
    else history.replaceState(stateOf(s), '', s.url);
  } catch {}
  s.dirty = false;
}

/** Remet l'historique à l'image des étapes voulues. */
function sync() {
  if (waiting) return; // la suite quand le retour sera arrivé
  let p = 0;
  while (p < have.length && have[p] === want[p]) p++;
  if (have.length > p) {
    const k = have.length - p;
    have.length = p;
    try {
      history.go(-k);
    } catch {
      return;
    }
    // Secours : un retour qui n'arrive jamais (historique plus court que prévu) ne bloque pas tout.
    waiting = setTimeout(arrived, 1500);
    return;
  }
  for (;;) {
    const top = have.at(-1) ?? base;
    if (top.dirty) write(top);
    if (have.length === want.length) return;
    const s = want[have.length];
    s.url ??= location.href; // gardée : reposée telle quelle si un calque d'en dessous se ferme
    try {
      history.pushState(stateOf(s), '', s.url);
      s.dirty = false;
      have.push(s);
    } catch {
      want.splice(have.length, 1); // trop d'étapes d'affilée (Safari) : ce calque-ci s'en passe
    }
  }
}
function arrived() {
  clearTimeout(waiting);
  waiting = 0;
  sync();
}

/** Pose une étape pour `owner` ; back(état d'arrivée) est appelé si l'étudiant revient en arrière. */
export function pushStep(owner, state, url, back) {
  want.push({ n: ++n, owner, state, url, back, dirty: false });
  sync();
}

/** Ouvre un calque : `close()` sera appelé si l'on revient en arrière. Rend son identifiant. */
export function openLayer(close, url) {
  const id = `l${++seq}`;
  pushStep(id, { hubLayer: id }, url, close);
  return id;
}

/** Le calque (ou la vue) se ferme de lui-même (bouton, Échap, code) : ses étapes quittent l'historique. */
export function closeLayer(owner) {
  for (let i = want.length - 1; i >= 0; i--) if (want[i].owner === owner) want.splice(i, 1);
  sync();
}

/** La vue revient d'elle-même à sa page d'avant (bouton « ← » de Moodle) : sa dernière étape part. */
export function popStep(owner) {
  const i = want.findLastIndex((s) => s.owner === owner);
  if (i < 0) return false;
  want.splice(i, 1);
  sync();
  return true;
}

/** Change l'adresse (et l'état de la vue) de l'étape du dessus, ou de la page sans calque ouvert. */
export function replaceStep(url, state) {
  const s = want.at(-1) ?? base;
  s.url = url;
  if (state && s !== base) s.state = state;
  s.dirty = true;
  sync();
}

window.addEventListener('popstate', (e) => {
  e.stopImmediatePropagation(); // seul ce module répond à « Retour » (la vue Moodle passe par pushStep)
  if (waiting) return arrived(); // retour voulu par le Hub
  const at = e.state?.hub === PAGE ? e.state.hubStep : 0;
  const j = at ? have.findIndex((s) => s.n === at) : -1;
  if (at && j < 0) {
    // « Suivant » vers une étape déjà fermée : on redescend, rien ne se rouvre.
    have.push({});
    return sync();
  }
  // « Retour » de l'étudiant : les calques au-dessus de l'étape d'arrivée se ferment, du plus haut au
  // plus bas (tous retirés d'abord : un calque rouvert par l'un d'eux se pose au bon endroit).
  const left = have.splice(j + 1).reverse().filter((s) => want.includes(s));
  for (const s of left) want.splice(want.indexOf(s), 1);
  for (const s of left) s.back?.(e.state);
  sync();
});
