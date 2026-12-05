# Déménagement des données : retrait

Outil temporaire (4.1.3, décembre 2026) pour passer les données d'ISIS Hub de l'ancien serveur à
celui de l'école. Il a été écrit pour se retirer d'un bloc : tout son code tient dans deux dossiers,
plus quatre endroits repérés par `MIGRATION (temporaire)` dans le reste du Hub.

## Pendant le déménagement

1. Ancien serveur : `MIGRATION=1` dans le `.env`, redémarrer. Admin → Vue d'ensemble →
   « Exporter les données » : un fichier `.chiffre` (AES-256-GCM, clé tirée de `VAULT_PEPPER`),
   illisible et infalsifiable sans le poivre, qu'il ne contient pas. Une fois par démarrage.
2. Nouveau serveur : **même `VAULT_PEPPER`** (transmis à part, jamais avec l'archive ni par mail),
   `ADMIN_USERS` qui contient l'administrateur, `MIGRATION=1`. Admin → « Importer ».
   L'import **remplace toutes les données** du nouveau Hub ; le serveur vérifie l'archive, s'arrête,
   Docker le relance, et l'archive est installée avant l'ouverture des données.
3. Les deux serveurs : `MIGRATION=0` (ou la ligne retirée), redémarrer. L'outil n'existe plus.
4. Effacer l'archive téléchargée (ordinateur, messagerie, clé USB) : chiffrée, mais elle contient
   les données.

## Retirer le code (version suivante)

```bash
git rm -r internal/migration web/js/migration cmd/isis-hub/migration_test.go
git grep -n "MIGRATION (temporaire)"
```

`git grep` montre les 4 endroits à retirer :

- `cmd/isis-hub/main.go` : l'import `isishub/internal/migration` ;
- `cmd/isis-hub/main.go` : `if err := migration.Start(…)` et ses deux lignes suivantes (`return nil, err` et `}`) ;
- `cmd/isis-hub/main.go` : `migration.Mount(mux, migration.Config{…})`, l'appel entier (4 lignes) ;
- `web/js/admin.js` : la ligne `fetch('api/migration/status' …)` à la fin du fichier.

Puis vérifier qu'il ne reste rien :

```bash
git grep -n -i "migration (temporaire)\|internal/migration\|api/migration\|migration/admin.js"
go build ./... && go test ./... && npm test
```

Sur le serveur, après le déploiement de la version sans l'outil : retirer `MIGRATION` du `.env`.
Un dossier `.migration-entrante` ne peut rester dans `DATA_DIR` qu'après un import jamais installé :
le supprimer s'il existe.
