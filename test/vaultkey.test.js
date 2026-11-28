// Sauvegarde anonyme avec clé de compte (3.1.1) : la page mêle au secret tiré du mot de passe une
// clé donnée par le serveur après un ticket CAS, et reprend une fois l'ancienne sauvegarde.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveSecret, credentials, upgradeSecret, seal } from '../web/js/net/sync.js';
import * as UD from '../web/js/core/userdata.js';

const K1 = 'a'.repeat(43);
const K2 = 'b'.repeat(43);

test('clé de compte : secret différent de l’ancien, stable, propre à chaque clé', async () => {
  const base = await deriveSecret('lmartin', 'Mot2passe!', 1000);
  const a = await upgradeSecret(base, K1);
  const b = await upgradeSecret(base, K1);
  const c = await upgradeSecret(base, K2);
  assert.equal(a.length, 96);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  const [old, cur] = [await credentials(base), await credentials(a)];
  assert.notEqual(old.id, cur.id, 'le nouvel emplacement ne se calcule pas sans la clé de compte');
});

/** Faux serveur : coffre courant (s: 2) et ancien coffre (lecture/effacement avec jeton). */
function fakeServer() {
  const cur = new Map();
  const old = new Map();
  const tokens = new Map();
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body });
    const res = (status, data) => ({ status, ok: status < 300, json: async () => data });
    if (body.s === 2) {
      const rec = cur.get(body.id);
      if (body.op === 'read') return rec ? res(200, { v: rec.v, data: rec.data }) : res(404, {});
      if (body.op === 'write') {
        if ((rec?.v ?? 0) !== body.v) return res(409, { v: rec?.v ?? 0, data: rec?.data ?? '' });
        cur.set(body.id, { v: body.v + 1, data: body.data, auth: body.auth });
        return res(200, { v: body.v + 1 });
      }
    }
    if (body.op === 'write') return res(410, {});
    if (tokens.get(body.mig) !== body.id) return res(404, {});
    const rec = old.get(body.id);
    if (!rec || rec.auth !== body.auth) return res(404, {});
    if (body.op === 'read') return res(200, { v: rec.v, data: rec.data });
    if (body.op === 'delete') {
      old.delete(body.id);
      tokens.delete(body.mig);
      return res(204, null);
    }
    return res(400, {});
  };
  return { cur, old, tokens, calls };
}

test('reprise : l’ancienne sauvegarde est lue une fois, reprise au nouvel emplacement, puis effacée', async () => {
  const srv = fakeServer();
  const base = await deriveSecret('lmartin', 'Mot2passe!', 1000);
  const legacyCred = await credentials(base);
  const oldValue = { sections: { notes: { ts: 10, data: { FIE4: { base: 15 } } } } };
  srv.old.set(legacyCred.id, { v: 3, auth: legacyCred.auth, data: await seal(legacyCred, oldValue) });
  srv.tokens.set('JETON', legacyCred.id);

  const stored = { data: null };
  await UD.initUserData({ loadUserData: async () => null, saveUserData: async (d) => (stored.data = d) });
  const secret = await upgradeSecret(base, K1);
  await UD.connect(secret, null, [{ bits: base, mig: 'JETON' }]);

  assert.deepEqual(UD.get('notes'), { FIE4: { base: 15 } }, 'données reprises');
  const curCred = await credentials(secret);
  assert.ok(srv.cur.has(curCred.id), 'écrites au nouvel emplacement');
  assert.equal(srv.old.size, 0, 'ancienne sauvegarde effacée après la reprise');
  assert.ok(
    srv.calls.filter((c) => c.body.id === legacyCred.id).every((c) => c.body.mig === 'JETON' && c.body.s === undefined),
    'l’ancien emplacement n’est touché qu’avec le jeton de reprise',
  );
  assert.ok(
    srv.calls.filter((c) => c.body.id === curCred.id).every((c) => c.body.s === 2 && !c.body.mig),
    'le nouvel emplacement est en schéma 2',
  );
  UD.disconnect();
});
