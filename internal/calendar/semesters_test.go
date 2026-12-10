package calendar

// Dates des semestres d'après ADE (semesters.go) : tous les cas vus dans les exports de
// l'année 2026-2027 (lus le 10 décembre 2026) et ceux qui peuvent arriver.

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
)

// ics : un export ADE minimal, une séance de 10 h (heure de Paris, en UTC) par jour donné.
func ics(days ...string) string {
	var b strings.Builder
	b.WriteString("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")
	for i, d := range days {
		fmt.Fprintf(&b, "BEGIN:VEVENT\r\nUID:e%d\r\nDTSTART:%sT090000Z\r\nDTEND:%sT110000Z\r\nSUMMARY:Cours\r\nEND:VEVENT\r\n", i, strings.ReplaceAll(d, "-", ""), strings.ReplaceAll(d, "-", ""))
	}
	b.WriteString("END:VCALENDAR\r\n")
	return b.String()
}

// fakeADE : un ADE qui répond, pour chaque ressource, les jours donnés.
func fakeADE(t *testing.T, by map[int][]string) (*Service, func()) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		for res, days := range by {
			if strings.Contains(r.URL.RawQuery, fmt.Sprintf("resources=%d&", res)) {
				fmt.Fprint(w, ics(days...))
				return
			}
		}
		fmt.Fprint(w, ics())
	}))
	s := New(Data{ProjectID: 10, Season: Season{First: "2026-08-01", Last: "2027-08-31"}})
	s.ADEBase = srv.URL
	for res := range by {
		s.daysOf(res) // entrée créée (AutoDates faux : pas de lecture en arrière-plan)
		s.fetchDays(res)
	}
	return s, srv.Close
}

func TestCourseDays(t *testing.T) {
	text := "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART:20270112T074500Z\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nDTSTART:20260902T061500Z\r\nEND:VEVENT\r\n" +
		"BEGIN:VEVENT\r\nDTSTART:20260902T120000Z\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nDTSTART;TZID=Europe/Paris:20261203T081500\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
	if got, want := CourseDays(text), []string{"2026-09-02", "2026-12-03", "2027-01-12"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("jours : %v, attendu %v", got, want)
	}
}

func TestDetectSpans(t *testing.T) {
	season := Season{First: "2026-08-01", Last: "2027-08-31"}
	cases := []struct {
		name string
		days [][]string
		want [][2]string
	}{
		{
			// FIE1 (export réel) : le S1 a cours jusqu'au 15 janvier, le S2 une séance le 12 puis dès
			// le 18 : la limite est le 18, la séance isolée ne la déplace pas.
			name: "chevauchement de janvier",
			days: [][]string{{"2026-09-02", "2026-12-18", "2027-01-11", "2027-01-12", "2027-01-13", "2027-01-14", "2027-01-15"}, {"2027-01-12", "2027-01-18", "2027-01-19", "2027-02-01", "2027-05-19"}},
			want: [][2]string{{"2026-09-02", "2027-01-17"}, {"2027-01-18", "2027-05-19"}},
		},
		{
			// FIE4 : S7 jusqu'au 18 décembre, S8 dès le 4 janvier : les vacances restent au S7.
			name: "vacances de Noël au semestre qui finit",
			days: [][]string{{"2026-09-02", "2026-12-18"}, {"2027-01-04", "2027-04-08"}},
			want: [][2]string{{"2026-09-02", "2027-01-03"}, {"2027-01-04", "2027-04-08"}},
		},
		{
			// Un rattrapage isolé du S1 en février ne déplace pas la limite.
			name: "rattrapage isolé",
			days: [][]string{{"2026-09-02", "2026-12-18", "2027-02-10"}, {"2027-01-04", "2027-02-01", "2027-02-15", "2027-05-01"}},
			want: [][2]string{{"2026-09-02", "2027-01-03"}, {"2027-01-04", "2027-05-01"}},
		},
		{
			// S10 en stage (aucun cours) : après le S9, jusqu'à la fin de l'année.
			name: "stage",
			days: [][]string{{"2026-09-02", "2027-01-14"}, nil},
			want: [][2]string{{"2026-09-02", "2027-01-14"}, {"2027-01-15", "2027-08-31"}},
		},
		{
			// Emploi du temps pas encore publié pour le S1 : rien d'inventé.
			name: "premier semestre sans cours",
			days: [][]string{nil, {"2027-01-04", "2027-04-08"}},
			want: [][2]string{{"", ""}, {"2027-01-04", "2027-04-08"}},
		},
		{name: "rien", days: [][]string{nil, nil}, want: [][2]string{{"", ""}, {"", ""}}},
	}
	for _, c := range cases {
		if got := detectSpans(c.days, season); !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s : %v, attendu %v", c.name, got, c.want)
		}
	}
}

func TestResolveDerivesSemesters(t *testing.T) {
	// FIE3 sans semestre réglé : un par ressource, dans l'ordre de leurs cours (même si les
	// ressources sont dans l'autre ordre), numérotés d'après la classe (S5, S6).
	s, done := fakeADE(t, map[int][]string{2663: {"2027-01-18", "2027-05-20"}, 2572: {"2026-09-02", "2027-01-14"}})
	defer done()
	d := Data{Season: Season{Last: "2027-08-31"}, Classes: map[string]Class{"FIE3": {Resources: []int{2663, 2572}, Filter: "groupLanguage"}}}
	got := s.Resolve(d).Classes["FIE3"].Semesters
	want := []Semester{
		{N: 5, Start: "2026-09-02", End: "2027-01-17", Resources: []int{2572}, Auto: true},
		{N: 6, Start: "2027-01-18", End: "2027-05-20", Resources: []int{2663}, Auto: true},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("semestres : %+v\nattendu %+v", got, want)
	}
	if len(d.Classes["FIE3"].Semesters) != 0 {
		t.Error("les données enregistrées ne changent pas")
	}
	// La page : ressources de la classe inchangées.
	if r := s.Resolve(d).Classes["FIE3"].AllResources(); !reflect.DeepEqual(r, []int{2663, 2572}) {
		t.Errorf("ressources : %v", r)
	}
}

func TestResolveKeepsManualDates(t *testing.T) {
	s, done := fakeADE(t, map[int][]string{2732: {"2026-09-02", "2026-12-18"}, 2881: {"2026-12-10", "2027-01-04", "2027-04-08"}})
	defer done()
	// S7 réglé à la main jusqu'au 10 janvier ; S8 automatique (ADE : dès le 4) : il commence après
	// le S7, jamais avant.
	c := Class{Resources: []int{2732, 2881}, Semesters: []Semester{
		{N: 7, Start: "2026-09-01", End: "2027-01-10", Resources: []int{2732}},
		{N: 8, Resources: []int{2881}, Auto: true},
	}}
	got := s.resolveClass("FIE4", c, Season{Last: "2027-08-31"}).Semesters
	if got[0].Start != "2026-09-01" || got[0].End != "2027-01-10" {
		t.Errorf("S7 réglé à la main modifié : %+v", got[0])
	}
	if got[1].Start != "2027-01-11" || got[1].End != "2027-04-08" {
		t.Errorf("S8 automatique : %+v", got[1])
	}
	// Tout réglé à la main : rien à lire.
	manual := Class{Semesters: []Semester{{N: 7, Start: "2026-09-01", End: "2027-01-03"}}}
	if got := s.resolveClass("FIE4", manual, Season{}); !reflect.DeepEqual(got, manual) {
		t.Errorf("semestres saisis : %+v", got)
	}
}

func TestResolveBeforeADEIsRead(t *testing.T) {
	// Avant la première lecture d'ADE : pas de dates (comme avant), jamais d'attente.
	s := New(Data{})
	got := s.resolveClass("FIE1", Class{Resources: []int{3191, 3272}}, Season{})
	for _, x := range got.Semesters {
		if x.Start != "" || x.End != "" || !x.Auto {
			t.Fatalf("semestre sans dates attendu : %+v", x)
		}
	}
	if got.SemesterAt("2026-10-01") != nil {
		t.Error("aucun semestre ne contient un jour sans dates")
	}
}

func TestAutoSemesterValidation(t *testing.T) {
	base := func(sems ...Semester) Data {
		return Data{ProjectID: 10, Season: Season{First: "2026-08-01", Last: "2027-08-31"}, Classes: map[string]Class{
			"FIE3": {Label: "3e année · cycle ingénieur", Resources: []int{2572, 2663}, Filter: "groupLanguage", Semesters: sems},
		}}
	}
	if err := base(Semester{N: 5, Auto: true, Resources: []int{2572}}, Semester{N: 6, Auto: true, Resources: []int{2663}}).Validate(); err != nil {
		t.Errorf("semestres automatiques refusés : %v", err)
	}
	if err := base(Semester{N: 5, Start: "2026-09-01", End: "2027-01-10"}, Semester{N: 6, Auto: true}).Validate(); err != nil {
		t.Errorf("un saisi, un automatique : %v", err)
	}
	if err := base(Semester{N: 5, Auto: true, Start: "2026-09-01", End: "2027-01-10"}).Validate(); err == nil {
		t.Error("dates automatiques et saisies à la fois : refus attendu")
	}
	if err := base(Semester{N: 5}).Validate(); err == nil {
		t.Error("semestre saisi sans dates : refus attendu")
	}
}
