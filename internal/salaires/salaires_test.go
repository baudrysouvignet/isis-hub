package salaires

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"math/rand"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"

	"isishub/internal/cas"
)

const origin = "https://hub.test"

// fakeSurvey : un export brut inventé, avec tous les champs que le sondage contient (ceux qui ne
// doivent jamais être gardés portent des marqueurs).
func fakeSurvey(n int) []byte {
	rnd := rand.New(rand.NewSource(42))
	postes := []string{"Développeur / Ingénieur", "Chef de Projet", "Product Owner / Product Manager", "Consultant / Intégrateur", "Autre", "Non renseigné"}
	secteurs := []string{"Éditeur Logiciel Santé", "ESN / Conseil", "Structure de Soins", "Tech / Industrie / Autre"}
	structures := []string{"Grand groupe", "PME", "Administration publique", "Start-up"}
	regions := []string{"Occitanie", "Occitanie", "Île-de-France", "International", "Nouvelle-Aquitaine", "Full Télétravail"}
	xps := []string{"0-1 an", "2-3 ans", "4-5 ans", "6-9 ans", "10+ ans"}
	advs := []string{"Tickets Resto", "Télétravail", "RTT / Congés", "Intéressement"}
	var rows []map[string]any
	for i := 0; i < n; i++ {
		xp := rnd.Intn(5)
		base := 32500 + 5000*xp + 5000*rnd.Intn(3)
		var adv []string
		for _, a := range advs {
			if rnd.Intn(3) > 0 {
				adv = append(adv, a)
			}
		}
		rows = append(rows, map[string]any{
			"annee_diplome": fmt.Sprint(2025 - xp*2 - rnd.Intn(2)), "poste": postes[rnd.Intn(len(postes))], "sexe": []string{"Homme", "Femme"}[rnd.Intn(2)],
			"xp_group": xps[xp], "secteur": secteurs[rnd.Intn(len(secteurs))], "type_structure": structures[rnd.Intn(len(structures))],
			"departement": regions[rnd.Intn(len(regions))], "salaire_base": base, "salaire_total": base + 1000*rnd.Intn(4),
			"annees_experience": 1 + 2*xp, "avantages": adv, "statut_resolution": "Isolé (100% exact)", "anecdote": "ANECDOTE-SECRETE",
		})
	}
	// Deux réponses rares (Bretagne, Data / BI) : fusionnées à l'import.
	rows[0]["departement"], rows[1]["departement"] = "Bretagne", "Bretagne"
	rows[2]["poste"] = "Data / BI"
	rows[3]["statut_resolution"] = "Groupe de 2 profils identiques (Moyenne)"
	b, _ := json.Marshal(map[string]any{
		"metadata":               map[string]any{"application": "sondage.exemple.test", "extraction_date": "2026-11-28 13:19:48"},
		"reponses_individuelles": rows,
		"boite_a_idees":          []map[string]any{{"id": "x", "title": "IDEE-SECRETE", "userHasVoted": 1}},
		"conseils_anecdotes":     []map[string]any{{"conseil": "Négociez votre premier salaire.", "poste": "Chef de Projet", "secteur": "ESN / Conseil", "experience": 3}, {"conseil": "Négociez votre premier salaire."}, {"conseil": "  "}},
		"statistiques_globales":  map[string]any{"mean": 1},
	})
	return b
}

func TestImport(t *testing.T) {
	d, rep, err := Decode(fakeSurvey(150), time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if rep == nil || rep.Rows != 150 || rep.Tips != 1 || d.Grouped != 1 {
		t.Fatalf("rapport : %+v, grouped %d", rep, d.Grouped)
	}
	b, _ := json.Marshal(d)
	for _, secret := range []string{"ANECDOTE", "IDEE", "annee", "experience", "sondage.exemple", "Bretagne", "Data / BI", "Non renseigné", "statut"} {
		if bytes.Contains(b, []byte(secret)) {
			t.Errorf("« %s » gardé : %s", secret, b[:200])
		}
	}
	if d.Promos[0] < 2010 || d.Promos[1] > 2025 || d.Extracted != "2026-11-28" {
		t.Fatalf("promos %v, date %s", d.Promos, d.Extracted)
	}
	if last := d.Dims.Poste[len(d.Dims.Poste)-1]; last != "Autre poste" {
		t.Fatalf("« Autre » et rares fusionnés en dernier : %v", d.Dims.Poste)
	}
	if !contains(d.Dims.Region, "Autres régions et outre-mer") || !contains(d.Dims.Secteur, "Tech / Industrie / Autre") || contains(d.Dims.Secteur, "Autre secteur") {
		t.Fatalf("catégories : %v / %v", d.Dims.Region, d.Dims.Secteur)
	}
	if len(d.Tips) != 1 || d.Tips[0].On {
		t.Fatalf("conseils (sans doublon, à relire) : %+v", d.Tips)
	}
	// Le format du Hub se relit tel quel, et tout est vérifié.
	again, rep2, err := Decode(b, time.Now())
	if err != nil || rep2 != nil || len(again.Rows) != 150 {
		t.Fatalf("relecture : %v", err)
	}
	bad := map[string]func(d *Dataset){
		"catégorie":  func(d *Dataset) { d.Rows[0].Poste = 99 },
		"salaire":    func(d *Dataset) { d.Rows[0].Base = 900_000 },
		"avantage":   func(d *Dataset) { d.Rows[0].Adv = []int{0, 0} },
		"double":     func(d *Dataset) { d.Rows[1].ID = d.Rows[0].ID },
		"contrôle":   func(d *Dataset) { d.Tips[0].T = "a\x00b" },
		"libellé":    func(d *Dataset) { d.Dims.Poste[1] = d.Dims.Poste[0] },
		"format":     func(d *Dataset) { d.Format = "autre" },
		"date":       func(d *Dataset) { d.Extracted = "28/11/2026" },
		"sans ligne": func(d *Dataset) { d.Rows = nil },
	}
	for name, mutate := range bad {
		var c Dataset
		json.Unmarshal(b, &c)
		mutate(&c)
		if err := c.Validate(); err == nil {
			t.Errorf("%s : fichier invalide accepté", name)
		}
	}
	// Un mauvais fichier est refusé avec un message en français pour l'administration, jamais
	// l'erreur brute du décodeur (« json: unknown field … »).
	for name, raw := range map[string]string{
		"autre JSON":     `{"a":1}`,
		"tableau":        `[1,2]`,
		"null":           `null`,
		"Stages":         `{"format":"isis-hub-stages","version":1,"stages":[]}`,
		"version":        `{"format":"isis-hub-salaires","version":2}`,
		"champ inconnu":  `{"format":"isis-hub-salaires","version":1,"intrus":1}`,
		"type inattendu": `{"format":"isis-hub-salaires","version":1,"rows":"x"}`,
	} {
		_, _, err := Decode([]byte(raw), time.Now())
		if err == nil || strings.Contains(err.Error(), "json") || strings.Contains(err.Error(), "Go ") || strings.Contains(err.Error(), "salaires.") {
			t.Errorf("%s : %v", name, err)
		}
	}
}

// Aucune réponse ne doit pouvoir être isolée : tout groupe montré a MinShow réponses, ses quartiles
// MinSpread, et un profil qui ne respecte pas la règle est corrigé par le serveur.
func TestDiscretion(t *testing.T) {
	d, _, err := Decode(fakeSurvey(150), time.Now())
	if err != nil {
		t.Fatal(err)
	}
	e := newEngine(d)
	check := func(where string, g Group) {
		t.Helper()
		if g.Median != nil && g.N < MinShow || g.Q1 != nil && g.N < MinSpread || g.Few && (g.N != 0 || g.Median != nil) {
			t.Fatalf("%s : groupe trop petit montré %+v", where, g)
		}
		if g.Median != nil && int(*g.Median)%500 != 0 {
			t.Fatalf("%s : médiane non arrondie %v", where, *g.Median)
		}
	}
	rnd := rand.New(rand.NewSource(7))
	for i := 0; i < 400; i++ {
		var f Profile
		for _, dim := range factors {
			var s []int
			for v := 0; v < e.levels[dim]; v++ {
				if rnd.Intn(4) == 0 {
					s = append(s, v)
				}
			}
			f.put(dim, s)
		}
		est := e.Estimate(f, i%2)
		if !e.valid(est.F) {
			t.Fatalf("profil rendu invalide : %+v", est.F)
		}
		if n := est.Result.Exact.N; n != 0 && n < MinShow || est.Result.Exact.Few {
			t.Fatalf("profil exact trop petit : %+v", est.Result.Exact)
		}
		check("exact", est.Result.Exact)
		for _, p := range est.Xp.Pts {
			check("xp", p.Obs)
		}
		for _, g := range est.Map.Groups {
			check("carte", g)
		}
		for k, p := range est.Cmp {
			for _, g := range p.Groups {
				check(k, g)
			}
		}
		// Les tranches masquées, elles, ne doivent pas se déduire du reste : TestMaskBins et
		// TestHiddenBins.
		for _, c := range est.Hist.Bins {
			if c != nil && *c > 0 && *c < MinShow {
				t.Fatalf("tranche trop petite : %d", *c)
			}
		}
		for name, list := range est.Chips {
			for v, c := range list {
				if c.N > 0 && c.N < MinShow {
					t.Fatalf("case %s %d : effectif %d montré", name, v, c.N)
				}
			}
		}
	}
	// Une case rare ne se coche pas, même avec une autre du même critère.
	var rare = -1
	for v := 0; v < e.levels[dRegion]; v++ {
		if n := e.count(only(Profile{Xp: []int{4}}, dRegion, v)); n > 0 && n < MinShow {
			rare = v
		}
	}
	if rare >= 0 {
		got := e.enforce(Profile{Xp: []int{4}, Region: []int{0, rare}})
		if has(got.Region, rare) {
			t.Fatalf("case rare gardée : %+v", got)
		}
	}
	// Toute case montrée cochable se coche vraiment : elle reste dans le profil rendu, quitte à ce
	// qu'une case d'un autre critère, devenue trop rare, soit décochée.
	rnd2 := rand.New(rand.NewSource(11))
	for i := 0; i < 300; i++ {
		var f Profile
		for _, dim := range factors {
			if rnd2.Intn(2) == 0 {
				f.put(dim, []int{rnd2.Intn(e.levels[dim])})
			}
		}
		f = e.enforce(f)
		for _, dim := range factors {
			for v, c := range e.chips(f)[dimNames[dim]] {
				// « Trop peu » (1 à MinShow-1) et « aucune réponse » restent distincts, sans compte exact.
				n := e.count(only(f, dim, v))
				if c.Few != (n > 0 && n < MinShow) || (c.N != 0 && c.N < MinShow) || (c.Few && c.N != 0) {
					t.Fatalf("case %s %d : %d réponses, rendue %+v", dimNames[dim], v, n, c)
				}
				if !c.Ok || has(f.get(dim), v) {
					continue
				}
				if got := e.enforce(toggled(f, dim, v)); !has(got.get(dim), v) {
					t.Fatalf("case %s %d cochable mais refusée : %+v → %+v", dimNames[dim], v, f, got)
				}
			}
		}
	}
	// Valeurs hors bornes ignorées.
	if got := e.enforce(Profile{Poste: []int{-1, 99, 0, 0}}); len(got.Poste) > 1 {
		t.Fatalf("profil mal nettoyé : %+v", got)
	}
}

type client struct {
	t      *testing.T
	svc    *Service
	cookie string
	admin  bool
}

func (c *client) do(method, path string, body any) (int, []byte) {
	c.t.Helper()
	var r *http.Request
	switch b := body.(type) {
	case nil:
		r = httptest.NewRequest(method, path, nil)
	case []byte:
		r = httptest.NewRequest(method, path, bytes.NewReader(b))
		r.Header.Set("Content-Type", "application/json")
	default:
		raw, _ := json.Marshal(b)
		r = httptest.NewRequest(method, path, bytes.NewReader(raw))
		r.Header.Set("Content-Type", "application/json")
	}
	r.Header.Set("Origin", origin)
	r.Header.Set(csrfHeader, "1")
	if c.cookie != "" {
		r.Header.Set("Cookie", c.cookie)
	}
	if c.admin {
		r.Header.Add("Cookie", "hub_admin=ok")
	}
	w := httptest.NewRecorder()
	c.svc.ServeHTTP(w, r)
	for _, ck := range w.Result().Cookies() {
		if ck.Name == cookieName {
			if ck.MaxAge < 0 {
				c.cookie = ""
			} else {
				c.cookie = cookieName + "=" + ck.Value
			}
		}
	}
	return w.Code, w.Body.Bytes()
}

func (c *client) must(method, path string, body any, want int) []byte {
	c.t.Helper()
	code, out := c.do(method, path, body)
	if code != want {
		c.t.Fatalf("%s %s : %d (attendu %d) %s", method, path, code, want, out)
	}
	return out
}

func newSvc(t *testing.T, dir string, now *time.Time) *Service {
	st, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	st.now = func() time.Time { return *now }
	return (&Service{
		Store: st,
		CASValidate: func(_ context.Context, ticket string) (cas.Identity, error) {
			parts := strings.Split(ticket, "-")
			if len(parts) < 3 {
				return cas.Identity{}, fmt.Errorf("refusé")
			}
			return cas.Identity{User: parts[1]}, nil
		},
		IsAdmin:        func(r *http.Request) bool { c, err := r.Cookie("hub_admin"); return err == nil && c.Value == "ok" },
		IsAdminUser:    func(login string) bool { return login == "pbernard" },
		AllowedOrigins: []string{origin},
	}).Init()
}

func TestFlow(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 11, 28, 10, 0, 0, 0, time.UTC)
	svc := newSvc(t, dir, &now)
	lea := &client{t: t, svc: svc}
	admin := &client{t: t, svc: svc, admin: true}
	profile := map[string]any{"f": map[string]any{"xp": []int{1}, "poste": []int{0}}, "target": "base"}

	// Fermé par défaut : rien, pas même le nombre de réponses ni une session.
	if out := lea.must("GET", "/api/salaires/status", nil, 200); string(bytes.TrimSpace(out)) != `{"enabled":false}` {
		t.Fatalf("statut : %s", out)
	}
	lea.must("POST", "/api/salaires/join", map[string]any{"ticket": "ST-lmartin-123456789"}, 404)
	admin.must("POST", "/api/salaires/admin/enabled", map[string]any{"on": true}, 409)
	lea.must("POST", "/api/salaires/admin/upload", fakeSurvey(150), 403)

	// Dépôt de l'export brut : rien d'identifiant n'est gardé sur le disque.
	out := admin.must("POST", "/api/salaires/admin/upload", fakeSurvey(150), 200)
	if !bytes.Contains(out, []byte(`"rows":150`)) || !bytes.Contains(out, []byte(`"merged"`)) {
		t.Fatalf("dépôt : %s", out)
	}
	raw, _ := os.ReadFile(filepath.Join(dir, dataFile))
	if bytes.Contains(raw, []byte("ANECDOTE")) || bytes.Contains(raw, []byte("annee")) || bytes.Contains(raw, []byte("IDEE")) {
		t.Fatal("champ identifiant gardé sur le disque")
	}
	admin.must("POST", "/api/salaires/admin/save", fakeSurvey(150), 400) // l'éditeur n'enregistre que le format du Hub

	// Aperçu de l'administrateur avant l'ouverture.
	boss := &client{t: t, svc: svc}
	boss.must("POST", "/api/salaires/join", map[string]any{"ticket": "ST-pbernard-123456789"}, 200)
	boss.must("POST", "/api/salaires/estimate", profile, 404) // aperçu : session d'administration exigée
	boss.admin = true
	boss.must("POST", "/api/salaires/estimate", profile, 200)
	lea.must("POST", "/api/salaires/join", map[string]any{"ticket": "ST-lmartin-123456789"}, 404)

	// Ouverture.
	admin.must("POST", "/api/salaires/admin/enabled", map[string]any{"on": true}, 200)
	// Ouvert : rien d'autre que l'état (le nombre de réponses n'est servi qu'aux étudiants connectés, par /info).
	if out := lea.must("GET", "/api/salaires/status", nil, 200); string(bytes.TrimSpace(out)) != `{"enabled":true}` {
		t.Fatalf("statut ouvert : %s", out)
	}
	lea.must("GET", "/api/salaires/info", nil, 401)
	lea.must("POST", "/api/salaires/estimate", profile, 401)
	lea.must("POST", "/api/salaires/join", map[string]any{"ticket": "ST-lmartin-123456789"}, 200)
	info := lea.must("GET", "/api/salaires/info", nil, 200)
	if !bytes.Contains(info, []byte(`"tips":[]`)) || !bytes.Contains(info, []byte(`"min":5`)) {
		t.Fatalf("info (conseils non relus cachés) : %s", info)
	}
	var est Estimate
	json.Unmarshal(lea.must("POST", "/api/salaires/estimate", profile, 200), &est)
	if est.Result.Value <= 0 || len(est.Xp.Pts) != 5 || est.Target != "base" {
		t.Fatalf("estimation : %+v", est.Result)
	}
	// Empreinte du fichier : la même dans /info et dans chaque calcul (la page voit un remplacement).
	stampOf := func(b []byte) string {
		var v struct {
			Stamp string `json:"stamp"`
		}
		json.Unmarshal(b, &v)
		return v.Stamp
	}
	stamp := stampOf(info)
	if stamp == "" || est.Stamp != stamp {
		t.Fatalf("empreinte : info %q, calcul %q", stamp, est.Stamp)
	}
	lea.must("POST", "/api/salaires/estimate", map[string]any{"f": map[string]any{"xp": []int{1}}, "evil": 1}, 400)

	// L'éditeur : le conseil relu devient visible ; une réponse retouchée est vérifiée.
	var d Dataset
	json.Unmarshal(admin.must("GET", "/api/salaires/admin/data", nil, 200), &d)
	d.Tips[0].On = true
	d.Rows[0].Base = 41000
	admin.must("POST", "/api/salaires/admin/save", d, 200)
	info = lea.must("GET", "/api/salaires/info", nil, 200)
	if !bytes.Contains(info, []byte("Négociez")) {
		t.Fatalf("conseil relu absent : %s", info)
	}
	if s := stampOf(info); s == stamp || s == "" {
		t.Fatalf("empreinte inchangée après publication : %q", s)
	}
	stamp = stampOf(info)
	d.Rows[0].Poste = 77
	admin.must("POST", "/api/salaires/admin/save", d, 400)

	// Rien sur les étudiants : ni identifiant, ni profil demandé, dans aucun fichier.
	entries, _ := os.ReadDir(dir)
	for _, e := range entries {
		b, _ := os.ReadFile(filepath.Join(dir, e.Name()))
		if bytes.Contains(b, []byte("lmartin")) || bytes.Contains(b, []byte("pbernard")) {
			t.Fatalf("identifiant gardé dans %s", e.Name())
		}
	}

	// Autre site, ou sans l'en-tête maison : refusé.
	r := httptest.NewRequest("POST", "/api/salaires/estimate", strings.NewReader(`{"f":{}}`))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Origin", "https://ailleurs.test")
	r.Header.Set("Cookie", lea.cookie)
	w := httptest.NewRecorder()
	svc.ServeHTTP(w, r)
	if w.Code != 403 {
		t.Fatalf("autre site : %d", w.Code)
	}

	// Redémarrage : tout survit ; session expirée ; « Se déconnecter » ; suppression.
	svc2 := newSvc(t, dir, &now)
	lea.svc = svc2
	if s := stampOf(lea.must("POST", "/api/salaires/estimate", profile, 200)); s != stamp {
		t.Fatalf("empreinte changée au redémarrage : %q, attendu %q", s, stamp)
	}
	now = now.Add(31 * 24 * time.Hour)
	lea.must("GET", "/api/salaires/info", nil, 401)
	lea.must("POST", "/api/salaires/join", map[string]any{"ticket": "ST-lmartin-223456789"}, 200)
	lea.must("POST", "/api/salaires/leave", map[string]any{}, 200)
	lea.must("GET", "/api/salaires/info", nil, 401)
	admin.svc = svc2
	admin.must("POST", "/api/salaires/admin/delete", map[string]any{}, 200)
	if svc2.Store.Enabled() || svc2.Store.InfoJSON() != nil {
		t.Fatal("encore servi après suppression")
	}
}

// TestMaskBins : la règle de masquage seule ne doit laisser deviner aucune tranche. On essaie
// toutes les répartitions de quelques tranches ; pour chaque affichage (tranches montrées, total,
// et, au pire, le total de chaque bloc de tranches masquées), chaque tranche masquée doit garder
// au moins deux effectifs possibles.
func TestMaskBins(t *testing.T) {
	for _, c := range []struct{ bins, max int }{{5, 14}, {6, 9}, {7, 6}} {
		seen := map[string]map[int]map[int]bool{}
		counts := make([]int, c.bins)
		var each func(i int)
		each = func(i int) {
			if i < c.bins {
				for v := 0; v <= c.max; v++ {
					counts[i] = v
					each(i + 1)
				}
				return
			}
			hide := maskBins(counts)
			key, n, hid := "", 0, 0
			for j, v := range counts {
				n += v
				if hide[j] {
					key += "x "
					hid += v
				} else {
					key += fmt.Sprint(v, " ")
				}
			}
			if hid == 0 || hid > c.max {
				return // rien de masqué, ou une autre répartition sortirait des bornes essayées
			}
			key += fmt.Sprint("N=", n)
			for _, b := range blocksOf(counts, hide) {
				key += fmt.Sprintf(" [%d-%d]=%d", b.lo, b.hi, b.total)
			}
			if seen[key] == nil {
				seen[key] = map[int]map[int]bool{}
			}
			for j, v := range counts {
				if hide[j] {
					if seen[key][j] == nil {
						seen[key][j] = map[int]bool{}
					}
					seen[key][j][v] = true
				}
			}
		}
		each(0)
		bad := 0
		for key, byBin := range seen {
			for j, vals := range byBin {
				if len(vals) < 2 {
					if bad++; bad <= 5 {
						t.Errorf("%d tranches, affichage %s : la tranche %d vaut forcément %v", c.bins, key, j, vals)
					}
				}
			}
		}
		if bad > 5 {
			t.Errorf("%d tranches : %d tranches masquées se déduisent", c.bins, bad)
		}
	}
}

// smallSurvey : un petit sondage inventé (salaires au milieu des tranches du sondage).
func smallSurvey(rows []Row) *Dataset {
	d := &Dataset{Format: Format, Version: Version, Source: "x", Extracted: "2026-01-01",
		Dims: Labels{Poste: []string{"A", "B", "C"}, Secteur: []string{"S", "U"}, Structure: []string{"T", "V"}, Region: []string{"R", "Q"}, Sexe: []string{"F", "H"}}}
	for i := range rows {
		rows[i].ID = fmt.Sprintf("r%d", i+1)
		if rows[i].Total == 0 {
			rows[i].Total = rows[i].Base
		}
	}
	d.Rows = rows
	return d
}

// hiddenCheck : on suppose tout connu (au pire), sauf la tranche de chaque réponse des tranches
// masquées. On essaie toutes les façons de replacer ces réponses dans ces tranches, on garde celles
// qui donnent exactement la même réponse du serveur, et chaque tranche masquée doit y prendre au
// moins deux effectifs. Le modèle n'est pas réappris : s'en servir demanderait de connaître toutes
// les autres réponses. Rend le nombre de façons essayées (0 : rien de masqué, répartition retenue
// entière, ou trop de façons pour ce test).
func hiddenCheck(t *testing.T, name string, d *Dataset, f Profile, target, limit int) int {
	t.Helper()
	if err := d.Validate(); err != nil {
		t.Fatal(err)
	}
	// D'abord sans le modèle (long à apprendre) : y a-t-il des tranches masquées à vérifier ?
	e := &engine{d: d}
	for dim := 0; dim < nDims; dim++ {
		e.levels[dim] = len(d.Dims.of(dim))
	}
	rows, _ := e.relax(e.enforce(f), -1, atLeast(MinSpread))
	counts := make([]int, len(bins)-1)
	for _, r := range rows {
		counts[binOf(value(r, target))]++
	}
	guarded := map[int]bool{}
	for i, h := range maskBins(counts) {
		if h {
			guarded[i] = true
		}
	}
	if len(guarded) == 0 || len(guarded) == len(counts) {
		return 0
	}
	var moved []*Row
	var cand []float64
	seen := map[float64]bool{}
	for _, r := range rows {
		v := value(r, target)
		if guarded[binOf(v)] {
			moved = append(moved, r)
		}
		if guarded[binOf(v)] && !seen[v] {
			seen[v] = true
			cand = append(cand, v)
		}
	}
	sort.Float64s(cand)
	total := 1
	for range moved {
		if total *= len(cand); total > limit {
			return 0
		}
	}
	e = newEngine(d)
	key := func(est Estimate) string { b, _ := json.Marshal(est); return string(b) }
	ref := key(e.Estimate(f, target))
	orig := make([][2]int, len(moved))
	for i, r := range moved {
		orig[i] = [2]int{r.Base, r.Total}
	}
	possible := map[int]map[int]bool{}
	for b := range guarded {
		possible[b] = map[int]bool{}
	}
	for n := 0; n < total; n++ {
		cnt := map[int]int{}
		for i, x := 0, n; i < len(moved); i, x = i+1, x/len(cand) {
			r, v := moved[i], cand[x%len(cand)]
			r.Base, r.Total = orig[i][0], orig[i][1]
			delta := int(v - value(r, target)) // fixe et total ensemble : les primes ne bougent pas
			r.Base, r.Total = r.Base+delta, r.Total+delta
			cnt[binOf(v)]++
		}
		if key(e.Estimate(f, target)) == ref {
			for b := range guarded {
				possible[b][cnt[b]] = true
			}
		}
	}
	for i, r := range moved {
		r.Base, r.Total = orig[i][0], orig[i][1]
	}
	for b := range guarded {
		if len(possible[b]) < 2 {
			var only []int
			for v := range possible[b] {
				only = append(only, v)
			}
			t.Errorf("%s : la tranche %v k€ se déduit de la réponse du serveur : %v réponse(s) (%d façons essayées)", name, bins[b]/1000, only, total)
		}
	}
	return total
}

// TestHiddenBins : rien de ce qui est envoyé (répartition, effectifs, médianes, quartiles de tous
// les panneaux) ne doit dire combien de réponses compte une tranche masquée.
func TestHiddenBins(t *testing.T) {
	// Le cas relevé à la relecture : un profil de 10 réponses, dont 5 entre 35 et 45 k€ (de 1 à 4
	// sous 40 k€). La répartition montrait les 5 autres, le premier quartile disait combien sous
	// 40 k€. Ici, la moitié des réponses tomberait dans des tranches masquées : la répartition est
	// retenue entière, et la réponse exacte du profil (effectif, médiane, quartiles) ne distingue
	// plus « 4 sous 40 k€ » de « 3 », ni « 1 » de « 2 ».
	for target := 0; target < 2; target++ {
		got := map[int]string{}
		for lo := 1; lo <= 4; lo++ {
			var rows []Row
			for i := 0; i < 10; i++ {
				v := []int{37500, 42500, 47500}[min(i/5*2+min(max(i+1-lo, 0), 1), 2)]
				rows = append(rows, Row{Poste: 0, Xp: i % 3, Base: v})
			}
			for i := 0; i < 60; i++ {
				rows = append(rows, Row{Poste: 1, Xp: i % 4, Base: 32500 + (i%10)*5000})
			}
			d := smallSurvey(rows)
			hiddenCheck(t, fmt.Sprintf("relecture %d sous 40 k€", lo), d, Profile{Poste: []int{0}}, target, 1<<12)
			est := newEngine(d).Estimate(Profile{Poste: []int{0}}, target)
			b, _ := json.Marshal([]any{est.Hist.Bins, est.Hist.N, est.Result.Exact})
			got[lo] = string(b)
		}
		for lo := 1; lo <= 4; lo++ {
			twin := false
			for other := 1; other <= 4; other++ {
				twin = twin || other != lo && got[other] == got[lo]
			}
			if !twin {
				t.Errorf("relecture : %d réponse(s) sous 40 k€ se reconnaissent à la répartition et au profil exact : %s", lo, got[lo])
			}
		}
	}
	// Des sondages inventés au hasard : le gros des salaires entre 40 et 60 k€, quelques-uns rares
	// en bas et en haut (ce sont eux que la répartition masque).
	rnd := rand.New(rand.NewSource(3))
	tried, cases := 0, 0
	for i := 0; i < 2000 && cases < 40; i++ {
		var rows []Row
		for j, n := 0, 60+rnd.Intn(90); j < n; j++ {
			xp := rnd.Intn(5)
			v := []int{42500, 47500, 55000}[rnd.Intn(3)]
			if rnd.Intn(5) == 0 {
				v = []int{37500, 65000}[rnd.Intn(2)]
			}
			if rnd.Intn(14) == 0 {
				v = []int{27500, 32500, 75000, 85000, 95000, 120000}[rnd.Intn(6)]
			}
			r := Row{Xp: xp, Poste: rnd.Intn(3), Secteur: rnd.Intn(2), Structure: rnd.Intn(2), Region: rnd.Intn(2), Sexe: rnd.Intn(2), Base: v}
			if rnd.Intn(3) == 0 {
				r.Total = v + 5000*(1+rnd.Intn(2))
			}
			rows = append(rows, r)
		}
		var f Profile
		for _, dim := range factors {
			if rnd.Intn(3) == 0 {
				f.put(dim, []int{rnd.Intn(len(smallSurvey(nil).Dims.of(dim)))})
			}
		}
		if k := hiddenCheck(t, fmt.Sprintf("sondage %d", i), smallSurvey(rows), f, i%2, 1<<10); k > 0 {
			tried += k
			cases++
		}
	}
	if cases < 25 {
		t.Fatalf("trop peu de cas vérifiés : %d", cases)
	}
	// Un bloc masqué au milieu (35 à 45 k€), là où tombent le premier quartile ou la médiane du
	// profil et de ses sous-groupes : c'est guard qui doit les retenir.
	for i := 0; i < 30; i++ {
		var rows []Row
		lo, hi := 1+rnd.Intn(4), 1+rnd.Intn(4)
		if lo+hi < MinShow {
			hi = MinShow - lo
		}
		for _, c := range [][2]int{{32500, 4 + rnd.Intn(8)}, {37500, lo}, {42500, hi}, {47500, 6 + rnd.Intn(8)}, {55000, 4 + rnd.Intn(8)}} {
			for j := 0; j < c[1]; j++ {
				rows = append(rows, Row{Xp: rnd.Intn(5), Poste: rnd.Intn(3), Secteur: rnd.Intn(2), Structure: rnd.Intn(2), Region: rnd.Intn(2), Sexe: rnd.Intn(2), Base: c[0]})
			}
		}
		if k := hiddenCheck(t, fmt.Sprintf("bloc au milieu %d", i), smallSurvey(rows), Profile{}, i%2, 1<<10); k > 0 {
			tried += k
			cases++
		}
	}
	t.Logf("%d cas, %d répartitions essayées", cases, tried)
}

// bigSurvey : un gros sondage inventé (le modèle met un moment à l'apprendre).
func bigSurvey(n, shift int) *Dataset {
	var rows []Row
	for i := 0; i < n; i++ {
		v := 32500 + (i*7919%14)*5000 + shift
		rows = append(rows, Row{Poste: i % 3, Secteur: i % 2, Structure: i / 2 % 2, Region: i / 3 % 2, Sexe: i / 5 % 2, Xp: i % len(XPLabels), Base: v, Total: v + 1000})
	}
	return smallSurvey(rows)
}

// Une écriture de l'administration arrivée pendant un dépôt passe après lui : une suppression
// confirmée n'est pas défaite par le dépôt qui finit ensuite, deux dépôts s'installent dans leur
// ordre d'arrivée. Les étudiants, eux, n'attendent pas le modèle.
func TestWriteOrder(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Put(bigSurvey(40, 0)); err != nil {
		t.Fatal(err)
	}
	busy := func() { // attend que le dépôt lancé tienne le verrou des écritures
		for s.write.TryLock() {
			s.write.Unlock()
			time.Sleep(time.Millisecond)
		}
	}
	put := make(chan error, 1)
	go func() { put <- s.Put(bigSurvey(500, 0)) }()
	busy()
	if s.InfoJSON() == nil || s.Status().Rows != 40 {
		t.Fatal("état lu pendant le dépôt : l'ancien fichier doit rester servi")
	}
	if _, ok := s.Estimate(Profile{}, 0); !ok {
		t.Fatal("calcul impossible pendant le dépôt")
	}
	select {
	case <-put:
		t.Fatal("les lectures ont attendu la fin du dépôt (ou le dépôt est trop court pour ce test)")
	default:
	}
	if err := s.Delete(); err != nil {
		t.Fatal(err)
	}
	if err := <-put; err != nil {
		t.Fatal(err)
	}
	if s.Data() != nil || s.InfoJSON() != nil {
		t.Fatal("suppression défaite par le dépôt lancé avant elle")
	}
	if _, err := os.Stat(filepath.Join(s.dir, dataFile)); !os.IsNotExist(err) {
		t.Fatalf("fichier encore sur le disque : %v", err)
	}
	// Deux dépôts : le second, plus court, attend le premier et s'installe en dernier.
	go func() { put <- s.Put(bigSurvey(500, 0)) }()
	busy()
	if err := s.Put(bigSurvey(60, 500)); err != nil {
		t.Fatal(err)
	}
	if err := <-put; err != nil {
		t.Fatal(err)
	}
	if d := s.Data(); d == nil || len(d.Rows) != 60 {
		t.Fatal("le premier dépôt, plus long, a remplacé le second")
	}
}
