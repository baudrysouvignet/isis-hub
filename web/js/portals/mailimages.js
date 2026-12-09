// Images d'un mail, affichées seulement quand l'étudiant le demande (« Afficher les images de ce
// mail ») : une image chargée prévient l'expéditeur que le mail a été lu.
//   - jointe au mail (« cid: », logo d'une signature, capture collée) : lue dans la messagerie, par
//     le tunnel chiffré, comme une pièce jointe ;
//   - écrite dans le mail (« data: ») : affichée telle quelle ;
//   - sur internet : demandée au serveur du Hub (internal/mailimage), qui la va chercher. L'expéditeur
//     ne voit pas l'adresse IP de l'étudiant ; la page ne charge toujours rien d'ailleurs.
// Le choix est gardé sur cet appareil, mail par mail : rouvert, il montre ses images.

import { inlinePart, partBytes } from './mail.js';
import { prefs } from '../core/store.js';

const RASTER = /^image\/(png|jpeg|gif|webp|bmp|x-icon|avif)$/i;
const MAX_IMAGES = 60;
const PARALLEL = 4;
const REMEMBERED = 400; // mails retenus sur l'appareil, les plus récents

/** Clé d'un mail pour « toujours afficher ses images » : son identifiant de message. */
const keyOf = (m) => m?.messageId || (m?.folder && m?.id ? `${m.folder}:${m.id}` : null);

const remembered = (pref, m) => {
  const k = keyOf(m);
  return Boolean(k) && (prefs.get(pref, []) ?? []).includes(k);
};
function remember(pref, m, on) {
  const k = keyOf(m);
  if (!k) return;
  const list = (prefs.get(pref, []) ?? []).filter((x) => x !== k);
  if (on) list.push(k);
  prefs.set(pref, list.slice(-REMEMBERED));
}
export const imagesAllowed = (m) => remembered('mailImages', m);
export const rememberImages = (m, on) => remember('mailImages', m, on);

async function remote(url) {
  const res = await fetch('api/mail/image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
    credentials: 'omit',
    cache: 'no-store',
  });
  const type = res.headers.get('Content-Type') || '';
  if (!res.ok || !RASTER.test(type)) throw new Error(`image indisponible (${res.status})`);
  return URL.createObjectURL(await res.blob());
}

async function inline(mail, cid) {
  const part = inlinePart(mail.structure, decodeURIComponent(cid));
  if (!part || !RASTER.test(part.mime || '')) throw new Error('image absente du mail');
  const bytes = await partBytes(mail, part);
  return URL.createObjectURL(new Blob([bytes], { type: part.mime }));
}

const sourceOf = (mail, src) => {
  if (/^data:image\//i.test(src)) return Promise.resolve(src);
  if (/^cid:/i.test(src)) return inline(mail, src.slice(4));
  return remote(src);
};

/**
 * Affiche les images de `container` (emplacements préparés par sanitizeMail). Rend
 * { shown, failed, release } : release() libère les images en mémoire (mail suivant).
 */
export async function showImages(container, mail) {
  const slots = [...container.querySelectorAll('img[data-hub-src]')].slice(0, MAX_IMAGES);
  const blobs = [];
  let shown = 0;
  let failed = 0;
  let next = 0;
  const worker = async () => {
    while (next < slots.length) {
      const img = slots[next++];
      try {
        const url = await sourceOf(mail, img.dataset.hubSrc);
        if (url.startsWith('blob:')) blobs.push(url);
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = reject;
          img.src = url;
        });
        img.hidden = false;
        if (img.nextElementSibling?.classList.contains('mail-img-alt')) img.nextElementSibling.hidden = true;
        shown++;
      } catch {
        failed++;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, slots.length) }, worker));
  return { shown, failed, release: () => blobs.forEach((u) => URL.revokeObjectURL(u)) };
}

/** Remet les emplacements comme avant (images masquées, mémoire libérée). */
export function hideImages(container, release) {
  for (const img of container.querySelectorAll('img.mail-img')) {
    img.hidden = true;
    img.removeAttribute('src');
    if (img.nextElementSibling?.classList.contains('mail-img-alt')) img.nextElementSibling.hidden = false;
  }
  release?.();
}
