// Ambiances de saison programmées (web/js/core/seasons.js) : chaque année, sans année, à minuit
// selon l'appareil de l'étudiant, et laquelle l'emporte quand deux se chevauchent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { inSeason, activeAmbiance, untilMidnight, yearOf, AMBIANCES } from '../web/js/core/seasons.js';

const at = (y, m, d, hh = 12, mm = 0) => new Date(y, m - 1, d, hh, mm);
const NOEL = { mode: 'auto', from: '12-01', to: '12-31' };
const NOUVELAN = { mode: 'auto', from: '01-01', to: '01-10' };

test('saison : du 1er au 31 décembre, chaque année, minuit compris', () => {
  assert.equal(inSeason(NOEL, at(2026, 11, 30, 23, 59)), false);
  assert.equal(inSeason(NOEL, at(2026, 12, 1, 0, 0)), true, 'dès minuit le 1er');
  assert.equal(inSeason(NOEL, at(2026, 12, 31, 23, 59)), true, 'jusqu’au soir du 31');
  assert.equal(inSeason(NOEL, at(2027, 1, 1, 0, 0)), false);
  assert.equal(inSeason(NOEL, at(2031, 12, 15)), true, 'revient chaque année, sans année réglée');
});

test('saison : à cheval sur deux années, et le 29 février', () => {
  const fetes = { mode: 'auto', from: '12-31', to: '01-10' };
  assert.equal(inSeason(fetes, at(2026, 12, 31, 0, 0)), true);
  assert.equal(inSeason(fetes, at(2027, 1, 10, 23, 59)), true);
  assert.equal(inSeason(fetes, at(2027, 1, 11, 0, 0)), false);
  assert.equal(inSeason(fetes, at(2027, 6, 1)), false);
  const bissextile = { mode: 'auto', from: '02-29', to: '02-29' };
  assert.equal(inSeason(bissextile, at(2028, 2, 29)), true);
  assert.equal(inSeason(bissextile, at(2027, 3, 1)), false);
});

test('saison : toujours, coupée, ou réglage abîmé', () => {
  assert.equal(inSeason({ mode: 'on' }, at(2027, 7, 14)), true);
  assert.equal(inSeason({ mode: 'off', from: '01-01', to: '12-31' }, at(2027, 7, 14)), false);
  assert.equal(inSeason({ mode: 'auto', from: '2026-12-01', to: '12-31' }, at(2026, 12, 5)), false);
  assert.equal(inSeason(undefined, at(2026, 12, 5)), false);
  assert.equal(activeAmbiance(null, at(2026, 12, 5)), null);
  assert.equal(activeAmbiance({ carnaval: { mode: 'on' } }, at(2026, 12, 5)), null, 'ambiance inconnue de la page : ignorée');
});

test('deux ambiances à la fois : la plus récemment commencée l’emporte', () => {
  const both = { noel: { mode: 'auto', from: '12-01', to: '01-05' }, nouvelan: NOUVELAN };
  assert.equal(activeAmbiance(both, at(2026, 12, 31, 23, 59)), 'noel');
  assert.equal(activeAmbiance(both, at(2027, 1, 1, 0, 0)), 'nouvelan', 'à minuit, le Nouvel An prend la place de Noël');
  assert.equal(activeAmbiance(both, at(2027, 1, 7)), 'nouvelan');
  assert.equal(activeAmbiance(both, at(2027, 1, 11)), null);
  assert.equal(activeAmbiance({ noel: { mode: 'on' }, nouvelan: NOUVELAN }, at(2027, 1, 2)), 'nouvelan', 'une ambiance datée passe devant une « toujours »');
  assert.equal(activeAmbiance({ noel: { mode: 'on' }, nouvelan: NOUVELAN }, at(2027, 3, 2)), 'noel');
  assert.deepEqual(AMBIANCES, ['nouvelan', 'noel']);
});

test('changement à minuit, et l’année fêtée', () => {
  assert.equal(untilMidnight(at(2026, 12, 31, 23, 59)), 60_000);
  assert.equal(untilMidnight(at(2026, 12, 31, 0, 0)), 86_400_000);
  assert.equal(yearOf(at(2027, 1, 1, 0, 0)), 2027);
  assert.equal(yearOf(at(2027, 1, 10)), 2027);
  assert.equal(yearOf(at(2026, 12, 31, 23, 59)), 2027, 'la veille : l’année qui arrive');
  assert.equal(yearOf(at(2027, 6, 1)), 2027);
});
