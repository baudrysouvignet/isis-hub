# ISIS Hub

Emploi du temps ADE (FIE1 à FIE5, FIA3 à FIA5), mails et cours Moodle d'ISIS sur une seule page, sur ordinateur comme sur
téléphone. Tout est lu **en direct sur les portails de l'université**, et le serveur ne peut rien lire
de ce qui transite par lui. Le serveur conserve seulement : les retours que les étudiants
choisissent d'envoyer depuis « Une idée ? » (toujours anonymes : aucun nom ni identifiant
d'étudiant n'est gardé), une sauvegarde chiffrée et anonyme de ce qu'ils créent dans
le Hub, et des compteurs de fréquentation anonymes. La rubrique Stages et le simulateur de salaire
ne gardent rien sur qui les consulte : seulement les fichiers déposés par l'administration, et leurs ouvertures
comptées comme les visites du Hub.

```bash
DOMAIN=hub.exemple.fr docker compose up -d --build
```

## Comment c'est sécurisé

Un navigateur interdit à une page de lire un autre site, et aucun portail de l'université ne
l'autorise. La page embarque donc son propre client HTTPS : **curl + mbedTLS compilés en
WebAssembly** (`web/vendor/libcurl`). Le chiffrement TLS est négocié *dans la page*, directement
avec le certificat de `auth.univ-jfc.fr`, `adecampus`, `mail`, `moodle` ou `alumni`. Les octets, déjà chiffrés,
passent par un unique WebSocket vers le relais (protocole **Wisp**), qui les recopie en TCP vers le
portail.

```
navigateur ──TLS de bout en bout (clés dans la page)──────────────────────▶ portail de l'université
     └── WebSocket ──▶ relais ISIS Hub ──TCP──▶                          (le relais ne voit que du chiffré)
```

| Le relais voit | Le relais ne voit pas | Le relais ne peut pas |
| --- | --- | --- |
| l'adresse IP du visiteur, le portail contacté, l'heure, le volume | mot de passe, cookies, mails, cours, emploi du temps | se faire passer pour un portail (la page vérifie le certificat), joindre autre chose que les 6 portails (liste compilée dans le binaire), garder une trace (aucun journal) |

Les autres verrous :

- **Politique de sécurité stricte** (en-tête HTTP) : la page ne charge que ses propres fichiers, ne
  se connecte qu'à elle-même, n'exécute ni code en ligne ni `eval`, et ne peut pas être affichée dans
  un cadre. Trusted Types activé.
- **Double liste de destinations** : le client de la page refuse tout hôte hors des 6 portails ; le
  relais aussi, indépendamment, et seulement vers des adresses IP publiques sur le port 443.
- **Cookies cloisonnés** : chacun ne repart que vers le portail qui l'a posé ; les en-têtes propres à
  un portail (clé d'API de la messagerie) ne suivent pas une redirection.
- **Session chiffrée sur l'appareil** : les cookies des portails sont gardés chiffrés (AES-GCM 256),
  avec une clé que le navigateur crée **non exportable** : aucun script ne peut en lire la valeur.
  Gardée sur l'appareil jusqu'à la fin de la session universitaire (fixée par le CAS) ou
  « Se déconnecter », qui efface tout. Le mot de passe n'est jamais stocké : le champ est vidé dès
  l'envoi.
- **Connexion infinie (option, par appareil)** : seule exception, choisie par l'étudiant après une
  fiche qui détaille les risques. Le mot de passe est chiffré dans la page par une clé que seule la
  passkey de l'appareil produit (WebAuthn, extension `prf`, vérification de l'utilisateur exigée),
  puis une seconde fois par le coffre de l'appareil. Le serveur ne participe pas : ni mot de passe,
  ni copie chiffrée, ni clé, ni passkey. La réponse de l'appareil est contrôlée (même clé, même site,
  utilisateur présent et vérifié) ; chaque reprise part d'un geste. Toute anomalie, un mot de passe
  changé, 90 jours sans usage, « Désactiver » ou « Supprimer mes données » effacent la copie ;
  « Se déconnecter » la garde : au retour, l'identifiant et la passkey suffisent, et le mot de passe
  reste possible. Code : `web/js/net/passkey.js`,
  tests avec un faux authentificateur : `test/passkey.test.js`.
- **Mails inertes** : le HTML d'un mail est reconstruit balise par balise à partir d'une liste
  fermée. Scripts, styles, formulaires, cadres et images distantes (qui préviendraient l'expéditeur)
  ne sont jamais recopiés.
- **Cache chiffré** : cours Moodle, correspondances et notes sont mis en cache par matière (cours
  suivis 6 h, correspondance 7 jours, notes 30 min) pour ne pas solliciter Moodle à chaque clic. Le
  cache est chiffré avec la même clé que la session et effacé à la déconnexion.
- **Presque rien côté serveur** : ni compte, ni base de données, ni journal (le serveur n'écrit que
  sa ligne de démarrage). Ce que le volume `/data` contient est détaillé dans
  [Ce que le serveur garde](#ce-que-le-serveur-garde) ; aucune adresse IP n'y figure. Le conteneur
  tourne en lecture seule, sans privilège, dans une image `scratch` qui ne contient que le binaire.
- **Identité prouvée par l'université, sans mot de passe** : pour la clé de la sauvegarde, Insertion
  pro, le simulateur et l'administration, la page envoie un ticket de l'ENT à usage unique ; le
  serveur le fait valider par le CAS (au plus 8 validations à la fois pour tout le serveur : un tiers
  qui envoie des tickets bidon attend son tour, il ne bloque personne). Un ticket mal formé est
  refusé sans rien demander au CAS.
- **Déconnexion complète** : « Se déconnecter » (ou une session universitaire expirée) ferme aussi
  les sessions ouvertes par le serveur (administration, Insertion pro, simulateur), vide le
  brouillon de mail et oublie les cookies de tous les portails. Au démarrage sans session CAS, les
  cookies restés d'un compte précédent sont effacés.
- **Démarrage refusé s'il manque un verrou** : sans `VAULT_PEPPER` (32 caractères au moins) ou sans
  `PUBLIC_ORIGIN` en https, le serveur ne démarre pas (sauf `DEV=1` sur un poste de développement).

Le prix de cette architecture : le mot de passe se tape dans ISIS Hub et non sur la page du CAS. Il
ne part que dans la requête chiffrée adressée à `auth.univ-jfc.fr`, mais il faut faire confiance au
code servi. D'où les moyens de vérification ci-dessous.

## Ce que le serveur garde

Tout est dans le volume `/data` (fichiers en 600, écrits d'un seul coup). Aucun nom ni identifiant
d'étudiant n'y figure ; seules les sessions d'administration (en mémoire) portent un identifiant.

| Fichier | Contenu | Durée |
| --- | --- | --- |
| `vault3/` | sauvegardes chiffrées dans la page (AES-GCM), rangées sous HMAC(poivre, id) ; preuve d'accès sous HMAC(poivre, auth) ; mois de la dernière écriture | 18 mois sans usage |
| `vault3/` (pierre tombale) | après « Supprimer mes données » : la seule preuve, sans donnée, pour que les autres appareils effacent leur copie | 18 mois |
| `feedback.json` | retours « Une idée ? », tous anonymes : texte, type, rubrique, jour (sans l'heure), navigateur et version du Hub si joints, statut, réponse, empreinte du jeton « Mes propositions ». Ni auteur, ni écran, ni adresse IP | jusqu'à suppression en administration |
| `stats.json` | compteurs par jour (visites, comptes distincts, classes, appareils, rubriques, combinaisons) ; jetons du jour en cours seulement | jetons : le jour même |
| `exams.json` | votes « examen » : jeton propre à la séance, par classe | 2 jours après la séance |
| `stages-state.json`, `salaires-state.json` | rubrique ouverte ou non ; sessions : empreinte du jeton et date d'expiration, rien d'autre (20 000 au plus) | 30 jours |
| `stages-offers.json` | la dernière offre de l'école vue par quelqu'un (numéro, date) et les villes situées (données publiques de geo.api.gouv.fr) | 6 mois pour l'offre |
| `stages.json`, `salaires.json` | fichiers déposés par l'administration (stages anonymisés, réponses du sondage réduites aux tranches) | jusqu'au prochain dépôt |
| `content.json`, `classes.json`, `grades.json`, `crous.json` | raccourcis, ambiance, emplois du temps, maquettes de notes, menus publics | — |

En mémoire seulement, jamais écrits : les sessions d'administration (8 h), les limites de débit
par adresse, les quotas par compte (sous une empreinte HMAC avec une clé tirée au démarrage), les
villes introuvables (un jour).

## Vérifier par soi-même

- **Dans l'appli**, écran *Transparence* : connexions et volumes en direct, ce qui est gardé, et
  quatre contrôles exécutés pour de vrai dans le navigateur :
  1. aucune ressource ne vient d'une autre origine ;
  2. `eval` et un script en ligne sont bloqués ;
  3. le relais refuse `example.com` ;
  4. un relais malhonnête est simulé (le trafic pour `auth.univ-jfc.fr` est envoyé vers un autre
     serveur) : la page refuse la connexion, faute du bon certificat ;

  L'écran recalcule aussi l'empreinte SHA-256 de chaque fichier reçu et la compare à
  `/manifest.json`.
- **Le site sert-il ce code ?** `go run ./cmd/isis-hub verify https://hub.exemple.fr/` télécharge
  chaque fichier en ligne et le compare à ce dépôt.
- **Le relais ne voit que du chiffré** : outils de développement, onglet Réseau, filtre WS. Les
  messages Wisp transportent des enregistrements TLS (`17 03 03 …`).

## Ce que fait l'appli

- **Connexion** au CAS de l'université, puis **choix de la classe** (FIE1 à FIE5, FIA3 à FIA5) et de
  ses options à la première visite, modifiable depuis le compte : un tableau (formation × année), les
  options de la classe juste dessous, et un bouton toujours en vue qui dit ce qui manque ; aucune
  classe choisie d'avance. Sans connexion, l'emploi du temps reste disponible.
- **Emploi du temps filtré par groupe, langue et parcours**, avec exactement les règles du projet
  « Calendriers ISIS » (vérifié séance par séance et octet par octet, voir plus bas) :

  | Classe | Choix | Règle |
  | --- | --- | --- |
  | FIE1 | groupe 1 (chinois) ou 2 (espagnol) | séance sans groupe ou du groupe, sans langue ou de la langue |
  | FIE2, FIE3 | groupe 1/2 et langue | idem |
  | FIE4 | parcours (IA, Développement, Management) et groupe | codes de la maquette FIE4 du parcours, événements communs `ISIS-FIE4-SEMESTRE7`, puis groupe |
  | FIE5 | parcours | codes de la maquette FIE5 du parcours, événements sans code conservés |
  | FIA3–5 | aucun | tout est conservé |

  L'abonnement d'agenda des classes à options pointe vers `/calendar/…ics` (mêmes URL que l'ancien
  projet : `fie1/1.ics`, `fie2/1/chinois.ics`, `fie4/ia/1.ics`, `fie5/ia.ics`) : le serveur lit
  l'export **public** d'ADE (aucune donnée personnelle), au plus toutes les 15 minutes, et garde la
  dernière version si ADE ne répond pas.
- **Emploi du temps** : vue jour heure par heure (la salle en premier, téléphone compris), vue
  semaine dès que ses cinq jours tiennent dans la tuile (sinon 1 ou 2 jours côte à côte, sans bouton
  pour choisir), plein écran, navigation sans limite, séance en cours et ligne « maintenant », semaines
  sans cours, glisser sur téléphone, abonnement iCal (Apple, Google, Outlook). Les flèches avancent
  d'autant de jours qu'il y en a d'affichés (1 ou 2). Toute séance peut être **marquée
  « Évaluation »** depuis sa fiche : repère personnel, gardé sur l'appareil seulement.
- **Resto U' de Castres** : bloc 12 h 30 – 13 h 30 chaque jour de cours ; un clic affiche le menu du
  midi (ou « Menu non publié »). Le serveur lit le menu **public** (API Croustillant, à défaut la page
  du CROUS Toulouse) au plus toutes les 15 minutes (`/api/crous`, sans cache) : la page ne contacte
  aucun tiers, et une page restée ouverte relit le menu toutes les 15 minutes. Les sources ne donnent
  que le menu du jour : le serveur garde une semaine de menus déjà vus (`crous.json` du volume
  `/data`, menus publics seulement), pour qu'ils restent consultables après un redémarrage.
- **Mails** : boîte de réception chargée au fil du défilement, lus et non lus, recherche (expéditeur,
  objet, aperçu), 5 mails sur téléphone puis « Afficher plus », état « mis à jour il y a… » cliquable.
  Un clic ouvre le mail en plein écran **et le marque comme lu dans la messagerie** (`\Seen`).
- **Corbeille** : « Supprimer » déplace le mail dans la corbeille de la messagerie ; le filtre
  *Corbeille* permet de le restaurer ou de le **supprimer définitivement** (confirmation demandée).
- **Étiquettes et règles automatiques** (bouton réglages de la tuile) : « si l'expéditeur / l'objet
  contient… alors corbeille / étiquette ». Étiquettes, filtres en pastilles (*Tous*, étiquettes,
  *Corbeille*). Tout est gardé **chiffré sur l'appareil** et appliqué par la page ; effacé par
  « Se déconnecter ».
- **Pièces jointes vues et téléchargées dans le Hub** : images et PDF affichés seulement si leurs
  premiers octets le confirment (jamais HTML ni SVG), tout le reste téléchargé sous un type neutre.
- **Word, Excel, PowerPoint, code et carnets ouverts dans le Hub** (mails, Moodle, offres de stage) :
  `.docx`, `.xlsx`, `.pptx` (reconnus à ce que contient l'archive, quel que soit leur nom), CSV, code
  (Python, R, SQL…) et carnets Jupyter. Lus dans la page par le Hub lui-même, sans bibliothèque
  (`web/js/preview/` : ZIP par la décompression du navigateur, XML lu sans DTD), chargés seulement
  à l'ouverture d'un tel fichier, et redessinés comme du texte : ni macro, ni script, ni lien actif,
  seules les images PNG, JPEG, GIF et WebP. Garde-fous : fichier décompressé arrêté à 48 Mo, feuille
  Excel lue sur ses 4 premiers Mo (1 500 lignes au plus). Les anciens formats (`.doc`, `.xls`,
  `.ppt`), graphiques et animations restent à télécharger.
- **Écrire, répondre, répondre à tous, transférer**, avec pièces jointes (15 Mo au total) et
  l'**annuaire partagé** de la messagerie (autocomplétion et fiche Annuaire). Le message part par la
  messagerie de l'étudiant : pièces déposées, message créé dans la boîte d'envoi, expédition demandée
  puis vérifiée (le message doit avoir quitté la boîte d'envoi).
- **Fiche cours** au clic sur une séance : salle, horaire, enseignant (bouton « Écrire »), séances de
  la semaine et des 8 suivantes, examens d'après ADE, notes personnelles sur le cours (chiffrées, sauvegardées).
- **Notes** (tuile et vue « Mes notes », maquette v7) : l'étudiant saisit ses notes dans la maquette
  de sa classe (UE, matières, coefficients, évaluations prévues, publiés dans l'administration).
  Moyennes par matière, UE, semestre et année, rattrapages repérés (UE sous 10, matière sous 7,
  seuils réglables), « À surveiller » avec la note nécessaire, **mode simulation** (rien n'est
  enregistré) et **Viser une moyenne**. La fiche d'un cours montre les notes de la matière liée
  par son code ADE. **Examens de l'emploi du temps** : pour une matière dont le code ADE est saisi,
  les séances marquées examen (par ADE ou par l'étudiant) datent les évaluations « Examen » sans
  date et, en plus, apparaissent comme propositions de contrôles (« Examen · EDT »). **Semestre en
  cours** choisi par chaque étudiant (« Terminer le S7 », réversible), sauvegardé pour tous ses
  appareils : plus de dates de semestre. **Évaluations sans note** : l'étudiant ajoute le détail
  donné par le prof (ex. Oral ×0,3, Écrit ×0,4), avec un coefficient décimal ; elles comptent pour
  « la note à viser » et reçoivent leur note plus tard. Une note posée sur une évaluation que la
  maquette retire reste, en note personnelle de la même matière (la maquette garde ses évaluations
  retirées, `retired`, même pour les notes enregistrées avant leur description).
- **Sauvegarde anonyme et chiffrée** des données créées dans le Hub (notes, séances marquées
  examen, étiquettes et règles de mails, notes de cours, « J'ai postulé », « déjà vu ») : retrouvées
  sur tous les appareils.
  **Rien n'est tiré du mot de passe** (règle n° 1, `internal/feedback/vaultkey.go`) : après la
  connexion, la page obtient un ticket CAS ; le serveur le fait valider par l'université et rend une
  **clé de compte**, tirée de `VAULT_PEPPER` et de l'identifiant confirmé par l'université (20 fois par
  jour au plus). La page en tire (HKDF) un identifiant, une preuve et une clé AES-GCM, et aussi le
  jeton du jour et les jetons de vote. Le serveur (`/api/vault`) ne reçoit que l'identifiant,
  l'empreinte de la preuve et des octets chiffrés, rangés sous `HMAC(poivre, …)`. Sans le poivre, le
  dossier de données ne dit ni à qui est une sauvegarde ni ce qu'elle contient ; avec lui (serveur
  entièrement pris), on pourrait lire et relier ces données, mais **jamais rien apprendre d'un mot de
  passe** : aucun fichier n'en dépend. Un changement de mot de passe ne change rien à la sauvegarde.
  Jusqu'à la 3.1.1, sauvegardes, jetons du jour et jetons de vote dérivaient du mot de passe : la
  3.1.2 les efface au démarrage (dossiers `vault`, `vault2`, jetons de `stats.json` et
  `exams.json`) ; les données gardées sur les appareils repartent dans `vault3` à la visite suivante.
  Transparence détaille
  ce qui n'est pas gardé, ce qui l'est anonymement et ce qui est relié à quelqu'un, et permet de
  tout effacer.
- **Messagerie plein écran** (maquette v7) : sur ordinateur, liste à gauche et lecture à droite
  (↑ ↓ pour passer d'un mail à l'autre) ; filtres, étiquettes, Envoyés, Corbeille et actions y
  restent. Tous les pleins écrans se ferment par « ✕ Fermer » en haut à droite.
- **Écrire** : pièces jointes par glisser-déposer, destinataires récents (boîte « Envoyés »)
  proposés en premier. **Cc** et **Cci** (copie cachée, visible ensuite dans « Envoyés ») ; une
  liste d'adresses collée (« Nom <adresse>, … », colonne de tableur, `"NOM, Prénom" <…>`) devient
  des destinataires d'un coup (`web/js/core/addrlist.js`). Un message envoyé seulement en Cc ou Cci
  part avec l'expéditeur en destinataire principal.
- **Thème** : menu du compte → Auto (suit l'appareil, dès le premier affichage), Clair ou Sombre ;
  gardé sur l'appareil (`web/js/core/theme.js`). Le sombre ne redéfinit que les variables de
  couleur (`hub.css`) : chaque composant suit.
- **Retours** (« Une idée ? ») et page d'**administration** `/admin` (voir plus bas).
- **Moodle** : cours suivis, recherche (`/`), et le bon cours mis en avant selon l'heure (en cours,
  sinon le prochain). La tuile ne montre que les cours du semestre en cours (code `FIE4-1-…` : S7)
  et ceux sans semestre ; les autres sont comptés, à un clic, et trouvés par la recherche. Dans un
  cours ouvert, « Lu sur Moodle il y a 12 min » dit quand sa page a été lue, et « Actualiser depuis
  Moodle » la relit tout de suite (devoirs, QCM et dossiers compris), sans attendre le cache.
- **Lien séance ↔ Moodle** par le code : `TD-A4-1-ISI-2 Aide à la décision` → cours
  `FIA4-1-ISI-2`. Cherché parmi les cours suivis, puis dans tout Moodle ; à défaut, même intitulé
  dans la même classe (pastille « ≈ »).
- **Raccourcis** publiés par l'administrateur (ENT par défaut).
- **Mises à jour sans manipulation** : la page compare régulièrement l'empreinte de `/manifest.json`
  à celle du code chargé. Nouvelle version : rechargement automatique au retour sur l'onglet (ou
  l'application installée) si rien n'est en cours, sinon un bandeau « Recharger ». Tout est servi en
  `no-cache` : ne pas activer « Cache Assets » dans Nginx Proxy Manager.
- **Installer l'application** : tutoriel iPhone / Android / ordinateur proposé une fois après la
  première connexion (et depuis le menu du compte).
- **Une seule fois par étudiant** : visite guidée et tutoriel d'installation ne sont proposés
  qu'une fois, sur tous ses appareils. Le « déjà vu » est une rubrique de la sauvegarde anonyme et
  chiffrée (rien de lisible côté serveur) ; l'appareil l'oublie à la déconnexion.
- **Quoi de neuf ?** : après une mise à jour, une pop-up courte (les points principaux), une fois
  par étudiant et par version ; « Voir tout le journal » ouvre le **journal des versions** détaillé,
  aussi dans le menu du compte. Le contenu est dans `web/js/core/changelog.js` : ajouter une entrée
  en tête à chaque version (`short` : 1 à 3 points pour la pop-up, `details` : tout).
- **Fréquentation anonyme, une fois par compte et par jour** (*Vue d'ensemble* de
  l'administration : courbe par jour et par rubrique, période 7 / 30 / 90 jours, parcours, jours de
  la semaine, répartitions par classe, appareil et application / navigateur). La page
  envoie « première ouverture du jour sur cet appareil : oui / non », la classe (sans groupe ni
  parcours), téléphone / tablette / ordinateur, application installée ou navigateur et, pour un
  étudiant connecté, un **jeton du jour** : HMAC du jour avec une clé tirée (HKDF) de la clé de son
  compte. Même compte → même jeton toute la journée sur tous ses appareils, donc compté une fois ;
  d'un jour à l'autre, aucun lien. Le serveur ne garde pas de quoi relier un jeton à quelqu'un ; seule
  sa clé maîtresse (`VAULT_PEPPER`) permettrait de recalculer le jeton d'un identifiant donné, et les
  jetons sont oubliés le lendemain. Le serveur ne garde que des compteurs par jour, jamais croisés entre
  eux (`stats.json`), et oublie les jetons au changement de jour. Ni identifiant ni adresse IP.
  Comptage par compte depuis le 18 novembre 2026 ; avant, seulement les appareils et ouvertures.
- **Fréquentation par rubrique et parcours** (depuis la 3.1.0) : à l'ouverture de Stages, du
  simulateur de salaire, des notes ou des mails en grand, la page envoie `/api/ping` avec
  `page` et le même jeton du jour, une fois par chargement. Le serveur compte les ouvertures et les
  comptes distincts de chaque rubrique et, pour chaque jeton du jour, retient les rubriques ouvertes
  ce jour-là (quelques bits) : il en tire le nombre de comptes par combinaison (« hub+stages+salaires
  : 12 »). La *Vue d'ensemble* en déduit les parcours du jour (Hub → Stages → simulateur, Hub → notes…).
  Jetons et rubriques sont oubliés au changement de jour ; il ne reste que des totaux, jamais
  croisés avec la classe ou l'appareil, et rien de ce qui est consulté.
- **Vue de l'emploi du temps** : choisie par la place (la semaine dès qu'elle tient, plein écran compris), sans le choix Jours / Semaine.

### Administration

`/admin` **n'existe que pour les identifiants de `ADMIN_USERS`** (ex. `lmartin`) : pour tous les
autres, l'adresse renvoie à l'accueil. Pas de mot de passe propre à ISIS Hub. Un administrateur
connecté au Hub a l'entrée « Accéder à l'administration » dans le menu de son compte, une fois qu'il
a ouvert l'administration sur cet appareil (la page s'en souvient localement ; elle ne connaît pas la
liste `ADMIN_USERS` et ne demande rien au serveur). La première fois : `/admin`.

Quatre rubriques (barre de gauche, barre du bas sur téléphone), avec une pastille « à traiter » :

- **Vue d'ensemble** : étudiants (ou ouvertures) par jour, aujourd'hui, pic, part sans connexion ;
  chaque rubrique avec sa courbe et son évolution ; les **parcours** (parmi les étudiants venus sur
  le Hub, combien ont ouvert Stages, puis le simulateur ; les notes, les mails) et les
  rubriques ouvertes ensemble ; qui vient (classe, appareil, application, jour de la semaine). Un
  jour touché sur la courbe montre ses propres parcours et répartitions.
- **Retours des étudiants** : filtres par statut, recherche, réponse visible dans « Mes propositions »,
  note interne, suppression.
- **Contenu du Hub** : raccourcis (ordre, ajout, retrait), ambiances de saison, répartition des
  emplois du temps, maquettes de notes.
- **Ambiances de saison** (Noël, Nouvel An) : chacune coupée, toujours visible, ou programmée chaque
  année entre deux dates (jour et mois, sans année : elle revient d'elle-même). La page compare avec
  la date de l'appareil de l'étudiant et change à minuit, Hub ouvert compris ; si deux se
  chevauchent, celle qui a commencé le plus récemment l'emporte (`web/js/core/seasons.js`). Hors de
  ses dates, rien du décor n'est chargé. Nouvel An : l'année en or à côté du logo et, à la première
  visite de la période, un feu d'artifice qui écrit l'année (une fois par étudiant et par année, tous
  appareils confondus ; à revoir depuis le menu du compte ; sans animation avec « mouvement
  réduit »). Chacun peut couper un décor pour soi, dans le menu du compte.
- **Carrière** : Stages et simulateur de salaire. Pour chacun, le fichier déposé (remplacer,
  télécharger le JSON gardé, supprimer), l'ouverture aux étudiants, l'aperçu sur cet appareil, et un
  **éditeur des lignes importées** : fiches de stage incomplètes (ville, missions, dates, maître de
  stage), réponses du sondage à vérifier, conseils à relire. Rien ne part avant « Publier », et le
  serveur revérifie alors le fichier entier.

Comment l'identité est prouvée sans que le serveur voie la connexion : la page de l'administrateur,
déjà connectée au CAS, demande un ticket de service pour l'**ENT** (service enregistré auprès du CAS ;
ISIS Hub, lui, ne l'est pas) et ne suit pas la redirection. Le serveur reçoit ce ticket et le fait
valider **directement par `auth.univ-jfc.fr`** (`/cas/serviceValidate`) : c'est l'université qui
renvoie l'identifiant, la page ne peut pas le falsifier. Le ticket est à usage unique et l'ENT ne le
reçoit jamais. Seul celui qui ouvre `/admin` envoie un ticket ; le serveur ne garde rien d'un refus.
Session de 8 h (cookie HttpOnly, SameSite=Strict), 5 essais par quart d'heure, en-tête anti-CSRF.

**Répartition des emplois du temps** : dans *Contenu du Hub*, *Emplois du temps*, chaque classe se règle
sans toucher au code. Pour chaque classe :
- ses **deux semestres** (S7 et S8 pour FIE4, d'après le nom de la classe), chacun avec son code
  d'emploi du temps (ressource ADE), ses dates (emploi du temps, Moodle, notes), « en stage » et, pour
  les parcours, ses propres règles. La liste des ressources de l'année en est déduite à
  l'enregistrement (même format qu'avant). **Dates automatiques** par défaut : le serveur lit l'export
  ADE du code de chaque semestre (en arrière-plan, toutes les 6 h) et prend son premier et son dernier
  jour de cours ; entre deux semestres, la limite est le jour qui sépare le mieux leurs cours
  (`internal/calendar/semesters.go`). Une classe sans semestre réglé en a un par code, en dates
  automatiques. Décocher « Dates automatiques » pour saisir des dates, qui priment ;
- le mode : toutes les séances, groupe (et langue), parcours et groupe, parcours ;
- pour les parcours : les codes de matières de la maquette, les alias de codes et le repère des
  événements communs.

**Maquettes de notes** : dans *Contenu du Hub*, *Notes*, chaque classe a un interrupteur **Système de notes** :
désactivé, les étudiants voient seulement un message d'attente (personnalisable, aperçu à côté) et la
maquette en cours de saisie reste privée (`/api/grades` ne la publie pas). Pour chaque semestre, les UE
se déplient une par une, puis leurs matières (coefficient, code ADE, évaluations prévues) ; une barre
signale les modifications non enregistrées. **JSON d'exemple** à télécharger ou à charger d'un clic.
Pour chaque classe et semestre, les UE, matières,
coefficients, codes ADE et évaluations prévues. **Import JSON** : une classe (`{ "semesters": [...] }`)
ou plusieurs (`{ "FIA4": {...}, "FIE5": {...} }`), dates en `AAAA-MM-JJ`, `JJ/MM/AAAA` ou « 14 janv. » ;
les identifiants manquants sont créés, aucune note d'étudiant n'est importée. **Export** pour
sauvegarder ou recopier une maquette.

**Toutes les maquettes** (même endroit) : **Exporter les coefficients** de toutes les classes (UE et
matières, `isis-hub-coefficients`), modifier le JSON, **Importer des coefficients** : une matière se
retrouve par son `id`, sinon par son nom dans l'UE (accents et casse ignorés) ; une ligne sans
correspondance est signalée, une valeur invalide refuse tout. **Coefficients des matières à 1** et
**Retirer les évaluations prévues** de toutes les maquettes. Chaque fois, un essai à blanc dit ce qui
changera avant de tout enregistrer d'un coup (`/api/admin/grades/coefs`, `/api/admin/grades/bulk`).
Les notes des étudiants ne sont jamais touchées : une évaluation retirée reste connue de sa matière
(`retired`), et la note qu'un étudiant y avait mise devient une note personnelle.

La répartition est vérifiée avant d'être acceptée, puis appliquée aussitôt à l'emploi du temps des
étudiants et à leurs abonnements d'agenda. Elle est gardée dans le volume `/data` ; tant qu'elle n'a
pas été modifiée, c'est celle de `web/data/classes.json` qui s'applique.

## Stages

Onglet **Insertion pro**, deuxième de la bascule de l'en-tête (*Hub* / *Insertion pro*), en trois
volets reliés par une barre (`web/js/ui/insertion.js`) : **Offres** (offres de stage de l'école, plus
bas), **Stages des anciens étudiants** (la rubrique Stages) et **Salaires** (le simulateur). La
recherche est commune aux deux premiers ; l'onglet ouvre les offres s'il y en a une nouvelle, sinon le
dernier volet ouvert. **Réservé aux étudiants connectés** : sans connexion, l'onglet (ou `#stages`,
`#offres`, `#salaires`) demande de se connecter, et le serveur ne sert rien sans une session tirée
d'un ticket validé par l'université ; seul l'état (ouvert ou non) est public, pour montrer l'onglet
(`TestInsertionProNeedsSignIn`, et `test/wiring.test.js` pour la page). Une structure qui recrute le dit sur sa carte et sur sa fiche (« Recrute en ce
moment »), une offre dit ce qu'ISIS sait déjà de la structure (stages faits là, ou dans la ville).

Sur les deux cartes, **pincer pour dézoomer** remonte d'un niveau (ville → département → région →
France) : deux doigts sur un écran tactile, le pavé tactile (Ctrl + molette pour Chrome, Edge et
Firefox, `gesturechange` pour Safari), ou Ctrl + molette à la souris (`web/js/stages/pinch.js`).
La fiche d'une offre et celle d'une structure ont une case **« J'ai postulé »** (avec le jour), et
leur carte un repère « Postulé » (`web/js/stages/applied.js`). C'est une rubrique de la sauvegarde
anonyme et chiffrée, sous une clé stable (id Alumni de l'offre ; nom et commune de la structure,
dont l'identifiant change à chaque dépôt) : le serveur ne sait pas où l'étudiant a postulé. Elle
suit l'étudiant sur tous ses appareils et se fusionne **case par case** (`UD.mergeEntries`) : des
cases cochées sur deux appareils, même hors ligne, restent toutes ; le dernier changement d'une même
case gagne, décochée comprise (une case décochée est retenue un an pour les autres appareils).

La rubrique **Stages** (volet *Stages des anciens étudiants*) montre
les stages faits par les étudiants d'ISIS, **anonymes** : une carte de France (région, puis
département, puis ville), une liste, une recherche (structure, ville, mission, contact) et des filtres
(« Comme moi », niveau, année, promo, secteur, statut, durée, gratifiés, avec contact). Chaque
structure a sa fiche : les stages faits là (sujet, niveau, année, durée), les maîtres de stage et
contacts RH **avec leurs adresses e-mail**, l'adresse, le site et le standard.

- **Aucun nom d'étudiant.** Un fichier qui en contient encore (clé `et`) est accepté, mais les noms
  sont effacés dès le dépôt : jamais écrits sur le disque, servis ni rendus par l'export. Un ancien
  fichier qui en gardait est nettoyé au démarrage du serveur.

- **Fermée par défaut.** Tant que l'administration ne l'ouvre pas, pas d'onglet. Dans `/admin`,
  *Carrière*, *Stages* : déposer le fichier JSON, vérifier
  sur cet appareil (« Aperçu », le serveur ne sert alors les données qu'aux identifiants de
  `ADMIN_USERS`), puis « Ouvrir à tout le monde ». « Supprimer les données » efface le fichier et
  ferme la rubrique.
- **Données personnelles, jamais publiques.** Elles ne sont servies qu'à une session ouverte par un
  ticket CAS que le serveur fait valider par l'université (cookie `hub_stg`, HttpOnly, 30 jours,
  effacé à la déconnexion). La recherche et la carte (`/api/stages/index`) ne contiennent **aucune
  adresse e-mail**. Les contacts d'une structure viennent d'un second appel, un par fiche ouverte
  (`/api/stages/structure/<id>`). Pas d'export, 12 structures par page.
- **Rien sur les personnes.** Le serveur ne garde ni l'identifiant de qui consulte, ni ce qui est
  ouvert : une session n'est qu'une empreinte de jeton, une date d'expiration et « administrateur
  ou non » (pour l'aperçu). Les limites de débit sont tenues en mémoire, par session. Seule
  l'ouverture de la rubrique est comptée, comme une visite du Hub (`/api/ping` avec
  `page: "stages"` et le jeton du jour, oublié le lendemain) : dans `/admin`, *Vue d'ensemble*.
  Le journal de la 3.0.0 et les identifiants de ses
  sessions sont effacés au démarrage depuis la 3.0.1.
- **Offres de stage de l'école** (volet *Offres*, `web/js/stages/offres.js`) : les offres qu'ISIS publie sur Alumni
  (`alumni.univ-jfc.fr`, « [ISIS] » dans le titre). Peu après l'ouverture du Hub, la page vérifie sans
  bruit que la session ENT de l'étudiant ouvre Alumni ; tant que ce n'est pas le cas (compte Alumni pas
  encore activé), le volet est sous cadenas et l'onglet ouvre les stages des anciens : un clic sur
  « Offres » explique comment se connecter à Alumni, avec le lien (état retenu dans le « déjà vu »
  chiffré, revérifié au plus toutes les 12 h). La page les lit sur Alumni **avec la session de l'étudiant**,
  ouverte par le CAS comme Moodle (`web/js/portals/alumni.js`) : le serveur ne lit jamais Alumni et ne
  garde aucune offre. Une offre de plus de 6 mois n'est plus d'actualité : ni affichée, ni retenue.
  Elles sont placées sur la carte (anneau bleu ; pastille bleue dans une ville sans stage ; les stages des anciens sont en vert), chacune a
  sa fiche (annonce, profil, durée, personne à contacter, pièce jointe ouverte dans le Hub,
  présentation de l'entreprise, lien « postuler » vers Alumni, stages déjà faits dans la structure ou
  la ville). Filtres propres : nouvelles, secteur, contrat, « déjà accueilli ISIS ». Rapide : la
  dernière liste lue (2 jours au plus) s'affiche tout de suite et se relit en arrière-plan ; elle est
  lue en avance après l'ouverture du Hub, avec le détail des 10 plus récentes (gardés chiffrés sur
  l'appareil, 2 jours, effacés à la déconnexion). Un compte Alumni pas encore activé (conditions
  d'utilisation à accepter, une fois, sur le site) : le Hub l'explique et ouvre Alumni, il n'accepte
  jamais à la place de l'étudiant. Le serveur garde seulement, dans `stages-offers.json` :
  - la plus récente des offres vues par quelqu'un (numéro et date, `POST /api/stages/offers/seen`,
    session de la rubrique exigée), annoncée par `GET /api/stages/status` : la pastille bleue de
    l'onglet Stages, tant que l'étudiant n'a pas ouvert la rubrique depuis ;
  - la position des villes des offres (`POST /api/stages/offers/places`), cherchée une fois par
    ville dans l'API Découpage administratif de l'État (`geo.api.gouv.fr`), qui ne reçoit que le nom
    et le code postal, puis projetée en Lambert 93 sur la carte.
- **Fichier déposé** (`stages.json` du dossier de données) : format `isis-hub-stages`, version 1.
  Le serveur le vérifie en entier avant de le garder : liens entre les listes, dates, adresses,
  sites en `http(s)` seulement, aucun caractère de contrôle, 12 Mo au plus.

```json
{
  "format": "isis-hub-stages", "version": 1, "built": "2026-11-28", "source": "…",
  "places":    [{ "id": "fr:81065", "n": "Castres", "dep": "81", "reg": "76", "x": 548.7, "y": 851.2 },
                { "id": "abroad:montreal", "n": "Montréal", "zone": "monde", "pays": "Canada", "iso": "CA" }],
  "companies": [{ "id": "c…", "n": "Nom", "m": "CH", "c": 3, "p": "fr:81065", "a": "adresse", "cp": "81100",
                  "w": "www.site.fr", "t": "05 …", "s": "Santé", "st": "Hôpital public", "naf": "…",
                  "k": ["s…"], "paid": 1, "n0": 2, "variants": [], "sites": [], "also": [] }],
  "stages":    [{ "id": "s…", "e": "c…", "pr": 2028, "f": 3, "au": 2025, "d": "2026-04", "wk": 8,
                  "mi": "mission", "tu": "p…", "rh": "p…", "db": "2026-04-27", "df": "2026-06-19", "g": 1 }],
  "contacts":  [{ "id": "p…", "civ": "M.", "n": "Prénom NOM", "role": "fonction", "mail": "…", "old": [],
                  "generic": false, "chk": false, "kinds": ["maitre", "rh"], "last": "2026-04" }]
}
```

`x` et `y` sont les coordonnées sur la carte (Lambert 93 ramené au repère de `web/js/stages/geo.js`).
`c` est la couleur du logo (0 à 11), `m` son monogramme ; `paid` compte les stages gratifiés, sans
aucun montant ; `generic` signale une boîte de service (rh@, stages@…) et `chk` une adresse qui ne
porte pas le nom de la personne. Code : `internal/stages` (serveur), `web/js/stages` (page).

L'éditeur de *Carrière* relit le fichier gardé (`/api/stages/admin/data`) et le renvoie retouché par
`/api/stages/admin/upload` : ville d'une structure (parmi les lieux du fichier), niveau, année,
dates, missions, thème, étudiant, maître de stage et contact RH (parmi les contacts de la structure),
gratification. Durée, mois de début et compteur des stages gratifiés suivent.

## Simulateur de salaire

Une page à part entière du Hub, à la place du tableau de bord (l'en-tête reste, l'onglet Hub reste choisi),
ouverte depuis le volet *Salaires* de l'onglet Insertion pro ou par `#salaires` ; « Hub », l'onglet Hub ou
Échap ramènent au tableau de bord :
ce que gagnent les alumni d'ISIS d'après leur sondage « Panorama des Carrières ». Le profil se coche
critère par critère (expérience, poste, lieu, secteur, type de structure, plusieurs cases possibles) :
salaire estimé fixe ou avec primes, équivalent net, fourchettes 1 sur 2 et 8 sur 10, effet de chaque
critère, puis l'évolution avec les années, la carte des régions, la comparaison par poste, secteur,
structure et entre femmes et hommes, la répartition, les primes et avantages, les conseils. Design :
maquette « ISIS Hub · maquette Salaires ».

- **Fermé par défaut.** Dans `/admin`, *Carrière*, *Simulateur de salaire* : déposer l'export brut du
  sondage (`sondage_isis_alumni_complet.json`) ou un fichier `isis-hub-salaires` déjà retouché,
  relire les conseils, vérifier sur cet appareil (« Aperçu »), puis ouvrir.
- **Les réponses ne quittent jamais le serveur.** La page envoie le profil coché
  (`POST /api/salaires/estimate`) et reçoit des groupes déjà calculés (`internal/salaires`) :
  - un groupe n'est montré (médiane, effectif, case cochable) qu'à partir de **5 réponses**, ses
    quartiles qu'à partir de **10** (avec 5 réponses, médiane et quartiles donneraient 3 salaires) ;
  - une case ne se coche que si elle garde 5 réponses **à elle seule** avec le reste du profil :
    cocher deux postes ne peut pas isoler la seule personne du second ; le serveur revérifie chaque
    profil reçu et décoche la case d'un autre critère devenue trop rare (la page dit laquelle). Une
    case qu'on ne peut pas cocher dit pourquoi : « < 5 » (entre 1 et 4 réponses, cachées) ou « 0 »
    (aucune réponse), comme les groupes des panneaux ;
  - seulement des médianes, arrondies à 500 €, jamais la moyenne d'un groupe ; les parts
    d'avantages sous 5 réponses sont masquées ;
  - répartitions : les tranches sont masquées par blocs de tranches voisines (au moins 2 tranches et
    5 réponses), pour que le total ne trahisse aucune tranche ; si un quart des réponses ou plus
    devait l'être, la répartition entière est retenue. Une médiane ou des quartiles qui changeraient
    selon la tranche où tombe une réponse masquée sont retenus aussi (`guard`, tests exhaustifs
    `TestMaskBins` et `TestHiddenBins`). Reste connu : recouper deux profils voisins (« tous les postes
    sauf un ») ;
  - l'estimation vient d'un modèle appris sur toutes les réponses (régression ridge sur le
    logarithme du salaire, choisie en mettant chaque réponse de côté), sans le sexe.
- **À l'import, seules les tranches sont gardées** : expérience, poste, secteur, structure, lieu,
  sexe, fixe et total (milieu de la tranche du sondage), avantages. Jamais gardés : année de diplôme
  (seules la première et la dernière promo), années d'expérience exactes, anecdotes, statut de
  reconstitution, boîte à idées. Les catégories de moins de 5 réponses sont fusionnées (« Autre
  poste », « Autres régions et outre-mer »…), les réponses rangées par tranches (plus rien ne les
  relie à leur promo). Les conseils ne gardent que leur texte et ne sont montrés qu'une fois relus.
- **Rien sur les étudiants.** Session ouverte par un ticket CAS validé par l'université (cookie
  `hub_sal`, HttpOnly, 30 jours) qui ne connaît pas l'identifiant ; le profil demandé n'est ni gardé
  ni noté ; l'ouverture est comptée comme une visite (`page: "salaires"`).
- **Fichier gardé** (`salaires.json`) : format `isis-hub-salaires`, version 1, vérifié en entier.

```json
{
  "format": "isis-hub-salaires", "version": 1, "source": "…", "extracted": "2026-11-28",
  "promos": [2010, 2025], "grouped": 19,
  "dims": { "poste": ["Développeur / Ingénieur", "…", "Autre poste"], "secteur": ["…"], "structure": ["…"],
            "region": ["Occitanie", "Île-de-France", "International", "…"], "sexe": ["Homme", "Femme"] },
  "adv":  ["Tickets Resto", "Télétravail", "…"],
  "rows": [{ "id": "a1", "xp": 0, "poste": 0, "secteur": 1, "structure": 2, "region": 0, "sexe": 1,
             "base": 37500, "total": 38500, "adv": [0, 1] }],
  "tips": [{ "id": "t1", "t": "Négociez votre premier salaire.", "on": true }]
}
```

`xp` est l'indice de la tranche (`0-1 an`, `2-3 ans`, `4-5 ans`, `6-9 ans`, `10+ ans`) ; les autres
champs, l'indice de la catégorie dans `dims` ; `adv`, les indices dans `adv`. La carte reprend la
géométrie de la rubrique Stages. Code : `internal/salaires` (serveur), `web/js/salaires` (page).

## Mettre en ligne

### Avec un proxy inverse existant (production)

`./build` construit l'image pour **Linux x86 (amd64) et Linux ARM (arm64)** et l'envoie sur le
registre GitHub `ghcr.io/baudrysouvignet/isis-hub` ; arm64 est aussi l'image qui tourne sur un Mac
Apple Silicon. La compilation est croisée, sans émulation. Le script marche sur macOS et sur Linux ;
seul Docker est nécessaire (Go et Node, s'ils sont là, relancent les tests avant).

La première fois, se connecter au registre. Docker demande « Password » : coller un **jeton GitHub**
(github.com → Settings → Developer settings → Personal access tokens → Tokens (classic) → droits
`write:packages` et `read:packages`), pas le mot de passe GitHub ni un jeton Docker.

```bash
docker login ghcr.io -u baudrysouvignet
```

```bash
./build
```

Pour construire directement sur le VPS (ou sur le Mac), sans passer par le registre :

```bash
./build --local
```

Sur le serveur, copier `compose.prod.yaml` et `.env.example.prod` (renommé en `.env`, à remplir),
puis :

```bash
docker compose -f compose.prod.yaml pull && docker compose -f compose.prod.yaml up -d
```

Aucun port n'est publié : le conteneur `isis-hub` est sur le réseau externe `proxy-network`. Le proxy
doit envoyer le domaine vers `isis-hub:8080`, **laisser passer les WebSockets** (chemin `/wisp/`) et
ajouter `X-Forwarded-For`. Si le paquet GHCR est privé, faire aussi `docker login ghcr.io` sur le
serveur (ou rendre le paquet public dans GitHub).

### Seul, avec Caddy pour le HTTPS

```bash
cp .env.example .env    # puis mettre le domaine et ADMIN_USERS dans .env
```

```bash
docker compose up -d --build
```

### Essai local « comme en production »

`compose.test.yaml` lance la même image que la production (construite ici, tests compris), avec le
même verrouillage (lecture seule, aucun privilège, utilisateur non-root), sur
**http://localhost:8090** et avec le **vrai CAS** de l'université. Rien n'est partagé avec la
production : autre adresse, autre volume, autre secret.

```bash
cp .env.test.example .env.test
```

Remplir `.env.test` (`ADMIN_USERS`, un `VAULT_PEPPER` propre à l'essai), puis :

```bash
docker compose -f compose.test.yaml up -d --build
```

```bash
docker compose -f compose.test.yaml logs
```

Ouvrir http://localhost:8090 (pas 127.0.0.1), se connecter, puis `/admin`. Pour tout effacer :
`docker compose -f compose.test.yaml down -v`.

### Après la mise en ligne

```bash
go run ./cmd/isis-hub verify https://hub.exemple.fr/
```

Variables : `PUBLIC_ORIGIN` (origine publique en https, seule page autorisée à utiliser le relais et
l'API ; **obligatoire**), `ADMIN_USERS`, `VAULT_PEPPER` (secret du coffre, **obligatoire**, 32
caractères au moins : généré une fois avec `openssl rand -base64 48`, jamais changé, jamais dans le
dossier de données), `VAULT_MAX_BYTES` (volume total des sauvegardes, 2 Gio), `TRUST_PROXY=1`
derrière un proxy, `MAX_CONNS_PER_IP` (96 : tout un campus peut sortir par une adresse),
`MAX_CONNS` (2000), `MAX_STREAMS` (16 connexions par WebSocket). `CAS_URL` ne sert qu'aux tests
(faux CAS) ; `DEV=1` lève les deux obligations sur un poste de développement.

Derrière un proxy inverse (Nginx Proxy Manager, Caddy…), couper son journal d'accès pour ce site
(`access_log off;`) : sinon il relierait adresse IP, heure et adresse de chaque requête, ce que le
serveur du Hub, lui, ne garde jamais.

Toutes les connexions arrivent à l'université depuis l'adresse IP du serveur, et un formulaire de
mot de passe hors du domaine universitaire ressemble à de l'hameçonnage : **prévenir la DSI avant
d'ouvrir le site à d'autres étudiants.**

## Développer

```bash
DEV=1 go run ./cmd/isis-hub
```

Puis ouvrir http://localhost:8080. `DEV=1` permet de démarrer sans `VAULT_PEPPER` ni
`PUBLIC_ORIGIN` ; sans lui, le serveur refuse de démarrer s'il manque l'un des deux. Les fichiers de `web/` sont intégrés au binaire : relancer après
une modification. Aucune étape de construction côté page (modules ES servis tels quels).

```bash
go test -race ./...
```

```bash
npm test
```

Trois familles de tests gardent la page et le serveur entiers d'une version à l'autre :
`test/wiring.test.js` (chaque import sert, chaque sélecteur a son élément, chaque attribut d'une page
est lu, chaque écran de version mène quelque part), `cmd/isis-hub/routes_test.go` (toutes les routes
du serveur assemblé, sans compte, étudiant, administrateur) et `cmd/isis-hub/identity_test.go` (après
un parcours complet, aucun identifiant, nom, adresse, ticket ni clé dans le dossier de données).

Les tests comparent les filtres à la sortie du projet de référence « Calendriers ISIS », enregistrée
dans `test/fixtures/calendars/expected.json` (séances) et `internal/calendar/testdata/reference.json`
(empreinte de chaque fichier .ics) sur ses propres instantanés ADE.

## Organisation

```
cmd/isis-hub/       le binaire : serveur, `manifest`, `verify`, `healthcheck`
internal/wisp/      relais aveugle (WebSocket RFC 6455 + Wisp v1, sans dépendance)
internal/site/      fichiers intégrés, en-têtes de sécurité, empreintes
internal/feedback/  retours « Une idée ? », raccourcis, répartition des classes, maquettes de notes,
                    sauvegarde anonyme (vault.go), fréquentation, administration (CAS)
internal/calendar/  calendriers filtrés par groupe, langue, parcours (abonnement des agendas)
internal/crous/     menu du midi du Resto U' de Castres (Croustillant, secours CROUS), relu toutes les 15 min
internal/stages/    Insertion pro : fichier des stages déposé, sessions (ticket CAS, sans identifiant), recherche sans
                    e-mail ; offres d'Alumni : la dernière offre vue (globale) et les villes situées (données publiques)
internal/salaires/  simulateur de salaire : import du sondage réduit aux tranches, calculs et seuils de discrétion, sessions
internal/cas/       validation d'un ticket CAS par l'université, compte étudiant ou non
web/data/           classes.json : ressources ADE et règles de filtrage, lues par la page et le serveur
web/                la page (servie telle quelle)
  js/net/           moteur TLS, cookies et redirections, coffre de session chiffré
  js/portals/       CAS, ADE, Moodle, messagerie, correspondance des cours, nettoyage des mails
  js/ui/            écrans et tuiles
  js/preview/       lecture des fichiers Word, Excel, PowerPoint, CSV et carnets (sans bibliothèque)
  js/stages/        Insertion pro : offres de l'école (lues sur Alumni), stages des anciens (carte, recherche, fiches)
  js/salaires/      simulateur de salaire (page, carte, graphiques ; les calculs sont faits par le serveur)
  js/admin*.js      administration : cadre et rubriques, vue d'ensemble, retours, carrière (éditeur), notes
  assets/           styles (hub.css = maquette, intacte), police, icônes
  vendor/libcurl/   libcurl.js 0.7.5 (curl + mbedTLS en WebAssembly, LGPL-3.0)
deploy/Caddyfile    frontal HTTPS (compose.yaml)
build               construit et envoie l'image sur ghcr.io
compose.prod.yaml   production derrière un proxy inverse (réseau proxy-network)
test/               tests de la page (Node)
poc/                ancienne preuve de concept, pour mémoire
```

## Changer d'année

Dans `/admin`, onglet *Emplois du temps* : projet ADE de l'année (10 pour 2026-2027), période des
abonnements d'agenda, ressources de chaque classe et codes de matières de chaque parcours (d'après les
maquettes de l'année). `web/data/classes.json` n'est que la répartition par défaut. Pour retrouver
les ressources : ouvrir ADE, déplier *Trainees > ISIS >
ISIS-FIA-ANNEE1-2-3* et lire l'identifiant des lignes dans l'inspecteur
(`id="Direct Planning Tree_3612"` → `3612`).

## Licence

Code publié **en consultation seulement**, pour la transparence : tu peux le lire, le télécharger
et l'exécuter chez toi pour vérifier ce qu'il fait. Toute réutilisation, modification,
redistribution, mise en ligne ou utilisation commerciale est interdite sans accord écrit de
l'auteur. Détails dans [LICENSE](LICENSE). Les composants tiers (libcurl.js, golang.org/x/text,
police Inter) gardent leur propre licence.
