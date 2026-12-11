// Emploi du temps et Moodle : des tuiles qui gardent leur taille. Garde-fous lus dans le code servi
// (la mise en page elle-même a été vérifiée en navigateur, taille téléphone et ordinateur) :
//   - rien à l'écran (jour, jours affichés ou semaine sans cours) : la carte seule, sans la grille
//     des heures, sur ordinateur comme sur téléphone (elle défilait vide sous la carte) ;
//   - téléphone, emploi du temps épuré : titre à gauche, date courte et « S50 » à droite, ni flèches
//     ni iCal ; glisser sur la journée change de jour, sur la rangée des jours change de semaine ;
//     « Aujourd'hui » prend la place de la date dès qu'on s'en éloigne, sans bouger l'en-tête ;
//   - téléphone, Moodle : la même taille que sur ordinateur, la liste défile dans la tuile.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../web/${p}`, import.meta.url), 'utf8');
const css = read('assets/app.css').replace(/\/\*[\s\S]*?\*\//g, '');
const phoneRules = [...css.matchAll(/@media \(max-width: 759\.98px\) \{([\s\S]*?)\n\}/g)].map((m) => m[1]).join('\n');
const outsidePhone = css.replace(/@media \(max-width: 759\.98px\) \{[\s\S]*?\n\}/g, '');

test('rien à l’écran : la carte seule, sans les heures ni défilement, partout', () => {
  const js = read('js/ui/schedule.js');
  assert.match(js, /tile\.classList\.toggle\('is-free'/, 'schedule.js marque l’absence de cours');
  assert.match(js, /cols\.every\(\(c, i\) => \(shown && !c\.classList\.contains\(shown\)\) \|\| !eventsOn/, 'tous les jours affichés comptent');
  assert.match(js, /w >= 840 \? 3 : w >= 620 \? 2 : 1/, 'jours affichés lus sur la largeur (mêmes seuils que hub.css)');
  assert.match(read('assets/hub.css'), /@container edt \(min-width: 620px\)[\s\S]*@container edt \(min-width: 840px\)/, 'seuils de hub.css');
  assert.match(js, /new ResizeObserver[\s\S]{0,200}markFree\(\)/, 'revu quand la largeur change');
  assert.match(outsidePhone, /\.tile--edt\.is-free \.cal-gutter[^{]*\{[^}]*display: none/, 'heures masquées, ordinateur compris');
  assert.match(outsidePhone, /\.tile--edt\.is-free \.cal \{[^}]*overflow: visible/, 'plus rien ne défile');
  assert.match(outsidePhone, /\.tile--edt\.is-free \.cal-body \{[^}]*display: block/, 'plus de grille');
});

test('téléphone, emploi du temps épuré : en-tête sur une ligne, glisser pour naviguer', () => {
  const js = read('js/ui/schedule.js');
  assert.match(phoneRules, /\.tile--edt \.chip\.sync, \.tile--edt \.edt-tools \{ display: none; \}/, 'ni état, ni flèches, ni iCal');
  assert.match(phoneRules, /\.tile--edt > \.edt-date \{[^}]*grid-column: 2/, 'la date à droite du titre');
  assert.match(phoneRules, /\.tile--edt \.sem-s, \.tile--edt \.d-s \{ display: inline; \}/, 'le mois (« Décembre ») et « S50 » sur téléphone');
  assert.match(css, /\.sem-s, \.d-s \{ display: none; \}/, 'forme longue ailleurs');
  assert.match(js, /swipe\(body, \{[^\n]*go: \(n\) => setDay\(active \+ n, n\)/, 'journée : jour voisin');
  assert.match(js, /swipe\(strip, \{[^\n]*go: \(n\) => setWeek\(D\.addDays\(monday, 7 \* n\), n\)/, 'rangée des jours : semaine voisine');
  assert.match(js, /addEventListener\('click', \(e\) => swiped && \(e\.preventDefault\(\), e\.stopPropagation\(\)\), true\)/, 'un glissement ne choisit pas le jour sous le doigt');
  assert.match(phoneRules, /\.daystrip \{[^}]*touch-action: pan-y/, 'le glissement horizontal reste à la page');
});

test('téléphone : « Aujourd’hui » à la place de la date dès qu’on s’éloigne, en-tête immobile', () => {
  const js = read('js/ui/schedule.js');
  assert.match(read('index.html'), /<div class="edt-date">[^]*?<button class="edt-home" type="button" data-edt-home aria-label="Revenir à aujourd’hui">Aujourd’hui<\/button><\/div>/, 'dans le bloc de la date');
  assert.match(js, /tile\.classList\.toggle\('is-away', key !== hk\)/, 'visible seulement loin du jour d’ouverture');
  assert.match(js, /key > hk \? \[icon\('back'[^\]]*\] : \['Aujourd’hui', icon\('arrRight'/, 'une flèche vers aujourd’hui');
  assert.match(js, /homeBtn\.addEventListener\('click', goToday\)/, 'y ramène');
  assert.match(outsidePhone, /\.edt-home \{ display: none; \}/, 'ordinateur : le bouton « Aujourd’hui » des flèches suffit');
  assert.match(phoneRules, /\.tile--edt\.is-away \.edt-date > :not\(\.edt-home\) \{ display: none; \}/, 'à la place de la date');
  assert.match(phoneRules, /\.tile--edt\.is-away \.edt-home \{[^}]*display: inline-flex[^}]*background: var\(--surface\)/, 'discret : ni couleur du Hub ni ombre');
  assert.match(phoneRules, /\.tile--edt > \.edt-date \{[^}]*height: 36px;/, 'bloc de hauteur fixe : l’en-tête ne bouge pas');
  assert.match(phoneRules, /\.tile--edt\.is-away \.edt-home \{[^}]*height: 30px;/, 'le bouton tient dans le bloc');
  assert.match(phoneRules, /\.tile--edt \.tile-head h2 \{ white-space: nowrap;/, 'le titre ne passe jamais sur deux lignes');
});

test('téléphone, Moodle : la taille de l’ordinateur, la liste défile dans la tuile', () => {
  assert.match(phoneRules, /\.bento > \.tile--moodle:not\(\.is-collapsed\) \{ height: calc\(5 \* 64px \+ 4 \* 16px\); \}/, '5 rangées, comme Notes et Rendus');
  assert.match(read('assets/hub.css'), /\.bento \{[^}]*grid-auto-rows: 64px;[^}]*gap: 16px;/, 'rangées de l’ordinateur : 64 px, 16 px entre deux');
  assert.match(css, /@container moodle \(max-width: 620px\) \{\s*\.tile--moodle \.moodle-layout \{[^}]*overflow-y: auto/, 'la liste défile dans la tuile');
  assert.doesNotMatch(read('js/ui/moodle.js'), /progressive|paging/, 'plus de liste par morceaux');
});

test('emploi du temps : le jour en grand comme la semaine, la semaine dite une seule fois', () => {
  const hub = read('assets/hub.css');
  assert.match(hub, /\.edt-date h3 \{ font: 700 26px/, 'titre en grand');
  assert.match(hub, /\.edt-date > span \{ font: 550 13\.5px/, 'seule la ligne grise est petite (le jour, découpé en .d-l/.d-s, reste en grand)');
  assert.doesNotMatch(hub, /\.edt-date span \{/, 'aucune règle qui rapetisse les morceaux du titre');
  assert.doesNotMatch(read('index.html'), /data-week-chip/, 'plus de « S50 » à côté de « Emploi du temps » : la date le dit déjà');
  assert.match(read('js/ui/schedule.js'), /h\('span\.sem-l', \{ text: 'semaine ' \}\)/, '« demain · semaine 50 » sous le jour');
});

test('emploi du temps, téléphone : rien ne déborde, rien n’est dit deux fois', () => {
  const app = read('assets/app.css');
  // La grille des bandeaux « Ce soir » ne s'élargit jamais à leur contenu (elle poussait toute la
  // page au-delà de l'écran, que l'iPhone réduisait).
  assert.match(app, /\.bde-tonight \{ display: grid; grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(app, /\.bde-tn \{[^}]*max-width: 100%; min-width: 0;/);
  const bde = read('js/ui/bde.js');
  assert.match(bde, /const list = relevant && !\(freeMode && shownDay === key\) \? B\.tonight/, 'sans cours (aujourd’hui affiché), la liste « Au BDE » suffit : pas de bandeau en plus');
  assert.match(bde, /const e = list\[0\];[\s\S]{0,80}const more = list\.length - 1;/, 'un seul bandeau, les autres comptés (« +1 »)');
  const js = read('js/ui/schedule.js');
  assert.match(js, /bde\?\.setFree\(free\);/, 'sans cours : pas de bandeau en double');
  assert.match(js, /noteNext = mon && mon !== D\.addDays\(monday, 7\) \? mon : null;/, '« Aller au 11 janvier » quand le retour est loin');
  assert.match(js, /kind: B\.crossesCourse\(x\.part, classes\) \? 'lane' : B\.crossesCourse\(x\.part, meals\) \? 'share' : 'full'/, 'trois cas : couloir, à côté du repas, créneau libre');
  assert.match(js, /shareParts\.length \? 'minmax\(50px, 24%\)' : 'minmax\(0, 1fr\)'/, 'repas réduit à son badge, l’événement prend le reste');
  assert.match(phoneRules, /\.tile--edt\.is-free \.week-note \{[^}]*grid-template-columns: 40px minmax\(0, 1fr\)/, 'carte « Pas de cours » compacte');
});

test('téléphone : la journée reste heure par heure (plus de version en liste)', () => {
  assert.doesNotMatch(read('js/ui/schedule.js'), /listMode|layoutList|ev-gap/, 'la grille de 8 h à 19 h : les trous se voient');
  assert.doesNotMatch(read('index.html'), /data-edt-list/, 'plus d’interrupteur « Journée en liste »');
  assert.doesNotMatch(css, /\.is-list/);
});

test('emploi du temps : corrections de l’audit (soirée après 19 h, retour à l’école, examens, cibles)', () => {
  const bde = read('js/ui/bde.js');
  assert.match(bde, /const list = relevant && !\(freeMode && shownDay === key\) \? B\.tonight/, 'après 19 h (tuile au lendemain), la soirée du jour reste visible');
  const js = read('js/ui/schedule.js');
  assert.match(js, /setWeek\(noteNext, 1\)\.then\(\(\) => setDay\(0\)\)/, '« Aller au lundi 11 janvier » ouvre le lundi');
  assert.match(js, /nextBtn\.hidden = !mon;/, 'aucun cours prévu : pas de bouton');
  assert.match(js, /\(dans \$\{weeks\} semaines\)/);
  assert.match(js, /\$\{exam \? ' \(examen\)' : signal \? ' \(examen signalé par la classe\)' : ''\}/, 'examen dit aux lecteurs d’écran');
  assert.match(read('assets/hub.css'), /\.ev-top > :not\(\.exam\), \.ev-meta \{ display: none; \}/, 'un examen d’une heure garde son badge');
  assert.match(phoneRules, /\.bde-tn-x \{ display: none; \}/, 'pas de × collé au titre sur téléphone');
  assert.match(phoneRules, /\.tile--edt \.ev--bde-eve \{ min-height: 44px; \}/);
  assert.match(phoneRules, /\.tile--edt \.day-rendus \{ display: none; \}/, 'rendus : sur le bouton du jour');
});

test('emploi du temps, itérations 2 et 3 : cibles', () => {
  assert.match(read('assets/app.css'), /\.tile--edt \.ev-mdl::after \{ content: ""; position: absolute; inset: -10px -8px; \}/, 'Moodle : 44 px au doigt');
});

test('emploi du temps (4.3.3) : la vue suit la place, le BDE au second plan et pour les connectés', () => {
  const js = read('js/ui/schedule.js');
  assert.match(js, /return w >= WEEK_MIN \? 'week' : 'day';/, 'la semaine dès que ses cinq jours tiennent');
  assert.match(js, /new ResizeObserver\(\(\) => \{[\s\S]{0,200}setView\(fitView\(\), false\);/, 'la largeur change : la vue suit');
  assert.doesNotMatch(read('index.html'), /data-view-btn/, 'plus de bouton Jours / Semaine');
  assert.match(read('js/ui/bde.js'), /const shown = \(\) => \(isSignedIn\(\) \? B\.visible\(events, prefsOf\(\)\) : \[\]\);/, 'sans compte : pas d’événements du BDE');
  assert.match(read('js/main.js'), /isSignedIn: \(\) => state\.signedIn,/);
  assert.match(read('assets/hub.css'), /\.ev:not\(\.ev--crous\) \.ev-top > :not\(\.exam\), \.ev-meta \{ display: none; \}/, 'le Resto U’ garde « crous 12:30 » sur une heure');
  assert.match(css, /\.bde-tag \{/, 'un tag « BDE » visible');
  assert.match(css, /box-shadow: inset 0 0 0 1px var\(--line\), inset 3px 0 0 var\(--bde\);/, 'fond neutre, liseré rose');
  assert.match(read('assets/hub.css'), /scrollbar-gutter: stable;/, 'plein écran : la page ne saute plus de la largeur de la barre de défilement');
  assert.match(read('assets/hub.css'), /\.moodle-list \.course-list \{ overflow-x: hidden; overflow-y: auto;/, 'Moodle : jamais de défilement horizontal');
});

test('emploi du temps : BDE et Resto U’ à la même heure, chaque cas lisible', () => {
  const js = read('js/ui/schedule.js');
  assert.match(js, /if \(ev\.lunch && \(crossed\(shareParts, ev\) \|\| crossed\(lanePs, ev\)\)\) el\.classList\.add\('is-shared'\);/, 'même heure que le BDE : le repas sans son heure');
  assert.match(js, /if \(kind === 'share'\) el\.style\.setProperty\('grid-column', `\$\{n \+ 1\} \/ -1`\);/, 'tout le reste, couloir compris, même s’il sert ailleurs dans la journée');
  assert.match(css, /\.ev--crous\.is-shared \.crous-when, \.ev--crous\.is-shared \.ev-title \{ display: none; \}/);
  assert.match(css, /\.crous-when \{ white-space: nowrap; \}/, 'jamais l’heure du repas sur trois lignes');
  assert.match(css, /\.ev--crous \.ev-top \{ display: flex; flex-wrap: wrap;/, 'dessous, d’un bloc, quand la colonne est étroite');
  assert.match(css, /\.ev--bde \{ container: bde \/ size;/, 'le bloc du BDE s’adapte à sa place');
  assert.match(css, /@container bde \(max-width: 39\.98px\) \{[\s\S]{0,300}\.bde-v \{ display: block; writing-mode: vertical-rl;/, 'couloir fin : « BDE » à la verticale, pas une case vide');
});

test('choix de la classe (4.3.4) : un tableau, les options en clair, un bouton qui dit ce qui manque', () => {
  const html = read('index.html');
  assert.match(html, /<div class="pf-table" data-promo-grid><\/div>/, 'une ligne par formation, une colonne par année');
  assert.match(html, /data-choice="group" hidden><legend class="pf-l">Ton groupe de TD et de TP<\/legend><p class="pf-help" data-group-help>/, 'le groupe, avec une aide');
  assert.match(html, /<div class="pf-bar"><p class="pf-sum" data-promo-sum aria-live="polite"><\/p>/, 'un résumé du choix');
  const js = read('js/ui/promo.js');
  assert.match(js, /cta\.textContent = miss === 'class' \? 'Choisis ta classe' : miss \? ASK\[miss\] : doneLabel;/, 'le bouton dit ce qui manque');
  assert.match(js, /if \(miss\) return goTo\(miss\);/, 'touché avant la fin : mène à la question à remplir');
  assert.match(js, /const before = current\(\)\.choice;[\s\S]{0,500}renderChoices\(before\);/, 'changer de classe garde ce qui y existe');
  assert.match(js, /if \(from\?\.linkedLanguage && before\.group\) before\.language = /, 'FIE1 : la langue suit le groupe');
  assert.match(read('js/main.js'), /const guessPromo = \(\) => state\.promo \?\? \(classOf\(savedPromo\) \? savedPromo : null\);/, 'rien de coché d’avance pour un nouveau venu');
  assert.match(read('assets/hub.css'), /\.pf-bar \{\s*position: sticky; bottom: 0;/, 'téléphone : le bouton toujours en vue');
});

test('emploi du temps, audit 4.3.5 : chevauchements, cours courts, chargement, pannes, focus', () => {
  const js = read('js/ui/schedule.js');
  const hub = read('assets/hub.css');
  // Trois cours ou plus en même temps : autant de pistes (la 3e et la 4e étaient larges de 0 px).
  assert.match(js, /col\.style\.setProperty\('grid-template-columns', cols\.length > 1 \|\| n > 2 \? cols\.join\(' '\) : ''\);/);
  // Cours de 15 à 45 min : une ligne lisible, sans le fondu du bas qui l'effaçait.
  assert.match(hub, /@container ev \(max-height: 44px\) \{\s*\.ev \.ev-in \{[^}]*mask-image: none;/);
  assert.match(hub, /\.ev \.room > span, \.next-up \.room > span \{ min-width: 0; overflow: hidden; text-overflow: ellipsis; \}/, 'salle au nom long coupée proprement');
  // L'heure de la marge seulement à côté d'aujourd'hui.
  assert.match(js, /nowTag\.hidden = !visible \|\| !cols\[col\]\.getClientRects\(\)\.length;/);
  // Semaine en cours de lecture : la roue sur une grille vide, jamais la tuile blanche.
  assert.match(js, /tile\.classList\.toggle\('is-free', fetchedAt\.has\(chunkOf\(monday\)\) && empty\);/);
  assert.match(js, /const loaded = fetchedAt\.has\(chunkOf\(monday\)\);/);
  // ADE en panne pendant une actualisation : les cours lus restent, la pastille ne reste pas bloquée.
  assert.match(js, /renderSync\(\); \/\/ la pastille ne reste pas « Mise à jour… »/);
  assert.match(js, /if \(at\) showStatus\(`ADE ne répond pas pour le moment : emploi du temps lu \$\{D\.ago\(at, true\)\}\. `/);
  // Focus clavier gardé sur le même cours quand la grille est redessinée (fiche ouverte ou non).
  assert.match(js, /function keepFocus\(draw\)/);
  assert.match(js, /on: \{ click: \(\) => opened\(ev\.uid, \(\) => onOpen\?\.\(ev\)\) \}/);
  // Plein écran : « Retour » le quitte au lieu de quitter le Hub.
  assert.match(js, /layer = openLayer\(\(\) => \{\s*layer = null;\s*collapse\(\);/);
  // Fiche d'un cours : la pastille « En cours » (sa règle avait disparu) et « 15 min » plutôt que « 0 h 15 ».
  assert.match(hub, /\.cs-when \.live \{\s*flex: none; display: inline-flex;/);
  // Dernière piste sans événement du BDE : elle prend aussi le couloir (resté vide à droite du repas).
  assert.match(js, /lane === n - 1 && !crossed\(lanePs, ev\) && !crossed\(shareParts, ev\) \? `\$\{lane \+ 1\} \/ -1` : String\(lane \+ 1\)/);
  // Onglet gardé ouvert : la semaine affichée, lue il y a plus d'une heure, est relue d'elle-même.
  assert.match(js, /Date\.now\(\) - at < 60 \* 60_000 \|\| Date\.now\(\) - autoAt < 5 \* 60_000/);
  assert.match(js, /document\.addEventListener\('visibilitychange', refreshIfOld\);/);
  // Compteur de rendus du téléphone : à cheval sur le coin du bouton, jamais sur « LUN ».
  assert.match(read('assets/app.css'), /\.ds-rendus \{[^}]*position: absolute; top: -5px; right: -3px;/);
  // Plein écran, Mes notes, Moodle, messagerie ouverts : la page des classes, la connexion et la
  // déconnexion les referment d'abord (closeViews), et un autre écran que le tableau de bord n'est
  // jamais figé (revue du 10/12, M2).
  const main = read('js/main.js');
  assert.match(main, /function closeViews\(\) \{\s*closeMenus\(\);\s*if \(!dashboardReady\) return;\s*mails\.closeAll\(\);\s*notes\.close\(\);\s*moodleView\.close\(\);\s*if \(schedule\.isExpanded\(\)\) schedule\.collapse\(\);/);
  assert.match(main, /b\.addEventListener\('click', \(\) => \{\s*closeViews\(\);[^\n]*\n\s*promo\.show\(\{ mode: 'change'/, '« Changer de classe »');
  assert.match(main, /function openLogin\(\) \{\s*const fromDash = state\.screen === 'dash';\s*closeViews\(\);/, '« Se connecter »');
  assert.match(main, /prefs\.set\('logout-at', Date\.now\(\)\);\s*closeViews\(\);/, '« Se déconnecter »');
  assert.match(main, /lockScroll\(screen === 'dash' && \(app\.classList\.contains\('has-overlay'\) \|\| app\.classList\.contains\('has-expanded'\)\), screen !== 'dash'\);/);
  // Fiche d'un cours : la liste « Examens » suit « Marquer comme examen ».
  assert.match(read('js/ui/course.js'), /toggleEval\(current, promo\(\)\);\s*renderKicker\(current\);\s*renderExams\(\);/);
  assert.match(read('js/ui/course.js'), /dur < 60 \? `\$\{dur\}(?: |\\u00a0)min`/);
});

test('choix de la classe, audit : bouton touchable avant la fin, retour au tableau de bord, choix minimal', () => {
  const hub = read('assets/hub.css');
  assert.match(hub, /\.pf-go\.is-waiting \{ opacity: \.55; pointer-events: auto; \}/, '.btn[aria-disabled] coupait les clics');
  assert.match(hub, /\.onb-head \.pill-note \{ justify-self: start; \}/, 'une pastille, pas une barre');
  const js = read('js/ui/promo.js');
  assert.match(js, /back\.hidden = mode !== 'change' \|\| !onCancel \|\| !canCancel\(\);/, '« Retour au tableau de bord » en changeant de classe');
  assert.match(js, /const kept = Object\.fromEntries\(choicesFor\(promo\)\.map\(\(k\) => \[k, choice\[k\]\]\)\);/, 'seulement les réponses de la classe choisie');
  assert.match(read('js/main.js'), /onCancel: \(\) => enterDashboard\(false\),/);
  // Téléphone : « Hub · outil étudiant non officiel » reste sur la connexion et le choix de la classe.
  assert.match(hub, /\.top \.brand \.brand-name \{ display: none; \}/);
  assert.doesNotMatch(hub, /\n  \.brand \.brand-name \{ display: none; \}/);

});
