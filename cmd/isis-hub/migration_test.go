package main

// MIGRATION (temporaire) : tests du déménagement des données, à retirer avec internal/migration
// (voir internal/migration/RETRAIT.md). Ce fichier se supprime en entier.

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"isishub/internal/migration"
)

const marker = "MIGRATION (temporaire)"

// Le retrait doit rester mécanique : le code du déménagement ne touche le reste qu'aux lignes
// marquées, et nulle part ailleurs.
func TestMigrationHooks(t *testing.T) {
	want := map[string]int{"cmd/isis-hub/main.go": 3, "web/js/admin.js": 1}
	got := map[string]int{}
	root := filepath.Join("..", "..")
	filepath.WalkDir(root, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(root, path)
		rel = filepath.ToSlash(rel)
		if d.IsDir() {
			if strings.HasPrefix(d.Name(), ".") && rel != "." || d.Name() == "node_modules" || rel == "internal/migration" || rel == "web/js/migration" {
				return filepath.SkipDir
			}
			return nil
		}
		if rel == "cmd/isis-hub/migration_test.go" || !strings.Contains(".go .js .html .css .json .md .yml .yaml Dockerfile", filepath.Ext(d.Name())) {
			return nil
		}
		raw, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		for _, line := range strings.Split(string(raw), "\n") {
			uses := strings.Contains(line, "internal/migration") || strings.Contains(line, "migration.Start") || strings.Contains(line, "migration.Mount") || strings.Contains(line, "migration.Config") || strings.Contains(line, "migration/admin.js") || strings.Contains(line, "api/migration")
			if strings.Contains(line, marker) {
				got[rel]++
			} else if uses && (strings.HasSuffix(rel, ".go") || strings.HasSuffix(rel, ".js")) {
				t.Errorf("%s : ligne liée au déménagement sans repère « %s » : %s", rel, marker, strings.TrimSpace(line))
			}
		}
		return nil
	})
	for f, n := range want {
		if got[f] != n {
			t.Errorf("%s : %d repère(s), attendu %d", f, got[f], n)
		}
	}
	for f := range got {
		if _, ok := want[f]; !ok {
			t.Errorf("%s : repère inattendu", f)
		}
	}
}

// Sans MIGRATION=1, le serveur complet n'a pas l'outil, même pour l'administrateur.
func TestMigrationOffByDefault(t *testing.T) {
	t.Setenv("MIGRATION", "")
	a, _ := testApp(t)
	c := newClient(t, a)
	c.run([]step{
		{name: "connexion de l'administrateur", method: "POST", path: "/api/admin/cas", body: map[string]string{"ticket": "ST-pbernard-123456789"}, headers: admin, want: 200},
		{name: "état", method: "GET", path: "/api/migration/status", headers: admin, want: http.StatusNotFound},
		{name: "export", method: "POST", path: "/api/migration/export", headers: admin, want: http.StatusNotFound},
		{name: "import", method: "POST", path: "/api/migration/import", headers: admin, want: http.StatusNotFound},
	})
}

// Deux Hubs complets, même poivre : ce qui est enregistré sur l'ancien se retrouve sur le nouveau
// après export, import et redémarrage, à la place de ce que le nouveau avait.
func TestMigrationTwoServers(t *testing.T) {
	t.Setenv("MIGRATION", "1")
	restarted := make(chan struct{}, 1)
	migration.Restart = func() { restarted <- struct{}{} }
	t.Cleanup(func() { migration.Restart = func() { os.Exit(3) } })

	old, oldDir := testApp(t)
	oc := newClient(t, old)
	oc.run([]step{
		{name: "connexion de l'administrateur", method: "POST", path: "/api/admin/cas", body: map[string]string{"ticket": "ST-pbernard-123456789"}, headers: admin, want: 200},
		{name: "un raccourci", method: "POST", path: "/api/admin/links", body: map[string]any{"links": []map[string]string{{"id": "moodle", "title": "Moodle déménagé", "subtitle": "Cours", "url": "https://moodle.example.fr/"}}}, headers: admin, want: 200},
		{name: "un retour", method: "POST", path: "/api/feedback", body: map[string]string{"type": "idea", "zone": "Mails", "title": "Garder mes données", "desc": "Après le déménagement"}, want: http.StatusCreated},
		{name: "un compte du BDE", method: "POST", path: "/api/bde/admin/members", body: map[string]string{"user": "lmartin", "role": "Pôle soirées"}, headers: admin, want: 200},
		{name: "état", method: "GET", path: "/api/migration/status", headers: admin, want: 200, contains: `"hasData":true`},
	})
	// 4.3 : un événement publié depuis l'Espace BDE, par ce compte.
	paris, _ := time.LoadLocation("Europe/Paris")
	tomorrow := time.Now().In(paris).AddDate(0, 0, 1).Format("2006-01-02")
	newClient(t, old).run([]step{
		{name: "Espace BDE : connexion", method: "POST", path: "/api/bde/join", body: map[string]string{"ticket": "ST-lmartin-444444444"}, headers: bdeH, want: 200, contains: "Pôle soirées"},
		{name: "Espace BDE : publication", method: "POST", path: "/api/bde/events", body: map[string]string{"day": tomorrow, "start": "20:30", "end": "23:00", "title": "Soirée déménagée", "place": "Foyer"}, headers: bdeH, want: 200},
	})
	// Export : réponse binaire, lue à la main.
	r := httptest.NewRequest("POST", testOrigin+"/api/migration/export", nil)
	r.Header.Set("Origin", testOrigin)
	r.Header.Set("X-Hub-Admin", "1")
	for k, v := range oc.cookies {
		r.AddCookie(&http.Cookie{Name: k, Value: v})
	}
	w := httptest.NewRecorder()
	old.handler.ServeHTTP(w, r)
	if w.Code != 200 || w.Header().Get("Content-Type") != "application/octet-stream" {
		t.Fatalf("export : %d %.200s", w.Code, w.Body)
	}
	archive := w.Body.Bytes()

	neuf, newDir := testApp(t)
	nc := newClient(t, neuf)
	nc.run([]step{{name: "connexion de l'administrateur", method: "POST", path: "/api/admin/cas", body: map[string]string{"ticket": "ST-pbernard-123456789"}, headers: admin, want: 200},
		{name: "Hub neuf", method: "GET", path: "/api/migration/status", headers: admin, want: 200, contains: `"hasData":false`},
		{name: "une donnée du nouveau serveur", method: "POST", path: "/api/admin/links", body: map[string]any{"links": []map[string]string{{"id": "neuf", "title": "Lien du nouveau serveur", "subtitle": "x", "url": "https://neuf.example.fr/"}}}, headers: admin, want: 200},
		{name: "le nouveau a des données", method: "GET", path: "/api/migration/status", headers: admin, want: 200, contains: `"hasData":true`},
	})
	r = httptest.NewRequest("POST", testOrigin+"/api/migration/import", bytes.NewReader(archive))
	r.Header.Set("Origin", testOrigin)
	r.Header.Set("X-Hub-Admin", "1")
	r.Header.Set("Content-Type", "application/octet-stream")
	for k, v := range nc.cookies {
		r.AddCookie(&http.Cookie{Name: k, Value: v})
	}
	w = httptest.NewRecorder()
	neuf.handler.ServeHTTP(w, r)
	if w.Code != 200 {
		t.Fatalf("import : %d %s", w.Code, w.Body)
	}
	select {
	case <-restarted:
	case <-time.After(3 * time.Second):
		t.Fatal("pas de redémarrage")
	}
	// Redémarrage : même dossier, même poivre.
	t.Setenv("DATA_DIR", newDir)
	again, err := build()
	if err != nil {
		t.Fatal(err)
	}
	ac := newClient(t, again)
	// Comparés avant toute connexion (une connexion au BDE ajoute sa session à bde.json).
	for _, f := range []string{"content.json", "feedback.json", "bde.json"} {
		a, _ := os.ReadFile(filepath.Join(oldDir, f))
		b, _ := os.ReadFile(filepath.Join(newDir, f))
		if len(a) == 0 || !bytes.Equal(a, b) {
			t.Errorf("%s : différent après le déménagement", f)
		}
	}
	ac.run([]step{
		{name: "raccourci retrouvé", method: "GET", path: "/api/content", want: 200, contains: "Moodle déménagé"},
		{name: "événement du BDE retrouvé", method: "GET", path: "/api/bde/events", want: 200, contains: "Soirée déménagée"},
		{name: "connexion de l'administrateur", method: "POST", path: "/api/admin/cas", body: map[string]string{"ticket": "ST-pbernard-123456789"}, headers: admin, want: 200},
		{name: "retour retrouvé", method: "GET", path: "/api/admin/feedback", headers: admin, want: 200, contains: "Garder mes données"},
		{name: "compte du BDE retrouvé", method: "GET", path: "/api/bde/admin", headers: admin, want: 200, contains: "Pôle soirées"},
	})
	// Même poivre : l'empreinte de l'identifiant est la même, le compte du BDE est toujours reconnu
	// (menu Espace BDE à la connexion, et connexion à l'Espace BDE).
	lea := newClient(t, again)
	if code, roles := lea.call("POST", "/api/account/roles", map[string]string{"ticket": "ST-lmartin-555555555"}); code != 200 || !strings.Contains(roles, `"bde":true`) {
		t.Fatalf("rôles après le déménagement : %d %s", code, roles)
	}
	lea.run([]step{{name: "Espace BDE après le déménagement", method: "POST", path: "/api/bde/join", body: map[string]string{"ticket": "ST-lmartin-666666666"}, headers: bdeH, want: 200, contains: "Pôle soirées"}})
	if _, body := ac.call("GET", "/api/content", nil); strings.Contains(body, "nouveau serveur") {
		t.Error("les données du nouveau serveur devaient être remplacées")
	}
}
