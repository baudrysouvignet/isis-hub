// Lecture du XML des fichiers Office, sans le navigateur (testée sous Node) : un arbre
// { name, attrs, kids } où kids mêle éléments et textes. Noms d'éléments sans leur préfixe
// (« w:p » → « p ») ; attributs avec (« r:id »).
//
// Sûr par construction : ni DTD ni entités déclarées (seules les 5 entités XML et les références
// numériques sont lues), donc ni « bombe » d'entités ni lecture de fichier externe. Lu d'un seul
// passage, caractère après caractère (aucune expression régulière qui revienne en arrière) : un
// fichier piégé ne peut pas bloquer la page. Profondeur et nombre d'éléments bornés : au-delà, la
// lecture s'arrête (`truncated` sur la racine) et l'aperçu montre le début.

export const MAX_NODES = 500_000; // éléments lus au plus (mémoire d'un téléphone)
export const MAX_DEPTH = 256; // imbrication au plus (le parcours des aperçus est récursif)
const NAMED = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

/** Texte XML → texte lisible (&amp; → &, &#233; → é…). */
export function unescapeXml(s) {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|lt|gt|amp|quot|apos);/gi, (_, e) => {
    if (e[0] !== '#') return NAMED[e.toLowerCase()];
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '';
  });
}

const local = (name) => name.slice(name.indexOf(':') + 1);
const isSpace = (c) => c === 32 || c === 9 || c === 10 || c === 13;

/** Attributs d'une balise (« a="1" b='2' »), lus d'un seul passage. */
function readAttrs(s) {
  const attrs = {};
  const n = s.length;
  let i = 0;
  while (i < n) {
    while (i < n && isSpace(s.charCodeAt(i))) i++;
    const from = i;
    while (i < n && s[i] !== '=' && !isSpace(s.charCodeAt(i))) i++;
    const name = s.slice(from, i);
    while (i < n && isSpace(s.charCodeAt(i))) i++;
    if (s[i] !== '=' || !name) {
      i += 1; // pas un attribut : on passe
      continue;
    }
    i += 1;
    while (i < n && isSpace(s.charCodeAt(i))) i++;
    const q = s[i];
    if (q !== '"' && q !== "'") continue;
    const close = s.indexOf(q, i + 1);
    if (close < 0) break;
    attrs[name] = unescapeXml(s.slice(i + 1, close));
    i = close + 1;
  }
  return attrs;
}

/** Analyse un document XML ; rend la racine (élément « #doc » qui contient tout). */
export function parseXml(text) {
  const root = { name: '#doc', attrs: {}, kids: [], truncated: false };
  const stack = [root];
  const n = text.length;
  let nodes = 0;
  let i = 0;
  const skipTo = (end, from) => {
    const at = text.indexOf(end, from);
    return at < 0 ? n : at + end.length;
  };
  while (i < n) {
    const top = stack[stack.length - 1];
    const lt = text.indexOf('<', i);
    if (lt < 0 || lt > i) top.kids.push(unescapeXml(text.slice(i, lt < 0 ? n : lt)));
    if (lt < 0) break;
    if (text.startsWith('<!--', lt)) i = skipTo('-->', lt + 4);
    else if (text.startsWith('<![CDATA[', lt)) {
      const end = text.indexOf(']]>', lt + 9);
      top.kids.push(text.slice(lt + 9, end < 0 ? n : end));
      i = end < 0 ? n : end + 3;
    } else if (text.startsWith('<?', lt)) i = skipTo('?>', lt + 2);
    else if (text.startsWith('<!', lt)) {
      // DOCTYPE et déclarations : passées, sous-ensemble [ … ] compris (rien n'y est lu).
      let j = lt + 2;
      let depth = 0;
      for (; j < n; j++) {
        const c = text[j];
        if (c === '[') depth++;
        else if (c === ']') depth--;
        else if (c === '>' && depth <= 0) break;
      }
      i = j + 1;
    } else {
      // Balise : jusqu'au « > » qui n'est pas entre guillemets.
      let j = lt + 1;
      let quote = 0;
      for (; j < n; j++) {
        const c = text.charCodeAt(j);
        if (quote) {
          if (c === quote) quote = 0;
        } else if (c === 34 || c === 39) quote = c;
        else if (c === 62) break;
      }
      if (j >= n) break; // balise jamais fermée : fin du document
      const inner = text.slice(lt + 1, j);
      i = j + 1;
      if (inner[0] === '/') {
        // Fermeture : on remonte jusqu'à l'élément ouvert du même nom (XML mal fermé toléré),
        // sans chercher plus haut que 64 niveaux.
        const name = local(inner.slice(1).trim());
        for (let k = stack.length - 1; k > 0 && k >= stack.length - 64; k--) {
          if (stack[k].name === name) {
            stack.length = k;
            break;
          }
        }
        continue;
      }
      if (++nodes > MAX_NODES) {
        root.truncated = true;
        break;
      }
      const self = inner.endsWith('/');
      const body = self ? inner.slice(0, -1) : inner;
      let k = 0;
      while (k < body.length && !isSpace(body.charCodeAt(k))) k++;
      const el = { name: local(body.slice(0, k)), attrs: k < body.length ? readAttrs(body.slice(k)) : {}, kids: [] };
      top.kids.push(el);
      if (!self && stack.length < MAX_DEPTH) stack.push(el);
    }
  }
  return root;
}

const isEl = (k) => typeof k === 'object';

/** Enfants directs nommés `name` (tous si name est absent). */
export const kids = (node, name) => (node?.kids ?? []).filter((k) => isEl(k) && (!name || k.name === name));
/** Premier enfant direct nommé `name`. */
export const kid = (node, name) => (node?.kids ?? []).find((k) => isEl(k) && k.name === name) ?? null;
/** Suit un chemin d'enfants directs : path(n, 'spPr', 'xfrm', 'off'). */
export const path = (node, ...names) => names.reduce((n, name) => kid(n, name), node);

/** Premier descendant nommé `name` (en profondeur). */
export function find(node, name) {
  for (const k of node?.kids ?? []) {
    if (!isEl(k)) continue;
    if (k.name === name) return k;
    const f = find(k, name);
    if (f) return f;
  }
  return null;
}

/** Tous les descendants nommés `name`, dans l'ordre du document (sans chercher dans ceux trouvés). */
export function findAll(node, name, out = []) {
  for (const k of node?.kids ?? []) {
    if (!isEl(k)) continue;
    if (k.name === name) out.push(k);
    else findAll(k, name, out);
  }
  return out;
}

/** Texte de tous les descendants. */
export const textOf = (node) => (node?.kids ?? []).map((k) => (isEl(k) ? textOf(k) : k)).join('');

/** Attribut par son nom local, quel que soit son préfixe (« r:embed », « embed »). */
export function attr(node, name) {
  if (!node) return null;
  if (name in node.attrs) return node.attrs[name];
  for (const [k, v] of Object.entries(node.attrs)) if (k.endsWith(`:${name}`)) return v;
  return null;
}

/** Identifiant de relation (« r:id », « r:embed ») : l'attribut préfixé d'abord (« id » seul est autre chose). */
export function relId(node, name = 'id') {
  if (!node) return null;
  for (const [k, v] of Object.entries(node.attrs)) if (k.endsWith(`:${name}`)) return v;
  return null;
}

/** Relations d'une partie (fichier .rels) : identifiant → { target (chemin dans l'archive), type }. */
export function parseRels(xml, base) {
  const out = new Map();
  for (const r of findAll(parseXml(xml), 'Relationship')) {
    const target = r.attrs.Target ?? '';
    if (r.attrs.TargetMode === 'External') continue;
    out.set(r.attrs.Id, { target: resolve(base, target), type: (r.attrs.Type ?? '').split('/').pop() });
  }
  return out;
}

/** Chemin d'une cible relative à un dossier de l'archive (« ../media/image1.png »). */
export function resolve(base, target) {
  const parts = target.startsWith('/') ? [] : base.split('/').filter(Boolean);
  for (const p of target.split('/')) {
    if (!p || p === '.') continue;
    if (p === '..') parts.pop();
    else parts.push(p);
  }
  return parts.join('/');
}

/** Dossier d'une partie : « ppt/slides/slide1.xml » → « ppt/slides ». */
export const dirOf = (p) => p.slice(0, p.lastIndexOf('/'));
/** Fichier des relations d'une partie : « ppt/slides/slide1.xml » → « ppt/slides/_rels/slide1.xml.rels ». */
export const relsOf = (p) => `${dirOf(p)}/_rels/${p.slice(p.lastIndexOf('/') + 1)}.rels`;
