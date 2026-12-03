package calendar

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"strings"
	"testing"
)

func loadData(t *testing.T) Data {
	t.Helper()
	raw, err := os.ReadFile("../../web/data/classes.json")
	if err != nil {
		t.Fatal(err)
	}
	var d Data
	if err := json.Unmarshal(raw, &d); err != nil {
		t.Fatal(err)
	}
	return d
}

func fixture(t *testing.T, promo string) string {
	t.Helper()
	raw, err := os.ReadFile("../../test/fixtures/calendars/" + promo + ".ics")
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

// Chaque calendrier produit doit être identique, octet pour octet, à celui du projet de référence.
func TestSameFilesAsReference(t *testing.T) {
	d := loadData(t)
	raw, _ := os.ReadFile("testdata/reference.json")
	var ref map[string]struct {
		SHA256 string `json:"sha256"`
		Count  int    `json:"count"`
	}
	if err := json.Unmarshal(raw, &ref); err != nil {
		t.Fatal(err)
	}
	checked := 0
	for _, promo := range []string{"fie1", "fie2", "fie3", "fie4", "fie5"} {
		c := d.Classes[strings.ToUpper(promo)]
		text := fixture(t, promo)
		for _, v := range Variants(promo, c) {
			key := promo + "/" + v.Key
			want, ok := ref[key]
			if !ok {
				t.Errorf("%s : variante absente de la référence", key)
				continue
			}
			ics, count, err := Build(text, c, v)
			if err != nil {
				t.Fatalf("%s : %v", key, err)
			}
			sum := sha256.Sum256([]byte(ics))
			if got := hex.EncodeToString(sum[:]); got != want.SHA256 || count != want.Count {
				t.Errorf("%s : %d séances (référence %d), fichier différent de la référence", key, count, want.Count)
			}
			checked++
		}
	}
	if checked != len(ref) {
		t.Errorf("%d calendriers vérifiés sur %d", checked, len(ref))
	}
}

// La détection des groupes doit donner le même résultat que l'original JavaScript.
func TestGroupsLikeJavaScript(t *testing.T) {
	raw, _ := os.ReadFile("testdata/groups.json")
	var corpus [][2]json.RawMessage
	if err := json.Unmarshal(raw, &corpus); err != nil {
		t.Fatal(err)
	}
	for _, item := range corpus {
		var text string
		var want []int
		json.Unmarshal(item[0], &text)
		json.Unmarshal(item[1], &want)
		got := GroupsIn(text)
		if len(got) == 0 && len(want) == 0 {
			continue
		}
		if !reflect.DeepEqual(got, want) {
			t.Errorf("GroupsIn(%q) = %v, JavaScript : %v", text, got, want)
		}
	}
	t.Logf("%d chaînes comparées", len(corpus))
}

func TestHTTP(t *testing.T) {
	d := loadData(t)
	text := fixture(t, "fie4")
	calls := 0
	ade := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if !strings.Contains(r.URL.RawQuery, "resources=2732&projectId=10") {
			t.Errorf("requête ADE inattendue : %s", r.URL.RawQuery)
		}
		fmt.Fprint(w, text)
	}))
	defer ade.Close()
	s := New(d)
	s.ADEBase = ade.URL

	get := func(path string, headers ...string) *httptest.ResponseRecorder {
		req := httptest.NewRequest("GET", path, nil)
		if len(headers) == 2 {
			req.Header.Set(headers[0], headers[1])
		}
		rec := httptest.NewRecorder()
		s.ServeHTTP(rec, req)
		return rec
	}
	rec := get("/calendar/fie4/ia/1.ics")
	if rec.Code != 200 || !strings.HasPrefix(rec.Body.String(), "BEGIN:VCALENDAR") || rec.Header().Get("Content-Type") != "text/calendar; charset=utf-8" {
		t.Fatalf("calendrier : %d %s", rec.Code, rec.Header())
	}
	if !strings.Contains(rec.Body.String(), "X-WR-CALNAME:ISIS FIE4 · IA · G1") {
		t.Error("nom du calendrier attendu")
	}
	if code := get("/calendar/fie4/ia/1.ics", "If-None-Match", rec.Header().Get("ETag")).Code; code != http.StatusNotModified {
		t.Errorf("revalidation : %d", code)
	}
	get("/calendar/fie4/management/2.ics")
	if calls != 1 {
		t.Errorf("ADE interrogé %d fois, attendu 1 (cache de 15 min)", calls)
	}
	for _, p := range []string{"/calendar/fie4/ia/3.ics", "/calendar/fie9/1.ics", "/calendar/fie2/1.ics", "/calendar/fie1/3.ics", "/calendar/fia4.ics", "/calendar/fie5/1.ics", "/calendar/fie4/ia/1"} {
		if code := get(p).Code; code != http.StatusNotFound {
			t.Errorf("%s : %d, attendu 404", p, code)
		}
	}
}

// Retour d'étudiants FIE5 : ADE nomme le projet tutoré « TD-E5-1-PROJET-1 Projet innovation »,
// la maquette « E5-1-PTUT-1 » (2026-27 : « E5-1-PRJ-1 ») ; les séances doivent rester dans les
// trois parcours.
func TestFIE5ProjectSessionsKept(t *testing.T) {
	c := loadData(t).Classes["FIE5"]
	for _, track := range []string{"ia", "developpement", "management"} {
		for _, s := range []struct{ summary, desc string }{
			{"TD-E5-1-PROJET-1 Projet innovation", "\nProjet d'innovation\nSalle : B101\nTD-E5-1-PROJET-1 Projet innovation\n"},
			{"Projet d'innovation", "E5-1-PRJ-1 Projet d'Innovation\n"},
		} {
			if !Keep(c, Choice{Track: track}, s.summary, s.desc) {
				t.Errorf("%s : séance de projet « %s » retirée", track, s.summary)
			}
		}
	}
	// Le filtre reste actif : un cours d'un autre parcours est toujours retiré.
	if Keep(c, Choice{Track: "ia"}, "CM-E5-1-IMTNS-2 Aide à la décision", "") {
		t.Error("un cours du parcours Management ne doit pas apparaître en IA")
	}
}

// ADE en panne sans rien en cache : pas relancé à chaque requête (2 min) ; trop de requêtes
// d'un même visiteur : 429. Calendrier construit une fois puis servi tel quel.
func TestFeedFailureBackoffAndLimit(t *testing.T) {
	calls := 0
	ade := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		http.Error(w, "panne", http.StatusInternalServerError)
	}))
	defer ade.Close()
	s := New(loadData(t))
	s.ADEBase = ade.URL
	get := func() int {
		rec := httptest.NewRecorder()
		s.ServeHTTP(rec, httptest.NewRequest("GET", "/calendar/fie4/ia/1.ics", nil))
		return rec.Code
	}
	for i := 0; i < 5; i++ {
		if code := get(); code != http.StatusBadGateway {
			t.Fatalf("ADE en panne : 502 attendu, reçu %d", code)
		}
	}
	if calls != 1 {
		t.Fatalf("ADE relancé %d fois en quelques ms, attendu 1", calls)
	}
	codes := map[int]int{}
	for i := 0; i < 400; i++ {
		codes[get()]++
	}
	if codes[http.StatusTooManyRequests] == 0 {
		t.Fatalf("limite par visiteur attendue, reçu %v", codes)
	}
}

// Libellés : un retour à la ligne ajouterait des lignes à tous les flux abonnés.
func TestLabelsWithoutControlCharacters(t *testing.T) {
	d := loadData(t)
	c := d.Classes["FIE1"]
	c.Label = "1re année\r\nBEGIN:VEVENT"
	d.Classes["FIE1"] = c
	if d.Validate() == nil {
		t.Fatal("libellé de classe avec retour à la ligne accepté")
	}
	d = loadData(t)
	d.TrackLabels["ia"] = "IA\nX-PIRATE:1"
	if d.Validate() == nil {
		t.Fatal("libellé de parcours avec retour à la ligne accepté")
	}
	v := Variant{Key: "1", Name: "ISIS\r\nBEGIN:VEVENT", Choice: Choice{Group: 1}}
	ics, _, err := Build(fixture(t, "fie1"), loadData(t).Classes["FIE1"], v)
	if err != nil || strings.Contains(ics, "X-WR-CALNAME:ISIS\r\nBEGIN") {
		t.Fatalf("nom de calendrier sur plusieurs lignes : %v", err)
	}
}

// Semestres (administration) : un cours suit les règles du semestre de son jour. Le S8 des FIE4 a
// ses matières (E4-2-…) et son repère des cours communs ; sans semestre, rien ne change.
func TestSemesterRules(t *testing.T) {
	c := Class{
		Label: "FIE4", Resources: []int{2732, 2733}, Filter: "fie4", Common: "ISIS-FIE4-SEMESTRE7", CodeYear: 4,
		Tracks: map[string][]string{"ia": {"E4-1-DSIA-1"}, "dev": {"E4-1-IDSNS-1"}},
		Semesters: []Semester{
			{N: 7, Start: "2026-09-01", End: "2027-01-24"},
			{N: 8, Start: "2027-01-25", End: "2027-06-30", Common: "ISIS-FIE4-SEMESTRE8", Tracks: map[string][]string{"ia": {"E4-2-DSIA-1"}}},
		},
	}
	ia := Choice{Track: "ia", Group: 1}
	cases := []struct {
		name, day, summary, desc string
		want                     bool
	}{
		{"S7 : matière du parcours", "2026-10-05", "E4-1-DSIA-1 Gouvernance de données", "", true},
		{"S7 : matière du S8 pas encore là", "2026-10-05", "E4-2-DSIA-1 Base de données", "", false},
		{"S8 : sa matière", "2027-02-10", "E4-2-DSIA-1 Base de données", "", true},
		{"S8 : l'ancienne matière du S7 ne revient pas", "2027-02-10", "E4-1-DSIA-1 Gouvernance", "", false},
		{"S8 : cours commun du S8", "2027-02-10", "Conférence", "ISIS-FIE4-SEMESTRE8", true},
		{"S8 : repère du S7 hors de son semestre", "2027-02-10", "Conférence", "ISIS-FIE4-SEMESTRE7", false},
		{"hors semestres : règles de la classe", "2027-08-10", "E4-1-DSIA-1 Rattrapage", "", true},
	}
	for _, k := range cases {
		if got := Keep(c.At(k.day), ia, k.summary, k.desc); got != k.want {
			t.Errorf("%s : %v, attendu %v", k.name, got, k.want)
		}
	}
	// Parcours sans règle propre au S8 : il garde ses matières de la classe.
	if !Keep(c.At("2027-02-10"), Choice{Track: "dev", Group: 1}, "E4-1-IDSNS-1 Développement mobile", "") {
		t.Error("parcours sans règle de semestre : matières de la classe perdues")
	}
	if s := c.SemesterAt("2027-01-25"); s == nil || s.N != 8 {
		t.Errorf("semestre du 25 janvier : %+v", s)
	}
	if c.SemesterAt("2026-08-15") != nil {
		t.Error("hors semestres : aucun")
	}
	// Jour d'un cours : heure de Paris (minuit passé en UTC la veille compris).
	for in, want := range map[string]string{"20270124T233000Z": "2027-01-25", "20270125T071500Z": "2027-01-25", "20270125T081500": "2027-01-25", "20270125": "2027-01-25", "TZID=Europe/Paris:20270125T081500": "2027-01-25"} {
		if got := DayOf(in); got != want {
			t.Errorf("DayOf(%q) = %q, attendu %q", in, got, want)
		}
	}
}

func TestSemesterValidation(t *testing.T) {
	base := func() Data {
		return Data{ProjectID: 10, Season: Season{First: "2026-08-01", Last: "2027-08-31"}, TrackLabels: map[string]string{"ia": "IA"}, Classes: map[string]Class{
			"FIE4": {Label: "FIE4", Resources: []int{1}, Filter: "fie4", Common: "X", CodeYear: 4, Tracks: map[string][]string{"ia": {"E4-1-A-1"}}},
		}}
	}
	with := func(s ...Semester) Data {
		d := base()
		c := d.Classes["FIE4"]
		c.Semesters = s
		d.Classes["FIE4"] = c
		return d
	}
	ok := with(Semester{N: 7, Start: "2026-09-01", End: "2027-01-24"}, Semester{N: 8, Start: "2027-01-25", End: "2027-06-30", Tracks: map[string][]string{"ia": {"E4-2-A-1"}}})
	if err := ok.Validate(); err != nil {
		t.Fatal(err)
	}
	for name, d := range map[string]Data{
		"chevauchement":     with(Semester{N: 7, Start: "2026-09-01", End: "2027-02-01"}, Semester{N: 8, Start: "2027-01-25", End: "2027-06-30"}),
		"fin avant début":   with(Semester{N: 7, Start: "2027-01-24", End: "2026-09-01"}),
		"date illisible":    with(Semester{N: 7, Start: "1 sept.", End: "2027-01-24"}),
		"numéro hors S1-10": with(Semester{N: 11, Start: "2026-09-01", End: "2027-01-24"}),
		"en double":         with(Semester{N: 7, Start: "2026-09-01", End: "2026-10-01"}, Semester{N: 7, Start: "2026-10-02", End: "2027-01-24"}),
		"parcours inconnu":  with(Semester{N: 8, Start: "2027-01-25", End: "2027-06-30", Tracks: map[string][]string{"bio": {"E4-2-A-1"}}}),
		"code invalide":     with(Semester{N: 8, Start: "2027-01-25", End: "2027-06-30", Tracks: map[string][]string{"ia": {"pas un code"}}}),
	} {
		if d.Validate() == nil {
			t.Errorf("%s : accepté", name)
		}
	}
}

// Un semestre = une ressource ADE (FIA3 : S5 3528, S6 3571) : la classe lit les siennes puis celles de
// ses semestres, chacune une fois ; elle peut n'en avoir aucune à elle.
func TestSemesterResources(t *testing.T) {
	c := Class{Resources: []int{2732}, Semesters: []Semester{{N: 7, Resources: []int{2732}}, {N: 8, Resources: []int{3571}}}}
	if got := c.AllResources(); !reflect.DeepEqual(got, []int{2732, 3571}) {
		t.Fatalf("ressources : %v", got)
	}
	d := Data{ProjectID: 10, Season: Season{First: "2026-08-01", Last: "2027-08-31"}, Classes: map[string]Class{
		"FIA3": {Label: "FIA3", Filter: "all", Semesters: []Semester{{N: 5, Start: "2026-09-01", End: "2027-01-24", Resources: []int{3528}}, {N: 6, Start: "2027-01-25", End: "2027-06-30", Resources: []int{3571}}}},
	}}
	if err := d.Validate(); err != nil {
		t.Fatalf("ressources par semestre seulement : %v", err)
	}
	empty := d
	empty.Classes = map[string]Class{"FIA3": {Label: "FIA3", Filter: "all", Semesters: []Semester{{N: 5, Start: "2026-09-01", End: "2027-01-24"}}}}
	if empty.Validate() == nil {
		t.Fatal("classe sans aucune ressource acceptée")
	}
	s := &Service{ADEBase: "https://ade.test", data: d}
	if u := s.adeURL(d.Classes["FIA3"]); !strings.Contains(u, "resources=3528,3571&projectId=10") {
		t.Fatalf("adresse ADE : %s", u)
	}
}
