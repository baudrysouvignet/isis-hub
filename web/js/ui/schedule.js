// Tuile « Emploi du temps » : vue jour (heure par heure) ou semaine, navigation sans limite,
// plein écran (toujours en vue semaine), glisser sur téléphone.

import { $, $$, h, icon, restartClass, clipFrom, lockScroll, motionOK, isTyping, EASE, EASE_IO } from '../core/dom.js';
import * as D from '../core/dates.js';
import { prefs } from '../core/store.js';
import { fetchSchedule } from '../portals/ade.js';
import { semesterAt } from '../portals/classes.js';
import { isEval, signalOf } from '../core/evals.js';
import { hasMemo } from '../core/memos.js';
import { hasMenu } from './crous.js';
import { rendusOn, rendusWeek, onRendus, openRendus } from '../core/rendus.js';
import * as B from '../core/bde.js';

// Créneau du Resto U' affiché chaque jour de cours (lundi – vendredi).
const LUNCH = { startMin: 12 * 60 + 30, endMin: 13 * 60 + 30 };

const GRID_START = 8 * 60; // la grille de la maquette couvre 8 h – 19 h, par pas de 5 minutes
const GRID_END = 19 * 60;
const EVENING = 19 * 60; // à partir de 19 h, la tuile s'ouvre sur le lendemain
const ROWS = (GRID_END - GRID_START) / 5;
const CHUNK_WEEKS = 6; // ADE est interrogé par blocs de 6 semaines
const EPOCH = '2024-01-01'; // un lundi : origine des blocs
const TYPE_TITLE = { CM: 'Cours magistral', TD: 'Travaux dirigés', TP: 'Travaux pratiques' };

// Sur téléphone, le sélecteur Jours / Semaine est masqué : vue jour, sauf en plein écran.
const phoneMQ = matchMedia('(max-width: 759.98px)');

const rowOf = (min) => Math.round((Math.min(Math.max(min, GRID_START), GRID_END) - GRID_START) / 5) + 1;
const toMin = (s) => {
  const [hh, mm] = s.split(':').map(Number);
  return hh * 60 + mm;
};

export function createSchedule({ app, matcher, onData, onOpen, onLunch, bde }) {
  const tile = $('.tile--edt');
  const cal = $('.cal', tile);
  const body = $('[data-swipe]', tile);
  const seg = $('.seg', tile);
  const cols = $$('.day-col', tile);
  const heads = $$('.cal-dh', tile);
  const dayBtns = $$('[data-day-btn]', tile);
  const homeBtn = $('[data-edt-home]', tile); // téléphone : revenir au jour d'aujourd'hui
  const nowline = $('[data-nowline]', tile);
  const nowTag = $('[data-now-tag]', tile);
  const note = $('[data-week-note]', tile);
  const status = $('[data-edt-status]', tile);
  const expandBtn = $('[data-expand]', tile);
  const sync = $('[data-sync="edt"]', tile);

  const bdeFree = h('div.bde-free', { hidden: true }); // événements du BDE sans cours à l'écran
  cal.append(bdeFree);
  let promo = null;
  let choice = {};
  let chunks = new Map(); // index → Promise<événements>
  const fetchedAt = new Map(); // index → date de lecture dans ADE
  let byDay = new Map(); // « AAAA-MM-JJ » → événements
  let monday = D.mondayOf(D.todayKey());
  let active = 0; // jour affiché en vue jour (0 = lundi)
  let viewBeforeExpand = 'day';
  let ghost = null;
  let renderToken = 0;

  // ------------------------------------------------------------ données

  const chunkOf = (mon) => Math.floor(D.daysBetween(EPOCH, mon) / 7 / CHUNK_WEEKS);
  const chunkStart = (i) => D.addDays(EPOCH, i * CHUNK_WEEKS * 7);

  function loadChunk(i) {
    if (!chunks.has(i)) {
      const first = chunkStart(i);
      const p = fetchSchedule(promo, first, D.addDays(first, CHUNK_WEEKS * 7 - 1), choice).then((events) => {
        fetchedAt.set(i, Date.now());
        for (let d = 0; d < CHUNK_WEEKS * 7; d++) byDay.delete(D.addDays(first, d)); // relecture : on remplace
        for (const ev of events) {
          if (!byDay.has(ev.day)) byDay.set(ev.day, []);
          byDay.get(ev.day).push(ev);
        }
        onData?.();
        return events;
      });
      p.catch(() => chunks.delete(i)); // un échec n'est pas mis en cache : on pourra réessayer
      chunks.set(i, p);
    }
    return chunks.get(i);
  }
  const ensureWeek = (mon) => loadChunk(chunkOf(mon));
  const eventsOn = (key) => byDay.get(key) ?? [];
  const weekEvents = (mon) => [0, 1, 2, 3, 4, 5, 6].flatMap((i) => eventsOn(D.addDays(mon, i)));

  /** Toutes les séances déjà chargées à partir d'un instant (pour Moodle et « prochain cours »). */
  function upcoming(from = new Date(), days = 14) {
    const out = [];
    const start = D.dayKey(from);
    for (let i = 0; i <= days; i++) out.push(...eventsOn(D.addDays(start, i)));
    return out.filter((ev) => ev.end > from).sort((a, b) => a.start - b.start);
  }

  /** Séances entre deux jours inclus, en chargeant les blocs manquants. */
  async function between(first, last) {
    for (let i = chunkOf(D.mondayOf(first)); i <= chunkOf(D.mondayOf(last)); i++) await loadChunk(i).catch(() => {});
    const out = [];
    for (let k = first; k <= last; k = D.addDays(k, 1)) out.push(...eventsOn(k));
    return out;
  }

  async function nextSchoolWeek(after) {
    for (let w = 1; w <= 26; w++) {
      const mon = D.addDays(after, 7 * w);
      await ensureWeek(mon);
      if (weekEvents(mon).some((ev) => D.weekday(ev.day) < 5)) return mon;
    }
    return null;
  }

  // ------------------------------------------------------------- rendu

  function moodleChip(ev) {
    const found = matcher.get(ev);
    if (!found) return null;
    const { course, approx } = found;
    const label = `Ouvrir le cours Moodle${approx ? ' (correspondance approximative)' : ''} : ${course.fullname}`;
    // Ouvre le cours dans le Hub (ui/moodle-view.js) ; Ctrl/Cmd + clic garde le lien Moodle.
    return h(
      'a.ev-mdl',
      { class: approx ? 'is-approx' : '', href: course.url, target: '_blank', rel: 'noopener', title: label, data: { moodleCourse: course.id }, attrs: { 'aria-label': label } },
      icon('book', 'ic ic--xs'),
      approx && h('span', { text: '≈', attrs: { 'aria-hidden': 'true' } }),
      icon('ext', 'ic ic--xs mdl-arrow'),
    );
  }

  /** Bloc « Resto U' » de 12 h 30 à 13 h 30 : ouvre le menu du jour. */
  function lunchEl(day) {
    const published = hasMenu(day);
    const el = h(
      'article.ev.ev--crous',
      {
        class: published ? '' : 'is-unpublished',
        data: { start: LUNCH.startMin, end: LUNCH.endMin, lunch: '1' },
        title: published ? 'Voir le menu du midi' : 'Menu pas encore publié',
      },
      h(
        'div.ev-in',
        {},
        h('div.ev-top', {}, h('span.crous-badge', { text: 'crous', attrs: { 'aria-hidden': 'true' } }), h('span.crous-when', { text: '12:30 – 13:30' })),
        h('h4.ev-title', { text: 'Resto U’ · menu du midi' }),
      ),
    );
    el.style.setProperty('grid-row', `${rowOf(LUNCH.startMin)} / ${rowOf(LUNCH.endMin)}`);
    el.prepend(h('button.ev-hit', { type: 'button', attrs: { 'aria-label': `Menu du Resto U’ de Castres, ${D.dayTitle(day)}` }, on: { click: () => onLunch?.(day) } }));
    return el;
  }

  function eventEl(ev) {
    if (ev.lunch) return lunchEl(ev.day);
    const kind = (ev.kind ?? 'autre').toLowerCase();
    const exam = ev.exam || isEval(ev); // repère personnel « examen » : même affichage qu'un examen ADE
    const signal = !exam && signalOf(ev); // signal de la classe : à part, jamais présenté comme sûr
    const memo = hasMemo(ev); // l'étudiant a écrit une note sur ce cours
    const el = h(
      'article.ev',
      { class: `ev--${ev.kind ? kind : 'cm'}`, data: { start: ev.startMin, end: ev.endMin } },
      h(
        'div.ev-in',
        {},
        h('span.room', {}, icon('pin', 'ic ic--xs room-pin'), h('span', { text: ev.room || 'Salle ?' })),
        h(
          'div.ev-main',
          {},
          h(
            'div.ev-top',
            {},
            ev.kind && h('span.type', { class: `type--${kind}`, text: ev.kind, title: TYPE_TITLE[ev.kind] }),
            exam && h('span.exam', {}, icon('alert', 'ic ic--xs'), 'Examen'),
            signal && h('span.exam.exam--signal', { title: `Signalé comme examen par ${signal.votes} camarade${signal.votes > 1 ? 's' : ''} (votes anonymes, non vérifiés)` }, icon('alert', 'ic ic--xs'), 'Examen ?'),
          ),
          h('h4.ev-title', { text: ev.title, title: ev.title }),
          h(
            'p.ev-meta',
            {},
            h('span.ev-time', { text: ev.time }),
            ev.teacher && h('span.ev-teacher', {}, icon('user'), ev.teacher),
            h('span.ev-group', { text: (ev.groups.length ? ev.groups : [promo]).join(' · ') }),
            ev.code && h('span.ev-code', { text: ev.code }),
          ),
          h('div.ev-foot'),
        ),
      ),
    );
    el.style.setProperty('grid-row', `${rowOf(ev.startMin)} / ${Math.max(rowOf(ev.endMin), rowOf(ev.startMin) + 1)}`);
    el.prepend(
      h('button.ev-hit', {
        type: 'button',
        attrs: { 'aria-label': `Détails : ${ev.title}, ${ev.time}, salle ${ev.room || 'inconnue'}${ev.teacher ? `, ${ev.teacher}` : ''}${memo ? ', tu as une note sur ce cours' : ''}` },
        on: { click: () => onOpen?.(ev) },
      }),
    );
    // En haut à droite : un petit crayon si l'étudiant a écrit une note sur ce cours, puis Moodle.
    const chip = moodleChip(ev);
    const mark = memo && h('span.ev-memo', { title: 'Tu as écrit une note sur ce cours', attrs: { 'aria-hidden': 'true' } }, icon('pen', 'ic ic--xs'));
    if (chip || mark) {
      el.classList.toggle('has-mdl', Boolean(chip));
      el.classList.toggle('has-memo', Boolean(mark));
      el.prepend(h('div.ev-corner', {}, mark, chip));
    }
    return el;
  }

  /** Répartit les séances qui se chevauchent sur plusieurs colonnes (avec le Resto U' les jours de cours). */
  function layoutDay(col, events, day) {
    // Resto U' : jours de cours seulement, à partir d'aujourd'hui.
    if (events.length && D.weekday(day) < 5 && day >= D.todayKey()) {
      events = [...events, { lunch: true, day, ...LUNCH }].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);
    }
    const lanes = [];
    const placed = events.map((ev) => {
      let lane = lanes.findIndex((end) => end <= ev.startMin);
      if (lane < 0) lane = lanes.push(0) - 1;
      lanes[lane] = ev.endMin;
      return { ev, lane };
    });
    // Événements du BDE (core/bde.js) : jamais par-dessus un cours. S'il en croise un, couloir étroit
    // à droite (une piste de plus dans la colonne, que les cours ne prennent pas) ; sur un créneau
    // libre, toute la largeur. Après 19 h : une rangée de plus sous la grille, par événement.
    const extra = bde?.on(day) ?? [];
    const courses = events.map((ev) => ({ startMin: ev.startMin, endMin: ev.endMin }));
    const inGrid = extra.map((e) => ({ e, part: B.gridPart(e) })).filter((x) => x.part);
    const laneBde = inGrid.some((x) => B.crossesCourse(x.part, courses));
    const tracks = lanes.length > 1 ? `repeat(${lanes.length}, minmax(0, 1fr))` : '';
    col.style.setProperty('grid-template-columns', laneBde ? `${tracks || 'minmax(0, 1fr)'} var(--bde-lane)` : tracks);
    const laneParts = inGrid.filter((x) => B.crossesCourse(x.part, courses)).map((x) => x.part);
    for (const { ev, lane } of placed) {
      const el = eventEl(ev);
      // Une séance seule sur son créneau prend toute la largeur.
      const overlaps = placed.some((o) => o.ev !== ev && o.ev.startMin < ev.endMin && ev.startMin < o.ev.endMin);
      if (lanes.length > 1 && overlaps) el.style.setProperty('grid-column', String(lane + 1));
      // Croisé par un événement du BDE : laisse son couloir libre ; sinon toute la largeur.
      else if (laneParts.some((p) => p.start < ev.endMin && ev.startMin < p.end)) el.style.setProperty('grid-column', '1 / -2');
      col.append(el);
    }
    for (const { e, part } of inGrid) col.append(bdeEl(e, part, B.crossesCourse(part, courses)));
    // Le vendredi, les événements du week-end (la grille s'arrête au vendredi) : en lignes du soir,
    // avec leur jour (« Sam. 20 h »).
    const weekend = D.weekday(day) === 4 && bde ? [...bde.on(D.addDays(day, 1)), ...bde.on(D.addDays(day, 2))] : [];
    const evening = [...extra.filter(B.inEvening), ...weekend];
    col.classList.toggle('has-evening', evening.length > 0);
    col.style.setProperty('grid-template-rows', evening.length ? `repeat(132, var(--slot)) repeat(${evening.length}, auto)` : '');
    evening.forEach((e, i) => col.append(bdeEveningEl(e, 133 + i, e.day !== day)));
  }

  /** Événement du BDE dans la grille : couloir étroit (croise un cours) ou bloc pleine largeur. */
  function bdeEl(e, part, lane) {
    const label = `${e.title}, ${B.rangeLabel(e)}${e.place ? `, ${e.place}` : ''} : événement du BDE`;
    const el = h(
      'button.ev.ev--bde',
      { type: 'button', class: lane ? 'is-lane' : 'is-full', title: `${e.title} · ${B.rangeLabel(e)}`, data: { start: part.start, end: part.end, bde: e.id }, attrs: { 'aria-label': label }, on: { click: () => bde.open(e) } },
      h('span.bde-dot', { attrs: { 'aria-hidden': 'true' } }),
      h('span.bde-t', { text: e.title }),
      h('span.bde-m', { text: [B.rangeLabel(e), e.place].filter(Boolean).join(' · ') }),
    );
    el.style.setProperty('grid-row', `${rowOf(part.start)} / ${rowOf(part.end)}`);
    if (lane) el.style.setProperty('grid-column', '-2 / -1');
    return el;
  }

  /** Événement du BDE le soir : une ligne sous la grille (« → 21 h … (suite) » s'il a commencé avant 19 h). */
  function bdeEveningEl(e, row, otherDay = false) {
    const goesOn = !otherDay && B.continues(e);
    const dayTag = otherDay ? `${D.DAYS[D.weekday(e.day)].slice(0, 3).replace(/^./, (c) => c.toUpperCase())}. ` : '';
    const el = h(
      'button.ev.ev--bde-eve',
      { type: 'button', data: { start: B.toMin(e.start), end: B.toMin(e.end), bde: e.id }, attrs: { 'aria-label': `${e.title}, ${B.rangeLabel(e)}${e.place ? `, ${e.place}` : ''} : événement du BDE, le soir` }, on: { click: () => bde.open(e) } },
      h('span.bde-eve-h', { text: goesOn ? `→ ${B.timeLabel(e.end)}` : `${dayTag}${B.timeLabel(e.start)}` }),
      h('span.bde-eve-t', { text: goesOn ? `${e.title} (suite)` : e.title }),
    );
    el.style.setProperty('grid-row', String(row));
    return el;
  }

  // Rien à l'écran (journée libre, jours affichés sans cours, semaine sans cours à l'école) : la
  // grille des heures disparaît et il ne reste que la carte, au lieu d'une grille vide de 8 h à 19 h
  // qui défilait sous elle (sur téléphone, deux fois sa hauteur). Jours affichés : la semaine entière
  // en vue semaine ; en vue jour, 1, 2 ou 3 selon la largeur (fenêtres in-2, in-3 de setWindows).
  function markFree() {
    const k = visibleDays();
    const shown = tile.dataset.view === 'week' ? null : k === 3 ? 'in-3' : k === 2 ? 'in-2' : 'is-active';
    const empty = cols.every((c, i) => (shown && !c.classList.contains(shown)) || !eventsOn(D.addDays(monday, i)).length);
    tile.classList.toggle('is-free', chunks.has(chunkOf(monday)) && empty);
    // Sans cours, plus de grille : les événements du BDE des jours affichés passent en liste sous la carte.
    const days = cols.map((c, i) => (!shown || c.classList.contains(shown) ? D.addDays(monday, i) : null)).filter(Boolean);
    if (days.includes(D.addDays(monday, 4))) days.push(D.addDays(monday, 5), D.addDays(monday, 6)); // le week-end avec le vendredi
    const list = tile.classList.contains('is-free') && bde ? days.flatMap((d) => bde.on(d)) : [];
    bdeFree.hidden = !list.length;
    bdeFree.replaceChildren(
      ...(list.length
        ? [
            h('p.bde-free-h', { text: 'Au BDE' }),
            ...list.map((e) =>
              h('button.bde-free-row', { type: 'button', on: { click: () => bde.open(e) } },
                h('span.bde-free-d', { text: `${D.dayShort(e.day)} · ${B.rangeLabel(e)}` }),
                h('b', { text: e.title }),
                e.place ? h('small', { text: e.place }) : null,
              ),
            ),
          ]
        : []),
    );
  }

  function dayEmpty(key) {
    const next = upcoming(new Date(`${D.addDays(key, 1)}T00:00:00Z`), 21)[0];
    return h(
      'div.empty.day-empty',
      {},
      h('span.empty-ic', {}, icon('coffee', 'ic ic--lg')),
      h('h3', { text: key === D.todayKey() ? 'Aucun cours aujourd’hui' : 'Aucun cours ce jour-là' }),
      h('p', { text: `Rien n’est prévu à l’emploi du temps de ${promo}.` }),
      next &&
        h(
          'div.next-up',
          {},
          h('span.room', {}, icon('pin', 'ic ic--xs room-pin'), h('span', { text: next.room || '?' })),
          h('div', {}, h('b', { text: next.title }), h('span', { text: `Prochain cours · ${D.dayShort(next.day)}, ${D.hourLabel(next.startMin)}` })),
        ),
    );
  }

  function labels() {
    const key = D.addDays(monday, active);
    const today = D.todayKey();
    const wn = D.isoWeek(monday);
    // « Mercredi 30 septembre », ou « Mer. 30 sept. » sur téléphone (à droite du titre de la tuile).
    const short = `${D.DAYS[D.weekday(key)].slice(0, 3)}. ${D.dayNumber(key)} ${D.MONTHS_SHORT[Number(key.slice(5, 7)) - 1]}`;
    $('[data-day-title]', tile).replaceChildren(h('span.d-l', { text: D.dayTitle(key) }), h('span.d-s', { text: short[0].toUpperCase() + short.slice(1) }));
    // « semaine 50 », « S50 » sur téléphone (à droite de « Emploi du temps », la place est comptée).
    $('[data-day-sub]', tile).replaceChildren(
      key === today ? 'aujourd’hui · ' : key === D.addDays(today, 1) ? 'demain · ' : '',
      h('span.sem-l', { text: 'semaine ' }),
      h('span.sem-s', { text: 'S' }),
      String(wn),
    );
    $('[data-week-title]', tile).textContent = `Semaine ${wn}`;
    $('[data-week-range]', tile).textContent = D.weekRange(monday);
    $('[data-week-chip]', tile).textContent = `S${wn}`;
    // Le bouton de retour dit où il mène : aujourd'hui, demain (dès 19 h) ou lundi (week-end).
    const hk = homeKey();
    $('[data-nav="0"]', tile).textContent = hk === today ? 'Aujourd’hui' : hk === D.addDays(today, 1) ? 'Demain' : 'Lundi';
    // Téléphone (sans flèches) : dès qu'on s'est éloigné du jour montré à l'ouverture (le prochain
    // jour d'école le soir et le week-end), « Aujourd'hui » prend la place de la date en haut à
    // droite, avec une flèche vers lui : ← quand on regarde plus tard, → quand on regarde plus tôt.
    tile.classList.toggle('is-away', key !== hk);
    bde?.setShownDay(tile.dataset.view === 'week' ? null : key, key === hk); // « Ce soir » ou « Mardi soir »
    if (key !== hk) homeBtn.replaceChildren(...(key > hk ? [icon('back', 'ic ic--xs'), 'Aujourd’hui'] : ['Aujourd’hui', icon('arrRight', 'ic ic--xs')]));
    markFree();
    const week = tile.dataset.view === 'week';
    $('[data-nav="-1"]', tile).setAttribute('aria-label', week ? 'Semaine précédente' : 'Jour précédent');
    $('[data-nav="1"]', tile).setAttribute('aria-label', week ? 'Semaine suivante' : 'Jour suivant');
    paintRendus(); // le jour ou la semaine affichés ont changé
  }

  /**
   * Nombre de jours affichés côte à côte en vue jour (1, 2 ou 3 selon la largeur de la tuile) : mêmes
   * seuils que les @container edt de hub.css (620 et 840 px de contenu). Lu sur la largeur, pas sur
   * les colonnes visibles : un jour sans cours (is-free) masque les colonnes.
   */
  function visibleDays() {
    if (tile.dataset.view !== 'day') return 1;
    const cs = getComputedStyle(tile);
    const w = tile.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    return w >= 840 ? 3 : w >= 620 ? 2 : 1;
  }
  const windowStart = (k) => Math.min(active, 5 - k);

  function setWindows() {
    const w2 = active < 4 ? [active, active + 1] : [3, 4];
    const s3 = Math.min(active, 2);
    const w3 = [s3, s3 + 1, s3 + 2];
    [cols, heads].forEach((list) =>
      list.forEach((c, i) => {
        c.classList.toggle('in-2', w2.includes(i));
        c.classList.toggle('in-3', w3.includes(i));
        c.classList.toggle('is-active', i === active);
      }),
    );
    dayBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(i === active)));
  }

  function showStatus(text, retry) {
    status.replaceChildren(text, retry ? h('button.linklike', { type: 'button', text: 'Réessayer', on: { click: retry } }) : '');
    status.hidden = !text;
  }

  async function render(dir = 0) {
    const token = ++renderToken;
    const today = D.todayKey();
    cols.forEach((col, i) => {
      const key = D.addDays(monday, i);
      const isToday = key === today;
      col.classList.toggle('is-today', isToday);
      col.setAttribute('aria-label', D.dayTitle(key));
      $('b', heads[i]).textContent = D.dayNumber(key);
      heads[i].classList.toggle('is-today', isToday);
      $('b', dayBtns[i]).textContent = D.dayNumber(key);
      dayBtns[i].classList.toggle('is-today', isToday);
      dayBtns[i].setAttribute('aria-label', D.dayTitle(key));
    });
    labels();

    const loaded = chunks.has(chunkOf(monday)) && byDay.size > 0;
    if (!loaded) tile.classList.add('is-loading');
    try {
      await ensureWeek(monday);
      showStatus('');
    } catch (error) {
      if (token !== renderToken) return;
      tile.classList.remove('is-loading');
      cols.forEach((col) => col.replaceChildren());
      showStatus(`ADE ne répond pas (${error.message}). `, () => render());
      return;
    }
    if (token !== renderToken) return;
    tile.classList.remove('is-loading');
    // Les blocs voisins sont préchargés pour une navigation instantanée.
    loadChunk(chunkOf(D.addDays(monday, 7 * CHUNK_WEEKS))).catch(() => {});
    loadChunk(chunkOf(D.addDays(monday, -7))).catch(() => {});

    cols.forEach((col, i) => {
      col.replaceChildren();
      const key = D.addDays(monday, i);
      const events = eventsOn(key);
      layoutDay(col, events, key);
      dayBtns[i].classList.toggle('has-ev', events.length > 0); // téléphone : un point sous les jours qui ont cours
      if (!events.length && i === active && weekEvents(monday).length) col.append(dayEmpty(key));
    });
    matcher.resolve(weekEvents(monday), () => token === renderToken && refreshChips());

    const empty = !weekEvents(monday).some((ev) => D.weekday(ev.day) < 5);
    note.hidden = !empty;
    if (empty) {
      const [, m, d] = monday.split('-').map(Number);
      const holiday = (m === 12 && d >= 18) || (m === 1 && d <= 3) || m === 7 || m === 8;
      const stage = semesterAt(promo, monday)?.stage;
      note.dataset.kind = holiday && !stage ? 'holiday' : 'company';
      $('[data-week-note-title]', note).textContent = stage ? 'En stage' : holiday ? 'Vacances' : 'Pas de cours à l’école';
      const text = $('[data-week-note-text]', note);
      if (stage) text.textContent = `Semestre de stage pour les ${promo} : pas de cours à l’école.`;
      else {
        text.textContent = 'Recherche du prochain cours…';
        nextSchoolWeek(monday).then((mon) => {
          if (token !== renderToken) return;
          text.textContent = mon
            ? `Aucun cours de ${promo} cette semaine. Retour à ISIS le lundi ${D.dayTitle(mon).split(' ').slice(1).join(' ')}.`
            : `Aucun cours de ${promo} n’est encore prévu dans ADE.`;
        }, () => (text.textContent = `Aucun cours de ${promo} cette semaine.`));
      }
    }
    markFree();
    if (dir) restartClass(body, dir > 0 ? 'week-in-right' : 'week-in-left');
    paintRendus();
    renderSync();
    tick();
  }

  // ------------------------------------------------------- rendus Moodle

  // Repère discret : « 2 » en orange sur l'en-tête d'un jour où il reste à rendre, coche verte si
  // tout est rendu ; à côté de la date, une pastille lisible qui mène à la tuile Rendus.
  const rendusChip = h('button.day-rendus', { type: 'button', hidden: true });
  $('.edt-date', tile).append(rendusChip);
  const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
  function rendusText({ open, done }) {
    if (open) return `${plural(open, 'rendu', 'rendus')} à faire`;
    return done ? `${plural(done, 'rendu', 'rendus')}, fait${done > 1 ? 's' : ''}` : '';
  }
  function paintRendus() {
    heads.forEach((head, i) => {
      const day = D.addDays(monday, i);
      const r = rendusOn(day);
      let mark = $('.dh-rendus', head);
      if (!r.open && !r.done) return mark?.remove();
      if (!mark) {
        mark = h('span.dh-rendus', { on: { click: () => openRendus(mark.dataset.day) } });
        head.append(mark);
      }
      mark.dataset.day = day;
      mark.classList.toggle('is-done', !r.open);
      mark.title = `Moodle : ${rendusText(r)}`;
      mark.replaceChildren(icon(r.open ? 'task' : 'check', 'ic ic--xs'), r.open ? String(r.open) : '');
    });
    const week = tile.dataset.view === 'week';
    const day = D.addDays(monday, active);
    const r = week ? rendusWeek(monday) : rendusOn(day);
    rendusChip.hidden = !r.open && !r.done;
    if (rendusChip.hidden) return;
    rendusChip.classList.toggle('is-done', !r.open);
    rendusChip.replaceChildren(icon(r.open ? 'task' : 'check', 'ic ic--xs'), `${rendusText(r)}${week ? ' cette semaine' : ''}`);
    rendusChip.setAttribute('aria-label', `Moodle : ${rendusText(r)}${week ? ' cette semaine' : ''}. Voir les rendus`);
    rendusChip.onclick = () => openRendus(week ? monday : day, week ? 7 : 1);
  }
  onRendus(paintRendus);

  function renderSync() {
    const at = fetchedAt.get(chunkOf(monday));
    sync.hidden = !at;
    if (!at) return;
    sync.classList.remove('is-busy');
    sync.replaceChildren(icon('retry', 'ic ic--xs'), (Date.now() - at < 60000 ? 'À jour' : `il y a ${D.ago(at)}`));
    sync.title = `Emploi du temps lu dans ADE ${D.ago(at, true)} · cliquer pour actualiser`;
    sync.setAttribute('aria-label', sync.title);
  }
  sync.addEventListener('click', async () => {
    if (sync.classList.contains('is-busy')) return;
    sync.classList.add('is-busy');
    sync.textContent = 'Mise à jour…';
    // On relit le bloc affiché ; les autres seront relus en y naviguant.
    const keep = chunks;
    chunks = new Map([...keep].filter(([i]) => i !== chunkOf(monday)));
    await render();
    onData?.();
  });
  setInterval(() => !sync.classList.contains('is-busy') && renderSync(), 30_000);

  function refreshChips() {
    for (const el of $$('.ev', tile)) el.remove();
    cols.forEach((col, i) => {
      const key = D.addDays(monday, i);
      const empty = $('.day-empty', col);
      layoutDay(col, eventsOn(key), key);
      if (empty) col.append(empty);
    });
    tick();
  }

  // ------------------------------------------------------- « maintenant »

  function tick() {
    const now = new Date();
    const { key, minutes } = D.paris(now);
    const col = cols.findIndex((_, i) => D.addDays(monday, i) === key);
    const visible = col >= 0 && minutes >= GRID_START && minutes < GRID_END;
    nowline.hidden = nowTag.hidden = !visible;
    if (visible) {
      if (nowline.parentElement !== cols[col]) cols[col].append(nowline);
      const slot = minutes - (minutes % 5);
      for (const el of [nowline, nowTag]) {
        el.style.setProperty('grid-row-start', String((slot - GRID_START) / 5 + 1));
        el.style.setProperty('--m', String(minutes - slot));
      }
      nowTag.textContent = D.hhmm(minutes);
    }
    for (const el of $$('.ev', tile)) {
      const day = D.addDays(monday, cols.indexOf(el.closest('.day-col')));
      const s = Number(el.dataset.start);
      const e = Number(el.dataset.end);
      const isNow = !el.dataset.lunch && !el.dataset.bde && day === key && s <= minutes && minutes < e;
      el.classList.toggle('is-now', isNow);
      el.classList.toggle('is-past', day < key || (day === key && e <= minutes));
      const bar = $('.bar', el);
      // Cours en cours : son anneau et sa barre d'avancement suffisent (pas de badge en plus).
      if (!isNow) {
        bar?.remove();
        continue;
      }
      const fill = $('.bar-fill', el) ?? $('.ev-foot', el).appendChild(h('span.bar', { attrs: { 'aria-hidden': 'true' } }, h('span.bar-fill'))).firstChild;
      fill.style.setProperty('--p', `${(((minutes - s) / (e - s)) * 100).toFixed(1)}%`);
    }
  }

  function scrollToNow() {
    if (nowline.hidden || cal.scrollHeight <= cal.clientHeight + 4) return;
    const y = nowline.getBoundingClientRect().top - cal.getBoundingClientRect().top + cal.scrollTop - 110;
    cal.scrollTo({ top: Math.max(0, y), behavior: motionOK() ? 'smooth' : 'auto' });
  }

  // ------------------------------------------------------- navigation

  function setView(v, animate = true) {
    if (tile.dataset.view === v) return;
    tile.dataset.view = v;
    seg.dataset.active = v;
    $$('.seg-btn', seg).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.viewBtn === v)));
    if (animate) restartClass(cal, 'cal-anim');
    if (!tile.classList.contains('is-expanded') && !phoneMQ.matches) prefs.set('edtView', v);
    labels();
    if (v === 'day') render();
  }

  function setWeek(mon, dir) {
    monday = mon;
    return render(dir);
  }

  function setDay(i, dir = 0) {
    if (i > 4) return setWeek(D.addDays(monday, 7), 0).then(() => setDay(0, dir));
    if (i < 0) return setWeek(D.addDays(monday, -7), 0).then(() => setDay(4, dir));
    const changed = i !== active;
    cols[active].classList.remove('slide-from-right', 'slide-from-left');
    active = i;
    setWindows();
    if (dir && changed) {
      cols.forEach((c) => {
        if (c.classList.contains('in-3') || c.classList.contains('is-active')) restartClass(c, dir > 0 ? 'slide-from-right' : 'slide-from-left');
      });
    }
    labels();
    // l'état « aucun cours ce jour » dépend du jour affiché
    $$('.day-empty', tile).forEach((e) => e.remove());
    const key = D.addDays(monday, active);
    if (!eventsOn(key).length && weekEvents(monday).length && chunks.has(chunkOf(monday))) cols[active].append(dayEmpty(key));
  }

  /** Flèches : une semaine en vue semaine ; en vue jour, autant de jours qu'il y en a d'affichés. */
  function step(n) {
    if (tile.dataset.view === 'week') return setWeek(D.addDays(monday, 7 * n), n);
    const k = visibleDays();
    if (k === 1) return setDay(active + n, n);
    const start = windowStart(k);
    if (n > 0) {
      if (start + k <= 4) return setDay(start + k, 1); // fenêtre suivante dans la semaine
      return setWeek(D.addDays(monday, 7), 0).then(() => setDay(0, 1));
    }
    if (start > 0) return setDay(Math.max(start - k, 0), -1);
    return setWeek(D.addDays(monday, -7), 0).then(() => setDay(5 - k, -1));
  }

  /**
   * Jour montré à l'ouverture : aujourd'hui ; à partir de 19 h, le lendemain (les cours du jour
   * sont finis, on veut voir ceux de demain) ; le week-end, et le vendredi soir, le lundi suivant.
   */
  function home(now = new Date()) {
    const { key, minutes } = D.paris(now);
    const day = minutes >= EVENING ? D.addDays(key, 1) : key;
    const wd = D.weekday(day);
    return wd >= 5 ? { mon: D.addDays(D.mondayOf(day), 7), day: 0 } : { mon: D.mondayOf(day), day: wd };
  }
  // Tant que l'étudiant n'a pas navigué, la tuile suit « home » : à 19 h, elle passe au lendemain.
  let atHome = true;
  const homeKey = () => {
    const { mon, day } = home();
    return D.addDays(mon, day);
  };
  let shownHome = '';

  async function goToday() {
    const { mon, day } = home();
    atHome = true;
    shownHome = D.addDays(mon, day);
    const dir = mon === monday ? Math.sign(day - active) : Math.sign(D.daysBetween(monday, mon));
    if (mon !== monday) await setWeek(mon, tile.dataset.view === 'week' ? dir : 0);
    setDay(day, tile.dataset.view === 'day' ? dir : 0);
    requestAnimationFrame(scrollToNow);
  }

  // ------------------------------------------------------- plein écran

  const others = () => $$('.bento > .tile').filter((t) => t !== tile);
  function expand() {
    if (tile.classList.contains('is-expanded')) return;
    const first = tile.getBoundingClientRect();
    ghost = h('div.tile-ghost', { class: (tile.className.match(/\b(cw|rh)-\d+\b/g) || []).join(' ') });
    tile.after(ghost);
    viewBeforeExpand = tile.dataset.view;
    tile.classList.add('is-expanded');
    app.classList.add('has-expanded');
    others().forEach((t) => (t.inert = true));
    lockScroll(true);
    setView('week', false); // le plein écran reste en vue semaine
    $$('.seg-btn', seg).forEach((b) => (b.disabled = true));
    expandBtn.setAttribute('aria-pressed', 'true');
    expandBtn.setAttribute('aria-label', 'Quitter le plein écran');
    const last = tile.getBoundingClientRect();
    if (motionOK()) {
      tile.animate([{ clipPath: clipFrom(first, last, 22) }, { clipPath: 'inset(0px 0px 0px 0px round 22px)' }], { duration: 560, easing: EASE });
      cal.animate([{ opacity: 0, transform: 'scale(.985)' }, { opacity: 1, transform: 'none' }], { duration: 420, delay: 140, easing: EASE, fill: 'backwards' });
    } else tile.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220 });
    expandBtn.focus();
  }

  function collapse() {
    if (!tile.classList.contains('is-expanded')) return;
    const finish = () => {
      tile.classList.remove('is-expanded');
      ghost?.remove();
      ghost = null;
      others().forEach((t) => (t.inert = false));
      lockScroll(false);
      $$('.seg-btn', seg).forEach((b) => (b.disabled = false));
      setView(phoneMQ.matches ? 'day' : viewBeforeExpand, false);
      expandBtn.setAttribute('aria-pressed', 'false');
      expandBtn.setAttribute('aria-label', 'Afficher en plein écran');
      if (motionOK()) cal.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: EASE });
      expandBtn.focus();
    };
    app.classList.remove('has-expanded');
    if (motionOK() && ghost) {
      const to = ghost.getBoundingClientRect();
      const cur = tile.getBoundingClientRect();
      const fade = cal.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, fill: 'forwards' });
      tile.animate([{ clipPath: 'inset(0px 0px 0px 0px round 22px)' }, { clipPath: clipFrom(to, cur, 22) }], { duration: 400, easing: EASE_IO }).onfinish = () => {
        fade.cancel();
        finish();
      };
    } else finish();
  }

  // ------------------------------------------------------- événements

  $$('[data-view-btn]', tile).forEach((b) => b.addEventListener('click', () => setView(b.dataset.viewBtn)));
  $$('[data-nav]', tile).forEach((b) =>
    b.addEventListener('click', () => {
      const n = Number(b.dataset.nav);
      if (n === 0) goToday();
      else {
        atHome = false;
        step(n);
      }
    }),
  );
  homeBtn.addEventListener('click', goToday);
  // Largeur de la tuile changée (plein écran, fenêtre) : 1, 2 ou 3 jours affichés, donc peut-être
  // plus (ou de nouveau) rien à l'écran.
  let lastWidth = 0;
  new ResizeObserver(([e]) => {
    if (Math.abs(e.contentRect.width - lastWidth) < 1) return;
    lastWidth = e.contentRect.width;
    markFree();
  }).observe(tile);
  dayBtns.forEach((b, i) =>
    b.addEventListener('click', () => {
      atHome = false;
      setDay(i, i > active ? 1 : -1);
    }),
  );
  $('[data-week-note-next]', tile).addEventListener('click', () => setWeek(D.addDays(monday, 7), 1));
  tile.addEventListener('keydown', (e) => {
    if (isTyping(e.target) || e.target.closest('a, button:not(.ds-btn)')) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      atHome = false;
      step(1);
    }
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      atHome = false;
      step(-1);
    }
  });
  expandBtn.addEventListener('click', () => (tile.classList.contains('is-expanded') ? collapse() : expand()));

  // Glisser gauche / droite (écran tactile, vue jour) : ce qui est glissé suit le doigt, puis go(+1
  // ou -1). Un glissement n'est pas un toucher : le jour sous le doigt n'est pas choisi pour autant.
  function swipe(target, { moving, go }) {
    let sx = 0;
    let sy = 0;
    let dragging = false;
    let axis = null;
    let swiped = false;
    let el = null;
    const reset = () => {
      el?.style.removeProperty('translate');
      el?.style.removeProperty('opacity');
      el = null;
    };
    target.addEventListener('pointerdown', (e) => {
      if (tile.dataset.view !== 'day' || e.pointerType === 'mouse') return;
      sx = e.clientX;
      sy = e.clientY;
      dragging = true;
      axis = null;
    });
    target.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - sx;
      const dy = e.clientY - sy;
      if (axis === null && Math.abs(dx) + Math.abs(dy) > 8) axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (axis !== 'x') return;
      el ??= moving();
      el.style.setProperty('translate', `${dx * 0.6}px 0`);
      el.style.setProperty('opacity', String(1 - Math.min(Math.abs(dx) / 500, 0.35)));
    });
    const end = (e) => {
      if (!dragging) return;
      dragging = false;
      reset();
      const dx = e.clientX - sx;
      if (axis === 'x' && Math.abs(dx) > 48) {
        swiped = true;
        setTimeout(() => (swiped = false), 400);
        atHome = false;
        go(dx < 0 ? 1 : -1);
      }
    };
    target.addEventListener('pointerup', end);
    target.addEventListener('pointercancel', end);
    target.addEventListener('click', (e) => swiped && (e.preventDefault(), e.stopPropagation()), true);
  }
  // Sur le jour (ou la carte d'un jour, d'une semaine sans cours) : jour précédent ou suivant, et
  // semaine voisine aux extrémités.
  swipe(body, { moving: () => (tile.classList.contains('is-free') && !note.hidden ? note : cols[active]), go: (n) => setDay(active + n, n) });
  // Sur la rangée des jours, en haut : semaine précédente ou suivante, au même jour.
  const strip = $('.daystrip', tile);
  swipe(strip, { moving: () => strip, go: (n) => setWeek(D.addDays(monday, 7 * n), n) });

  setInterval(() => {
    tick();
    // 19 h (ou minuit) passé sans navigation : la tuile suit, comme à l'ouverture.
    if (promo && atHome && shownHome && homeKey() !== shownHome && !tile.classList.contains('is-expanded')) goToday();
  }, 15_000);
  phoneMQ.addEventListener('change', () => {
    if (!tile.classList.contains('is-expanded')) setView(phoneMQ.matches ? 'day' : prefs.get('edtView', 'day'), false);
  });

  return {
    collapse,
    isExpanded: () => tile.classList.contains('is-expanded'),
    upcoming,
    eventsOn,
    between,
    /** (Re)démarre pour une classe : vide le cache et revient à aujourd'hui. */
    async start(newPromo, newChoice = {}) {
      promo = newPromo;
      choice = newChoice;
      chunks = new Map();
      byDay = new Map();
      fetchedAt.clear();
      const { mon, day } = home();
      monday = mon;
      active = day;
      atHome = true;
      shownHome = D.addDays(mon, day);
      tile.dataset.view = 'day';
      seg.dataset.active = 'day';
      setView(phoneMQ.matches ? 'day' : prefs.get('edtView', 'day'), false);
      setWindows();
      await render();
      requestAnimationFrame(() => requestAnimationFrame(scrollToNow));
    },
    /** Redessine la semaine affichée (nouvelles correspondances Moodle, déconnexion). */
    rerender: () => (promo ? render() : undefined),
    /** Replace les séances déjà lues (événements du BDE changés ou masqués), sans relire ADE. */
    relayout: () => (promo ? (refreshChips(), markFree()) : undefined),
  };
}
