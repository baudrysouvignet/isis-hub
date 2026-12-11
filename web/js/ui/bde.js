// Événements du BDE : dans l'emploi du temps de tous (ui/schedule.js les place, core/bde.js décide
// où), une fiche au toucher, un bandeau « Ce soir » qui reste jusqu'à la fin de la soirée même quand
// la tuile est passée au lendemain, et l'Espace BDE des comptes que l'administration a ajoutés.
//
// Rien n'est demandé au serveur sur l'étudiant : la liste des événements est publique (lue sans
// cookie). Ce qu'il masque reste dans ses données chiffrées (rubrique « bde »). L'Espace BDE ne
// s'ouvre qu'avec un ticket CAS validé par l'université (comme l'administration) ; l'entrée du
// menu ne se montre qu'au compte qui l'a déjà ouvert sur cet appareil.

import { $, h, icon, toast } from '../core/dom.js';
import * as UD from '../core/userdata.js';
import * as D from '../core/dates.js';
import * as B from '../core/bde.js';
import { prefs } from '../core/store.js';
import { modal, closeMenus } from './layout.js';

const DAY_TITLE = (day) => D.dayTitle(day);

export function createBde({ getTicket, mark, onChange, isSignedIn = () => true }) {
  let events = [];
  let syncSpace = () => {}; // Espace BDE ouvert : sa liste suit les événements relus (défini plus bas)
  const notify = () => {
    paintBanner();
    syncToggle();
    syncSpace();
    onChange?.();
  };

  // ------------------------------------------------------------ données

  /** Relit la liste publique ; vrai si elle a pu être lue. */
  async function load() {
    try {
      const res = await fetch('api/bde/events', { credentials: 'omit', cache: 'no-store' });
      if (!res.ok) return false;
      const data = await res.json();
      events = Array.isArray(data.events) ? data.events : [];
      notify();
      return true;
    } catch {
      return false; // hors ligne : les événements déjà lus restent
    }
  }
  setInterval(load, 20 * 60_000);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && load());

  const prefsOf = () => UD.get('bde') ?? {};
  // Événements du BDE : pour les étudiants connectés seulement ; sans compte, l'emploi du temps reste
  // celui des cours, sans rien d'autre.
  const shown = () => (isSignedIn() ? B.visible(events, prefsOf()) : []);
  const on = (day) => shown().filter((e) => e.day === day);
  UD.onUserData((touched) => touched.includes('bde') && notify());

  function hide(e) {
    const p = prefsOf();
    UD.set('bde', { ...p, hidden: [...new Set([...(p.hidden ?? []), e.id])].slice(-300) });
    notify();
    toast('Événement masqué · menu Affichage pour tout réafficher', 'eyeOff');
  }
  function setAll(visibleAll) {
    UD.set('bde', visibleAll ? { off: false, hidden: [] } : { ...prefsOf(), off: true });
    notify();
  }

  // Interrupteur « Événements du BDE » (menu Affichage) : allumé, tout est réaffiché. Sans compte, il
  // n'a pas de sens (pas d'événements) : caché. Des événements masqués un par un laissent l'interrupteur
  // allumé : une ligne dessous les compte et les réaffiche d'un geste.
  const toggle = $('[data-bde-toggle]');
  const toggleRow = toggle?.closest('label');
  const hiddenNote = h('p.bde-hidden-note', { hidden: true });
  toggleRow?.after(hiddenNote);
  function syncToggle() {
    if (!toggle) return;
    const p = prefsOf();
    toggle.checked = !p.off;
    if (toggleRow) toggleRow.hidden = !isSignedIn();
    const n = p.off || !isSignedIn() ? 0 : events.filter((e) => (p.hidden ?? []).includes(e.id)).length;
    hiddenNote.hidden = !n;
    hiddenNote.replaceChildren(
      ...(n
        ? [
            h('span', { text: `${n} événement${n > 1 ? 's' : ''} masqué${n > 1 ? 's' : ''}` }),
            h('button.bde-unhide', { type: 'button', on: { click: () => setAll(true) } }, 'Réafficher'),
          ]
        : []),
    );
  }
  toggle?.addEventListener('change', () => setAll(toggle.checked));
  UD.onUserData((touched) => touched.includes('bde') && syncToggle());
  syncToggle();

  // ------------------------------------------------------------ fiche

  const sheetEl = $('[data-bde-sheet]');
  const sheet = modal(sheetEl);
  let current = null;

  function ics(e) {
    const esc = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/[,;]/g, (c) => `\\${c}`).replace(/\n/g, '\\n');
    const stamp = (t) => `${e.day.replace(/-/g, '')}T${t.replace(':', '')}00`;
    const lines = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ISIS Hub//BDE//FR', 'BEGIN:VEVENT',
      `UID:bde-${e.id}@isis-hub`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')}`,
      `DTSTART:${stamp(e.start)}`, `DTEND:${stamp(e.end)}`,
      `SUMMARY:${esc(e.title)}`,
      e.place || e.address ? `LOCATION:${esc([e.place, e.address].filter(Boolean).join(', '))}` : '',
      e.desc ? `DESCRIPTION:${esc(e.desc)}` : '',
      e.link ? `URL:${e.link}` : '',
      'END:VEVENT', 'END:VCALENDAR',
    ].filter(Boolean);
    return lines.join('\r\n') + '\r\n'; // fins de ligne CRLF (RFC 5545)
  }
  function addToCalendar(e) {
    const url = URL.createObjectURL(new Blob([ics(e)], { type: 'text/calendar' }));
    // « Soirée de Noël » → « Soiree de Noel.ics » (les accents retirés, pas les lettres).
    const name = e.title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w\- ]+/g, '').trim();
    const a = h('a', { href: url, attrs: { download: `${name || 'evenement'}.ics` } });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  function open(e) {
    current = e;
    const body = $('[data-bde-body]', sheetEl);
    $('[data-bde-title]', sheetEl).textContent = e.title;
    $('[data-bde-sub]', sheetEl).textContent = `BDE ISIS · ${DAY_TITLE(e.day)}`;
    const fact = (ic, main, sub) => h('div.bde-fact', {}, icon(ic, 'ic ic--sm'), h('div', {}, h('span', { text: main }), sub ? h('small', { text: sub }) : null));
    const facts = h('div.bde-facts', {},
      fact('clock', `Arrivée ${B.timeLabel(e.start)} · fin ${B.timeLabel(e.end)}`, B.continues(e) ? 'Commence pendant la journée, continue le soir' : ''),
      e.place || e.address ? fact('pin', e.place || e.address, e.place ? e.address : '') : null,
      e.price ? fact('tag', e.price) : null,
    );
    const actions = h('div.bde-actions', {},
      e.link ? h('a.btn.btn--primary.btn--sm', { href: e.link, target: '_blank', rel: 'noopener noreferrer' }, 'Réserver', icon('ext', 'ic ic--xs')) : null,
      e.address ? h('a.btn.btn--sm', { href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([e.place, e.address].filter(Boolean).join(', '))}`, target: '_blank', rel: 'noopener noreferrer' }, icon('pin', 'ic ic--sm'), 'Itinéraire') : null,
      h('button.btn.btn--sm', { type: 'button', on: { click: () => addToCalendar(e) } }, icon('plus', 'ic ic--sm'), 'Ajouter à mon agenda'),
    );
    const hiding = h('div.bde-hide', {},
      h('button.btn.btn--ghost.btn--sm', { type: 'button', on: { click: () => (sheet.close(), hide(e)) } }, icon('eyeOff', 'ic ic--sm'), 'Masquer celui-ci'),
      h('button.btn.btn--ghost.btn--sm', { type: 'button', on: { click: () => (sheet.close(), setAll(false), toast('Événements du BDE masqués · menu Affichage pour les réafficher', 'eyeOff')) } }, 'Masquer tous les événements du BDE'),
    );
    let host = '';
    try {
      host = e.link ? new URL(e.link).host : '';
    } catch {}
    body.replaceChildren(
      facts,
      e.desc ? h('p.bde-desc', { text: e.desc }) : '',
      actions,
      host ? h('p.hint.bde-ext', { text: `« Réserver » ouvre ${host}, un site extérieur à ISIS Hub.` }) : '',
      hiding,
    );
    sheet.open();
  }

  // ------------------------------------------------------------ « Ce soir »

  // Bandeau au-dessus de la grille : la soirée du jour, jusqu'à sa fin. Discret dans la journée,
  // plus marqué à partir de 19 h, quand la tuile montre déjà le lendemain.
  // « Ce soir » seulement quand la tuile montre aujourd'hui ; sinon le jour en toutes lettres
  // (« Mardi soir ») : à 19 h la tuile est déjà sur le lendemain, et « ce soir » sous « demain »
  // ne disait plus de quel soir il s'agissait. La deuxième ligne dit où on en est (« Dans 50 min »,
  // « En cours »), ce qui ne peut être que ce jour-ci.
  const banner = h('div.bde-tonight', { hidden: true });
  let shownDay = null; // jour montré par la tuile (null : vue semaine)
  let shownIsHome = false; // ce jour est celui où la tuile s'ouvre d'elle-même (le lendemain après 19 h, lundi le week-end)
  let freeMode = false; // la tuile liste déjà les événements du jour montré (journée sans cours)
  function mountBanner(before) {
    before?.before(banner);
    paintBanner();
  }
  function setFree(free) {
    if (free === freeMode) return;
    freeMode = free;
    paintBanner();
  }
  function setShownDay(day, isHome = false) {
    if (day === shownDay && isHome === shownIsHome) return;
    shownDay = day;
    shownIsHome = isHome;
    paintBanner();
  }
  const delay = (d) => (d < 60 ? `${d} min` : `${Math.floor(d / 60)} h${d % 60 ? ` ${String(d % 60).padStart(2, '0')}` : ''}`);
  function paintBanner() {
    const { key, minutes } = D.paris(new Date());
    // Vue jour seulement : aujourd'hui, ou demain quand la tuile y est passée d'elle-même à 19 h. Ailleurs
    // (autre jour, autre semaine, vue semaine où la ligne du soir suffit), il n'a pas de sens.
    const relevant = shownDay === key || (shownIsHome && shownDay > key); // vendredi soir, week-end : lundi
    // Déjà dans la liste de la tuile quand elle montre aujourd'hui ; après 19 h (tuile passée au
    // lendemain), le bandeau reste le seul endroit où voir la soirée du jour.
    const list = relevant && !(freeMode && shownDay === key) ? B.tonight(shown(), key, minutes) : [];
    banner.hidden = !list.length;
    if (!list.length) return banner.replaceChildren();
    banner.classList.toggle('is-evening', minutes >= B.GRID_END);
    const label = shownDay === key ? 'Ce soir' : `${DAY_TITLE(key).split(' ')[0]} soir`;
    // Un seul bandeau, le prochain événement de la soirée ; les autres sont comptés (« +1 ») et sont
    // tous dans les lignes du soir, sous la grille.
    const e = list[0];
    const more = list.length - 1;
    const toStart = B.toMin(e.start) - minutes;
    const status = toStart <= 0 ? `En cours · jusqu’à ${B.timeLabel(e.end)}` : toStart <= 180 ? `Dans ${delay(toStart)} · ${B.rangeLabel(e)}` : B.rangeLabel(e);
    banner.replaceChildren(
      h('div.bde-tn',
        {},
        h('span.bde-tn-k', { text: label }),
        h('button.bde-tn-go', { type: 'button', on: { click: () => open(e) } },
          h('b', {}, h('span.bde-tag', { text: 'BDE', attrs: { 'aria-hidden': 'true' } }), e.title),
          h('small', { text: [status, e.place].filter(Boolean).join(' · ') }),
        ),
        more ? h('span.bde-tn-more', { text: `+${more}`, title: `Et ${more} autre${more > 1 ? 's' : ''} ce soir, sous la journée`, attrs: { 'aria-label': `et ${more} autre${more > 1 ? 's' : ''} ce soir` } }) : null,
        h('button.icon-btn.icon-btn--sm.bde-tn-x', { type: 'button', title: 'Masquer cet événement', attrs: { 'aria-label': `Masquer « ${e.title} »` }, on: { click: () => hide(e) } }, icon('x', 'ic ic--sm')),
      ),
    );
  }
  setInterval(paintBanner, 60_000);

  // ------------------------------------------------------------ Espace BDE

  const spaceEl = $('[data-bde-space]');
  // À l'ouverture : d'abord le récapitulatif (à venir), le formulaire seulement sur demande. La liste
  // est relue à chaque ouverture : un autre compte du BDE a pu publier, modifier ou retirer depuis.
  const space = modal(spaceEl, {
    onOpen: () => {
      flash.hidden = true;
      showSummary();
      load();
    },
  });
  const form = $('[data-bde-form]', spaceEl);
  const msg = $('[data-bde-msg]', spaceEl);
  // Message du formulaire lu par les lecteurs d'écran, et relié au champ en défaut (showProblem).
  msg.id ||= 'bde-msg';
  msg.setAttribute('aria-live', 'polite');
  const preview = $('[data-bde-preview]', spaceEl);
  for (const leg of spaceEl.querySelectorAll('[data-ic]')) leg.prepend(icon(leg.dataset.ic, 'ic ic--sm'));
  const dateBlock = (day) => h('span.bde-date', { attrs: { 'aria-hidden': 'true' } }, h('b', { text: day ? String(D.dayNumber(day)) : '–' }), h('small', { text: day ? D.MONTHS_SHORT[Number(day.slice(5, 7)) - 1] : '' }));
  const FIELDS = ['title', 'day', 'start', 'end', 'place', 'address', 'price', 'link', 'desc'];
  const weekday = (day) => D.dayTitle(day).split(' ')[0]; // « Jeudi »
  let role = '';
  let editing = null; // id de l'événement modifié
  let base = null; // l'événement tel qu'il était quand on a commencé à le modifier
  let touched = false; // formulaire commencé (gardé si on revient au récapitulatif ou si on ferme)
  const summaryEl = $('[data-bde-summary]', spaceEl);
  const editorEl = $('[data-bde-editor]', spaceEl);
  // Dans l'Espace (fenêtre au premier plan), une confirmation s'écrit ici : un toast passerait dessous.
  // Elle reste jusqu'au geste suivant : en disparaissant d'elle-même, elle ferait remonter la liste
  // sous le doigt.
  const flash = h('p.bde-flash', { hidden: true, attrs: { role: 'status' } });
  $('.bde-sum-head', summaryEl)?.after(flash);
  function say(text, kind = 'ok') {
    if (!spaceEl.open) return toast(text, kind === 'ok' ? 'check' : 'alert');
    flash.className = `bde-flash is-${kind}`;
    flash.textContent = text;
    flash.hidden = false;
  }
  // Récapitulatif et formulaire se partagent la zone qui défile : chacun s'ouvre en haut (sinon, après
  // « Publier » en bas du formulaire, la liste s'affichait au milieu, sans la confirmation).
  const scroller = $('.sheet-body', spaceEl);
  function showSummary(focusNew = false) {
    if (scroller) scroller.scrollTop = 0;
    editorEl.hidden = true;
    summaryEl.hidden = false;
    spaceEl.classList.remove('is-editing');
    renderSpace();
    if (focusNew) $('[data-bde-new]', spaceEl).focus({ preventScroll: true }); // le bouton touché a disparu
  }
  syncSpace = () => spaceEl.open && !summaryEl.hidden && renderSpace();
  function showEditor(e = null) {
    // Un événement commencé reste tel quel : le nouveau, ou celui qu'on modifiait (fenêtre fermée par
    // Échap, Retour ou un toucher à côté), tant qu'on rouvre le même.
    const keep = touched && (e ? e.id === editing : !editing);
    if (!keep) fill(e);
    flash.hidden = true;
    if (scroller) scroller.scrollTop = 0;
    summaryEl.hidden = true;
    editorEl.hidden = false;
    spaceEl.classList.add('is-editing');
    check();
    renderPreview();
    setTimeout(() => field('title').focus({ preventScroll: true }), 60);
  }
  $('[data-bde-new]', spaceEl).addEventListener('click', () => showEditor());
  $('[data-bde-back]', spaceEl).addEventListener('click', () => showSummary(true));

  async function bdeApi(path, body) {
    let res;
    try {
      res = await fetch(`api/bde/${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { 'X-Hub-Bde': '1', ...(body !== undefined && { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: 'same-origin',
        cache: 'no-store',
      });
    } catch {
      // Hors ligne, serveur arrêté : pas de « Failed to fetch » à l'écran.
      throw Object.assign(new Error('ISIS Hub ne répond pas : vérifie ta connexion, puis réessaie.'), { status: 0 });
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || `ISIS Hub ne répond pas (erreur ${res.status}) : réessaie dans un instant.`), { status: res.status, data });
    return data;
  }
  /**
   * Publication, modification, retrait : si la session de l'Espace a expiré (30 jours, ou fermée sur un
   * autre onglet), l'université confirme de nouveau l'identité, comme à l'ouverture, puis on réessaie
   * une fois. Un compte retiré du BDE entre-temps reçoit 403 (« ne fait pas partie du BDE »).
   */
  async function write(path, body) {
    try {
      return await bdeApi(path, body);
    } catch (err) {
      if (err.status !== 401) throw err;
      let ticket;
      try {
        ticket = await getTicket();
      } catch {
        throw err; // plus de session de l'université : l'Espace se rouvre depuis le menu
      }
      await bdeApi('join', { ticket });
      return bdeApi(path, body);
    }
  }
  /** Session perdue (401) ou compte retiré du BDE (403) : l'Espace se ferme, ce qui était écrit reste. */
  function lost(err) {
    space.close();
    if (err.status === 403) {
      prefs.set('bde-of', null);
      syncMenu();
      return toast(err.message, 'lock');
    }
    toast('Session de l’Espace BDE expirée : rouvre-le depuis ton menu, ce que tu as écrit est gardé.', 'lock');
  }

  /** Session de l'Espace BDE : celle de l'appareil, sinon un ticket CAS validé par l'université. */
  async function openSpace() {
    closeMenus();
    try {
      // Session d'un autre compte sur cet appareil (ordinateur partagé) : fermée, nouvelle preuve d'identité.
      if (prefs.get('bde-of', null) !== mark()) await bdeApi('leave', {}).catch(() => {});
      let who;
      try {
        who = await bdeApi('me');
      } catch (err) {
        if (err.status !== 401) throw err;
        who = await bdeApi('join', { ticket: await getTicket() });
      }
      role = who.role;
      prefs.set('bde-of', mark());
      syncMenu();
      space.open();
    } catch (err) {
      if (err.status === 403) {
        prefs.set('bde-of', null);
        syncMenu();
      }
      toast(err.status === 403 || err.status === 0 ? err.message : `Espace BDE indisponible : ${err.message}`, 'lock');
    }
  }

  // Entrée du menu du compte : seulement pour le compte qui a déjà ouvert l'Espace BDE ici.
  const menuItem = $('[data-open-bde]');
  function syncMenu() {
    if (menuItem) menuItem.hidden = !mark() || prefs.get('bde-of', null) !== mark();
  }
  menuItem?.addEventListener('click', (e) => {
    e.preventDefault();
    openSpace();
  });
  syncMenu();
  // Lien « #bde » collé dans un onglet où le Hub est déjà ouvert : rien ne se rechargeait (main.js ne le
  // lit qu'au chargement de la page).
  addEventListener('hashchange', () => {
    if (location.hash !== '#bde') return;
    history.replaceState(null, '', location.pathname + location.search);
    if (isSignedIn()) openSpace();
  });

  function field(name) {
    return form.elements[name];
  }
  function setMode(e) {
    $('[data-bde-submit]', spaceEl).textContent = e ? 'Enregistrer les changements' : 'Publier';
    $('[data-bde-form-h]', spaceEl).textContent = e ? 'Modifier l’événement' : 'Nouvel événement';
    $('[data-bde-cancel]', spaceEl).hidden = !e;
  }
  function fill(e = null) {
    editing = e?.id ?? null;
    base = e ? { ...e } : null;
    touched = false;
    for (const k of FIELDS) field(k).value = e?.[k] ?? '';
    const today = D.todayKey();
    // Le calendrier du téléphone ne propose que les jours possibles (le serveur refuse les autres).
    field('day').min = today;
    field('day').max = B.yearAfter(today);
    if (!e) {
      field('day').value = today;
      field('start').value = '20:00';
      field('end').value = '23:00';
    }
    setMode(e);
    showMsg();
    renderPreview();
  }
  /** L'événement modifié n'existe plus (retiré par un autre compte, ou passé) : la saisie devient un nouvel événement. */
  function becomeNew() {
    editing = null;
    base = null;
    setMode(null);
    showMsg('Cet événement n’existe plus : un autre compte du BDE l’a retiré, ou il est passé. Ce que tu as écrit est gardé : « Publier » le remet dans l’emploi du temps.', 'err');
  }

  /** Aperçu en direct : la carte telle que les étudiants la verront, et où elle apparaîtra. */
  function renderPreview() {
    const v = values();
    const day = /^\d{4}-\d{2}-\d{2}$/.test(v.day) ? v.day : null;
    const timed = /^\d{2}:\d{2}$/.test(v.start) && /^\d{2}:\d{2}$/.test(v.end) && B.toMin(v.end) > B.toMin(v.start);
    let host = '';
    try {
      host = v.link ? new URL(v.link).host : '';
    } catch {}
    const where = !timed ? '' : B.toMin(v.start) >= B.GRID_END ? 'Le soir : ligne sous la grille et « Ce soir »' : B.inEvening(v) ? 'Dans la journée, puis le soir' : 'Dans la grille de la journée';
    preview.replaceChildren(
      h('div.bde-pv-card', {},
        dateBlock(day),
        h('div.bde-pv-main', {},
          h('b.bde-pv-t', { text: v.title || 'Nom de l’événement', class: v.title ? '' : 'is-empty' }),
          h('span.bde-pv-l', { text: [day ? D.dayTitle(day) : '', timed ? B.rangeLabel(v) : ''].filter(Boolean).join(' · ') || 'Jour et horaires' }),
          v.place || v.address ? h('span.bde-pv-l', {}, icon('pin', 'ic ic--xs'), [v.place, v.address].filter(Boolean).join(' · ')) : null,
          h('span.bde-pv-chips', {},
            v.price ? h('span.bde-chip', { text: v.price }) : null,
            host ? h('span.bde-chip', {}, icon('ext', 'ic ic--xs'), host) : null,
          ),
        ),
      ),
      where ? h('p.bde-where', {}, icon('clock', 'ic ic--xs'), where) : '',
    );
  }
  function showMsg(text = '', kind = '', fix = null) {
    msg.replaceChildren();
    msg.hidden = !text;
    for (const k of FIELDS) {
      field(k).removeAttribute('aria-invalid');
      field(k).removeAttribute('aria-describedby');
    }
    if (!text) return;
    msg.className = `bde-msg is-${kind}`;
    msg.append(h('span', { text }));
    if (fix) msg.append(h('button.btn.btn--sm.btn--ghost', { type: 'button', on: { click: fix } }, 'Proposer un créneau libre'));
  }
  /** Problème sur un champ : dit, le champ marqué (lecteurs d'écran) et, à l'envoi, le curseur dedans. */
  function showProblem(p, focus = false) {
    showMsg(p.msg, 'err');
    field(p.field)?.setAttribute('aria-invalid', 'true');
    field(p.field)?.setAttribute('aria-describedby', msg.id);
    if (focus) field(p.field)?.focus();
  }
  const values = () => Object.fromEntries(FIELDS.map((k) => [k, field(k).value.trim()]));

  /**
   * Vérification immédiate de tout ce que le serveur refuserait (il vérifie de toute façon) : jour passé
   * ou trop lointain, fin avant l'arrivée ou déjà passée, lien, description ; puis jamais deux événements
   * du BDE en même temps.
   */
  function check() {
    const v = { ...values(), id: editing };
    const now = D.paris(new Date());
    const bad = B.problem(v, now.key, now.minutes);
    if (bad) return showProblem(bad);
    if (!v.day || !v.start || !v.end) return showMsg();
    const clash = events.find((e) => e.id !== editing && B.overlaps(e, v));
    if (clash) {
      return showMsg(`Chevauche « ${clash.title} » (${B.rangeLabel(clash)}) : deux événements du BDE ne peuvent pas avoir lieu en même temps.`, 'err', () => {
        const slot = B.freeSlot(events, v, v.day === now.key ? now.minutes : 0);
        if (!slot) return showMsg('Aucun créneau libre de la même durée ce jour-là : choisis un autre jour.', 'err');
        field('start').value = slot.start;
        field('end').value = slot.end;
        touched = true;
        check();
        renderPreview();
      });
    }
    const where = B.toMin(v.start) >= B.GRID_END ? 'dans la bande du soir et en « Ce soir »' : B.inEvening(v) ? 'dans la grille jusqu’à 19 h, puis dans la bande du soir' : 'dans la grille de la journée';
    showMsg(`Créneau libre : ${B.rangeLabel(v)}. Il apparaîtra ${where}.`, 'ok');
  }
  form.addEventListener('input', () => {
    touched = true;
    check();
    renderPreview();
  });
  $('[data-bde-cancel]', spaceEl).addEventListener('click', () => (fill(), showSummary(true)));

  function renderSpace() {
    $('[data-bde-role]', spaceEl).textContent = role ? `Compte du BDE · ${role}` : 'Compte du BDE';
    const list = $('[data-bde-list]', spaceEl);
    const upcoming = [...events].sort((a, b) => (a.day + a.start).localeCompare(b.day + b.start));
    list.replaceChildren(
      ...(upcoming.length
        ? upcoming.map((e) =>
            h('li.bde-row', { class: e.id === editing ? 'is-editing' : '' },
              dateBlock(e.day),
              h('div.bde-row-t', {},
                h('b', { text: e.title }),
                // La pastille dit déjà le jour et le mois ; l'horaire ne se coupe jamais (« 23 h » puis « 30 » à la ligne).
                h('small', {}, `${weekday(e.day)} · `, h('span.bde-nw', { text: B.rangeLabel(e) }), e.place ? ` · ${e.place}` : ''),
                e.id === editing && touched ? h('small.bde-row-draft', { text: 'Modification en cours, pas encore enregistrée' }) : null,
              ),
              h('span.bde-row-act', {},
                h('button.icon-btn.icon-btn--sm', { type: 'button', title: 'Modifier', attrs: { 'aria-label': `Modifier « ${e.title} »` }, on: { click: () => showEditor(e) } }, icon('pen', 'ic ic--sm')),
                h('button.icon-btn.icon-btn--sm.bde-del', { type: 'button', title: 'Retirer', attrs: { 'aria-label': `Retirer « ${e.title} »` }, on: { click: () => removeEvent(e) } }, icon('trash', 'ic ic--sm')),
              ),
            ),
          )
        : [h('li.bde-none', { text: 'Aucun événement à venir : le premier, c’est toi.' })]),
    );
  }

  async function removeEvent(e) {
    if (!confirm(`Retirer « ${e.title} » (${D.dayShort(e.day)}, ${B.rangeLabel(e)}) de l’emploi du temps de tous ?`)) return;
    try {
      await write('events/remove', { id: e.id });
      say('Événement retiré.');
    } catch (err) {
      if (err.status === 401 || err.status === 403) return lost(err);
      if (err.status === 404) say('Déjà retiré : un autre compte du BDE l’a fait, ou il est passé.', 'ok');
      else return say(`Impossible de retirer : ${err.message}`, 'err');
    }
    events = events.filter((x) => x.id !== e.id);
    if (editing === e.id) fill();
    notify();
    load(); // la liste à jour (un autre compte a pu changer autre chose)
  }

  /**
   * Avant d'enregistrer une modification : l'événement est-il toujours celui qu'on a ouvert ? Un autre
   * compte du BDE a pu le retirer ou le changer entre-temps ; sans cette vérification, sa version serait
   * écrasée sans que personne le sache. Vrai si on peut enregistrer.
   */
  async function stillSame() {
    if (!(await load())) return true; // hors ligne : le serveur dira
    const fresh = events.find((x) => x.id === editing);
    if (!fresh) {
      becomeNew();
      return false;
    }
    if (!FIELDS.some((k) => (fresh[k] ?? '') !== (base?.[k] ?? ''))) return true;
    if (confirm(`« ${fresh.title} » vient d’être modifié par un autre compte du BDE. Enregistrer quand même ta version (la sienne sera remplacée) ?`)) return true;
    fill(fresh);
    check();
    showMsg('Voici la version enregistrée par l’autre compte du BDE. Refais tes changements dessus si besoin.', 'err');
    return false;
  }

  let sending = false;
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (sending) return; // double clic, Entrée répétée
    const now = D.paris(new Date());
    const bad = B.problem(values(), now.key, now.minutes, true);
    if (bad) return showProblem(bad, true);
    const btn = $('[data-bde-submit]', spaceEl);
    sending = true;
    btn.disabled = true;
    btn.textContent = editing ? 'Enregistrement…' : 'Publication…'; // serveur lent : on voit que ça part
    try {
      if (editing && !(await stillSame())) return;
      const wasEditing = Boolean(editing);
      const saved = await write('events', { ...values(), id: editing ?? '' });
      events = [...events.filter((e) => e.id !== saved.id), saved];
      fill();
      showSummary(true);
      say(wasEditing ? 'Événement modifié.' : 'Événement publié : il est dans l’emploi du temps de tous.');
      notify();
    } catch (err) {
      if (err.status === 401 || err.status === 403) return lost(err);
      if (err.status === 409 && err.data?.with) {
        // Un autre compte du BDE vient de publier sur ce créneau : la liste le montre désormais.
        events = [...events.filter((e) => e.id !== err.data.with.id), err.data.with];
        notify();
        check();
        load();
        return;
      }
      if (editing && /introuvable/i.test(err.message)) {
        load();
        return becomeNew();
      }
      showMsg(err.message, 'err');
    } finally {
      sending = false;
      btn.disabled = false;
      setMode(editing); // libellé du bouton (« Publier » si la modification est devenue un nouvel événement)
    }
  });
  $('[data-bde-leave]', spaceEl).addEventListener('click', async () => {
    await bdeApi('leave', {}).catch(() => {});
    space.close();
    toast('Déconnecté de l’Espace BDE sur cet appareil.', 'check');
  });

  return { load, on, open, hide, mountBanner, setShownDay, setFree, openSpace, syncMenu, refresh: notify };
}
