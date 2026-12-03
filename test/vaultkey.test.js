// Sauvegarde anonyme (3.1.2) : le secret vient de la clé de compte rendue par le serveur après un
// ticket CAS validé par l'université. Rien n'est tiré du mot de passe.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as sync from '../web/js/net/sync.js';

test('clé de compte : secret stable, propre à chaque compte, sans aucune fonction de mot de passe', async () => {
  assert.equal(sync.deriveSecret, undefined);
  assert.equal(sync.upgradeSecret, undefined);
  const a = await sync.accountSecret('a'.repeat(43));
  const b = await sync.accountSecret('a'.repeat(43));
  const c = await sync.accountSecret('b'.repeat(43));
  assert.equal(a.length, 96);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
});

test('clé de compte : demandée avec le seul ticket CAS, appels au coffre en schéma 3', async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    if (url === 'api/vault/key') return { ok: true, status: 200, json: async () => ({ k: 'c'.repeat(43), c: 'preuve' }) };
    if (calls.at(-1).body.op === 'write') return { ok: true, status: 200, json: async () => ({ v: 1 }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const { k, c } = await sync.accountKey('ST-123-abc');
  assert.deepEqual(calls[0].body, { ticket: 'ST-123-abc' }, 'ni identifiant ni mot de passe envoyés');
  assert.equal(c, 'preuve');
  const cred = await sync.credentials(await sync.accountSecret(k));
  assert.equal(await sync.pull(cred), null);
  assert.equal(calls[1].body.s, 3);
  assert.equal(calls[1].body.mig, undefined);
  // Création (version 0) : avec la preuve ; écriture suivante : sans.
  await sync.push(cred, 0, { sections: {} }, { create: c });
  assert.equal(calls[2].body.c, 'preuve');
  await sync.push(cred, 1, { sections: {} }, { create: c });
  assert.equal(calls[3].body.c, undefined);
});

test('sauvegarde effacée (410) : erreur Deleted, jamais recréée en silence', async () => {
  globalThis.fetch = async () => ({ ok: false, status: 410, json: async () => ({ error: 'effacée' }) });
  const cred = await sync.credentials(await sync.accountSecret('d'.repeat(43)));
  await assert.rejects(sync.pull(cred), sync.Deleted);
  await assert.rejects(sync.push(cred, 0, { sections: {} }), sync.Deleted);
});

test('sauvegarde effacée sur un autre appareil : la copie d’ici est effacée, jamais renvoyée', async () => {
  const UD = await import('../web/js/core/userdata.js');
  let forgot = 0;
  const saved = [];
  const fakeVault = {
    loadUserData: async () => ({ sections: { memos: { ts: 1, data: { x: 'note de l’ancien appareil' } } } }),
    saveUserData: (d) => saved.push(d),
    forgetSync: () => forgot++,
  };
  const writes = [];
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    if (body.op === 'write') writes.push(body);
    return { ok: false, status: 410, json: async () => ({ error: 'effacée' }) };
  };
  await UD.initUserData(fakeVault);
  assert.ok(UD.get('memos'));
  const bits = await sync.accountSecret('e'.repeat(43));
  // Ouverture avec le secret gardé (sans connexion) : débranchée, secret oublié, rien d'écrit.
  await UD.connect(bits);
  assert.equal(UD.get('memos'), null, 'copie locale effacée');
  assert.equal(UD.isConnected(), false);
  assert.equal(forgot, 1, 'secret de la sauvegarde oublié');
  assert.equal(writes.length, 0, 'rien n’est recréé avec la vieille copie');
  // Après une vraie connexion : repart vide, la création porte « fresh » et la preuve.
  await UD.connect(bits, { fresh: true, create: 'preuve' });
  assert.equal(UD.isConnected(), true);
  globalThis.fetch = async (url, init) => {
    writes.push(JSON.parse(init.body));
    return { ok: true, status: 200, json: async () => ({ v: 1 }) };
  };
  UD.set('memos', { y: 'nouvelle note' });
  await new Promise((r) => setTimeout(r, 1700));
  assert.equal(writes.at(-1).fresh, true);
  assert.equal(writes.at(-1).c, 'preuve');
  UD.disconnect();
});
