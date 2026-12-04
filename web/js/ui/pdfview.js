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
const SHARPER = 1.15; // fenêtre agrandie de plus de 15 % : pages redessinées, pour rester nettes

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

/** Rapport largeur / hauteur d'une page, pour aspect-ratio. */
const ratio = (v) => `${v.width} / ${v.height}`;

/**
 * Échelle de dessin d'une page (base : sa taille à l'échelle 1, en points) affichée sur cssWidth
 * pixels CSS : nette sur les écrans haute densité (×2 au plus), et jamais plus de MAX_PIXELS.
 */
export function pageScale(base, cssWidth, dpr = 1) {
  let scale = (cssWidth / base.width) * Math.min(dpr > 0 ? dpr : 1, 2);
  const pixels = base.width * base.height * scale * scale;
  if (pixels > MAX_PIXELS) scale *= Math.sqrt(MAX_PIXELS / pixels);
  return scale;
}

/** Une page dessinée pour drawnWidth est-elle trop floue à width (rotation, plein écran) ? */
export const needsRedraw = (drawnWidth, width) => width > drawnWidth * SHARPER;

/** Libère tout de suite la mémoire d'un canvas (iPhone : limite de mémoire des canvas). */
const free = (canvas) => {
  canvas.width = canvas.height = 0;
};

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
  box.style.setProperty('--page-ratio', ratio(first)); // toutes les pages, en attendant la leur

  const slots = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const slot = h('div.att-page', { attrs: { role: 'img', 'aria-label': `Page ${n} sur ${doc.numPages}` } });
    slot.dataset.page = String(n);
    slots.push(slot);
    box.append(slot);
  }

  let closed = false;
  // La taille de chaque page, en arrière-plan : un PDF qui mêle portrait et paysage a chaque page
  // à sa hauteur avant qu'elle soit dessinée (rien ne saute en faisant défiler).
  (async () => {
    for (let n = 2; n <= doc.numPages && !closed; n++) {
      try {
        const v = (await doc.getPage(n)).getViewport({ scale: 1 });
        if (!closed) slots[n - 1].style.setProperty('aspect-ratio', ratio(v));
      } catch {
        // page abîmée : son dessin le dira
      }
    }
  })();

  // Page → son dessin (en cours ou fait) : { job, width }. Un dessin plus récent de la même page
  // remplace le précédent, qui s'arrête sans rien afficher.
  const drawn = new Map();
  const near = new Set(); // pages autour de l'écran
  async function draw(slot) {
    const width = slot.clientWidth;
    if (!width || closed) return; // pas encore mise en page : redessinée quand elle le sera (ResizeObserver)
    drawn.get(slot)?.job?.cancel();
    const mine = { job: null, width };
    drawn.set(slot, mine);
    const n = Number(slot.dataset.page);
    let canvas = null;
    try {
      const page = await doc.getPage(n);
      if (drawn.get(slot) !== mine) return;
      const base = page.getViewport({ scale: 1 });
      slot.style.setProperty('aspect-ratio', ratio(base));
      const viewport = page.getViewport({ scale: pageScale(base, width, window.devicePixelRatio) });
      canvas = h('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      mine.job = page.render({ canvas, viewport });
      await mine.job.promise;
      if (drawn.get(slot) !== mine) return free(canvas);
      slot.querySelectorAll('canvas').forEach(free); // l'ancien dessin (plus flou) part une fois le nouveau prêt
      slot.replaceChildren(canvas);
    } catch (err) {
      if (canvas) free(canvas);
      if (drawn.get(slot) === mine && err?.name !== 'RenderingCancelledException') slot.replaceChildren(h('p.att-page-err', { text: `Page ${n} illisible` }));
    }
  }
  function release(slot) {
    const cur = drawn.get(slot);
    if (!cur) return;
    cur.job?.cancel();
    drawn.delete(slot);
    slot.querySelectorAll('canvas').forEach(free);
    slot.replaceChildren();
  }

  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.isIntersecting) {
          near.add(e.target);
          if (!drawn.has(e.target)) draw(e.target);
        } else {
          near.delete(e.target);
          release(e.target);
        }
      }
    },
    { root: box, rootMargin: NEAR },
  );
  slots.forEach((s) => io.observe(s));

  // Fenêtre agrandie (rotation du téléphone, plein écran) : les pages proches sont redessinées à
  // la nouvelle largeur, pour rester nettes ; une page pas encore mise en page est dessinée.
  let settle = 0;
  const ro =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => {
          clearTimeout(settle);
          settle = setTimeout(() => {
            for (const slot of near) {
              const cur = drawn.get(slot);
              if (!cur || needsRedraw(cur.width, slot.clientWidth)) draw(slot);
            }
          }, 200);
        })
      : null;
  ro?.observe(box);

  return {
    pages: doc.numPages,
    destroy() {
      closed = true;
      clearTimeout(settle);
      io.disconnect();
      ro?.disconnect();
      slots.forEach(release);
      task.destroy();
    },
  };
}
