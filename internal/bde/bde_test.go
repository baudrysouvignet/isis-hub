package bde

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"isishub/internal/cas"
)

const origin = "https://hub.test"

// Lundi 7 décembre 2026, midi à Paris.
var now = time.Date(2026, 12, 7, 11, 0, 0, 0, time.UTC)

func store(t *testing.T) (*Store, string) {
	dir := t.TempDir()
	s, err := Open(dir, strings.Repeat("p", 40))
	if err != nil {
		t.Fatal(err)
	}
	s.now = func() time.Time { return now }
	return s, dir
}

func ev(day, start, end, title string) Event {
	return Event{Day: day, Start: start, End: end, Title: title, Place: "Foyer"}
}

func TestMembersAreFingerprints(t *testing.T) {
	s, dir := store(t)
	m, err := s.AddMember(" LMartin ", "Pôle soirées")
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(filepath.Join(dir, file))
	if bytes.Contains(bytes.ToLower(raw), []byte("lmartin")) {
		t.Fatal("l'identifiant est gardé en clair")
	}
	if _, ok := s.IsMember("lmartin"); !ok {
		t.Fatal("même compte, casse différente")
	}
	if _, ok := s.IsMember("pbernard"); ok {
		t.Fatal("autre compte accepté")
	}
	// Autre poivre : autres empreintes (une copie de bde.json ne se recoupe pas ailleurs).
	other, _ := Open(t.TempDir(), strings.Repeat("q", 40))
	if other.Fingerprint("lmartin") == m.ID {
		t.Fatal("empreinte indépendante du poivre")
	}
	for _, bad := range []string{"", "lea.martin@etud.univ-jfc.fr", "a b", "x/y"} {
		if _, err := s.AddMember(bad, "Rôle"); err == nil {
			t.Errorf("identifiant %q accepté", bad)
		}
	}
	if _, err := s.AddMember("lmartin", ""); err == nil {
		t.Error("rôle vide accepté")
	}
	// Ré-ajout : le rôle change, pas de doublon.
	s.AddMember("lmartin", "Présidence")
	if ms := s.Members(); len(ms) != 1 || ms[0].Role != "Présidence" {
		t.Fatalf("membres : %+v", ms)
	}
}

func TestEventsNeverOverlap(t *testing.T) {
	s, _ := store(t)
	a, err := s.Save(ev("2026-12-07", "20:30", "23:30", "Soirée des mobilités"), "Pôle soirées")
	if err != nil {
		t.Fatal(err)
	}
	var clash ErrOverlap
	if _, err := s.Save(ev("2026-12-07", "21:00", "23:00", "Soirée Noël"), "x"); !errors.As(err, &clash) || clash.With.ID != a.ID {
		t.Fatalf("chevauchement accepté : %v", err)
	}
	if _, err := s.Save(ev("2026-12-07", "18:15", "20:30", "Apéro"), "x"); err != nil {
		t.Fatalf("bout à bout refusé : %v", err)
	}
	if _, err := s.Save(ev("2026-12-08", "21:00", "23:00", "Autre jour"), "x"); err != nil {
		t.Fatal(err)
	}
	// Modifier un événement sur son propre créneau : pas un chevauchement avec lui-même.
	a.Title = "Soirée des mobilités (salle changée)"
	if _, err := s.Save(a, "x"); err != nil {
		t.Fatal(err)
	}
	if got := s.Events(true); len(got) != 3 || got[0].Start != "18:15" || got[0].By != "" {
		t.Fatalf("liste publique : %+v", got)
	}
	if s.Events(false)[0].By != "x" {
		t.Fatal("l'administration voit qui a publié")
	}
}

func TestEventValidation(t *testing.T) {
	s, _ := store(t)
	cases := map[string]Event{
		"sans titre":      ev("2026-12-07", "20:00", "22:00", " "),
		"jour passé":      ev("2026-12-06", "20:00", "22:00", "x"),
		"fin avant début": ev("2026-12-07", "22:00", "20:00", "x"),
		"heure invalide":  ev("2026-12-07", "25:00", "26:00", "x"),
		"trop loin":       ev("2028-01-01", "20:00", "22:00", "x"),
		"lien http":       {Day: "2026-12-08", Start: "20:00", End: "22:00", Title: "x", Link: "http://exemple.fr"},
		"lien javascript": {Day: "2026-12-08", Start: "20:00", End: "22:00", Title: "x", Link: "javascript:alert(1)"},
		"balise":          ev("2026-12-07", "20:00", "22:00", "<script>"),
		"titre trop long": ev("2026-12-07", "20:00", "22:00", strings.Repeat("a", 61)),
	}
	for name, e := range cases {
		if _, err := s.Save(e, "x"); err == nil {
			t.Errorf("%s : accepté", name)
		}
	}
	ok := Event{Day: "2026-12-08", Start: "20:00", End: "22:00", Title: "  Soirée   Noël ", Link: "https://billetterie.exemple.fr/noel"}
	e, err := s.Save(ok, "x")
	if err != nil || e.Title != "Soirée Noël" {
		t.Fatalf("%+v %v", e, err)
	}
}

func TestPastEventsDisappear(t *testing.T) {
	s, _ := store(t)
	s.Save(ev("2026-12-07", "20:00", "22:00", "Ce soir"), "x")
	s.Save(ev("2026-12-09", "20:00", "22:00", "Mercredi"), "x")
	now = now.Add(48 * time.Hour) // mercredi
	defer func() { now = now.Add(-48 * time.Hour) }()
	got := s.Events(true)
	if len(got) != 1 || got[0].Title != "Mercredi" {
		t.Fatalf("%+v", got)
	}
}

func TestEndedEventsDisappearAtTheirEnd(t *testing.T) {
	s, _ := store(t)
	s.Save(ev("2026-12-07", "12:30", "13:45", "Vente de crêpes"), "x") // il est midi (Paris)
	s.Save(ev("2026-12-07", "20:00", "22:00", "Ce soir"), "x")
	if got := s.Events(true); len(got) != 2 {
		t.Fatalf("%+v", got)
	}
	now = now.Add(2 * time.Hour) // 14 h : la vente est finie
	defer func() { now = now.Add(-2 * time.Hour) }()
	if got := s.Events(true); len(got) != 1 || got[0].Title != "Ce soir" {
		t.Fatalf("événement terminé encore listé : %+v", got)
	}
	if _, err := s.Save(ev("2026-12-07", "09:00", "10:00", "Déjà fini"), "x"); err == nil {
		t.Fatal("un événement déjà terminé est accepté")
	}
}

// ------------------------------------------------------------ HTTP

func service(t *testing.T, admin *bool) (*Service, *Store) {
	s, _ := store(t)
	svc := (&Service{
		Store: s,
		CASValidate: func(_ context.Context, ticket string) (cas.Identity, error) {
			parts := strings.Split(ticket, "-")
			if len(parts) < 3 {
				return cas.Identity{}, errors.New("refusé")
			}
			return cas.Identity{User: parts[1]}, nil
		},
		IsAdmin:        func(*http.Request) bool { return *admin },
		AllowedOrigins: []string{origin},
	}).Init()
	return svc, s
}

type client struct {
	t      *testing.T
	h      http.Handler
	cookie string
}

func (c *client) do(method, path string, body any, hdr ...string) (int, string) {
	c.t.Helper()
	var rd *bytes.Reader
	if body != nil {
		raw, _ := json.Marshal(body)
		rd = bytes.NewReader(raw)
	} else {
		rd = bytes.NewReader(nil)
	}
	r := httptest.NewRequest(method, origin+path, rd)
	r.Header.Set("Origin", origin)
	r.Header.Set("Content-Type", "application/json")
	for i := 0; i+1 < len(hdr); i += 2 {
		r.Header.Set(hdr[i], hdr[i+1])
	}
	if c.cookie != "" {
		r.AddCookie(&http.Cookie{Name: cookieName, Value: c.cookie})
	}
	w := httptest.NewRecorder()
	c.h.ServeHTTP(w, r)
	for _, ck := range w.Result().Cookies() {
		if ck.Name == cookieName {
			c.cookie = ck.Value
		}
	}
	return w.Code, w.Body.String()
}

func TestHTTP(t *testing.T) {
	admin := false
	svc, _ := service(t, &admin)
	bde := []string{csrfHeader, "1"}
	adm := []string{adminHeader, "1"}
	student := &client{t: t, h: svc}
	steps := []struct {
		name         string
		c            *client
		method, path string
		body         any
		hdr          []string
		want         int
		contains     string
	}{
		{"liste publique", student, "GET", "/api/bde/events", nil, nil, 200, `"events":[]`},
		{"ajout sans administration", student, "POST", "/api/bde/admin/members", map[string]string{"user": "lmartin", "role": "Pôle soirées"}, adm, 403, ""},
		{"publication sans session", student, "POST", "/api/bde/events", ev("2026-12-07", "20:30", "23:30", "Soirée"), bde, 401, ""},
		{"connexion d'un compte hors BDE", student, "POST", "/api/bde/join", map[string]string{"ticket": "ST-lmartin-123456789"}, bde, 403, "ne fait pas partie du BDE"},
	}
	for _, s := range steps {
		if code, body := s.c.do(s.method, s.path, s.body, s.hdr...); code != s.want || !strings.Contains(body, s.contains) {
			t.Errorf("%s : %d %s", s.name, code, body)
		}
	}
	admin = true
	ac := &client{t: t, h: svc}
	if code, body := ac.do("POST", "/api/bde/admin/members", map[string]string{"user": "lmartin", "role": "Pôle soirées"}, adm...); code != 200 || strings.Contains(body, "lmartin") {
		t.Fatalf("ajout : %d %s", code, body)
	}
	if code, _ := ac.do("POST", "/api/bde/admin/members", map[string]string{"user": "x", "role": "y"}, "Origin", "https://evil.test", adminHeader, "1"); code != 403 {
		t.Fatalf("autre site : %d", code)
	}
	admin = false

	m := &client{t: t, h: svc}
	if code, body := m.do("POST", "/api/bde/join", map[string]string{"ticket": "ST-lmartin-123456789"}, bde...); code != 200 || !strings.Contains(body, "Pôle soirées") {
		t.Fatalf("connexion du BDE : %d %s", code, body)
	}
	if code, _ := m.do("POST", "/api/bde/events", ev("2026-12-07", "20:30", "23:30", "Soirée"), "Origin", origin); code != 403 {
		t.Fatalf("sans en-tête : %d", code)
	}
	if code, body := m.do("POST", "/api/bde/events", ev("2026-12-07", "20:30", "23:30", "Soirée des mobilités"), bde...); code != 200 {
		t.Fatalf("publication : %d %s", code, body)
	}
	if code, body := m.do("POST", "/api/bde/events", ev("2026-12-07", "21:00", "22:00", "Autre"), bde...); code != 409 || !strings.Contains(body, "Chevauche") || strings.Contains(body, "Pôle") {
		t.Fatalf("chevauchement : %d %s", code, body)
	}
	if code, body := student.do("GET", "/api/bde/events", nil); code != 200 || !strings.Contains(body, "Soirée des mobilités") || strings.Contains(body, "Pôle soirées") {
		t.Fatalf("liste publique : %d %s", code, body)
	}

	// L'administration retire le compte : sa session ne vaut plus rien.
	admin = true
	_, list := ac.do("GET", "/api/bde/admin", nil)
	var got struct{ Members []Member }
	json.Unmarshal([]byte(list), &got)
	if len(got.Members) != 1 {
		t.Fatalf("%s", list)
	}
	if code, _ := ac.do("POST", "/api/bde/admin/members/remove", map[string]string{"id": got.Members[0].ID}, adm...); code != 200 {
		t.Fatal("retrait")
	}
	admin = false
	if code, _ := m.do("GET", "/api/bde/me", nil); code != 401 {
		t.Fatalf("session d'un compte retiré : %d", code)
	}
}

func TestHardening(t *testing.T) {
	s, _ := store(t)
	for name, title := range map[string]string{"inversion": "Soirée‮", "invisible": "Soi​ree", "nul": "x\x00y"} {
		if _, err := s.Save(ev("2026-12-08", "20:00", "21:00", title), "x"); err == nil {
			t.Errorf("titre %s accepté", name)
		}
	}
	e := Event{Day: "2026-12-08", Start: "20:00", End: "21:00", Title: "Soirée", Desc: "Ligne 1\nLigne 2"}
	if _, err := s.Save(e, "x"); err != nil {
		t.Fatalf("retour à la ligne refusé dans la description : %v", err)
	}
	pub := s.Events(true)
	raw, _ := json.Marshal(pub)
	if bytes.Contains(raw, []byte(`"created"`)) || bytes.Contains(raw, []byte(`"by"`)) {
		t.Fatalf("liste publique : %s", raw)
	}
	// 10 sessions au plus par compte : la plus ancienne laisse sa place.
	m, _ := s.AddMember("lmartin", "Pôle soirées")
	first, _ := s.NewSession(m.ID)
	for i := 0; i < 12; i++ {
		now = now.Add(time.Minute)
		s.NewSession(m.ID)
	}
	if _, ok := s.Session(first); ok {
		t.Error("la plus ancienne session aurait dû laisser sa place")
	}
	n := 0
	for _, x := range s.st.Sessions {
		if x.Member == m.ID {
			n++
		}
	}
	if n != maxSessions {
		t.Errorf("%d sessions gardées", n)
	}
}
