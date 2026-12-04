// Aperçu des présentations PowerPoint (.pptx) : chaque diapositive redessinée avec ses textes,
// images, formes pleines, tableaux et son fond, à leur place. Les positions, tailles et couleurs
// manquantes viennent de la disposition et du masque (comme dans PowerPoint), les couleurs du thème.
// Pas les animations, transitions, graphiques, SmartArt, vidéos ni formes complexes (un cadre
// « Graphique » les signale). Code pur, testé sous Node (test/preview.test.js) ; l'affichage est
// dans ui/preview.js. Unités : EMU (12 700 par point, 914 400 par pouce).

import { parseXml, parseRels, kids, kid, find, findAll, textOf, relId, path, relsOf } from './xml.js';

const MAX_SLIDES = 300;
const MAX_ITEMS = 400;

// ------------------------------------------------------------------ couleurs

const PRESET = { black: '000000', white: 'FFFFFF', red: 'FF0000', green: '008000', blue: '0000FF', yellow: 'FFFF00', gray: '808080', grey: '808080', orange: 'FFA500', purple: '800080', navy: '000080' };

function hsl([r, g, b]) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function rgb([h, s, l]) {
  if (!s) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t) => {
    t = (t + 1) % 1;
    return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
  };
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)];
}

/** Couleur Office (srgbClr, schemeClr, sysClr, prstClr et leurs retouches) → « #rrggbb ». */
export function colorOf(el, scheme = {}) {
  if (!el) return null;
  let hex = null;
  if (el.name === 'srgbClr') hex = el.attrs.val;
  else if (el.name === 'sysClr') hex = el.attrs.lastClr ?? (el.attrs.val === 'window' ? 'FFFFFF' : '000000');
  else if (el.name === 'prstClr') hex = PRESET[el.attrs.val];
  else if (el.name === 'schemeClr') hex = scheme[el.attrs.val] ?? null;
  else if (el.name === 'scrgbClr') hex = ['r', 'g', 'b'].map((k) => Math.round((Number(el.attrs[k]) / 100000) * 255).toString(16).padStart(2, '0')).join('');
  if (!hex || !/^[0-9a-f]{6}$/i.test(hex)) return null;
  let c = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  for (const m of kids(el)) {
    const v = Number(m.attrs.val) / 100000;
    if (!Number.isFinite(v)) continue;
    if (m.name === 'lumMod' || m.name === 'lumOff') {
      const [h, s, l] = hsl(c);
      c = rgb([h, s, Math.min(1, Math.max(0, m.name === 'lumMod' ? l * v : l + v))]);
    } else if (m.name === 'tint') c = c.map((x) => x * v + (1 - v));
    else if (m.name === 'shade') c = c.map((x) => x * v);
  }
  return `#${c.map((x) => Math.round(Math.min(1, Math.max(0, x)) * 255).toString(16).padStart(2, '0')).join('')}`;
}

const COLOR = ['srgbClr', 'schemeClr', 'sysClr', 'prstClr', 'scrgbClr'];
const firstColor = (node) => kids(node).find((k) => COLOR.includes(k.name)) ?? null;

/** Remplissage d'un nœud (spPr, bgPr, tcPr…) : couleur, « none », ou null (non précisé). */
function fillOf(node, scheme) {
  if (!node) return null;
  if (kid(node, 'noFill')) return 'none';
  const solid = kid(node, 'solidFill');
  if (solid) return colorOf(firstColor(solid), scheme);
  const grad = kid(node, 'gradFill');
  if (grad) return colorOf(firstColor(find(grad, 'gs')), scheme); // dégradé : sa première couleur
  return null;
}

// ------------------------------------------------------------------ pièces de l'archive

/** Thème : nom de couleur (dk1, accent1…) → « RRGGBB ». */
function themeColors(doc) {
  const out = {};
  for (const c of kids(find(doc, 'clrScheme'))) {
    const v = firstColor(c);
    out[c.name] = v?.name === 'sysClr' ? (v.attrs.lastClr ?? '000000') : v?.attrs.val;
  }
  return out;
}

const RECT = (xfrm) => {
  const off = kid(xfrm, 'off');
  const ext = kid(xfrm, 'ext');
  if (!off || !ext) return null;
  return { x: Number(off.attrs.x) || 0, y: Number(off.attrs.y) || 0, w: Number(ext.attrs.cx) || 0, h: Number(ext.attrs.cy) || 0 };
};

/** Repère d'un espace réservé (titre, corps…) : { type, idx }, ou null. */
function phOf(sp) {
  const ph = find(kid(sp, 'nvSpPr') ?? kid(sp, 'nvPicPr') ?? kid(sp, 'nvGraphicFramePr'), 'ph');
  return ph ? { type: ph.attrs.type ?? 'body', idx: ph.attrs.idx ?? null } : null;
}
const kindOf = (type) => (type === 'ctrTitle' || type === 'title' ? 'title' : type === 'body' || type === 'subTitle' || type === 'obj' ? 'body' : type);

/** Espaces réservés d'une disposition ou d'un masque, pour la recherche par idx puis par type. */
function placeholders(doc) {
  return findAll(find(doc, 'spTree'), 'sp')
    .map((sp) => ({ ph: phOf(sp), sp }))
    .filter((p) => p.ph);
}
function matchPh(list, ph, byIdx = true) {
  if (!list || !ph) return null;
  return (byIdx && ph.idx !== null && list.find((p) => p.ph.idx === ph.idx)?.sp) || list.find((p) => p.ph.type === ph.type)?.sp || list.find((p) => kindOf(p.ph.type) === kindOf(ph.type))?.sp || null;
}

// ------------------------------------------------------------------ lecture

/** Présentation PowerPoint (archive ouverte par openZip) → { w, h, slides: [{ bg, items }] }. */
export async function readPptx(zip) {
  if (!zip.has('ppt/presentation.xml')) throw new Error('présentation PowerPoint illisible');
  const parts = new Map();
  async function part(p) {
    if (!p || !zip.has(p)) return null;
    if (!parts.has(p)) {
      const rels = zip.has(relsOf(p)) ? parseRels(await zip.text(relsOf(p)), p.slice(0, p.lastIndexOf('/'))) : new Map();
      parts.set(p, { doc: parseXml(await zip.text(p)), rels, path: p });
    }
    return parts.get(p);
  }
  const relOf = (pt, type) => [...(pt?.rels.values() ?? [])].find((r) => r.type === type)?.target ?? null;

  const pres = await part('ppt/presentation.xml');
  const size = find(pres.doc, 'sldSz');
  const W = Number(size?.attrs.cx) || 12192000;
  const H = Number(size?.attrs.cy) || 6858000;
  const defaults = find(pres.doc, 'defaultTextStyle');
  const slidePaths = findAll(find(pres.doc, 'sldIdLst'), 'sldId')
    .map((s) => pres.rels.get(relId(s))?.target)
    .filter(Boolean)
    .slice(0, MAX_SLIDES);

  const masters = new Map(); // chemin du masque → { scheme, styles, phs }
  async function masterInfo(m) {
    if (!masters.has(m.path)) {
      const theme = await part(relOf(m, 'theme'));
      const colors = theme ? themeColors(theme.doc) : {};
      const map = find(m.doc, 'clrMap')?.attrs ?? {};
      const scheme = { ...colors };
      for (const [k, v] of Object.entries(map)) if (colors[v]) scheme[k] = colors[v];
      scheme.bg1 ??= colors.lt1;
      scheme.tx1 ??= colors.dk1;
      scheme.bg2 ??= colors.lt2;
      scheme.tx2 ??= colors.dk2;
      const tx = find(m.doc, 'txStyles');
      const typeface = (name) => kid(find(theme?.doc, name), 'latin')?.attrs.typeface || null;
      masters.set(m.path, {
        scheme,
        fonts: { major: typeface('majorFont'), minor: typeface('minorFont') },
        styles: { title: kid(tx, 'titleStyle'), body: kid(tx, 'bodyStyle'), other: kid(tx, 'otherStyle') },
        phs: placeholders(m.doc),
      });
    }
    return masters.get(m.path);
  }

  const slides = [];
  for (const sp of slidePaths) {
    const slide = await part(sp);
    if (!slide || find(slide.doc, 'sld')?.attrs.show === '0') continue;
    const layout = await part(relOf(slide, 'slideLayout'));
    const master = await part(relOf(layout, 'slideMaster'));
    const mi = master ? await masterInfo(master) : { scheme: {}, fonts: {}, styles: {}, phs: [] };
    const layoutPhs = layout ? placeholders(layout.doc) : [];
    const scheme = mi.scheme;

    /** Chaîne des styles de niveau d'un paragraphe : la forme, puis disposition, masque, défauts. */
    function levelChain(shape, ph, lvl) {
      const key = `lvl${lvl + 1}pPr`;
      const lst = (sp0) => kid(path(sp0, 'txBody', 'lstStyle'), key);
      const layoutSp = matchPh(layoutPhs, ph);
      const masterSp = matchPh(mi.phs, ph, false);
      const kind = ph ? kindOf(ph.type) : null;
      const txStyle = kind === 'title' ? mi.styles.title : kind === 'body' ? mi.styles.body : mi.styles.other;
      return [lst(shape), lst(layoutSp), lst(masterSp), kid(txStyle, key), kid(defaults, key)].filter(Boolean);
    }

    function text(shape, ph, ctx) {
      const body = kid(shape, 'txBody');
      if (!body) return null;
      const bodyPr = kid(body, 'bodyPr');
      const layoutSp = matchPh(layoutPhs, ph);
      const masterSp = matchPh(mi.phs, ph, false);
      const bodyPrs = [bodyPr, path(layoutSp, 'txBody', 'bodyPr'), path(masterSp, 'txBody', 'bodyPr')].filter(Boolean);
      const anchor = bodyPrs.find((b) => b.attrs.anchor)?.attrs.anchor ?? 't';
      const scale = Number(path(bodyPr, 'normAutofit')?.attrs.fontScale ?? 100000) / 100000;
      const inset = (k, d) => Number(bodyPrs.find((b) => b.attrs[k] !== undefined)?.attrs[k] ?? d);
      const vert = bodyPrs.find((b) => b.attrs.vert)?.attrs.vert;
      const autonum = new Map();
      const paras = kids(body, 'p').map((p) => {
        const pPr = kid(p, 'pPr');
        const lvl = Math.min(8, Number(pPr?.attrs.lvl ?? 0));
        const chain = [pPr, ...levelChain(shape, ph, lvl)].filter(Boolean);
        const pick = (fn) => {
          for (const n of chain) {
            const v = fn(n);
            if (v !== null && v !== undefined) return v;
          }
          return null;
        };
        const rDefs = chain.map((n) => kid(n, 'defRPr')).filter(Boolean);
        const run = (rPr) => {
          const all = [rPr, ...rDefs].filter(Boolean);
          const get = (fn) => {
            for (const n of all) {
              const v = fn(n);
              if (v !== null && v !== undefined) return v;
            }
            return null;
          };
          const size = Number(get((n) => n.attrs.sz) ?? 1800) / 100;
          // Police : celle du texte, sinon du thème (« +mj » : titres, « +mn » : le reste).
          const face = get((n) => kid(n, 'latin')?.attrs.typeface || null) ?? (ph && kindOf(ph.type) === 'title' ? '+mj-lt' : '+mn-lt');
          return {
            size: Math.round(size * scale * 10) / 10,
            font: face.startsWith('+mj') ? mi.fonts.major : face.startsWith('+mn') ? mi.fonts.minor : face,
            b: get((n) => (n.attrs.b === undefined ? null : n.attrs.b === '1' || n.attrs.b === 'true')) || undefined,
            i: get((n) => (n.attrs.i === undefined ? null : n.attrs.i === '1' || n.attrs.i === 'true')) || undefined,
            u: get((n) => (n.attrs.u === undefined ? null : n.attrs.u !== 'none')) || undefined,
            color: get((n) => (kid(n, 'solidFill') ? colorOf(firstColor(kid(n, 'solidFill')), scheme) : null)) ?? ctx.fontColor ?? (scheme.tx1 ? `#${scheme.tx1}` : null),
          };
        };
        const runs = [];
        for (const k of kids(p)) {
          if (k.name === 'r' || k.name === 'fld') runs.push({ text: textOf(kid(k, 't')), ...run(kid(k, 'rPr')) });
          else if (k.name === 'br') runs.push({ text: '\n', ...run(kid(k, 'rPr')) });
        }
        const empty = !runs.some((r) => r.text.trim());
        const endSize = run(kid(p, 'endParaRPr')).size;
        const bullet = empty
          ? null
          : pick((n) => {
              if (kid(n, 'buNone')) return '';
              const ch = kid(n, 'buChar');
              if (ch) return /[-]/.test(ch.attrs.char ?? '') ? '•' : (ch.attrs.char ?? '•'); // police de symboles : une puce simple
              const auto = kid(n, 'buAutoNum');
              if (auto) {
                const c = (autonum.get(lvl) ?? Number(auto.attrs.startAt ?? 1) - 1) + 1;
                autonum.set(lvl, c);
                const t = auto.attrs.type ?? 'arabicPeriod';
                const label = t.startsWith('alphaLc') ? String.fromCharCode(96 + c) : t.startsWith('alphaUc') ? String.fromCharCode(64 + c) : String(c);
                return t.endsWith('ParenR') ? `${label})` : t.endsWith('ParenBoth') ? `(${label})` : `${label}.`;
              }
              return null;
            });
        return {
          align: { ctr: 'center', r: 'right', just: 'justify', dist: 'justify' }[pick((n) => n.attrs.algn)] ?? 'left',
          level: lvl,
          indent: Number(pick((n) => n.attrs.marL) ?? 0),
          bullet: bullet || null,
          runs,
          size: endSize,
        };
      });
      if (!paras.some((p) => p.runs.some((r) => r.text.trim()))) return null;
      return { anchor, vert: vert && vert !== 'horz', paras, inset: { l: inset('lIns', 91440), t: inset('tIns', 45720), r: inset('rIns', 91440), b: inset('bIns', 45720) } };
    }

    /** Formes d'un arbre (spTree ou groupe) → éléments à dessiner, en coordonnées de la diapositive. */
    function shapes(tree, owner, { placeholdersToo, map = (r) => r }) {
      const out = [];
      for (const k of kids(tree)) {
        if (out.length >= MAX_ITEMS) break;
        if (k.name === 'AlternateContent') {
          out.push(...shapes(kid(k, 'Choice') ?? kid(k, 'Fallback'), owner, { placeholdersToo, map }));
          continue;
        }
        const ph = phOf(k);
        if (ph && !placeholdersToo) continue;
        const xfrm = k.name === 'graphicFrame' ? kid(k, 'xfrm') : path(k, k.name === 'grpSp' ? 'grpSpPr' : 'spPr', 'xfrm');
        let rect = RECT(xfrm);
        if (!rect && ph) rect = RECT(path(matchPh(layoutPhs, ph), 'spPr', 'xfrm')) ?? RECT(path(matchPh(mi.phs, ph, false), 'spPr', 'xfrm'));
        const rot = Number(xfrm?.attrs.rot ?? 0) / 60000;
        if (k.name === 'grpSp') {
          const g = path(k, 'grpSpPr', 'xfrm');
          const off = RECT(g);
          const ch = g && kid(g, 'chOff') && kid(g, 'chExt') ? { x: Number(kid(g, 'chOff').attrs.x), y: Number(kid(g, 'chOff').attrs.y), w: Number(kid(g, 'chExt').attrs.cx), h: Number(kid(g, 'chExt').attrs.cy) } : null;
          const sx = off && ch?.w ? off.w / ch.w : 1;
          const sy = off && ch?.h ? off.h / ch.h : 1;
          const inner = (r) => map(off && ch ? { x: off.x + (r.x - ch.x) * sx, y: off.y + (r.y - ch.y) * sy, w: r.w * sx, h: r.h * sy } : r);
          out.push(...shapes(k, owner, { placeholdersToo, map: inner }));
          continue;
        }
        if (!rect) continue;
        const box = { ...map(rect), rot };
        if (k.name === 'pic') {
          const target = owner.rels.get(relId(find(k, 'blip'), 'embed'))?.target;
          const src = find(kid(k, 'blipFill'), 'srcRect')?.attrs ?? {};
          const crop = ['l', 't', 'r', 'b'].map((s) => Number(src[s] ?? 0) / 100000);
          if (target) out.push({ kind: 'img', ...box, img: target, crop, flip: path(k, 'spPr', 'xfrm')?.attrs.flipH === '1' });
        } else if (k.name === 'sp' || k.name === 'cxnSp') {
          const spPr = kid(k, 'spPr');
          const style = kid(k, 'style');
          let fill = fillOf(spPr, scheme);
          if (fill === null && Number(kid(style, 'fillRef')?.attrs.idx ?? 0) > 0) fill = colorOf(firstColor(kid(style, 'fillRef')), scheme);
          const ln = kid(spPr, 'ln');
          let line = ln ? fillOf(ln, scheme) : null;
          if (line === null && !kid(ln, 'noFill') && Number(kid(style, 'lnRef')?.attrs.idx ?? 0) > 0) line = colorOf(firstColor(kid(style, 'lnRef')), scheme);
          const geom = path(spPr, 'prstGeom')?.attrs.prst ?? 'rect';
          const fontColor = colorOf(firstColor(kid(style, 'fontRef')), scheme);
          const txt = text(k, ph, { fontColor });
          const img = owner.rels.get(relId(find(kid(spPr, 'blipFill'), 'blip'), 'embed'))?.target ?? null;
          if (!txt && (fill === 'none' || !fill) && (line === 'none' || !line) && !img) continue;
          out.push({ kind: 'shape', ...box, fill: fill === 'none' ? null : fill, line: line === 'none' ? null : line, lineW: Number(ln?.attrs.w ?? 12700), geom, text: txt, img, line1: k.name === 'cxnSp' });
        } else if (k.name === 'graphicFrame') {
          const data = find(k, 'graphicData');
          const tbl = find(data, 'tbl');
          if (tbl) {
            const cols = findAll(kid(tbl, 'tblGrid'), 'gridCol').map((c) => Number(c.attrs.w) || 0);
            const rows = kids(tbl, 'tr').map((tr) => ({
              h: Number(tr.attrs.h) || 0,
              cells: kids(tr, 'tc').map((tc) => ({
                cs: Number(tc.attrs.gridSpan ?? 1),
                rs: Number(tc.attrs.rowSpan ?? 1),
                skip: tc.attrs.hMerge === '1' || tc.attrs.vMerge === '1',
                fill: fillOf(kid(tc, 'tcPr'), scheme),
                text: text(tc, null, {}),
              })),
            }));
            out.push({ kind: 'table', ...box, cols, rows });
          } else {
            const uri = data?.attrs.uri ?? '';
            out.push({ kind: 'chart', ...box, label: /chart/i.test(uri) ? 'Graphique' : /diagram/i.test(uri) ? 'SmartArt' : 'Objet' });
          }
        }
      }
      return out;
    }

    const background = (pt) => {
      const bg = find(pt?.doc, 'bg');
      if (!bg) return null;
      const pr = kid(bg, 'bgPr');
      if (pr) {
        const img = pt.rels.get(relId(find(kid(pr, 'blipFill'), 'blip'), 'embed'))?.target ?? null;
        const color = fillOf(pr, scheme);
        return { color: color === 'none' ? null : color, img };
      }
      const ref = kid(bg, 'bgRef');
      return ref ? { color: colorOf(firstColor(ref), scheme), img: null } : null;
    };

    const items = [];
    const showMaster = find(slide.doc, 'sld')?.attrs.showMasterSp !== '0';
    if (showMaster && master && find(layout?.doc, 'sldLayout')?.attrs.showMasterSp !== '0') items.push(...shapes(find(master.doc, 'spTree'), master, { placeholdersToo: false }));
    if (showMaster && layout) items.push(...shapes(find(layout.doc, 'spTree'), layout, { placeholdersToo: false }));
    items.push(...shapes(find(slide.doc, 'spTree'), slide, { placeholdersToo: true }));
    slides.push({ bg: background(slide) ?? background(layout) ?? background(master) ?? { color: scheme.bg1 ? `#${scheme.bg1}` : '#ffffff', img: null }, items: items.slice(0, MAX_ITEMS) });
  }
  if (!slides.length) throw new Error('présentation vide');
  return { w: W, h: H, slides };
}
