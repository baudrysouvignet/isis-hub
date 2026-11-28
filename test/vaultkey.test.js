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
    if (url === 'api/vault/key') return { ok: true, status: 200, json: async () => ({ k: 'c'.repeat(43) }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const k = await sync.accountKey('ST-123-abc');
  assert.deepEqual(calls[0].body, { ticket: 'ST-123-abc' }, 'ni identifiant ni mot de passe envoyés');
  const cred = await sync.credentials(await sync.accountSecret(k));
  assert.equal(await sync.pull(cred), null);
  assert.equal(calls[1].body.s, 3);
  assert.equal(calls[1].body.mig, undefined);
});
