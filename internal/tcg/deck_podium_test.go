package tcg

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

// 3.1.3 : le deck de l'administration, et une carte retirée masquée pour tout le monde, même tirée.
func TestDeckAndRemovedCardHidden(t *testing.T) {
	g, _, ps := liveGame(t)
	a := ps[0]
	deck := g.AdminCards("deck", ImgURL)
	if len(deck) != 10 {
		t.Fatalf("deck : %d cartes (10 imprimées)", len(deck))
	}
	for i := 1; i < len(deck); i++ {
		if deck[i-1].No > deck[i].No {
			t.Fatal("deck : par numéro dans la vague")
		}
	}
	if n := g.AdminOverview().Counts["deck"]; n != 10 {
		t.Fatalf("compteur du deck : %d", n)
	}
	id := deck[0].ID
	g.mu.Lock()
	g.st.Players[a].Owned[id] = []int{0, 0}
	g.st.Players[a].Wish = []string{id}
	g.mu.Unlock()

	if err := g.ModerateCard(id, Moderate{Action: "remove"}); err != nil {
		t.Fatal(err)
	}
	v, _ := g.PlayerView(a)
	for _, c := range v.Cards {
		if c.ID == id {
			t.Fatal("carte retirée encore dans la collection")
		}
	}
	if len(v.Owned[id]) != 0 || len(v.Wish) != 0 {
		t.Fatal("carte retirée encore dans « mes cartes » ou « Je cherche »")
	}
	if v.Waves[0].Total != 9 {
		t.Fatalf("décompte de la vague : %d (9 en jeu)", v.Waves[0].Total)
	}
	if len(g.st.Players[a].Owned[id]) != 2 {
		t.Fatal("les exemplaires restent dans les données")
	}
	if d := g.AdminCards("deck", ImgURL); len(d) != 10 || d[0].Status != StatusRemoved {
		t.Fatal("la carte retirée reste dans le deck de l'administration")
	}
	// Ni échangée, ni tirée.
	code, _, err := g.NewTrade(a, "")
	if err != nil {
		t.Fatal(err)
	}
	if err := g.SetOffer(a, code, []Copy{{id, 0}}); err == nil || !strings.Contains(err.Error(), "retirée") {
		t.Fatalf("carte retirée posée sur la table : %v", err)
	}
	for i := 0; i < 200; i++ {
		for _, p := range g.draw(g.now(), 4) {
			if p.Card == id {
				t.Fatal("carte retirée tirée")
			}
		}
	}
	// Remise en jeu : elle revient chez ses propriétaires.
	if err := g.ModerateCard(id, Moderate{Action: "restore"}); err != nil {
		t.Fatal(err)
	}
	if v, _ := g.PlayerView(a); len(v.Owned[id]) != 2 {
		t.Fatal("remise en jeu : les exemplaires reviennent")
	}
}

// Un échange où l'un ne donne rien (cadeau) : l'historique ne contient jamais « null » (la page des
// échanges ne s'affichait plus pour ces joueurs).
func TestGiftTradeHistoryNeverNull(t *testing.T) {
	g, _, ps := liveGame(t)
	a, b := ps[0], ps[1]
	g.OpenBooster(a)
	var gift Copy
	for id, s := range g.st.Players[a].Owned { // un petit cadeau : une commune (3.2.3)
		if g.st.Cards[id].Rarity == Commune {
			gift = Copy{id, s[0]}
		}
	}
	if gift.Card == "" {
		t.Fatal("booster sans commune")
	}
	code, _, err := g.NewTrade(a, "")
	if err != nil {
		t.Fatal(err)
	}
	if err := g.JoinTrade(b, code); err != nil {
		t.Fatal(err)
	}
	if err := g.SetOffer(a, code, []Copy{gift}); err != nil {
		t.Fatal(err)
	}
	st, _, _ := g.TradeView(a, code)
	g.SetReady(a, code, st.OfferV, true)
	if err := g.SetReady(b, code, st.OfferV, true); err != nil {
		t.Fatal(err)
	}
	for _, pid := range []string{a, b} {
		v, _ := g.PlayerView(pid)
		raw, _ := json.Marshal(v.Trades)
		if len(v.Trades) != 1 || strings.Contains(string(raw), "null") {
			t.Fatalf("historique de %s : %s", pid, raw)
		}
	}
	// Ancien format (listes nulles dans tcg.json) : jamais renvoyées telles quelles.
	g.st.Players[b].Trades[0].Got = nil
	v, _ := g.PlayerView(b)
	if raw, _ := json.Marshal(v.Trades); strings.Contains(string(raw), "null") {
		t.Fatalf("ancien historique : %s", raw)
	}
}

// Podium « Depuis le début » : une seule fois, 5 / 4 / 3 cartes selon la place, une épique garantie.
func TestTopPodiumBoosters(t *testing.T) {
	g, clk, _ := liveGame(t)
	c := mustJoin(t, g, "c", "Chloé C.")
	_ = c
	g.Tick()
	if !g.st.TopAt.IsZero() {
		t.Fatal("donnés sans TopPodium (tests, simulations)")
	}
	// Une épique en jeu, le reste en communes.
	var epic string
	g.mu.Lock()
	for _, id := range g.st.Waves[0].Cards {
		card := g.st.Cards[id]
		card.Rarity, card.Run = Commune, 0
		if epic == "" {
			epic = id
			card.Rarity, card.Run, card.Issued = Epique, 10, 0
		}
	}
	g.mu.Unlock()
	g.TopPodium = true
	g.Tick()
	if g.st.TopAt.IsZero() {
		t.Fatal("boosters du podium pas donnés")
	}
	r := g.ranking()
	got := 0
	for _, cr := range r {
		want := topPackSize[cr.place]
		var pk *Pack
		for i := range g.st.Players[cr.id].Packs {
			if g.st.Players[cr.id].Packs[i].Kind == "top" {
				pk = &g.st.Players[cr.id].Packs[i]
			}
		}
		if want == 0 {
			if pk != nil {
				t.Fatalf("place %d : booster du podium en trop", cr.place)
			}
			continue
		}
		if pk == nil || pk.Size != want || !pk.Epic || pk.Rank != cr.place || pk.Until.Sub(clk.now()) != topValid {
			t.Fatalf("place %d : %+v", cr.place, pk)
		}
		got++
		// À part des récompenses de lancement, dans la vue du joueur.
		if v, _ := g.PlayerView(cr.id); v.Rewards == nil || len(v.Rewards.Top) != 1 {
			t.Fatalf("vue : %+v", v.Rewards)
		} else {
			for _, x := range v.Rewards.Packs {
				if x.Kind == "top" {
					t.Fatal("booster du podium mêlé aux récompenses de lancement")
				}
			}
		}
		pulls, err := g.OpenPack(cr.id, pk.ID)
		if err != nil {
			t.Fatal(err)
		}
		epics := 0
		for _, p := range pulls {
			if g.st.Cards[p.Card].Rarity == Epique {
				epics++
			}
		}
		if len(pulls) != want || epics < 1 {
			t.Fatalf("place %d : %d cartes, %d épique(s)", cr.place, len(pulls), epics)
		}
	}
	if got == 0 {
		t.Fatal("personne au podium")
	}
	// Une seule fois.
	at := g.st.TopAt
	clk.add(48 * time.Hour)
	g.Tick()
	if !g.st.TopAt.Equal(at) {
		t.Fatal("donnés deux fois")
	}
	if a := g.AdminRewards(); len(a.Top.Rows) != got {
		t.Fatalf("administration : %+v", a.Top)
	}
}

// Épique garantie : tous les exemplaires numérotés partis, une réplique d'épique ; aucune épique en
// jeu, le tirage reste tel quel.
func TestWithEpicFallback(t *testing.T) {
	g, _, ps := liveGame(t)
	p := g.st.Players[ps[0]]
	var epic string
	for _, id := range g.st.Waves[0].Cards {
		card := g.st.Cards[id]
		card.Rarity, card.Run = Commune, 0
		if epic == "" {
			epic = id
		}
	}
	pulls := g.draw(g.now(), 4)
	if out := g.withEpic(p, pulls); len(out) != len(pulls) {
		t.Fatal("aucune épique en jeu : tirage inchangé")
	}
	g.st.Cards[epic].Rarity, g.st.Cards[epic].Run, g.st.Cards[epic].Issued = Epique, 10, 10
	out := g.withEpic(p, g.draw(g.now(), 4))
	last := out[len(out)-1]
	if last.Card != epic || !last.Replica {
		t.Fatalf("épique épuisée : %+v", out)
	}
}
