package feedback

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"isishub/internal/calendar"
)

func defaults(t *testing.T) calendar.Data {
	t.Helper()
	raw, err := os.ReadFile("../../web/data/classes.json")
	if err != nil {
		t.Fatal(err)
	}
	var d calendar.Data
	if err := json.Unmarshal(raw, &d); err != nil {
		t.Fatal(err)
	}
	return d
}

func contentService(t *testing.T) (*Service, *ContentStore, *http.Cookie, string) {
	t.Helper()
	dir := t.TempDir()
	store, _ := Open(dir)
	content, err := OpenContent(dir, defaults(t))
	if err != nil {
		t.Fatal(err)
	}
	s := New(Config{Store: store, Content: content, AdminUsers: []string{"pbernard"}, CASValidate: fakeCAS, AllowedOrigins: []string{origin}})
	return s, content, adminCookie(t, s), dir
}

func TestDefaultClassesAreValid(t *testing.T) {
	if err := defaults(t).Validate(); err != nil {
		t.Fatal(err)
	}
}

func TestClassesEditedInAdmin(t *testing.T) {
	s, content, cookie, dir := contentService(t)
	admin := map[string]string{"X-Hub-Admin": "1"}
	changed := 0
	content.OnChange = func(calendar.Data) { changed++ }

	d := defaults(t)
	fie4 := d.Classes["FIE4"]
	fie4.Tracks["ia"] = append(fie4.Tracks["ia"], "E4-1-NOUV-1")
	d.Classes["FIE4"] = fie4
	if rec := call(s, "POST", "/api/admin/classes", d, admin); rec.Code != http.StatusUnauthorized {
		t.Fatalf("sans session : %d", rec.Code)
	}
	if rec := call(s, "POST", "/api/admin/classes", d, admin, cookie); rec.Code != http.StatusOK {
		t.Fatalf("enregistrement : %d %s", rec.Code, rec.Body)
	}
	if changed != 1 || !strings.Contains(call(s, "GET", "/api/classes", nil, nil).Body.String(), "E4-1-NOUV-1") {
		t.Fatal("la nouvelle répartition doit être publiée et appliquée aux calendriers")
	}
	// Relue au redémarrage.
	again, err := OpenContent(dir, defaults(t))
	if err != nil || !strings.Contains(strings.Join(again.Classes().Classes["FIE4"].Tracks["ia"], ","), "E4-1-NOUV-1") {
		t.Fatalf("relecture : %v", err)
	}

	bad := []func(*calendar.Data){
		func(d *calendar.Data) { d.ProjectID = 0 },
		func(d *calendar.Data) { d.Season.First = "2027-09-01" },
		func(d *calendar.Data) { c := d.Classes["FIE4"]; c.Filter = "inconnu"; d.Classes["FIE4"] = c },
		func(d *calendar.Data) {
			c := d.Classes["FIE4"]
			c.Tracks["ia"] = []string{"<script>"}
			d.Classes["FIE4"] = c
		},
		func(d *calendar.Data) { c := d.Classes["FIA3"]; c.Resources = nil; d.Classes["FIA3"] = c },
		func(d *calendar.Data) { d.Classes["fie9"] = d.Classes["FIA3"] },
		func(d *calendar.Data) { c := d.Classes["FIE5"]; c.CodeYear = 0; d.Classes["FIE5"] = c },
	}
	for i, mutate := range bad {
		d := defaults(t)
		mutate(&d)
		if rec := call(s, "POST", "/api/admin/classes", d, admin, cookie); rec.Code != http.StatusBadRequest {
			t.Errorf("répartition invalide n°%d acceptée : %d", i+1, rec.Code)
		}
	}
	if changed != 1 {
		t.Error("une répartition refusée ne doit rien changer")
	}
}

func TestLinks(t *testing.T) {
	s, _, cookie, _ := contentService(t)
	admin := map[string]string{"X-Hub-Admin": "1"}
	bad := []map[string]string{{"title": "x", "url": "javascript:alert(1)"}, {"title": "x", "url": "http://exemple.fr"}, {"title": "", "url": "https://exemple.fr"}}
	for _, l := range bad {
		if rec := call(s, "POST", "/api/admin/links", map[string]any{"links": []map[string]string{l}}, admin, cookie); rec.Code != http.StatusBadRequest {
			t.Errorf("%v : %d, attendu 400", l, rec.Code)
		}
	}
	ok := call(s, "POST", "/api/admin/links", map[string]any{"links": []map[string]string{{"title": "Izly", "subtitle": "Resto U", "url": "https://www.izly.fr"}}}, admin, cookie)
	if ok.Code != http.StatusOK || !strings.Contains(call(s, "GET", "/api/content", nil, nil).Body.String(), "izly") {
		t.Fatalf("raccourcis : %d %s", ok.Code, ok.Body)
	}
	if rec := call(s, "POST", "/api/admin/links", map[string]any{"links": []map[string]string{}}, admin); rec.Code != http.StatusUnauthorized {
		t.Errorf("sans session : %d", rec.Code)
	}
}

// Ambiances de saison : réservées à l'administration, absentes de la réponse publique tant qu'elles
// sont coupées (rien ne laisse deviner qu'elles existent), programmables chaque année sans année
// (« MM-JJ »), gardées au redémarrage avec leurs dates même coupées, raccourcis intacts.
func TestAmbiance(t *testing.T) {
	s, _, cookie, dir := contentService(t)
	admin := map[string]string{"X-Hub-Admin": "1"}
	public := func() string { return call(s, "GET", "/api/content", nil, nil).Body.String() }
	set := func(body map[string]string) *httptest.ResponseRecorder {
		return call(s, "POST", "/api/admin/ambiance", body, admin, cookie)
	}
	if p := public(); strings.Contains(p, "seasons") || strings.Contains(p, "noel") {
		t.Fatalf("ambiance visible alors qu'elle est coupée : %s", p)
	}
	if rec := call(s, "POST", "/api/admin/ambiance", map[string]string{"id": "noel", "mode": "on"}, admin); rec.Code != http.StatusUnauthorized {
		t.Errorf("sans session : %d", rec.Code)
	}
	if rec := call(s, "GET", "/api/admin/ambiance", nil, admin); rec.Code != http.StatusUnauthorized {
		t.Errorf("lecture sans session : %d", rec.Code)
	}
	for _, bad := range []map[string]string{
		{"id": "carnaval", "mode": "on"},
		{"id": "noel", "mode": "parfois"},
		{"id": "noel", "mode": "auto", "from": "12-01", "to": "12-32"},
		{"id": "noel", "mode": "auto", "from": "02-30", "to": "03-01"},
		{"id": "noel", "mode": "auto", "from": "2026-12-01", "to": "12-31"},
	} {
		if rec := set(bad); rec.Code != http.StatusBadRequest {
			t.Errorf("%v : %d, attendu 400", bad, rec.Code)
		}
	}
	call(s, "POST", "/api/admin/links", map[string]any{"links": []map[string]string{{"title": "Izly", "url": "https://www.izly.fr"}}}, admin, cookie)
	if rec := set(map[string]string{"id": "noel", "mode": "auto", "from": "12-01", "to": "12-31"}); rec.Code != http.StatusOK {
		t.Fatalf("programmer : %d %s", rec.Code, rec.Body)
	}
	if rec := set(map[string]string{"id": "nouvelan", "mode": "auto", "from": "12-31", "to": "01-10"}); rec.Code != http.StatusOK {
		t.Fatalf("à cheval sur deux années : %d %s", rec.Code, rec.Body)
	}
	if p := public(); !strings.Contains(p, `"noel":{"mode":"auto","from":"12-01","to":"12-31"}`) || !strings.Contains(p, `"nouvelan"`) || !strings.Contains(p, "izly") {
		t.Fatalf("après programmation : %s", p)
	}
	set(map[string]string{"id": "nouvelan", "mode": "off", "from": "12-31", "to": "01-10"})
	if p := public(); strings.Contains(p, "nouvelan") {
		t.Fatalf("coupée mais visible : %s", p)
	}
	all := call(s, "GET", "/api/admin/ambiance", nil, admin, cookie).Body.String()
	if !strings.Contains(all, `"nouvelan":{"mode":"off","from":"12-31","to":"01-10"}`) {
		t.Fatalf("une ambiance coupée garde ses dates pour l'administration : %s", all)
	}
	again, err := OpenContent(dir, defaults(t))
	if err != nil || again.Get().Seasons["noel"].Mode != "auto" || again.Seasons()["nouvelan"].From != "12-31" || len(again.Get().Links) != 1 {
		t.Fatalf("au redémarrage : %+v %v", again.Get(), err)
	}
	set(map[string]string{"id": "noel", "mode": "off"})
	if p := public(); strings.Contains(p, "seasons") || !strings.Contains(p, "izly") {
		t.Fatalf("après arrêt : %s", p)
	}
}

// Avant la 4.1.1, l'ambiance de Noël s'allumait à la main (« ambiance »: « noel ») : elle devient
// programmée du 1er au 31 décembre, et le Nouvel An du 1er au 10 janvier, chaque année ; une fois
// enregistré, le nouveau réglage n'est plus touché.
func TestAmbianceFromBefore411(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "content.json"), []byte(`{"links":[],"ambiance":"noel"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	c, err := OpenContent(dir, defaults(t))
	if err != nil {
		t.Fatal(err)
	}
	if got := c.Get().Seasons["noel"]; got != (Season{Mode: "auto", From: "12-01", To: "12-31"}) {
		t.Fatalf("Noël d'avant la 4.1.1 : %+v", got)
	}
	if got := c.Get().Seasons["nouvelan"]; got != (Season{Mode: "auto", From: "01-01", To: "01-10"}) {
		t.Fatalf("Nouvel An après la reprise : %+v", got)
	}
	if err := c.SetSeason("nouvelan", Season{Mode: "off"}); err != nil {
		t.Fatal(err)
	}
	again, err := OpenContent(dir, defaults(t))
	if err != nil || again.Get().Seasons["nouvelan"].Mode != "" || again.Seasons()["nouvelan"].Mode != "off" {
		t.Fatalf("la reprise ne revient pas une fois réglé : %+v %v", again.Seasons(), err)
	}
}
