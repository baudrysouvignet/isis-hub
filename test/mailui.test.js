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

test('mails : corrections de l’audit (retour, précédent/suivant, fin de liste, débordements, clavier)', () => {
  const js = read('js/ui/mails.js');
  assert.match(js, /import \{ openLayer, closeLayer \} from '\.\.\/core\/nav\.js';/, '« Retour » du téléphone : calques');
  assert.match(js, /pushLayer\('expand', collapseMail\)/);
  assert.match(js, /pushLayer\('reader', close\)/);
  assert.match(js, /if \(on\) pushLayer\('select', \(\) => setSelecting\(false\)\);/);
  assert.match(js, /const stepList = \(\) => \(narrowedNow\(\) \? visibleIdx\(\) : null\);/, 'précédent/suivant dans les résultats');
  assert.match(js, /drafts: 'Fin des brouillons\.', flagged: 'Fin des mails avec drapeau\.'/, 'plus de « undefined » en fin de liste');
  assert.doesNotMatch(js, /reader\.hidden = true; \/\/ le compositeur prend la place du lecteur/, 'Répondre : on retrouve le mail après');
  assert.match(js, /function paintReplyAll\(m\)/, '« Tous » seulement s’il y a d’autres destinataires');
  const cmp = read('js/ui/composer.js');
  assert.match(cmp, /layer \?\?= openLayer\(/, 'l’éditeur aussi se ferme par « Retour »');
  assert.match(cmp, /h\('span\.rchip-n', \{ text: name \}\)/, 'nom long coupé');
  assert.match(cmp, /ac\.style\.setProperty\('top', `\$\{Math\.round\(top\)\}px`\)/, 'suggestions sous le champ tapé');
  assert.match(cmp, /Retire d’abord les destinataires de cette ligne\./, 'une ligne Cc non vide ne se masque pas');
  assert.match(cmp, /h\('details\.cmp-quote-d'/, 'message cité replié');
  assert.match(read('js/main.js'), /for \(const el of \$\$\('\.dock, \.credit'\)\) el\.inert = covered;/, 'barre d’onglets effacée : plus atteignable au clavier');
  const hub = read('assets/hub.css');
  assert.match(hub, /\.skel::after \{[\s\S]{0,200}animation: shimmer 1\.6s linear infinite;/);
  assert.match(hub, /@keyframes shimmer \{ to \{ transform: translateX\(100%\); \} \}/, 'boucle sur transform seulement');
  assert.match(hub, /\.rchip \{[^}]*max-width: 100%;/);
  assert.match(read('index.html'), /data-open-dir aria-label="Annuaire"/);
});

test('mails, téléphone : tuile en aperçu (version de test)', () => {
  const js = read('js/ui/mails.js');
  assert.match(js, /const previewMode = \(\) => phoneMQ\.matches && prefs\.get\('mailPreview', true\) !== false;/);
  assert.match(js, /if \(previewMode\(\)\) return expandMail\(\);/, '« Ouvrir la messagerie » : le plein écran');
  assert.match(read('assets/hub.css'), /\.mail-list > li:nth-child\(n\+5 of :not\(\.mail-sep\)\) \{ display: none; \}/, '4 mails, séparateurs non comptés');
  assert.match(read('index.html'), /<span>Mails en aperçu<\/span><input type="checkbox" data-mail-preview checked>/);
});

test('écrire : une adresse dans un seul champ (À, Cc, Cci), déplacée et non dédoublée', () => {
  const cmp = read('js/ui/composer.js');
  assert.match(cmp, /\$\$\('\.rchip', other\)\.find\(\(c\) => c\.dataset\.email === address\)[\s\S]{0,400}dup\.remove\(\);/, 'ajoutée ailleurs : elle quitte son ancien champ');
  assert.match(cmp, /const name = \(typed && dups\[0\]\?\.\[1\]\.dataset\.name\) \|\| person\.name \|\| address;/, 'adresse tapée : le nom déjà connu');
  assert.match(cmp, /toast\(`\$\{name\} passe de \$\{FIELD\[k\]\} à \$\{FIELD\[target\]\}\.`/, 'et on le dit');
  assert.match(cmp, /cc\.forEach\(\(p\) => addChip\(boxes\.cc, p, \{ quiet: true \}\)\)/, 'réponse préparée : sans annonce');
});

test('mails, itérations 2 et 3 : aperçu épuré, dates, destinataires, écrans tactiles', () => {
  const hub = read('assets/hub.css');
  assert.match(hub, /\.tile--mail\.is-preview:not\(\.is-expanded\) \.mail-expand \{ display: none; \}/, 'une seule façon d’ouvrir la messagerie');
  assert.match(hub, /\.tile--mail \.chip\.sync \{ display: none; \}/, 'téléphone : plus d’« À jour » coupé');
  const js = read('js/ui/mails.js');
  assert.match(js, /if \(key === D\.todayKey\(\)\) return `Aujourd’hui à \$\{time0\}`;/, '« Aujourd’hui à 08:16 »');
  assert.match(js, /if \(key === D\.addDays\(D\.todayKey\(\), -1\)\) return `Hier à \$\{time0\}`;/);
  assert.match(js, /const named = people\.some\(\(p\) => !isMe\(p\) && p\.name/, 'pas de « détails » pour « moi » seul');
  assert.match(js, /icon\('arrRight', 'ic ic--sm'\)/, 'la flèche dit « plein écran », pas « déplier »');
  const app = read('assets/app.css');
  assert.match(app, /@media \(pointer: coarse\) and \(min-width: 760px\) \{[\s\S]{0,400}min-width: 44px; min-height: 44px;/, 'iPad, téléphone en paysage : 44 px au doigt');
  assert.match(app, /\.cmp-text \{ min-height: 160px; \}/, 'téléphone : le message ne pousse pas tout sous le clavier');
});

test('mails (4.3.3) : recherche et dossiers dans l’aperçu, sélection repensée, destinataires repliés', () => {
  const js = read('js/ui/mails.js');
  assert.match(js, /searchInput\.addEventListener\('focus', \(\) => previewMode\(\) && !expanded\(\) && expandMail\(\)\);/, 'aperçu : la recherche ouvre la messagerie');
  assert.doesNotMatch(read('assets/hub.css'), /is-preview:not\(\.is-expanded\) \.msearch/, 'la recherche reste visible dans l’aperçu');
  assert.match(js, /setTimeout\(\(\) => \{[\s\S]{0,200}startPick\(Number\(row\.dataset\.mail\)\);\s*\}, 480\);/, 'appui long : la sélection commence');
  assert.match(js, /if \(!picked\.size\) return setSelecting\(false\);/, 'plus rien de coché : la sélection se termine');
  assert.match(js, /n && !list\.some\(\(m\) => m\.unread\) \? act\('Non lu'/, 'lu ou non lu : une seule action');
  const app = read('assets/app.css');
  assert.match(app, /\.tile--mail\.is-expanded\.is-selecting \.msel-acts \{\s*position: absolute; left: 0; right: 0; bottom: 0;/, 'téléphone : les actions sous le pouce');
  const cmp = read('js/ui/composer.js');
  assert.match(cmp, /box\.offsetHeight <= FOLD_H\) return;/, 'replié seulement s’il y a plus d’une ligne');
  assert.match(cmp, /Object\.values\(boxes\)\.forEach\(\(b\) => foldBox\(b, true\)\);/);
});

test('écrire : fermer l’éditeur remet la page comme avant (« Répondre » puis « Fermer », liste à côté du mail)', () => {
  const cmp = read('js/ui/composer.js');
  assert.match(cmp, /if \(comp\.hidden\) before = \{ overlay: app\.classList\.contains\('has-overlay'\), inert: \$\('\[data-bento\]'\)\.inert \};/, 'état noté à l’ouverture');
  assert.match(cmp, /app\.classList\.toggle\('has-overlay', prev\.overlay\);\s*\$\('\[data-bento\]'\)\.inert = prev\.inert;/, 'et remis tel quel à la fermeture');
  assert.doesNotMatch(cmp, /if \(reader\.hidden\) \{\s*app\.classList\.remove\('has-overlay'\)/, 'plus déduit du mail ouvert (à côté de la liste, il ne la cache pas)');
  assert.doesNotMatch(read('index.html'), /data-moodle-auto|Choisi selon l'heure/, 'Moodle : plus de « Choisi selon l’heure »');
});
