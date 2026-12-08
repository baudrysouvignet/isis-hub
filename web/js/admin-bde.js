// Administration : comptes du BDE et événements publiés (internal/bde). Le serveur ne garde de
// chaque compte qu'une empreinte de l'identifiant et le rôle écrit ici : la liste montre les rôles.

import { $, h, toast } from './core/dom.js';

async function call(path, body) {
  const res = await fetch(`api/bde/admin${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'X-Hub-Admin': '1', ...(body !== undefined && { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

const dayLabel = (day) => new Date(`${day}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
const range = (e) => `${e.start.replace(':', ' h ')} – ${e.end.replace(':', ' h ')}`.replace(/ h 00/g, ' h');

export function setupBdeAdmin() {
  const root = $('[data-acc="bde"]');
  if (!root) return { load() {} };
  const link = `${location.origin}/#bde`;
  $('[data-bde-link]', root).textContent = link;
  $('[data-bde-copy]', root).addEventListener('click', async () => {
    await navigator.clipboard?.writeText(link).catch(() => {});
    toast('Lien copié : envoie-le au compte du BDE.', 'check');
  });

  function render({ members = [], events = [] }) {
    $('[data-acc-sub="bde"]', root).textContent = `${members.length} compte${members.length > 1 ? 's' : ''} · ${events.length} événement${events.length > 1 ? 's' : ''} à venir`;
    $('[data-bde-members]', root).replaceChildren(
      ...(members.length
        ? members.map((m) =>
            h('li.adm-bde-row', {},
              h('div', {}, h('b', { text: m.role }), h('small', { text: `Ajouté le ${new Date(m.added).toLocaleDateString('fr-FR')}` })),
              h('button.btn.btn--sm.btn--danger-soft', { type: 'button', on: { click: () => removeMember(m) } }, 'Retirer'),
            ),
          )
        : [h('li.hint', { text: 'Aucun compte du BDE pour l’instant.' })]),
    );
    $('[data-bde-events]', root).replaceChildren(
      ...(events.length
        ? events.map((e) =>
            h('li.adm-bde-row', {},
              h('div', {}, h('b', { text: e.title }), h('small', { text: `${dayLabel(e.day)} · ${range(e)}${e.place ? ` · ${e.place}` : ''}${e.by ? ` · publié par ${e.by}` : ''}` })),
              h('button.btn.btn--sm.btn--danger-soft', { type: 'button', on: { click: () => removeEvent(e) } }, 'Retirer'),
            ),
          )
        : [h('li.hint', { text: 'Aucun événement à venir.' })]),
    );
  }

  async function load() {
    try {
      render(await call(''));
    } catch (err) {
      toast(`BDE indisponible : ${err.message}`, 'alert');
    }
  }
  async function removeMember(m) {
    if (!confirm(`Retirer le compte « ${m.role} » du BDE ? Il ne pourra plus publier, et sa session est fermée.`)) return;
    try {
      await call('/members/remove', { id: m.id });
      toast('Compte retiré du BDE.', 'check');
      load();
    } catch (err) {
      toast(err.message, 'alert');
    }
  }
  async function removeEvent(e) {
    if (!confirm(`Retirer « ${e.title} » de l’emploi du temps de tous ?`)) return;
    try {
      await call('/events/remove', { id: e.id });
      toast('Événement retiré.', 'check');
      load();
    } catch (err) {
      toast(err.message, 'alert');
    }
  }
  const form = $('[data-bde-add]', root);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try {
      await call('/members', { user: form.elements.user.value.trim(), role: form.elements.role.value.trim() });
      toast('Compte ajouté au BDE : envoie-lui le lien de l’Espace BDE.', 'check');
      form.reset();
      load();
    } catch (err) {
      toast(err.message, 'alert');
    }
  });
  return { load };
}
