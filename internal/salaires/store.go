package salaires

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"time"

	"isishub/internal/disk"
	"isishub/internal/httpx"
)

// Fichiers, dans le dossier de données :
//   - salaires.json : les réponses réduites à leurs tranches (jamais le fichier brut du sondage) ;
//   - salaires-state.json : simulateur ouvert ou non, date du dépôt, sessions.
//
// Rien sur les étudiants qui s'en servent : une session n'est qu'une empreinte de jeton, une date
// d'expiration et « administration ou non » (aperçu avant l'ouverture). Les profils envoyés pour
// le calcul ne sont ni gardés ni notés.
const (
	dataFile  = "salaires.json"
	stateFile = "salaires-state.json"

	sessionTTL = 30 * 24 * time.Hour
)

type state struct {
	Enabled  bool           `json:"enabled"`
	Uploaded time.Time      `json:"uploaded,omitzero"`
	Sessions httpx.Sessions `json:"sessions"`
}

// Store : les réponses, le moteur de calcul et l'état du simulateur.
type Store struct {
	dir string
	now func() time.Time

	// write : tenu par chaque écriture de l'administration (Put, Delete, SetEnabled) du début à la
	// fin. Put apprend le modèle hors de mu (quelques secondes : les étudiants ne l'attendent pas),
	// mais une suppression ou un autre dépôt arrivés pendant ce temps passent après lui, dans
	// l'ordre : une suppression confirmée n'est plus défaite par un dépôt qui finit après elle.
	write sync.Mutex

	mu   sync.Mutex
	data *Dataset
	eng  *engine
	info []byte // Info déjà encodée
	st   state
}

// Open lit l'état et les réponses (s'il y en a) dans dir.
func Open(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	s := &Store{dir: dir, now: time.Now, st: state{Sessions: httpx.Sessions{}}}
	b, err := os.ReadFile(filepath.Join(dir, stateFile))
	switch {
	case err == nil:
		if err := json.Unmarshal(b, &s.st); err != nil {
			return nil, err
		}
		if s.st.Sessions == nil {
			s.st.Sessions = httpx.Sessions{}
		}
	case !errors.Is(err, os.ErrNotExist):
		return nil, err
	}
	if b, err := os.ReadFile(filepath.Join(dir, dataFile)); err == nil {
		var d Dataset
		if err := json.Unmarshal(b, &d); err != nil {
			return nil, err
		}
		if err := d.Validate(); err != nil {
			return nil, err
		}
		eng, info := prepare(&d, b)
		s.install(&d, eng, info)
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	return s, nil
}

// Info : ce que la page reçoit à l'ouverture (catégories, conseils relus, chiffres du sondage).
type Info struct {
	N         int                 `json:"n"`
	Source    string              `json:"source"`
	Extracted string              `json:"extracted"`
	Promos    [2]int              `json:"promos"`
	Grouped   int                 `json:"grouped"`
	Min       int                 `json:"min"`
	Spread    int                 `json:"spread"`
	Mdae      float64             `json:"mdae"`
	Dims      map[string][]string `json:"dims"`
	Adv       []string            `json:"adv"`
	Regions   map[string]string   `json:"regions"` // catégorie → code INSEE (carte)
	Tips      []string            `json:"tips"`
	// Stamp : empreinte du fichier en place, rendue aussi par chaque calcul. Un fichier remplacé
	// pendant qu'un étudiant a la page ouverte change ses catégories : la page les relit.
	Stamp string `json:"stamp"`
}

// prepare apprend le modèle et encode Info, sans toucher au Store : quelques secondes pour un gros
// fichier (le modèle est appris en mettant chaque réponse de côté), calculées hors du verrou pour
// que les étudiants ne restent pas bloqués pendant un dépôt.
func prepare(d *Dataset, raw []byte) (*engine, []byte) {
	eng := newEngine(d)
	sum := sha256.Sum256(raw)
	eng.stamp = hex.EncodeToString(sum[:6])
	in := Info{N: len(d.Rows), Source: d.Source, Extracted: d.Extracted, Promos: d.Promos, Grouped: d.Grouped, Min: MinShow, Spread: MinSpread,
		Mdae: float64(int(eng.models[0].mdae*1000+0.5)) / 1000, Dims: map[string][]string{}, Adv: d.Adv, Regions: map[string]string{}, Tips: []string{}, Stamp: eng.stamp}
	for dim := 0; dim < nDims; dim++ {
		in.Dims[dimNames[dim]] = d.Dims.of(dim)
	}
	for _, r := range d.Dims.Region {
		if c, ok := regionCodes[r]; ok {
			in.Regions[r] = c
		}
	}
	for _, t := range d.Tips {
		if t.On {
			in.Tips = append(in.Tips, t.T)
		}
	}
	info, _ := json.Marshal(in)
	return eng, info
}

// install met en place des réponses déjà préparées (verrou tenu, ou Store pas encore partagé).
func (s *Store) install(d *Dataset, eng *engine, info []byte) {
	s.data, s.eng, s.info = d, eng, info
}

func (s *Store) saveState() error {
	s.st.Sessions.Sweep(s.now())
	b, err := json.Marshal(s.st)
	if err != nil {
		return err
	}
	return disk.WriteFile(filepath.Join(s.dir, stateFile), b)
}

// Put installe des réponses (déjà décodées) après les avoir validées.
func (s *Store) Put(d *Dataset) error {
	if err := d.Validate(); err != nil {
		return err
	}
	b, err := json.Marshal(d)
	if err != nil {
		return err
	}
	s.write.Lock()
	defer s.write.Unlock()
	eng, info := prepare(d, b)
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := disk.WriteFile(filepath.Join(s.dir, dataFile), b); err != nil {
		return err
	}
	s.install(d, eng, info)
	s.st.Uploaded = s.now()
	return s.saveState()
}

// Data : une copie du fichier gardé (administration : éditeur et téléchargement).
func (s *Store) Data() *Dataset {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.data == nil {
		return nil
	}
	b, _ := json.Marshal(s.data)
	var d Dataset
	json.Unmarshal(b, &d)
	return &d
}

// Delete efface les réponses et ferme le simulateur.
func (s *Store) Delete() error {
	s.write.Lock()
	defer s.write.Unlock()
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := os.Remove(filepath.Join(s.dir, dataFile)); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	s.data, s.eng, s.info = nil, nil, nil
	s.st.Enabled = false
	s.st.Uploaded = time.Time{}
	return s.saveState()
}

// SetEnabled ouvre ou ferme le simulateur aux étudiants.
func (s *Store) SetEnabled(on bool) error {
	s.write.Lock()
	defer s.write.Unlock()
	s.mu.Lock()
	defer s.mu.Unlock()
	if on && s.data == nil {
		return errors.New("dépose d’abord le fichier du sondage")
	}
	s.st.Enabled = on
	return s.saveState()
}

// Enabled : simulateur ouvert (et réponses présentes).
func (s *Store) Enabled() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.st.Enabled && s.data != nil
}

// InfoJSON : Info encodée (nil sans réponses).
func (s *Store) InfoJSON() []byte {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.info
}

// Estimate : le calcul pour un profil ; ok = false sans réponses.
func (s *Store) Estimate(f Profile, target int) (Estimate, bool) {
	s.mu.Lock()
	eng := s.eng
	s.mu.Unlock()
	if eng == nil {
		return Estimate{}, false
	}
	return eng.Estimate(f, target), true
}

// ------------------------------------------------------------ sessions

// NewSession ouvre une session et rend son jeton (le serveur n'en garde que l'empreinte). Rien de
// la personne.
func (s *Store) NewSession() (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	tok, err := s.st.Sessions.Open(s.now(), sessionTTL)
	if err != nil {
		return "", err
	}
	return tok, s.saveState()
}

// Session : la session du jeton est-elle valable ? Rend son empreinte (limites de débit, en mémoire).
func (s *Store) Session(tok string) (string, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.st.Sessions.Get(tok, s.now())
}

// EndSession oublie une session.
func (s *Store) EndSession(tok string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.st.Sessions.End(tok) {
		return nil
	}
	return s.saveState()
}

// ------------------------------------------------------------ administration

// Issue : ce qui mérite d'être revu dans une réponse (éditeur de l'administration).
func (d *Dataset) issues(r *Row) []string {
	var out []string
	vague := func(labels []string, v int) bool {
		return v >= 0 && v < len(labels) && (labels[v] == otherLabel[dPoste] || labels[v] == otherLabel[dRegion])
	}
	if vague(d.Dims.Poste, r.Poste) {
		out = append(out, "poste")
	}
	if vague(d.Dims.Region, r.Region) {
		out = append(out, "region")
	}
	if r.Total < r.Base {
		out = append(out, "total")
	}
	return out
}

// Status : l'état vu par l'administration.
type Status struct {
	Enabled   bool      `json:"enabled"`
	HasData   bool      `json:"hasData"`
	Uploaded  time.Time `json:"uploaded,omitzero"`
	Extracted string    `json:"extracted,omitempty"`
	Source    string    `json:"source,omitempty"`
	Promos    [2]int    `json:"promos"`
	Rows      int       `json:"rows"`
	Tips      int       `json:"tips"`
	TipsOn    int       `json:"tipsOn"`
	Issues    int       `json:"issues"` // réponses à revoir (dont imprécises)
	Errors    int       `json:"errors"` // réponses fausses à corriger (total sous le fixe)
	Mdae      float64   `json:"mdae,omitempty"`
	Min       int       `json:"min"`
	Spread    int       `json:"spread"`
}

// Status rend l'état du simulateur.
func (s *Store) Status() Status {
	s.mu.Lock()
	defer s.mu.Unlock()
	v := Status{Enabled: s.st.Enabled && s.data != nil, HasData: s.data != nil, Uploaded: s.st.Uploaded, Min: MinShow, Spread: MinSpread}
	if d := s.data; d != nil {
		v.Extracted, v.Source, v.Promos, v.Rows, v.Tips = d.Extracted, d.Source, d.Promos, len(d.Rows), len(d.Tips)
		for _, t := range d.Tips {
			if t.On {
				v.TipsOn++
			}
		}
		for i := range d.Rows {
			if len(d.issues(&d.Rows[i])) > 0 {
				v.Issues++
			}
			if d.Rows[i].Total < d.Rows[i].Base {
				v.Errors++
			}
		}
		v.Mdae = float64(int(s.eng.models[0].mdae*1000+0.5)) / 1000
	}
	return v
}
