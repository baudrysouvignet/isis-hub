// Mails, interface (4.3.2) : éditeur, mail ouvert, filtres. Garde-fous lus dans le code servi ; la
// mise en page elle-même est vérifiée en navigateur (iPhone 320 à 430 px, tablette, ordinateur).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../web/${p}`, import.meta.url), 'utf8');
const html = read('index.html');
const noSvg = html.replace(/<svg[\s\S]*?<\/svg>/g, '');
const section = (start, end = '</section>') => {
  const i = noSvg.indexOf(start);
  return noSvg.slice(i, noSvg.indexOf(end, i));
};

test('éditeur : « Joindre » en vue, réunion et signature derrière « + », suppression loin d’« Envoyer »', () => {
  const bar = section('<section class="reader composer"', '</header>');
  const order = ['data-cmp-attach', 'data-menu="cmp-more-menu"', 'data-cmp-send', 'data-cmp-close'].map((a) => bar.indexOf(a));
  assert.ok(order.every((i) => i > 0), 'les quatre boutons de l’en-tête');
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'Joindre, +, Envoyer, Fermer, dans cet ordre');
  const menu = bar.slice(bar.indexOf('id="cmp-more-menu"'));
  assert.match(menu, /role="menu"/);
  assert.match(menu, /role="menuitem" data-cmp-meet/, 'Réunion en visio dans « + »');
  assert.match(menu, /role="menuitem" data-cmp-sig/, 'Signature dans « + »');
  assert.doesNotMatch(bar, /data-cmp-discard/, 'pas de corbeille à côté d’« Envoyer »');
  assert.match(section('<p class="cmp-draft-bar"', '</p>'), /data-cmp-discard/, 'Supprimer : en bas, avec le brouillon');
  assert.match(bar, /aria-haspopup="true" aria-expanded="false" data-menu="cmp-more-menu"[^>]*aria-label="Ajouter au message/, '« + » nommé pour les lecteurs d’écran');
});

test('mail ouvert : une ligne d’actions, barre fixe en bas sur téléphone', () => {
  const reader = section('data-reader hidden>');
  const bar = reader.slice(reader.indexOf('data-reader-actions'), reader.indexOf('data-reader-tags'));
  for (const a of ['data-reply="one"', 'data-reply="all"', 'data-reply="fwd"', 'data-mail-tag', 'data-mail-flag', 'data-mail-delete', 'data-mail-restore', 'data-mail-destroy']) {
    assert.match(bar, new RegExp(`${a}[^>]*>.*?<span class="ra-l">`), `${a} : un nom visible ou lu`);
  }
  assert.match(bar, /role="toolbar"/);
  assert.match(bar, /<span class="ra-long">Répondre à tous<\/span><span class="ra-short">Tous<\/span>/, 'nom court sur téléphone');
  assert.match(reader, /<div class="reader-dock" data-reader-dock><\/div>$/, 'barre du bas, hors de ce qui défile');
  const js = read('js/ui/mails.js');
  assert.match(js, /matchMedia\('\(max-width: 759\.98px\)'\)[\s\S]{0,400}\$\('\[data-reader-dock\]', reader\)\.append\(readerActions\)/, 'téléphone : actions dans la barre du bas');
  assert.match(js, /phoneMQ\.addEventListener\('change', placeActions\)/, 'et de retour en tournant l’écran');
  const css = read('assets/hub.css');
  assert.match(css, /\.ra--icon \.ra-l \{[^}]*clip-path: inset\(50%\)/, 'icônes : nom gardé pour les lecteurs d’écran');
  assert.match(css, /\.reader-dock \.reader-actions \{[^}]*grid-auto-columns: minmax\(0, 1fr\)/, 'cases égales');
  assert.match(css, /\.reader-dock \{[^}]*env\(safe-area-inset-bottom\)/, 'au-dessus de la barre d’accueil de l’iPhone');
  assert.match(css, /\[hidden\] \{ display: none !important; \}/, 'Restaurer, Supprimer définitivement : cachés hors de la corbeille');
});

test('filtres des mails : dossiers en icônes, rien de coupé hors de vue', () => {
  const js = read('js/ui/mails.js');
  assert.match(js, /h\(\s*'div\.mf-scope'/, '« Tous » et étiquettes à part');
  assert.match(js, /'div\.mf-boxes'[\s\S]*folder\('sent', 'send', 'Envoyés'\)[\s\S]*folder\('drafts'[\s\S]*folder\('trash'[\s\S]*folder\('flagged'/);
  assert.match(js, /scope\.classList\.toggle\('is-cut', scope\.scrollWidth > scope\.clientWidth \+ 1\)/, 'fondu quand des étiquettes défilent');
  const css = read('assets/app.css');
  assert.match(css, /\.mail-filters \{ container: mf \/ inline-size;/);
  assert.match(css, /\.mfilter--box\[aria-pressed="true"\] \.mf-l \{ display: inline; \}/, 'le dossier ouvert garde son nom');
  assert.match(css, /@container mf \(min-width: 600px\) \{ \.mfilter--box \.mf-l \{ display: inline; \} \}/, 'tous les noms en grand');
  assert.match(css, /\.mf-boxes \{[^}]*flex: none;/, 'les dossiers ne rétrécissent jamais');
});

test('mail ouvert : nom et date courte sur une ligne, adresse dessous, destinataires par leur nom', () => {
  const meta = section('<div class="reader-meta">', '<div class="reader-actions"');
  const order = ['data-r="name"', 'data-r="date"', 'data-r="email"', 'data-r="to"'].map((a) => meta.indexOf(a));
  assert.ok(order.every((i) => i > 0) && order.join() === [...order].sort((a, b) => a - b).join(), 'nom, date, adresse, destinataires');
  const css = read('assets/hub.css');
  assert.match(css, /\.reader-addr \{ grid-column: 2 \/ -1;/, 'adresse de l’expéditeur sur sa ligne, toujours en vue');
  assert.match(css, /\.reader-addr:empty \{ display: none; \}/);
  const js = read('js/ui/mails.js');
  assert.match(js, /const nameOf = \(p\) => \(isMe\(p\) \? 'moi' : p\.name \|\| p\.address\)/, 'les noms, « moi » pour soi');
  assert.match(js, /more\.textContent = many \? `et \$\{people\.length - 3\} autres` : 'détails'/, 'les adresses à la demande');
  assert.match(js, /target\.replaceChildren\(`\$\{people\.map\(fullOf\)\.join\(', '\)\} `, more\)/, 'dépliée : noms et adresses');
  assert.match(js, /sameYear \? \{\} : \{ year: 'numeric' \}/, 'l’année seulement si ce n’est pas celle-ci');
  assert.match(js, /\$\('\[data-r="date"\]', reader\)\.title = D\.fullDate\(m\.date\)/, 'date entière en infobulle');
});

test('écrire, téléphone : l’aide du champ « À » n’est jamais coupée', () => {
  assert.match(read('js/ui/composer.js'), /toInput\.placeholder = phoneMQ\.matches \? 'Nom ou adresse' : 'Nom, service ou adresse'/);
});
