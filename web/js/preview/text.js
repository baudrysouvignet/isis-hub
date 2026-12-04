// Aperçu des fichiers texte : code (Python, R, SQL…), notes, journaux, JSON, et carnets Jupyter
// (.ipynb). Tout est montré comme du texte, jamais interprété (un .html s'affiche en code source).
// Code pur, testé sous Node (test/preview.test.js) ; l'affichage est dans ui/preview.js.

export const MAX_TEXT = 1_000_000; // caractères montrés au plus
const MAX_CELLS = 500;
const MAX_OUT = 20_000; // caractères par sortie de cellule

/** Les premiers octets ressemblent-ils à du texte (pas d'octet nul hors UTF-16) ? */
export function looksText(b) {
  if ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff)) return true;
  for (let i = 0; i < Math.min(b.length, 8192); i++) if (b[i] === 0) return false;
  return true;
}

/** Octets → texte : UTF-8 (ou UTF-16 avec son BOM), sinon Windows-1252 (CSV d'Excel en français). */
export function decodeText(b) {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(b);
  } catch {
    return new TextDecoder('windows-1252').decode(b);
  }
}

const lines = (v) => (Array.isArray(v) ? v.join('') : typeof v === 'string' ? v : '');
const cap = (s) => (s.length > MAX_OUT ? `${s.slice(0, MAX_OUT)}\n…` : s);
const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g; // couleurs des messages d'erreur de Python

/**
 * Texte Markdown d'un carnet, lu simplement : [{ level (0 : texte, 1 à 3 : titre), text }], balises
 * HTML retirées. Chaque balise s'arrête au « < » suivant : un texte piégé ne bloque pas la page.
 */
export const mdLines = (source) =>
  source
    .replace(/<\/?[a-z][^<>]*>/gi, '')
    .split('\n')
    .map((line) => {
      const title = /^(#{1,6})[ \t]+(.*)$/.exec(line);
      return title ? { level: Math.min(3, title[1].length), text: title[2] } : { level: 0, text: line };
    });

/**
 * Carnet Jupyter (JSON) → { cells: [{ kind: 'md'|'code'|'raw', source, count, outputs }] } ;
 * une sortie est { text }, { error }, ou { img: 'png'|'jpeg', data: base64 }.
 */
export function readNotebook(text) {
  const nb = JSON.parse(text);
  if (!nb || !Array.isArray(nb.cells)) throw new Error('carnet Jupyter illisible');
  const cells = nb.cells.slice(0, MAX_CELLS).map((c) => {
    const kind = c.cell_type === 'markdown' ? 'md' : c.cell_type === 'code' ? 'code' : 'raw';
    const outputs = [];
    for (const o of Array.isArray(c.outputs) ? c.outputs : []) {
      if (o.output_type === 'stream') outputs.push({ text: cap(lines(o.text)) });
      else if (o.output_type === 'error') outputs.push({ error: cap([`${o.ename ?? 'Erreur'}: ${o.evalue ?? ''}`, ...(o.traceback ?? [])].join('\n').replace(ANSI, '')) });
      else if (o.data) {
        const png = lines(o.data['image/png']);
        const jpeg = lines(o.data['image/jpeg']);
        if (png) outputs.push({ img: 'png', data: png.replace(/\s+/g, '') });
        else if (jpeg) outputs.push({ img: 'jpeg', data: jpeg.replace(/\s+/g, '') });
        else if (o.data['text/plain']) outputs.push({ text: cap(lines(o.data['text/plain'])) });
      }
    }
    return { kind, source: lines(c.source), count: kind === 'code' ? (c.execution_count ?? null) : null, outputs };
  });
  return { cells, more: nb.cells.length > MAX_CELLS };
}
