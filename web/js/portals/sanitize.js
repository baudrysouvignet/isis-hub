// Affichage sûr du HTML d'un mail.
//
// Un mail est du contenu étranger : il ne doit rien exécuter, ni charger quoi que ce soit (une image
// distante suffit à prévenir l'expéditeur que le mail a été lu). On analyse donc le HTML dans un
// document inerte, puis on RECONSTRUIT un fragment en ne gardant qu'une liste fermée de balises et
// d'attributs. Scripts, styles, formulaires et cadres ne sont jamais recopiés. Une image devient un
// emplacement inerte (son adresse gardée à part, jamais chargée) : elle ne s'affiche que si
// l'étudiant le demande (« Afficher les images de ce mail », voir portals/mailimages.js).
// En plus, la politique de sécurité de la page bloquerait tout chargement externe.

const KEEP = new Set([
  'a', 'b', 'strong', 'i', 'em', 'u', 's', 'small', 'sub', 'sup', 'mark', 'code', 'pre', 'kbd',
  'p', 'br', 'hr', 'div', 'span', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption',
  'center', 'font', 'abbr', 'cite', 'q', 'address', 'figure', 'figcaption', 'section', 'article', 'header', 'footer',
]);
// Contenu entier ignoré (y compris le texte qu'ils contiennent).
const DROP = new Set(['script', 'style', 'noscript', 'template', 'iframe', 'frame', 'frameset', 'object', 'embed',
  'form', 'input', 'button', 'select', 'textarea', 'svg', 'math', 'video', 'audio', 'canvas', 'link', 'meta', 'title', 'head', 'base']);

const SAFE_HREF = /^(https?:|mailto:|tel:)/i;
// Adresse d'image qu'on saura afficher sur demande : jointe au mail (cid:), sur internet (http, https,
// par le serveur du Hub), ou écrite dans le mail (data:, images matricielles seulement).
const IMAGE_SRC = /^(cid:\S+|https?:\/\/\S+|data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+)$/i;
const size = (v) => (/^\d{1,4}$/.test(v ?? '') && Number(v) > 0 && Number(v) <= 2000 ? v : null);

let policy;
/** Analyse du HTML dans un document inerte (rien n'y est exécuté ni chargé). */
export function parse(html) {
  // Trusted Types : la seule chaîne HTML que la page accepte d'analyser passe par cette politique,
  // et le document produit est inerte (rien n'y est exécuté ni chargé).
  policy ??= globalThis.trustedTypes?.createPolicy?.('hub-mail-parser', { createHTML: (s) => s }) ?? { createHTML: (s) => s };
  return new DOMParser().parseFromString(policy.createHTML(html), 'text/html');
}

/** Rend { fragment, blockedImages } à insérer tel quel dans la page. */
export function sanitizeMail(html, doc = document) {
  const source = parse(html);
  let blockedImages = 0;

  function copy(node, out) {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        out.append(doc.createTextNode(child.nodeValue));
        continue;
      }
      if (child.nodeType !== 1) continue;
      const tag = child.localName;
      if (DROP.has(tag)) continue;
      if (tag === 'img') {
        const src = (child.getAttribute('src') || '').trim();
        const alt = (child.getAttribute('alt') || '').trim().slice(0, 200);
        if (IMAGE_SRC.test(src) && src.length <= 3_000_000) {
          blockedImages++;
          // Emplacement inerte : pas de src, rien n'est chargé tant que l'étudiant ne l'a pas demandé.
          const img = doc.createElement('img');
          img.className = 'mail-img';
          img.dataset.hubSrc = src.replace(/\s+/g, '');
          img.alt = alt;
          img.hidden = true;
          const w = size(child.getAttribute('width'));
          const ht = size(child.getAttribute('height'));
          if (w) img.setAttribute('width', w);
          if (ht && w) img.setAttribute('height', ht);
          out.append(img);
        }
        if (alt) {
          // Sa description, à la place de l'image tant qu'elle n'est pas affichée.
          const label = doc.createElement('span');
          label.className = 'mail-img-alt';
          label.textContent = `[${alt}]`;
          out.append(label);
        }
        continue;
      }
      if (!KEEP.has(tag)) {
        copy(child, out); // balise inconnue : on garde seulement son contenu
        continue;
      }
      const href = tag === 'a' ? (child.getAttribute('href') || '').trim() : '';
      // Un lien sans adresse sûre (javascript:, data:…) devient du simple texte.
      const unsafeLink = tag === 'a' && !SAFE_HREF.test(href);
      const el = doc.createElement(tag === 'font' || tag === 'center' || unsafeLink ? 'span' : tag);
      if (tag === 'a' && !unsafeLink) {
        el.setAttribute('href', href);
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noopener noreferrer nofollow');
      }
      if ((tag === 'td' || tag === 'th') && /^\d{1,2}$/.test(child.getAttribute('colspan') || '')) {
        el.setAttribute('colspan', child.getAttribute('colspan'));
      }
      copy(child, el);
      out.append(el);
    }
  }

  const fragment = doc.createDocumentFragment();
  copy(source.body ?? source.documentElement, fragment);
  return { fragment, blockedImages };
}

/** Texte brut → paragraphes, avec liens cliquables. */
export function textToFragment(text, doc = document) {
  const fragment = doc.createDocumentFragment();
  for (const block of text.replace(/\r\n?/g, '\n').split(/\n{2,}/)) {
    if (!block.trim()) continue;
    const p = doc.createElement('p');
    block.split('\n').forEach((line, i) => {
      if (i) p.append(doc.createElement('br'));
      let last = 0;
      for (const m of line.matchAll(/https?:\/\/[^\s<>"]+[^\s<>".,;:!?)]/g)) {
        p.append(doc.createTextNode(line.slice(last, m.index)));
        const a = doc.createElement('a');
        a.href = m[0];
        a.target = '_blank';
        a.rel = 'noopener noreferrer nofollow';
        a.textContent = m[0];
        p.append(a);
        last = m.index + m[0].length;
      }
      p.append(doc.createTextNode(line.slice(last)));
    });
    fragment.append(p);
  }
  return fragment;
}
