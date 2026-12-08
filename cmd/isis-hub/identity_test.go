package main

// Aucune identité dans les données du serveur. Parcours complet :
//   - l'administrateur ouvre Stages et le simulateur avec des fichiers qui portent des noms
//     d'étudiants ;
//   - une étudiante se sert de tout : sauvegarde, fréquentation, examen, retour signé de force,
//     Stages, offres, simulateur.
// Puis on fouille chaque fichier du dossier de données. Le faux CAS publie aussi l'adresse et le
// nom de l'étudiante : le serveur ne doit garder ni identifiant, ni nom, ni adresse, ni ticket,
// ni clé, ni jeton en clair.

import (
	"crypto/hkdf"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// syncPlace : emplacement et preuve d'accès que la page tire de la clé de compte k (net/sync.js).
func syncPlace(t *testing.T, k string) (id, auth string) {
	raw, err := base64.RawURLEncoding.DecodeString(k)
	if err != nil {
		t.Fatal(err)
	}
	secret, err := hkdf.Key(sha256.New, raw, make([]byte, 32), "isis-hub/sync/v3", 96)
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(secret[:32])
	return hex.EncodeToString(sum[:]), base64.RawURLEncoding.EncodeToString(secret[32:64])
}

func fixture(t *testing.T, name string) json.RawMessage {
	b, err := os.ReadFile(filepath.Join("testdata", name))
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func TestNoIdentityStored(t *testing.T) {
	a, dir := testApp(t)
	paris, _ := time.LoadLocation("Europe/Paris")
	now := time.Now().In(paris)

	boss := newClient(t, a)
	boss.run([]step{
		{name: "connexion admin", method: "POST", path: "/api/admin/cas", body: map[string]string{"ticket": "ST-pbernard-123456789"}, headers: admin, want: 200},
		{name: "dépôt Stages (avec noms d'étudiants)", method: "POST", path: "/api/stages/admin/upload", body: fixture(t, "stages.json"), headers: stg, want: 200},
		{name: "Stages ouvert", method: "POST", path: "/api/stages/admin/enabled", body: map[string]bool{"on": true}, headers: stg, want: 200},
		{name: "dépôt du sondage", method: "POST", path: "/api/salaires/admin/upload", body: fixture(t, "salaires.json"), headers: sal, want: 200},
		{name: "simulateur ouvert", method: "POST", path: "/api/salaires/admin/enabled", body: map[string]bool{"on": true}, headers: sal, want: 200},
		{name: "ambiance", method: "POST", path: "/api/admin/ambiance", body: map[string]string{"id": "noel", "mode": "on"}, headers: admin, want: 200},
		{name: "compte du BDE ajouté", method: "POST", path: "/api/bde/admin/members", body: map[string]string{"user": "lmartin", "role": "Pôle soirées"}, headers: admin, want: 200},
	})

	lea := newClient(t, a)
	code, body := lea.call("POST", "/api/vault/key", map[string]string{"ticket": "ST-lmartin-123456789"})
	var key struct{ K, C string }
	if json.Unmarshal([]byte(body), &key); code != 200 || key.K == "" || key.C == "" {
		t.Fatalf("clé de compte : %d %s", code, body)
	}
	// lmartin est un compte du BDE (pas administrateur) : la page l'apprend avec la clé de compte.
	if !strings.Contains(body, `"bde":true`) || strings.Contains(body, `"admin"`) {
		t.Fatalf("rôles dans la clé de compte : %s", body)
	}
	if _, adminKey := boss.call("POST", "/api/vault/key", map[string]string{"ticket": "ST-pbernard-222222222"}); !strings.Contains(adminKey, `"admin":true`) || strings.Contains(adminKey, `"bde"`) {
		t.Fatalf("rôles de l'administrateur : %s", adminKey)
	}
	// Rôles redemandés à l'ouverture de la page (compte ajouté au BDE après sa connexion) : ni clé, ni
	// preuve, ni quota de clés consommé.
	if code, roles := lea.call("POST", "/api/account/roles", map[string]string{"ticket": "ST-lmartin-333333333"}); code != 200 || !strings.Contains(roles, `"bde":true`) || strings.Contains(roles, `"admin"`) || strings.Contains(roles, `"k"`) || strings.Contains(roles, `"c"`) {
		t.Fatalf("rôles du compte : %d %s", code, roles)
	}
	id, auth := syncPlace(t, key.K)
	data := base64.StdEncoding.EncodeToString([]byte("octets chiffrés dans la page"))
	vault := func(op string, v int, extra map[string]any) map[string]any {
		m := map[string]any{"op": op, "id": id, "auth": auth, "v": v, "s": 3}
		if op == "write" {
			m["data"] = data
		}
		for k, x := range extra {
			m[k] = x
		}
		return m
	}
	token := "AAAAAAAAAAAAAAAAAAAAAA" // jeton du jour (tiré de la clé de compte dans la page)
	lea.run([]step{
		{name: "sauvegarde créée", method: "POST", path: "/api/vault", body: vault("write", 0, map[string]any{"c": key.C}), want: 200},
		{name: "sauvegarde lue", method: "POST", path: "/api/vault", body: vault("read", 0, nil), want: 200},
		{name: "sauvegarde réécrite", method: "POST", path: "/api/vault", body: vault("write", 1, nil), want: 200},
		{name: "visite", method: "POST", path: "/api/ping", body: map[string]any{"first": true, "token": token, "class": "FIE4", "device": "phone", "mode": "app"}, want: 204},
		{name: "rubrique ouverte", method: "POST", path: "/api/ping", body: map[string]any{"token": token, "page": "stages"}, want: 204},
		{name: "examen signalé", method: "POST", path: "/api/exams/vote", body: map[string]any{"class": "FIE4", "uid": "ade-42", "day": now.Format("2006-01-02"), "token": "BBBBBBBBBBBBBBBBBBBBBB", "on": true}, want: 204},
		{name: "retour avec un auteur (page d'avant)", method: "POST", path: "/api/feedback", body: map[string]string{"type": "bug", "zone": "Mails", "title": "Bug", "desc": "Le bouton ne répond pas", "author": "lmartin", "tech": "Safari 18 · écran 390 × 844 · v4.0.0"}, want: 201},
		{name: "Stages : connexion", method: "POST", path: "/api/stages/join", body: map[string]string{"ticket": "ST-lmartin-987654321"}, headers: stg, want: 200},
		{name: "Stages : recherche", method: "GET", path: "/api/stages/index", want: 200},
		{name: "Stages : fiche", method: "GET", path: "/api/stages/structure/e1", want: 200},
		{name: "offre vue", method: "POST", path: "/api/stages/offers/seen", body: map[string]any{"id": 660434, "at": now.Add(-time.Hour).Format("2006-01-02 15:04:05")}, headers: stg, want: 200},
		{name: "simulateur : connexion", method: "POST", path: "/api/salaires/join", body: map[string]string{"ticket": "ST-lmartin-555555555"}, headers: sal, want: 200},
		{name: "simulateur : calcul", method: "POST", path: "/api/salaires/estimate", body: map[string]any{"f": map[string]any{"xp": []int{1}}, "target": "base"}, headers: sal, want: 200},
		{name: "Espace BDE : connexion", method: "POST", path: "/api/bde/join", body: map[string]string{"ticket": "ST-lmartin-444444444"}, headers: bdeH, want: 200, contains: "Pôle soirées"},
		{name: "Espace BDE : publication", method: "POST", path: "/api/bde/events", body: map[string]string{"day": now.AddDate(0, 0, 1).Format("2006-01-02"), "start": "20:30", "end": "23:00", "title": "Soirée des mobilités", "place": "Foyer"}, headers: bdeH, want: 200},
		{name: "événements publics", method: "GET", path: "/api/bde/events", want: 200, contains: "Soirée des mobilités"},
	})
	cookies := []string{}
	for _, v := range lea.cookies {
		cookies = append(cookies, v)
	}
	for _, v := range boss.cookies {
		cookies = append(cookies, v)
	}
	a.flush() // compteurs et votes écrits, comme à l'arrêt

	forbidden := append([]string{
		"lmartin", "pbernard", // identifiants (ticket, CAS, retour, administration)
		"Léa Martin", "lea.martin", "Hugo Bernard", "Inès Garcia", // noms et adresse des étudiants
		"ST-", key.K, auth, // ticket, clé de compte, preuve d'accès en clair
		"écran 390", // taille d'écran
	}, cookies...) // jetons de session en clair
	files := 0
	err := filepath.WalkDir(dir, func(path string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		files++
		raw, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		for _, bad := range forbidden {
			if bad != "" && strings.Contains(string(raw), bad) {
				rel, _ := filepath.Rel(dir, path)
				t.Errorf("%s contient « %s »", rel, bad)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if files < 8 {
		t.Fatalf("seulement %d fichiers écrits : le parcours n'a pas tout exercé", files)
	}
}
