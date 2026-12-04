// Lecteur PDF du Hub (web/js/ui/pdfview.js et ses styles dans web/assets/app.css).
//
// De la 3.3.0 à la 4.0.0, les pages étaient rangées dans une grille de hauteur fixe : ses lignes se
// tassaient pour tenir dans la hauteur du lecteur, et chaque page recouvrait le bas de la
// précédente (un PDF de 4 pages paysage n'en montrait que le haut). La mise en page ne se teste pas
// sans navigateur : ce fichier garde la règle qui l'évite, et le calcul de la taille des dessins.
// Le banc d'essai en navigateur (mesure de chaque page, bas de page compris) a été passé sur
// Chromium (ordinateur et téléphone) et Safari.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

globalThis.matchMedia ??= () => ({ matches: false }); // core/dom.js le lit au chargement (navigateur)
const { pageScale, needsRedraw } = await import('../web/js/ui/pdfview.js');

const CSS = readFileSync(new URL('../web/assets/app.css', import.meta.url), 'utf8');

/** Déclarations d'une règle CSS (sélecteur exact), sans les commentaires. */
function rule(selector) {
  const css = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
  const at = css.split('}').find((block) => block.split('{')[0].trim() === selector);
  assert.ok(at, `règle ${selector} introuvable dans app.css`);
  return at.split('{')[1];
}

test('PDF : les pages se suivent en flux normal, sans se recouvrir', () => {
  const box = rule('.att-pdfv');
  // Une grille ou une flexbox de hauteur fixe tasse ses lignes : les pages se recouvrent.
  assert.match(box, /display:\s*block/, '.att-pdfv doit rester display: block');
  assert.doesNotMatch(box, /display:\s*(inline-)?(grid|flex)/);
  assert.match(box, /overflow:\s*auto/, 'le lecteur défile');
  assert.match(box, /height:\s*72vh;[^}]*height:\s*72dvh/, 'hauteur en vh pour les navigateurs sans dvh');
  const page = rule('.att-page');
  assert.match(page, /aspect-ratio:/, 'chaque page garde sa hauteur avant d’être dessinée');
  assert.match(page, /width:\s*100%/);
  assert.doesNotMatch(page, /position:\s*absolute/);
  assert.match(rule('.att-page + .att-page'), /margin-top:/, 'un espace entre deux pages');
  assert.match(rule('.att-page canvas'), /width:\s*100%/);
});

test('PDF : chaque page est dessinée à la largeur affichée, nette et sans déborder', () => {
  const a4 = { width: 595, height: 842 };
  const paysage = { width: 842, height: 595 };
  // À la largeur affichée, ×2 sur un écran haute densité, jamais plus.
  assert.equal(pageScale(a4, 595, 1), 1);
  assert.equal(pageScale(paysage, 421, 2), 1);
  assert.equal(pageScale(a4, 595, 3), 2, 'au-delà de ×2, la mémoire de l’iPhone ne suit plus');
  for (const bad of [0, -1, NaN, undefined]) assert.equal(pageScale(a4, 595, bad), 1);
  // Une affiche A0 sur un grand écran : plafonnée à 12 millions de pixels.
  const a0 = { width: 2384, height: 3370 };
  const s = pageScale(a0, 1800, 2);
  assert.ok(a0.width * a0.height * s * s <= 12e6 + 1);
  assert.ok(s > 0);
});

test('PDF : redessiné quand la fenêtre s’agrandit (rotation, plein écran), pas pour un détail', () => {
  assert.equal(needsRedraw(360, 360), false);
  assert.equal(needsRedraw(360, 400), false, 'moins de 15 % : le dessin reste net');
  assert.equal(needsRedraw(360, 740), true, 'téléphone tourné en paysage');
  assert.equal(needsRedraw(900, 360), false, 'plus petit : le dessin est réduit, il reste net');
});
