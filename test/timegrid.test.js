// Heures de la grille de l'emploi du temps : 8 h – 19 h, élargies pour un vrai cours (core/timegrid.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gridRange } from '../web/js/core/timegrid.js';

const c = (start, end, extra = {}) => ({ startMin: start, endMin: end, ...extra });
const H = (h, m = 0) => h * 60 + m;

test('grille : 8 h – 19 h par défaut, élargie à l’heure pleine pour un vrai cours', () => {
  assert.deepEqual(gridRange([]), { start: H(8), end: H(19) });
  assert.deepEqual(gridRange([c(H(8, 15), H(10, 15)), c(H(17), H(19))]), { start: H(8), end: H(19) });
  // Cours jusqu'à 19 h 30 : la grille va jusqu'à 20 h ; jusqu'à 20 h pile : 20 h aussi.
  assert.deepEqual(gridRange([c(H(18), H(19, 30))]), { start: H(8), end: H(20) });
  assert.deepEqual(gridRange([c(H(18), H(20))]), { start: H(8), end: H(20) });
  // Cours dès 7 h 45 : la grille commence à 7 h.
  assert.deepEqual(gridRange([c(H(7, 45), H(9, 45))]), { start: H(7), end: H(19) });
  // Bornes extrêmes : jamais avant 6 h ni après 23 h.
  assert.deepEqual(gridRange([c(H(5), H(6)), c(H(22), H(23, 50))]), { start: H(6), end: H(23) });
  // Le repas ne compte pas ; une séance sans durée non plus.
  assert.deepEqual(gridRange([c(H(12, 30), H(20), { lunch: true }), c(H(21), H(21))]), { start: H(8), end: H(19) });
});

test('emploi du temps : le BDE n’élargit jamais la grille, seuls les cours d’ADE la règlent', () => {
  const src = readFileSync(new URL('../web/js/ui/schedule.js', import.meta.url), 'utf8');
  // La plage vient des seuls cours d'ADE du lundi au vendredi (eventsOn), jamais de bde.on().
  assert.match(src, /setRange\(gridRange\(\[0, 1, 2, 3, 4\]\.flatMap\(\(i\) => eventsOn\(D\.addDays\(monday, i\)\)\)\)\)/);
  assert.doesNotMatch(src, /gridRange\([^)]*bde/);
  // Bande du soir du BDE sous la grille, quelle que soit sa hauteur ; plus de 132 rangées en dur.
  assert.match(src, /repeat\(\$\{gridRows\(\)\}, var\(--slot\)\)/);
  assert.doesNotMatch(src, /repeat\(132/);
  // Cours après 19 h : la tuile ne passe au lendemain qu'après sa fin.
  assert.match(src, /minutes >= Math\.max\(EVENING, lastToday\)/);
  const css = readFileSync(new URL('../web/assets/hub.css', import.meta.url), 'utf8');
  assert.match(css, /grid-template-rows: repeat\(var\(--rows, 132\), var\(--slot\)\)/);
  assert.match(css, /\/ var\(--hours, 11\)\)\)/);
});
