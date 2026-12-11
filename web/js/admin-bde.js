// Administration : comptes du BDE et événements publiés (internal/bde). Le serveur ne garde de
// chaque compte qu'une empreinte de l'identifiant et le rôle écrit ici : la liste montre les rôles.

import { $, h, toast } from './core/dom.js';
import { rangeLabel } from './core/bde.js';

async function call(path, body) {
  let res;
  try {
    res = await fetch(`api/bde/admin${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'X-Hub-Admin': '1', ...(body !== undefined && { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch {
    throw new Error('ISIS Hub ne répond pas : vérifie ta connexion, puis réessaie.');
  }
  const data = await res.json().catch(() => ({}));
  // Session d'administration finie (8 h, ou fermée ailleurs) : comme le reste de l'administration
  // (admin.js), on repasse par le Hub, qui redemande l'identité à l'université ; ou, si un envoi
  // vient d'échouer ou que des saisies attendent, un bandeau, sans quitter la page qui les perdrait.
  if (res.status === 401 || (res.status === 403 && /session/i.test(data.error ?? ''))) {
    onLost(body !== undefined);
    // (Envoi : message affiché seul ; lecture : après « BDE indisponible : ».)
    throw new Error(body !== undefined ? 'Session d’administration terminée : rien n’a été enregistré.' : 'session d’administration terminée');
  }
  if (!res.ok) throw new Error(cap(data.error || `ISIS Hub ne répond pas (erreur ${res.status}) : réessaie dans un instant.`));
  return data;
}
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
let onLost = () => location.assign('./#admin'); // remplacé par setupBdeAdmin({ onSessionLost })

const dayLabel = (day) => new Date(`${day}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
const range = rangeLabel; // « 8 h – 23 h 59 », comme dans le Hub (pas « 08 h »)

export function setupBdeAdmin({ onSessionLost } = {}) {
  const root = $('[data-acc="bde"]');
  if (!root) return { load() {}, dirty: () => false };
  if (onSessionLost) onLost = onSessionLost;
  const link = `${location.origin}/#bde`;
  $('[data-bde-link]', root).textContent = link;
  $('[data-bde-copy]', root).addEventListener('click', async () => {
    await navigator.clipboard?.writeText(link).catch(() => {});
    toast('Lien copié : envoie-le au compte du BDE.', 'check');
  });

  let known = new Set(); // empreintes des comptes déjà listés (un ajout en double change le rôle)
  function render({ members = [], events = [] }) {
    known = new Set(members.map((m) => m.id));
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
  let adding = false;
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (adding) return; // double clic
    const { user, role } = form.elements;
    // Champ vide : le curseur y va, sans aller-retour avec le serveur.
    for (const input of [user, role]) {
      if (input.value.trim()) continue;
      input.focus();
      return toast(input === user ? 'Indique l’identifiant universitaire du compte (ex. lmartin).' : 'Indique un rôle (ex. Pôle soirées).', 'alert');
    }
    adding = true;
    try {
      const m = await call('/members', { user: user.value.trim(), role: role.value.trim() });
      // Le serveur ne garde que l'empreinte de l'identifiant : un compte déjà du BDE garde sa place et
      // prend le nouveau rôle. Le dire, plutôt qu'« ajouté » (la liste ne s'allonge pas).
      toast(known.has(m.id) ? `Ce compte était déjà du BDE : son rôle devient « ${m.role} ».` : 'Compte ajouté au BDE : « Espace BDE » apparaîtra dans son menu du Hub.', 'check');
      form.reset();
      user.focus(); // prêt pour le compte suivant
      load();
    } catch (err) {
      toast(err.message, 'alert');
      if (/identifiant/i.test(err.message)) user.focus();
      else if (/rôle/i.test(err.message)) role.focus();
    } finally {
      adding = false;
    }
  });
  /** Identifiant ou rôle tapé et pas encore ajouté. */
  const dirty = () => [form.elements.user, form.elements.role].some((input) => input?.value.trim());
  return { load, dirty };
}
