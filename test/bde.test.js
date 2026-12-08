// Événements du BDE dans l'emploi du temps : `npm test`.
import test from 'node:test';
import assert from 'node:assert/strict';

import * as B from '../web/js/core/bde.js';

const ev = (id, day, start, end) => ({ id, day, start, end, title: id });

test('BDE : grille jusqu’à 19 h, puis bande « Soir »', () => {
  assert.deepEqual(B.gridPart(ev('a', '2026-12-07', '12:30', '13:45')), { start: 750, end: 825 });
  assert.deepEqual(B.gridPart(ev('b', '2026-12-09', '17:00', '21:00')), { start: 1020, end: 1140 }, 'à cheval : coupé à 19 h');
  assert.equal(B.gridPart(ev('c', '2026-12-07', '20:30', '23:30')), null, 'le soir : pas dans la grille');
  assert.equal(B.gridPart(ev('d', '2026-12-07', '07:00', '08:00')), null, 'avant 8 h : pas dans la grille');
  assert.equal(B.inEvening(ev('b', '2026-12-09', '17:00', '21:00')), true);
  assert.equal(B.continues(ev('b', '2026-12-09', '17:00', '21:00')), true, 'la bande dit « jusqu’à 21 h »');
  assert.equal(B.continues(ev('c', '2026-12-07', '20:30', '23:30')), false);
  assert.equal(B.inEvening(ev('a', '2026-12-07', '12:30', '13:45')), false);
});

test('BDE : couloir étroit seulement s’il croise un cours', () => {
  const courses = [{ startMin: 16 * 60, endMin: 18 * 60 }];
  assert.equal(B.crossesCourse(B.gridPart(ev('b', 'x', '17:00', '21:00')), courses), true);
  assert.equal(B.crossesCourse(B.gridPart(ev('a', 'x', '12:30', '13:45')), courses), false, 'midi libre : pleine largeur');
  assert.equal(B.crossesCourse(B.gridPart(ev('e', 'x', '18:00', '19:00')), courses), false, 'bout à bout : pas un croisement');
});

test('BDE : « Ce soir » jusqu’à la fin de l’événement, le plus tôt d’abord', () => {
  const list = [ev('late', '2026-12-07', '20:30', '23:30'), ev('early', '2026-12-07', '18:15', '20:15'), ev('lunch', '2026-12-07', '12:30', '13:45'), ev('tomorrow', '2026-12-08', '20:00', '22:00')];
  assert.deepEqual(B.tonight(list, '2026-12-07', 10 * 60).map((e) => e.id), ['early', 'late']);
  assert.deepEqual(B.tonight(list, '2026-12-07', 20 * 60 + 20).map((e) => e.id), ['late'], 'l’apéro est fini');
  assert.deepEqual(B.tonight(list, '2026-12-07', 23 * 60 + 40), [], 'la soirée est finie : plus rien');
});

test('BDE : masqués un par un, ou tous', () => {
  const list = [ev('a', 'x', '12:00', '13:00'), ev('b', 'x', '20:00', '21:00')];
  assert.deepEqual(B.visible(list, { hidden: ['a'] }).map((e) => e.id), ['b']);
  assert.deepEqual(B.visible(list, { off: true }), []);
  assert.equal(B.visible(list, null).length, 2);
});

test('BDE : jamais deux en même temps, et un créneau libre proposé', () => {
  const list = [ev('soiree', '2026-12-07', '20:30', '23:30')];
  const cand = { day: '2026-12-07', start: '21:00', end: '23:00' };
  assert.equal(B.overlaps(list[0], cand), true);
  assert.equal(B.overlaps(list[0], { day: '2026-12-07', start: '18:15', end: '20:30' }), false, 'bout à bout');
  assert.equal(B.overlaps(list[0], { ...cand, day: '2026-12-08' }), false, 'autre jour');
  assert.deepEqual(B.freeSlot(list, cand), { start: '18:15', end: '20:15' }, 'après 23 h 30, pas la place : juste avant');
  assert.deepEqual(B.freeSlot(list, { day: '2026-12-07', start: '20:00', end: '21:00' }), { start: '19:15', end: '20:15' });
  const full = [ev('a', 'd', '08:00', '23:59')];
  assert.equal(B.freeSlot(full, { day: 'd', start: '12:00', end: '13:00' }), null);
  assert.equal(B.timeLabel('20:30'), '20 h 30');
  assert.equal(B.rangeLabel(ev('x', 'd', '19:00', '21:05')), '19 h – 21 h 05');
});
