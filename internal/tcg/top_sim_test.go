package tcg

import (
	"fmt"
	"os"
	"sort"
	"strings"
	"testing"
	"time"
)

// Simulation des boosters du podium « Depuis le début » (top.go), avec le vrai code du jeu et la
// partie de runLaunchSim (90 joueurs, vague 1 de 150 cartes, 20 jours de jeu). Le podium cumulé du
// jour `grantDay` reçoit ses boosters (5 / 4 / 3 cartes, une épique garantie) et les ouvre aussitôt.
//
//	TCG_SIM=1 go test ./internal/tcg/ -run TestTopPodiumSimulation -v
func TestTopPodiumSimulation(t *testing.T) {
	if os.Getenv("TCG_SIM") == "" {
		t.Skip("simulation : TCG_SIM=1 pour la lancer")
	}
	const seeds = 30
	var b strings.Builder
	for _, grantDay := range []int{3, 10, 18} {
		var with, without topSim
		for s := 0; s < seeds; s++ {
			with.add(runTopSim(t, int64(s+1), grantDay, true))
			without.add(runTopSim(t, int64(s+1), grantDay, false))
		}
		with.div(seeds)
		without.div(seeds)
		fmt.Fprintf(&b, "\n== podium donné au jour %d (moyenne sur %d tirages)\n", grantDay, seeds)
		fmt.Fprintf(&b, "stock d'épiques au don : %.0f exemplaires libres sur %.0f · pris par les épiques garanties : %.2f · réplique faute d'exemplaire : %.2f\n", with.epicFree, with.epicStock, with.epicGranted, with.replicas)
		fmt.Fprintf(&b, "cartes bonus : %.1f · épiques tirées en tout dans ces boosters : %.2f · légendaires+uniques : %.2f\n", with.bonusCards, with.bonusEpics, with.bonusTop)
		fmt.Fprintf(&b, "%-34s %12s %12s\n", "", "sans podium", "avec podium")
		row := func(name string, a, c float64) { fmt.Fprintf(&b, "%-34s %12.2f %12.2f\n", name, a, c) }
		row("podium : cartes différentes J20", without.topDistinct, with.topDistinct)
		row("podium : épiques J20", without.topEpics, with.topEpics)
		row("médiane : cartes différentes J20", without.medDistinct, with.medDistinct)
		row("médiane : épiques J20", without.medEpics, with.medEpics)
		row("autres : épiques J20 (moyenne)", without.otherEpics, with.otherEpics)
		row("exemplaires numérotés tirés J20", without.numbered, with.numbered)
	}
	t.Log(b.String())
}

type topSim struct {
	epicStock, epicFree, epicGranted, replicas float64
	bonusCards, bonusEpics, bonusTop           float64
	topDistinct, topEpics, medDistinct         float64
	medEpics, otherEpics, numbered             float64
}

func (r *topSim) fields() []*float64 {
	return []*float64{&r.epicStock, &r.epicFree, &r.epicGranted, &r.replicas, &r.bonusCards, &r.bonusEpics, &r.bonusTop, &r.topDistinct, &r.topEpics, &r.medDistinct, &r.medEpics, &r.otherEpics, &r.numbered}
}

func (r *topSim) add(o topSim) {
	of := o.fields()
	for i, f := range r.fields() {
		*f += *of[i]
	}
}

func (r *topSim) div(k float64) {
	for _, f := range r.fields() {
		*f /= k
	}
}

func runTopSim(t *testing.T, seed int64, grantDay int, grant bool) topSim {
	var res topSim
	top := map[string]bool{}
	simDayHook = func(g *Game, clk *clock, day int, base time.Time, players []string) {
		w := g.st.Waves[0]
		if day == grantDay && grant {
			for _, id := range w.Cards {
				if c := g.st.Cards[id]; c.Rarity == Epique {
					res.epicStock += float64(c.Run)
					res.epicFree += float64(c.Run - c.Issued)
				}
			}
			clk.t = base.Add(time.Hour)
			g.TopPodium = true
			g.grantTop(clk.t)
			g.TopPodium = false
			for _, pid := range players {
				for _, pk := range g.st.Players[pid].Packs {
					if pk.Kind != "top" {
						continue
					}
					top[pid] = true
					pulls, err := g.OpenPack(pid, pk.ID)
					if err != nil {
						t.Fatal(err)
					}
					for _, p := range pulls {
						c := g.st.Cards[p.Card]
						res.bonusCards++
						switch {
						case c.Rarity == Epique:
							res.bonusEpics++
						case c.Rarity.tier() >= 3:
							res.bonusTop++
						}
					}
					// L'épique garantie : celle que withEpic a ajoutée (une seule par booster au plus).
					res.epicGranted++
					for _, p := range pulls {
						if g.st.Cards[p.Card].Rarity == Epique && p.Replica {
							res.replicas++
							break
						}
					}
				}
			}
		}
		if day == grantDay && !grant {
			for _, cr := range g.ranking() {
				if topPackSize[cr.place] > 0 {
					top[cr.id] = true
				}
			}
		}
		if day != 20 {
			return
		}
		var distinct, epics []float64
		var oe, on float64
		for _, pid := range players {
			p := g.st.Players[pid]
			d, e := 0.0, 0.0
			for _, id := range w.Cards {
				if len(p.Owned[id]) > 0 || p.Replicas[id] > 0 {
					d++
				}
				if g.st.Cards[id].Rarity == Epique {
					e += float64(len(p.Owned[id]))
				}
			}
			if top[pid] {
				res.topDistinct += d
				res.topEpics += e
				continue
			}
			distinct = append(distinct, d)
			epics = append(epics, e)
			oe += e
			on++
		}
		if n := float64(len(top)); n > 0 {
			res.topDistinct /= n
			res.topEpics /= n
		}
		sort.Float64s(distinct)
		sort.Float64s(epics)
		res.medDistinct, res.medEpics = distinct[len(distinct)/2], epics[len(epics)/2]
		res.otherEpics = oe / on
		for _, id := range w.Cards {
			c := g.st.Cards[id]
			if c.Run > 0 {
				res.numbered += float64(min(c.Issued, c.Run))
			}
		}
	}
	defer func() { simDayHook = nil }()
	runLaunchSim(t, seed, 3)
	return res
}
