package tcg

import (
	"sort"
	"time"
)

// Boosters du podium « Depuis le début » (3.1.3), donnés une seule fois.
//
// Le podium du classement des créateurs depuis le début (ranking, leaderboard.go), tel qu'il est
// quand la version s'installe, reçoit un booster bonus avec une épique garantie :
//
//	1re place  5 cartes
//	2e place   4 cartes
//	3e place   3 cartes
//
// Ex æquo : même place, même booster, comme au podium. Les autres cartes se tirent au même taux
// qu'un booster du jour (draw) et peuvent être de toute rareté : seule l'épique est garantie.
// Valables 7 jours. Rien de nouveau n'est gardé sur les joueurs : un booster de plus dans leurs
// Packs, et la date du don (state.TopAt) pour ne jamais le refaire.
// Équilibrage : top_sim_test.go (TCG_SIM=1 go test ./internal/tcg/ -run TestTopPodiumSimulation -v).
var topPackSize = map[int]int{1: 5, 2: 4, 3: 3}

const topValid = 7 * 24 * time.Hour

// grantTop : une seule fois, dès que le jeu est lancé et qu'il y a un podium (verrou tenu). Seul le
// serveur de production l'active (Game.TopPodium) : les tests et simulations ne le voient pas.
func (g *Game) grantTop(now time.Time) {
	if !g.TopPodium || !g.st.TopAt.IsZero() || g.phase() != "live" {
		return
	}
	r := g.ranking()
	if len(r) == 0 {
		return
	}
	until := now.Add(topValid)
	for _, cr := range r { // du premier au dernier : places croissantes
		n := topPackSize[cr.place]
		if n == 0 {
			break
		}
		if p := g.st.Players[cr.id]; p != nil && !p.Muted {
			p.Packs = append(p.Packs, Pack{ID: "t1", Kind: "top", Rank: cr.place, Size: n, Epic: true, Until: until})
		}
	}
	g.st.TopAt = now
	g.dirty = true
}

// withEpic : le tirage contient au moins une épique. Sinon, sa carte la plus courante laisse la place
// à une épique : un exemplaire numéroté encore libre, de préférence d'une carte que le joueur n'a pas ;
// à défaut (tous les exemplaires d'épiques déjà tirés), une réplique d'épique. Aucune épique en jeu :
// le tirage reste tel quel.
func (g *Game) withEpic(p *Player, pulls []Pull) []Pull {
	if len(pulls) == 0 {
		return pulls
	}
	in := map[string]bool{}
	for _, pl := range pulls {
		if g.st.Cards[pl.Card].Rarity == Epique {
			return pulls
		}
		in[pl.Card] = true
	}
	var fresh, free, all []string
	for _, w := range g.st.Waves {
		if !w.Printed {
			continue
		}
		for _, id := range w.Cards {
			c := g.st.Cards[id]
			if c == nil || c.Status != StatusPrinted || c.Rarity != Epique || in[id] {
				continue
			}
			all = append(all, id)
			if c.Run == 0 || c.Issued < c.Run {
				free = append(free, id)
				if len(p.Owned[id]) == 0 && p.Replicas[id] == 0 {
					fresh = append(fresh, id)
				}
			}
		}
	}
	pick := fresh
	if len(pick) == 0 {
		pick = free
	}
	if len(pick) == 0 {
		pick = all
	}
	if len(pick) == 0 {
		return pulls
	}
	id := pick[g.rnd(len(pick))]
	c := g.st.Cards[id]
	out := append([]Pull{{Card: id, Replica: c.Run > 0 && c.Issued >= c.Run}}, pulls[1:]...) // pulls[0] : la plus courante
	g.revealOrder(out)
	return out
}

// TopView : les boosters du podium « Depuis le début » (administration).
type TopView struct {
	At   time.Time `json:"at,omitzero"` // date du don (zéro : pas encore donnés)
	Rows []TopRow  `json:"rows"`
}

type TopRow struct {
	Pseudo string    `json:"pseudo"`
	Place  int       `json:"place"`
	Size   int       `json:"size"`
	Until  time.Time `json:"until"`
	Opened time.Time `json:"opened,omitzero"`
}

func (g *Game) topView() TopView {
	v := TopView{At: g.st.TopAt, Rows: []TopRow{}}
	for _, p := range g.st.Players {
		for _, pk := range p.Packs {
			if pk.Kind == "top" {
				v.Rows = append(v.Rows, TopRow{Pseudo: p.Pseudo, Place: pk.Rank, Size: pk.Size, Until: pk.Until, Opened: pk.Opened})
			}
		}
	}
	sort.Slice(v.Rows, func(i, j int) bool {
		if v.Rows[i].Place != v.Rows[j].Place {
			return v.Rows[i].Place < v.Rows[j].Place
		}
		return v.Rows[i].Pseudo < v.Rows[j].Pseudo
	})
	return v
}
