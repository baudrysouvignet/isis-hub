// Notes (calculs de la maquette) et sauvegarde anonyme (chiffrement, fusion) : `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createGrades, f2, f1up, shortDate, period, semesterByDate, semesterSpans, adeCode, withPastTracks, splitBack, parseNum, gradeOn20, plural, andList } from '../web/js/core/grades.js';
import * as sync from '../web/js/net/sync.js';
import * as UD from '../web/js/core/userdata.js';

// Maquette de démonstration (même structure et mêmes notes que la maquette « 08-notes »).
const ev = (id, label, coef, date = '') => ({ id, label, coef, date });
const DEF = {
  rules: { ue: 10, matiere: 7 },
  semesters: [
    {
      id: 'S7',
      label: 'Semestre 7',
      start: '2026-09-01',
      end: '2027-01-31',
      ues: [
        { id: '7.1', name: 'SI de santé', coef: 6, matieres: [
          { id: 'interop', name: 'Interopérabilité', coef: 3, code: 'A4-1-ISI-2', evals: [ev('i1', 'Quiz FHIR', 1, '2026-11-05'), ev('i2', 'Projet HL7', 2, '2026-12-11'), ev('i3', 'Examen', 3, '2027-01-14')] },
          { id: 'bda', name: 'BDA', coef: 3, evals: [ev('b1', 'TD 1', 1), ev('b2', 'TD 2', 1), ev('b3', 'Examen', 2, '2027-01-12')] },
        ] },
        { id: '7.2', name: 'Sécurité', coef: 5, matieres: [
          { id: 'cyber', name: 'Cyber', coef: 3, evals: [ev('c1', 'TP', 1), ev('c2', 'Examen', 2)] },
          { id: 'dws', name: 'Web sécurisé', coef: 2, evals: [ev('d1', 'Projet', 2), ev('d2', 'Soutenance', 1)] },
        ] },
        { id: '7.3', name: 'IA', coef: 4, matieres: [{ id: 'ias', name: 'IA santé', coef: 4, evals: [ev('a1', 'TP 1', 1), ev('a2', 'Partiel', 2), ev('a3', 'Examen', 2, '2027-01-15')] }] },
        { id: '7.4', name: 'Gestion et langues', coef: 5, matieres: [
          { id: 'gpa', name: 'Agile', coef: 2, evals: [ev('g1', 'Examen', 1, '2026-11-19')] },
          { id: 'ang', name: 'Anglais', coef: 2, evals: [ev('e1', 'Oral', 1), ev('e2', 'Écrit', 2, '2027-01-08')] },
          { id: 'dro', name: 'Droit', coef: 1, evals: [ev('r1', 'Dossier', 1)] },
          { id: 'ptut', name: 'Projet tutoré', coef: 3, evals: [ev('p1', 'Jalon 1', 1), ev('p2', 'Jalon 2', 1), ev('p3', 'Soutenance', 2)] },
        ] },
      ],
    },
    { id: 'S8', label: 'Semestre 8', start: '2027-02-01', end: '2027-06-30', ues: [{ id: '8.1', name: 'Décisionnel', coef: 6, matieres: [{ id: 'bi', name: 'BI', coef: 3, evals: [ev('s8', 'Examen', 1)] }] }] },
  ],
};
const VALUES = { i1: 16, b1: 15, b2: 13.5, c1: 9, d1: 14, a1: 12.5, a2: 8.5, e1: 6.5, r1: 14, p1: 15 };

test('notes : moyennes identiques à la maquette', () => {
  const N = createGrades(DEF, { saved: { values: VALUES }, today: '2026-11-16' });
  const S = N.currentSem();
  assert.equal(S.id, 'S7');
  assert.equal(f2(N.avgS(S)), '12,25');
  assert.deepEqual(S.ues.map((U) => f2(N.avgU(U))), ['15,13', '11,00', '9,83', '12,00']);
  const st = N.semState(S);
  assert.equal(st.kind, 'fail');
  assert.deepEqual(st.failing.map((U) => U.id), ['7.3', '7.4'], '7.3 sous 10, 7.4 à cause de l’anglais sous 7');
  assert.equal(N.allEvals(S).length - st.rest, 10);
  assert.equal(Math.round(N.progress(S) * 100), 41);
});

test('notes : note nécessaire, coach et simulation', () => {
  const N = createGrades(DEF, { saved: { values: VALUES }, today: '2026-11-16' });
  const n = N.needFor('U:7.3', 10);
  assert.equal(n.state, 'need');
  assert.equal(f1up(n.x), '10,3', 'il faut 10,3 à l’examen (maquette)');
  assert.equal(N.needLine(n), 'Il te faut 10,3 à l’examen (coef 2).');
  const tips = N.coach(N.currentSem()).map((t) => t.t);
  assert.ok(tips.includes('UE 7.3 · 9,83 de moyenne'));
  assert.ok(tips.includes('Anglais · 6,5'));
  // La simulation ne touche jamais aux vraies notes ni à ce qui est enregistré.
  N.simOn = true;
  N.sim.a3 = 10.3;
  assert.equal(N.stU(N.UE_OF.ias), 'ok');
  N.simOn = false;
  assert.equal(N.stU(N.UE_OF.ias), 'fail');
  assert.equal(N.dump().values.a3, undefined);
  assert.equal(N.needFor('M:gpa', 7).state, 'need');
  assert.equal(N.needFor('S:S8', 10).state, 'need');
});

test('notes : saisies personnelles, notes ajoutées, valeurs hors bornes écartées', () => {
  const N = createGrades(DEF, {
    saved: { values: { i1: 25, b1: -2, c1: 'x', inconnu: 12, i2: 18 }, extra: [{ id: 'n1', mat: 'dro', label: 'Oral bonus', coef: 1, date: '2026-11-20', value: 16 }, { id: 'n2', mat: 'nexiste-pas', value: 3 }] },
    today: '2026-11-16',
  });
  assert.equal(N.real.i1, null, 'note > 20 refusée');
  assert.equal(N.real.b1, null, 'note < 0 refusée');
  assert.equal(N.real.i2, 18);
  assert.equal(N.avgM(N.MAT.dro), 16);
  assert.ok(!N.EV.n2, 'matière inconnue ignorée');
  const dump = N.dump();
  assert.deepEqual(dump.values, { i2: 18 });
  assert.equal(dump.extra[0].label, 'Oral bonus');
  assert.equal(N.nextEval(N.currentSem()).id, 'g1');
  assert.ok(N.isSoon(N.EV.g1));
  assert.equal(N.course('a4-1-isi-2').M.id, 'interop', 'lien avec le code ADE de la séance');
});

test('notes : dates et périodes en français', () => {
  assert.equal(shortDate('2027-01-14'), '14 janv.');
  assert.equal(shortDate(''), '');
  assert.equal(period(DEF.semesters[0]), 'sept. 2026 → janv. 2027');
  assert.equal(period(DEF.semesters[1]), 'févr. → juin 2027');
});

// ------------------------------------------------------------ sauvegarde anonyme

// Clés de compte (rendues par le serveur après un ticket CAS) : une par compte, jamais tirée du mot de passe.
const KA = 'A'.repeat(43);
const KB = 'B'.repeat(43);

test('sauvegarde : même identifiant pour le même compte, rien de lisible côté serveur, rien du mot de passe', async () => {
  assert.equal(sync.deriveSecret, undefined, 'plus aucune dérivation à partir du mot de passe');
  const a = await sync.credentials(await sync.accountSecret(KA));
  const b = await sync.credentials(await sync.accountSecret(KA));
  const c = await sync.credentials(await sync.accountSecret(KB));
  assert.equal(a.id, b.id, 'même clé de compte, même sauvegarde sur tous les appareils');
  assert.notEqual(a.id, c.id);
  assert.match(a.id, /^[0-9a-f]{64}$/);
  assert.match(a.auth, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(!a.id.includes('6c6d617274696e'), 'l’identifiant universitaire n’apparaît pas');

  const sealed = await sync.seal(a, { notes: { FIA4: { values: { i1: 16 } } } });
  assert.ok(!Buffer.from(sealed, 'base64').toString('latin1').includes('FIA4'), 'données chiffrées');
  assert.deepEqual(await sync.open(b, sealed), { notes: { FIA4: { values: { i1: 16 } } } });
  await assert.rejects(sync.open(c, sealed), 'une autre clé ne déchiffre pas');
  // Lié à l'identifiant : recopié sous un autre nom, le contenu est refusé.
  await assert.rejects(sync.open({ ...a, id: c.id }, sealed));
});

test('sauvegarde : fusion entre appareils, la modification la plus récente gagne', async () => {
  // Faux serveur en mémoire : même contrat que /api/vault.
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
  const secret = await sync.accountSecret(KA);
  const stored = [];
  const vault = { loadUserData: async () => null, saveUserData: (d) => stored.push(d) };

  // Appareil 1 : des notes, puis connexion → envoyées.
  await UD.initUserData(vault);
  UD.set('notes', { FIA4: { values: { i1: 16 } } });
  await UD.connect(secret);
  assert.equal(UD.syncStatus(), 'ok');
  assert.equal(server.size, 1);
  const [id] = server.keys();
  assert.match(id, /^[0-9a-f]{64}$/);

  // Appareil 2 (copie locale vide, règles de mails plus récentes) : récupère les notes, garde ses règles.
  UD.disconnect();
  await UD.initUserData(vault);
  UD.set('mail', { tags: [], rules: [], marks: {} });
  const seen = [];
  UD.onUserData((t) => seen.push(...t));
  await UD.connect(secret);
  assert.deepEqual(UD.get('notes'), { FIA4: { values: { i1: 16 } } });
  assert.ok(seen.includes('notes'));
  const remote = await sync.open(await sync.credentials(secret), server.get(id).data);
  assert.ok(remote.sections.mail && remote.sections.notes, 'le serveur a les deux rubriques, chiffrées');

  // Déconnexion : plus rien sur l'appareil, la sauvegarde reste.
  UD.disconnect();
  assert.equal(UD.get('notes'), null);
  assert.equal(server.size, 1);
  // Effacement complet.
  await UD.connect(secret);
  await UD.eraseEverywhere();
  assert.equal(server.size, 0);
});

// ------------------------------------------------------------ import JSON (administration)

import { normalizeImport, isoDate } from '../web/js/core/grades-import.js';

test('import : une classe, plusieurs classes, format de la démo', () => {
  const one = normalizeImport({ semesters: [{ label: 'Semestre 7', start: '2026-09-01', end: '2027-01-31', ues: [{ name: 'UE A', coef: '6', matieres: [{ name: 'Maths', coef: '2,5', code: 'a4-1-mat-1', evals: [{ label: 'Examen', coef: 2, date: '14 janv.' }] }] }] }] }, { currentClass: 'FIA4' });
  const M = one.FIA4.semesters[0].ues[0].matieres[0];
  assert.equal(one.FIA4.semesters[0].ues[0].id, '1.1');
  assert.equal(M.coef, 2.5);
  assert.equal(M.code, 'A4-1-MAT-1');
  assert.match(M.id, /^m-[a-z0-9]+$/);
  assert.equal(M.evals[0].date, '2027-01-14', 'janvier : année suivante');
  assert.deepEqual(one.FIA4.rules, { ue: 10, matiere: 7 });

  const many = normalizeImport({ FIE4: { semesters: [{ id: 'S7', start: '2026-09-01', end: '2027-01-31', ues: [] }] }, FIE5: { semesters: [{ id: 'S9', start: '2026-09-01', end: '2027-01-31', ues: [] }] } });
  assert.deepEqual(Object.keys(many), ['FIE4', 'FIE5']);

  const demo = normalizeImport({ grades: { year: 'FIA4 · 2026-2027', rules: { ue: 10, matiere: 7 }, semesters: [{ id: 'S7', label: 'Semestre 7', start: '2026-09-01', end: '2027-01-31', ues: [{ id: '7.1', name: 'SI', coef: 6, matieres: [{ id: 'interop', name: 'Interop', coef: 3, evals: [{ id: 's7-int-1', label: 'Quiz', coef: 1, value: 16, date: '5 nov.' }] }] }] }] } }, { currentClass: 'FIA4' });
  const e = demo.FIA4.semesters[0].ues[0].matieres[0].evals[0];
  assert.equal(e.id, 's7-int-1', 'identifiants valides gardés');
  assert.equal(e.date, '2026-11-05');
  assert.equal(e.value, undefined, 'aucune note d’étudiant importée');
});

test('import : erreurs claires', () => {
  assert.throws(() => normalizeImport([]), /objet JSON/);
  assert.throws(() => normalizeImport({ 'fia4 ': {} }), /classes invalides/);
  // Dates de semestre facultatives : le semestre en cours est choisi par l'étudiant.
  assert.doesNotThrow(() => normalizeImport({ semesters: [{ label: 'S7', ues: [] }] }, { currentClass: 'FIA4' }));
  assert.throws(() => normalizeImport({ FIA4: { ues: [] } }), /semesters/);
  // Identifiants en double : le second est renommé.
  const d = normalizeImport({ semesters: [{ start: '2026-09-01', end: '2027-01-31', ues: [{ name: 'U', coef: 1, matieres: [{ id: 'x', name: 'A', coef: 1, evals: [] }, { id: 'x', name: 'B', coef: 1, evals: [] }] }] }] }, { currentClass: 'FIA4' });
  const [a, b] = d.FIA4.semesters[0].ues[0].matieres;
  assert.notEqual(a.id, b.id);
  assert.equal(isoDate('14/01/2027'), '2027-01-14');
});

import { EXAMPLE } from '../web/js/admin-grades-example.js';

test('import : le JSON d’exemple de l’administration est valide et utilisable', () => {
  const { FIA4 } = normalizeImport(structuredClone(EXAMPLE), { currentClass: 'FIA4' });
  assert.equal(FIA4.semesters.length, 2);
  const ids = FIA4.semesters.flatMap((s) => s.ues.flatMap((u) => u.matieres.flatMap((m) => [m.id, ...m.evals.map((e) => e.id)])));
  assert.equal(new Set(ids).size, ids.length, 'identifiants uniques');
  assert.ok(ids.every((id) => /^[a-z0-9][a-z0-9-]{0,47}$/.test(id)), 'identifiants au format du serveur');
  const N = createGrades(FIA4, { today: '2026-11-16' });
  assert.equal(N.currentSem().id, 'S7');
  assert.equal(N.semState(N.currentSem()).kind, 'none');
});

test('sauvegarde : la classe suit l’étudiant, les notes attendent la lecture du serveur', async () => {
  const server = new Map();
  globalThis.fetch = async (_url, init) => {
    const { op, id, auth, v, data } = JSON.parse(init.body);
    const rec = server.get(id);
    const json = (status, body) => ({ status, json: async () => body });
    if (op === 'read') return rec ? json(200, { v: rec.v, data: rec.data }) : json(404, {});
    if (op === 'write') {
      if ((rec?.v ?? 0) !== v) return json(409, { v: rec.v, data: rec.data });
      server.set(id, { auth, v: v + 1, data });
      return json(200, { v: v + 1 });
    }
    return { status: 204, json: async () => null };
  };
  const secret = await sync.accountSecret(KA);
  const vault = { loadUserData: async () => null, saveUserData: () => {} };

  // Appareil 1 : classe choisie une fois connecté.
  UD.disconnect();
  await UD.initUserData(vault);
  assert.equal(UD.isReady(), false, 'pas de notes avant la lecture du serveur');
  await UD.connect(secret);
  assert.equal(UD.isReady(), true);
  UD.set('profile', { promo: 'FIE4', choice: { track: 'ia', group: '1' } });
  await new Promise((r) => setTimeout(r, 1700)); // envoi groupé

  // Navigation privée : rien sur l'appareil, la classe revient du serveur.
  UD.disconnect();
  await UD.initUserData(vault);
  assert.equal(UD.get('profile'), null);
  await UD.connect(secret);
  assert.deepEqual(UD.get('profile'), { promo: 'FIE4', choice: { track: 'ia', group: '1' } });
});

test('notes : semestre en cours choisi par l’étudiant, examens de l’emploi du temps reliés par code', () => {
  const N = createGrades(DEF, { saved: { values: VALUES }, today: '2026-11-16' });
  assert.equal(N.currentSem().id, 'S7', 'par défaut : le premier semestre');
  assert.equal(N.setCurrent('S8').id, 'S8', '« Terminer le semestre »');
  assert.equal(N.setCurrent('S99').id, 'S8', 'semestre inconnu ignoré');
  const again = createGrades(DEF, { saved: { values: VALUES }, current: 'S8', today: '2026-11-16' });
  assert.equal(again.currentSem().id, 'S8', 'repris de la sauvegarde');

  // BDA (code A4-1-BDA-1 ajouté ici) : « Examen » sans date + deux examens dans ADE.
  const def = structuredClone(DEF);
  def.semesters[0].ues[0].matieres[1].code = 'A4-1-BDA-1';
  def.semesters[0].ues[0].matieres[1].evals[2].date = '';
  const G = createGrades(def, { saved: { values: VALUES }, today: '2026-11-16' });
  G.setAdeExams({ 'A4-1-BDA-1': ['2027-01-12', '2026-12-03'], 'A4-1-ISI-2': ['2027-01-14'] });
  assert.equal(G.dateOf(G.EV.b3), '2026-12-03', 'la première date d’examen va à l’évaluation « Examen » sans date');
  assert.deepEqual(G.proposalsOf(G.MAT.bda).map((p) => p.date), ['2027-01-12'], 'l’examen en plus devient une proposition');
  assert.equal(G.proposalsOf(G.MAT.interop).length, 0, 'date déjà prévue dans la maquette : pas de doublon');
  assert.equal(G.dateOf(G.EV.i3), '2027-01-14');
  const next = G.nextEval(G.currentSem());
  assert.equal(next.id, 'g1', 'la prochaine évaluation tient compte des deux sources');
  const course = G.course('A4-1-BDA-1');
  assert.ok(course.evals.some((x) => x.proposal && x.date === '2027-01-12'), 'visible dans la fiche du cours');
});

test('import : maquette par parcours (FIE4:ia)', () => {
  const sem = { id: 'S7', label: 'Semestre 7', ues: [{ id: '7.1', name: 'IA', coef: 3, matieres: [{ name: 'ML', coef: 2, evals: [] }] }] };
  const out = normalizeImport({ FIE4: { semesters: [sem] }, 'FIE4:ia': { semesters: [sem] } });
  assert.deepEqual(Object.keys(out), ['FIE4', 'FIE4:ia']);
  assert.throws(() => normalizeImport({ 'FIE4:IA': { semesters: [sem] } }), /parcours/);
});

test('fréquentation : jeton du jour stable pour un compte, différent d’un jour ou d’un compte à l’autre', async () => {
  const a = await sync.accountSecret(KA);
  const b = await sync.accountSecret(KB);
  const ka = await sync.visitKey(a);
  const kb = await sync.visitKey(b);
  const t1 = await sync.visitToken(ka, '2026-11-18');
  assert.match(t1, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(await sync.visitToken(await sync.visitKey(a), '2026-11-18'), t1);
  assert.notEqual(await sync.visitToken(ka, '2026-11-19'), t1);
  assert.notEqual(await sync.visitToken(kb, '2026-11-18'), t1);
  const cred = await sync.credentials(a);
  assert.ok(!t1.includes(cred.id.slice(0, 22)) && t1 !== cred.auth.slice(0, 22));
});

test('examens signalés : un jeton par séance, stable sur tous les appareils, sans lien avec le reste', async () => {
  const a = await sync.accountSecret(KA);
  const b = await sync.accountSecret(KB);
  const uid = 'ADE6050524f445f494e555f54435f323032362d323032372d353536382d302d33';
  const t1 = await sync.examToken(await sync.examKey(a), uid);
  assert.match(t1, /^[A-Za-z0-9_-]{22}$/); // format attendu par le serveur (tokenRE)
  assert.equal(await sync.examToken(await sync.examKey(a), uid), t1); // autre appareil : même vote
  assert.notEqual(await sync.examToken(await sync.examKey(a), `${uid}x`), t1); // autre séance
  assert.notEqual(await sync.examToken(await sync.examKey(b), uid), t1); // autre étudiant
  // Ni le jeton du jour, ni l'identifiant de la sauvegarde ne permettent de le retrouver.
  assert.notEqual(await sync.visitToken(await sync.visitKey(a), uid), t1);
  const cred = await sync.credentials(a);
  assert.ok(!cred.id.includes(t1) && cred.auth.slice(0, 22) !== t1);
});

test('notes : une évaluation renommée par l’étudiant, rien que pour lui', () => {
  const N = createGrades(DEF, { saved: { values: VALUES }, today: '2026-11-16' });
  N.renameEval(N.EV.e1, 'Oral de présentation');
  assert.equal(N.EV.e1.label, 'Oral de présentation');
  const dump = N.dump();
  assert.deepEqual(dump.labels, { e1: 'Oral de présentation' });
  const again = createGrades(DEF, { saved: dump, today: '2026-11-16' });
  assert.equal(again.EV.e1.label, 'Oral de présentation');
  assert.equal(DEF.semesters[0].ues[3].matieres[1].evals[0].label, 'Oral', 'la maquette ne change pas');
  again.renameEval(again.EV.e1, '  ');
  assert.equal(again.EV.e1.label, 'Oral', 'nom vide : retour au nom de la maquette');
  assert.deepEqual(again.dump().labels, {});
});

test('notes : évaluation retirée de la maquette, la note saisie reste en note personnelle', () => {
  const before = createGrades(DEF, { saved: { values: VALUES }, today: '2026-11-16' });
  assert.equal(before.migrated, true, 'enregistrement sans « meta » : à réécrire une fois');
  const saved = before.dump();
  assert.deepEqual(saved.meta.c1, { mat: 'cyber', label: 'TP', coef: 1, date: '' });
  assert.equal(createGrades(DEF, { saved, today: '2026-11-16' }).migrated, false);
  // L'administration retire « TP » (c1) de Cyber.
  const def = structuredClone(DEF);
  const cyber = def.semesters[0].ues[1].matieres[0];
  cyber.evals = cyber.evals.filter((e) => e.id !== 'c1');
  const after = createGrades(def, { saved, today: '2026-11-16' });
  assert.equal(after.migrated, true);
  assert.equal(after.EV.c1.extra, true);
  assert.equal(after.EV.c1.label, 'TP');
  assert.equal(after.real.c1, 9);
  assert.equal(after.avgM(after.MAT.cyber), 9, 'la moyenne de la matière compte toujours la note');
  const kept = after.dump();
  assert.equal(kept.values.c1, undefined);
  assert.deepEqual(kept.extra.find((x) => x.id === 'c1'), { id: 'c1', mat: 'cyber', label: 'TP', coef: 1, date: '', value: 9 });
});

test('simulation : calculer avec les vraies notes n’efface ni les notes simulées ni les ajouts', () => {
  const N = createGrades(DEF, { saved: { values: VALUES }, today: '2026-11-16' });
  N.simOn = true;
  const e = N.addEval({ id: 'sim1', mat: 'cyber', label: 'Projet', coef: 1 }, true);
  N.sim[e.id] = 20;
  N.sim.c2 = 12;
  const withSim = N.avgM(N.MAT.cyber);
  assert.equal(N.withReal(() => N.avgM(N.MAT.cyber)), 9, 'vraies notes seules');
  assert.equal(N.simOn, true);
  assert.equal(N.avgM(N.MAT.cyber), withSim, 'la simulation est intacte');
  assert.ok(N.EV.sim1);
  N.simOn = false; // quitter la simulation, elle, efface tout
  assert.ok(!N.EV.sim1);
});

test('notes : coefficient d’une évaluation prévue changé par l’étudiant, rien que pour lui', () => {
  const N = createGrades(DEF, { saved: { values: VALUES }, today: '2026-11-16' });
  const M = N.MAT.cyber; // TP 9 (coef 1), Examen sans note : moyenne 9
  N.real.c2 = 15;
  assert.equal(N.avgM(M), 13); // (9×1 + 15×2) / 3
  N.recoefEval(N.EV.c1, 2); // le TP (contrôle continu) compte double pour cet étudiant
  assert.equal(N.avgM(M), 12); // (9×2 + 15×2) / 4
  const dump = N.dump();
  assert.deepEqual(dump.coefs, { c1: 2 });
  const again = createGrades(DEF, { saved: dump, today: '2026-11-16' });
  assert.equal(again.EV.c1.coef, 2);
  assert.equal(DEF.semesters[0].ues[1].matieres[0].evals[0].coef, 1, 'la maquette ne change pas');
  again.recoefEval(again.EV.c1, 1);
  assert.deepEqual(again.dump().coefs, {}, 'même coefficient que la maquette : rien à garder');
  again.recoefEval(again.EV.c1, -3);
  assert.equal(again.EV.c1.coef, 1, 'coefficient invalide : celui de la maquette');
});

test('notes : évaluations retirées par l’administration, les notes saisies restent (même sans méta)', () => {
  // L'administration retire toutes les évaluations prévues : la maquette les garde dans `retired`.
  const cleared = structuredClone(DEF);
  for (const S of cleared.semesters) for (const U of S.ues) for (const M of U.matieres) [M.retired, M.evals] = [M.evals, []];
  // Notes enregistrées avant `meta` (aucune description) : elles deviennent des notes personnelles.
  const N = createGrades(cleared, { saved: { values: VALUES }, today: '2026-11-16' });
  const S = N.currentSem();
  assert.equal(f2(N.avgS(S)), '12,25', 'mêmes moyennes : chaque note garde son coefficient');
  const quiz = N.MAT.interop.evals.find((e) => e.id === 'i1');
  assert.ok(quiz?.extra, 'le quiz est devenu une note personnelle');
  assert.equal(quiz.label, 'Quiz FHIR');
  assert.equal(N.real.i1, 16);
  assert.equal(N.MAT.interop.evals.length, 1, 'les évaluations sans note ne reviennent pas');
  // Et elles restent à la sauvegarde suivante.
  const again = createGrades(cleared, { saved: N.dump(), today: '2026-11-16' });
  assert.equal(f2(again.avgS(again.currentSem())), '12,25');
});

test('semestre en cours automatique : d’après les dates, sans « Terminer le … »', () => {
  const sems = [
    { id: 'S8', start: '2027-01-04', end: '2027-08-31' },
    { id: 'S7', start: '2026-09-01', end: '2027-01-03' },
  ];
  assert.equal(semesterByDate(sems, '2026-10-12').id, 'S7', 'pendant le S7');
  assert.equal(semesterByDate(sems, '2027-01-03').id, 'S7', 'dernier jour compris');
  assert.equal(semesterByDate(sems, '2027-01-04').id, 'S8', 'le S8 commence tout seul');
  assert.equal(semesterByDate(sems, '2027-09-15').id, 'S8', 'après l’année : le dernier terminé');
  assert.equal(semesterByDate(sems, '2026-08-20').id, 'S7', 'avant la rentrée : le premier à venir');
  const gap = [{ id: 'S7', start: '2026-09-01', end: '2026-12-20' }, { id: 'S8', start: '2027-01-11', end: '2027-06-30' }];
  assert.equal(semesterByDate(gap, '2026-12-28').id, 'S7', 'vacances : le semestre qui vient de finir');
  assert.equal(semesterByDate([{ id: 'S7', start: '2026-09-01', end: '2027-01-03' }, { id: 'S8', start: '', end: '' }], '2027-02-01'), null, 'un semestre sans dates : choix de l’étudiant');
  assert.equal(semesterByDate([], '2027-02-01'), null);
  // La date l’emporte sur un ancien choix enregistré (« current: S7 » gardé depuis janvier).
  const G = createGrades({ rules: { ue: 10, matiere: 7 }, semesters: [{ id: 'S7', ues: [] }, { id: 'S8', ues: [] }] }, { saved: { current: 'S7' }, current: semesterByDate(sems, '2027-02-01').id });
  assert.equal(G.currentSem().id, 'S8');
});

test('changement de parcours en cours d’année : le semestre passé reste visible, rien ne se perd', () => {
  const sem = (id, mat, evId) => ({ id, label: `Semestre ${id.slice(1)}`, ues: [{ id: `${id}.1`, name: 'UE', coef: 1, matieres: [{ id: mat, name: mat, coef: 1, evals: [{ id: evId, label: 'Examen', coef: 1, date: '' }] }] }] });
  const book = {
    'FIE4:ia': { rules: { ue: 10, matiere: 7 }, semesters: [sem('S7', 'ia7', 'e_ia7'), sem('S8', 'ia8', 'e_ia8')] },
    'FIE4:dev': { rules: { ue: 10, matiere: 7 }, semesters: [sem('S7', 'dev7', 'e_dev7'), sem('S8', 'dev8', 'e_dev8')] },
    'FIE3:ia': { rules: { ue: 10, matiere: 7 }, semesters: [sem('S7', 'x7', 'e_x7')] },
  };
  const meta = (mat) => ({ mat, label: 'Examen', coef: 1, date: '' });
  const saved = {
    'FIE3:ia': { values: { e_x7: 20 }, meta: { e_x7: meta('x7') }, labels: {}, coefs: {}, extra: [] }, // autre classe, lue en premier
    'FIE4:ia': { values: { e_ia7: 14 }, meta: { e_ia7: meta('ia7') }, labels: {}, coefs: {}, extra: [], current: 'S7' },
  };
  // En S8, l’étudiant est passé en développement : son S7 d’IA reste là, avec sa note.
  const v = withPastTracks({ key: 'FIE4:dev', book, saved, currentId: 'S8' });
  assert.deepEqual(v.sources, { S7: 'FIE4:ia' }, 'S7 repris du parcours IA, jamais d’une autre classe');
  assert.equal(v.def.semesters[0].ues[0].matieres[0].id, 'ia7');
  assert.equal(v.def.semesters[0].via, 'FIE4:ia');
  assert.equal(v.def.semesters[1].ues[0].matieres[0].id, 'dev8', 'S8 : la maquette actuelle');
  const N = createGrades(v.def, { saved: v.saved, current: 'S8' });
  assert.equal(N.dump().values.e_ia7, 14, 'la note de S7 est là');
  assert.equal(N.currentSem().id, 'S8');

  // Enregistrement : la note de S7 retourne sous « FIE4:ia », celle de S8 sous « FIE4:dev ».
  const dump = { values: { e_ia7: 15, e_dev8: 12 }, meta: { e_ia7: meta('ia7'), e_dev8: meta('dev8') }, labels: {}, coefs: {}, extra: [], current: 'S8' };
  const out = splitBack({ key: 'FIE4:dev', book, saved, sources: v.sources, model: v.def, dump });
  assert.deepEqual(out['FIE4:ia'].values, { e_ia7: 15 });
  assert.equal(out['FIE4:ia'].current, 'S7', 'la clé d’origine garde son propre semestre en cours');
  assert.deepEqual(out['FIE4:dev'].values, { e_dev8: 12 });
  assert.equal(out['FIE4:dev'].current, 'S8');
  assert.equal(out['FIE3:ia'], undefined, 'une autre classe n’est jamais touchée');

  // Relu après enregistrement : toujours la même vue.
  const again = withPastTracks({ key: 'FIE4:dev', book, saved: { ...saved, ...out }, currentId: 'S8' });
  assert.deepEqual(again.sources, { S7: 'FIE4:ia' });
  assert.equal(createGrades(again.def, { saved: again.saved, current: 'S8' }).dump().values.e_ia7, 15);

  // Pas de changement de parcours, ou semestre en cours = S7 : rien n’est repris.
  assert.deepEqual(withPastTracks({ key: 'FIE4:ia', book, saved, currentId: 'S8' }).sources, {});
  assert.deepEqual(withPastTracks({ key: 'FIE4:dev', book, saved, currentId: 'S7' }).sources, {});
  // Des notes déjà saisies en S7 sous le nouveau parcours : on garde les siennes.
  const own = { ...saved, 'FIE4:dev': { values: { e_dev7: 9 }, meta: { e_dev7: meta('dev7') }, labels: {}, coefs: {}, extra: [] } };
  assert.deepEqual(withPastTracks({ key: 'FIE4:dev', book, saved: own, currentId: 'S8' }).sources, {});
  // Sans rien de repris, l’enregistrement est le même qu’avant.
  assert.deepEqual(splitBack({ key: 'FIE4:ia', book, saved, sources: {}, model: book['FIE4:ia'], dump }), { 'FIE4:ia': dump });
});

test('semestres sans dates : tirées des cours de l’emploi du temps', () => {
  const mat = (code) => ({ id: code, code, evals: [] });
  const def = { semesters: [
    { id: 'S5', ues: [{ matieres: [mat('MAT51'), mat('MAT52'), mat('ANG')] }] },
    { id: 'S6', ues: [{ matieres: [mat('MAT61'), mat('ANG')] }] },
  ] };
  const days = {
    MAT51: ['2026-09-07', '2026-10-12', '2027-01-08'],
    MAT52: ['2026-09-08', '2027-01-12', '2027-06-15'], // rattrapage isolé en juin
    MAT61: ['2027-01-25', '2027-03-02', '2027-05-28'],
    ANG: ['2026-09-09', '2027-04-01'], // dans les deux semestres : pas compté
  };
  const spans = semesterSpans(def, days);
  assert.deepEqual(spans.S5, { start: '0000-01-01', end: '2027-01-24' }, 'le S5 dure jusqu’au premier cours du S6');
  assert.deepEqual(spans.S6, { start: '2027-01-25', end: '9999-12-31' }, 'le rattrapage de juin ne déplace pas la limite');
  const dated = def.semesters.map((S) => ({ id: S.id, ...spans[S.id] }));
  assert.equal(semesterByDate(dated, '2026-12-01').id, 'S5');
  assert.equal(semesterByDate(dated, '2027-01-18').id, 'S5', 'vacances entre les deux : le S5 reste');
  assert.equal(semesterByDate(dated, '2027-01-25').id, 'S6', 'le S6 commence avec son premier cours');
  assert.equal(semesterByDate(dated, '2026-08-28').id, 'S5', 'avant la rentrée');
  // Semestre de stage, sans cours : il commence après le dernier cours du précédent.
  const stage = { semesters: [{ id: 'S9', ues: [{ matieres: [mat('M91')] }] }, { id: 'S10', ues: [{ matieres: [mat('STAGE')] }] }] };
  assert.deepEqual(semesterSpans(stage, { M91: ['2026-09-07', '2027-02-26'] }).S10, { start: '2027-02-27', end: '9999-12-31' });
  assert.equal(semesterSpans(def, {}), null, 'aucun cours reconnu : choix de l’étudiant');
  assert.equal(semesterSpans(def, { AUTRE: ['2026-09-07'] }), null);
});

test('codes de matière : « A3-ISI1-1 » de la maquette est « A3-1-ISI-1 » d’ADE', () => {
  assert.equal(adeCode('A3-ISI1-1'), 'A3-1-ISI-1');
  assert.equal(adeCode('a4-tsi2-2'), 'A4-2-TSI-2');
  assert.equal(adeCode('FIA4-LSS2-10'), 'A4-2-LSS-10');
  assert.equal(adeCode('E4-1-ISI-2'), 'E4-1-ISI-2', 'déjà comme ADE : inchangé');
  assert.equal(adeCode(' MATH '), 'MATH');
  assert.equal(adeCode(null), '');
  const mat = (code) => ({ id: code, code, evals: [] });
  const def = { semesters: [{ id: 'S5', ues: [{ matieres: [mat('A3-ISI1-1')] }] }, { id: 'S6', ues: [{ matieres: [mat('A3-SF2-1')] }] }] };
  const spans = semesterSpans(def, { 'A3-1-ISI-1': ['2026-09-07', '2027-01-15'], 'A3-2-SF-1': ['2027-02-01', '2027-05-20'] });
  assert.equal(spans.S6.start, '2027-02-01', 'cours d’ADE reconnus avec les codes de la maquette');
  const G = createGrades({ rules: { ue: 10, matiere: 7 }, semesters: [{ id: 'S5', ues: [{ id: 'U', label: 'U', coef: 1, matieres: [{ id: 'm', label: 'Réseaux', code: 'A3-ISI1-1', coef: 1, evals: [{ id: 'e', label: 'Examen', coef: 1 }] }] }] }] });
  assert.equal(G.course('A3-1-ISI-1')?.M.id, 'm', 'fiche d’un cours d’ADE : la matière de la maquette');
});

test('saisie : note tapée lue strictement, « 15/40 » compte sur 40', () => {
  // Une note : virgule ou point, « 14, » pendant la frappe ; le reste est refusé au lieu d'être tronqué.
  assert.equal(parseNum('14,5'), 14.5);
  assert.equal(parseNum(' 14.5 '), 14.5);
  assert.equal(parseNum('14,'), 14);
  assert.equal(parseNum(',5'), 0.5);
  for (const bad of ['', 'abc', '12abc', '14,5,3', '-1', '1e1', '0x10']) assert.equal(parseNum(bad), null, bad);
  // Sur 20 : le champ « sur » (vide : 20), ou « 15/40 » dans le champ de la note.
  assert.equal(gradeOn20('14,5', ''), 14.5);
  assert.equal(gradeOn20('15/40', '20'), 7.5);
  assert.equal(gradeOn20('12', '40'), 6);
  assert.equal(gradeOn20('0', ''), 0);
  assert.equal(gradeOn20('20', ''), 20);
  for (const [v, out] of [['21', ''], ['12', '0'], ['12', 'abc'], ['5/0', ''], ['1/2/3', ''], ['12abc', ''], ['', '']]) assert.equal(gradeOn20(v, out), null, `${v} sur ${out}`);
  assert.equal(plural(1, 'note'), '1 note');
  assert.equal(plural(3, 'note'), '3 notes');
  assert.equal(andList(['S7']), 'S7');
  assert.equal(andList(['S7', 'S8']), 'S7 et S8');
  assert.equal(andList(['S9', 'S10', 'S11']), 'S9, S10 et S11');
});
