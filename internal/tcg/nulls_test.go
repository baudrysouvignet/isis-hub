package tcg

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"testing"
)

// nulls liste les champs qui valent null dans le JSON envoyé à la page. Une liste « null » au lieu
// de [] fait planter l'affichage (st.matches.length) : la page des échanges ne s'ouvrait plus pour
// les joueurs qui avaient des doubles mais aucune correspondance (3.1.4).
func nulls(t *testing.T, v any) []string {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	var x any
	if err := json.Unmarshal(b, &x); err != nil {
		t.Fatal(err)
	}
	var out []string
	var walk func(path string, x any)
	walk = func(path string, x any) {
		switch x := x.(type) {
		case nil:
			out = append(out, path)
		case map[string]any:
			for k, v := range x {
				walk(path+"."+k, v)
			}
		case []any:
			for i, v := range x {
				walk(fmt.Sprintf("%s[%d]", path, i), v)
			}
		}
	}
	walk("", x)
	return out
}

func noNulls(t *testing.T, what string, v any) {
	t.Helper()
	if n := nulls(t, v); len(n) > 0 {
		t.Errorf("%s : champs null %s", what, strings.Join(n, ", "))
	}
}

func TestViewsHaveNoNullLists(t *testing.T) {
	// Avant le lancement : un joueur qui n'a encore rien.
	g0, _, _ := newGame(t)
	p0 := mustJoin(t, g0, "z", "Zoé Z.")
	v0, _ := g0.PlayerView(p0)
	noNulls(t, "joueur sans cartes", v0)
	noNulls(t, "vue publique avant lancement", g0.PublicView())

	g, _, ps := liveGame(t)
	a, b := ps[0], ps[1]
	g.OpenBooster(a)
	g.OpenBooster(b)
	// a : des doubles et une liste « Je cherche » que personne ne remplit ; b ne cherche rien.
	g.mu.Lock()
	var ids []string
	for id, c := range g.st.Cards {
		if c.Status == StatusPrinted {
			ids = append(ids, id)
		}
	}
	// Une commune d'abord : le cadeau (rien en retour) n'est permis que pour une petite valeur (3.2.3).
	sort.Slice(ids, func(i, j int) bool {
		return g.st.Cards[ids[i]].Rarity.tier() < g.st.Cards[ids[j]].Rarity.tier() || (g.st.Cards[ids[i]].Rarity == g.st.Cards[ids[j]].Rarity && ids[i] < ids[j])
	})
	g.st.Players[a].Owned[ids[0]] = []int{0, 0}
	g.st.Players[a].Wish = []string{ids[1]}
	delete(g.st.Players[b].Owned, ids[1])
	g.st.Players[b].Wish = nil
	g.mu.Unlock()
	for _, pid := range ps {
		v, _ := g.PlayerView(pid)
		noNulls(t, "joueur "+v.Me.Pseudo, v)
	}
	if v, _ := g.PlayerView(a); v.Matches == nil {
		t.Fatal("doubles sans correspondance : matches doit être [] et non null")
	}

	// Un cadeau (rien en retour), puis la table et l'historique.
	code, _, err := g.NewTrade(a, "")
	if err != nil {
		t.Fatal(err)
	}
	if err := g.JoinTrade(b, code); err != nil {
		t.Fatal(err)
	}
	s, _, _ := g.TradeView(a, code)
	noNulls(t, "table vide", s)
	if err := g.SetOffer(a, code, []Copy{{ids[0], 0}}); err != nil {
		t.Fatal(err)
	}
	s, _, _ = g.TradeView(b, code)
	g.SetReady(a, code, s.OfferV, true)
	g.SetReady(b, code, s.OfferV, true)
	for _, pid := range ps {
		s, _, _ := g.TradeView(pid, code)
		if s.Status != "done" {
			t.Fatalf("cadeau : statut %q", s.Status)
		}
		noNulls(t, "table terminée", s)
		v, _ := g.PlayerView(pid)
		noNulls(t, "après un cadeau", v)
	}
	noNulls(t, "vue publique", g.PublicView())
}
