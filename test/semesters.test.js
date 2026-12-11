// Semestre en cours (4.3.5) : dates lues dans ADE par le serveur (internal/calendar/semesters.go),
// semestre de chaque cours Moodle d'après son code, aperçu Moodle limité au semestre en cours,
// examens visibles sur un cours d'une heure, case « Dates automatiques » de l'administration.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setClasses, currentSemesterN } from '../web/js/portals/classes.js';
import { courseSemester } from '../web/js/portals/match.js';

const read = (p) => readFileSync(new URL(`../web/${p}`, import.meta.url), 'utf8');

// Dates telles que le serveur les rend pour l'année 2026-2027 (exports ADE réels du 10 décembre).
setClasses({
  classes: {
    FIE4: { semesters: [{ n: 7, start: '2026-09-02', end: '2027-01-03', auto: true }, { n: 8, start: '2027-01-04', end: '2027-04-08', auto: true }] },
    FIE5: { semesters: [{ n: 9, start: '2026-09-02', end: '2027-01-14', auto: true }] }, // S10 : pas encore de code ADE
    FIE3: { semesters: [{ n: 5, start: '', end: '', auto: true }, { n: 6, start: '', end: '', auto: true }] }, // ADE pas encore lu
    FIA4: {},
  },
});

test('semestre en cours : dans un semestre, avant, entre deux, après le dernier connu', () => {
  assert.equal(currentSemesterN('FIE4', '2026-10-15'), 7);
  assert.equal(currentSemesterN('FIE4', '2026-12-28'), 7, 'vacances de Noël : le semestre qui finit');
  assert.equal(currentSemesterN('FIE4', '2027-01-04'), 8);
  assert.equal(currentSemesterN('FIE4', '2026-08-20'), 7, 'avant la rentrée : le premier');
  assert.equal(currentSemesterN('FIE4', '2027-06-30'), 8, 'après le dernier : il reste');
  assert.equal(currentSemesterN('FIE5', '2027-02-10'), 10, 'S9 fini, S10 sans code ADE : le S10');
  assert.equal(currentSemesterN('FIE3', '2026-10-15'), null, 'pas de dates : pas de filtre');
  assert.equal(currentSemesterN('FIA4', '2026-10-15'), null);
  assert.equal(currentSemesterN('INCONNUE', '2026-10-15'), null);
});

test('semestre d’un cours Moodle d’après son code (transverse : aucun)', () => {
  assert.equal(courseSemester({ shortname: 'FIA4-1-ISI-2', fullname: 'Aide à la décision' }), 7);
  assert.equal(courseSemester({ shortname: 'FIE4-2-DI-1', fullname: 'Données' }), 8);
  assert.equal(courseSemester({ shortname: 'x', fullname: 'FIE5-1-MGT-3 - Management' }), 9);
  assert.equal(courseSemester({ shortname: 'FIE3-2-INF-10', fullname: '' }), 6);
  assert.equal(courseSemester({ shortname: 'ANGLAIS-FIE4', fullname: 'Anglais' }), null, 'sans code : transverse');
  assert.equal(courseSemester({ shortname: 'FIE4', fullname: 'Vie de la promo FIE4' }), null);
});

test('aperçu Moodle : le semestre en cours et les cours transverses ; les autres à un clic', () => {
  const js = read('js/ui/moodle.js');
  assert.match(js, /return semNow !== null && n !== null && n !== semNow;/, 'caché : un cours d’un autre semestre, quand le semestre en cours est connu');
  assert.match(js, /const ok = q \? normalize\(li\.textContent\)\.includes\(q\) : !li\.dataset\.off;/, 'une recherche trouve aussi les autres semestres');
  assert.match(js, /`\$\{off\} cours d’autres semestres`/, 'comptés sous la liste');
  assert.match(js, /data: \{ moodleHome: '' \} \}, 'Tous mes cours'/, '« Tous mes cours » : la vue Moodle du Hub');
  assert.match(read('js/main.js'), /promo: \(\) => state\.promo \}\);/, 'la tuile connaît la classe');
});

test('examen sur un cours d’une heure : le cours entier entouré, le badge réduit à son icône', () => {
  const js = read('js/ui/schedule.js');
  assert.match(js, /\$\{exam \? ' is-exam' : signal \? ' is-signal' : ''\}/);
  assert.match(js, /h\('span\.exam', \{ title: 'Examen' \}, icon\('alert', 'ic ic--xs'\), h\('span\.exam-l', \{ text: 'Examen' \}\)\)/);
  const css = read('assets/hub.css');
  assert.match(css, /\.ev\.is-exam \{ box-shadow: inset 0 0 0 2px var\(--exam\); \}/);
  assert.match(css, /\.ev\.is-now\.is-exam \{ box-shadow: inset 0 0 0 2px var\(--exam\), 0 0 0 2px var\(--brand\)/, 'examen en cours : les deux anneaux');
  assert.match(css, /@container ev \(max-width: 219\.98px\) and \(max-height: 70px\) \{\s*\.exam \{ padding: 0 4px; \}\s*\.exam-l \{ position: absolute;/, 'le texte reste lu par les lecteurs d’écran');
});

test('administration : dates des semestres automatiques par défaut, lues dans ADE', () => {
  const js = read('js/admin.js');
  assert.match(js, /checked: Boolean\(s\.auto\) \|\| \(!s\.start && !s\.end\), data: \{ semAuto: '' \}/, 'cochée par défaut, sans dates saisies');
  assert.match(js, /startIn\.disabled = endIn\.disabled = on;/, 'dates grisées, remplies par ADE');
  assert.match(js, /c\.semesters\.push\(\{ n: s\.n, start: '', end: '', auto: true,/, 'enregistré sans dates : le serveur les lit');
  // Audit 4.3.5 : décochée sans dates, le semestre disparaissait à l'enregistrement et revenait coché.
  assert.match(js, /if \(!s\.start && !s\.end\) throw new Error\(`\$\{key\}, S\$\{s\.n \|\| '\?'\} : donne son début et sa fin, ou coche « Dates automatiques »`\);/, 'semestre non daté : refusé, pas oublié');
  // Grisées : jamais des dates saisies qui ne serviront pas.
  assert.match(js, /startIn\.value = detected\?\.start \?\? '';/, 'case cochée : dates d’ADE ou rien');
  // Code tout juste enregistré : dates relues quand le serveur a lu ADE.
  assert.match(js, /pendingRes = new Set\(\[\.\.\.allResources\(classes\)\]\.filter\(\(r\) => !before\.has\(r\)\)\);\n\s*renderClasses\(\);\n\s*refreshAutoDates\(\);/, 'dates des nouveaux codes relues');
});
