// Aperçu des tableurs : Excel (.xlsx) et CSV, lus en une grille de textes déjà mis en forme
// (dates, pourcentages, montants comme dans Excel). Code pur, testé sous Node (test/preview.test.js) ;
// l'affichage est dans ui/preview.js.
//
// Ce qu'on montre : les valeurs (le dernier résultat calculé des formules), les feuilles, les
// cellules fusionnées et la largeur des colonnes. Pas les graphiques, couleurs ni mises en forme
// conditionnelles. Les très grandes feuilles ne montrent que leurs premières lignes.

import { parseXml, parseRels, kids, kid, find, findAll, textOf, relId } from './xml.js';

export const MAX_ROWS = 1500;
export const MAX_COLS = 100;
const SHEET_HEAD = 4 * 1024 * 1024; // XML lu au plus par feuille (les premières lignes suffisent)

// ------------------------------------------------------------------ formats de nombre

const BUILTIN = {
  1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 14: 'dd/mm/yyyy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy',
  18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'dd/mm/yyyy h:mm', 37: '#,##0', 38: '#,##0', 39: '#,##0.00', 40: '#,##0.00',
  44: '#,##0.00 €', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0', 49: '@',
};

/** Code de format Excel → { kind: 'number'|'percent'|'date'|'time'|'datetime'|'text', decimals, group, unit }. */
export function readFormat(code = '') {
  const first = code.split(';')[0];
  const plain = first.replace(/"[^"]*"|\\.|\[[^\]]*\]|_.|\*./g, ''); // sans textes, couleurs ni espacements
  if (first.trim() === '@') return { kind: 'text' };
  const date = /[dy]/i.test(plain) || (/m/i.test(plain) && !/[hs]/i.test(plain) && !/[0#]/.test(plain));
  const time = /[hs]/i.test(plain);
  if (date || time) return { kind: date && time ? 'datetime' : date ? 'date' : 'time', seconds: /s/i.test(plain) };
  const dec = /\.([0#]+)/.exec(plain);
  const unit = /€|\$|£/.exec(first.replace(/\[\$([^-\]]+)[^\]]*\]/g, '$1'))?.[0] ?? '';
  return { kind: plain.includes('%') ? 'percent' : 'number', decimals: dec ? dec[1].length : 0, group: plain.includes(','), unit, fixed: /[0#]/.test(plain) };
}

const two = (n) => String(n).padStart(2, '0');

/** Nombre sans format : comme « Standard » d'Excel (10 chiffres significatifs, virgule). */
export function general(n) {
  if (!Number.isFinite(n)) return String(n);
  const s = Number.isInteger(n) && Math.abs(n) < 1e15 ? String(n) : String(Number(n.toPrecision(10)));
  return s.replace('.', ',');
}

/** Valeur numérique d'une cellule, mise en forme selon son format. */
export function formatNumber(n, fmt, date1904 = false) {
  if (!fmt || fmt.kind === 'text') return general(n);
  if (fmt.kind === 'date' || fmt.kind === 'time' || fmt.kind === 'datetime') {
    const ms = Math.round((n - (date1904 ? -1462 : 0) - 25569) * 86400000);
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return general(n);
    const day = `${two(d.getUTCDate())}/${two(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
    const time = `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}${fmt.seconds ? `:${two(d.getUTCSeconds())}` : ''}`;
    return fmt.kind === 'date' ? day : fmt.kind === 'time' ? time : `${day} ${time}`;
  }
  if (!fmt.fixed) return general(n);
  const v = fmt.kind === 'percent' ? n * 100 : n;
  const s = v.toLocaleString('fr-FR', { minimumFractionDigits: fmt.decimals, maximumFractionDigits: fmt.decimals, useGrouping: fmt.group });
  return `${s}${fmt.kind === 'percent' ? ' %' : ''}${fmt.unit ? ` ${fmt.unit}` : ''}`;
}

// ------------------------------------------------------------------ références de cellules

/** « C » → 2, « AA » → 26. */
export const colIndex = (letters) => [...letters.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
/** 2 → « C ». */
export function colName(i) {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
/** « B3 » → { r: 2, c: 1 }. */
export function cellRef(ref) {
  const m = /^\$?([A-Z]{1,3})\$?(\d+)$/i.exec(ref ?? '');
  return m ? { r: Number(m[2]) - 1, c: colIndex(m[1]) } : null;
}

// ------------------------------------------------------------------ Excel

/** Textes partagés (sharedStrings.xml) : sans la phonétique japonaise (rPh). */
function sharedStrings(xml) {
  return kids(find(parseXml(xml), 'sst'), 'si').map((si) =>
    kids(si)
      .filter((k) => k.name === 't' || k.name === 'r')
      .map(textOf)
      .join(''),
  );
}

/** Formats des styles de cellule (styles.xml) : index du style → format lu. */
function cellFormats(xml) {
  const doc = parseXml(xml);
  const custom = new Map(findAll(find(doc, 'numFmts'), 'numFmt').map((f) => [Number(f.attrs.numFmtId), f.attrs.formatCode]));
  return kids(find(doc, 'cellXfs'), 'xf').map((xf) => {
    const id = Number(xf.attrs.numFmtId ?? 0);
    const code = custom.get(id) ?? BUILTIN[id];
    return code ? readFormat(code) : null;
  });
}

/** Une feuille (XML) → grille. */
export function readSheet(xml, { name = '', strings = [], formats = [], date1904 = false, truncated = false } = {}) {
  const last = xml.lastIndexOf('</row>');
  const doc = parseXml(truncated && last > 0 ? xml.slice(0, last + 6) : xml); // feuille lue en partie : jusqu'à sa dernière ligne entière
  const ws = find(doc, 'worksheet') ?? doc;
  const rows = [];
  let width = 0;
  let more = truncated;
  let next = 0;
  for (const row of findAll(kid(ws, 'sheetData'), 'row')) {
    const r = row.attrs.r ? Number(row.attrs.r) - 1 : next;
    next = r + 1;
    if (r >= MAX_ROWS) {
      more = true;
      break;
    }
    const cells = (rows[r] = rows[r] ?? []);
    let c = 0;
    for (const cell of kids(row, 'c')) {
      c = cellRef(cell.attrs.r)?.c ?? c;
      if (c >= MAX_COLS) continue;
      const v = textOf(kid(cell, 'v'));
      const t = cell.attrs.t;
      let text = v;
      let num = false;
      if (t === 's') text = strings[Number(v)] ?? '';
      else if (t === 'inlineStr') text = textOf(kid(cell, 'is'));
      else if (t === 'b') text = v === '1' ? 'VRAI' : 'FAUX';
      else if (t === 'd') text = v.replace(/^(\d{4})-(\d{2})-(\d{2}).*/, '$3/$2/$1');
      else if (t !== 'str' && t !== 'e' && v !== '' && Number.isFinite(Number(v))) {
        text = formatNumber(Number(v), formats[Number(cell.attrs.s ?? 0)], date1904);
        num = true;
      }
      if (text !== '') {
        cells[c] = { t: text, n: num };
        width = Math.max(width, c + 1);
      }
      c += 1;
    }
  }
  const merges = findAll(kid(ws, 'mergeCells'), 'mergeCell')
    .map((m) => (m.attrs.ref ?? '').split(':').map(cellRef))
    .filter(([a, b]) => a && b && a.r < MAX_ROWS && a.c < MAX_COLS)
    .map(([a, b]) => ({ r: a.r, c: a.c, rs: Math.min(b.r, MAX_ROWS - 1) - a.r + 1, cs: Math.min(b.c, MAX_COLS - 1) - a.c + 1 }));
  for (const m of merges) width = Math.max(width, m.c + m.cs);
  const widths = [];
  for (const col of findAll(kid(ws, 'cols'), 'col')) {
    const w = Number(col.attrs.width);
    if (!w) continue;
    for (let i = Number(col.attrs.min) - 1; i < Math.min(Number(col.attrs.max), width); i++) widths[i] = Math.round(Math.min(400, Math.max(24, w * 7 + 5)));
  }
  return { name, rows: Array.from({ length: rows.length }, (_, i) => rows[i] ?? []), width, merges, widths, more };
}

/** Classeur Excel (archive ouverte par openZip) → { sheets: [grille…] }. */
export async function readXlsx(zip) {
  if (!zip.has('xl/workbook.xml')) throw new Error('classeur Excel illisible');
  const book = parseXml(await zip.text('xl/workbook.xml'));
  const rels = zip.has('xl/_rels/workbook.xml.rels') ? parseRels(await zip.text('xl/_rels/workbook.xml.rels'), 'xl') : new Map();
  const strings = zip.has('xl/sharedStrings.xml') ? sharedStrings(await zip.text('xl/sharedStrings.xml')) : [];
  const formats = zip.has('xl/styles.xml') ? cellFormats(await zip.text('xl/styles.xml')) : [];
  const date1904 = ['1', 'true'].includes(find(book, 'workbookPr')?.attrs.date1904);
  const sheets = [];
  for (const s of findAll(find(book, 'sheets'), 'sheet')) {
    if (s.attrs.state === 'hidden' || s.attrs.state === 'veryHidden') continue;
    const target = rels.get(relId(s))?.target;
    const name = s.attrs.name ?? `Feuille ${sheets.length + 1}`;
    if (!target || !zip.has(target)) {
      sheets.push({ name, rows: [], width: 0, merges: [], widths: [], more: false, chart: true });
      continue;
    }
    const { text, truncated } = await zip.head(target, SHEET_HEAD);
    sheets.push(readSheet(text, { name, strings, formats, date1904, truncated }));
  }
  if (!sheets.length) throw new Error('classeur vide');
  return { sheets };
}

// ------------------------------------------------------------------ CSV

/** Séparateur le plus probable d'un CSV (virgule, point-virgule, tabulation, barre). */
function delimiter(text) {
  const line = text.slice(0, 4096).split(/\r?\n/).slice(0, 5).join('\n').replace(/"[^"]*"/g, '');
  let best = ',';
  let most = 0;
  for (const d of [',', ';', '\t', '|']) {
    const n = line.split(d).length - 1;
    if (n > most) [best, most] = [d, n];
  }
  return best;
}

/** CSV (guillemets « "" » compris) → grille. */
export function readCsv(text, name = '') {
  const d = delimiter(text);
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  let more = false;
  let width = 0;
  const push = () => {
    if (row.length < MAX_COLS) row.push(cell === '' ? undefined : { t: cell, n: /^-?\d+(?:[.,]\d+)?$/.test(cell.trim()) });
    cell = '';
  };
  const endRow = () => {
    push();
    width = Math.max(width, row.length);
    rows.push(row);
    row = [];
    if (rows.length >= MAX_ROWS) more = true;
  };
  for (let i = 0; i < text.length && !more; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === d) push();
    else if (ch === '\n') endRow();
    else if (ch !== '\r') cell += ch;
  }
  if (!more && (cell !== '' || row.length)) endRow();
  return { sheets: [{ name, rows, width, merges: [], widths: [], more }] };
}
