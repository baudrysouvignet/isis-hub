// Lecteur PDF du Hub : PDF.js (Mozilla, web/vendor/pdfjs), servi par le Hub, chargé seulement
// quand un PDF s'ouvre. Chaque page est dessinée dans un <canvas>, à la largeur de la fenêtre :
// toutes les pages, de la même façon sur iPhone, iPad, Mac, PC et Android (le lecteur intégré des
// navigateurs n'y montre souvent que la première page, ou rien dans l'application installée).
//
// Sécurité : PDF.js ne reçoit que les octets du PDF ; ni scripts du PDF, ni formulaires XFA, ni
// liens actifs (pas de couche de texte ni d'annotations : un dessin seulement). Son « worker » est
// un fichier du Hub, autorisé par une règle Trusted Types qui n'accepte que lui.

import { h } from '../core/dom.js';

const BASE = new URL('../../vendor/pdfjs/', import.meta.url);
const WORKER = new URL('pdf.worker.min.mjs', BASE).href;
const MAX_PIXELS = 12e6; // par page : sous la limite des canvas de Safari sur iPhone
const NEAR = '150% 0px'; // pages dessinées autour de l'écran ; plus loin, elles sont libérées

let lib = null;
let worker = null;
let policy = null;

function workerUrl() {
  if (!globalThis.trustedTypes?.createPolicy) return WORKER;
  policy ??= trustedTypes.createPolicy('hub-pdf', {
    createScriptURL: (url) => {
      if (url !== WORKER) throw new TypeError('script refusé');
      return url;
    },
  });
  return policy.createScriptURL(WORKER);
}

async function ready() {
  lib ??= await import('../../vendor/pdfjs/pdf.min.mjs');
  worker ??= new lib.PDFWorker({ port: new Worker(workerUrl(), { type: 'module', name: 'pdf' }) });
  return lib;
}

/**
 * Affiche le PDF `bytes` dans `box` (vidé). Les octets sont confiés au worker de PDF.js : ne plus
 * s'en servir ensuite. Rend { pages, destroy() } ; échoue si le navigateur ne peut pas le lire.
 */
export async function showPdf(box, bytes) {
  const pdfjs = await ready();
  // Images décodées par PDF.js lui-même puis dessinées dans la page : les chemins rapides
  // (OffscreenCanvas, ImageDecoder du navigateur) dessinaient certains PDF en bandes sur Safari.
  const task = pdfjs.getDocument({
    data: bytes,
    worker,
    wasmUrl: new URL('wasm/', BASE).href,
    enableXfa: false,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
    verbosity: 0,
  });
  const doc = await task.promise;
  const first = (await doc.getPage(1)).getViewport({ scale: 1 });
  box.replaceChildren();
  box.style.setProperty('--page-ratio', `${first.width} / ${first.height}`);

  const slots = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const slot = h('div.att-page', { attrs: { role: 'img', 'aria-label': `Page ${n} sur ${doc.numPages}` } });
    slot.dataset.page = String(n);
    slots.push(slot);
    box.append(slot);
  }

  const drawn = new Map(); // page → tâche de dessin en cours, ou true
  async function draw(slot) {
    const n = Number(slot.dataset.page);
    if (drawn.has(n)) return;
    drawn.set(n, true);
    try {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      slot.style.setProperty('aspect-ratio', `${base.width} / ${base.height}`);
      let scale = ((slot.clientWidth || box.clientWidth) / base.width) * Math.min(window.devicePixelRatio || 1, 2);
      const pixels = base.width * base.height * scale * scale;
      if (pixels > MAX_PIXELS) scale *= Math.sqrt(MAX_PIXELS / pixels);
      const viewport = page.getViewport({ scale });
      const canvas = h('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const job = page.render({ canvas, viewport });
      drawn.set(n, job);
      await job.promise;
      if (drawn.get(n) === job) slot.replaceChildren(canvas);
    } catch (err) {
      if (err?.name !== 'RenderingCancelledException') slot.replaceChildren(h('p.att-page-err', { text: `Page ${n} illisible` }));
    }
  }
  function release(slot) {
    const n = Number(slot.dataset.page);
    const job = drawn.get(n);
    if (!job) return;
    job.cancel?.();
    drawn.delete(n);
    for (const c of slot.querySelectorAll('canvas')) c.width = c.height = 0; // rend la mémoire tout de suite (iPhone)
    slot.replaceChildren();
  }
  const io = new IntersectionObserver((entries) => entries.forEach((e) => (e.isIntersecting ? draw(e.target) : release(e.target))), { root: box, rootMargin: NEAR });
  slots.forEach((s) => io.observe(s));

  return {
    pages: doc.numPages,
    destroy() {
      io.disconnect();
      slots.forEach(release);
      task.destroy();
    },
  };
}
