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
  // Décision du propriétaire (4.3.6) : « À jour » reste visible au téléphone, en plus compact.
  assert.doesNotMatch(hub, /\.tile--mail \.chip\.sync \{ display: none; \}/, 'téléphone : « À jour » gardé');
  assert.doesNotMatch(read('assets/app.css'), /\.tile--mail \.tile-title \.chip\.sync \{ display: none; \}/, 'téléphone étroit : « À jour » gardé');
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
  assert.match(js, /n && !chosen\.some\(\(m\) => m\.unread\) \? act\('Non lu'/, 'lu ou non lu : une seule action');
  // La liste affichée (`list`) n'est plus masquée par une variable locale de renderTools : la lire avant
  // sa déclaration levait « Cannot access 'list' before initialization » à chaque mise à jour du compteur.
  const tools = js.slice(js.indexOf('function renderTools()'), js.indexOf('function renderTools()') + 3000);
  assert.doesNotMatch(tools, /\b(const|let) list\b/, 'renderTools : pas de `list` locale');
  const app = read('assets/app.css');
  assert.match(app, /\.tile--mail\.is-expanded\.is-selecting \.msel-acts \{\s*position: absolute; left: 0; right: 0; bottom: 0;/, 'téléphone : les actions sous le pouce');
  const cmp = read('js/ui/composer.js');
  assert.match(cmp, /box\.offsetHeight <= FOLD_H\) return;/, 'replié seulement s’il y a plus d’une ligne');
  assert.match(cmp, /Object\.values\(boxes\)\.forEach\(\(b\) => foldBox\(b, true\)\);/);
});

test('écrire : fermer l’éditeur remet la page comme avant (« Répondre » puis « Fermer », liste à côté du mail)', () => {
  const cmp = read('js/ui/composer.js');
  assert.match(cmp, /if \(comp\.hidden\) \{\s*before = \{ overlay: app\.classList\.contains\('has-overlay'\), inert: \$\('\[data-bento\]'\)\.inert, reader: [^}]+ \};/, 'état noté à l’ouverture');
  // Focus : rendu à ce qui a ouvert l'éditeur, sinon à « Répondre » du mail ouvert ou au bouton « Écrire ».
  assert.match(cmp, /opener = active && active !== document\.body && !comp\.contains\(active\) \? active : null;/, 'ce qui a ouvert l’éditeur est noté');
  assert.match(cmp, /const target = \[from, replyBtn, mailFab, login\]\.find\(focusable\);/, 'puis un repère proche s’il a disparu');
  assert.match(cmp, /if \(!visible\) giveFocusBack\(from\);/, 'focus rendu à la fermeture (pas s’il a été rouvert entre-temps)');
  assert.match(cmp, /if \(prev\.reader && reader\.hidden\) prev\.overlay = prev\.inert = false;/, 'mail d’en dessous fermé entre-temps (session perdue) : plus de voile');
  assert.match(cmp, /app\.classList\.toggle\('has-overlay', prev\.overlay\);\s*\$\('\[data-bento\]'\)\.inert = prev\.inert;/, 'et remis tel quel à la fermeture');
  assert.doesNotMatch(cmp, /if \(reader\.hidden\) \{\s*app\.classList\.remove\('has-overlay'\)/, 'plus déduit du mail ouvert (à côté de la liste, il ne la cache pas)');
  assert.doesNotMatch(read('index.html'), /data-moodle-auto|Choisi selon l'heure/, 'Moodle : plus de « Choisi selon l’heure »');
});

test('audit mails (banc) : liste relue, session perdue, déconnexion, panne', () => {
  const js = read('js/ui/mails.js');
  // Liste relue (« À jour », « Réessayer ») avec un mail ouvert : retrouvé par son identifiant.
  // … relevé à la fin de la relecture : le mail affiché (shownId, posé par fill), qui a pu changer pendant
  // la relecture (↓ dans le lecteur). Relevé au début, « Supprimer » visait l'ancien.
  assert.match(js, /const openNow = \(\) => \(reader\.hidden \? null : shownId\);/);
  assert.match(js, /current = i;\s*shownId = m\.id;/, 'fill note le mail affiché');
  assert.ok(js.indexOf('const openId = openNow();') > js.indexOf('const first = await withRules('), 'relevé après la lecture de la liste');
  // Session perdue avec l'éditeur ouvert : le mail se ferme sous lui sans rendre la page active ni défilable.
  assert.match(js, /if \(!composerUp\(\)\) \{\s*app\.classList\.toggle\('has-overlay', false\);\s*bentoEl\.inert = false;\s*\}/);
  assert.match(js, /reader\.hidden = true;\s*if \(composerUp\(\)\) return;\s*if \(!expanded\(\)\) lockScroll\(false\);/);
  assert.match(js, /const k = mails\.findIndex\(\(m\) => m\.id === openId\);/);
  // Session perdue ou déconnexion : le mail ouvert se ferme, la liste et les alertes sont oubliées.
  const out = js.slice(js.indexOf('function showSignedOut'), js.indexOf('function showLoading'));
  assert.match(out, /if \(expanded\(\)\) collapseMail\(\);\s*else if \(!reader\.hidden\) close\(\);/);
  assert.match(out, /clearTimeout\(alertTimer\);/);
  assert.match(out, /list = null;\s*mails = \[\];/);
  assert.match(js, /if \(gen !== generation\) return; \/\/ déconnecté entre-temps/);
  assert.match(js, /const due = failed \|\| \(list && lastRefresh && /);
  // Messagerie en panne : la pastille dit « Indisponible », jamais « À jour ».
  assert.match(js, /const down = failed \|\| quietError;/);
  assert.match(read('assets/app.css'), /button\.chip\.sync\.is-down \{/);
  // « Sélectionner » sans mails : désactivé ; « Tout » dit quand la boîte en a d'autres.
  assert.match(js, /selectBtn\.disabled = !selecting\(\) && !hasRows\(\);/);
  assert.match(js, /`\$\{n\} sur \$\{ids\.length\} sélectionnés`/);
  // Mail sans texte, panne à l'ouverture : un message, un « Réessayer ».
  assert.match(js, /Ce mail ne contient pas de texte\./);
  assert.match(js, /text: 'Réessayer', on: \{ click: \(\) => current === i && fill\(i\) \}/);
});

test('audit éditeur (banc) : adresses refusées, liste d’annuaire, « Retour », envoi', () => {
  const cmp = read('js/ui/composer.js');
  // Adresse incomplète : dite, et le message ne part pas sans elle.
  assert.match(cmp, /if \(!mail\.EMAIL_RE\.test\(q\)\) return 'Adresse incomplète/);
  assert.match(cmp, /n’est pas une adresse : corrige-la, choisis un contact ou efface-la\./);
  // Réponse de l'annuaire arrivée après qu'on a quitté le champ : la liste ne s'ouvre pas sur l'objet.
  assert.match(cmp, /function renderAc\(input, box, items, note\) \{[\s\S]{0,300}if \(document\.activeElement !== input\) return;/);
  assert.match(cmp, /function closeAc\(\) \{\s*clearTimeout\(searchTimer\);[^\n]*\n\s*searchToken\+\+;/);
  // Texte du message d'avant : effacé à l'ouverture.
  assert.match(cmp, /\$\$\('\[data-recip-input\]', comp\)\.forEach\(\(i\) => \(i\.value = ''\)\); \/\/ rien de tapé/);
  // Destinataires repliés : jamais « null » écrit dans la ligne.
  assert.match(cmp, /others && h\('span\.rs-more'[^)]*\)\]\.filter\(Boolean\)\)/);
  // « Retour » pendant l'animation de fermeture : pas d'étape remise dans l'historique.
  assert.match(cmp, /close\(\)\.finally\(\(\) => visible && pushLayer\(\)\);/);
  // Recharger pendant l'envoi : le navigateur demande confirmation.
  assert.match(cmp, /addEventListener\('beforeunload', stay\);/);
  assert.match(cmp, /removeEventListener\('beforeunload', stay\);/);
  // Session perdue à l'envoi : le Hub passe en « Se connecter », le message reste.
  assert.match(cmp, /function keepOnLostSession\(\) \{[\s\S]{0,400}onSessionLost\?\.\('mail'\);/);
});

test('restes de l’audit : envoi refusé puis renvoyé, jamais deux copies dans la boîte d’envoi', () => {
  const portal = read('js/portals/mail.js');
  // La copie refusée (BmSendFailure) quitte la boîte d'envoi ; sinon elle est rendue avec l'erreur.
  assert.match(portal, /const removed = await destroy\(\[\{ id, folder: outbox \}\]\)\.then\(\(\) => true, \(\) => false\);/);
  assert.match(portal, /throw Object\.assign\(err, \{ copy \}\);/, 'toute erreur dit quelle copie reste');
  // Nouvel envoi : la copie d'avant est retirée d'abord ; si elle ne l'est pas, rien ne part.
  assert.match(portal, /if \(earlier\) \{\s*const there = await api\(`mail_items\/\$\{outbox\}\/_mgetById`, \{ body: \[earlier\.id\] \}\);/);
  assert.match(portal, /Rien n’a été renvoyé, pour qu’il ne parte pas deux fois/);
  assert.ok(portal.indexOf('if (earlier) {') < portal.indexOf('const created = await api(`mail_items/${outbox}`'), 'retirée avant de recréer');
  // Partie entre-temps (expédition retardée) : rien n'est renvoyé.
  assert.match(portal, /return \{ confirmed: true, earlier: true \};/);
  const cmp = read('js/ui/composer.js');
  assert.match(cmp, /replace: context\.outboxCopy \}\);/);
  assert.match(cmp, /if \(err && 'copy' in err\) context\.outboxCopy = err\.copy;/);
});

test('mails : au retour dans l’appli, un échec passager réessaie avant « Indisponible »', () => {
  const src = read('js/ui/mails.js');
  assert.match(src, /const QUIET_RETRY = \[1500, 4000, 10_000\];/, 'trois essais discrets');
  assert.match(src, /transient\(error\) && quietTry < QUIET_RETRY\.length/, 'seulement pour une erreur passagère');
  assert.match(src, /'Reconnexion…'\);\s*\n\s*sync\.title = 'La messagerie ne répond pas encore/, 'la pastille dit « Reconnexion… », pas rouge');
  assert.match(src, /quietError = true;\s*\n\s*quietTry = 0;/, 'rouge seulement après les essais');
});
