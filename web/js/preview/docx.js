// Aperçu des documents Word (.docx) : le texte et sa structure, pas la mise en page exacte.
// Titres, gras, italique, souligné, listes à puces ou numérotées, tableaux (cellules fusionnées
// comprises), images et zones de texte. Pas les en-têtes et pieds de page, notes, commentaires,
// ni les objets (graphiques, équations) : « Télécharger » les montre dans Word.
// Code pur, testé sous Node (test/preview.test.js) ; l'affichage est dans ui/preview.js.

import { parseXml, parseRels, kids, kid, find, findAll, textOf, attr, relId, path } from './xml.js';

const EMU = 9525; // un pixel CSS en EMU (unité de mesure d'Office)

const on = (el) => !!el && !['0', 'false', 'off', 'none'].includes(el.attrs['w:val'] ?? el.attrs.val ?? '');
const val = (el) => (el ? attr(el, 'val') : null);

/** Styles de paragraphe : identifiant → niveau de titre (1 à 6), « title » ou « subtitle ». */
function headingStyles(xml) {
  const out = new Map();
  const styles = findAll(parseXml(xml), 'style').filter((s) => attr(s, 'type') === 'paragraph');
  const byId = new Map(styles.map((s) => [attr(s, 'styleId'), s]));
  const level = (s, seen = new Set()) => {
    if (!s || seen.has(s)) return null;
    seen.add(s);
    const name = (val(kid(s, 'name')) ?? '').toLowerCase();
    if (name === 'title' || name === 'titre') return 'title';
    if (name === 'subtitle' || name === 'sous-titre') return 'subtitle';
    const outline = val(path(s, 'pPr', 'outlineLvl'));
    if (outline !== null && Number(outline) < 9) return Math.min(6, Number(outline) + 1);
    const m = /^(?:heading|titre)\s*(\d)$/.exec(name);
    if (m) return Math.min(6, Number(m[1]));
    return level(byId.get(val(kid(s, 'basedOn'))), seen);
  };
  for (const [id, s] of byId) {
    const l = level(s);
    if (l) out.set(id, l);
  }
  return out;
}

/** Numérotation des listes : numId → niveaux [{ fmt, text, start }]. */
function numbering(xml) {
  const doc = parseXml(xml);
  const abstract = new Map(
    findAll(doc, 'abstractNum').map((a) => [
      attr(a, 'abstractNumId'),
      kids(a, 'lvl').map((l) => ({ fmt: val(kid(l, 'numFmt')) ?? 'bullet', text: val(kid(l, 'lvlText')) ?? '', start: Number(val(kid(l, 'start')) ?? 1) })),
    ]),
  );
  return new Map(findAll(doc, 'num').map((n) => [attr(n, 'numId'), abstract.get(val(kid(n, 'abstractNumId'))) ?? []]));
}

const ROMAN = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
function counter(n, fmt) {
  if (fmt === 'lowerLetter' || fmt === 'upperLetter') {
    const s = String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.floor((n - 1) / 26) + 1);
    return fmt === 'upperLetter' ? s.toUpperCase() : s;
  }
  if (fmt === 'lowerRoman' || fmt === 'upperRoman') {
    let s = '';
    for (const [v, r] of ROMAN) for (; n >= v; n -= v) s += r;
    return fmt === 'upperRoman' ? s.toUpperCase() : s;
  }
  return String(n);
}
const BULLETS = ['•', '◦', '▪'];

/** Document Word (archive ouverte par openZip) → { blocks }. */
export async function readDocx(zip) {
  if (!zip.has('word/document.xml')) throw new Error('document Word illisible');
  const doc = parseXml(await zip.text('word/document.xml'));
  const rels = zip.has('word/_rels/document.xml.rels') ? parseRels(await zip.text('word/_rels/document.xml.rels'), 'word') : new Map();
  const headings = zip.has('word/styles.xml') ? headingStyles(await zip.text('word/styles.xml')) : new Map();
  const lists = zip.has('word/numbering.xml') ? numbering(await zip.text('word/numbering.xml')) : new Map();
  const counts = new Map(); // numId → compteurs par niveau

  function listLabel(numPr) {
    const id = val(kid(numPr, 'numId'));
    const depth = Math.min(8, Number(val(kid(numPr, 'ilvl')) ?? 0));
    const levels = lists.get(id);
    if (!id || id === '0' || !levels) return null;
    const lvl = levels[depth] ?? { fmt: 'bullet', text: '', start: 1 };
    const c = counts.get(id) ?? [];
    c[depth] = (c[depth] ?? lvl.start - 1) + 1;
    c.length = depth + 1; // un niveau plus bas repart de son début
    counts.set(id, c);
    if (lvl.fmt === 'bullet' || lvl.fmt === 'none') return { depth, label: lvl.fmt === 'none' ? '' : BULLETS[depth % 3] };
    const label = (lvl.text || `%${depth + 1}.`).replace(/%(\d)/g, (_, k) => counter(c[k - 1] ?? levels[k - 1]?.start ?? 1, levels[k - 1]?.fmt ?? 'decimal'));
    return { depth, label };
  }

  function image(node) {
    const blip = find(node, 'blip');
    const target = rels.get(relId(blip, 'embed') ?? relId(find(node, 'imagedata')))?.target;
    if (!target) return null;
    const ext = find(node, 'extent');
    return { img: target, w: Math.round(Number(ext?.attrs.cx ?? 0) / EMU) || null, h: Math.round(Number(ext?.attrs.cy ?? 0) / EMU) || null };
  }

  /** Contenu d'un paragraphe : runs, puis blocs des zones de texte qu'il contient. */
  function inline(node, out, boxes, fmt = {}) {
    for (const k of kids(node)) {
      switch (k.name) {
        case 'r': {
          const pr = kid(k, 'rPr');
          const va = val(kid(pr, 'vertAlign'));
          const f = { b: on(kid(pr, 'b')) || undefined, i: on(kid(pr, 'i')) || undefined, u: (kid(pr, 'u') && val(kid(pr, 'u')) !== 'none') || undefined, s: on(kid(pr, 'strike')) || undefined, sup: va === 'superscript' || undefined, sub: va === 'subscript' || undefined };
          inline(k, out, boxes, f);
          break;
        }
        case 't':
          out.push({ text: textOf(k), ...fmt });
          break;
        case 'tab':
          out.push({ text: '\t', ...fmt });
          break;
        case 'br':
          if (attr(k, 'type') === 'page') out.push({ page: true });
          else out.push({ text: '\n' });
          break;
        case 'cr':
          out.push({ text: '\n' });
          break;
        case 'noBreakHyphen':
          out.push({ text: '‑', ...fmt });
          break;
        case 'drawing':
        case 'pict':
        case 'object': {
          const box = find(k, 'txbxContent');
          if (box) boxes.push(...blocks(box));
          else {
            const img = image(k);
            if (img) out.push(img);
          }
          break;
        }
        case 'AlternateContent':
          inline(kid(k, 'Choice') ?? kid(k, 'Fallback'), out, boxes, fmt);
          break;
        case 'hyperlink':
        case 'ins':
        case 'smartTag':
        case 'customXml':
        case 'fldSimple':
          inline(k, out, boxes, fmt);
          break;
        case 'sdt':
          inline(kid(k, 'sdtContent'), out, boxes, fmt);
          break;
        default:
          break; // del, rPr, fldChar, instrText… : rien à montrer
      }
    }
    return out;
  }

  function paragraph(p) {
    const pr = kid(p, 'pPr');
    const style = val(kid(pr, 'pStyle'));
    const numPr = kid(pr, 'numPr');
    const jc = val(kid(pr, 'jc'));
    const boxes = [];
    const runs = inline(p, [], boxes);
    const out = [];
    const page = runs.findIndex((r) => r.page);
    if (page >= 0 && runs.slice(0, page).every((r) => !r.text?.trim() && !r.img)) out.push({ t: 'break' });
    out.push({
      t: 'p',
      level: headings.get(style) ?? 0,
      list: numPr ? listLabel(numPr) : null,
      align: jc === 'center' ? 'center' : jc === 'right' || jc === 'end' ? 'right' : jc === 'both' || jc === 'distribute' ? 'justify' : null,
      runs: runs.filter((r) => !r.page),
    });
    if (page >= 0 && out.length === 1) out.push({ t: 'break' });
    return out.concat(boxes);
  }

  function table(tbl) {
    const rows = [];
    const open = []; // colonne de grille → cellule en cours de fusion verticale
    for (const tr of kids(tbl, 'tr')) {
      const row = [];
      let col = 0;
      for (const tc of kids(tr, 'tc')) {
        const pr = kid(tc, 'tcPr');
        const span = Math.max(1, Number(val(kid(pr, 'gridSpan')) ?? 1));
        const vm = kid(pr, 'vMerge');
        if (vm && val(vm) !== 'restart' && open[col]) {
          open[col].rs += 1; // suite d'une fusion verticale : la cellule du dessus s'allonge
        } else {
          const cell = { cs: span, rs: 1, blocks: blocks(tc) };
          row.push(cell);
          for (let i = 0; i < span; i++) open[col + i] = vm ? cell : null;
        }
        col += span;
      }
      rows.push(row);
    }
    return { t: 'table', rows };
  }

  function blocks(node) {
    const out = [];
    for (const k of kids(node)) {
      if (k.name === 'p') out.push(...paragraph(k));
      else if (k.name === 'tbl') out.push(table(k));
      else if (k.name === 'sdt') out.push(...blocks(kid(k, 'sdtContent')));
      else if (k.name === 'customXml' || k.name === 'ins') out.push(...blocks(k));
      else if (k.name === 'AlternateContent') out.push(...blocks(kid(k, 'Choice') ?? kid(k, 'Fallback')));
    }
    return out;
  }

  const body = find(doc, 'body');
  if (!body) throw new Error('document Word illisible');
  return { blocks: blocks(body) };
}
