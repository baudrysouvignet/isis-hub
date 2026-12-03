# ISIS Hub

Emploi du temps ADE (FIE1 à FIE5, FIA3 à FIA5), mails et cours Moodle d'ISIS sur une seule page, sur ordinateur comme sur
téléphone. Tout est lu **en direct sur les portails de l'université**, et le serveur ne peut rien lire
de ce qui transite par lui. Le serveur conserve seulement : les retours que les étudiants
choisissent d'envoyer depuis « Une idée ? » (seule donnée qui peut être reliée à quelqu'un, et
seulement sans « Envoyer anonymement »), une sauvegarde chiffrée et anonyme de ce qu'ils créent dans
le Hub, et des compteurs de fréquentation anonymes. Le TCG (réservé aux étudiants) garde davantage,
et le dit dans l'écran Transparence. La rubrique Stages et le simulateur de salaire ne gardent rien
sur qui les consulte : seulement les fichiers déposés par l'administration, et leurs ouvertures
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
| l'adresse IP du visiteur, le portail contacté, l'heure, le volume | mot de passe, cookies, mails, cours, emploi du temps | se faire passer pour un portail (la page vérifie le certificat), joindre autre chose que les 5 portails (liste compilée dans le binaire), garder une trace (aucun journal) |

Les autres verrous :

- **Politique de sécurité stricte** (en-tête HTTP) : la page ne charge que ses propres fichiers, ne
  se connecte qu'à elle-même, n'exécute ni code en ligne ni `eval`, et ne peut pas être affichée dans
  un cadre. Trusted Types activé.
- **Double liste de destinations** : le client de la page refuse tout hôte hors des 5 portails ; le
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
- **Presque rien côté serveur** : ni compte, ni base de données, ni journal. Seuls les retours
  « Une idée ? » sont gardés (fichier `feedback.json` du volume `/data`), sans adresse IP ; l'auteur
  est celui que la page déclare (non vérifié) ou anonyme. « Mes propositions » marche sans compte :
  la page garde un jeton secret, le serveur n'en conserve que l'empreinte. Le conteneur tourne en lecture
  seule, sans privilège, dans une image `scratch` qui ne contient que le binaire (8 Mo).

Le prix de cette architecture : le mot de passe se tape dans ISIS Hub et non sur la page du CAS. Il
ne part que dans la requête chiffrée adressée à `auth.univ-jfc.fr`, mais il faut faire confiance au
code servi. D'où les moyens de vérification ci-dessous.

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
  ses options à la première visite, modifiable depuis le compte. Sans connexion, l'emploi du temps
  reste disponible.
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
- **Emploi du temps** : vue jour heure par heure (la salle en premier), vue semaine, plein écran
  (toujours en vue semaine), navigation sans limite, séance en cours et ligne « maintenant », semaines
  sans cours, glisser sur téléphone, abonnement iCal (Apple, Google, Outlook). Les flèches avancent
  d'autant de jours qu'il y en a d'affichés (1, 2 ou 3). Toute séance peut être **marquée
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
  examen, étiquettes et règles de mails, notes de cours, « déjà vu ») : retrouvées sur tous les appareils.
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
  sinon le prochain).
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
  étudiant connecté, un **jeton du jour** : HMAC du jour avec une clé tirée (HKDF) de sa sauvegarde
  chiffrée, que le serveur ne connaît pas. Même compte → même jeton toute la journée sur tous ses
  appareils, donc compté une fois ; d'un jour à l'autre, aucun lien ; impossible d'en déduire la
  personne ou sa sauvegarde. Le serveur ne garde que des compteurs par jour, jamais croisés entre
  eux (`stats.json`), et oublie les jetons au changement de jour. Ni identifiant ni adresse IP.
  Comptage par compte depuis le 18 novembre 2026 ; avant, seulement les appareils et ouvertures.
- **Fréquentation par rubrique et parcours** (depuis la 3.1.0) : à l'ouverture de Stages, du
  simulateur de salaire, du TCG, des notes ou des mails en grand, la page envoie `/api/ping` avec
  `page` et le même jeton du jour, une fois par chargement. Le serveur compte les ouvertures et les
  comptes distincts de chaque rubrique et, pour chaque jeton du jour, retient les rubriques ouvertes
  ce jour-là (quelques bits) : il en tire le nombre de comptes par combinaison (« hub+stages+salaires
  : 12 »). La *Vue d'ensemble* en déduit les parcours du jour (Hub → Stages → simulateur, Hub → TCG…).
  Jetons et rubriques sont oubliés au changement de jour ; il ne reste que des totaux, jamais
  croisés avec la classe ou l'appareil, et rien de ce qui est consulté.
- **Plein écran** de l'emploi du temps : toujours en vue semaine, sans le choix Jours / Semaine.

### Administration

`/admin` **n'existe que pour les identifiants de `ADMIN_USERS`** (ex. `bsouvign`) : pour tous les
autres, l'adresse renvoie à l'accueil. Pas de mot de passe propre à ISIS Hub. Un administrateur
connecté au Hub a l'entrée « Accéder à l'administration » dans le menu de son compte, une fois qu'il
a ouvert l'administration sur cet appareil (la page s'en souvient localement ; elle ne connaît pas la
liste `ADMIN_USERS` et ne demande rien au serveur). La première fois : `/admin`.

Cinq rubriques (barre de gauche, barre du bas sur téléphone), avec une pastille « à traiter » :

- **Vue d'ensemble** : étudiants (ou ouvertures) par jour, aujourd'hui, pic, part sans connexion ;
  chaque rubrique avec sa courbe et son évolution ; les **parcours** (parmi les étudiants venus sur
  le Hub, combien ont ouvert Stages, puis le simulateur ; le TCG, les notes, les mails) et les
  rubriques ouvertes ensemble ; qui vient (classe, appareil, application, jour de la semaine). Un
  jour touché sur la courbe montre ses propres parcours et répartitions.
- **Retours des étudiants** : filtres par statut, recherche, réponse visible dans « Mes propositions »,
  note interne, suppression.
- **Contenu du Hub** : raccourcis (ordre, ajout, retrait), ambiance de saison, répartition des
  emplois du temps, maquettes de notes.
- **Carrière** : Stages et simulateur de salaire. Pour chacun, le fichier déposé (remplacer,
  télécharger le JSON gardé, supprimer), l'ouverture aux étudiants, l'aperçu sur cet appareil, et un
  **éditeur des lignes importées** : fiches de stage incomplètes (ville, missions, dates, maître de
  stage), réponses du sondage à vérifier, conseils à relire. Rien ne part avant « Publier », et le
  serveur revérifie alors le fichier entier.
- **TCG** : la console du jeu (lancement, vagues, validation, signalements).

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
  l'enregistrement (même format qu'avant) ; un semestre sans dates garde son code pour toute l'année ;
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
dernier volet ouvert. Une structure qui recrute le dit sur sa carte et sur sa fiche (« Recrute en ce
moment »), une offre dit ce qu'ISIS sait déjà de la structure (stages faits là, ou dans la ville).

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
ouverte depuis un bouton à gauche de la barre des raccourcis ou par `#salaires` ; « Hub », l'onglet Hub ou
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
    profil reçu et décoche la case d'un autre critère devenue trop rare (la page dit laquelle) ;
  - seulement des médianes, arrondies à 500 €, jamais la moyenne d'un groupe ; les répartitions et
    parts d'avantages sous 5 réponses sont masquées ;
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

## TCG de la promo

Jeu de cartes à collectionner dont **toutes les cartes viennent des étudiants**. Il faut être
connecté au Hub pour y jouer : chaque étudiant a un seul compte de jeu.

**Réservé aux étudiants.** Un compte est étudiant si son adresse est `…@etud.univ-jfc.fr`. Le Hub la
lit dans la messagerie, et un compte du personnel ne voit rien du jeu : ni lien, ni entrée de menu,
ni lien `#tcg` ; il a accès au reste du Hub. Le serveur vérifie de son côté à l'entrée dans le jeu
(`StudentOnly`) : l'université fait foi si le CAS publie l'adresse ou l'affiliation du compte,
sinon c'est l'adresse lue par la page qui compte. Les identifiants de `ADMIN_USERS` gardent leur
accès. Pour la même raison, seules des adresses étudiantes peuvent être indiquées sur une photo :
c'est dans le jeu que la personne donne son accord.

1. **Lancement depuis `/admin`, onglet *Cartes TCG*** : programmer la vague 1 (dates des
   propositions, du jury de lancement et de la sortie ; 10 propositions par jour par défaut pour
   cette vague, puis le réglage de la saison, 3), puis cocher « TCG visible des étudiants ». Le
   lien **TCG** de l'en-tête (à droite, « Autre appli d'ISIS ») apparaît alors avec « bientôt », et
   la page d'attente affiche le compte à rebours jusqu'à la date de sortie de la vague 1. On
   revient au Hub par l'onglet *Hub* de la bascule. Passé « propositions jusqu'au », l'atelier
   ferme : plus de bouton « Proposer une carte » ni de formulaire, seulement le suivi de ses
   cartes, et le serveur refuse toute carte envoyée après la date. Les propositions rouvrent avec
   la vague suivante.
2. **Propositions** : photo recadrée et compressée **dans la page** (960 × 720 et vignette 320 × 240,
   WebP sinon JPEG, métadonnées retirées), titre de 28 caractères, deux phrases, catégorie, deux
   engagements sur la photo. Le serveur revérifie tout (nature et dimensions de l'image, EXIF retiré).
   Suivi sans spoiler (« Mes cartes envoyées ») : le serveur ne renvoie à l'auteur que le titre et
   l'avancement de chaque carte (validation, accords « 2 / 3 » sans dire qui, jury, en jeu), la
   vignette affichée floutée, et pour une carte bloquée le motif et le message ; jamais la
   description, la rareté ni le nombre de tirages. « Relancer » prépare un message pour les
   personnes indiquées (partage du téléphone, sinon copié).
   Quota du jour **par compte** (tous appareils) : le serveur compte les envois de la journée sous
   l'empreinte de l'identifiant ; ni le retrait d'une carte en attente ni « Quitter le TCG » ne
   rendent de proposition le même jour, et ce compteur est oublié le lendemain. Seule exception :
   retirer une carte **bloquée** par la modération rend une proposition le jour même (le compteur
   baisse d'un, sans passer sous 0).
3. **Modération** (onglet *Cartes TCG*) : on valide par défaut (touche V), on bloque (touche B) avec
   un motif et un message bienveillant visible par l'auteur ; points à vérifier repérés
   automatiquement ; correction du texte ; suspension des propositions d'un joueur. **Mode file**
   (bouton « Mode file » ou touche F) : une carte à la fois en plein écran (grande carte, texte,
   signaux repérés, personnes indiquées par l'auteur, modifiables), gros boutons Valider / Bloquer
   (motif en un geste, touches 1 à 7), passage seul à la suivante, compteur restant et « Annuler »
   de la dernière décision (touche Z : la carte revient à valider, tant qu'aucun mail d'accord n'est
   parti et que le jury ne l'a pas classée).
   **Deck** (depuis la 3.1.3) : toutes les cartes imprimées, par vague et numéro, avec une recherche
   (titre, auteur, numéro), en jeu ou retirées. **Retirer du jeu** masque la carte pour tout le monde,
   même chez celles et ceux qui l'ont déjà tirée : collections, décompte de la vague, « Je cherche »,
   échanges (refusée sur la table, même déjà posée) et tirage. Les exemplaires restent enregistrés :
   « Remettre en jeu » les rend à leurs propriétaires, tant que la photo n'est pas effacée (30 jours).
   **Accord retiré** : quand une personne sur la photo refuse ou retire son accord, même pour une
   carte déjà en jeu et tirée, la carte est retirée (ou bloquée) aussitôt et un bandeau prévient
   l'administration en haut de la console (exemplaires tirés, joueurs qui l'avaient), jusqu'à « Vu ».
4. **Jury** : pendant ses dates, une série de « Tu préfères ? » par jour (5 cartes validées, 7 duels
   au plus, auteurs masqués, jamais les siennes ; 7 séries au plus). Une série envoyée est close :
   le serveur ne renvoie plus ses cartes ni l'ordre choisi, et refuse de la reclasser. **Aperçu de l'impression** : cartes classées par le jury, rareté
   prévue (les plus attendues deviennent les plus rares), rareté forçable carte par carte.
5. **Sortie** : à la date prévue la vague s'imprime seule (ou « Imprimer maintenant ») ; sans carte
   validée, la sortie est repoussée d'un jour. Avec « Une vague chaque semaine », la vague suivante
   est programmée aussitôt.
6. **Jeu** : deux boosters de 4 cartes par cycle de 24 h : le premier quand on veut, le second 3 h
   après, et le cycle suivant 24 h après le premier booster du précédent (un second booster pas
   ouvert à temps ne se garde pas) : 8 cartes par jour. Exemplaires numérotés : Rare 25, Épique 10,
   Légendaire 3, Unique 1 (réglables, saison et vague) ; ils sont répartis sur 14 jours après la
   sortie au lieu de partir le premier jour. Le rythme compte les boosters attendus par jour : le
   plus grand de la moyenne des 7 derniers jours, des boosters du jour et de 1,5 par joueur venu ces
   7 jours (plus les boosters bonus valables) ; ce plancher évite, le jour du lancement, que les
   premiers à ouvrir raflent les cartes numérotées. Collection, « Je cherche », signalements,
   échanges en face à face (QR code ou code à 4 caractères, table en direct, échange atomique côté
   serveur).
   **Répliques** : quand tous les exemplaires numérotés d'une carte sont tirés, elle sort encore en
   « Réplique », au même rythme moyen que ses vrais exemplaires (Run ÷ (boosters par jour × 14)) : même
   carte et même photo, finition mate (cadre désaturé et immobile, liseré pointillé, onde au lieu de
   l'holographie), étiquette « Réplique », sans numéro. Une réplique compte pour compléter la collection mais
   est rangé à part (`Player.Replicas`, jamais dans `Owned`) : aucun échange, double ni correspondance
   ne peut le voir.
7. **Meilleurs créateurs** : podium des 3 premiers et place de chacun (accueil du jeu, page
   d'attente). Score calculé par le serveur (`internal/tcg/leaderboard.go`) et jamais envoyé : une
   carte vaut selon sa rareté (commune 1, rare 5, épique 9, légendaire 15, unique 25) : celle de son
   impression, et avant l'impression celle que lui donne l'aperçu de la prochaine vague (le calcul de
   l'impression, d'après le jury), dès 2 classements au jury ; avant, ou si elle n'est pas retenue,
   1. Une carte commune ou non retenue que le jury de sa vague place dans son dernier quart (au
   moins 3 classements, score négatif) vaut −1. Cartes bloquées, retirées, refusées par une personne
   sur la photo et propositions en attente : 0. Même score, même place (ex æquo sur la même marche).
   La page dit ce qui compte et à quel point (jauges), sans chiffre, pour ne rien dévoiler de la
   rareté. L'administration voit le détail des scores (onglet « Détail des scores » du TCG).
   Équilibrage simulé : `TCG_SIM=1 go test ./internal/tcg/ -run TestScoreSimulation -v`.
8. **Récompenses de lancement** (`internal/tcg/rewards.go`) : chaque soir du jury de la vague 1 où
   la promo a voté, à minuit, le **podium du jour** compte : les points gagnés dans la journée (score
   à minuit moins score à la minuit d'avant, reconstitués d'après la date de validation de chaque
   carte et la date des séries du jury) ; chaque journée repart de zéro. 1er → booster bonus de 5
   cartes, 2e → 4, 3e → 3, du 4e au 13e → 1, ex æquo compris ; chaque participant (une carte validée
   ou une série du jury) reçoit 2 cartes. Les 3 meilleurs soirs d'un joueur comptent. Attribués
   d'eux-mêmes à la sortie de la vague 1, valables 24 h, au même taux de tirage que les boosters du
   jour, et comptés d'avance dans le rythme des cartes numérotées. Pendant le jury, les joueurs voient
   le podium du jour à côté du classement global, et ce qu'ils ont gagné à ce jour ; l'administration
   voit le tableau complet. Équilibrage simulé avec le vrai code :
   `TCG_SIM=1 go test ./internal/tcg/ -run 'TestLaunchSimulation|TestDailyPodiumSimulation' -v`.
   Avant le lancement, l'administration peut **essayer une ouverture** (booster du jour ou bonus,
   avec une réplique) depuis la page d'attente : raretés inventées, rien n'est enregistré.
   Rythme des raretés simulé (110 boosters par jour) : `TCG_SIM=1 go test ./internal/tcg/ -run TestDropRates -v`.
   **Podium « Depuis le début »** (3.1.3, `internal/tcg/top.go`) : une seule fois, à l'installation de
   la version (jeu en cours), les trois premiers du classement des créateurs depuis le début reçoivent
   un booster bonus avec **une épique garantie** : 5 cartes pour le 1er, 4 pour le 2e, 3 pour le 3e
   (ex æquo : même booster), valable 7 jours. Les autres cartes se tirent au taux habituel, de toute
   rareté ; l'épique est un exemplaire numéroté libre, de préférence d'une carte que le joueur n'a
   pas, sinon une réplique d'épique. La date du don (`topAt`) empêche de le refaire. Simulation
   (`TCG_SIM=1 go test ./internal/tcg/ -run TestTopPodiumSimulation -v`, 90 joueurs, 30 tirages) :
   le podium passe de 2 à 3 épiques en moyenne au jour 20, les autres joueurs ne perdent rien de
   mesurable (−0,04 épique), et les 3 épiques garanties prennent moins de 2 % du stock d'épiques.
   **Calendrier de l'Avent** (3.2.0, `internal/tcg/advent.go`) : du 1er au 24 décembre, une fenêtre
   par jour à minuit (heure de Paris), sur l'accueil du jeu, en plus des boosters du jour. Le même
   calendrier pour tous, écrit dans le code : 1 carte la plupart des jours, 2 cartes les 2, 7, 12, 16
   et 21, un booster de 4 cartes les 9 et 18, deux boosters le 24 (42 cartes sur le mois). Chaque
   tirage se fait au taux d'un booster (`draw`), et le contenu ne se découvre qu'en ouvrant (sauf le
   24). Une fenêtre ratée s'ouvre encore 2 jours (`adventGrace`). Seul le serveur l'active
   (`Game.Advent`) ; le joueur ne garde que ses fenêtres ouvertes (`advent`), l'administration voit
   combien de joueurs ont ouvert chaque fenêtre. Le rythme des cartes numérotées compte d'avance les
   cartes du jour (× 1,3 par joueur actif). Simulation
   (`TCG_SIM=1 go test ./internal/tcg/ -run TestAdventSimulation -v`, 90 joueurs, 20 tirages) :
   stock numéroté tiré à J7 34,0 % et à J14 92,1 % (33,9 % et 91,1 % sans calendrier) ; sans ce
   réglage, 40,7 % dès J7. Cartes du calendrier sur le mois : 42 pour qui vient presque tous les
   jours, 40,3 pour qui vient souvent, 27,5 pour qui vient de temps en temps.
9. **Vidéo et musique** (`internal/tcg/media.go`), seulement pour les vagues où l'administration
   les ouvre : une **vidéo de 2 s** à la place de la photo (découpée et recadrée dans la page,
   640 × 480, 800 kbit/s, MP4 ou WebM, **sans son** ; environ 170 Ko, la photo de la carte est sa
   première image) et une **musique** choisie dans une bibliothèque que l'administration remplit
   elle-même (morceaux libres de droits : jamais envoyés par les joueurs). La vidéo se joue sans son
   sur les grandes cartes ; la musique seulement si l'on appuie sur lecture.

**Ce que le serveur garde** (`tcg.json` du volume `/data`, droits 600, copie quotidienne dans
`tcg-backups/`, 14 jours) : pseudo, collection, propositions, votes, signalements et échanges de
chaque joueur, rattachés à une **empreinte** de l'identifiant universitaire (HMAC avec un secret tiré
de `VAULT_PEPPER`) ; l'identifiant n'est jamais écrit. Sessions de jeu : cookie HttpOnly limité à
`/api/tcg/`, seul son hachage est gardé. Un `tcg.json` abîmé est mis de côté et la dernière copie
reprise ; sans copie, le serveur refuse de démarrer plutôt que d'écraser le jeu. « Quitter le TCG »
(Transparence) efface les données de jeu de l'étudiant.

**Statistiques** (`/admin` → *Cartes TCG* → *Statistiques*) : joueurs inscrits et venus (aujourd'hui,
7 et 30 jours), jurés et séries classées, boosters ouverts, échanges, créateurs ; une courbe sur 30
jours (venus, boosters, séries, propositions, inscriptions, échanges) et un tableau par vague
(cartes, jurés, séries, boosters ouverts pendant la vague, exemplaires tirés, répliques, découvertes,
collectionneurs). Pour cela, le serveur ne garde que des **compteurs par jour** (400 jours) et un
compteur de boosters par vague : aucun pseudo, rien qui dise qui est venu ou a voté.

**Captures d'écran** (`web/js/tcg/shield.js`) : aucun site ne peut empêcher la capture d'écran d'un
téléphone, ni dans le navigateur ni installé sur l'écran d'accueil (seule une appli Android native
le peut). Le jeu fait le reste : cartes floutées dès que la page n'est plus au premier plan (aperçu
des applis, volet d'Android et sa tuile « Capture », outil Capture de Windows), dès que les touches
des raccourcis de capture sont enfoncées sur ordinateur (⌘ ⇧ 3/4/5, ⊞ ⇧ S, Ctrl ⇧) et après
Impr. écran ; pas d'« Enregistrer l'image » ni d'impression. Partout où une carte s'affiche
(collection, « Mes apparitions », jury, ouverture d'un booster). Rien n'est envoyé au serveur.

### Images : Cloudflare R2

Sans configuration, les photos sont gardées dans `DATA_DIR/tcg-img`. Pour les mettre dans R2
(10 Go gratuits ; une carte pèse environ 60 à 120 Ko, photo et vignette comprises, soit plus de
80 000 cartes) :

1. Tableau de bord Cloudflare → **R2 Object Storage** → *Create bucket* (ex. `isis-hub-tcg`), en
   laissant l'accès public **désactivé** : c'est le serveur qui lit et sert les images.
2. **Account ID** : sur la page d'accueil de R2, colonne de droite (« Account ID »), 32 caractères.
3. *Manage R2 API Tokens* → *Create API token* → droits **Object Read & Write**, limité à ce seau.
   Cloudflare affiche une seule fois l'**Access Key ID** et le **Secret Access Key**.
4. Dans le `.env` du serveur : `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`,
   `R2_SECRET_ACCESS_KEY` (ne jamais les mettre dans le dépôt). Vérifier, puis redémarrer :

```bash
docker compose -f compose.prod.yaml run --rm isis-hub r2check
```

La ligne de démarrage du serveur indique `images du TCG : r2` (ou `local`).

### Tester le TCG en local

**Données de démo (essai local `compose.test.yaml` seulement, jamais en production)** : 24 joueurs
fictifs (identifiants `demo-NN`, qu'aucune connexion universitaire n'ouvre), 48 cartes avec des
photos générées (40 validées, 6 à valider pour le mode file, 2 bloquées), le jury de la vague 1
ouvert depuis 3 soirs (podiums et récompenses de lancement visibles) et des exemplaires réduits
(Rare 2, Épique 1, Légendaire 1) pour voir vite des répliques une fois la vague imprimée
(`internal/tcg/demo_test.go`, compilé seulement par `go test`). Le générateur refuse un jeu déjà
lancé, un jeu de plus de 30 joueurs, ou un second passage. Serveur de test arrêté :

```bash
docker compose -f compose.test.yaml stop
CGO_ENABLED=0 GOOS=linux GOARCH=$(docker image inspect isis-hub:test --format '{{.Architecture}}') go test -c -o tcgdemo.test ./internal/tcg/
docker run --rm --user 65532:65532 -v isis-hub-test_isis-hub-test-data:/data -v "$PWD/tcgdemo.test:/tcgdemo.test:ro" --env-file .env.test -e TCG_DEMO_DIR=/data --entrypoint /tcgdemo.test isis-hub:test -test.run '^TestDemoSeed$' -test.v
rm tcgdemo.test && docker compose -f compose.test.yaml start
```

Pour tout recommencer : `docker compose -f compose.test.yaml down -v` (efface les données de test).

Faux CAS (accepte tout ticket `ST-<identifiant>-…`, jamais en production) et serveur de
développement. Dans la page, le jeu se rejoint avec un vrai ticket CAS ; en local, rejoindre depuis
la console du navigateur : `fetch('api/tcg/join', {method: 'POST', headers: {'Content-Type':
'application/json', 'X-Hub-TCG': '1'}, body: JSON.stringify({ticket: 'ST-lmartin-123456789', pseudo:
'Léa M.'})})`, et ouvrir l'administration avec `api/admin/cas` et le ticket `ST-bsouvign-123456789`.

```bash
python3 -I test/fakecas.py   # écoute 127.0.0.1:8098, développement seulement
```

```bash
CAS_URL=http://127.0.0.1:8098 ADMIN_USERS=bsouvign DATA_DIR=/tmp/hub-tcg go run ./cmd/isis-hub
```

Pour tester R2 avant la production, mettre les quatre variables `R2_*` d'un seau de test dans
l'environnement et lancer `go run ./cmd/isis-hub r2check`. Les tests automatiques déroulent tout le
parcours par l'API (lancement depuis l'administration, propositions avec et sans photo, modération,
jury, impression à la date, boosters, signalement, échange, redémarrage et sauvegardes) :

```bash
go test ./internal/tcg/
```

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

Remplir `.env.test` (`ADMIN_USERS`, un `VAULT_PEPPER` propre à l'essai, `R2_*` facultatifs), puis :

```bash
docker compose -f compose.test.yaml up -d --build
```

```bash
docker compose -f compose.test.yaml logs
```

La ligne de démarrage dit `images du TCG : r2` ou `local`. Ouvrir http://localhost:8090 (pas
127.0.0.1), se connecter, puis `/admin` → *Cartes TCG*. Pour tout effacer :
`docker compose -f compose.test.yaml down -v`.

### Mettre le TCG en production (2.0.0)

Rien n'apparaît aux étudiants tant que le TCG n'est pas rendu visible dans l'administration : la
mise en ligne peut se faire à tout moment.

1. **Sauvegarder le volume** sur le serveur (avant toute mise à jour) :
   `docker run --rm --volumes-from isis-hub -v "$PWD":/b alpine tar czf /b/isis-hub-data-$(date +%F).tgz -C /data .`
2. **`.env` du serveur** : ajouter `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`,
   `R2_SECRET_ACCESS_KEY`. **Ne jamais changer `VAULT_PEPPER`** : les sauvegardes des étudiants et
   les comptes du TCG en dépendent.
3. **Construire et envoyer l'image** (sur ta machine) : `./build` (les tests tournent pendant la
   construction ; une image ne sort que s'ils passent).
4. **Sur le serveur** : `docker compose -f compose.prod.yaml run --rm isis-hub r2check`, puis
   `docker compose -f compose.prod.yaml pull && docker compose -f compose.prod.yaml up -d`.
   À l'arrêt de l'ancien conteneur, tout est écrit sur le disque avant qu'il ne s'arrête.
5. **Vérifier** : `go run ./cmd/isis-hub verify https://<domaine>/`. Dans `/admin` (reconnexion
   nécessaire : les sessions d'administration ne survivent pas à un redémarrage), onglet *Cartes
   TCG* : « Photos · Cloudflare R2 ».
6. **Lancer** : programmer la vague 1 (dates, 10 propositions par jour), puis « TCG visible des
   étudiants ». L'écran de la version 2.0.0 attend ce moment pour s'afficher aux étudiants.

### Déménager le TCG sur son propre site (préparation)

Le jeu partira sur un site à lui. Rien n'y est chiffré en bloc, mais rien n'y dit qui joue : un
compte est rangé sous l'empreinte de l'identifiant et, quand la page du Hub l'a lue dans la
messagerie, sous celle de l'adresse étudiante (`internal/tcg/move.go`). Le nouveau site retrouvera
donc un compte par cette adresse, ou par un **code de récupération** (125 bits tirés au hasard),
créé après validation par le CAS. Le serveur garde son empreinte (pour le reconnaître) et une copie
chiffrée avec la clé du jeu : le joueur le revoit quand il veut (menu de l'avatar › *Sécurité* ›
*Code de récupération TCG*, toujours après un ticket CAS neuf), et rien ne vient du mot de passe. Sur le
nouveau site, « Souhaitez-vous lier un compte existant ? » prendra ce code, puis le joueur y choisira
un identifiant et un mot de passe. L'onglet *Cartes TCG* de l'administration compte les comptes retrouvables (des totaux, jamais
qui) et choisit la phase :

| Phase | Ce qui se passe |
|---|---|
| Préparation | Rien pour les joueurs ; l'administrateur voit l'encart, pour l'essayer. |
| Annonce | Chacun voit la date. À sa connexion (Hub ou jeu), un code lui est créé et montré, et la page lui redemande de le garder tant qu'il ne l'a pas confirmé. Le jeu continue. |
| Migration | Lecture seule : plus de boosters, d'échanges, de propositions, de votes ni de nouveaux joueurs, l'administration non plus, aucune vague imprimée ni image effacée. C'est le moment de l'export. |
| Déménagé | Toujours figé ; l'encart envoie vers le nouveau site. |

Revenir à une phase précédente remet le jeu en marche : la bascule reste réversible.

```bash
docker compose -f compose.prod.yaml exec -T isis-hub /isis-hub tcg-export - > isis-tcg.tar.gz
docker compose -f compose.prod.yaml exec -T isis-hub /isis-hub tcg-verify - < isis-tcg.tar.gz
docker compose -f compose.prod.yaml exec isis-hub /isis-hub tcg-key
```

- `tcg-export` : `tcg.json` octet pour octet, les sauvegardes du jour et les images rangées en local
  (avec R2, elles restent dans le seau), puis un manifeste : taille et SHA-256 de chaque fichier,
  joueurs, cartes, exemplaires. Rien n'est écrasé.
- `tcg-verify` : relit l'archive sans rien écrire, recompte le jeu et contrôle la clé (`TCG_KEY`,
  sinon celle de `VAULT_PEPPER`). Une archive tronquée, modifiée ou incomplète est refusée.
- `tcg-key` : la clé du jeu (64 caractères), pour `TCG_KEY` du nouveau site. Elle n'est **jamais**
  dans l'archive : seule, l'archive ne permet pas d'essayer des identifiants. Le poivre, lui, ne
  quitte pas le Hub.

L'import (`tcg.Import`, pour le nouveau site) relit tout avant d'écrire, refuse une autre clé et
n'écrase jamais un jeu existant.

### Après la mise en ligne

```bash
go run ./cmd/isis-hub verify https://hub.exemple.fr/
```

Variables : `PUBLIC_ORIGIN` (origine publique, seule page autorisée à utiliser le relais et l'API),
`ADMIN_USERS`, `VAULT_PEPPER` (secret du coffre anonyme, **obligatoire en production** : généré une
fois avec `openssl rand -base64 48`, jamais changé, jamais dans le dossier de données ; les
sauvegardes existantes sont converties à leur première utilisation), `VAULT_MAX_BYTES` (volume total
des sauvegardes, 2 Gio), `TRUST_PROXY=1` derrière un proxy, `MAX_CONNS_PER_IP` (96 : tout un campus
peut sortir par une adresse), `MAX_CONNS` (2000), `MAX_STREAMS` (16 connexions par WebSocket). `CAS_URL` ne sert qu'aux tests (faux CAS).

Toutes les connexions arrivent à l'université depuis l'adresse IP du serveur, et un formulaire de
mot de passe hors du domaine universitaire ressemble à de l'hameçonnage : **prévenir la DSI avant
d'ouvrir le site à d'autres étudiants.**

## Développer

```bash
go run ./cmd/isis-hub
```

Puis ouvrir http://localhost:8080. Les fichiers de `web/` sont intégrés au binaire : relancer après
une modification. Aucune étape de construction côté page (modules ES servis tels quels).

```bash
go test -race ./...
```

```bash
npm test
```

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
internal/tcg/       TCG de la promo : joueurs, cartes, vagues, jury, boosters, échanges, images (R2 ou disque)
internal/stages/    rubrique Stages : fichier déposé, sessions (ticket CAS, sans identifiant), recherche sans e-mail
internal/salaires/  simulateur de salaire : import du sondage réduit aux tranches, calculs et seuils de discrétion, sessions
internal/cas/       validation d'un ticket CAS par l'université, compte étudiant ou non
web/data/           classes.json : ressources ADE et règles de filtrage, lues par la page et le serveur
web/                la page (servie telle quelle)
  js/net/           moteur TLS, cookies et redirections, coffre de session chiffré
  js/portals/       CAS, ADE, Moodle, messagerie, correspondance des cours, nettoyage des mails
  js/ui/            écrans et tuiles
  js/tcg/           TCG de la promo (accueil, ouverture du booster, collection, création, jury, échanges, QR code)
  js/stages/        rubrique Stages (carte de France, recherche, fiches)
  js/salaires/      simulateur de salaire (page, carte, graphiques ; les calculs sont faits par le serveur)
  js/admin*.js      administration : cadre et rubriques, vue d'ensemble, retours, carrière (éditeur), TCG, notes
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
# isis-hub

## Licence

Code publié **en consultation seulement**, pour la transparence : tu peux le lire, le télécharger
et l'exécuter chez toi pour vérifier ce qu'il fait. Toute réutilisation, modification,
redistribution, mise en ligne ou utilisation commerciale est interdite sans accord écrit de
l'auteur. Détails dans [LICENSE](LICENSE). Les composants tiers (libcurl.js, golang.org/x/text,
police Inter) gardent leur propre licence.
