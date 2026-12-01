package tcg

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

func adventGame(t *testing.T) (*Game, *clock, []string) {
	t.Helper()
	g, clk, ps := liveGame(t)
	g.Advent = true
	clk.t = time.Date(2026, 12, 1, 10, 0, 0, 0, Paris)
	return g, clk, ps
}

func adventOf(t *testing.T, g *Game, pid string) *AdventView {
	t.Helper()
	v, _ := g.PlayerView(pid)
	noNulls(t, "vue avec le calendrier", v)
	return v.Advent
}

// 3.2.0 : une fenêtre par jour, le contenu du calendrier, les tirages au taux d'un booster.
func TestAdventWindows(t *testing.T) {
	g, clk, ps := adventGame(t)
	a := ps[0]
	v := adventOf(t, g, a)
	if v == nil || len(v.Days) != 24 || v.Today != 1 || v.Left != 1 {
		t.Fatalf("calendrier du 1er : %+v", v)
	}
	if v.Days[0].State != "open" || v.Days[1].State != "locked" || len(v.Days[0].Gift) != 0 {
		t.Fatalf("1er ouvrable sans contenu dévoilé, 2 fermé : %+v %+v", v.Days[0], v.Days[1])
	}
	if g := v.Days[23].Gift; len(g) != 2 || g[0] != boosterSize || g[1] != boosterSize {
		t.Fatalf("le 24 annoncé : 2 boosters, %v", g)
	}
	for d := 2; d < 24; d++ {
		if len(v.Days[d-1].Gift) != 0 {
			t.Fatalf("contenu du %d dévoilé avant son ouverture", d)
		}
	}
	if _, err := g.OpenAdvent(a, 2); err == nil || !strings.Contains(err.Error(), "2 décembre") {
		t.Fatalf("fenêtre de demain : %v", err)
	}
	pulls, err := g.OpenAdvent(a, 0)
	if err != nil || len(pulls) != 1 {
		t.Fatalf("1er décembre : %d cartes, %v", len(pulls), err)
	}
	if _, err := g.OpenAdvent(a, 1); err == nil || !strings.Contains(err.Error(), "déjà") {
		t.Fatalf("seconde ouverture : %v", err)
	}
	v = adventOf(t, g, a)
	if v.Days[0].State != "opened" || len(v.Days[0].Gift) != 1 || v.Left != 0 {
		t.Fatalf("après ouverture : %+v, left %d", v.Days[0], v.Left)
	}
	held := 0
	for _, s := range g.st.Players[a].Owned {
		held += len(s)
	}
	for _, n := range g.st.Players[a].Replicas {
		held += n
	}
	if held != 1 {
		t.Fatalf("la carte est dans la collection : %d", held)
	}

	// Le 2 : deux cartes. Le 9 : un booster de 4.
	clk.t = time.Date(2026, 12, 2, 0, 0, 5, 0, Paris)
	if p, err := g.OpenAdvent(a, 0); err != nil || len(p) != 2 {
		t.Fatalf("2 décembre : %d cartes, %v", len(p), err)
	}
	clk.t = time.Date(2026, 12, 9, 18, 0, 0, 0, Paris)
	if p, err := g.OpenAdvent(a, 9); err != nil || len(p) != boosterSize {
		t.Fatalf("9 décembre : %d cartes, %v", len(p), err)
	}
	if n := g.st.Activity[calendarDay(clk.t)].Advent; n != 1 {
		t.Fatalf("statistiques du jour : %d", n)
	}
}

// Une fenêtre ratée se rattrape pendant adventGrace jours, puis elle est perdue.
func TestAdventCatchUp(t *testing.T) {
	g, clk, ps := adventGame(t)
	b := ps[1]
	clk.t = time.Date(2026, 12, 4, 9, 0, 0, 0, Paris) // 2 jours de rattrapage : 2, 3 et 4 encore ouvrables
	v := adventOf(t, g, b)
	if v.Days[0].State != "missed" || v.Days[1].State != "open" || v.Days[3].State != "open" || v.Left != 3 { // tirages, pas cartes
		t.Fatalf("le 4 : %+v %+v %+v, left %d", v.Days[0], v.Days[1], v.Days[3], v.Left)
	}
	if want := time.Date(2026, 12, 5, 0, 0, 0, 0, Paris); !v.Days[1].Until.Equal(want) {
		t.Fatalf("fenêtre du 2 jusqu'au %v", v.Days[1].Until)
	}
	if _, err := g.OpenAdvent(b, 1); err == nil || !strings.Contains(err.Error(), "ne s’ouvrait") {
		t.Fatalf("fenêtre perdue : %v", err)
	}
	if p, err := g.OpenAdvent(b, 2); err != nil || len(p) != 2 {
		t.Fatalf("rattrapage du 2 : %d, %v", len(p), err)
	}

	// Le 24 : deux boosters, l'un après l'autre ; le 26 encore, puis plus rien.
	clk.t = time.Date(2026, 12, 26, 23, 0, 0, 0, Paris)
	v = adventOf(t, g, b)
	if v == nil || v.Days[23].State != "open" || v.Left != 2 {
		t.Fatalf("le 26 : %+v", v)
	}
	for i := 0; i < 2; i++ {
		if p, err := g.OpenAdvent(b, 24); err != nil || len(p) != boosterSize {
			t.Fatalf("booster %d du 24 : %d, %v", i+1, len(p), err)
		}
		if i == 0 {
			if d := adventOf(t, g, b).Days[23]; d.State != "open" || d.Opened != 1 {
				t.Fatalf("après le premier booster du 24 : %+v", d)
			}
		}
	}
	if _, err := g.OpenAdvent(b, 24); err == nil {
		t.Fatal("troisième booster le 24")
	}
	if adventOf(t, g, b) != nil {
		t.Fatal("après le 24, plus rien à ouvrir : calendrier masqué")
	}
	a := ps[0]
	clk.t = time.Date(2026, 12, 27, 9, 0, 0, 0, Paris)
	if adventOf(t, g, a) != nil {
		t.Fatal("le 27 : plus de rattrapage du 24")
	}
	adm := g.AdminOverview().Advent
	if !adm.On || len(adm.Days) != 24 || adm.Days[1].Opened != 1 || adm.Days[23].Opened != 1 || adm.Cards != 2+2*boosterSize {
		t.Fatalf("administration : %+v", adm)
	}
}

// Hors décembre, avant le lancement ou sans le drapeau du serveur : pas de calendrier.
func TestAdventOff(t *testing.T) {
	g, clk, ps := adventGame(t)
	a := ps[0]
	clk.t = time.Date(2026, 11, 30, 23, 59, 0, 0, Paris)
	if adventOf(t, g, a) != nil {
		t.Fatal("calendrier en novembre")
	}
	if _, err := g.OpenAdvent(a, 0); err == nil {
		t.Fatal("ouverture en novembre")
	}
	clk.t = time.Date(2026, 12, 1, 0, 0, 0, 0, Paris)
	if adventOf(t, g, a) == nil {
		t.Fatal("pas de calendrier à minuit le 1er")
	}
	g.Advent = false
	if adventOf(t, g, a) != nil {
		t.Fatal("calendrier sans le drapeau du serveur")
	}
	g0, clk0, _ := newGame(t)
	g0.Advent = true
	clk0.t = time.Date(2026, 12, 3, 10, 0, 0, 0, Paris)
	z := mustJoin(t, g0, "z", "Zoé Z.")
	if adventOf(t, g0, z) != nil {
		t.Fatal("calendrier avant le lancement du jeu")
	}
}

// Le rythme des cartes numérotées compte les cartes du calendrier du jour.
func TestAdventPace(t *testing.T) {
	g, clk, _ := adventGame(t)
	clk.t = time.Date(2026, 12, 9, 10, 0, 0, 0, Paris) // un booster de 4 cartes ce jour-là
	for i := 0; i < 30; i++ {                          // assez de joueurs actifs pour dépasser le plancher de 10 boosters
		g.st.Players[mustJoin(t, g, fmt.Sprintf("x%d", i), "Joueur X.")].Seen = clk.t
	}
	g.mu.Lock()
	on := g.boostersPerDay(clk.t)
	g.Advent = false
	off := g.boostersPerDay(clk.t)
	g.mu.Unlock()
	// 30 joueurs actifs : 0,75 × 2 × 30 = 45 boosters par jour, plus 1,3 × 30 × 4 / 4 = 39.
	if off != 45 || on-off < 38.99 || on-off > 39.01 {
		t.Fatalf("rythme : %.2f avec le calendrier, %.2f sans", on, off)
	}
}
