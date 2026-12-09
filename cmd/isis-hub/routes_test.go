package main

// Toutes les routes du serveur assemblé (build), dans l'ordre d'un vrai parcours : sans compte,
// étudiant, administrateur. Garde-fou contre une route ou un service perdu en chemin (le retrait
// du TCG en 4.0.0 avait emporté du câblage voisin côté page). Aucun accès au réseau : faux CAS,
// et les routes qui iraient chercher ADE ou le CROUS ne sont touchées que par une méthode refusée.

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

const testOrigin = "http://hub.test"

// fakeCAS : un ticket « ST-<identifiant>-<chiffres> » est celui de cet identifiant.
func fakeCAS(t *testing.T) string {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		parts := strings.Split(r.URL.Query().Get("ticket"), "-")
		if r.URL.Path != "/cas/serviceValidate" || len(parts) < 3 {
			fmt.Fprint(w, `<cas:serviceResponse xmlns:cas="http://www.yale.edu/tp/cas"><cas:authenticationFailure code="INVALID_TICKET">non</cas:authenticationFailure></cas:serviceResponse>`)
			return
		}
		fmt.Fprintf(w, `<cas:serviceResponse xmlns:cas="http://www.yale.edu/tp/cas"><cas:authenticationSuccess><cas:user>%s</cas:user><cas:attributes><cas:mail>lea.martin@etud.univ-jfc.fr</cas:mail><cas:displayName>Léa Martin</cas:displayName></cas:attributes></cas:authenticationSuccess></cas:serviceResponse>`, parts[1])
	}))
	t.Cleanup(srv.Close)
	return srv.URL
}

// testApp : le serveur complet, sur un dossier de données vide, avec pbernard comme administrateur.
func testApp(t *testing.T) (*app, string) {
	dir := t.TempDir()
	t.Setenv("DEV", "1")
	t.Setenv("DATA_DIR", dir)
	t.Setenv("PUBLIC_ORIGIN", testOrigin)
	t.Setenv("VAULT_PEPPER", strings.Repeat("p", minPepper))
	t.Setenv("ADMIN_USERS", "pbernard")
	t.Setenv("CAS_URL", fakeCAS(t))
	a, err := build()
	if err != nil {
		t.Fatal(err)
	}
	return a, dir
}

// client : un navigateur minimal (cookies gardés, en-têtes du site).
type client struct {
	t       *testing.T
	a       *app
	cookies map[string]string
}

func newClient(t *testing.T, a *app) *client {
	return &client{t: t, a: a, cookies: map[string]string{}}
}

// call envoie une requête ; body est encodé en JSON s'il n'est pas nil. Rend le code et le corps.
func (c *client) call(method, path string, body any, headers ...string) (int, string) {
	c.t.Helper()
	var rd io.Reader
	if body != nil {
		raw, _ := json.Marshal(body)
		rd = strings.NewReader(string(raw))
	}
	r := httptest.NewRequest(method, testOrigin+path, rd)
	r.Header.Set("Origin", testOrigin)
	if body != nil {
		r.Header.Set("Content-Type", "application/json")
	}
	for i := 0; i+1 < len(headers); i += 2 {
		r.Header.Set(headers[i], headers[i+1])
	}
	for k, v := range c.cookies {
		r.AddCookie(&http.Cookie{Name: k, Value: v})
	}
	w := httptest.NewRecorder()
	c.a.handler.ServeHTTP(w, r)
	for _, ck := range w.Result().Cookies() {
		if ck.MaxAge < 0 {
			delete(c.cookies, ck.Name)
		} else {
			c.cookies[ck.Name] = ck.Value
		}
	}
	return w.Code, w.Body.String()
}

// step : une requête et ce qu'on en attend (code, et un extrait du corps si non vide).
type step struct {
	name, method, path string
	body               any
	headers            []string
	want               int
	contains           string
}

func (c *client) run(steps []step) {
	c.t.Helper()
	for _, s := range steps {
		code, body := c.call(s.method, s.path, s.body, s.headers...)
		if code != s.want || (s.contains != "" && !strings.Contains(body, s.contains)) {
			c.t.Errorf("%s : %s %s → %d %.200q (attendu %d, contenant %q)", s.name, s.method, s.path, code, body, s.want, s.contains)
		}
	}
}

var (
	stg   = []string{"X-Hub-Stages", "1"}
	sal   = []string{"X-Hub-Salaires", "1"}
	admin = []string{"X-Hub-Admin", "1"}
	bdeH  = []string{"X-Hub-Bde", "1"}
)

func TestRoutes(t *testing.T) {
	a, _ := testApp(t)
	guest := newClient(t, a)
	guest.run([]step{
		{name: "page d'accueil", method: "GET", path: "/", want: 200, contains: "<title>ISIS Hub</title>"},
		{name: "crédit en bas du Hub", method: "GET", path: "/", want: 200, contains: `<footer class="credit">Imaginé par <a href="https://baudrysouvignet.fr"`},
		{name: "module de la page", method: "GET", path: "/js/main.js", want: 200},
		{name: "page d'administration (fichier du manifeste)", method: "GET", path: "/admin.html", want: 200},
		{name: "administration sans session", method: "GET", path: "/admin", want: http.StatusFound},
		{name: "santé", method: "GET", path: "/healthz", want: 200, contains: "ok"},
		{name: "relais", method: "GET", path: "/wisp/", want: http.StatusUpgradeRequired},
		{name: "menus du CROUS (montés)", method: "POST", path: "/api/crous", want: http.StatusMethodNotAllowed},
		{name: "calendriers (montés)", method: "POST", path: "/calendar/fie4/x.ics", want: http.StatusMethodNotAllowed},
		{name: "calendrier inconnu", method: "GET", path: "/calendar/zzz/x.ics", want: 404},
		{name: "raccourcis et ambiance", method: "GET", path: "/api/content", want: 200, contains: "links"},
		{name: "répartition des classes", method: "GET", path: "/api/classes", want: 200, contains: "FIE4"},
		{name: "maquettes de notes", method: "GET", path: "/api/grades", want: 200},
		{name: "examens de la classe", method: "GET", path: "/api/exams?class=FIE4", want: 200},
		{name: "fréquentation", method: "POST", path: "/api/ping", body: map[string]any{"first": true, "class": "FIE4", "device": "phone", "mode": "app"}, want: http.StatusNoContent},
		{name: "idée envoyée", method: "POST", path: "/api/feedback", body: map[string]string{"type": "idea", "zone": "Mails", "title": "T", "desc": "D"}, want: http.StatusCreated, contains: "token"},
		{name: "mes propositions", method: "POST", path: "/api/feedback/mine", body: map[string]any{"tokens": []string{}}, want: 200},
		{name: "Stages : état", method: "GET", path: "/api/stages/status", want: 200, contains: `"enabled":false`},
		{name: "Stages : sans session", method: "GET", path: "/api/stages/index", want: http.StatusUnauthorized},
		{name: "Stages fermé : connexion refusée", method: "POST", path: "/api/stages/join", body: map[string]string{"ticket": "ST-lmartin-123456789"}, headers: stg, want: 404},
		{name: "simulateur : état", method: "GET", path: "/api/salaires/status", want: 200, contains: `"enabled":false`},
		{name: "simulateur fermé : connexion refusée", method: "POST", path: "/api/salaires/join", body: map[string]string{"ticket": "ST-lmartin-123456789"}, headers: sal, want: 404},
		{name: "clé de compte", method: "POST", path: "/api/vault/key", body: map[string]string{"ticket": "ST-lmartin-123456789"}, want: 200, contains: `"c":`},
		{name: "rôles du compte", method: "POST", path: "/api/account/roles", body: map[string]string{"ticket": "ST-lmartin-123456789"}, want: 200, contains: `"login":"lmartin"`},
		{name: "image d'un mail : adresse refusée", method: "POST", path: "/api/mail/image", body: map[string]string{"url": "file:///etc/passwd"}, want: 400},
		{name: "image d'un mail : réseau interne refusé", method: "POST", path: "/api/mail/image", body: map[string]string{"url": "http://127.0.0.1/a.png"}, want: http.StatusBadGateway},
		{name: "rôles du compte : ticket invalide", method: "POST", path: "/api/account/roles", body: map[string]string{"ticket": "pas-un-ticket"}, want: 400},
		{name: "sauvegarde inconnue", method: "POST", path: "/api/vault", body: map[string]any{"op": "read", "id": strings.Repeat("ab", 32), "auth": strings.Repeat("A", 43), "s": 3}, want: 404},
		{name: "administration : sans session", method: "GET", path: "/api/admin/me", headers: admin, want: http.StatusUnauthorized},
		{name: "administration : identifiant refusé", method: "POST", path: "/api/admin/cas", body: map[string]string{"ticket": "ST-lmartin-123456789"}, headers: admin, want: http.StatusForbidden},
		{name: "TCG retiré", method: "GET", path: "/api/tcg/status", want: 404},
	})

	boss := newClient(t, a)
	boss.run([]step{
		{name: "connexion de l'administrateur", method: "POST", path: "/api/admin/cas", body: map[string]string{"ticket": "ST-pbernard-123456789"}, headers: admin, want: 200},
		{name: "administrateur connecté", method: "GET", path: "/api/admin/me", headers: admin, want: 200, contains: "pbernard"},
		{name: "page d'administration", method: "GET", path: "/admin", want: 200, contains: "<title>Administration · ISIS Hub</title>"},
		{name: "fréquentation", method: "GET", path: "/api/admin/stats", headers: admin, want: 200},
		{name: "retours", method: "GET", path: "/api/admin/feedback", headers: admin, want: 200, contains: `"title":"T"`},
		{name: "raccourcis", method: "POST", path: "/api/admin/links", body: map[string]any{"links": []map[string]string{}}, headers: admin, want: 200},
		{name: "ambiance", method: "POST", path: "/api/admin/ambiance", body: map[string]string{"id": "noel", "mode": "off"}, headers: admin, want: 200},
		{name: "coefficients", method: "GET", path: "/api/admin/grades/coefs", headers: admin, want: 200},
		{name: "Stages : état (admin)", method: "GET", path: "/api/stages/admin/status", headers: stg, want: 200},
		{name: "simulateur : état (admin)", method: "GET", path: "/api/salaires/admin/status", headers: sal, want: 200},
		{name: "Stages fermé : aperçu de l'administrateur", method: "POST", path: "/api/stages/join", body: map[string]string{"ticket": "ST-pbernard-123456789"}, headers: stg, want: 200},
		{name: "déconnexion", method: "POST", path: "/api/admin/logout", headers: admin, want: 200},
		{name: "plus de session", method: "GET", path: "/api/admin/me", headers: admin, want: http.StatusUnauthorized},
	})
}

// L'adresse de retour de /admin sans session : l'accueil, qui fait valider l'identité par le CAS.
func TestAdminRedirect(t *testing.T) {
	a, _ := testApp(t)
	r := httptest.NewRequest("GET", testOrigin+"/admin", nil)
	w := httptest.NewRecorder()
	a.handler.ServeHTTP(w, r)
	if loc, _ := url.Parse(w.Header().Get("Location")); w.Code != http.StatusFound || loc.Fragment != "admin" {
		t.Fatalf("/admin : %d %q", w.Code, w.Header().Get("Location"))
	}
}

// Insertion pro (offres, stages des anciens, simulateur) : réservé aux étudiants connectés. Même
// ouvert par l'administration, rien ne se lit sans une session tirée d'un ticket validé par
// l'université ; seul l'état (ouvert ou non) est public, pour montrer l'onglet.
func TestInsertionProNeedsSignIn(t *testing.T) {
	a, _ := testApp(t)
	newClient(t, a).run([]step{
		{name: "connexion admin", method: "POST", path: "/api/admin/cas", body: map[string]string{"ticket": "ST-pbernard-123456789"}, headers: admin, want: 200},
		{name: "dépôt Stages", method: "POST", path: "/api/stages/admin/upload", body: fixture(t, "stages.json"), headers: stg, want: 200},
		{name: "Stages ouvert", method: "POST", path: "/api/stages/admin/enabled", body: map[string]bool{"on": true}, headers: stg, want: 200},
		{name: "dépôt du sondage", method: "POST", path: "/api/salaires/admin/upload", body: fixture(t, "salaires.json"), headers: sal, want: 200},
		{name: "simulateur ouvert", method: "POST", path: "/api/salaires/admin/enabled", body: map[string]bool{"on": true}, headers: sal, want: 200},
	})
	guest := newClient(t, a)
	guest.run([]step{
		{name: "Stages : état public", method: "GET", path: "/api/stages/status", want: 200, contains: `"enabled":true`},
		{name: "simulateur : état public", method: "GET", path: "/api/salaires/status", want: 200, contains: `"enabled":true`},
		{name: "stages des anciens sans session", method: "GET", path: "/api/stages/index", want: http.StatusUnauthorized},
		{name: "fiche d'une structure sans session", method: "GET", path: "/api/stages/structure/e1", want: http.StatusUnauthorized},
		{name: "offre vue sans session", method: "POST", path: "/api/stages/offers/seen", body: map[string]any{"id": 660434, "at": "2026-12-02 10:17:13"}, headers: stg, want: http.StatusUnauthorized},
		{name: "villes des offres sans session", method: "POST", path: "/api/stages/offers/places", body: map[string]any{"cities": []any{}}, headers: stg, want: http.StatusUnauthorized},
		{name: "simulateur sans session", method: "GET", path: "/api/salaires/info", want: http.StatusUnauthorized},
		{name: "calcul sans session", method: "POST", path: "/api/salaires/estimate", body: map[string]any{"f": map[string]any{"xp": []int{1}}, "target": "base"}, headers: sal, want: http.StatusUnauthorized},
		{name: "faux ticket refusé par l'université", method: "POST", path: "/api/stages/join", body: map[string]string{"ticket": "ST-987654321"}, headers: stg, want: http.StatusForbidden},
		{name: "toujours rien après un faux ticket", method: "GET", path: "/api/stages/index", want: http.StatusUnauthorized},
	})
	if len(guest.cookies) != 0 {
		t.Fatalf("aucun cookie de session pour un visiteur : %v", guest.cookies)
	}
}
