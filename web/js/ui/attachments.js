// Pièces jointes : vues et téléchargées dans ISIS Hub, sans repasser par la messagerie.
//
// Sécurité : le contenu d'une pièce jointe n'est JAMAIS interprété comme une page. Sont affichés,
// d'après leur contenu (le type annoncé par l'expéditeur ne compte pas) : les images (PNG, JPEG,
// GIF, WebP), les PDF, et les documents Word, Excel, PowerPoint, CSV, code et carnets Jupyter,
// relus et redessinés comme du texte (ui/preview.js : ni scripts, ni macros, ni liens actifs).
// Le reste (SVG, anciens formats Office…) est seulement proposé au téléchargement, sous le type
// neutre application/octet-stream ; un .html s'affiche en code source.

import { $, h, icon, toast } from '../core/dom.js';
import * as mail from '../portals/mail.js';
import { modal } from './layout.js';
import { kb as kbDot, previewKind, safeName, viewable, inlinePdf } from '../portals/files.js';
import { showPdf } from './pdfview.js';

export { viewable };
/** Taille lisible, à la française (« 9,4 Mo », pas « 9.4 Mo »). */
export const kb = (n) => kbDot(n).replace('.', ',');

const MAX = 25 * 1024 * 1024;


// Une seule visionneuse pour la page (mails et Moodle s'en servent tous les deux).
let shared = null;
export const createAttachmentViewer = () => (shared ??= makeViewer());

function makeViewer() {
  const dialog = $('dialog[data-att-viewer]');
  const body = $('[data-att-body]', dialog);
  const dl = $('[data-att-download]', dialog);
  let urls = [];
  const revoke = () => {
    urls.forEach((u) => URL.revokeObjectURL(u));
    urls = [];
  };
  let shown = null; // aperçu en cours (PDF, document) : sa mémoire est rendue à la fermeture
  let seq = 0; // fichier en cours d'ouverture : un plus récent l'emporte
  const closeShown = () => {
    shown?.destroy();
    shown = null;
  };
  const sheet = modal(dialog, { onClose: () => (seq++, closeShown(), body.replaceChildren(), revoke()) });

  async function bytesOf(m, a) {
    if (a.size > MAX) throw new Error('pièce jointe trop lourde pour être ouverte ici (25 Mo au plus)');
    return mail.partBytes(m, a.part);
  }

  const keep = (u) => (urls.push(u), u);

  /** Enregistre des octets sous un type neutre et un nom nettoyé : jamais ouverts par la page. */
  function save(bytes, name) {
    const u = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
    const link = h('a', { href: u, attrs: { download: safeName(name) } });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(u), 60_000);
  }

  /** Téléchargement direct d'un fichier quelconque : `load()` rend ses octets (et parfois son nom). */
  async function downloadFile({ name, load }, button) {
    if (button?.classList.contains('is-busy')) return;
    button?.classList.add('is-busy');
    button?.setAttribute('aria-busy', 'true');
    try {
      const got = await load();
      const bytes = got?.bytes ?? got;
      save(bytes, got?.name || name);
    } catch (err) {
      // Fichier qui ne s'ouvre que sur son site (Moodle) : la fiche donne le lien, un toast ne le pouvait pas.
      if (err?.link) return elsewhere(name, err, true);
      toast(`Téléchargement impossible : ${err.message}`, 'alert');
    } finally {
      button?.classList.remove('is-busy');
      button?.removeAttribute('aria-busy');
    }
  }

  /**
   * Aperçu dans le Hub (reconnu à son contenu : portals/files.js, previewKind), sinon proposé au
   * téléchargement ; `orDownload` : type inconnu d'avance, un autre fichier est alors téléchargé.
   */
  async function viewFile({ name, size, load, orDownload = false }) {
    const ticket = ++seq;
    closeShown();
    revoke();
    const meta = $('[data-att-meta]', dialog);
    $('[data-att-title]', dialog).textContent = name;
    meta.textContent = size ? kb(size) : '';
    body.replaceChildren(h('p.cs-none', {}, h('span.spinner'), ' Ouverture…'));
    dl.removeAttribute('href');
    dl.hidden = true; // rien à télécharger tant que le fichier n'est pas lu (le bouton ne faisait rien)
    sheet.open();
    try {
      const got = await load();
      if (ticket !== seq) return;
      const bytes = got?.bytes ?? got;
      const fileName = got?.name || name;
      const type = previewKind(fileName, bytes);
      if (!size) meta.textContent = kb(bytes.length);
      // Une seule copie des octets : « Télécharger » (type neutre) et l'aperçu en dérivent.
      const file = new Blob([bytes], { type: 'application/octet-stream' });
      const as = (t) => keep(URL.createObjectURL(file.slice(0, file.size, t)));
      dl.href = as('application/octet-stream');
      dl.setAttribute('download', safeName(fileName));
      dl.hidden = false;
      if (type?.startsWith('image/')) {
        body.replaceChildren(h('img.att-img', { src: as(type), alt: fileName }));
      } else if (type === 'application/pdf') {
        const box = h('div.att-pdfv', { attrs: { tabindex: '0', 'aria-label': `PDF : ${fileName}` } }, h('p.cs-none', {}, h('span.spinner'), ' Mise en page…'));
        body.replaceChildren(box);
        try {
          const view = await showPdf(box, bytes);
          if (ticket !== seq) return view.destroy();
          shown = view;
          meta.textContent += ` · ${view.pages} page${view.pages > 1 ? 's' : ''}`;
        } catch {
          if (ticket === seq) nativePdf(fileName, as('application/pdf'));
        }
      } else if (type) {
        // Word, Excel, PowerPoint, CSV, code, carnet : lus dans la page (chargés à la demande).
        const box = h('div.pv', { attrs: { tabindex: '0', 'aria-label': `Aperçu : ${fileName}` } }, h('p.cs-none', {}, h('span.spinner'), ' Mise en page…'));
        body.replaceChildren(box);
        try {
          const { showPreview } = await import('./preview.js');
          const view = await showPreview(box, bytes, type);
          if (ticket !== seq) return view.destroy();
          shown = view;
          if (view.summary) meta.textContent += ` · ${view.summary}`;
        } catch (err) {
          if (ticket === seq) noPreview(fileName, err);
        }
      } else if (orDownload) {
        sheet.close();
        save(bytes, fileName);
        toast('Ce fichier ne s’affiche pas dans le Hub : il est téléchargé.', 'download');
      } else {
        body.replaceChildren(h('p.cs-none', { text: 'Ce fichier ne peut pas être affiché ici en toute sécurité : télécharge-le pour l’ouvrir.' }));
      }
    } catch (err) {
      if (ticket !== seq) return;
      if (err?.link) elsewhere(name, err);
      else body.replaceChildren(h('p.cs-none', { text: `Ouverture impossible : ${err.message}` }));
    }
  }

  /**
   * Fichier qui ne s'ouvre que sur son site (`err.link` : { href, text }, voir portals/moodle-course.js) :
   * le lien pour l'y ouvrir, et pas de « Télécharger », qui n'aurait rien à télécharger.
   */
  function elsewhere(fileName, err, open = false) {
    if (open) {
      seq++;
      closeShown();
      revoke();
      $('[data-att-title]', dialog).textContent = fileName;
      $('[data-att-meta]', dialog).textContent = '';
      dl.removeAttribute('href');
      dl.hidden = true;
    }
    const why = String(err.message ?? '');
    body.replaceChildren(
      h(
        'div.att-nopdf',
        {},
        h('span.att-nopdf-ic', {}, icon('doc', 'ic')),
        h('b', { text: fileName }),
        h('p', { text: `${why.charAt(0).toUpperCase()}${why.slice(1)} : ISIS Hub ne peut ni l’afficher ni le télécharger.` }), // (« : » jamais en début de ligne)
        h('a.btn.btn--primary', { href: err.link.href, target: '_blank', rel: 'noopener' }, err.link.text, icon('ext', 'ic ic--xs btn-arrow')),
      ),
    );
    if (open) sheet.open();
  }

  /** Aperçu impossible (fichier abîmé, protégé, navigateur trop ancien) : on propose le téléchargement. */
  function noPreview(fileName, err) {
    const why = err instanceof Error && /^[a-zà-ÿ’' ]+$/i.test(err.message) ? ` (${err.message})` : '';
    body.replaceChildren(
      h(
        'div.att-nopdf',
        {},
        h('span.att-nopdf-ic', {}, icon('doc', 'ic')),
        h('b', { text: fileName }),
        h('p', { text: `L’aperçu de ce fichier n’a pas pu être affiché${why}. Télécharge-le pour l’ouvrir.` }),
        h('a.btn.btn--primary', { href: dl.href, attrs: { download: safeName(fileName) }, text: 'Télécharger' }),
      ),
    );
  }

  /** Navigateur trop ancien pour PDF.js : son propre lecteur, dans un cadre (ou celui du téléphone). */
  function nativePdf(fileName, url) {
    if (!inlinePdf()) {
      // Pas de lecteur PDF dans la page (vieil Android…) : un cadre resterait gris.
      body.replaceChildren(
        h(
          'div.att-nopdf',
          {},
          h('span.att-nopdf-ic', {}, icon('doc', 'ic')),
          h('b', { text: fileName }),
          h('p', { text: 'Ce navigateur n’affiche pas les PDF dans une page : ouvre-le avec le lecteur de ton téléphone.' }),
          h('a.btn.btn--primary', { href: url, target: '_blank', rel: 'noopener', text: 'Ouvrir le PDF' }),
        ),
      );
      return;
    }
    body.replaceChildren(
      h('iframe.att-pdf', { src: url, title: fileName, attrs: { referrerpolicy: 'no-referrer' } }),
      h('p.hint.att-hint', {}, 'Le PDF s’affiche mal ? ', h('a', { href: url, target: '_blank', rel: 'noopener', text: 'Ouvre-le en plein écran' }), ' ou utilise « Télécharger ».'),
    );
  }

  /** Pièce jointe d'un mail. */
  const view = (m, a) => viewFile({ name: a.name, size: a.size, load: () => bytesOf(m, a) });
  const download = (m, a, button) => downloadFile({ name: a.name, load: () => bytesOf(m, a) }, button);

  return { view, download, viewFile, downloadFile };
}
