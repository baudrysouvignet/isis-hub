// Téléphone : la page reste courte. Garde-fous lus dans le code servi (la mise en page elle-même a
// été vérifiée en navigateur, taille téléphone et ordinateur) :
//   - emploi du temps : un jour ou une semaine sans cours n'affiche que sa carte, sans la grille des
//     heures (elle faisait jusqu'à deux écrans de vide) ;
//   - Moodle : les premiers cours, puis la suite en faisant défiler (ui/progressive.js) ;
//   - emploi du temps épuré : titre à gauche, date courte et « S50 » à droite, ni flèches ni iCal ;
//     glisser sur la journée change de jour, sur la rangée des jours change de semaine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../web/${p}`, import.meta.url), 'utf8');
const css = read('assets/app.css').replace(/\/\*[\s\S]*?\*\//g, '');
const phoneRules = [...css.matchAll(/@media \(max-width: 759\.98px\) \{([\s\S]*?)\n\}/g)].map((m) => m[1]).join('\n');

test('téléphone, jour sans cours : la carte seule, sans les heures', () => {
  const js = read('js/ui/schedule.js');
  assert.match(js, /classList\.toggle\('is-free'/, 'schedule.js marque le jour sans cours');
  assert.equal((js.match(/markFree\(\)/g) ?? []).length, 2, 'au rendu de la semaine et au changement de jour');
  assert.match(phoneRules, /\.tile--edt\.is-free \.cal-gutter[^{]*\{[^}]*display: none/, 'heures masquées sur téléphone');
  assert.match(phoneRules, /\.tile--edt\.is-free \.cal-body \{[^}]*display: block/, 'plus de grille');
  assert.doesNotMatch(css.replace(/@media \(max-width: 759\.98px\) \{[\s\S]*?\n\}/g, ''), /is-free/, 'ordinateur inchangé');
});

test('téléphone, emploi du temps épuré : en-tête sur une ligne, glisser pour naviguer', () => {
  const js = read('js/ui/schedule.js');
  assert.match(phoneRules, /\.tile--edt \[data-week-chip\], \.tile--edt \.chip\.sync, \.tile--edt \.edt-tools \{ display: none; \}/, 'ni semaine, ni état, ni flèches, ni iCal');
  assert.match(phoneRules, /\.tile--edt > \.edt-date \{[^}]*grid-column: 2/, 'la date à droite du titre');
  assert.match(phoneRules, /\.tile--edt \.sem-s, \.tile--edt \.d-s \{ display: inline; \}/, '« Mer. 30 sept. » et « S50 » sur téléphone');
  assert.match(css, /\.sem-s, \.d-s \{ display: none; \}/, 'forme longue ailleurs');
  assert.match(js, /swipe\(body, \{[^\n]*go: \(n\) => setDay\(active \+ n, n\)/, 'journée : jour voisin');
  assert.match(js, /swipe\(strip, \{[^\n]*go: \(n\) => setWeek\(D\.addDays\(monday, 7 \* n\), n\)/, 'rangée des jours : semaine voisine');
  assert.match(js, /addEventListener\('click', \(e\) => swiped && \(e\.preventDefault\(\), e\.stopPropagation\(\)\), true\)/, 'un glissement ne choisit pas le jour sous le doigt');
  assert.match(phoneRules, /\.daystrip \{[^}]*touch-action: pan-y/, 'le glissement horizontal reste à la page');
});

test('téléphone, Moodle : les premiers cours, la suite en faisant défiler', () => {
  const js = read('js/ui/moodle.js');
  assert.match(js, /progressive\(listEl, \{ items: \(\) => \$\$\('li\[data-course\]', listEl\)/);
  assert.match(js, /paging\?\.pause\(Boolean\(q\)\)/, 'une recherche montre tous les cours trouvés');
  const pg = read('js/ui/progressive.js');
  assert.match(pg, /max-width: 759\.98px/, 'seulement sur téléphone');
  assert.match(pg, /IntersectionObserver/, 'la suite arrive au défilement');
  assert.match(css, /\.course-list > \.is-later \{ display: none; \}/);
});
