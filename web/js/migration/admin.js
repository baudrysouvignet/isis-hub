// Déménagement des données (TEMPORAIRE, décembre 2026) : à retirer avec internal/migration, voir
// internal/migration/RETRAIT.md. Ce fichier n'est chargé par admin.js que si le serveur a l'outil
// allumé (MIGRATION=1) : sinon api/migration/status n'existe pas et rien d'ici ne s'affiche.
//
// Ancien serveur : « Exporter » télécharge l'archive des données, chiffrée avec une clé tirée de
// VAULT_PEPPER (une fois par démarrage).
// Nouveau serveur : « Importer » envoie cette archive ; le serveur la vérifie en entier, redémarre et
// l'installe avant d'ouvrir ses données, à la place de TOUTES celles qu'il avait. Tout ce qui vient du serveur est affiché comme
// du texte.

import { $, h, icon, toast } from '../core/dom.js';

const call = async (path, init = {}) => {
  const res = await fetch(`api/migration/${path}`, {
    ...init,
    headers: { 'X-Hub-Admin': '1', ...init.headers },
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return res;
};

const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

export default async function setupMigration(statusRes) {
  const page = $('[data-adm-page="vue"]');
  if (!page) return;
  let st = await statusRes.json();

  const line = h('p.hint', { attrs: { role: 'status', 'aria-live': 'polite' } });
  const exportBtn = h('button.btn.btn--primary.btn--sm', { type: 'button' }, icon('download', 'ic ic--sm'), 'Exporter les données');
  const file = h('input', { type: 'file', accept: '.chiffre', hidden: true });
  const pickBtn = h('button.btn.btn--sm', { type: 'button' }, icon('upload', 'ic ic--sm'), 'Choisir l’archive…');
  const importBtn = h('button.btn.btn--primary.btn--sm', { type: 'button', disabled: true }, 'Importer cette archive');
  const importRow = h('div.adm-actions', {}, file, pickBtn, h('span.spacer'), importBtn);
  const warn = h('p.adm-hint', { style: { 'margin-top': '12px' }, text: 'Ce Hub a déjà des données : importer une archive les remplace toutes (retours, contenus, emplois du temps, notes, stages, simulateur, sauvegardes). Ce qui n’est pas dans l’archive est effacé.' });

  const render = () => {
    const parts = [`Ce serveur : ${plural(st.files, 'fichier de données', 'fichiers de données')}, dont ${plural(st.backups, 'sauvegarde chiffrée', 'sauvegardes chiffrées')}.`];
    if (st.problem) parts.push(`Problème : ${st.problem}`);
    if (st.exported) parts.push('Export déjà fait depuis le dernier démarrage du serveur.');
    if (st.imported) parts.push('Import fait : le serveur redémarre.');
    line.textContent = parts.join(' ');
    exportBtn.disabled = st.exported || !!st.problem;
    warn.hidden = !st.hasData;
  };

  exportBtn.addEventListener('click', async () => {
    if (!confirm('Exporter toutes les données du Hub ? Le bouton ne servira qu’une fois jusqu’au prochain redémarrage du serveur.')) return;
    exportBtn.disabled = true;
    try {
      const res = await call('export', { method: 'POST' });
      const name = (res.headers.get('Content-Disposition') || '').match(/filename="([\w.-]+)"/)?.[1] || 'isis-hub-donnees.chiffre';
      const url = URL.createObjectURL(await res.blob());
      const a = h('a', { href: url, download: name, hidden: true });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      st = { ...st, exported: true };
      toast('Archive chiffrée téléchargée. Ne transmets jamais le poivre avec elle.', 'check');
    } catch (err) {
      toast(`Export impossible : ${err.message}`, 'alert');
      st = await call('status').then((r) => r.json()).catch(() => st);
    }
    render();
  });

  pickBtn.addEventListener('click', () => file.click());
  file.addEventListener('change', () => {
    const f = file.files[0];
    importBtn.disabled = !f;
    importBtn.textContent = f ? `Importer ${f.name}` : 'Importer cette archive';
  });

  importBtn.addEventListener('click', async () => {
    const f = file.files[0];
    if (!f || !confirm(`Importer ${f.name} ? Toutes les données actuelles de ce Hub seront remplacées par celles de l’archive, et ce qui n’y est pas sera effacé. Le serveur vérifie l’archive, redémarre et l’installe.`)) return;
    importBtn.disabled = pickBtn.disabled = true;
    try {
      const res = await call('import', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: f });
      const done = await res.json();
      st = { ...st, imported: true };
      render();
      line.textContent = `Archive vérifiée : ${plural(done.files, 'fichier', 'fichiers')}. Le serveur redémarre pour l’installer…`;
      await waitRestart();
      location.reload();
    } catch (err) {
      toast(`Import refusé : ${err.message}`, 'alert');
      importBtn.disabled = pickBtn.disabled = false;
    }
  });

  // Le serveur s'arrête une seconde après sa réponse ; Docker le relance. Il répond de nouveau quand
  // l'import est installé.
  async function waitRestart() {
    await new Promise((r) => setTimeout(r, 3000));
    for (let i = 0; i < 90; i++) {
      const ok = await fetch('healthz', { cache: 'no-store' }).then((r) => r.ok).catch(() => false);
      if (ok) return;
      await new Promise((r) => setTimeout(r, 2000));
    }
    line.textContent = 'Le serveur ne répond pas encore : s’il ne redémarre pas de lui-même, il faut le relancer.';
    throw new Error('serveur arrêté');
  }

  const panel = h('div.adm-accs', {},
    h('details.adm-acc', { open: true },
      h('summary', {},
        h('span.adm-mod-ic', {}, icon('folder', 'ic ic--sm')),
        h('span.adm-mod-t', {}, h('b', { text: 'Déménagement des données' }), h('span', { text: 'Outil temporaire, allumé par MIGRATION=1' })),
      ),
      h('div.adm-acc-b', {},
        h('p.adm-hint', { text: 'Ancien serveur : exporte l’archive de toutes les données (sauvegardes chiffrées comprises). Nouveau serveur, avec le même VAULT_PEPPER : importe-la, elle remplace tout ce qu’il avait. L’archive est chiffrée avec le poivre, qu’elle ne contient pas : sans lui, elle ne se lit pas. Une fois le déménagement fini, remettre MIGRATION=0.' }),
        line,
        h('div.adm-actions', {}, exportBtn),
        warn,
        importRow,
      ),
    ),
  );
  render();
  $('.adm-page-h', page).after(panel);
}
