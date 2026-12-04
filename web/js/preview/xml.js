// Lecture du XML des fichiers Office, sans le navigateur (testée sous Node) : un arbre
// { name, attrs, kids } où kids mêle éléments et textes. Noms d'éléments sans leur préfixe
// (« w:p » → « p ») ; attributs avec (« r:id »).
//
// Sûr par construction : ni DTD ni entités déclarées (seules les 5 entités XML et les références
// numériques sont lues), donc ni « bombe » d'entités ni lecture de fichier externe.

const TOKEN = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE(?:[^>[]|\[[^\]]*\])*>|<\/([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
const ATTR = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const NAMED = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

/** Texte XML → texte lisible (&amp; → &, &#233; → é…). */
export function unescapeXml(s) {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (_, e) => {
    if (e[0] !== '#') return NAMED[e.toLowerCase()];
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '';
  });
}

const local = (name) => name.slice(name.indexOf(':') + 1);

/** Analyse un document XML ; rend la racine (élément « #doc » qui contient tout). */
export function parseXml(text) {
  const root = { name: '#doc', attrs: {}, kids: [] };
  const stack = [root];
  TOKEN.lastIndex = 0;
  for (let m; (m = TOKEN.exec(text)); ) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.kids.push(m[1]);
    else if (m[2] !== undefined) {
      const name = local(m[2]);
      // Fermeture : on remonte jusqu'à l'élément ouvert du même nom (XML mal fermé toléré).
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].name === name) {
          stack.length = i;
          break;
        }
      }
    } else if (m[3] !== undefined) {
      const attrs = {};
      if (m[4]) for (let a; (a = ATTR.exec(m[4])); ) attrs[a[1]] = unescapeXml(a[2] ?? a[3]);
      ATTR.lastIndex = 0;
      const el = { name: local(m[3]), attrs, kids: [] };
      top.kids.push(el);
      if (!m[5]) stack.push(el);
    } else if (m[6] !== undefined) top.kids.push(unescapeXml(m[6]));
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
