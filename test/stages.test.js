// Rubrique Stages : recherche, filtres, zones de la carte et fiche d'une structure, à partir d'un
// index comme le sert le serveur (aucune adresse e-mail) : `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createModel, blank, PAGE } from '../web/js/stages/model.js';
import { pinchSteps, wheelScale, STEP, GAP } from '../web/js/stages/pinch.js';
import { offerKey, companyKey, appliedOn, setApplied, onAppliedChange, mergeApplied } from '../web/js/stages/applied.js';
import * as UD from '../web/js/core/userdata.js';
import * as sync from '../web/js/net/sync.js';

const geo = {
  DEPTS: [{ c: '81', n: 'Tarn', r: '76' }, { c: '31', n: 'Haute-Garonne', r: '76' }, { c: '75', n: 'Paris', r: '11' }],
  REGIONS: [{ c: '76', n: 'Occitanie' }, { c: '11', n: 'Île-de-France' }],
};
const ix = {
  built: '2026-11-28',
  places: [
    { id: 'fr:81065', n: 'Castres', dep: '81', reg: '76', x: 548, y: 851 },
    { id: 'fr:31555', n: 'Toulouse', dep: '31', reg: '76', x: 480, y: 840 },
    { id: 'fr:75056', n: 'Paris', dep: '75', reg: '11', x: 560, y: 260 },
    { id: 'abroad:montreal', n: 'Montréal', zone: 'monde', pays: 'Canada' },
  ],
  companies: [
    { id: 'c1', n: 'Centre Hospitalier Intercommunal Castres-Mazamet', m: 'CHIC', c: 3, p: 'fr:81065', s: 'Santé', st: 'Hôpital public', k: ['s1', 's2', 's3'], paid: 1, variants: ['CHIC'], sites: [], also: [] },
    { id: 'c2', n: 'Pierre Fabre', m: 'PF', c: 9, p: 'fr:81065', s: 'Pharmacie', st: 'Privé', k: ['s4'], paid: 0, variants: [], sites: [], also: ['c3'] },
    { id: 'c3', n: 'Pierre Fabre', m: 'PF', c: 9, p: 'fr:31555', s: 'Pharmacie', st: 'Privé', k: ['s5'], paid: 1, variants: [], sites: [], also: ['c2'] },
    { id: 'c4', n: 'AP-HP', m: 'AP', c: 1, p: 'fr:75056', s: 'Santé', st: 'Hôpital public', k: ['s6'], paid: 0, variants: [], sites: [], also: [] },
    { id: 'c5', n: 'Polytechnique Montréal', m: 'PM', c: 5, p: 'abroad:montreal', s: 'Enseignement', k: ['s7'], paid: 0, variants: [], sites: [], also: [] },
  ],
  stages: [
    { id: 's1', e: 'c1', pr: 2028, f: 3, au: 2025, d: '2026-04', wk: 8, mi: 'Catalogue des examens d’IRM', tu: 'p1', rh: 'p2' },
    { id: 's2', e: 'c1', pr: 2027, f: 3, au: 2024, d: '2025-04', wk: 8, mi: '', tu: 'p1' },
    { id: 's3', e: 'c1', pr: 2030, f: 1, au: 2025, d: '2026-05', wk: 4, mi: 'Maintenance informatique' },
    { id: 's4', e: 'c2', pr: 2026, f: 5, au: 2025, d: '2026-02', wk: 24, mi: 'Data analyst supply chain', tu: 'p3' },
    { id: 's5', e: 'c3', pr: 2027, f: 4, au: 2025, d: '2026-04', wk: 12, mi: 'Qualité des données' },
    { id: 's6', e: 'c4', pr: 2026, f: 4, au: 2024, d: '2025-05', wk: 10, mi: 'Analyse de données', rh: 'p4' },
    { id: 's7', e: 'c5', pr: 2026, f: 5, au: 2025, d: '2026-02', wk: 20, mi: 'Recherche en IA' },
  ],
  contacts: [
    { id: 'p1', civ: 'M.', n: 'Paul Durand', role: 'Ingénieur', hm: true, kinds: ['maitre'], last: '2026-04' },
    { id: 'p2', civ: 'Mme', n: 'Claire Moreau', role: 'DRH', hm: true, generic: true, kinds: ['rh'], last: '2026-04' },
    { id: 'p3', civ: 'M.', n: 'Marc Lefort', role: 'Manager', kinds: ['maitre'], last: '2026-02' },
    { id: 'p4', civ: 'Mme', n: 'Julie Bonnet', role: 'RH', hm: true, kinds: ['rh'], last: '2025-05' },
  ],
};

test('stages : comptes par région, département, ville et hors métropole', () => {
  const m = createModel(ix, geo);
  const r = m.search(blank(), { kind: 'fr' });
  assert.equal(r.counts.total, 7);
  assert.deepEqual(r.counts.reg, { 76: 5, 11: 1 });
  assert.deepEqual(r.counts.dep, { 81: 4, 31: 1, 75: 1 });
  assert.equal(r.counts.away.monde, 1);
  assert.equal(r.zone.companies, 4, 'la France : les structures de métropole seulement');
  assert.equal(r.items[0].id, 'c1', 'le plus de stages d’abord');
  const castres = r.counts.places.find((p) => p.id === 'fr:81065');
  assert.equal(castres.n, 4);
  assert.equal(castres.cos, 2);
  assert.equal(m.search(blank(), { kind: 'away', code: 'monde' }).items[0].id, 'c5');
  assert.equal(m.search(blank(), { kind: 'dep', code: '31' }).items[0].id, 'c3');
});

test('stages : recherche par structure, ville, région, mission et personne', () => {
  const m = createModel(ix, geo);
  const ids = (q) => m.search({ ...blank(), q }, { kind: 'fr' }).items.map((it) => it.id).sort();
  assert.deepEqual(ids('chic'), ['c1'], 'nom saisi (variante)');
  assert.deepEqual(ids('toulouse'), ['c3'], 'ville');
  assert.deepEqual(ids('occitanie'), ['c1', 'c2', 'c3'], 'région');
  assert.deepEqual(ids('irm'), ['c1'], 'mission');
  assert.deepEqual(ids('lefort'), ['c2'], 'maître de stage');
  assert.deepEqual(ids('hôpital castres'), ['c1'], 'plusieurs mots, accents ignorés');
  const it = m.search({ ...blank(), q: 'irm' }, { kind: 'fr' }).items[0];
  assert.equal(it.n, 1, 'seul le stage qui correspond compte');
  assert.equal(it.total, 3);
});

test('stages : filtres niveau, durée, gratifiés, avec contact, statut', () => {
  const m = createModel(ix, geo);
  const ids = (f) => m.search({ ...blank(), ...f }, { kind: 'fr' }).items.map((it) => it.id).sort();
  assert.deepEqual(ids({ level: new Set([4]) }), ['c3', 'c4']);
  assert.deepEqual(ids({ dur: new Set(['court']) }), ['c1']);
  assert.deepEqual(ids({ dur: new Set(['pfe']) }), ['c2']);
  assert.deepEqual(ids({ paid: true }), ['c1', 'c3']);
  assert.deepEqual(ids({ contact: true }), ['c1', 'c4'], 'une adresse chez le maître de stage ou le RH');
  assert.deepEqual(ids({ statut: new Set(['Privé']) }), ['c2', 'c3']);
  assert.deepEqual(ids({ year: new Set([2024]) }), ['c1', 'c4']);
  assert.deepEqual(m.levels, [1, 3, 4, 5]);
});

test('stages : pages de 12 structures, sans « tout afficher »', () => {
  const many = structuredClone(ix);
  for (let i = 0; i < 30; i++) {
    many.companies.push({ id: `x${i}`, n: `Structure ${i}`, m: 'S', c: 0, p: 'fr:81065', s: 'Autre', st: '', k: [`t${i}`], paid: 0, variants: [], sites: [], also: [] });
    many.stages.push({ id: `t${i}`, e: `x${i}`, f: 1, au: 2025, d: '2026-01', wk: 4 });
  }
  const m = createModel(many, geo);
  const p0 = m.search(blank(), { kind: 'fr' });
  assert.equal(p0.items.length, PAGE);
  assert.equal(p0.pages, 3);
  const last = m.search(blank(), { kind: 'fr' }, { page: 99 });
  assert.equal(last.page, 2, 'page bornée');
  assert.equal(last.items.length, 34 - 2 * PAGE);
});

test('stages : fiche d’une structure, contacts complétés par la fiche lue au serveur', () => {
  const m = createModel(ix, geo);
  const d = m.detail('c1', ['s1']);
  assert.deepEqual(d.stages.map((s) => s.id), ['s3', 's1', 's2'], 'les plus récents d’abord');
  assert.deepEqual(d.stages.filter((s) => s.match).map((s) => s.id), ['s1']);
  assert.equal(d.people.length, 2);
  const tutor = d.people.find((p) => p.id === 'p1');
  assert.equal(tutor.n, 2, 'stagiaires encadrés');
  assert.deepEqual([...tutor.kinds], ['maitre']);
  // Sans la fiche : pas d'adresse (l'index n'en a aucune). Avec : l'adresse lue au serveur.
  assert.equal(m.contact('p1').mail, '');
  assert.equal(m.contact('p1').hasMail, true);
  const full = new Map([['p1', { id: 'p1', mail: 'paul.durand@ch-exemple.fr', old: ['p.durand@ch-exemple.fr'] }]]);
  assert.equal(m.contact('p1', full).mail, 'paul.durand@ch-exemple.fr');
  assert.deepEqual(m.contact('p1', full).old, ['p.durand@ch-exemple.fr']);
  const st = m.stage('s1', full);
  assert.equal(st.tutor.mail, 'paul.durand@ch-exemple.fr');
  assert.equal(st.hr.name, 'Claire Moreau');
  assert.deepEqual(m.detail('c2').also.map((a) => a.place), ['Toulouse']);
});

test('stages : tuile « comme moi »', () => {
  const m = createModel(ix, geo);
  const r = m.forLevel(3);
  assert.equal(r.stages, 2);
  assert.equal(r.companies, 1);
  assert.equal(r.cities, 1);
  assert.equal(m.forLevel(null).stages, 7);
});

// ---------------------------------------------------------------- carte : pincer pour dézoomer

test('pincement : un pas quand les doigts se rapprochent de 30 %, pas avant', () => {
  let n = 0;
  const p = pinchSteps(() => n++, () => 0);
  for (let i = 0; i < 3; i++) p.scale(0.9); // 0,729 : pas encore
  assert.equal(n, 0);
  p.scale(0.95); // 0,69 : un niveau
  assert.equal(n, 1);
  p.scale(0.99);
  assert.equal(n, 1, 'repart de zéro après un pas');
});

test('pincement : zoomer ne fait rien et ne met rien de côté', () => {
  let n = 0;
  const p = pinchSteps(() => n++, () => 0);
  p.scale(3);
  assert.equal(n, 0);
  p.scale(0.69); // pas besoin de « défaire » le zoom d'avant
  assert.equal(n, 1);
  p.scale(0); // valeurs absurdes ignorées
  p.scale(NaN);
  p.scale(-1);
  assert.equal(n, 1);
});

test('pincement : un geste qui continue remonte encore, un niveau par animation au plus', () => {
  let n = 0;
  let t = 1000;
  const p = pinchSteps(() => n++, () => t);
  p.scale(0.5);
  p.scale(0.5); // trop tôt : la carte est encore en train de bouger
  assert.equal(n, 1);
  t += GAP;
  p.scale(0.99); // l'élan gardé suffit, le délai est passé
  assert.equal(n, 2);
  p.scale(0.8);
  p.reset(); // doigts levés : le geste suivant repart de zéro
  t += GAP;
  p.scale(0.8);
  assert.equal(n, 2);
});

test('pincement : molette avec Ctrl (pavé tactile, souris)', () => {
  assert.ok(Math.abs(wheelScale({ deltaY: -100 * Math.log(0.7), deltaMode: 0 }) - 0.7) < 1e-9, 'Chrome : deltaY = -100 × ln(échelle)');
  assert.ok(Math.log(wheelScale({ deltaY: 100, deltaMode: 0 })) <= STEP, 'un cran de souris vers soi : un niveau');
  assert.ok(wheelScale({ deltaY: -100, deltaMode: 0 }) > 1, 'vers l’avant : zoom, rien ne se passe');
  assert.equal(wheelScale({ deltaY: 3, deltaMode: 1 }), wheelScale({ deltaY: 48, deltaMode: 0 }), 'une ligne vaut 16 px');
});

// ---------------------------------------------------------------- « J'ai postulé »

test('postulé : clés stables d’un dépôt à l’autre', () => {
  assert.equal(offerKey(4821), 'o:4821');
  assert.equal(companyKey('Pierre Fabre', 'fr:81065'), companyKey('PIERRE  FABRE ', 'fr:81065'), 'casse et espaces');
  assert.equal(companyKey('Hôpital Général', 'fr:81065'), companyKey('hopital general', 'fr:81065'), 'accents');
  assert.notEqual(companyKey('Pierre Fabre', 'fr:81065'), companyKey('Pierre Fabre', 'fr:31555'), 'une structure par commune');
  assert.ok(companyKey('x'.repeat(500), 'fr:1'.repeat(50)).length <= 130);
});

test('postulé : cocher garde le jour, décocher efface, et l’affichage est prévenu', () => {
  let changes = 0;
  onAppliedChange(() => changes++);
  const k = offerKey(12);
  assert.equal(appliedOn(k), null);
  setApplied(k, true);
  assert.match(appliedOn(k), /^\d{4}-\d{2}-\d{2}$/);
  setApplied(k, true); // déjà coché : rien ne change
  assert.equal(changes, 1);
  setApplied(k, false);
  assert.equal(appliedOn(k), null);
  assert.equal(changes, 2);
  assert.equal(UD.get('postule')[k].d, null, 'décochée : retenue, pour que les autres appareils la décochent');
  assert.ok(UD.SECTIONS.includes('postule'), 'rubrique de la sauvegarde chiffrée');
});

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 4);
const on = (t, d = '2026-12-01') => ({ d, t });
const off = (t) => ({ d: null, t });

test('postulé : fusion case par case entre deux appareils', () => {
  const phone = { 'o:1': on(NOW - 3 * DAY), 'o:2': on(NOW - 2 * DAY), 'e:chic@fr:81065': on(NOW - DAY) };
  const laptop = { 'o:1': off(NOW - DAY), 'o:2': on(NOW - 5 * DAY, '2026-11-29'), 'o:3': on(NOW - 4 * DAY) };
  const m = mergeApplied(phone, laptop, NOW);
  assert.deepEqual(m['o:1'], off(NOW - DAY), 'décochée après : reste décochée');
  assert.deepEqual(m['o:2'], on(NOW - 2 * DAY), 'le dernier changement gagne');
  assert.ok(m['o:3'] && m['e:chic@fr:81065'], 'chaque appareil garde ce que l’autre n’a pas');
  assert.deepEqual(mergeApplied(laptop, phone, NOW), m, 'même résultat dans les deux sens');
  assert.deepEqual(Object.keys(m), Object.keys(mergeApplied(laptop, phone, NOW)), 'même ordre : les appareils s’accordent');
});

test('postulé : une case décochée est oubliée après un an, 300 changements au plus, valeurs abîmées ignorées', () => {
  assert.deepEqual(mergeApplied({ 'o:1': off(NOW - 366 * DAY), 'o:2': on(NOW - 400 * DAY) }, {}, NOW), { 'o:2': on(NOW - 400 * DAY) });
  const many = Object.fromEntries(Array.from({ length: 320 }, (_, i) => [offerKey(i), on(NOW - i * 1000)]));
  const m = mergeApplied(many, {}, NOW);
  assert.equal(Object.keys(m).length, 300);
  assert.ok(m[offerKey(0)] && !m[offerKey(319)], 'les plus récents restent');
  assert.deepEqual(mergeApplied({ 'o:1': '2026-12-04', 'o:2': { d: 'hier', t: 1 }, 'o:3': { d: '2026-12-01' }, ['x'.repeat(200)]: on(1), 'o:4': on(NOW) }, [1, 2], NOW), { 'o:4': on(NOW) });
});

test('postulé : suit l’étudiant d’un appareil à l’autre, même cochées hors ligne des deux côtés', async () => {
  // Faux serveur en mémoire : même contrat que /api/vault (voir notes.test.js).
  const server = new Map();
  globalThis.fetch = async (_url, init) => {
    const { op, id, auth, v, data } = JSON.parse(init.body);
    const rec = server.get(id);
    const json = (status, body) => ({ status, json: async () => body });
    if (rec && rec.auth !== auth) return json(403, { error: 'refusé' });
    if (op === 'read') return rec ? json(200, { v: rec.v, data: rec.data }) : json(404, {});
    if (op === 'write') {
      if ((rec?.v ?? 0) !== v) return json(409, { v: rec.v, data: rec.data });
      server.set(id, { auth, v: v + 1, data });
      return json(200, { v: v + 1 });
    }
    server.delete(id);
    return { status: 204, json: async () => null };
  };
  const secret = await sync.accountSecret('P'.repeat(43));
  const copies = { phone: null, laptop: null };
  const device = (name) => ({ loadUserData: async () => copies[name], saveUserData: (d) => (copies[name] = structuredClone(d)) });
  const remote = async () => (await sync.open(await sync.credentials(secret), [...server.values()][0].data)).sections.postule.data;

  // Ordinateur, hors ligne : coche une structure.
  UD.disconnect();
  await UD.initUserData(device('laptop'));
  setApplied(companyKey('CHIC', 'fr:81065'), true);
  UD.disconnect({ wipeLocal: false });

  // Téléphone : coche une offre, plus tard, et l'envoie.
  await UD.initUserData(device('phone'));
  setApplied(offerKey(660434), true);
  await UD.connect(secret);
  assert.deepEqual(Object.keys(await remote()), [offerKey(660434)]);

  // L'ordinateur se connecte : sa rubrique est plus ancienne, mais sa case n'est pas perdue.
  UD.disconnect({ wipeLocal: false });
  await UD.initUserData(device('laptop'));
  let seen = 0;
  onAppliedChange(() => seen++);
  await UD.connect(secret);
  assert.ok(appliedOn(offerKey(660434)), 'l’offre cochée sur le téléphone arrive');
  assert.ok(appliedOn(companyKey('CHIC', 'fr:81065')), 'la structure cochée hors ligne reste');
  assert.ok(seen > 0, 'les cartes et la fiche ouvertes se mettent à jour');
  assert.deepEqual(Object.keys(await remote()).sort(), [companyKey('CHIC', 'fr:81065'), offerKey(660434)].sort(), 'renvoyée : la sauvegarde a les deux');

  // Décochée sur l'ordinateur : décochée sur le téléphone aussi.
  setApplied(offerKey(660434), false);
  UD.disconnect({ wipeLocal: false });
  await UD.connect(secret); // envoie le changement en attente
  UD.disconnect({ wipeLocal: false });
  await UD.initUserData(device('phone'));
  await UD.connect(secret);
  assert.equal(appliedOn(offerKey(660434)), null);
  assert.ok(appliedOn(companyKey('CHIC', 'fr:81065')));
  const sealed = [...server.values()][0].data;
  assert.ok(!Buffer.from(sealed, 'base64').toString('latin1').includes('chic'), 'chiffré : le serveur ne voit pas où tu as postulé');
  UD.disconnect();
});
