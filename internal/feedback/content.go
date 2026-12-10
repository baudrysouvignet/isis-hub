package feedback

// Contenu modifiable par l'administrateur :
//   - les raccourcis (liens https affichés à tous les étudiants) ;
//   - la répartition des emplois du temps par classe (ressources ADE, groupes, langues, parcours et
//     codes de matières), qui remplace chaque année les règles livrées dans web/data/classes.json.
// Public en lecture, modifiable seulement avec la session administrateur. Stocké dans DATA_DIR.

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"isishub/internal/calendar"
	"isishub/internal/disk"
	"isishub/internal/httpx"
)

type Link struct {
	ID       string `json:"id"`
	Title    string `json:"title"`
	Subtitle string `json:"subtitle"`
	URL      string `json:"url"`
}

type Content struct {
	Links []Link `json:"links"`
	// Seasons : les ambiances de saison (décors du Hub) qui se montrent, toujours ou à leurs dates.
	// Absent tant qu'aucune n'est activée : rien ne se voit dans la réponse publique avant.
	Seasons map[string]Season `json:"seasons,omitempty"`
}

// Season : quand une ambiance se montre. Mode « off » : coupée ; « on » : toujours ; « auto » :
// chaque année, du jour From au jour To compris (« MM-JJ », sans année : elle revient d'elle-même).
// La page compare avec la date de l'appareil de l'étudiant (minuit chez lui). To avant From : à
// cheval sur deux années (du 26 décembre au 5 janvier, par exemple).
type Season struct {
	Mode string `json:"mode"`
	From string `json:"from,omitempty"`
	To   string `json:"to,omitempty"`
}

// Ambiances : les décors possibles, et leurs dates proposées (coupés tant que l'administrateur ne
// les active pas).
var Ambiances = map[string]Season{
	"noel":     {Mode: "off", From: "12-01", To: "12-31"},
	"nouvelan": {Mode: "off", From: "01-01", To: "01-10"},
}

// validDay : « MM-JJ » existe (le 29 février compris, il revient les années bissextiles).
func validDay(s string) bool {
	t, err := time.Parse("01-02-2006", s+"-2024")
	return err == nil && len(s) == 5 && t.Format("01-02") == s
}

// stored : content.json. Ambiance : avant la 4.1.1, un seul décor allumé à la main (« noel »).
type stored struct {
	Links    []Link            `json:"links"`
	Seasons  map[string]Season `json:"seasons,omitempty"`
	Ambiance string            `json:"ambiance,omitempty"`
}

var DefaultLinks = []Link{{ID: "ent", Title: "ENT", Subtitle: "Portail de l'université", URL: "https://ent.univ-jfc.fr/"}}

type ContentStore struct {
	mu       sync.Mutex
	dir      string
	links    []Link
	seasons  map[string]Season // toutes les ambiances connues, coupées comprises (leurs dates restent)
	classes  calendar.Data
	grades   GradeBook
	OnChange func(calendar.Data) // appelé quand la répartition des classes change
	// Resolve : la répartition telle que la page la reçoit, avec les dates des semestres
	// automatiques tirées d'ADE (calendar.Service.Resolve). Rien n'est enregistré.
	Resolve func(calendar.Data) calendar.Data
}

// OpenContent charge les raccourcis et la répartition des classes ; `defaults` est la répartition
// livrée avec le code, utilisée tant que l'administrateur n'en a pas enregistré une autre.
func OpenContent(dir string, defaults calendar.Data) (*ContentStore, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	c := &ContentStore{dir: dir, links: DefaultLinks, seasons: map[string]Season{}, classes: defaults}
	for id, def := range Ambiances {
		c.seasons[id] = def
	}
	if raw, err := os.ReadFile(filepath.Join(dir, "content.json")); err == nil {
		var saved stored
		if err := json.Unmarshal(raw, &saved); err != nil {
			return nil, err
		}
		if saved.Links != nil {
			c.links = saved.Links
		}
		for id, se := range saved.Seasons {
			if clean, err := checkSeason(id, se); err == nil {
				c.seasons[id] = clean
			}
		}
		if saved.Ambiance == "noel" && saved.Seasons == nil {
			// Avant la 4.1.1, Noël s'allumait à la main : il devient programmé (du 1er au 31 décembre),
			// et le Nouvel An le suit (du 1er au 10 janvier), chaque année. Une seule fois : ensuite,
			// c'est le réglage enregistré qui compte.
			c.seasons["noel"] = Season{Mode: "auto", From: "12-01", To: "12-31"}
			c.seasons["nouvelan"] = Season{Mode: "auto", From: "01-01", To: "01-10"}
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if raw, err := os.ReadFile(filepath.Join(dir, "classes.json")); err == nil {
		var saved calendar.Data
		if err := json.Unmarshal(raw, &saved); err != nil {
			return nil, fmt.Errorf("classes.json : %w", err)
		}
		if err := saved.Validate(); err != nil {
			return nil, fmt.Errorf("classes.json : %w", err)
		}
		c.classes = saved
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if err := c.loadGrades(); err != nil {
		return nil, err
	}
	return c, nil
}

// Get : ce que voit tout le monde (les ambiances coupées n'y sont pas).
func (c *ContentStore) Get() Content {
	c.mu.Lock()
	defer c.mu.Unlock()
	out := Content{Links: append([]Link(nil), c.links...)}
	for id, se := range c.seasons {
		if se.Mode == "off" {
			continue
		}
		if out.Seasons == nil {
			out.Seasons = map[string]Season{}
		}
		out.Seasons[id] = se
	}
	return out
}

// Seasons : toutes les ambiances, coupées comprises (administration).
func (c *ContentStore) Seasons() map[string]Season {
	c.mu.Lock()
	defer c.mu.Unlock()
	out := make(map[string]Season, len(c.seasons))
	for id, se := range c.seasons {
		out[id] = se
	}
	return out
}

func checkSeason(id string, se Season) (Season, error) {
	def, ok := Ambiances[id]
	if !ok {
		return se, errors.New("ambiance inconnue")
	}
	if se.Mode != "off" && se.Mode != "on" && se.Mode != "auto" {
		return se, errors.New("état inconnu (off, on ou auto)")
	}
	if se.Mode == "auto" && (!validDay(se.From) || !validDay(se.To)) {
		return se, errors.New("dates invalides (jour et mois)")
	}
	if !validDay(se.From) || !validDay(se.To) {
		se.From, se.To = def.From, def.To
	}
	return Season{Mode: se.Mode, From: se.From, To: se.To}, nil
}

// SetSeason règle une ambiance : coupée, toujours, ou chaque année entre deux dates.
func (c *ContentStore) SetSeason(id string, se Season) error {
	clean, err := checkSeason(id, se)
	if err != nil {
		return err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	prev := c.seasons[id]
	c.seasons[id] = clean
	if err := c.save(); err != nil {
		c.seasons[id] = prev
		return err
	}
	return nil
}

// save écrit content.json (verrou déjà pris).
func (c *ContentStore) save() error {
	raw, _ := json.MarshalIndent(stored{Links: c.links, Seasons: c.seasons}, "", " ")
	return disk.WriteFile(filepath.Join(c.dir, "content.json"), raw)
}

// Classes rend la répartition en vigueur.
func (c *ContentStore) Classes() calendar.Data {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.classes
}

// ClassesView : la répartition avec les dates des semestres automatiques (page, administration).
func (c *ContentStore) ClassesView() calendar.Data {
	d := c.Classes()
	if c.Resolve != nil {
		return c.Resolve(d)
	}
	return d
}

// SetLinks remplace les raccourcis (12 au plus, adresses https uniquement).
func (c *ContentStore) SetLinks(links []Link) error {
	if len(links) > 12 {
		return errors.New("12 raccourcis au maximum")
	}
	clean := make([]Link, 0, len(links))
	for i, l := range links {
		l.Title = clean1(l.Title, 40)
		l.Subtitle = clean1(l.Subtitle, 80)
		u, err := url.Parse(strings.TrimSpace(l.URL))
		if l.Title == "" || err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil || len(l.URL) > 500 {
			return fmt.Errorf("raccourci %d : titre et adresse https:// obligatoires", i+1)
		}
		l.URL = u.String()
		l.ID = fmt.Sprintf("l%d", i+1)
		clean = append(clean, l)
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	prev := c.links
	c.links = clean
	if err := c.save(); err != nil {
		c.links = prev
		return err
	}
	return nil
}

// SetClasses remplace la répartition des emplois du temps (validée avant enregistrement).
func (c *ContentStore) SetClasses(d calendar.Data) error {
	if err := d.Validate(); err != nil {
		return err
	}
	raw, _ := json.MarshalIndent(d, "", " ")
	c.mu.Lock()
	if err := disk.WriteFile(filepath.Join(c.dir, "classes.json"), raw); err != nil {
		c.mu.Unlock()
		return err
	}
	c.classes = d
	c.mu.Unlock()
	if c.OnChange != nil {
		c.OnChange(d)
	}
	return nil
}

func clean1(s string, max int) string { return clean(s, max, false) }

// ------------------------------------------------------------ routes

func (s *Service) handleContent(w http.ResponseWriter, r *http.Request) {
	if s.cfg.Content == nil {
		httpx.Fail(w, http.StatusNotFound, "inconnu")
		return
	}
	if r.Method != http.MethodGet {
		httpx.Fail(w, http.StatusMethodNotAllowed, "GET attendu")
		return
	}
	httpx.Reply(w, http.StatusOK, s.cfg.Content.Get())
}

func (s *Service) handleClasses(w http.ResponseWriter, r *http.Request) {
	if s.cfg.Content == nil {
		httpx.Fail(w, http.StatusNotFound, "inconnu")
		return
	}
	if r.Method != http.MethodGet {
		httpx.Fail(w, http.StatusMethodNotAllowed, "GET attendu")
		return
	}
	w.Header().Set("Cache-Control", "no-cache")
	httpx.Reply(w, http.StatusOK, s.cfg.Content.ClassesView())
}

// adminContent gère /api/admin/links et /api/admin/classes (session déjà vérifiée).
func (s *Service) adminContent(w http.ResponseWriter, r *http.Request, action string) bool {
	if s.cfg.Content == nil {
		return false
	}
	switch action {
	case "links":
		var in struct {
			Links []Link `json:"links"`
		}
		if !s.web.ReadJSON(w, r, 16<<10, &in) {
			return true
		}
		if err := s.cfg.Content.SetLinks(in.Links); err != nil {
			httpx.Fail(w, http.StatusBadRequest, err.Error())
			return true
		}
		httpx.Reply(w, http.StatusOK, s.cfg.Content.Get())
		return true
	case "ambiance":
		// GET : toutes les ambiances (coupées comprises, avec leurs dates) ; POST : en régler une.
		if r.Method == http.MethodGet {
			httpx.Reply(w, http.StatusOK, s.cfg.Content.Seasons())
			return true
		}
		var in struct {
			ID string `json:"id"`
			Season
		}
		if !s.web.ReadJSON(w, r, 1<<10, &in) {
			return true
		}
		if err := s.cfg.Content.SetSeason(in.ID, in.Season); err != nil {
			httpx.Fail(w, http.StatusBadRequest, err.Error())
			return true
		}
		httpx.Reply(w, http.StatusOK, s.cfg.Content.Seasons())
		return true
	case "grades":
		s.adminGrades(w, r)
		return true
	case "grades/coefs":
		s.adminGradesCoefs(w, r)
		return true
	case "grades/bulk":
		s.adminGradesBulk(w, r)
		return true
	case "classes":
		var in calendar.Data
		if !s.web.ReadJSON(w, r, 256<<10, &in) {
			return true
		}
		if err := s.cfg.Content.SetClasses(in); err != nil {
			httpx.Fail(w, http.StatusBadRequest, err.Error())
			return true
		}
		httpx.Reply(w, http.StatusOK, s.cfg.Content.ClassesView())
		return true
	}
	return false
}
