// Journal des versions. La plus récente en premier.
//   short : 1 à 3 points, ce qui change pour toi (pop-up « Nouveautés », une fois par version)
//   details : le détail complet (page « Journal des versions » du compte)
// Les petits correctifs ne vont que dans le détail. Rien sur l'administration : le journal est public.
//   quiet : version de correctifs, au journal seulement, jamais dans la pop-up « Nouveautés »
//   launch : l'écran « nouvelle version » (index.html, dialog[data-launch]), pour CHAQUE version
//            non `quiet` désormais : un visuel (template[data-launch-art-tpl=<art>]), un titre, une
//            phrase, 3 étapes au plus, et le bouton « Accéder » (go.to : où il mène, voir main.js).
//            Boutons : Accéder, Quitter, Voir le changelog.
//            launch.requires : la fonction présentée n'est pas encore ouverte à tous (Stages, simulateur) :
//            l'écran attend qu'elle le soit, sans rien marquer vu. Une étape [titre, texte, only]
//            n'est montrée que si `only` est ouvert pour ce compte.
//   only : entrée montrée (journal, pop-up) seulement si la fonction est ouverte pour ce compte
//          (« stages » : rubrique ouverte ; « salaires » : simulateur ouvert).
//   onlyDetails : { stages: [...] } lignes du détail montrées seulement à qui voit cette fonction.
//   closed : { title, short, details, onlyDetails, quiet } ce que montre l'entrée tant que `only` est
//            fermé pour ce compte (sans écran de lancement) ; sans closed, l'entrée n'apparaît pas.

export const CHANGELOG = [
  {
    version: '4.3.11',
    date: '2026-12-20',
    title: 'Sécurité : composants à jour',
    quiet: true, // au journal seulement, sans pop-up
    short: [
      'Sécurité : le serveur passe à Go 1.27.5 et à la dernière version de sa seule dépendance (golang.org/x/text).',
    ],
    details: [
      'Le serveur est compilé avec Go 1.27.5, qui corrige plusieurs failles de déni de service dans net/http (noms d’hôte, en-têtes Content-Type et Content-Disposition, trailers).',
      'golang.org/x/text passe de la v0.21.0 à la v0.45.0 : deux failles de déni de service corrigées (texte UTF-8 invalide, noms trop longs).',
      'Vérifié avec govulncheck, l’outil officiel de Go : aucune faille connue dans le code ni dans ses dépendances.',
      'Rien ne change à l’usage.',
    ],
  },
  {
    version: '4.3.10',
    date: '2026-12-13',
    title: 'Emploi du temps plus simple, BDE sur une ligne',
    quiet: true, // au journal seulement, sans pop-up
    short: [
      'Emploi du temps : la grille ne montre plus que les cours ; le BDE tient sur une ligne à déplier, sous la grille.',
      'Mails : en revenant dans l’appli, plus de « Indisponible » en rouge pour un réseau qui revient une seconde après.',
    ],
    details: [
      'Emploi du temps : les événements du BDE quittent la grille (plus de couloir, plus de repas partagé, plus de bande du soir ni de bandeau « Ce soir »). Un point rose sous un jour dit qu’il y a un événement ; sous la grille, une seule ligne (« BDE · 2 événements aujourd’hui », « cette semaine » en vue semaine) se déplie pour voir la liste, et un tap ouvre la fiche de l’événement. Repliée par défaut, ton choix est gardé ; dépliée quand la semaine n’a pas de cours.',
      'Le soir, quand l’emploi du temps est déjà passé au lendemain, la soirée du jour reste dans la liste (« ce soir »).',
      'Mails : au retour dans l’appli, le téléphone met parfois une seconde à retrouver le réseau. La pastille dit « Reconnexion… » et réessaie d’elle-même (après 1,5 s, 4 s, puis 10 s) ; « Indisponible » ne s’affiche qu’après ces essais.',
    ],
  },
  {
    version: '4.3.9',
    date: '2026-12-11',
    title: 'Emploi du temps : la vraie heure de fin des cours',
    quiet: true, // au journal seulement, sans pop-up
    short: [
      'Emploi du temps : un cours qui finit après 19 h s’affiche en entier, la grille s’étend jusqu’à sa fin.',
    ],
    details: [
      'Emploi du temps : la grille va de 8 h à 19 h, et s’étend jusqu’à l’heure pleine pour un cours qui finit plus tard (jusqu’à 19 h 30 : la grille va à 20 h) ou commence plus tôt (7 h 45 : dès 7 h). Avant, ces cours étaient coupés au bord de la grille.',
      'Les événements du BDE n’allongent pas la grille : après 19 h, ils restent dans la bande du soir, sous la grille.',
      'Un cours qui finit après 19 h : la tuile reste sur aujourd’hui jusqu’à sa fin, puis passe au lendemain.',
    ],
  },
  {
    version: '4.3.8',
    date: '2026-12-11',
    title: 'Sécurité : un écran plus clair',
    quiet: true, // au journal seulement, sans pop-up
    short: [
      'Sécurité : l’essentiel en trois phrases, puis le détail rangé en quatre groupes à déplier.',
    ],
    details: [
      'Sécurité : en haut, « En bref » dit l’essentiel (ton mot de passe et tes mails ne passent jamais par nous ; tes réglages sont sauvegardés, chiffrés et anonymes ; quelques compteurs, sans savoir qui).',
      'Le détail est rangé en quatre groupes à déplier : « Jamais gardé », « Sauvegardé, chiffré et anonyme » (avec « Comment c’est protégé » en trois points), « Compté, sans savoir qui » et « Relié à un compte ». Les détails techniques de la connexion sont repliés. Rien n’a changé dans ce que le Hub garde.',
    ],
  },
  {
    version: '4.3.7',
    date: '2026-12-11',
    title: 'Moodle : actualiser un cours tout de suite',
    quiet: true, // au journal seulement, sans pop-up
    short: [
      'Moodle : « Actualiser depuis Moodle » relit un cours tout de suite, quand l’enseignant vient d’y déposer quelque chose.',
      'L’en-tête du cours dit quand sa page a été lue (« Lu sur Moodle il y a 12 min »).',
    ],
    details: [
      'Moodle : dans un cours ouvert, le bouton « Actualiser depuis Moodle », à côté de « Ouvrir dans Moodle », relit la page du cours sans attendre, avec ses devoirs, QCM et dossiers. Un message dit ce qui est nouveau (« 1 nouvel élément »), et les nouveautés portent l’étiquette « Nouveau ».',
      'L’en-tête du cours affiche l’heure de la dernière lecture (« Lu sur Moodle il y a 12 min »), mise à jour toute seule. Si Moodle ne répond pas, le cours déjà lu reste affiché et le message dit de quand il date.',
    ],
  },
  {
    version: '4.3.6',
    date: '2026-12-11',
    title: 'Tout le Hub revu, des centaines de petits défauts corrigés',
    quiet: true, // au journal seulement, sans pop-up
    short: [
      'Chaque rubrique a été testée bouton par bouton, au téléphone et sur ordinateur : près de 300 défauts corrigés.',
      'Le bouton Retour ferme toujours la fenêtre du dessus, sans jamais quitter le Hub.',
      'Simulateur de salaire : « trop peu de réponses » se distingue de « aucune réponse », et la discrétion est renforcée.',
    ],
    details: [
      'Navigation : le bouton Retour du navigateur ferme la fenêtre ouverte (mail, éditeur, Mes notes, cours Moodle, plein écran), dans l’ordre, et ne fait plus quitter le Hub après « Se connecter » ou « Changer de classe ». La page défile de nouveau après chacune de ces actions.',
      'Connexion : se déconnecter vide le formulaire (plus d’identifiant prérempli ni de mot de passe visible) et déconnecte les autres onglets ; si le CAS ne répond pas, la déconnexion se termine en quelques secondes et le dit.',
      'Mails : « Supprimer » vise toujours le mail affiché, même pendant une mise à jour de la liste ; une adresse invalide bloque l’envoi au lieu d’être ignorée ; un mail renvoyé après un refus ne part qu’une fois ; une session expirée garde le message en cours.',
      'Mails : la pastille « À jour » reste visible au téléphone et dit « Indisponible » quand la messagerie est en panne ; les suggestions d’adresses ne recouvrent plus l’objet ; le focus revient au bon bouton à la fermeture de l’éditeur.',
      'Emploi du temps : trois ou quatre cours sur le même créneau sont tous visibles ; les cours de 15 à 45 minutes tiennent sur une ligne ; une panne d’ADE garde les cours déjà lus, avec leur date de lecture.',
      'Choix de la classe : le bouton du bas mène à la question qui manque ; on peut revenir au tableau de bord sans rien changer.',
      'Moodle : les éléments restreints ne s’ouvrent plus comme des fichiers ; « Écrire à l’enseignant » marche ; les nouveautés restent signalées au-delà de 20 cours ; un fichier qu’on ne lit que sur Moodle propose « Ouvrir sur Moodle ».',
      'Notes : en simulation, « Supprimer » ne touche plus aux vraies notes ; « 15/40 » compte 7,5 sur 20 et une saisie invalide est refusée ; une panne affiche « Réessayer » au lieu de « Tes notes arrivent bientôt ».',
      'Stages : la fiche d’une offre ne mélange plus deux structures aux noms proches ; une session expirée se rétablit seule ; la carte et les filtres se pilotent au clavier ; la légende et la recherche tiennent à 320 px.',
      'Simulateur de salaire : une case qu’on ne peut pas cocher dit pourquoi (« < 5 » : trop peu de réponses, cachées pour la discrétion ; « 0 » : aucune réponse). Les tranches et les médianes qui permettraient de deviner des réponses cachées sont maintenant masquées elles aussi.',
      'Espace BDE : deux comptes ne s’écrasent plus leurs modifications ; un événement en cours d’écriture n’est plus perdu ; les dates et liens invalides sont signalés pendant la saisie.',
      'Partout : les notifications passent au-dessus des fenêtres ; les tuiles et fenêtres ne débordent plus à 320 px ; le mode sombre est plus lisible ; « Une idée ? » est accessible au téléphone et dit quand l’envoi échoue.',
    ],
  },
  {
    version: '4.3.5',
    date: '2026-12-10',
    title: 'Moodle au semestre en cours, examens toujours visibles',
    quiet: true, // au journal seulement, sans pop-up
    short: [
      'Moodle : la tuile montre les cours du semestre en cours et les cours communs ; les autres sont à un clic.',
      'Emploi du temps : un examen se voit aussi sur un cours d’une heure.',
      'Le semestre en cours est reconnu tout seul, d’après l’emploi du temps.',
    ],
    details: [
      'Moodle : la tuile ne montre plus que les cours du semestre en cours (d’après leur code : « FIE4-1-… » pour le S7) et ceux sans semestre (anglais, cours communs). Les cours des autres semestres sont comptés en bas, à un clic dans « Tous mes cours », et une recherche les trouve aussi.',
      'Emploi du temps : un cours marqué examen est entouré de rouge, à toutes les tailles (pointillés pour un examen signalé par la classe). Sur un cours d’une heure en vue semaine, le badge se réduit à son icône, à côté de la salle, et le titre du cours reste lisible.',
      'Semestres : leurs dates viennent de l’emploi du temps de l’école (premier et dernier jour de cours de chacun), et suivent ses changements. Elles servent à l’emploi du temps, à Moodle et aux notes.',
    ],
  },
  {
    version: '4.3.4',
    date: '2026-12-10',
    title: 'Choisir sa classe, plus simplement',
    quiet: true, // au journal seulement, sans pop-up
    short: [
      'Choix de la classe : un tableau par formation et par année, puis tes options en clair, et un bouton qui dit ce qui manque.',
      'Mails : « Répondre » puis « Fermer » ne cache plus la liste à côté du mail.',
    ],
    details: [
      'Choix de la classe, en trois temps sur une page : ta classe dans un tableau (une ligne pour la formation initiale, une pour l’apprentissage, une colonne par année), puis tes options juste dessous (groupe, langue, parcours), avec une aide pour trouver ton groupe sur ADE et ce que tu verras dans ton emploi du temps.',
      'Le bouton reste en vue, en bas de l’écran : il résume ton choix (« FIE3 · Groupe 1 · Espagnol ») et dit ce qui manque (« Choisis ton groupe ») ; le toucher avant la fin te mène à la question à remplir. Aucune classe n’est plus choisie d’avance.',
      'Changer de classe garde ton groupe, ta langue et ton parcours quand ils existent dans la nouvelle ; en FIE1, où le groupe va avec la langue, les deux restent cohérents.',
      'Mails : en répondant à un mail ouvert à côté de la liste, fermer le message remet la liste ; elle restait cachée.',
      'Moodle : plus d’étiquette « Choisi selon l’heure » ; le cours du moment reste mis en avant.',
    ],
  },
  {
    version: '4.3.3',
    date: '2026-12-10',
    title: 'Emploi du temps plus clair, mails plus simples sur téléphone',
    quiet: true, // au journal seulement, sans pop-up
    short: [
      'Emploi du temps : la semaine dès qu’elle tient à l’écran, le BDE plus discret, le Resto U’ toujours lisible.',
      'Mails sur téléphone : la recherche et les dossiers dans la tuile, une sélection au doigt (appui long).',
      'En écrivant : une adresse dans un seul champ (À, Cc ou Cci), et les destinataires repliés pendant que tu écris.',
    ],
    details: [
      'Emploi du temps : la vue suit la place. La semaine s’affiche dès que ses cinq jours tiennent, sinon les jours ; plus de bouton Jours / Semaine. Sur téléphone, la journée reste heure par heure.',
      'Événements du BDE : seulement quand tu es connecté. Ils passent au second plan : fond neutre, liseré rose et tag « BDE », jamais une case vide. Pendant un cours, un couloir marqué « BDE » ; à l’heure du repas, le Resto U’ se réduit à son badge et l’événement prend la place pour son titre.',
      'Resto U’ : « crous » et l’heure toujours lisibles, l’heure dessous quand la colonne est étroite. Les heures du BDE s’écrivent comme celles des cours (« 09:00 – 10:00 »).',
      'Téléphone : une semaine sans cours tient dans une carte, avec « Aller au lundi … » ; les rendus Moodle du jour en compteur sur le jour ; un seul bandeau « Ce soir » ; le badge « Examen » reste sur les cours d’une heure. Plus rien ne dépasse de l’écran.',
      'Plein écran, sur Windows : la page ne saute plus de la largeur de la barre de défilement en entrant et en sortant. La tuile Moodle n’a plus de défilement de côté.',
      'Mails sur téléphone : la tuile montre la recherche, les dossiers et les 4 derniers mails ; les toucher ouvre la messagerie en plein écran, au bon endroit. Le bouton « Retour » du téléphone ferme le mail, l’éditeur ou la messagerie, au lieu de quitter le Hub.',
      'Sélection des mails : appui long sur un mail (ou clic sur son avatar à l’ordinateur). Les actions (lu, drapeau, étiquettes, corbeille) passent en bas de l’écran sur téléphone ; décocher le dernier mail termine la sélection.',
      'Écrire : une adresse n’est que dans un champ ; la mettre en À la retire de Cc ou Cci, et inversement. Beaucoup de destinataires : ils se replient sur une ligne (« Paul Durand +4 ») pendant que tu écris, et se déplient au toucher.',
      'Mail ouvert : « Aujourd’hui à 08:16 », « Hier à … » ; « Répondre » ramène au mail ; précédent et suivant restent dans les résultats d’une recherche. Sur tablette, la liste et le mail côte à côte dès 960 px, et des boutons à la taille du doigt.',
    ],
  },
  {
    version: '4.3.2',
    date: '2026-12-09',
    title: 'Réunion en visio dans un mail, images des mails, mails plus nets sur téléphone',
    quiet: true, // au journal seulement, sans pop-up
    short: [
      '« + » puis « Réunion en visio » dans un mail : une salle sur la visio de l’université, et une carte « Rejoindre la réunion ».',
      '« Afficher les images » : les images d’un mail, à ta demande seulement.',
      'Mails plus nets sur téléphone, et le jour en grand dans l’emploi du temps.',
    ],
    details: [
      'Réunion en visio : « + » à côté de « Joindre » dans l’éditeur, puis « Réunion en visio ». Tu choisis un titre, le jour et l’heure ; le Hub crée une salle sur la visio de l’université (bbb.univ-jfc.fr) avec ton compte, sans mot de passe à retaper, et ajoute au message un bloc avec le lien, au-dessus de ta signature. Une salle par réunion ; le premier arrivé lance la réunion, personne n’attend que tu ouvres la salle.',
      'Le mail part avec une carte « Rejoindre la réunion » (titre, jour, heure, bouton), lue par Outlook comme par les webmails, et le même texte pour les messageries sans mise en forme. Les autres messages partent toujours en texte seul.',
      'Images des mails : jamais chargées d’office, elles préviendraient l’expéditeur de ta lecture. « Afficher les images » les montre toutes : celles jointes au mail sont lues dans ta messagerie, celles d’internet passent par le serveur du Hub, qui les va chercher pour toi sans rien garder (l’expéditeur ne voit pas ton adresse IP). Le mail s’en souvient sur cet appareil ; « Masquer les images » revient en arrière.',
      'Mails, plus nets sur téléphone : en écrivant, « Joindre » reste en vue et « + » rassemble la réunion en visio et la signature ; « Supprimer » passe en bas, avec le brouillon, loin d’« Envoyer ». Un mail ouvert garde ses actions en bas de l’écran, sous le pouce, même au bout d’un long mail ; sur ordinateur, elles tiennent sur une ligne. Les dossiers (Envoyés, Brouillons, Corbeille, Drapeau) deviennent des icônes, celui qui est ouvert avec son nom.',
      'Un mail ouvert, plus lisible : le nom et la date courte (« Mer. 9 déc. à 21:12 ») sur une ligne, l’adresse de l’expéditeur juste dessous ; les destinataires par leur nom, « moi » pour toi, leurs adresses sur « détails » ou « et 4 autres ».',
      'Emploi du temps : en vue jour, le jour s’affiche en grand, comme la semaine en vue semaine ; la semaine n’est plus répétée à côté du titre.',
    ],
  },
  {
    version: '4.3.1',
    date: '2026-12-08',
    title: 'Signature, semestre en cours et Espace BDE',
    quiet: true, // correctifs : au journal, sans pop-up
    short: [
      'Ta signature s’ajoute sous ton message, sans « -- » au-dessus.',
      'Notes : le semestre en cours suit ton emploi du temps, même sans dates données par l’école.',
      'Comptes du BDE : « Espace BDE » apparaît dans le menu, sans lien à ouvrir.',
    ],
    details: [
      'Signature : ajoutée sous ton texte après une ligne vide, sans le « -- » d’avant. Dans un brouillon repris, l’ancienne signature (et son « -- ») est remplacée ; le message cité ou transféré reste entier.',
      'Notes : quand l’école n’a pas donné les dates des semestres, elles viennent de ton emploi du temps. Chaque cours d’une matière compte pour son semestre ; le suivant commence avec son premier cours, et un rattrapage isolé ne déplace rien. Un semestre sans cours prévu (un stage) commence après le dernier cours du précédent. Le semestre en cours change alors tout seul.',
      'Notes, en FIA : les matières de l’emploi du temps sont reconnues même quand leur code est écrit autrement (« A3-1-ISI-1 » et « A3-ISI1-1 ») ; les examens apparaissent dans les notes, et la fiche d’un cours montre ses notes.',
      'Espace BDE : un compte ajouté au BDE le trouve dans son menu à la prochaine ouverture du Hub, aussi dans l’appli de l’écran d’accueil, sans se reconnecter ni ouvrir de lien. Pour ça, le Hub redemande les menus de ton compte quand il s’ouvre (au retour dans l’appli, au plus une fois par heure), avec la même preuve qu’à la connexion ; rien n’est gardé.',
    ],
  },
  {
    version: '4.3.0',
    date: '2026-12-08',
    title: 'Les événements du BDE dans ton emploi du temps',
    launch: {
      art: 'bde',
      title: 'Les événements du BDE, au bon endroit',
      sub: 'Soirées, ventes, tournois : dans ton emploi du temps, sans jamais cacher un cours.',
      steps: [
        ['Dans ta journée', 'Pendant un cours, un fin couloir rose à droite ; sur un créneau libre, un bloc en pointillés. Après 19 h, une ligne sous la grille.'],
        ['Ce soir', 'Une soirée prévue s’annonce en haut de l’emploi du temps, et y reste jusqu’à sa fin, même quand la tuile passe au lendemain.'],
        ['Tout savoir, ou ne rien voir', 'Touche un événement : horaires, lieu, itinéraire, réservation, ajout à ton agenda. Masque-le d’un geste, ou tous dans le menu Affichage.'],
      ],
      privacy: 'Rien n’est gardé sur ce que tu ouvres ; ce que tu masques reste chiffré dans ta sauvegarde.',
      go: { label: 'Voir mon emploi du temps', to: 'edt' },
    },
    short: [
      'Les événements du BDE apparaissent dans ton emploi du temps, sans cacher tes cours.',
      '« Ce soir » : la soirée prévue reste en haut jusqu’à sa fin.',
      'Une fiche pour tout savoir, un geste pour masquer.',
    ],
    details: [
      'Événements du BDE dans l’emploi du temps : pendant un cours, un couloir à droite de la colonne (le cours garde sa place) ; sur un créneau libre, un bloc en pointillés ; après 19 h, une ligne par soirée sous la grille ; ceux du week-end avec le vendredi. Un événement terminé disparaît de lui-même ; jamais deux événements du BDE en même temps.',
      '« Ce soir » : en haut de l’emploi du temps, discret dans la journée, plus visible à partir de 19 h, et jusqu’à la fin de la soirée même quand la tuile montre déjà le lendemain.',
      'Fiche : arrivée et fin, lieu et itinéraire, prix, lien de réservation (un site extérieur, signalé), description, « Ajouter à mon agenda ». « Masquer » sur un événement, ou l’interrupteur « Événements du BDE » du menu Affichage pour tous les masquer ou tout réafficher. Ce que tu masques reste chiffré dans ta sauvegarde.',
      'Espace BDE : les comptes du BDE retrouvent leurs événements à venir et en publient, modifient ou retirent depuis leur menu, avec un aperçu en direct. ISIS Hub ne garde pas leur identifiant, seulement une empreinte et leur rôle ; « Sécurité » le détaille.',
    ],
  },
  {
    version: '4.2.0',
    date: '2026-12-08',
    title: 'Brouillons, drapeaux et signature : tes mails comme dans Outlook',
    launch: {
      art: 'drapeaux',
      title: 'Tes mails, comme dans Outlook',
      sub: 'Tes brouillons de la messagerie, un drapeau pour garder un mail sous les yeux, et ta signature.',
      steps: [
        ['Tes brouillons', 'Un message fermé sans l’envoyer est gardé dans « Brouillons », ceux de ta messagerie : tu le retrouves ici, dans la webmail et dans Outlook, et tu le reprends où tu l’avais laissé.'],
        ['Un drapeau sur un mail', 'Survole un mail et touche le drapeau, ou ouvre-le : « Drapeau ». L’icône à côté de « Corbeille » ne montre que les mails avec drapeau.'],
        ['Ta signature', 'Dans un nouveau message, touche « Signature » : écris-la une fois, elle s’ajoute sous tes messages, réponses et transferts.'],
      ],
      privacy: 'Tes brouillons restent dans ta messagerie de l’université ; ta signature est chiffrée dans ta sauvegarde.',
      go: { label: 'Écrire un mail', to: 'compose' },
    },
    short: [
      'Brouillons : un message fermé sans l’envoyer est gardé dans ta messagerie, et se reprend ici.',
      'Drapeau sur les mails, et un filtre pour ne voir qu’eux.',
      'Ta signature sous tes messages ; et en notes, le semestre en cours suit le calendrier.',
    ],
    details: [
      'Brouillons : ceux de ta messagerie de l’université (dossier « Brouillons »), retrouvés dans la webmail et Outlook. Fermer un message commencé l’y enregistre, « Enregistrer le brouillon » aussi ; un brouillon se reprend en le touchant dans « Brouillons », pièces jointes comprises, et disparaît une fois envoyé. La corbeille de l’éditeur supprime le message et son brouillon.',
      'Drapeau : sur un mail de la liste (au survol), dans un mail ouvert (« Drapeau ») ou sur plusieurs mails cochés. C’est le drapeau de la messagerie : tu le retrouves dans la webmail et Outlook. L’icône drapeau, à côté de « Corbeille », ne montre que les mails de la réception qui en ont un.',
      'Signature : « Signature » dans un nouveau message. Écrite une fois, elle s’ajoute sous tes nouveaux messages, réponses et transferts (au-dessus du message cité), et reste modifiable dans chaque mail. Gardée chiffrée dans ta sauvegarde, sur tous tes appareils.',
      'Notes : quand les semestres de ta classe ont leurs dates, le semestre en cours change tout seul, sans « Terminer le semestre ». Si tu as changé de parcours (par exemple entre le S7 et le S8), ton semestre d’avant reste visible avec ses notes, et ce que tu y modifies reste rangé avec lui.',
      'Mails envoyés : dans « Envoyés », plus aucun mail compté comme non lu ; la copie d’un message que tu envoies est aussi marquée lue dans la messagerie.',
      'Contacts : l’annuaire de l’université ne propose plus d’adresse de messagerie personnelle (Gmail, Outlook…), seulement des adresses de l’université ; une autre adresse se tape toujours à la main.',
    ],
  },
  {
    version: '4.1.3',
    date: '2026-12-05',
    title: 'Préparation du déménagement, agendas à la norme',
    quiet: true, // correctifs : au journal, sans pop-up
    short: ['ISIS Hub se prépare à déménager sur les serveurs de l’école : tes données suivront, chiffrées pendant le transfert.', 'Abonnements d’agenda (.ics) : fins de ligne à la norme, pour les applis d’agenda les plus strictes.'],
    details: [
      'Déménagement : ISIS Hub va être hébergé par l’école. Les données du Hub (sauvegardes chiffrées, réglages, retours) passeront d’un serveur à l’autre dans une archive chiffrée avec la clé du serveur, illisible et refusée si elle est modifiée. L’outil ne sert que le temps du transfert, puis il est retiré. Rien ne change pour toi.',
      'Abonnements d’agenda (.ics) : les lignes se terminent comme le demande la norme des calendriers (RFC 5545), pour les applis d’agenda qui l’exigent.',
    ],
  },
  {
    version: '4.1.2',
    date: '2026-12-04',
    title: 'Emploi du temps et Moodle, plus nets',
    quiet: true, // correctifs : au journal, sans pop-up
    short: ['Sur téléphone, « Aujourd’hui » prend la place de la date dès que tu changes de jour, et t’y ramène.', 'Sans cours à l’écran, plus de grille vide qui défile, sur ordinateur aussi.', 'Sur téléphone, la tuile Moodle garde sa taille ; la liste défile dedans.'],
    details: [
      'Emploi du temps sur téléphone : dès que tu changes de jour ou de semaine, un bouton discret « Aujourd’hui » prend la place de la date en haut à droite, avec une flèche vers aujourd’hui, et t’y ramène d’un geste ; l’en-tête ne bouge pas.',
      'Emploi du temps : quand les jours affichés n’ont aucun cours (vacances, semaine en entreprise, journée libre), seule la carte reste, au milieu de la tuile : plus de grille vide de 8 h à 19 h qui défile, sur ordinateur comme sur téléphone.',
      'Moodle sur téléphone : la tuile a la même taille que sur ordinateur, comme Notes et Rendus ; la liste des cours défile dedans, la recherche reste en haut.',
    ],
  },
  {
    version: '4.1.1',
    date: '2026-12-04',
    title: 'Plus court sur téléphone, aperçus plus robustes',
    quiet: true, // correctif : au journal, sans pop-up
    short: ['Sur téléphone, un emploi du temps plus épuré : glisse sur la journée pour changer de jour, sur les jours pour changer de semaine.', 'Un jour sans cours et la liste Moodle prennent bien moins de place.', 'Un fichier piégé ne peut plus figer l’aperçu des documents.'],
    details: [
      'Emploi du temps sur téléphone, plus épuré : « Emploi du temps » à gauche, la date et la semaine (S50) à droite, des jours plus discrets avec un point sous ceux qui ont cours. Plus de flèches : glisse sur la journée pour le jour précédent ou suivant, sur la rangée des jours pour la semaine précédente ou suivante. L’abonnement iCal reste sur ordinateur.',
      'Emploi du temps sur téléphone : un jour sans cours, ou une semaine de vacances, n’affiche plus une colonne vide de 8 h à 19 h (jusqu’à deux écrans de vide) : seulement sa carte, avec le prochain cours.',
      'Moodle sur téléphone : les premiers cours, puis la suite en faisant défiler ; une recherche montre toujours tous les cours trouvés.',
      'Aperçu Word, Excel, PowerPoint et carnets Jupyter : les fichiers sont lus d’un seul passage. Un fichier piégé pouvait figer la page plusieurs minutes ; il est lu en un instant, et la taille de ce qui est lu reste bornée.',
    ],
  },
  {
    version: '4.1.0',
    date: '2026-12-04',
    title: 'Word, Excel et PowerPoint s’ouvrent dans le Hub',
    launch: {
      art: 'docs',
      title: 'Word, Excel, PowerPoint : ouverts dans le Hub',
      sub: 'Les fichiers de Moodle et des mails s’affichent tout de suite, sans application ni téléchargement.',
      steps: [
        ['Word et PowerPoint', 'Le texte, les titres, les tableaux et les images ; chaque diapositive avec ses couleurs, à sa place.'],
        ['Excel et CSV', 'Chaque feuille, avec les dates et les montants comme dans Excel. Touche une cellule pour lire tout son texte.'],
        ['Code et carnets', 'Python, R, SQL… et les carnets Jupyter, avec leurs résultats et leurs graphiques.'],
      ],
      privacy: 'Tout est lu dans ta page : ton fichier ne part nulle part, et rien de ce qu’il contient n’est exécuté.',
      go: { label: 'Ouvrir Moodle', to: 'moodle' },
    },
    short: ['Word, Excel et PowerPoint s’ouvrent dans le Hub, depuis Moodle et les mails.', 'Aussi le code (Python, R, SQL…), les CSV et les carnets Jupyter.'],
    details: [
      'Aperçu des fichiers Word (.docx), Excel (.xlsx) et PowerPoint (.pptx) de Moodle, des mails et des offres de stage : lus dans ta page par le Hub lui-même, sans service extérieur, et chargés seulement quand un tel fichier s’ouvre.',
      'Word : titres, listes, tableaux, images et zones de texte. PowerPoint : chaque diapositive avec ses textes, images, formes, tableaux, couleurs et polices. Excel : chaque feuille, cellules fusionnées, dates, pourcentages et montants ; toucher une cellule montre tout son texte. Une très grande feuille montre ses 1 500 premières lignes.',
      'Texte : code (Python, R, SQL, Java…), CSV en tableau (accents d’Excel compris) et carnets Jupyter avec leurs sorties et graphiques. Un fichier .html s’affiche en code source.',
      'Ni macro, ni script, ni lien actif : le fichier est relu et redessiné comme du texte. Les anciens formats (.doc, .xls, .ppt), les graphiques et les animations restent à télécharger.',
    ],
  },
  {
    version: '4.0.1',
    date: '2026-12-04',
    title: 'Les PDF s’affichent en entier',
    quiet: true, // correctif : au journal, sans pop-up
    short: ['Les PDF de plusieurs pages s’affichent en entier : une page ne cache plus le bas de la précédente.'],
    details: [
      'Lecteur PDF : les pages s’affichent en entier, l’une sous l’autre. Depuis la 3.3.0, dès qu’un PDF avait plusieurs pages, chacune cachait le bas de la précédente.',
      'Un PDF qui mêle pages en portrait et en paysage montre chaque page à sa taille.',
      'Les pages sont redessinées nettes quand la fenêtre s’agrandit (téléphone tourné, plein écran).',
    ],
  },
  {
    version: '4.0.0',
    date: '2026-12-03',
    title: 'Un Hub plus sûr, et le TCG sur son propre site',
    launch: {
      art: 'securite',
      title: 'ISIS Hub 4.0 : plus sûr, plus léger',
      sub: 'Une grande passe sur la sécurité, et le jeu de cartes vit désormais sur son propre site.',
      steps: [
        ['Déconnexion complète', 'Se déconnecter ferme aussi les sessions d’Insertion pro et du simulateur, et vide le brouillon de mail : sur un ordinateur partagé, la personne suivante n’hérite de rien.'],
        ['Supprimer, partout', '« Supprimer mes données » efface aussi la copie de tes autres appareils, dès qu’ils se reconnectent.'],
        ['Retours anonymes', 'Tous tes retours « Une idée ? » sont anonymes : ni ton identifiant, ni l’heure. L’équipe ne sait pas qui a écrit.'],
      ],
      privacy: 'Rien de nouveau n’est gardé sur toi : la 4.0 en garde moins qu’avant.',
      go: { label: 'Voir ce qui est gardé', to: 'security' },
    },
    short: [
      'Plus sûr : la déconnexion ferme tout, et « Supprimer mes données » vaut pour tous tes appareils.',
      'Le TCG quitte le Hub : il vit sur son propre site, avec ton compte de jeu.',
      'Tous les retours « Une idée ? » sont anonymes : aucun nom d’étudiant n’est gardé.',
    ],
    details: [
      'TCG : le jeu de cartes quitte ISIS Hub et vit sur son propre site, avec ton compte de jeu. Le Hub ne garde plus rien du jeu, et efface de ton appareil ce qu’il en restait (préférences, duels en cours, personnes indiquées sur une photo).',
      'Déconnexion : « Se déconnecter », ou une session universitaire expirée, ferme aussi les sessions d’Insertion pro et du simulateur, vide le brouillon de mail en cours et oublie les cookies de tous les portails. À l’ouverture sans session, ceux d’un compte précédent sont effacés.',
      'Supprimer mes données : la sauvegarde est effacée et le serveur ne garde qu’une marque sans aucune donnée. Tes autres appareils effacent leur copie dès qu’ils se reconnectent, au lieu de tout renvoyer.',
      'Retours « Une idée ? » : tous anonymes, sans case à cocher. Ni identifiant, ni nom, ni heure (seulement le jour), ni taille d’écran ; les infos techniques, si tu les joins, se limitent au navigateur et à la version du Hub. Les retours déjà reçus perdent leur auteur. La fiche Sécurité dit précisément ce qui est gardé.',
      'Mails : Entrée dans l’objet ou dans un destinataire n’envoie plus le message (elle passe au texte) ; Ctrl ou ⌘ + Entrée envoie. Le nom et les destinataires récents d’un compte ne s’affichent plus chez la personne suivante.',
      'Connexion : le mot de passe est vidé du champ à la fin de la connexion, réussie ou non, et un formulaire n’est jamais renvoyé vers un autre site par une redirection.',
      'Insertion pro : les anciennes adresses des contacts ne sont plus envoyées à ta page, et une fausse « dernière offre » ne peut plus allumer la pastille ni cacher une vraie nouvelle offre.',
      'Serveur : protections contre la saturation (connexions par visiteur, validations auprès de l’université, création d’une sauvegarde réservée à un compte confirmé), et un plantage possible des compteurs de fréquentation corrigé.',
      'En bas du Hub et d’Insertion pro : qui a imaginé le Hub, avec un lien vers son site.',
    ],
    onlyDetails: {
      stages: [
        'Insertion pro : sur la carte des offres et des stages des anciens, pince pour dézoomer (deux doigts, ou le pavé tactile) : tu remontes d’un niveau, du département à la région, puis à la France.',
        'Insertion pro : une case « J’ai postulé » sur la fiche d’une offre et sur celle d’une structure, avec le jour, et un repère « Postulé » sur sa carte. Gardé dans ta sauvegarde chiffrée et retrouvé sur tous tes appareils, même avec des cases cochées sur deux appareils à la fois : le serveur ne sait pas où tu postules.',
      ],
      salaires: ['Simulateur de salaire : son bouton quitte la barre des raccourcis de l’accueil ; il s’ouvre depuis l’onglet Insertion pro (volet « Salaires »).'],
    },
  },
  {
    version: '3.4.0',
    date: '2026-12-03',
    title: 'Insertion pro : les offres de stage de l’école',
    only: 'stages', // l'onglet Insertion pro vit avec la rubrique Stages
    launch: {
      art: 'insertion',
      requires: 'stages',
      title: 'Les offres de stage de l’école, dans le Hub',
      sub: 'Nouvel onglet Insertion pro : les offres qu’ISIS publie sur Alumni, les stages des anciens étudiants et le simulateur de salaire.',
      steps: [
        ['Les offres de l’école', 'Les offres [ISIS] d’Alumni sur une carte et en liste, avec l’annonce, le contact, la pièce jointe et la présentation de l’entreprise. Une pastille bleue signale une nouvelle offre.'],
        ['Les stages des anciens', 'En vert sur la carte : une structure qui recrute le dit, et chaque offre montre ce que les étudiants d’ISIS y ont déjà fait.'],
        ['Ton compte Alumni', 'Si les offres ont un cadenas, connecte-toi une fois sur Alumni avec ton ENT : le Hub les lira ensuite pour toi, avec ta session.'],
      ],
      privacy: 'Les offres sont lues sur Alumni depuis ta page, avec ta session : le serveur du Hub ne garde ni les offres, ni ce que tu consultes.',
      go: { label: 'Voir les offres', to: 'offres' },
    },
    short: [
      'Insertion pro : les offres de stage de l’école (Alumni), les stages des anciens étudiants et le simulateur, dans un même onglet.',
      'Ton emploi du temps suit le semestre : les cours du S8 apparaissent, et une semaine en stage le dit.',
      'Le bouton Retour (et le geste du téléphone) ferme une fiche au lieu de quitter le Hub ; les PDF ne s’affichent plus en bandes.',
    ],
    details: [
      'Insertion pro : l’onglet Stages devient Insertion pro, avec trois volets reliés par une barre : les offres de stage de l’école, les stages des anciens étudiants et le simulateur de salaire. La recherche est commune aux offres et aux stages des anciens.',
      'Offres de stage : celles qu’ISIS publie sur Alumni (« [ISIS] » dans le titre), de moins de 6 mois, sur une carte (en bleu) et en liste, avec des filtres : nouvelles, secteur, contrat, structures qui ont déjà accueilli ISIS. Chaque offre a sa fiche : l’annonce, le profil recherché, la durée, la personne à contacter, la pièce jointe (ouverte dans le Hub), la présentation de l’entreprise, qui l’a proposée, et le lien pour postuler.',
      'Offres et anciens stages se répondent : une structure qui recrute en ce moment le dit sur sa carte et en tête de sa fiche, une offre montre les stages déjà faits dans la même structure ou la même ville, et une pastille bleue sur l’onglet signale une nouvelle offre.',
      'Alumni : le Hub lit les offres depuis ta page avec ta session ENT, comme Moodle. Un compte Alumni pas encore activé met les offres sous cadenas : connecte-toi une fois sur Alumni et accepte ses conditions d’utilisation (le Hub ne le fait jamais à ta place). Les offres sont gardées 2 jours sur ton appareil, chiffrées, pour s’ouvrir sans attendre.',
      'Emploi du temps : chaque semestre a ses propres règles, d’après ses dates ; les cours du S8 des FIE4 apparaissent, et une semaine sans cours pendant un semestre de stage affiche « En stage ». Le badge « En cours » disparaît : la barre de progression suffit.',
      'Moodle et notes : le semestre en cours se déduit des dates du semestre de ta classe.',
      'Retour : le bouton Retour du navigateur et le geste du téléphone ferment la fiche ouverte ou ramènent au tableau de bord, au lieu de quitter le Hub.',
      'PDF : certains documents s’affichaient en bandes horizontales ; ils se dessinent maintenant d’un seul tenant.',
    ],
    // Sans la rubrique Stages : au journal seulement, sans rien sur les offres ni les stages.
    closed: {
      quiet: true,
      title: 'Ton emploi du temps par semestre, et le bouton Retour',
      short: [
        'Ton emploi du temps suit le semestre : les cours du S8 apparaissent, et une semaine en stage le dit.',
        'Le bouton Retour (et le geste du téléphone) ferme une fiche au lieu de quitter le Hub ; les PDF ne s’affichent plus en bandes.',
      ],
      details: [
        'Emploi du temps : chaque semestre a ses propres règles, d’après ses dates ; les cours du S8 des FIE4 apparaissent, et une semaine sans cours pendant un semestre de stage affiche « En stage ». Le badge « En cours » disparaît : la barre de progression suffit.',
        'Moodle et notes : le semestre en cours se déduit des dates du semestre de ta classe.',
        'Retour : le bouton Retour du navigateur et le geste du téléphone ferment la fiche ouverte ou ramènent au tableau de bord, au lieu de quitter le Hub.',
        'PDF : certains documents s’affichaient en bandes horizontales ; ils se dessinent maintenant d’un seul tenant.',
      ],
    },
  },
  {
    version: '3.3.0',
    date: '2026-12-03',
    title: 'Tes PDF en entier, et un Hub plus clair',
    launch: {
      art: 'pdf',
      title: 'Tous tes PDF, toutes les pages',
      sub: 'Les documents de Moodle et des mails s’ouvrent en entier dans le Hub, sur iPhone comme sur ordinateur.',
      steps: [
        ['Toutes les pages', 'Le PDF s’affiche page après page dans le Hub, même dans l’application installée sur ton téléphone.'],
        ['Ton emploi du temps', 'La salle et le type de cours sur une même ligne : plus de place pour le cours, le prof et le groupe.'],
        ['Sécurité', 'Dans ton compte › Sécurité : ta connexion infinie, ce que fait la page et ce qui est gardé.'],
      ],
      privacy: 'Le lecteur PDF est servi par le Hub lui-même : ton document ne part nulle part.',
      go: { label: 'Ouvrir Moodle', to: 'moodle' },
    },
    short: ['Les PDF de Moodle et des mails s’ouvrent en entier, toutes les pages, sur iPhone comme sur ordinateur.', 'Emploi du temps : la salle et le type de cours sur une ligne, pour lire le cours, le prof et le groupe.', 'Nouvelle page de connexion, et un menu « Sécurité » dans ton compte.'],
    details: [
      'PDF : un lecteur intégré au Hub (PDF.js, de Mozilla, servi par le Hub lui-même) dessine chaque page dans la fenêtre. Fini la seule première page sur iPhone et iPad, ou la page blanche dans l’application installée. Rien ne part ailleurs : la page n’a le droit de se connecter qu’au Hub.',
      'Moodle : un fichier dont l’icône ne dit pas le type s’ouvre quand même (le Hub regarde ses premiers octets : aperçu d’un PDF ou d’une image, sinon téléchargement), et les gros fichiers ont plus de temps pour arriver.',
      'Emploi du temps : la salle et le type (CM, TD, TP) sur la même ligne ; le tag « Examen » passe dessous s’il ne tient pas. Le cours en cours n’a plus d’ombre animée, qui occupait la carte graphique pendant toute la séance.',
      'Connexion : une page redessinée, avec la connexion par Face ID ou Touch ID comme avant. Le menu du compte est allégé : « Sécurité » réunit la connexion infinie (et de quoi la désactiver) et la transparence.',
      'Visite guidée remise à jour.',
    ],
    onlyDetails: {
      stages: ['Stages : anonymes. Aucun nom d’étudiant, seulement les entreprises, les sujets, les périodes et les contacts ; la fiche d’une entreprise montre d’un coup d’œil ses stages et qui contacter.'],
    },
  },
  {
    version: '3.1.2',
    date: '2026-11-28',
    title: 'Amélioration de la sécurité',
    quiet: true, // au journal seulement, sans pop-up « Nouveautés »
    short: ['Amélioration de la sécurité.'],
    details: ['Amélioration de la sécurité.'],
  },
  {
    version: '3.1.0',
    date: '2026-11-28',
    title: 'Le simulateur de salaire',
    only: 'salaires', // au journal et à l'écran une fois le simulateur ouvert
    launch: {
      art: 'salaires',
      requires: 'salaires',
      title: 'Ce que gagnent vraiment les ISIS',
      sub: 'Un simulateur de salaire, d’après les réponses des alumni au sondage « Panorama des Carrières ».',
      steps: [
        ['Ton profil', 'Coche ton expérience, un poste, un lieu, et plus de critères si tu veux : le salaire estimé, fixe ou avec primes, sa fourchette et ce qui le fait varier.'],
        ['Les années et la carte', 'Comment le salaire évolue avec l’expérience, région par région, et la comparaison poste par poste ou secteur par secteur.'],
        ['Primes et conseils', 'Qui touche des primes, les avantages les plus courants, et les conseils des alumni pour négocier.'],
      ],
      privacy: 'Réservé aux comptes de l’université connectés. Les réponses des alumni restent sur le serveur : tu ne vois que des groupes d’au moins 5 réponses, et ton profil n’est ni gardé ni relié à toi.',
      go: { label: 'Ouvrir le simulateur', to: 'salaires' },
    },
    short: [
      'Simulateur de salaire : ce que gagnent les alumni d’ISIS selon l’expérience, le poste, le lieu et le secteur.',
      'Fréquentation : chaque rubrique est comptée à part, toujours sans savoir qui.',
    ],
    details: [
      'Simulateur de salaire : un bouton à gauche de la barre des raccourcis ouvre sa page, à la place du tableau de bord (« Hub » ou Échap pour revenir). Coche ton expérience, un ou plusieurs postes, lieux, secteurs et types de structure : le salaire estimé (fixe ou avec primes), son équivalent net, la fourchette où tombent 1 et 8 alumni sur 10, et ce que change chaque critère.',
      'Simulateur de salaire : l’évolution avec les années, la carte des régions, la comparaison par poste, secteur, type de structure et entre femmes et hommes, la répartition des salaires, les primes et avantages, et les conseils des alumni. La méthode et ses limites sont expliquées en bas de la page.',
      'Confidentialité : les réponses du sondage restent sur le serveur du Hub, ton appareil n’en reçoit aucune. Tu ne vois que des groupes d’au moins 5 réponses (les quartiles à partir de 10), une case ne se coche que si elle garde 5 réponses à elle seule (une autre devenue trop rare est décochée, la page le dit), et l’année de diplôme, les anecdotes et les détails des conseils ne sont jamais gardés. Ton profil part au serveur le temps du calcul : il n’est ni gardé ni relié à toi.',
      'Fréquentation : en plus des visites du Hub, chaque jour on compte combien de comptes ouvrent chaque rubrique (Stages, simulateur, notes, mails en grand) et lesquelles ensemble, avec le même jeton du jour, oublié le lendemain : seulement des totaux, jamais qui, et rien de ce que tu y consultes.',
    ],
    onlyDetails: {
      stages: ['Tableau de bord : la tuile Stages disparaît ; la rubrique s’ouvre toujours par l’onglet Stages de l’en-tête.'],
    },
    // Tant que le simulateur est fermé pour ce compte : au journal seulement, sans pop-up ni rien sur lui.
    closed: {
      quiet: true,
      title: 'Fréquentation par rubrique, toujours anonyme',
      short: ['Fréquentation : chaque rubrique est comptée à part, toujours sans savoir qui.'],
      details: [
        'Fréquentation : en plus des visites du Hub, chaque jour on compte combien de comptes ouvrent chaque rubrique (Stages, notes, mails en grand) et lesquelles ensemble, avec le même jeton du jour, oublié le lendemain : seulement des totaux, jamais qui, et rien de ce que tu y consultes.',
      ],
      onlyDetails: {
        stages: ['Tableau de bord : la tuile Stages disparaît ; la rubrique s’ouvre toujours par l’onglet Stages de l’en-tête.'],
      },
    },
  },
  {
    version: '3.0.1',
    date: '2026-11-28',
    title: 'Stages : plus aucune trace de ce que tu consultes',
    quiet: true, // au journal seulement, sans pop-up « Nouveautés »
    only: 'stages',
    short: ['Stages : ni ton identifiant ni les fiches que tu ouvres ne sont gardés.'],
    details: [
      'Stages : le serveur ne garde plus rien sur qui consulte la rubrique : ni identifiant, ni fiches ouvertes. Seules les ouvertures de la rubrique sont comptées, comme les visites du Hub (un jeton du jour, illisible et oublié le lendemain). Ce qui avait été noté auparavant est effacé.',
    ],
  },
  {
    version: '3.0.0',
    date: '2026-11-28',
    title: 'La rubrique Stages',
    only: 'stages', // au journal et à l'écran une fois la rubrique ouverte
    launch: {
      art: 'stages',
      requires: 'stages',
      title: 'Les stages d’ISIS, sur une carte',
      sub: 'Où sont allés les étudiants d’ISIS, ce qu’ils y ont fait, et qui contacter.',
      steps: [
        ['La carte des stages', 'Région, département puis ville : chaque structure qui a accueilli un étudiant d’ISIS, avec les missions. « Comme moi » garde les stages de ton année.'],
        ['Les contacts', 'Sur la fiche d’une structure : les étudiants passés là, leurs sujets, les maîtres de stage et les RH, avec leur adresse.'],
        ['La fiche d’un stage', 'Les dates, la durée, les missions et l’encadrement : ce qu’a fait l’étudiant passé là avant toi.'],
      ],
      privacy: 'Réservé aux comptes de l’université connectés. Rien n’est gardé sur toi : ni ton identifiant, ni ce que tu consultes.',
      go: { label: 'Voir les stages', to: 'stages' },
    },
    short: [
      'Stages : tous les stages des étudiants d’ISIS sur une carte de France, avec les missions et les contacts.',
      'En-tête : deux onglets, Hub et Stages.',
    ],
    details: [
      'Stages : un nouvel onglet en haut de l’écran. La carte de France montre où sont allés les étudiants d’ISIS : choisis une région, un département puis une ville. En liste ou sur la carte, cherche une structure, une ville, une mission ou une personne, et filtre par niveau, année, promo, secteur, type de structure, durée, stages gratifiés ou avec un contact.',
      'Stages : la fiche d’une structure liste les étudiants passés là et leurs sujets, les maîtres de stage et les contacts RH avec leur adresse (copie ou écris en un geste), le site et le standard. La fiche d’un stage donne les dates, la durée, les missions et l’encadrement.',
      'Stages : la tuile du tableau de bord montre où sont allés les étudiants de ton année, et « Comme moi » filtre la carte sur ton niveau.',
      'Confidentialité : la rubrique demande d’être connecté avec ton compte de l’université. La recherche ne contient aucune adresse : celles d’une structure ne se lisent qu’en ouvrant sa fiche. Pas d’export, 12 structures par page. Rien n’est gardé sur toi : ni ton identifiant, ni les fiches que tu ouvres ; seules les ouvertures de la rubrique sont comptées, comme les visites du Hub (un jeton du jour, oublié le lendemain).',
    ],
  },
  {
    version: '2.4.0',
    date: '2026-11-26',
    title: 'Le mode sombre, la copie cachée et le détail des évaluations',
    launch: {
      art: 'theme',
      title: 'Le mode sombre est là',
      sub: 'Et pour tes mails la copie cachée, pour tes notes le détail des évaluations.',
      steps: [
        ['Le mode sombre', 'Menu du compte → Thème : Auto (comme ton téléphone), Clair ou Sombre.'],
        ['Cci et listes d’adresses', 'Écris en copie cachée, et colle d’un coup une liste « Nom <adresse>, … » : chaque adresse devient un destinataire.'],
        ['Le détail des évaluations', 'Dans Notes, ajoute une évaluation sans note (ex. Oral 0,3 · Écrit 0,4) dès que le prof te la donne.'],
      ],
      privacy: 'Le thème est gardé sur cet appareil : rien n’est envoyé.',
      go: { label: 'Passer en sombre', to: 'dark' },
    },
    short: [
      'Mode sombre : menu du compte → Thème (Auto, Clair ou Sombre).',
      'Mails : copie cachée (Cci), et une liste d’adresses collée devient des destinataires.',
      'Notes : ajoute une évaluation et son coefficient sans note, en attendant la note.',
    ],
    details: [
      'Mode sombre : dans le menu du compte, choisis Auto (le Hub suit ton téléphone ou ton ordinateur, dès l’ouverture), Clair ou Sombre. Le choix est gardé sur cet appareil.',
      'Mails : bouton « Cci » à côté de « Cc » pour écrire en copie cachée ; les autres destinataires ne voient pas ces adresses. Dans « Envoyés », le message garde la liste des Cci.',
      'Mails : colle une liste copiée d’Outlook, de BlueMind, d’un tableur ou d’un mail (« Paul BERNARD <paul…>, Léa… », une colonne d’adresses…) dans « À », « Cc » ou « Cci » : chaque adresse devient un destinataire, d’un coup.',
      'Mails : un message envoyé seulement en Cc ou en Cci part avec toi en destinataire principal, comme « destinataires non divulgués ».',
      'Notes : ajoute une évaluation sans note (ex. Oral ×0,3, Écrit ×0,4, TP ×0,3) dès que le prof en donne le détail ; elle compte pour « la note à viser », et tu y mets la note plus tard. Le coefficient accepte les décimales.',
      'Notes : si une évaluation prévue disparaît de ta maquette, la note que tu y avais mise reste, en note personnelle de la même matière.',
    ],
  },
  {
    version: '2.1.0',
    date: '2026-11-24',
    title: 'Le Hub voit plus loin',
    short: [
      'Emploi du temps : dès 19 h, il s’ouvre sur le lendemain.',
      'Mails à jour toutes les 4 minutes, PDF ouvrables sur Android, menus du CROUS gardés une semaine.',
    ],
    details: [
      'Emploi du temps : à partir de 19 h, la tuile s’ouvre sur le lendemain (le vendredi soir, sur le lundi), et y passe toute seule à 19 h si tu n’as pas changé de jour. Le bouton dit où il mène : « Aujourd’hui », « Demain » ou « Lundi ».',
      'Mails : la boîte se met à jour toute seule toutes les 4 minutes quand la page est ouverte, sans revenir en haut de la liste ; au retour sur le Hub, tout de suite si la dernière mise à jour a plus de 4 minutes.',
      'Mails envoyés à beaucoup de monde : les 3 premiers destinataires, puis « et N autres » à déplier.',
      'PDF (mails et Moodle) : sur les navigateurs qui ne savent pas afficher un PDF dans une page (Android, ou Chrome réglé sur « Télécharger les PDF »), plus d’écran gris : un bouton l’ouvre avec le lecteur du téléphone.',
      'Menus du CROUS : ceux de la semaine passée restent consultables (le serveur garde une semaine de menus publics).',
      'Notes : tu peux changer le coefficient d’une évaluation prévue (par exemple le contrôle continu). Il ne vaut que pour toi ; la maquette ne change pas.',
    ],
  },
  {
    version: '2.0.1',
    date: '2026-11-24',
    title: 'Corrections',
    quiet: true, // au journal seulement, sans pop-up « Nouveautés »
    short: ['Corrections.'],
    details: ['Correctif : l’icône des fichiers Moodle (PDF…) et les destinataires d’un mail retrouvent leur affichage.'],
  },
  {
    version: '2.0.0',
    date: '2026-11-24',
    title: 'Un nouvel en-tête',
    quiet: true, // au journal seulement, sans pop-up « Nouveautés »
    short: ['Nouvel en-tête : Transparence est rangée dans le menu de ton compte.'],
    details: ['En-tête : la date n’y est plus, Transparence est rangée dans le menu du compte. Sur un écran moyen, les boutons du Hub ne gardent que leur icône.'],
  },
  {
    version: '1.2.0',
    date: '2026-11-22',
    title: 'Moodle dans ISIS Hub',
    launch: {
      art: 'moodle',
      title: 'Moodle, maintenant dans ISIS Hub',
      sub: 'Tes cours, leurs fichiers et tes inscriptions, sans quitter le Hub.',
      steps: [
        ['Ouvre un cours', 'Touche un cours sur la tuile Moodle ou dans l’emploi du temps : il s’ouvre ici, tout déplié.'],
        ['Lis et télécharge', 'Un PDF ou une image s’affiche d’un geste ; un dossier entier se récupère en .zip.'],
        ['Inscris-toi', '« Ma classe » liste tous les cours de ton semestre. Sur « Pas inscrit », un bouton et c’est fait.'],
      ],
      privacy: 'Tout est lu depuis ta page, par le tunnel chiffré : le serveur d’ISIS Hub ne voit rien de tes cours.',
      go: { label: 'Accéder à mes cours', to: 'moodle' },
    },
    short: [
      'Moodle s’ouvre dans le Hub : tes cours, tout déplié, sans quitter la page.',
      'Aperçu des PDF et des images d’un geste, téléchargement direct, dossiers en .zip.',
      '« Ma classe » : tous les cours de ton semestre, et l’inscription en un bouton.',
    ],
    details: [
      'Moodle dans le Hub : la tuile Moodle, l’emploi du temps, les rendus et les liens des enseignants ouvrent maintenant la page du cours dans ISIS Hub, plutôt que Moodle dans un autre onglet.',
      'Page d’un cours : toutes les parties dépliées, un sommaire qui suit la lecture, les rendus à faire en tête, les devoirs et tests avec leur date limite et leur note, les nouveautés depuis ta dernière visite.',
      'Fichiers : aperçu des PDF et des images dans le Hub, téléchargement direct, dossier entier en .zip. Les liens déposés par les enseignants mènent directement au site visé.',
      'Accueil Moodle : recherche dans tous tes cours, le cours du moment, « Ma classe » (tous les cours du semestre de ta classe, S1 à S10, avec « Pas inscrit » sur ceux que tu ne suis pas), puis « Mes autres cours » et le catalogue des cours ISIS.',
      'Inscription : en un bouton pour les cours ouverts, avec la clé donnée par l’enseignant sinon ; pour les autres, un mail à l’enseignant. Le mail « Bienvenue sur … » envoyé par Moodle après une inscription faite dans le Hub part à la corbeille, sans bruit.',
      'Safari : les PDF s’affichent dans le Hub.',
      'Tout est lu depuis ta page, par le tunnel chiffré : le serveur d’ISIS Hub ne voit ni tes cours ni tes fichiers. Seuls les numéros des éléments déjà vus sont gardés, chiffrés, pour signaler les nouveautés.',
    ],
  },
  {
    version: '1.1.4',
    date: '2026-11-22',
    title: 'Prochains rendus Moodle',
    short: [
      'Nouvelle tuile « Prochains rendus » : tes devoirs Moodle avec leur date limite, une coche verte quand c’est rendu.',
      'Emploi du temps : un repère sur les jours où un rendu est attendu.',
      'Moodle : la tuile défile d’un bloc, la recherche reste en haut.',
    ],
    details: [
      'Prochains rendus : les échéances Moodle (devoirs, tests…) à côté de la tuile Moodle, avec la date, la matière et le temps restant (« Demain, 23 h 59 », « Dans 3 j »). Les devoirs déjà rendus portent une coche verte ; les retards sont en rouge.',
      'Un retard de plus d’une semaine n’est plus affiché.',
      'Un rendu affiché par erreur se masque d’un clic (au survol de la ligne). Les rendus masqués restent en bas de la tuile, dans « Masqués », et se réaffichent d’un clic. Ce choix est gardé chiffré, sur tous tes appareils.',
      'Emploi du temps : un petit badge sur les jours où un rendu est attendu (coche verte si tout est rendu) ; la pastille à côté de la date mène à la tuile Rendus.',
      'Moodle : toute la tuile défile, la recherche reste collée en haut ; le cours du moment réapparaît en remontant, et la tuile remonte seule après un moment sans y toucher.',
      'Les rendus sont lus dans Moodle depuis ta page, comme le reste : le serveur d’ISIS Hub n’en voit rien.',
    ],
  },
  {
    version: '1.1.3',
    date: '2026-11-21',
    title: 'Plus de déconnexion quand la messagerie est en panne',
    quiet: true, // correctif : au journal, sans pop-up
    short: ['Messagerie ou Moodle en panne : tu restes connecté, seule la tuile concernée l’indique.'],
    details: [
      'Pendant une panne ou une maintenance de la messagerie, ISIS Hub affichait « Session expirée » en boucle, même juste après Face ID ou Touch ID. Une panne d’un portail n’est plus prise pour une fin de session : la tuile indique « indisponible pour le moment » avec « Réessayer ».',
      '« Session expirée » n’apparaît plus que si le service d’authentification de l’université confirme que la session est finie.',
    ],
  },
  {
    version: '1.1.2',
    date: '2026-11-20',
    title: 'Recherche par personne, notes renommées',
    short: [
      'Mails : cherche une personne, puis affine avec d’autres mots ; les PDF joints s’ouvrent dans le Hub.',
      'Notes : renomme une évaluation (« Contrôle continu » → « Oral ») et ajoute des notes en simulation.',
      'Emploi du temps : un petit crayon signale les cours où tu as écrit une note.',
    ],
    details: [
      'Mails : en tapant un nom, la recherche propose les personnes de tes mails et de l’annuaire. En choisir une garde les mails qu’elle a envoyés, ou où elle est destinataire ou en copie ; tu peux encore taper des mots (« contrôle »).',
      'Mails en plein écran : la liste ne passe plus sous le mail ouvert, les dates sont visibles, et la recherche n’affiche que les mails trouvés.',
      'Pièces jointes : les PDF s’affichent dans le Hub, comme les images.',
      'Mails non lus plus visibles : en gras, les mails lus plus discrets.',
      'Menu « Affichage » : il passe devant la messagerie en plein écran.',
      'Notes : renomme une évaluation prévue depuis sa fiche ; le nouveau nom n’est visible que par toi.',
      'Notes en simulation : « + » ajoute une note simulée en plus des évaluations prévues, et elle ne disparaît plus.',
      'Notes : si une évaluation disparaît de la maquette de ta classe, la note que tu avais saisie reste, en note personnelle.',
      'Emploi du temps : un crayon, à côté du lien Moodle, sur les séances des cours où tu as écrit une note.',
    ],
  },
  {
    version: '1.1.1',
    date: '2026-11-20',
    title: 'Reconnexion stable, examens dès 3 votes',
    quiet: true, // correctifs de la 1.1.0 : au journal, sans pop-up
    short: ['Reconnexion avec Face ID ou Touch ID stable, et examens signalés dès 3 camarades.'],
    details: [
      'Connexion infinie : après Face ID ou Touch ID, la fenêtre « Session expirée » pouvait revenir aussitôt, en boucle. Des échanges partis avant la reconnexion effaçaient la session neuve ; ils ne la touchent plus.',
      'Examens signalés : une séance apparaît chez toute la classe en « Examen ? » dès 3 camarades, quelle que soit la taille de la classe.',
    ],
  },
  {
    version: '1.1.0',
    date: '2026-11-20',
    title: 'Connexion infinie, examens de la classe',
    short: [
      'Connexion infinie, en option : sur ton appareil, Face ID ou Touch ID remplace ton mot de passe, même quand ta session expire.',
      'Examens signalés par ta classe : une séance que beaucoup de camarades ont marquée « examen » apparaît chez tous en « Examen ? ».',
      'Recherche des mails plus juste, et tu restes connecté sans case à cocher.',
    ],
    details: [
      'Connexion infinie (option, appareil par appareil) : ton mot de passe est chiffré et verrouillé sur l’appareil ; seule ta passkey (Face ID, Touch ID, empreinte, Windows Hello) peut l’ouvrir. Le serveur ne reçoit ni ton mot de passe, ni sa copie, ni la clé.',
      'Session expirée pendant que tu utilises ISIS Hub : une fenêtre propose de reprendre avec Face ID ou Touch ID, sans quitter la page, ou avec ton mot de passe.',
      'Après « Se déconnecter », l’écran de connexion montre ton identifiant et le bouton Face ID. La connexion infinie se désactive depuis le menu du compte ; elle s’efface seule après 90 jours sans usage ou si ton mot de passe change.',
      'Connexion : plus de case « Rester connecté ». La session reste chiffrée sur l’appareil jusqu’à sa fin côté université ; sur un ordinateur partagé, pense à te déconnecter.',
      'Examens signalés : marquer une séance comme examen compte aussi, anonymement, pour ta classe. Dès 20 % des membres actifs (3 au moins), la séance apparaît chez tous en « Examen ? », en pointillés. Votes anonymes et non vérifiés : seul l’emploi du temps ou l’enseignant fait foi, et tu peux masquer le signal.',
      'Mails : la recherche trouve chaque mot dans n’importe quel ordre (« Hélène Martin » trouve « MARTIN Hélène » comme helene.martin@…). Le champ dit ce qu’il fouille : expéditeur, objet, début du mail.',
      'Mails : l’alerte Moodle « Nouvelle connexion » envoyée quand ISIS Hub se connecte va à la corbeille, seulement si elle cite cet appareil et arrive dans la minute et demie. Une connexion faite d’ailleurs garde son alerte. Réglable dans « Règles et étiquettes ».',
      'Téléphone : la page derrière une fiche ouverte ne défile plus.',
      'Transparence : votes d’examen et connexion infinie ajoutés à ce que gardent le serveur et l’appareil.',
    ],
  },
  {
    version: '1.0.6',
    date: '2026-11-19',
    title: 'Mails fiables, ptut FIE5',
    short: [
      'Les mails ne passent plus au rouge quand tu reviens dans l’application : la reconnexion est automatique.',
      'FIE5 : les séances de projet d’innovation (ptut) sont de retour, dans le Hub et dans ton agenda.',
      'Sécurité et fiabilité renforcées.',
    ],
    details: [
      'Mails : au retour dans l’application (téléphone verrouillé, appli en arrière-plan), la connexion est renouvelée avant de recharger ; fini la tuile rouge qu’il fallait « Réessayer ».',
      'Mails : en cas de coupure, nouveaux essais automatiques (1, 2, 4 puis 8 secondes) ; « Réessayer » n’apparaît que s’ils échouent tous. Relance aussi au retour du réseau.',
      'Mails : une session de messagerie expirée est rouverte sans afficher d’erreur.',
      'Mails plus anciens : plus de chargement en boucle quand la messagerie ne répond pas.',
      'FIE5 : séances « Projet innovation » (ptut) de retour dans l’emploi du temps et dans les abonnements d’agenda (Google, Apple, Outlook), pour les trois parcours.',
      'Wi-Fi du campus : beaucoup plus d’étudiants peuvent utiliser le Hub en même temps depuis le même réseau.',
      'Sauvegarde chiffrée encore mieux protégée : même une copie des fichiers du serveur ne permet pas de tester un mot de passe.',
      '« Mes propositions » : rien ne reste sur l’appareil après déconnexion. Sur un ordinateur partagé, l’étudiant suivant ne voit plus tes propositions ni les réponses de l’équipe.',
      '« Mes propositions » : retrouvées sur tous tes appareils. Quand tu es connecté, le suivi est rangé dans ta sauvegarde chiffrée : tu le retrouves en te reconnectant, même sur un autre appareil (les propositions déjà envoyées comprises).',
      'Réponse à un mail : en-têtes de conversation vérifiés.',
      'Transparence : textes précisés (ce que garde le serveur, limites du coffre de l’appareil, classe, règles et étiquettes retrouvées sur tes autres appareils).',
      'Serveur : protections renforcées contre les abus et les pannes (mémoire, disque, débit).',
    ],
  },
  {
    version: '1.0.5',
    date: '2026-11-18',
    title: 'Nouveautés et premiers pas',
    short: [
      'Les nouveautés de chaque version s’affichent ici, une seule fois.',
      'La visite guidée et l’installation ne te sont proposées qu’une fois, sur tous tes appareils.',
    ],
    details: [
      'Pop-up « Nouveautés » à la première visite après une mise à jour : une fois par étudiant et par version, quel que soit l’appareil.',
      'Journal des versions complet, depuis le menu du compte.',
      'Visite guidée et tutoriel d’installation proposés une seule fois par étudiant : le « déjà vu » est gardé dans ta sauvegarde chiffrée et anonyme, plus seulement dans le navigateur.',
    ],
  },
  {
    version: '1.0.4',
    date: '2026-11-18',
    title: 'Menu du CROUS toujours à jour',
    short: [
      'Le menu du Resto U’ est relu toutes les 15 minutes, même page ouverte.',
    ],
    details: [
      'Menu du CROUS relu toutes les 15 minutes sur le serveur, sans cache navigateur ni proxy.',
      'Les pages restées ouvertes relisent le menu toutes les 15 minutes et au retour sur l’onglet.',
    ],
  },
  {
    version: '1.0.3',
    date: '2026-11-18',
    title: 'Messagerie et recherche',
    short: [
      'Messagerie plein écran : sélection multiple et « Tout marquer comme lu ».',
      'Notes personnelles sur chaque cours, chiffrées.',
    ],
    details: [
      'Recherche dans les mails : les plus anciens se chargent automatiquement jusqu’à 20 résultats, puis au défilement.',
      'Messagerie plein écran : sélection multiple (lus, non lus, étiquettes, corbeille, restaurer) et « Tout marquer comme lu » dans l’en-tête.',
      'Plus de boutons vers la webmail : tout se fait dans le Hub.',
      'En-tête de la tuile Mails sur une ligne ; menu Affichage jamais coupé.',
      'Fiche d’un cours : notes personnelles (1000 caractères, chiffrées) à la place du carnet Moodle.',
      'Maquettes de notes par parcours (FIE4 et FIE5).',
      'Correctif : menu du CROUS du jour relu tant qu’il n’est pas publié.',
    ],
  },
  {
    version: '1.0.2',
    date: '2026-11-18',
    title: 'Notes liées à ton compte',
    short: [
      'Ta classe et tes options sont retrouvées sur tous tes appareils.',
      'Les examens de l’emploi du temps sont reliés à tes évaluations.',
    ],
    details: [
      'Notes réservées aux étudiants connectés, lues depuis la sauvegarde avant affichage.',
      'Classe et options (groupe, langue, parcours) sauvegardées et retrouvées à la connexion, sur tout navigateur.',
      'Examens de l’emploi du temps reliés aux évaluations par code ADE (dates et propositions de contrôles).',
      '« Terminer le semestre » par étudiant, sans dates de semestre imposées.',
      'Correctif : bouton « Fermer » visible dans la lecture de mail côte à côte.',
    ],
  },
  {
    version: '1.0.1',
    date: '2026-11-17',
    title: 'Notes par classe',
    short: ['Les notes s’ouvrent classe par classe, dès que leur maquette est prête.'],
    details: [
      'Notes ouvertes classe par classe, avec un message d’attente tant que la maquette de ta classe n’est pas prête.',
    ],
  },
  {
    version: '1.0.0',
    date: '2026-11-17',
    title: 'Notes et sauvegarde chiffrée',
    short: [
      'Nouvelle tuile Notes : moyennes, rattrapages et simulation.',
      'Tes données sont sauvegardées, chiffrées et anonymes, sur tous tes appareils.',
      'Messagerie plein écran avec lecture côte à côte.',
    ],
    details: [
      'Notes : maquette par classe, moyennes par UE et par semestre, rattrapages repérés, mode simulation.',
      'Sauvegarde anonyme et chiffrée (notes, examens marqués, règles de mails) : retrouvée sur tous tes appareils, illisible côté serveur.',
      'Messagerie plein écran, liste et lecture côte à côte.',
      'Glisser-déposer des pièces jointes ; destinataires récents proposés en premier.',
      'Sortie « Fermer » unifiée sur toutes les fenêtres.',
      'Transparence en trois catégories : ce que fait la page, ce qui est gardé, contrôles en direct.',
    ],
  },
  {
    version: '0.0.2',
    date: '2026-11-17',
    title: 'Bêta : mails, CROUS, installation',
    short: ['Menu du Resto U’, étiquettes et règles de mails, application installable.'],
    details: [
      'Menu du midi du Resto U’ de Castres dans l’emploi du temps.',
      'Mails : étiquettes, corbeille, règles automatiques, pièces jointes, bouton d’écriture.',
      'Tutoriel pour installer ISIS Hub comme une application (iPhone, Android, ordinateur).',
    ],
  },
  {
    version: '0.0.1',
    date: '2026-11-17',
    title: 'Première bêta',
    short: ['Emploi du temps, mails et Moodle sur une seule page.'],
    details: [
      'Emploi du temps ADE, messagerie BlueMind et cours Moodle réunis sur une seule page.',
      'Connexion à l’ENT par un relais aveugle : il ne voit que du chiffré.',
      'Écran Transparence et visite guidée.',
      'Avis et suggestions envoyés depuis la page.',
    ],
  },
];

export const LATEST = CHANGELOG[0].version;

const parts = (v) => String(v).split('.').map((n) => Number.parseInt(n, 10) || 0);
export function cmpVersion(a, b) {
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

// Première pop-up (personne n'a encore de « déjà vu ») : de la 1.0.3 à la 1.0.5 ensemble.
const FIRST_SHOWN = '1.0.3';

/** Versions à présenter dans la pop-up, de la plus récente à la plus ancienne (sans les `quiet`). */
export function unseen(lastSeen) {
  const floor = typeof lastSeen === 'string' && /^\d+(\.\d+)*$/.test(lastSeen) ? lastSeen : null;
  return CHANGELOG.filter((e) => !e.quiet && (floor ? cmpVersion(e.version, floor) > 0 : cmpVersion(e.version, FIRST_SHOWN) >= 0));
}
