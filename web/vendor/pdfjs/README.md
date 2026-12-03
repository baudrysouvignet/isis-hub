# PDF.js (Mozilla), lecteur des PDF du Hub

Les PDF de Moodle et des mails sont dessinés page par page dans le Hub (`web/js/ui/pdfview.js`),
de la même façon sur iPhone, iPad, Mac, PC et Android, dans l'application installée aussi.

- **Origine** : paquet npm `pdfjs-dist` **6.5.438** (1er novembre 2026), version « legacy » (navigateurs
  plus anciens compris). Archive vérifiée avant usage :
  `sha512-vg8Pw1x+AFKy4AMDvhuWl5cOYV8d698UoEANoFFhc79hqXDnZQqnOXoxw3HG907WHOg1JYOvLhP756boddFxpA==`
  (empreinte publiée par le registre npm).
- **Fichiers gardés** : `pdf.min.mjs`, `pdf.worker.min.mjs` (`legacy/build/`) et, dans `wasm/`, les
  décodeurs d'images des PDF (JBIG2 des documents scannés, JPEG 2000, profils de couleur), tels quels.
- **Retiré** : `quickjs-eval` (exécution des scripts contenus dans un PDF), les décodeurs sans
  WebAssembly, le visualiseur complet, les polices et tables de caractères (le Hub utilise les
  polices de l'appareil).
- **Rien ne sort** : PDF.js ne reçoit que les octets du PDF ouvert, et la politique de sécurité de
  la page interdit toute connexion hors du Hub. Ni suivi, ni mesure d'audience, ni adresse
  extérieure.
- **Licence** : Apache-2.0 (`LICENSE`), et celles des décodeurs dans `wasm/`.

Mise à jour : télécharger la nouvelle archive, comparer son empreinte à celle du registre
(`npm view pdfjs-dist@<version> dist.integrity`), remplacer ces fichiers, mettre à jour ce texte.
