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
	// Ambiance : décor de saison du Hub, choisi par l'administrateur. Absent tant qu'il n'y en a
	// pas : rien ne se voit dans la réponse publique avant qu'il soit activé.
	Ambiance string `json:"ambiance,omitempty"`
}

// Ambiances : les décors possibles (« » : aucun).
var Ambiances = map[string]bool{"": true, "noel": true}

var DefaultLinks = []Link{{ID: "ent", Title: "ENT", Subtitle: "Portail de l'université", URL: "https://ent.univ-jfc.fr/"}}

type ContentStore struct {
	mu       sync.Mutex
	dir      string
	data     Content
	classes  calendar.Data
	grades   GradeBook
	OnChange func(calendar.Data) // appelé quand la répartition des classes change
}

// OpenContent charge les raccourcis et la répartition des classes ; `defaults` est la répartition
// livrée avec le code, utilisée tant que l'administrateur n'en a pas enregistré une autre.
func OpenContent(dir string, defaults calendar.Data) (*ContentStore, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	c := &ContentStore{dir: dir, data: Content{Links: DefaultLinks}, classes: defaults}
	if raw, err := os.ReadFile(filepath.Join(dir, "content.json")); err == nil {
		var saved Content
		if err := json.Unmarshal(raw, &saved); err != nil {
			return nil, err
		}
		if saved.Links != nil {
			c.data.Links = saved.Links
		}
		if Ambiances[saved.Ambiance] {
			c.data.Ambiance = saved.Ambiance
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

func (c *ContentStore) Get() Content {
	c.mu.Lock()
	defer c.mu.Unlock()
	return Content{Links: append([]Link(nil), c.data.Links...), Ambiance: c.data.Ambiance}
}

// SetAmbiance choisit le décor de saison du Hub (« » : aucun).
func (c *ContentStore) SetAmbiance(a string) error {
	if !Ambiances[a] {
		return errors.New("ambiance inconnue")
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	prev := c.data.Ambiance
	c.data.Ambiance = a
	raw, _ := json.MarshalIndent(c.data, "", " ")
	if err := disk.WriteFile(filepath.Join(c.dir, "content.json"), raw); err != nil {
		c.data.Ambiance = prev
		return err
	}
	return nil
}

// Classes rend la répartition en vigueur.
func (c *ContentStore) Classes() calendar.Data {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.classes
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
	prev := c.data.Links
	c.data.Links = clean
	raw, _ := json.MarshalIndent(c.data, "", " ")
	if err := disk.WriteFile(filepath.Join(c.dir, "content.json"), raw); err != nil {
		c.data.Links = prev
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
	httpx.Reply(w, http.StatusOK, s.cfg.Content.Classes())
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
		var in struct {
			Ambiance string `json:"ambiance"`
		}
		if !s.web.ReadJSON(w, r, 1<<10, &in) {
			return true
		}
		if err := s.cfg.Content.SetAmbiance(in.Ambiance); err != nil {
			httpx.Fail(w, http.StatusBadRequest, err.Error())
			return true
		}
		httpx.Reply(w, http.StatusOK, s.cfg.Content.Get())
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
		httpx.Reply(w, http.StatusOK, s.cfg.Content.Classes())
		return true
	}
	return false
}
