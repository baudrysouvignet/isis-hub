package calendar

// Dates des semestres d'après l'emploi du temps (4.3.5).
//
// Chaque semestre d'une classe a sa ressource ADE (FIE3 : 2572 pour le S5, 2663 pour le S6). Sans
// dates données par l'administration (semestre « auto », ou aucun semestre réglé : alors un par
// ressource de la classe), un semestre va de son premier jour de cours à son dernier, lus dans
// l'export de SA ressource. Entre deux semestres, la limite est le jour qui sépare le mieux leurs
// cours (quelques jours de janvier apparaissent dans les deux ; à égalité, le plus tard : les
// vacances restent au semestre qui finit). Un semestre sans cours (stage, emploi du temps pas encore
// publié) commence après le précédent. Un semestre réglé à la main n'est jamais chevauché.
//
// Les exports sont relus en arrière-plan, au plus toutes les 6 h (5 min après un échec) : une page
// n'attend jamais ADE pour ses dates ; avant la première lecture, le semestre n'a simplement pas de
// dates (comme avant). Les dates servent partout : emploi du temps (règles du semestre), Moodle,
// notes, agendas.

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

const (
	detectRefresh = 6 * time.Hour
	detectRetry   = 5 * time.Minute
)

// daySet : les jours de cours d'une ressource ADE.
type daySet struct {
	days    []string // AAAA-MM-JJ, triés, sans doublon
	fetched time.Time
	failed  time.Time
	busy    bool
}

var dtstartRE = regexp.MustCompile(`(?m)^DTSTART[^:\r\n]*:([0-9TZ]{8,16})`)

// CourseDays : les jours (AAAA-MM-JJ, heure de Paris) des séances d'un export ADE, triés.
func CourseDays(text string) []string {
	seen := map[string]bool{}
	var out []string
	for _, m := range dtstartRE.FindAllStringSubmatch(text, -1) {
		if d := DayOf(m[1]); d != "" && !seen[d] {
			seen[d] = true
			out = append(out, d)
		}
	}
	sort.Strings(out)
	return out
}

func (s *Service) resourceURL(r int) string {
	s.mu.RLock()
	project, season := s.data.ProjectID, s.data.Season
	s.mu.RUnlock()
	return fmt.Sprintf("%s/jsp/custom/modules/plannings/anonymous_cal.jsp?resources=%d&projectId=%d&calType=ical&firstDate=%s&lastDate=%s",
		s.ADEBase, r, project, season.First, season.Last)
}

// fetchDays lit l'export d'une ressource (en arrière-plan).
func (s *Service) fetchDays(r int) {
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	var days []string
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, s.resourceURL(r), nil)
	req.Header.Set("User-Agent", "ISIS-Hub")
	res, err := s.client.Do(req)
	if err == nil {
		defer res.Body.Close()
		var body []byte
		body, err = io.ReadAll(io.LimitReader(res.Body, 4<<20))
		if err == nil && (res.StatusCode != http.StatusOK || !startCal.Match(body)) {
			err = fmt.Errorf("ADE a répondu HTTP %d", res.StatusCode)
		}
		if err == nil {
			days = CourseDays(string(body))
		}
	}
	s.detMu.Lock()
	defer s.detMu.Unlock()
	ds := s.det[r]
	ds.busy = false
	if err != nil {
		ds.failed = time.Now()
		return
	}
	ds.days, ds.fetched = days, time.Now()
}

// daysOf : les jours de cours connus d'une ressource (nil : pas encore lus), et relance leur
// lecture en arrière-plan s'ils sont anciens.
func (s *Service) daysOf(r int) []string {
	s.detMu.Lock()
	defer s.detMu.Unlock()
	if s.det == nil {
		s.det = map[int]*daySet{}
	}
	ds := s.det[r]
	if ds == nil {
		ds = &daySet{}
		s.det[r] = ds
	}
	stale := ds.fetched.IsZero() || time.Since(ds.fetched) > detectRefresh
	if s.AutoDates && stale && !ds.busy && (ds.failed.IsZero() || time.Since(ds.failed) > detectRetry) {
		ds.busy = true
		go s.fetchDays(r)
	}
	return ds.days
}

// Warm lance la lecture des jours de cours de toutes les ressources (au démarrage du serveur).
func (s *Service) Warm() {
	s.mu.RLock()
	classes := s.data.Classes
	s.mu.RUnlock()
	for _, c := range classes {
		for _, r := range c.AllResources() {
			s.daysOf(r)
		}
	}
}

// Resolve : la répartition avec les dates des semestres automatiques (celles d'ADE), pour la page,
// l'administration et les agendas. Les données enregistrées ne changent pas.
func (s *Service) Resolve(d Data) Data {
	out := d
	out.Classes = make(map[string]Class, len(d.Classes))
	for key, c := range d.Classes {
		out.Classes[key] = s.resolveClass(key, c, d.Season)
	}
	return out
}

// yearLevel : l'année d'une classe d'après son nom (FIE4 → 4), 0 sinon.
func yearLevel(key string) int {
	if key == "" {
		return 0
	}
	n, err := strconv.Atoi(key[len(key)-1:])
	if err != nil {
		return 0
	}
	return n
}

func (s *Service) resolveClass(key string, c Class, season Season) Class {
	sems := make([]Semester, len(c.Semesters))
	copy(sems, c.Semesters)
	derived := len(sems) == 0
	if derived {
		// Aucun semestre réglé : un par ressource de la classe (deux au plus, le reste au premier),
		// tous en dates automatiques.
		for i, r := range c.Resources {
			if i < 2 {
				sems = append(sems, Semester{Resources: []int{r}, Auto: true})
			} else {
				sems[0].Resources = append(sems[0].Resources, r)
			}
		}
	}
	auto := false
	for _, x := range sems {
		auto = auto || x.Auto
	}
	if !auto {
		return c
	}
	days := make([][]string, len(sems))
	for i, x := range sems {
		seen := map[string]bool{}
		for _, r := range x.Resources {
			for _, d := range s.daysOf(r) {
				if !seen[d] {
					seen[d] = true
					days[i] = append(days[i], d)
				}
			}
		}
		sort.Strings(days[i])
	}
	if derived {
		// Dans l'ordre de leurs cours ; numéros d'après la classe (FIE4 : S7 puis S8).
		idx := make([]int, len(sems))
		for i := range idx {
			idx[i] = i
		}
		sort.SliceStable(idx, func(a, b int) bool {
			da, db := days[idx[a]], days[idx[b]]
			return len(da) > 0 && (len(db) == 0 || da[0] < db[0])
		})
		ordered, odays := make([]Semester, len(sems)), make([][]string, len(sems))
		level := yearLevel(key)
		for i, j := range idx {
			ordered[i], odays[i] = sems[j], days[j]
			if level > 0 {
				ordered[i].N = 2*level - 1 + i
			} else {
				ordered[i].N = i + 1
			}
		}
		sems, days = ordered, odays
	}
	spans := detectSpans(days, season)
	for i := range sems {
		if sems[i].Auto {
			sems[i].Start, sems[i].End = spans[i][0], spans[i][1]
		}
	}
	// Un semestre automatique ne chevauche jamais un voisin réglé à la main.
	for i := range sems {
		if !sems[i].Auto || sems[i].Start == "" {
			continue
		}
		if i > 0 && !sems[i-1].Auto && sems[i-1].End != "" && sems[i].Start <= sems[i-1].End {
			sems[i].Start = addDays(sems[i-1].End, 1)
		}
		if i+1 < len(sems) && !sems[i+1].Auto && sems[i+1].Start != "" && sems[i].End >= sems[i+1].Start {
			sems[i].End = addDays(sems[i+1].Start, -1)
		}
		if sems[i].Start > sems[i].End {
			sems[i].Start, sems[i].End = "", ""
		}
	}
	c.Semesters = sems
	return c
}

func addDays(day string, n int) string {
	t, err := time.Parse("2006-01-02", day)
	if err != nil {
		return ""
	}
	return t.AddDate(0, 0, n).Format("2006-01-02")
}

// boundary : premier jour du semestre suivant, entre les jours de cours a (ce semestre) et b (le
// suivant), triés : le jour qui les sépare le mieux (un rattrapage isolé ne déplace pas la limite) ;
// à égalité, le plus tard. Le même calcul que la page (core/grades.js, semesterSpans).
func boundary(a, b []string) string {
	if len(b) == 0 {
		if len(a) == 0 {
			return ""
		}
		return addDays(a[len(a)-1], 1)
	}
	if len(a) == 0 {
		return b[0]
	}
	candidates := append([]string{addDays(a[len(a)-1], 1)}, b...)
	best, bestCost := "", -1
	for _, d := range candidates {
		cost := 0
		for _, x := range a {
			if x >= d {
				cost++
			}
		}
		for _, x := range b {
			if x < d {
				cost++
			}
		}
		if bestCost < 0 || cost < bestCost || (cost == bestCost && d > best) {
			best, bestCost = d, cost
		}
	}
	return best
}

// detectSpans : [début, fin] de chaque semestre d'après ses jours de cours ("" : inconnu). Le premier
// commence à son premier cours, le dernier finit à son dernier (ou à la fin de l'année s'il n'a pas
// de cours : stage).
func detectSpans(days [][]string, season Season) [][2]string {
	n := len(days)
	out := make([][2]string, n)
	cuts := make([]string, n)
	for i := 0; i+1 < n; i++ {
		cuts[i] = boundary(days[i], days[i+1])
	}
	for i := 0; i < n; i++ {
		var start, end string
		if i == 0 {
			if len(days[0]) > 0 {
				start = days[0][0]
			}
		} else {
			start = cuts[i-1]
		}
		if i == n-1 {
			if len(days[i]) > 0 {
				end = days[i][len(days[i])-1]
			} else if start != "" && dateRE.MatchString(season.Last) {
				end = season.Last
			}
		} else if cuts[i] != "" {
			end = addDays(cuts[i], -1)
		}
		if start == "" || end == "" || start > end || (i > 0 && out[i-1][1] != "" && start <= out[i-1][1]) {
			continue
		}
		out[i] = [2]string{start, end}
	}
	return out
}

// semesterSig : ce qui, des semestres, change un agenda (clé du cache des calendriers construits).
func semesterSig(c Class) string {
	var b strings.Builder
	for _, x := range c.Semesters {
		fmt.Fprintf(&b, "%d:%s:%s;", x.N, x.Start, x.End)
	}
	return b.String()
}
