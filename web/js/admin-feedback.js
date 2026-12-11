// Administration · Retours des étudiants (« Une idée ? ») : filtres par statut, recherche, liste et
// détail (statut, réponse visible dans « Mes propositions », note interne, suppression).
// Tout ce qui vient des étudiants est affiché comme du texte.

import { $$, h, icon, toast } from './core/dom.js';

const STATUSES = [
  ['new', 'Nouveau'],
  ['review', 'À l’étude'],
  ['planned', 'Planifié'],
  ['done', 'Fait'],
  ['declined', 'Refusé'],
];
const LAB = Object.fromEntries(STATUSES);
const TYP = { idea: 'Idée', better: 'Amélioration', bug: 'Bug', other: 'Autre' };
// Jour seulement : un retour ne garde pas l'heure (anonymat), et son jour est enregistré en UTC.
const dateFmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const shortFmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'Europe/Paris' });
const norm = (t) => (t ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const open = (f) => f.status === 'new' || f.status === 'review';

const sameDay = (a, b) => dateFmt.format(new Date(a)) === dateFmt.format(new Date(b));

export function setupFeedback({ root, app, api, onCount }) {
  const st = { status: 'open', q: '', sel: null };
  let items = [];
  // Réponses en cours, pas encore enregistrées, par retour : passer à un autre retour (ou à une
  // autre rubrique) ne les perd plus.
  const drafts = new Map();
  // Écritures (enregistrer, supprimer) : en cours, et compteur. Une relecture partie avant l'une
  // d'elles reviendrait avec l'état d'avant (statut, réponse effacée, retour supprimé) : ignorée.
  let writing = 0;
  let writes = 0;
  const filters = h('div.adm-chips', { role: 'group', attrs: { 'aria-label': 'Statut' } });
  const q = h('input.input.ed-q', { type: 'search', placeholder: 'Chercher un retour', attrs: { 'aria-label': 'Chercher un retour' } });
  const list = h('ul.rt-list');
  const detail = h('div.rt-detail');
  root.replaceChildren(
    h('div.adm-toolbar', {}, filters, h('label.ed-search', {}, icon('search', 'ic ic--sm'), q)),
    h('div.rt-wrap', {}, h('section.adm-card.rt-l', { attrs: { 'aria-label': 'Liste des retours' } }, list), h('section.adm-card.rt-d', { attrs: { 'aria-live': 'polite', 'aria-label': 'Retour choisi' } }, detail)),
  );
  q.addEventListener('input', () => {
    st.q = norm(q.value.trim());
    render();
  });

  const matches = (f, v) => (v === 'all' ? true : v === 'open' ? open(f) : f.status === v);

  // Téléphone et tablette : le retour choisi remplace la liste (classe rt-open). Il prend une entrée
  // d'historique : « Retour » du navigateur (ou Échap) revient à la liste, à la même place.
  const narrow = () => matchMedia('(max-width: 900px)').matches;
  let listY = 0;
  function openDetail(id) {
    st.sel = id;
    render();
    if (!narrow()) return;
    if (!app.classList.contains('rt-open')) {
      listY = scrollY;
      history.pushState({ rt: id }, '');
    }
    app.classList.add('rt-open');
    scrollTo(0, 0);
    detail.querySelector('.rt-title')?.focus({ preventScroll: true });
  }
  function closeDetail() {
    if (!app.classList.contains('rt-open')) return;
    app.classList.remove('rt-open');
    scrollTo(0, listY);
    list.querySelector('.rt-item.is-sel')?.focus({ preventScroll: true });
  }
  addEventListener('popstate', () => app.classList.contains('rt-open') && !history.state?.rt && closeDetail());
  const back = () => (history.state?.rt ? history.back() : closeDetail());
  root.addEventListener('keydown', (e) => e.key === 'Escape' && app.classList.contains('rt-open') && !e.defaultPrevented && back());

  function render() {
    renderList();
    renderDetail();
  }

  function renderList() {
    const opts = [['open', 'À traiter'], ...STATUSES, ['all', 'Tous']];
    filters.replaceChildren(
      ...opts.map(([v, lab]) =>
        h('button.adm-chip', { type: 'button', attrs: { 'aria-pressed': String(st.status === v) }, on: { click: () => ((st.status = v), render()) } }, lab, h('b', { text: String(items.filter((f) => matches(f, v)).length) })),
      ),
    );
    const shown = items.filter((f) => matches(f, st.status) && (!st.q || norm(`${f.title} ${f.desc} ${f.zone} ${f.id}`).includes(st.q)));
    list.replaceChildren(
      ...shown.map((f) =>
        h(
          'li',
          {},
          h(
            `button.rt-item${st.sel === f.id ? '.is-sel' : ''}`,
            { type: 'button', attrs: st.sel === f.id ? { 'aria-current': 'true' } : {}, on: { click: () => openDetail(f.id) } },
            h(
              'span.rt-top',
              {},
              h(`span.status.status--${f.status}`, { text: LAB[f.status] }),
              h('span.chip', { text: TYP[f.type] ?? f.type }),
              h('span.rt-date', { text: `#${f.id} · ${shortFmt.format(new Date(f.created))}` }),
              drafts.has(f.id) ? h('span.ed-tag.ed-tag--mod', { text: 'Brouillon' }) : null,
            ),
            h('b', { text: f.title }),
            f.desc ? h('span.rt-desc', { text: f.desc }) : null,
          ),
        ),
      ),
    );
    if (!shown.length) list.append(h('li.ed-empty', { text: !items.length ? 'Aucun retour pour l’instant.' : st.q ? 'Aucun retour ne correspond à ta recherche.' : st.status === 'open' ? 'Rien à traiter.' : 'Aucun retour avec ce statut.' }));
    onCount?.(items.filter((f) => f.status === 'new').length);
  }

  function renderDetail() {
    const f = items.find((x) => x.id === st.sel);
    if (!f) return detail.replaceChildren(h('p.adm-hint.rt-none', { text: items.length ? 'Choisis un retour dans la liste.' : 'Les retours envoyés depuis « Une idée ? » s’afficheront ici.' }));
    const d = drafts.get(f.id);
    const status = d?.status ?? f.status;
    const sel = h('select.input.select', { id: 'fb-st' }, ...STATUSES.map(([v, l]) => h('option', { value: v, text: l, selected: v === status })));
    const reply = h('textarea.input.textarea', { id: 'fb-rep', rows: 3, value: d?.reply ?? f.reply ?? '', placeholder: 'Visible par l’étudiant dans « Mes propositions ».', attrs: { maxlength: '1000' } });
    const note = h('textarea.input.textarea', { id: 'fb-note', rows: 2, value: d?.note ?? f.note ?? '', placeholder: 'Visible des admins seulement.', attrs: { maxlength: '1000' } });
    const save = h('button.btn.btn--primary', { type: 'button', text: 'Enregistrer' });
    const del = h('button.btn.btn--ghost.gr-danger', { type: 'button', text: 'Supprimer' });
    const pendingNote = h('span.hint.rt-unsaved', { text: 'Pas encore enregistré', hidden: !d });
    // Brouillon gardé tant qu'il diffère de ce qui est enregistré ; la liste le signale.
    const keep = () => {
      const v = { status: sel.value, reply: reply.value, note: note.value };
      const had = drafts.has(f.id);
      if (v.status === f.status && v.reply === (f.reply ?? '') && v.note === (f.note ?? '')) drafts.delete(f.id);
      else drafts.set(f.id, v);
      pendingNote.hidden = !drafts.has(f.id);
      if (had !== drafts.has(f.id)) renderList();
    };
    sel.addEventListener('change', keep);
    reply.addEventListener('input', keep);
    note.addEventListener('input', keep);
    detail.replaceChildren(
      h('button.btn.btn--ghost.btn--sm.rt-back', { type: 'button', on: { click: back } }, icon('back', 'ic ic--sm'), 'Liste'),
      h('p.rt-top', {}, h('span.chip', { text: TYP[f.type] ?? f.type }), h('span.rt-date', { text: `#${f.id} · ${f.zone}` })),
      h('h2.rt-title', { text: f.title, attrs: { tabindex: '-1' } }),
      ...(f.desc ? [h('p.rt-body.adm-desc', { text: f.desc })] : []),
      h(
        'dl.facts',
        {},
        h('div.fact', {}, h('dt', {}, icon('user', 'ic ic--sm'), 'Auteur'), h('dd', { text: 'Anonyme (aucun retour ne dit qui l’a écrit)' })),
        h('div.fact', {}, h('dt', {}, icon('clock', 'ic ic--sm'), 'Dates'), h('dd', { text: `Reçu le ${dateFmt.format(new Date(f.created))}${sameDay(f.updated, f.created) ? '' : ` · modifié le ${dateFmt.format(new Date(f.updated))}`}` })),
        h('div.fact', {}, h('dt', {}, icon('doc', 'ic ic--sm'), 'Appareil'), h('dd', { text: f.tech || 'Non joint' })),
      ),
      h('div.field', {}, h('label.label', { attrs: { for: 'fb-st' }, text: 'Statut' }), h('div.select-wrap', {}, sel, icon('chevDown', 'ic ic--sm select-chev'))),
      h('div.field', {}, h('label.label', { attrs: { for: 'fb-rep' }, text: 'Réponse à l’étudiant' }), reply),
      h('div.field', {}, h('label.label', { attrs: { for: 'fb-note' }, text: 'Note interne' }), note),
      h('div.adm-actions', {}, del, h('span.spacer'), pendingNote, save),
    );
    // Retour supprimé entre-temps (autre onglet) : il quitte la liste. Seulement sur « proposition
    // introuvable » : un 404 de session (administration coupée, voir api() dans admin.js) n'est pas
    // une suppression, et le brouillon doit rester là pour être renvoyé une fois reconnecté.
    const gone = (err) => {
      if (err.status !== 404 || !/introuvable/.test(err.message)) return false;
      items = items.filter((x) => x.id !== f.id);
      drafts.delete(f.id);
      st.sel = null;
      closeDetail();
      render();
      toast(`#${f.id} n’existe plus : supprimée entre-temps.`, 'alert');
      return true;
    };
    save.addEventListener('click', async () => {
      save.disabled = del.disabled = true;
      writing++;
      writes++;
      try {
        const saved = await api(`feedback/${f.id}`, { status: sel.value, reply: reply.value, note: note.value });
        items = items.map((x) => (x.id === saved.id ? saved : x));
        drafts.delete(saved.id);
        render();
        toast(`#${saved.id} enregistré · ${LAB[saved.status]}${saved.reply ? ', réponse visible par l’étudiant' : ''}`, 'check');
      } catch (err) {
        if (!gone(err)) toast(`Enregistrement impossible : ${err.message}`, 'alert');
      } finally {
        writing--;
        writes++;
        save.disabled = del.disabled = false;
      }
    });
    del.addEventListener('click', async () => {
      if (!confirm(`Supprimer définitivement la proposition #${f.id} « ${f.title} » ? Son auteur ne la verra plus dans « Mes propositions ».`)) return;
      save.disabled = del.disabled = true;
      writing++;
      writes++;
      try {
        await api(`feedback/${f.id}/delete`, {});
        items = items.filter((x) => x.id !== f.id);
        drafts.delete(f.id);
        st.sel = null;
        closeDetail();
        render();
        toast(`#${f.id} supprimée`, 'check');
      } catch (err) {
        if (!gone(err)) toast(`Suppression impossible : ${err.message}`, 'alert');
      } finally {
        writing--;
        writes++;
        save.disabled = del.disabled = false;
      }
    });
  }

  return {
    async load() {
      items = await api('feedback');
      if (st.sel == null && !narrow()) st.sel = items.find(open)?.id ?? null;
      render();
      return items;
    },
    /** Relit les retours (autre onglet, retour sur la rubrique) ; jamais par-dessus un brouillon. */
    async refresh() {
      if (drafts.size || writing) return;
      const at = writes;
      const next = await api('feedback').catch(() => null);
      if (!next || drafts.size || writing || at !== writes) return;
      items = next;
      if (st.sel != null && !items.some((x) => x.id === st.sel)) {
        st.sel = null;
        closeDetail();
      }
      render();
    },
    dirty: () => drafts.size > 0,
    newCount: () => items.filter((f) => f.status === 'new').length,
    openCount: () => items.filter(open).length,
    focusFirst: () => $$('.rt-item', list)[0]?.focus(),
  };
}
