// Câblage de la page : garde-fou contre une fonction perdue sans bruit. En 4.0.0, retirer le TCG
// de main.js avait emporté le bloc voisin (« Supprimer mes données », « Une idée ? », ouverture de
// la fiche Sécurité) : node --check et les tests ne voyaient rien. Ces contrôles lisent le code
// tel qu'il est servi, sans navigateur :
//   - chaque import nommé existe dans le module visé, et sert dans le fichier qui l'importe ;
//   - chaque sélecteur [data-…] ou #id cherché par un script existe dans une page ou est créé par
//     un script ;
//   - chaque attribut data-… posé dans une page est lu par un script ou une feuille de style ;
//   - chaque écran « nouvelle version » mène quelque part.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHANGELOG } from '../web/js/core/changelog.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../web');
const read = (p) => readFileSync(p, 'utf8');
const walk = (dir, ext) =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? (n === 'vendor' ? [] : walk(p, ext)) : p.endsWith(ext) ? [p] : [];
  });
const rel = (p) => relative(ROOT, p);

// Commentaires retirés : un nom cité dans un commentaire ne compte ni comme usage ni comme sélecteur.
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');

const JS = new Map(walk(join(ROOT, 'js'), '.js').map((p) => [p, code(read(p))]));
const HTML = ['index.html', 'admin.html'].map((n) => read(join(ROOT, n))).join('\n');
const CSS = walk(join(ROOT, 'assets'), '.css').map(read).join('\n');
const ALL_JS = [...JS.values()].join('\n');
const camel = (a) => a.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());
// Scripts qui lisent des pages venues d'ailleurs (Moodle, Alumni, messagerie) : leurs sélecteurs
// visent ces pages, pas les nôtres.
const REMOTE = (file) => /\/js\/portals\/|\/ui\/moodle-rich\.js$/.test(file);
// Sélecteurs construits : `[data-cs-${k}]` vaut pour tous les data-cs-….
const PREFIXES = [...ALL_JS.matchAll(/data-([a-z0-9-]*-)\$\{/g)].map((m) => m[1]);
const prefixed = (a) => PREFIXES.some((p) => a.startsWith(p));
/** h('…', { data: { a } }) ou { data: { a: … } } : un attribut data-a créé par un script. */
const created = (a) => {
  const c = camel(a);
  return new RegExp(`data:[^\\n]*?\\{[^}]*(?:^|[\\s{,])['"]?${c}['"]?\\s*[:,}]`).test(ALL_JS) || ALL_JS.includes(`dataset.${c} =`) || ALL_JS.includes(`'data-${a}'`);
};

/** Noms exportés par un module. */
function exportsOf(src) {
  const out = new Set();
  for (const m of src.matchAll(/export\s+(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/g)) out.add(m[1]);
  for (const m of src.matchAll(/export\s*\{([^}]*)\}/g)) for (const part of m[1].split(',')) part.trim() && out.add(part.trim().split(/\s+as\s+/).pop());
  return out;
}

/** Imports nommés d'un fichier (statiques et dynamiques) : { from, names: [[importé, local]] }. */
function importsOf(file, src) {
  const out = [];
  const add = (list, spec) => {
    if (!spec.startsWith('.')) return;
    const names = list.split(',').map((s) => s.trim()).filter(Boolean).map((s) => {
      const [a, b] = s.split(/\s+as\s+|\s*:\s*/);
      return [a.trim(), (b ?? a).trim()];
    });
    out.push({ from: resolve(dirname(file), spec), names });
  };
  for (const m of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)) add(m[1], m[2]);
  for (const m of src.matchAll(/(?:const|let|var|\()\s*\{([^{}]*)\}\s*=\s*await\s+import\(\s*['"]([^'"]+)['"]\s*\)/g)) add(m[1], m[2]);
  for (const m of src.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)\.then\(\s*\(\s*\{([^}]*)\}\s*\)/g)) add(m[2], m[1]);
  return out;
}

test('modules : chaque import nommé est exporté par le module visé', () => {
  const missing = [];
  for (const [file, src] of JS) {
    for (const { from, names } of importsOf(file, src)) {
      if (!from.startsWith(join(ROOT, 'js'))) continue; // bibliothèques tierces (vendor)
      const target = JS.get(from) ?? (() => { try { return code(read(from)); } catch { return null; } })();
      if (target === null) { missing.push(`${rel(file)} : module ${relative(ROOT, from)} introuvable`); continue; }
      const exp = exportsOf(target);
      for (const [name] of names) if (!exp.has(name)) missing.push(`${rel(file)} : « ${name} » absent de ${relative(ROOT, from)}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('modules : chaque nom importé sert dans le fichier (une fonction importée mais jamais appelée est un câblage perdu)', () => {
  const unused = [];
  for (const [file, src] of JS) {
    const body = src.replace(/import\s*\{[^}]*\}\s*from\s*['"][^'"]+['"];?/g, '');
    for (const { names } of importsOf(file, src)) {
      for (const [, local] of names) if (!new RegExp(`(^|[^\\w$.]|\\.\\.\\.)${local.replace(/\$/g, '\\$')}(?![\\w$])`).test(body)) unused.push(`${rel(file)} : ${local}`);
    }
  }
  assert.deepEqual(unused, []);
});

/** Un attribut data-x est-il lu par un script ? */
const scriptKnows = (a) => ALL_JS.includes(`data-${a}`) || ALL_JS.includes(`dataset.${camel(a)}`) || prefixed(a);

test('page : chaque sélecteur [data-…] des scripts a son élément (dans une page ou créé par un script)', () => {
  const missing = new Set();
  for (const [file, src] of JS) {
    if (REMOTE(file)) continue;
    for (const m of src.matchAll(/\[data-([a-z0-9-]+)/g)) {
      const a = m[1];
      if (!HTML.includes(`data-${a}`) && !created(a)) missing.add(`${rel(file)} : [data-${a}]`);
    }
  }
  assert.deepEqual([...missing], []);
});

test('page : chaque #id cherché par un script existe', () => {
  const ids = new Set([...HTML.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  for (const m of ALL_JS.matchAll(/\bid:\s*['"]([\w-]+)['"]/g)) ids.add(m[1]); // créés par h()
  const missing = new Set();
  for (const [file, src] of JS) {
    if (REMOTE(file)) continue;
    for (const m of src.matchAll(/(?:\$\$?|querySelector(?:All)?)\(\s*['"`]#([\w-]+)['"`]/g)) if (!ids.has(m[1])) missing.add(`${rel(file)} : #${m[1]}`);
    for (const m of src.matchAll(/getElementById\(\s*['"]([\w-]+)['"]\s*\)/g)) if (!ids.has(m[1])) missing.add(`${rel(file)} : #${m[1]}`);
  }
  assert.deepEqual([...missing], []);
});

test('page : chaque attribut data-… d’une page est lu par un script ou une feuille de style', () => {
  const attrs = new Set([...HTML.matchAll(/\sdata-([a-z0-9-]+)/g)].map((m) => m[1]));
  const orphans = [...attrs].filter((a) => !scriptKnows(a) && !CSS.includes(`[data-${a}`)).sort();
  assert.deepEqual(orphans, []);
});

test('écrans « nouvelle version » : chaque bouton « Accéder » mène à une action de main.js', () => {
  const main = JS.get(join(ROOT, 'js/main.js'));
  const block = /const launchTargets = \{([\s\S]*?)\n  \};/.exec(main)?.[1] ?? '';
  const targets = new Set([...block.matchAll(/^\s{4}(\w+):/gm)].map((m) => m[1]));
  assert.ok(targets.size > 0, 'launchTargets introuvable dans main.js');
  for (const e of CHANGELOG.filter((x) => x.launch?.go)) assert.ok(targets.has(e.launch.go.to), `${e.version} : « ${e.launch.go.to} » sans action`);
});

test('Insertion pro : chaque volet ne s’ouvre qu’après la connexion (sinon : se connecter)', () => {
  const opened = [];
  for (const [file, src] of JS) {
    for (const m of src.matchAll(/modes\.set\(\s*'(offres|stages|salaires)'\s*\)/g)) {
      const before = src.slice(0, m.index);
      const fn = before.slice(before.lastIndexOf('function ')); // la fonction qui ouvre le volet, jusqu'à l'ouverture
      opened.push(m[1]);
      assert.match(fn, /if \(!(?:\w+\.)*isSignedIn\(\)\) \{[\s\S]*?onLogin\(\)/, `${rel(file)} : « ${m[1]} » s’ouvre sans vérifier la connexion`);
    }
  }
  assert.deepEqual([...new Set(opened)].sort(), ['offres', 'salaires', 'stages'], 'les trois volets');
  // L'onglet de l'en-tête passe par ces fonctions (sans elles, ui/modes.js ouvrirait le volet directement).
  assert.match(JS.get(join(ROOT, 'js/ui/insertion.js')), /modes\.onTab\('stages', enter\)/);
});
