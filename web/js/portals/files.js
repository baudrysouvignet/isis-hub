// Pièces jointes : reconnaissance du type réel et nom de fichier sûr (code pur, testé sous Node).

import { openZip, isZip } from '../preview/zip.js';
import { looksText } from '../preview/text.js';

// Virgule décimale, comme partout dans le Hub (« 3,8 Mo »).
export const kb = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1).replace('.', ',')} Mo` : `${Math.max(1, Math.round(n / 1024))} Ko`);

const starts = (b, sig, at = 0) => sig.every((x, i) => b[at + i] === x);

/** Type réel d'après les premiers octets, parmi ceux qu'on accepte d'afficher ; sinon null. */
export function sniff(b) {
  if (starts(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (starts(b, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (starts(b, [0x47, 0x49, 0x46, 0x38])) return 'image/gif';
  if (starts(b, [0x52, 0x49, 0x46, 0x46]) && starts(b, [0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
  if (starts(b, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf';
  return null;
}

/** Nom de fichier sans chemin ni caractères de contrôle. */
export const safeName = (n) =>
  (n || 'piece-jointe').replace(/[\\/\u0000-\u001f\u007f]+/g, '_').replace(/^\.+/, '').slice(0, 180) || 'piece-jointe';

/** Extension d'un nom de fichier, en minuscules (« Rapport.DOCX » → « docx »). */
export const extOf = (name = '') => (/\.([a-z0-9]{1,8})$/i.exec(name)?.[1] ?? '').toLowerCase();

// Ce que le Hub sait montrer (ui/preview.js) : Word, Excel et PowerPoint récents, et le texte.
// Les anciens formats binaires (.doc, .xls, .ppt) et le reste sont seulement téléchargés.
const OFFICE = ['docx', 'docm', 'dotx', 'xlsx', 'xlsm', 'xltx', 'pptx', 'pptm', 'ppsx', 'potx'];
const TEXT = ['txt', 'md', 'csv', 'tsv', 'log', 'json', 'xml', 'yml', 'yaml', 'ini', 'cfg', 'conf', 'toml', 'tex', 'bib', 'ipynb', 'hl7', 'py', 'r', 'rmd', 'sql', 'js', 'ts', 'jsx', 'tsx', 'java', 'kt', 'c', 'h', 'cpp', 'hpp', 'cs', 'go', 'rs', 'php', 'rb', 'swift', 'scala', 'm', 'sh', 'bat', 'ps1', 'html', 'htm', 'css', 'sas', 'properties'];
/** Extensions ouvertes dans le Hub plutôt que téléchargées. */
export const PREVIEW_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'pdf', ...OFFICE, ...TEXT]);

/** Pièce jointe qu'on propose d'ouvrir (le contenu sera de toute façon vérifié par previewKind). */
export const viewable = (a) =>
  PREVIEW_EXT.has(extOf(a.name)) || /^(image\/(png|jpe?g|gif|webp)|application\/pdf|text\/(plain|csv)|application\/vnd\.openxmlformats-officedocument\.)/i.test(a.mime ?? '');

/**
 * Comment montrer un fichier, d'après son contenu (et son nom pour le texte) : un type d'image,
 * « application/pdf », « docx », « xlsx », « pptx », « csv », « ipynb », « text », sinon null
 * (téléchargement). Un document Office est reconnu à ce que contient l'archive, quel que soit
 * son nom ; un fichier texte doit avoir une extension connue et ne contenir aucun octet nul.
 */
export function previewKind(name, b) {
  const type = sniff(b);
  if (type) return type;
  if (isZip(b)) {
    try {
      const zip = openZip(b);
      if (zip.has('word/document.xml')) return 'docx';
      if (zip.has('xl/workbook.xml')) return 'xlsx';
      if (zip.has('ppt/presentation.xml')) return 'pptx';
    } catch {
      // archive illisible : téléchargée
    }
    return null;
  }
  const ext = extOf(name);
  if (!TEXT.includes(ext) || !looksText(b)) return null;
  return ext === 'csv' || ext === 'tsv' ? 'csv' : ext === 'ipynb' ? 'ipynb' : 'text';
}

/**
 * Le navigateur sait-il afficher un PDF dans la page ? Non sur Android (Chrome, Samsung Internet…)
 * et quand l'étudiant a choisi « Télécharger les PDF » : un cadre y resterait gris. Le standard
 * `navigator.pdfViewerEnabled` le dit ; à défaut (vieux navigateurs), Android n'en a pas.
 */
export const inlinePdf = (nav = globalThis.navigator) => (typeof nav?.pdfViewerEnabled === 'boolean' ? nav.pdfViewerEnabled : !/Android/i.test(nav?.userAgent ?? ''));
