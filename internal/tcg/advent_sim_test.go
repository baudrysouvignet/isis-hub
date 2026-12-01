package tcg

import (
	"fmt"
	"os"
	"strings"
	"testing"
	"time"
)

// Simulation du calendrier de l'Avent (advent.go), avec le vrai code du jeu et la partie de
// runLaunchSim : 90 joueurs, une vague de 150 cartes sortie le 1er décembre, puis le mois de jeu.
// Trois profils : un tiers vient presque tous les jours (95 %), un tiers souvent (65 %), un tiers de
// temps en temps (30 %). À sa première venue du jour, un joueur ouvre toutes les fenêtres qu'il peut.
//
//	TCG_SIM=1 go test ./internal/tcg/ -run TestAdventSimulation -v
func TestAdventSimulation(t *testing.T) {
	if os.Getenv("TCG_SIM") == "" {
		t.Skip("simulation : TCG_SIM=1 pour la lancer")
	}
	variants := []struct {
		name  string
		on    bool
		grace int
		pace  float64
	}{
		{"sans calendrier", false, 0, 1},
		{"le jour même seulement", true, 0, 1},
		{"rattrapage 2 jours, rythme compté × 1", true, 2, 1},
		{"rattrapage 2 jours, rythme NON compté", true, 2, 0},
		{"rattrapage 2 jours, rythme compté × 1,3 (retenu)", true, 2, 1.3},
		{"rattrapage jusqu'au 31, × 1,3", true, 31, 1.3},
	}
	const seeds = 20
	var b strings.Builder
	var base adventSim
	for vi, v := range variants {
		var acc adventSim
		for s := 0; s < seeds; s++ {
			acc.add(runAdventSim(t, int64(s+1), v.on, v.grace, v.pace))
		}
		acc.div(seeds)
		if vi == 0 {
			base = acc
		}
		fmt.Fprintf(&b, "\n== %s\n%s", v.name, acc.String(base))
	}
	t.Log(b.String())
}

var adventProfiles = [3]string{"presque tous les jours", "souvent", "de temps en temps"}

type adventProfile struct {
	n, advent, boosters        float64 // joueurs, cartes du calendrier, cartes des boosters du jour
	d7, d14, d24, num24, top24 float64 // cartes différentes J7, J14, J24 ; exemplaires numérotés J24 ; épiques et mieux J24
	missed                     float64 // tirages du calendrier jamais ouverts
}

type adventSim struct {
	prof                      [3]adventProfile
	stock, num7, num14, num24 float64 // stock numéroté ; exemplaires numérotés tirés à J7, J14, J24
	replicas24, adventCards   float64
	epicFree14, legFree14     float64 // exemplaires d'épiques et de légendaires encore libres à J14
}

func (r *adventSim) fields() []*float64 {
	f := []*float64{&r.stock, &r.num7, &r.num14, &r.num24, &r.replicas24, &r.adventCards, &r.epicFree14, &r.legFree14}
	for i := range r.prof {
		p := &r.prof[i]
		f = append(f, &p.n, &p.advent, &p.boosters, &p.d7, &p.d14, &p.d24, &p.num24, &p.top24, &p.missed)
	}
	return f
}

func (r *adventSim) add(o adventSim) {
	of := o.fields()
	for i, f := range r.fields() {
		*f += *of[i]
	}
}

func (r *adventSim) div(k float64) {
	for _, f := range r.fields() {
		*f /= k
	}
}

func (r adventSim) String(base adventSim) string {
	var b strings.Builder
	pct := func(x float64) float64 { return 100 * x / r.stock }
	fmt.Fprintf(&b, "stock numéroté %.0f · tirés : J7 %.1f %% · J14 %.1f %% · J24 %.1f %% (sans calendrier : %.1f / %.1f / %.1f %%)\n",
		r.stock, pct(r.num7), pct(r.num14), pct(r.num24), 100*base.num7/base.stock, 100*base.num14/base.stock, 100*base.num24/base.stock)
	fmt.Fprintf(&b, "encore libres à J14 : %.1f épiques, %.1f légendaires · répliques tirées à J24 : %.0f (sans : %.0f) · cartes du calendrier : %.0f\n",
		r.epicFree14, r.legFree14, r.replicas24, base.replicas24, r.adventCards)
	fmt.Fprintf(&b, "%-24s %6s %8s %9s %7s %7s %7s %8s %8s %8s\n", "profil", "joueurs", "avent", "non ouv.", "diff J7", "diff J14", "diff J24", "numér.", "ép.+ J24", "boosters")
	for i, p := range r.prof {
		if p.n == 0 {
			continue
		}
		bp := base.prof[i]
		fmt.Fprintf(&b, "%-24s %6.0f %8.1f %9.1f %7.1f %7.1f %7.1f %8.1f %8.2f %8.1f   (sans : diff J24 %.1f, ép.+ %.2f)\n", adventProfiles[i], p.n, p.advent/p.n, p.missed/p.n, p.d7/p.n, p.d14/p.n, p.d24/p.n, p.num24/p.n, p.top24/p.n, p.boosters/p.n, bp.d24/bp.n, bp.top24/bp.n)
	}
	return b.String()
}

func runAdventSim(t *testing.T, seed int64, on bool, grace int, pace float64) adventSim {
	oldRel, oldDays, oldGrace, oldPace := simRelease, simDays, adventGrace, adventPace
	simRelease = time.Date(2026, 12, 1, 6, 0, 0, 0, Paris)
	simDays = 31
	adventGrace, adventPace = grace, pace
	defer func() {
		simRelease, simDays, adventGrace, adventPace = oldRel, oldDays, oldGrace, oldPace
		simCome, simVisitHook, simDayHook = nil, nil, nil
	}()
	come := [3]float64{0.95, 0.65, 0.30}
	simCome = func(i, day int) float64 { return come[i%3] }
	profile := map[string]int{}
	var res adventSim
	before := map[string]int{} // cartes possédées avant la venue (pour séparer calendrier et boosters)
	simVisitHook = func(g *Game, pid string, day int) {
		if !g.Advent {
			return
		}
		today, _ := adventToday(g.now())
		for d := 1; d <= min(today, adventDays); d++ {
			for {
				pulls, err := g.OpenAdvent(pid, d)
				if err != nil {
					break
				}
				res.prof[profile[pid]].advent += float64(len(pulls))
				res.adventCards += float64(len(pulls))
			}
		}
	}
	stats := func(g *Game, day int, players []string) {
		w := g.st.Waves[0]
		issued := 0.0
		for _, id := range w.Cards {
			c := g.st.Cards[id]
			if c.Run > 0 {
				issued += float64(c.Issued)
			}
			if day == 14 && c.Run > c.Issued {
				switch c.Rarity {
				case Epique:
					res.epicFree14 += float64(c.Run - c.Issued)
				case Legendaire:
					res.legFree14 += float64(c.Run - c.Issued)
				}
			}
			if day == 24 {
				res.replicas24 += float64(c.Replicas)
			}
		}
		switch day {
		case 7:
			res.num7 = issued
		case 14:
			res.num14 = issued
		case 24:
			res.num24 = issued
		}
		for _, pid := range players {
			p := g.st.Players[pid]
			pr := &res.prof[profile[pid]]
			distinct, numbered, top := 0, 0, 0
			for _, id := range w.Cards {
				c := g.st.Cards[id]
				if len(p.Owned[id]) > 0 || p.Replicas[id] > 0 {
					distinct++
				}
				for _, s := range p.Owned[id] {
					if s > 0 {
						numbered++
						if c.Rarity.tier() >= 2 {
							top++
						}
					}
				}
			}
			switch day {
			case 7:
				pr.d7 += float64(distinct)
			case 14:
				pr.d14 += float64(distinct)
			case 24:
				pr.d24 += float64(distinct)
				pr.num24 += float64(numbered)
				pr.top24 += float64(top)
			}
		}
	}
	simDayHook = func(g *Game, clk *clock, day int, base time.Time, players []string) {
		if day == 0 {
			g.Advent = on
			for i, pid := range players {
				profile[pid] = i % 3
				res.prof[i%3].n++
			}
			for _, id := range g.st.Waves[0].Cards {
				res.stock += float64(g.st.Cards[id].Run)
			}
		}
		if day == 7 || day == 14 || day == 24 {
			stats(g, day, players)
		}
		if day == simDays {
			for _, pid := range players {
				p := g.st.Players[pid]
				pr := &res.prof[profile[pid]]
				n := 0
				for _, s := range p.Owned {
					n += len(s)
				}
				for _, r := range p.Replicas {
					n += r
				}
				before[pid] = n
				if on {
					for d := 1; d <= adventDays; d++ {
						parts := adventPlan[d-1]
						for _, s := range parts[min(p.Advent[adventKey(2026, d)], len(parts)):] {
							pr.missed += float64(s)
						}
					}
				}
			}
		}
	}
	runLaunchSim(t, seed, 3)
	for pid, n := range before {
		res.prof[profile[pid]].boosters += float64(n)
	}
	for i := range res.prof {
		res.prof[i].boosters -= res.prof[i].advent
	}
	return res
}
