package tcg

import (
	"fmt"
	"net/http"
	"time"
)

// Calendrier de l'Avent (3.2.0).
//
// Du 1er au 24 décembre, une fenêtre par jour s'ouvre à minuit (heure de Paris), en plus des deux
// boosters du jour. Le calendrier est le même pour tout le monde et il est écrit ici, dans le code
// public : personne n'a de meilleures fenêtres qu'un autre. Chaque fenêtre se tire au même taux par
// carte qu'un booster du jour (draw) : une carte au hasard, de toute rareté, comme d'habitude.
//
//	la plupart des jours   1 carte
//	5 jours                2 cartes   (2, 7, 12, 16, 21)
//	2 jours                1 booster  (9, 18 : 4 cartes)
//	le 24                  2 boosters (2 × 4 cartes, ouverts l'un après l'autre)
//
// Soit 42 cartes en plus sur le mois (8 par jour avec les deux boosters du jour). Une fenêtre pas
// ouverte le jour même se rattrape pendant adventGrace jours (jamais après le 31 décembre), puis elle
// est perdue.
//
// Rien de nouveau n'est gardé sur le joueur que les fenêtres ouvertes (Player.Advent). Le rythme des
// cartes numérotées compte ces cartes d'avance (boostersPerDay, adventPace) : elles ne partent pas
// plus vite qu'un mois sans calendrier.
//
// Simulation (90 joueurs, un tiers vient 95 % des jours, un tiers 65 %, un tiers 30 %) : cartes du
// calendrier sur le mois 42 / 40,3 / 27,5 avec 2 jours de rattrapage (le jour même seulement :
// 40 / 27,4 / 13 ; jusqu'au 31 : 42 / 42 / 41,3). Stock numéroté tiré à J7 34,0 % et à J14 92,1 %,
// contre 33,9 % et 91,1 % sans calendrier.
// Équilibrage : advent_sim_test.go (TCG_SIM=1 go test ./internal/tcg/ -run TestAdventSimulation -v).
var adventPlan = [24][]int{
	{1}, {2}, {1}, {1}, {1}, {1}, {2}, {1}, {boosterSize}, {1}, {1}, {2},
	{1}, {1}, {1}, {2}, {1}, {boosterSize}, {1}, {1}, {2}, {1}, {1}, {boosterSize, boosterSize},
}

// adventGrace : jours pendant lesquels une fenêtre ratée s'ouvre encore (0 : le jour même
// seulement ; 31 : jusqu'à la fin de décembre). Variable pour la simulation.
var adventGrace = 2

const adventDays = 24

// adventToday : jour de décembre à Paris (1 à 31) et année ; 0 hors décembre.
func adventToday(now time.Time) (day, year int) {
	t := now.In(Paris)
	if t.Month() != time.December {
		return 0, t.Year()
	}
	return t.Day(), t.Year()
}

func adventKey(year, day int) string { return fmt.Sprintf("%04d-12-%02d", year, day) }

// frDay : « 1er », « 2 »… (« le 1er décembre »).
func frDay(d int) string {
	if d == 1 {
		return "1er"
	}
	return fmt.Sprint(d)
}

// adventOn : le calendrier est ouvert (production : Game.Advent ; tests et simulations : non).
func (g *Game) adventOn(now time.Time) bool {
	d, _ := adventToday(now)
	return g.Advent && d > 0 && g.phase() == "live"
}

// adventOpenable : la fenêtre `day` peut encore s'ouvrir aujourd'hui.
func adventOpenable(day, today int) bool {
	return day >= 1 && day <= adventDays && today >= day && today-day <= adventGrace
}

// adventDeadline : fin du dernier jour où la fenêtre `day` s'ouvre (minuit, heure de Paris).
func adventDeadline(year, day int) time.Time {
	return time.Date(year, time.December, min(day+adventGrace, 31)+1, 0, 0, 0, 0, Paris)
}

// adventCards : cartes des fenêtres du jour, pour le rythme des cartes numérotées (boostersPerDay).
func (g *Game) adventCards(now time.Time) int {
	if !g.adventOn(now) {
		return 0
	}
	d, _ := adventToday(now)
	if d > adventDays {
		return 0
	}
	n := 0
	for _, s := range adventPlan[d-1] {
		n += s
	}
	return n
}

// OpenAdvent ouvre la fenêtre `day` du calendrier (0 : celle du jour), ou son booster suivant (le 24
// en a deux). Même tirage qu'un booster du jour, de la taille de la fenêtre.
func (g *Game) OpenAdvent(pid string, day int) ([]Pull, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	p := g.st.Players[pid]
	if p == nil {
		return nil, ErrNotFound
	}
	now := g.now()
	if !g.adventOn(now) {
		return nil, userErr(http.StatusConflict, "Le calendrier de l’Avent n’est pas ouvert.")
	}
	today, year := adventToday(now)
	if day == 0 {
		day = today
	}
	switch {
	case day < 1 || day > adventDays:
		return nil, ErrNotFound
	case day > today:
		return nil, userErr(http.StatusConflict, "Cette fenêtre s’ouvre le %s décembre.", frDay(day))
	case !adventOpenable(day, today):
		return nil, userErr(http.StatusConflict, "Cette fenêtre ne s’ouvrait plus après le %d décembre.", min(day+adventGrace, 31))
	}
	key := adventKey(year, day)
	parts := adventPlan[day-1]
	done := p.Advent[key]
	if done >= len(parts) {
		return nil, userErr(http.StatusConflict, "Cette fenêtre est déjà ouverte.")
	}
	pulls := g.draw(now, parts[done])
	if len(pulls) == 0 {
		return nil, userErr(http.StatusConflict, "Aucune carte à tirer pour l’instant.")
	}
	g.give(p, pulls, now)
	if p.Advent == nil {
		p.Advent = map[string]int{}
	}
	p.Advent[key] = done + 1
	p.LastDraw = pulls
	g.activity(now).Advent++
	g.dirty = true
	return pulls, nil
}

// AdventDay : une fenêtre du calendrier, vue par le joueur.
type AdventDay struct {
	Day    int       `json:"day"`
	State  string    `json:"state"`            // locked : pas encore ; open : à ouvrir ; opened : ouverte ; missed : ratée
	Gift   []int     `json:"gift,omitempty"`   // cartes de chaque tirage : seulement une fenêtre ouverte, et le 24
	Opened int       `json:"opened,omitempty"` // tirages déjà ouverts (le 24 : 2)
	Until  time.Time `json:"until,omitzero"`   // à ouvrir avant (fenêtre ouverte, pas encore tirée)
}

// AdventView : le calendrier du joueur.
type AdventView struct {
	Year  int         `json:"year"`
	Today int         `json:"today"` // jour de décembre (après le 24 : rattrapage)
	Grace int         `json:"grace"` // jours de rattrapage d'une fenêtre ratée
	Days  []AdventDay `json:"days"`
	Left  int         `json:"left"` // tirages à ouvrir maintenant
}

// adventView : nil hors calendrier, ou quand il n'y a plus rien à ouvrir après le 24 (verrou tenu).
func (g *Game) adventView(p *Player, now time.Time) *AdventView {
	if !g.adventOn(now) {
		return nil
	}
	today, year := adventToday(now)
	v := &AdventView{Year: year, Today: today, Grace: adventGrace, Days: make([]AdventDay, 0, adventDays)}
	for d := 1; d <= adventDays; d++ {
		parts := adventPlan[d-1]
		n := min(p.Advent[adventKey(year, d)], len(parts))
		day := AdventDay{Day: d, Opened: n}
		switch {
		case n >= len(parts):
			day.State = "opened"
		case d > today:
			day.State = "locked"
		case adventOpenable(d, today):
			day.State = "open"
			day.Until = adventDeadline(year, d)
			v.Left += len(parts) - n
		default:
			day.State = "missed"
		}
		if n > 0 || d == adventDays {
			day.Gift = append([]int{}, parts...)
		}
		v.Days = append(v.Days, day)
	}
	if today > adventDays && v.Left == 0 {
		return nil
	}
	return v
}

// AdventAdmin : le calendrier et ses fenêtres ouvertes, pour l'administration (des totaux, jamais
// qui).
type AdventAdmin struct {
	On    bool             `json:"on"`
	Year  int              `json:"year"`
	Today int              `json:"today"`
	Grace int              `json:"grace"`
	Days  []AdventAdminDay `json:"days"`
	Cards int              `json:"cards"` // cartes données par le calendrier jusqu'ici
}

// AdventAdminDay : une fenêtre, ce qu'elle donne et combien de joueurs l'ont ouverte.
type AdventAdminDay struct {
	Day    int   `json:"day"`
	Gift   []int `json:"gift"`
	Opened int   `json:"opened"` // joueurs qui l'ont ouverte (au moins un tirage)
}

// adventAdmin (verrou tenu).
func (g *Game) adventAdmin(now time.Time) AdventAdmin {
	today, year := adventToday(now)
	a := AdventAdmin{On: g.adventOn(now), Year: year, Today: today, Grace: adventGrace, Days: make([]AdventAdminDay, 0, adventDays)}
	for d := 1; d <= adventDays; d++ {
		parts := adventPlan[d-1]
		day := AdventAdminDay{Day: d, Gift: append([]int{}, parts...)}
		key := adventKey(year, d)
		for _, p := range g.st.Players {
			n := min(p.Advent[key], len(parts))
			if n > 0 {
				day.Opened++
			}
			for _, s := range parts[:n] {
				a.Cards += s
			}
		}
		a.Days = append(a.Days, day)
	}
	return a
}
