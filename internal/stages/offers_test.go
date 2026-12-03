package stages

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestMapXY(t *testing.T) {
	// Villes de la carte (fichier de la rubrique) et leurs coordonnées GeoNames.
	for _, c := range []struct {
		name     string
		lat, lon float64
		x, y     float64
	}{
		{"Paris", 48.85341, 2.3488, 562.2, 268.3},
		{"Toulouse", 43.60426, 1.44367, 484.3, 850.4},
		{"Castres", 43.60374, 2.24018, 548.7, 851.2},
		{"Nice", 43.70313, 7.26608, 953.8, 831.4},
		{"Bordeaux", 44.84044, -0.5805, 327.2, 707.8},
	} {
		x, y := MapXY(c.lat, c.lon)
		if math.Abs(x-c.x) > 0.3 || math.Abs(y-c.y) > 0.3 {
			t.Errorf("%s : (%.1f, %.1f), attendu (%.1f, %.1f)", c.name, x, y, c.x, c.y)
		}
	}
}

func TestFoldName(t *testing.T) {
	for in, want := range map[string]string{"POITIERS": "poitiers", "St-Lô": "saint lo", "Saint-Lô": "saint lo", "L'Isle-Jourdain": "l isle jourdain", "  Ste Foy ": "sainte foy"} {
		if got := foldName(in); got != want {
			t.Errorf("foldName(%q) = %q, attendu %q", in, got, want)
		}
	}
}

func TestOfferMark(t *testing.T) {
	dir := t.TempDir()
	o, err := OpenOffers(dir)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 3, 14, 0, 0, 0, paris)
	o.now = func() time.Time { return now }

	for name, m := range map[string]OfferMark{
		"numéro":   {ID: 0, At: "2026-12-02 10:17:13"},
		"format":   {ID: 660434, At: "02/12/2026"},
		"futur":    {ID: 660434, At: "2026-12-04 10:00:00"},
		"trop tôt": {ID: 660434, At: "2026-05-30 10:00:00"}, // plus de 6 mois
	} {
		if _, err := o.See(m); err == nil {
			t.Errorf("%s : accepté", name)
		}
	}
	if o.Latest() != nil {
		t.Fatal("une offre refusée a été gardée")
	}
	if m, err := o.See(OfferMark{ID: 656394, At: "2026-12-01 09:19:42"}); err != nil || m.ID != 656394 {
		t.Fatalf("première offre : %v %v", m, err)
	}
	if m, _ := o.See(OfferMark{ID: 660434, At: "2026-12-02 10:17:13"}); m.ID != 660434 {
		t.Fatalf("plus récente non gardée : %v", m)
	}
	// Plus ancienne : rien ne change, la page apprend quelle est la dernière.
	if m, _ := o.See(OfferMark{ID: 639830, At: "2026-11-26 10:44:12"}); m.ID != 660434 {
		t.Fatalf("plus ancienne gardée : %v", m)
	}
	// Une date inventée (maintenant) ne bloque que jusqu'à la prochaine vraie offre, publiée après.
	o.See(OfferMark{ID: 999999999, At: "2026-12-03 14:00:00"})
	now = now.Add(48 * time.Hour)
	if m, _ := o.See(OfferMark{ID: 661000, At: "2026-12-04 09:00:00"}); m.ID != 661000 {
		t.Fatalf("la vraie offre suivante ne remplace pas la fausse : %v", m)
	}
	again, err := OpenOffers(dir)
	if err != nil {
		t.Fatal(err)
	}
	if m := again.Latest(); m == nil || m.ID != 661000 || m.At != "2026-12-04 09:00:00" {
		t.Fatalf("relu : %v", m)
	}
	// Six mois plus tard, la dernière offre n'est plus d'actualité : plus rien n'est annoncé.
	again.now = func() time.Time { return now.AddDate(0, 6, 2) }
	if m := again.Latest(); m != nil {
		t.Fatalf("offre de plus de 6 mois encore annoncée : %v", m)
	}
}

func TestPlaces(t *testing.T) {
	o, err := OpenOffers(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	calls := map[string]int{}
	var mu sync.Mutex
	down := true
	o.Geocode = func(_ context.Context, c City) (*Place, error) {
		mu.Lock()
		calls[c.City]++
		mu.Unlock()
		switch foldName(c.City) {
		case "poitiers":
			x, y := MapXY(46.5846, 0.3715)
			return &Place{ID: "fr:86194", N: "Poitiers", Dep: "86", Reg: "75", X: &x, Y: &y}, nil
		case "lavaur":
			if down {
				return nil, errors.New("panne")
			}
			return &Place{ID: "fr:81140", N: "Lavaur", Dep: "81", Reg: "76"}, nil
		}
		return nil, nil
	}
	ask := []City{{City: "POITIERS"}, {City: "Nulle-Part"}, {City: "Lavaur"}, {City: ""}, {City: "Poitiers", Zip: "86000"}}
	got := o.Places(context.Background(), ask, nil)
	if got[0] == nil || got[0].ID != "fr:86194" || got[1] != nil || got[2] != nil || got[3] != nil || got[4] == nil {
		t.Fatalf("lieux : %+v", got)
	}
	// Déjà cherchées (même introuvables) : plus d'appel ; la panne, elle, n'est pas retenue.
	down = false
	got = o.Places(context.Background(), ask, nil)
	if calls["POITIERS"] != 1 || calls["Nulle-Part"] != 1 || calls["Lavaur"] != 2 || got[2] == nil || got[2].ID != "fr:81140" {
		t.Fatalf("cache : %v %+v", calls, got)
	}
	// Plafond global atteint : une ville inconnue attend, les connues sont servies.
	got = o.Places(context.Background(), []City{{City: "Albi"}, {City: "Poitiers"}}, func() bool { return false })
	if calls["Albi"] != 0 || got[1] == nil {
		t.Fatalf("plafond : %v %+v", calls, got)
	}
}

func TestPickCommune(t *testing.T) {
	list := []commune{{Nom: "Lavaur", Code: "81140"}, {Nom: "Lavaur", Code: "24232"}}
	if m := pickCommune(list, "lavaur", false); m == nil || m.Code != "81140" {
		t.Fatalf("plus peuplée d'abord : %v", m)
	}
	if m := pickCommune([]commune{{Nom: "Paris", Code: "75056"}}, "paris 15", true); m == nil {
		t.Fatal("code postal seul : refusé")
	}
	if m := pickCommune([]commune{{Nom: "Murviel-lès-Montpellier"}}, "montpellier", false); m != nil {
		t.Fatalf("nom approché accepté : %v", m)
	}
	p := toPlace(commune{Nom: "Fort-de-France", Code: "97209", Dep: "972", Reg: "02"})
	if p.Zone != "om" || p.Pays != "Martinique" || p.X != nil {
		t.Fatalf("outre-mer : %+v", p)
	}
}

func TestOffersHTTP(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 12, 3, 14, 0, 0, 0, paris)
	svc := newSvc(t, dir, &now)
	offers, err := OpenOffers(dir)
	if err != nil {
		t.Fatal(err)
	}
	offers.now = func() time.Time { return now }
	offers.Geocode = func(_ context.Context, c City) (*Place, error) {
		return &Place{ID: "fr:86194", N: "Poitiers", Dep: "86", Reg: "75"}, nil
	}
	svc.Offers = offers
	admin := &client{t: t, svc: svc, admin: true}
	admin.must("POST", "/api/stages/admin/upload", sample(), 200)
	admin.must("POST", "/api/stages/admin/enabled", map[string]any{"on": true}, 200)

	lea := &client{t: t, svc: svc}
	mark := map[string]any{"id": 656394, "at": "2026-12-01 09:19:42"}
	lea.must("POST", "/api/stages/offers/seen", mark, 401) // sans session de l'université
	lea.must("POST", "/api/stages/offers/places", map[string]any{"cities": []City{{City: "Poitiers"}}}, 401)
	if out := lea.must("GET", "/api/stages/status", nil, 200); strings.Contains(string(out), "offer") {
		t.Fatalf("statut avant toute offre : %s", out)
	}
	lea.must("POST", "/api/stages/join", map[string]any{"ticket": "ST-lmartin-123456789"}, 200)
	lea.must("POST", "/api/stages/offers/seen", map[string]any{"id": 1, "at": "demain"}, 400)
	lea.must("POST", "/api/stages/offers/seen", mark, 200)

	// Le statut (public) annonce la dernière offre : de quoi poser la pastille, rien de personnel.
	var st struct {
		Enabled bool       `json:"enabled"`
		Offer   *OfferMark `json:"offer"`
	}
	json.Unmarshal(lea.must("GET", "/api/stages/status", nil, 200), &st)
	if !st.Enabled || st.Offer == nil || st.Offer.ID != 656394 {
		t.Fatalf("statut : %+v", st)
	}
	var pl struct {
		Places []*Place `json:"places"`
	}
	json.Unmarshal(lea.must("POST", "/api/stages/offers/places", map[string]any{"cities": []City{{City: "Poitiers"}, {City: ""}}}, 200), &pl)
	if len(pl.Places) != 2 || pl.Places[0] == nil || pl.Places[0].ID != "fr:86194" || pl.Places[1] != nil {
		t.Fatalf("villes : %+v", pl.Places)
	}
	many := make([]City, maxCitiesAsked+1)
	lea.must("POST", "/api/stages/offers/places", map[string]any{"cities": many}, 400)
	lea.must("POST", "/api/stages/offers/seen", map[string]any{"id": 656394, "at": "2026-12-01 09:19:42", "qui": "lmartin"}, 400) // champ inconnu
}
