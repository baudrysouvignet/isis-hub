// Emploi du temps et Moodle : des tuiles qui gardent leur taille. Garde-fous lus dans le code servi
// (la mise en page elle-même a été vérifiée en navigateur, taille téléphone et ordinateur) :
//   - rien à l'écran (jour, jours affichés ou semaine sans cours) : la carte seule, sans la grille
//     des heures, sur ordinateur comme sur téléphone (elle défilait vide sous la carte) ;
//   - téléphone, emploi du temps épuré : titre à gauche, date courte et « S50 » à droite, ni flèches
//     ni iCal ; glisser sur la journée change de jour, sur la rangée des jours change de semaine ;
//     « Aujourd'hui » prend la place de la date dès qu'on s'en éloigne, sans bouger l'en-tête ;
//   - téléphone, Moodle : la même taille que sur ordinateur, la liste défile dans la tuile.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../web/${p}`, import.meta.url), 'utf8');
const css = read('assets/app.css').replace(/\/\*[\s\S]*?\*\//g, '');
const phoneRules = [...css.matchAll(/@media \(max-width: 759\.98px\) \{([\s\S]*?)\n\}/g)].map((m) => m[1]).join('\n');
const outsidePhone = css.replace(/@media \(max-width: 759\.98px\) \{[\s\S]*?\n\}/g, '');

test('rien à l’écran : la carte seule, sans les heures ni défilement, partout', () => {
  const js = read('js/ui/schedule.js');
  assert.match(js, /tile\.classList\.toggle\('is-free'/, 'schedule.js marque l’absence de cours');
  assert.match(js, /cols\.every\(\(c, i\) => \(shown && !c\.classList\.contains\(shown\)\) \|\| !eventsOn/, 'tous les jours affichés comptent');
  assert.match(js, /w >= 840 \? 3 : w >= 620 \? 2 : 1/, 'jours affichés lus sur la largeur (mêmes seuils que hub.css)');
  assert.match(read('assets/hub.css'), /@container edt \(min-width: 620px\)[\s\S]*@container edt \(min-width: 840px\)/, 'seuils de hub.css');
  assert.match(js, /new ResizeObserver[\s\S]{0,200}markFree\(\)/, 'revu quand la largeur change');
  assert.match(outsidePhone, /\.tile--edt\.is-free \.cal-gutter[^{]*\{[^}]*display: none/, 'heures masquées, ordinateur compris');
  assert.match(outsidePhone, /\.tile--edt\.is-free \.cal \{[^}]*overflow: visible/, 'plus rien ne défile');
  assert.match(outsidePhone, /\.tile--edt\.is-free \.cal-body \{[^}]*display: block/, 'plus de grille');
});

test('téléphone, emploi du temps épuré : en-tête sur une ligne, glisser pour naviguer', () => {
  const js = read('js/ui/schedule.js');
  assert.match(phoneRules, /\.tile--edt \.chip\.sync, \.tile--edt \.edt-tools \{ display: none; \}/, 'ni état, ni flèches, ni iCal');
  assert.match(phoneRules, /\.tile--edt > \.edt-date \{[^}]*grid-column: 2/, 'la date à droite du titre');
  assert.match(phoneRules, /\.tile--edt \.sem-s, \.tile--edt \.d-s \{ display: inline; \}/, '« Mer. 30 sept. » et « S50 » sur téléphone');
  assert.match(css, /\.sem-s, \.d-s \{ display: none; \}/, 'forme longue ailleurs');
  assert.match(js, /swipe\(body, \{[^\n]*go: \(n\) => setDay\(active \+ n, n\)/, 'journée : jour voisin');
  assert.match(js, /swipe\(strip, \{[^\n]*go: \(n\) => setWeek\(D\.addDays\(monday, 7 \* n\), n\)/, 'rangée des jours : semaine voisine');
  assert.match(js, /addEventListener\('click', \(e\) => swiped && \(e\.preventDefault\(\), e\.stopPropagation\(\)\), true\)/, 'un glissement ne choisit pas le jour sous le doigt');
  assert.match(phoneRules, /\.daystrip \{[^}]*touch-action: pan-y/, 'le glissement horizontal reste à la page');
});

test('téléphone : « Aujourd’hui » à la place de la date dès qu’on s’éloigne, en-tête immobile', () => {
  const js = read('js/ui/schedule.js');
  assert.match(read('index.html'), /<div class="edt-date">[^]*?<button class="edt-home" type="button" data-edt-home aria-label="Revenir à aujourd’hui">Aujourd’hui<\/button><\/div>/, 'dans le bloc de la date');
  assert.match(js, /tile\.classList\.toggle\('is-away', key !== hk\)/, 'visible seulement loin du jour d’ouverture');
  assert.match(js, /key > hk \? \[icon\('back'[^\]]*\] : \['Aujourd’hui', icon\('arrRight'/, 'une flèche vers aujourd’hui');
  assert.match(js, /homeBtn\.addEventListener\('click', goToday\)/, 'y ramène');
  assert.match(outsidePhone, /\.edt-home \{ display: none; \}/, 'ordinateur : le bouton « Aujourd’hui » des flèches suffit');
  assert.match(phoneRules, /\.tile--edt\.is-away \.edt-date > :not\(\.edt-home\) \{ display: none; \}/, 'à la place de la date');
  assert.match(phoneRules, /\.tile--edt\.is-away \.edt-home \{[^}]*display: inline-flex[^}]*background: var\(--surface\)/, 'discret : ni couleur du Hub ni ombre');
  assert.match(phoneRules, /\.tile--edt > \.edt-date \{[^}]*height: 36px;/, 'bloc de hauteur fixe : l’en-tête ne bouge pas');
  assert.match(phoneRules, /\.tile--edt\.is-away \.edt-home \{[^}]*height: 30px;/, 'le bouton tient dans le bloc');
  assert.match(phoneRules, /\.tile--edt \.tile-head h2 \{ white-space: nowrap;/, 'le titre ne passe jamais sur deux lignes');
});

test('téléphone, Moodle : la taille de l’ordinateur, la liste défile dans la tuile', () => {
  assert.match(phoneRules, /\.bento > \.tile--moodle:not\(\.is-collapsed\) \{ height: calc\(5 \* 64px \+ 4 \* 16px\); \}/, '5 rangées, comme Notes et Rendus');
  assert.match(read('assets/hub.css'), /\.bento \{[^}]*grid-auto-rows: 64px;[^}]*gap: 16px;/, 'rangées de l’ordinateur : 64 px, 16 px entre deux');
  assert.match(css, /@container moodle \(max-width: 620px\) \{\s*\.tile--moodle \.moodle-layout \{[^}]*overflow-y: auto/, 'la liste défile dans la tuile');
  assert.doesNotMatch(read('js/ui/moodle.js'), /progressive|paging/, 'plus de liste par morceaux');
});

test('emploi du temps : le jour en grand comme la semaine, la semaine dite une seule fois', () => {
  const hub = read('assets/hub.css');
  assert.match(hub, /\.edt-date h3 \{ font: 700 26px/, 'titre en grand');
  assert.match(hub, /\.edt-date > span \{ font: 550 13\.5px/, 'seule la ligne grise est petite (le jour, découpé en .d-l/.d-s, reste en grand)');
  assert.doesNotMatch(hub, /\.edt-date span \{/, 'aucune règle qui rapetisse les morceaux du titre');
  assert.doesNotMatch(read('index.html'), /data-week-chip/, 'plus de « S50 » à côté de « Emploi du temps » : la date le dit déjà');
  assert.match(read('js/ui/schedule.js'), /h\('span\.sem-l', \{ text: 'semaine ' \}\)/, '« demain · semaine 50 » sous le jour');
});
