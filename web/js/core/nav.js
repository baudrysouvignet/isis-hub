// Retour du navigateur (flèche, geste du téléphone) dans le Hub. Chaque « calque » ouvert (une fiche,
// une rubrique comme Stages ou le simulateur) ajoute une étape à l'historique : « Retour » ferme le
// calque du dessus au lieu de quitter le Hub. Fermé par son propre bouton, un calque retire son étape.
//
// Moodle garde sa navigation à lui (moodle-view.js) : ses étapes passent ici sans être touchées. Ce
// module doit être chargé avant lui (layout.js l'importe), pour entendre « Retour » en premier.

const stack = []; // calques ouverts, du plus ancien au plus récent : { id, close }
let skip = 0; // retours lancés par le Hub lui-même (calque fermé par son bouton)
let seq = 0;

/** Ouvre un calque : `close()` sera appelé si l'on revient en arrière. Rend son identifiant. */
export function openLayer(close, hash) {
  const id = `l${++seq}`;
  try {
    history.pushState({ hubLayer: id }, '', hash ?? location.href);
  } catch {
    return null;
  }
  stack.push({ id, close });
  return id;
}

/** Le calque se ferme de lui-même (bouton, Échap) : son étape quitte l'historique. */
export function closeLayer(id) {
  const i = stack.findIndex((l) => l.id === id);
  if (i < 0) return;
  const top = i === stack.length - 1;
  stack.splice(i, 1);
  if (!top) return; // un calque plus récent est encore ouvert : son étape reste devant
  skip++;
  history.back();
}

window.addEventListener('popstate', (e) => {
  if (skip) {
    skip--;
    e.stopImmediatePropagation(); // retour voulu par le Hub : personne d'autre n'a à réagir
    return;
  }
  const top = stack.at(-1);
  if (!top || e.state?.hubLayer === top.id) return; // pas un calque à nous (Moodle), ou une étape au-dessus de lui
  stack.pop();
  e.stopImmediatePropagation();
  top.close();
});
