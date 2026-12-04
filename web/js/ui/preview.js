// Aperçu des fichiers Office et texte dans la visionneuse des pièces jointes (attachments.js) :
// Word, Excel, PowerPoint, CSV, code et carnets Jupyter. Chargé seulement quand un tel fichier
// s'ouvre ; sans bibliothèque (lecture : web/js/preview/).
//
// Sécurité : rien du fichier n'est interprété. Les textes sont posés en textContent, les styles
// passent par le CSSOM (pas d'attribut style), les liens ne sont pas actifs, et seules les images
// PNG, JPEG, GIF et WebP sont montrées, reconnues à leurs premiers octets.

import { h } from '../core/dom.js';
import { sniff } from '../portals/files.js';
import { openZip } from '../preview/zip.js';
import { readXlsx, readCsv, colName, MAX_ROWS } from '../preview/sheet.js';
import { readDocx } from '../preview/docx.js';
import { readPptx } from '../preview/pptx.js';
import { decodeText, readNotebook, MAX_TEXT } from '../preview/text.js';

const MAX_CELLS = 60_000; // cellules d'une feuille dessinées au plus (téléphone)
const NEAR = '200% 0px'; // images chargées un peu avant d'arriver à l'écran

/** Police d'un texte : son nom, puis une famille proche si l'appareil ne l'a pas. */
function family(name) {
  const clean = name.replace(/["\\;{}<>]/g, '').trim();
  const generic = /mono|courier|consolas|code/i.test(clean) ? 'monospace' : /sans/i.test(clean) ? 'sans-serif' : /serif|times|georgia|garamond|cambria|palatino|baskerville|didot|bodoni|book antiqua|merriweather|lora|playfair/i.test(clean) ? 'serif' : 'sans-serif';
  return clean ? `"${clean}", ${generic}` : generic;
}

const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('fr-FR')} ${n > 1 ? many : one}`;
const note = (text) => h('p.pv-note', { text });

/**
 * Images de l'archive, chargées quand leur place approche de l'écran (une seule fois par image) ;
 * revoke() rend la mémoire.
 */
function imageLoader(zip, root) {
  const urls = new Map(); // chemin → promesse de l'adresse blob:, ou null (format non montré)
  const load = (p) => {
    if (!urls.has(p)) {
      urls.set(
        p,
        zip
          .bytes(p)
          .then((b) => {
            const type = sniff(b);
            return type?.startsWith('image/') ? URL.createObjectURL(new Blob([b], { type })) : null;
          })
          .catch(() => null),
      );
    }
    return urls.get(p);
  };
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        io.unobserve(e.target);
        const el = e.target;
        load(el.dataset.src).then((url) => {
          if (url) el.src = url;
          else el.replaceWith(h('span.pv-noimg', { text: 'Image non affichée' }));
        });
      }
    },
    { root, rootMargin: NEAR },
  );
  return {
    img(p, props = {}) {
      const el = h('img', { alt: '', ...props, data: { src: p } });
      io.observe(el);
      return el;
    },
    background(p, el) {
      load(p).then((url) => url && el.style.setProperty('background-image', `url("${url}")`));
    },
    revoke() {
      io.disconnect();
      for (const u of urls.values()) u.then((x) => x && URL.revokeObjectURL(x));
      urls.clear();
    },
  };
}

// ------------------------------------------------------------------ tableurs

function gridView(box, { sheets }) {
  const bar = h('p.pv-cellbar', { attrs: { 'aria-live': 'polite' } });
  const scroll = h('div.pv-scroll', { attrs: { tabindex: '0' } });
  const tabs = sheets.length > 1 ? h('div.pv-tabs', { attrs: { role: 'tablist', 'aria-label': 'Feuilles' } }) : null;
  const foot = h('div.pv-foot');

  function show(i) {
    const s = sheets[i];
    tabs?.querySelectorAll('button').forEach((b, j) => b.setAttribute('aria-selected', String(j === i)));
    bar.textContent = '';
    if (!s.width) {
      scroll.replaceChildren(h('p.cs-none.pv-empty', { text: s.chart ? 'Feuille de graphique : télécharge le fichier pour la voir.' : 'Feuille vide.' }));
      foot.replaceChildren();
      return;
    }
    const rows = Math.min(s.rows.length, Math.max(1, Math.floor(MAX_CELLS / s.width)));
    const covered = new Set();
    const spans = new Map();
    for (const m of s.merges) {
      spans.set(`${m.r},${m.c}`, m);
      for (let r = m.r; r < m.r + m.rs; r++) for (let c = m.c; c < m.c + m.cs; c++) if (r !== m.r || c !== m.c) covered.add(`${r},${c}`);
    }
    const cols = h('colgroup', {}, h('col.pv-rowh'), ...Array.from({ length: s.width }, (_, c) => h('col', { style: { width: `${s.widths[c] ?? 88}px` } })));
    const head = h('thead', {}, h('tr', {}, h('th.pv-corner'), ...Array.from({ length: s.width }, (_, c) => h('th', { text: colName(c) }))));
    const body = h('tbody');
    for (let r = 0; r < rows; r++) {
      const tr = h('tr', {}, h('th', { text: String(r + 1) }));
      const row = s.rows[r];
      for (let c = 0; c < s.width; c++) {
        if (covered.has(`${r},${c}`)) continue;
        const cell = row[c];
        const td = h('td', { class: cell?.n ? 'pv-num' : '', text: cell?.t ?? '' });
        td.dataset.ref = `${colName(c)}${r + 1}`;
        const m = spans.get(`${r},${c}`);
        if (m) {
          td.colSpan = m.cs;
          td.rowSpan = Math.min(m.rs, rows - r);
        }
        tr.append(td);
      }
      body.append(tr);
    }
    scroll.replaceChildren(h('table.pv-grid', {}, cols, head, body));
    scroll.scrollTo(0, 0);
    const shown = rows < s.rows.length || s.more;
    foot.replaceChildren(shown ? note(`Aperçu des ${plural(rows, 'première ligne', 'premières lignes')} : télécharge le fichier pour tout voir.`) : '');
  }

  // Toucher une cellule montre tout son texte (une cellule étroite le coupe), comme la barre de formule.
  scroll.addEventListener('click', (e) => {
    const td = e.target.closest('td');
    if (!td || !scroll.contains(td)) return;
    scroll.querySelector('td.is-on')?.classList.remove('is-on');
    td.classList.add('is-on');
    bar.replaceChildren(h('b', { text: td.dataset.ref }), td.textContent ? ` ${td.textContent}` : ' (vide)');
  });

  if (tabs) {
    sheets.forEach((s, i) => tabs.append(h('button.pv-tab', { type: 'button', text: s.name, attrs: { role: 'tab', 'aria-selected': 'false' }, on: { click: () => show(i) } })));
  }
  box.classList.add('pv--grid');
  box.replaceChildren(...[tabs, bar, scroll, foot].filter(Boolean));
  show(0);
  return {};
}

// ------------------------------------------------------------------ Word

function runsEl(runs, images) {
  const out = [];
  for (const r of runs) {
    if (r.img) {
      const img = images.img(r.img, { class: 'pv-dimg' });
      if (r.w) img.width = r.w;
      if (r.h) img.height = r.h;
      out.push(img);
      continue;
    }
    let el = document.createTextNode(r.text);
    for (const [k, tag] of [['b', 'strong'], ['i', 'em'], ['u', 'u'], ['s', 's'], ['sup', 'sup'], ['sub', 'sub']]) if (r[k]) el = h(tag, {}, el);
    out.push(el);
  }
  return out;
}

function blocksEl(blocks, images) {
  const out = [];
  for (const b of blocks) {
    if (b.t === 'break') out.push(h('hr.pv-break'));
    else if (b.t === 'table') {
      out.push(
        h(
          'div.pv-dtable-wrap',
          {},
          h('table.pv-dtable', {}, h('tbody', {}, ...b.rows.map((row) => h('tr', {}, ...row.map((c) => h('td', { attrs: { colspan: c.cs > 1 ? c.cs : null, rowspan: c.rs > 1 ? c.rs : null } }, ...blocksEl(c.blocks, images))))))),
        ),
      );
    } else {
      const kids = runsEl(b.runs, images);
      const empty = !b.runs.some((r) => r.img || r.text?.trim());
      let el;
      if (b.level === 'title') el = h('h1.pv-title', {}, ...kids);
      else if (b.level === 'subtitle') el = h('p.pv-subtitle', {}, ...kids);
      else if (b.level) el = h(`h${Math.min(6, b.level + 1)}.pv-h`, {}, ...kids);
      else if (b.list) {
        el = h('p.pv-li', {}, h('span.pv-bullet', { text: b.list.label }), ...kids);
        el.style.setProperty('--depth', String(b.list.depth));
      } else el = h('p', { class: empty ? 'pv-blank' : '' }, ...kids);
      if (b.align) el.style.setProperty('text-align', b.align);
      out.push(el);
    }
  }
  return out;
}

function docView(box, zip, model) {
  const images = imageLoader(zip, box);
  box.classList.add('pv--doc');
  box.replaceChildren(h('article.pv-page', {}, ...blocksEl(model.blocks, images)));
  return { destroy: images.revoke };
}

// ------------------------------------------------------------------ PowerPoint

function slidesView(box, zip, { w: W, h: H, slides }) {
  const images = imageLoader(zip, box);
  const pctX = (v) => `${(v / W) * 100}%`;
  const pctY = (v) => `${(v / H) * 100}%`;
  const cqw = (emu) => `${(emu / W) * 100}cqw`;
  const pt = (size) => cqw(size * 12700);

  function place(el, it) {
    el.style.setProperty('left', pctX(it.x));
    el.style.setProperty('top', pctY(it.y));
    el.style.setProperty('width', pctX(it.w));
    el.style.setProperty('height', pctY(it.h));
    if (it.rot) el.style.setProperty('transform', `rotate(${it.rot}deg)`);
    return el;
  }

  function textEl(t) {
    const el = h('div.pv-tx', { class: `pv-tx--${t.anchor}` });
    el.style.setProperty('padding', `${cqw(t.inset.t)} ${cqw(t.inset.r)} ${cqw(t.inset.b)} ${cqw(t.inset.l)}`);
    for (const p of t.paras) {
      const para = h('p.pv-tp');
      para.style.setProperty('text-align', p.align);
      if (p.indent) para.style.setProperty('padding-left', cqw(p.indent));
      if (!p.runs.length || !p.runs.some((r) => r.text)) para.style.setProperty('min-height', `calc(${pt(p.size || 18)} * 1.15)`);
      if (p.bullet) {
        const b = h('span.pv-tb', { text: p.bullet });
        const first = p.runs[0];
        if (first) {
          b.style.setProperty('font-size', pt(first.size));
          if (first.color) b.style.setProperty('color', first.color);
        }
        para.append(b);
      }
      for (const r of p.runs) {
        let span = h('span', { text: r.text });
        span.style.setProperty('font-size', pt(r.size));
        if (r.font) span.style.setProperty('font-family', family(r.font));
        if (r.color) span.style.setProperty('color', r.color);
        if (r.b) span.style.setProperty('font-weight', '700');
        if (r.i) span.style.setProperty('font-style', 'italic');
        if (r.u) span.style.setProperty('text-decoration', 'underline');
        para.append(span);
      }
      el.append(para);
    }
    return el;
  }

  function itemEl(it) {
    if (it.kind === 'img') {
      const [l, t, r, b] = it.crop;
      const img = images.img(it.img, { class: 'pv-simg' });
      const sw = 1 - l - r;
      const sh = 1 - t - b;
      if (sw > 0 && sh > 0 && (l || t || r || b)) {
        img.style.setProperty('width', `${100 / sw}%`);
        img.style.setProperty('height', `${100 / sh}%`);
        img.style.setProperty('left', `${(-l / sw) * 100}%`);
        img.style.setProperty('top', `${(-t / sh) * 100}%`);
      }
      if (it.flip) img.style.setProperty('transform', 'scaleX(-1)');
      return place(h('div.pv-sitem.pv-sitem--img', {}, img), it);
    }
    if (it.kind === 'chart') return place(h('div.pv-sitem.pv-chart', {}, h('span', { text: `${it.label} : télécharge le fichier pour le voir` })), it);
    if (it.kind === 'table') {
      const total = it.cols.reduce((a, b) => a + b, 0) || 1;
      const table = h('table.pv-stable', {}, h('colgroup', {}, ...it.cols.map((c) => h('col', { style: { width: `${(c / total) * 100}%` } }))));
      const body = h('tbody');
      for (const row of it.rows) {
        const tr = h('tr');
        for (const c of row.cells) {
          if (c.skip) continue;
          const td = h('td', { attrs: { colspan: c.cs > 1 ? c.cs : null, rowspan: c.rs > 1 ? c.rs : null } }, c.text ? textEl(c.text) : '');
          if (c.fill && c.fill !== 'none') td.style.setProperty('background', c.fill);
          tr.append(td);
        }
        body.append(tr);
      }
      table.append(body);
      return place(h('div.pv-sitem', {}, table), it);
    }
    const stroke = it.line ? `max(1px, ${cqw(it.lineW)}) solid ${it.line}` : null;
    if (it.line1) {
      // Trait : seulement horizontal ou vertical (un trait en biais serait mal placé : il est omis).
      if (!stroke || (it.h > it.w / 50 && it.w > it.h / 50)) return null;
      const flat = it.h <= it.w / 50;
      const el = place(h('div.pv-sitem'), it);
      el.style.setProperty(flat ? 'height' : 'width', '0');
      el.style.setProperty(flat ? 'border-top' : 'border-left', stroke);
      return el;
    }
    const el = h('div.pv-sitem.pv-shape');
    if (it.fill) el.style.setProperty('background-color', it.fill);
    if (it.img) images.background(it.img, el);
    if (stroke) el.style.setProperty('border', stroke);
    if (it.geom === 'ellipse') el.style.setProperty('border-radius', '50%');
    else if (it.geom === 'roundRect') el.style.setProperty('border-radius', '8%');
    if (it.text) el.append(textEl(it.text));
    return place(el, it);
  }

  box.classList.add('pv--slides');
  const list = slides.map((s, i) => {
    const slide = h('div.pv-slide', { attrs: { role: 'img', 'aria-label': `Diapositive ${i + 1} sur ${slides.length}` } });
    slide.style.setProperty('aspect-ratio', `${W} / ${H}`);
    if (s.bg.color) slide.style.setProperty('background-color', s.bg.color);
    if (s.bg.img) images.background(s.bg.img, slide);
    slide.append(...s.items.map(itemEl).filter(Boolean));
    return h('figure.pv-sfig', {}, slide, h('figcaption', { text: `${i + 1}` }));
  });
  box.replaceChildren(...list);
  return { destroy: images.revoke };
}

// ------------------------------------------------------------------ texte et carnets

function textView(box, text) {
  const cut = text.length > MAX_TEXT;
  box.classList.add('pv--text');
  box.replaceChildren(h('pre.pv-code', { text: cut ? text.slice(0, MAX_TEXT) : text }), cut ? note('Aperçu du début du fichier : télécharge-le pour tout voir.') : '');
  return {};
}

/** Texte Markdown d'un carnet, lu simplement : titres en gras, balises HTML retirées (texte seul). */
function mdEl(source) {
  const el = h('div.pv-md');
  for (const line of source.replace(/<\/?[a-z][^>]*>/gi, '').split('\n')) {
    const title = /^(#{1,6})\s+(.*)$/.exec(line);
    el.append(title ? h('p.pv-mdh', { class: `pv-mdh--${Math.min(3, title[1].length)}`, text: title[2] }) : h('p', { text: line || '\u00a0' }));
  }
  return el;
}

function notebookView(box, { cells, more }) {
  const urls = [];
  box.classList.add('pv--text');
  const out = cells.map((c) => {
    if (c.kind === 'md') return mdEl(c.source);
    const outs = c.outputs.map((o) => {
      if (o.error) return h('pre.pv-out.pv-err', { text: o.error });
      if (o.text) return h('pre.pv-out', { text: o.text });
      try {
        const bin = Uint8Array.from(atob(o.data), (ch) => ch.charCodeAt(0));
        const type = sniff(bin);
        if (!type?.startsWith('image/')) return null;
        const url = URL.createObjectURL(new Blob([bin], { type }));
        urls.push(url);
        return h('img.pv-nbimg', { src: url, alt: 'Sortie de la cellule' });
      } catch {
        return null;
      }
    });
    return h('div.pv-cell', {}, h('span.pv-in', { text: c.kind === 'code' ? `[${c.count ?? ' '}]` : '' }), h('pre.pv-code', { text: c.source }), ...outs.filter(Boolean));
  });
  box.replaceChildren(...out, more ? note('Aperçu des 500 premières cellules : télécharge le carnet pour tout voir.') : '');
  return { destroy: () => urls.forEach((u) => URL.revokeObjectURL(u)) };
}

// ------------------------------------------------------------------ entrée

/**
 * Affiche dans `box` (vidé) le fichier `bytes`, de nature `kind` (portals/files.js, previewKind).
 * Rend { summary, destroy() } ; échoue (message lisible) si le fichier ne peut pas être lu.
 */
export async function showPreview(box, bytes, kind) {
  let view;
  let summary = '';
  if (kind === 'xlsx' || kind === 'csv') {
    const book = kind === 'xlsx' ? await readXlsx(openZip(bytes)) : readCsv(decodeText(bytes));
    view = gridView(box, book);
    const rows = book.sheets[0].rows.length;
    summary = kind === 'xlsx' ? plural(book.sheets.length, 'feuille') : `${plural(Math.min(rows, MAX_ROWS), 'ligne')}${book.sheets[0].more ? ' +' : ''}`;
  } else if (kind === 'docx') {
    const zip = openZip(bytes);
    view = docView(box, zip, await readDocx(zip));
    summary = 'Word';
  } else if (kind === 'pptx') {
    const zip = openZip(bytes);
    const model = await readPptx(zip);
    view = slidesView(box, zip, model);
    summary = plural(model.slides.length, 'diapositive');
  } else if (kind === 'ipynb') {
    const nb = readNotebook(decodeText(bytes));
    view = notebookView(box, nb);
    summary = plural(nb.cells.length, 'cellule');
  } else {
    const text = decodeText(bytes);
    view = textView(box, text);
    summary = plural(text.split('\n').length, 'ligne');
  }
  return { summary, destroy: () => view.destroy?.() };
}
