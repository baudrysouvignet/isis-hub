// Package feedback gère les retours envoyés depuis « Une idée ? » et leur administration.
//
// Depuis la 4.0.0, tous les retours sont anonymes : aucun nom, aucun identifiant d'étudiant n'est
// gardé, et l'administration ne peut pas savoir qui a écrit. Principes :
//   - ni auteur, ni heure (seulement le jour), ni écran : rapprochés du journal d'un proxy, ils
//     suffiraient à retrouver qui a écrit ; les infos techniques, si l'étudiant les joint, se
//     limitent au navigateur et à la version du Hub ;
//   - aucune adresse IP n'est enregistrée (elle sert seulement, en mémoire, à limiter le débit) ;
//   - « Mes propositions » fonctionne sans compte : à l'envoi, la page reçoit un jeton secret qu'elle
//     garde sur l'appareil ; le serveur n'en conserve que l'empreinte SHA-256 ;
//   - l'administration est réservée aux identifiants de ADMIN_USERS, prouvés par un ticket du CAS
//     de l'université vérifié par le serveur (cas.go), avec une session courte et des protections
//     CSRF (en-tête X-Hub-Admin, origine vérifiée, cookie SameSite=Strict).
package feedback

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"

	"isishub/internal/disk"
	"isishub/internal/httpx"
)

var (
	Types    = map[string]bool{"idea": true, "better": true, "bug": true, "other": true}
	Statuses = map[string]bool{"new": true, "review": true, "planned": true, "done": true, "declined": true}
	Zones    = map[string]bool{"Emploi du temps": true, "Mails": true, "Moodle": true, "Raccourcis": true, "Connexion": true, "Abonnement iCal": true, "Autre": true}
)

const maxItems = 10000

type Item struct {
	ID        int       `json:"id"`
	Created   time.Time `json:"created"`
	Updated   time.Time `json:"updated"`
	Type      string    `json:"type"`
	Zone      string    `json:"zone"`
	Title     string    `json:"title"`
	Desc      string    `json:"desc"`
	Tech      string    `json:"tech,omitempty"` // navigateur et version du Hub, si l'étudiant les joint
	Status    string    `json:"status"`
	Reply     string    `json:"reply,omitempty"`
	Note      string    `json:"note,omitempty"` // note interne, jamais montrée à l'étudiant
	TokenHash string    `json:"tokenHash"`
}

// Public est ce que l'étudiant voit de ses propres propositions.
type Public struct {
	ID      int       `json:"id"`
	Created time.Time `json:"created"`
	Type    string    `json:"type"`
	Zone    string    `json:"zone"`
	Title   string    `json:"title"`
	Status  string    `json:"status"`
	Reply   string    `json:"reply,omitempty"`
}

type Store struct {
	mu    sync.Mutex
	path  string
	items []Item
}

// Open charge (ou crée) le fichier des retours.
func Open(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	s := &Store{path: filepath.Join(dir, "feedback.json")}
	raw, err := os.ReadFile(s.path)
	if errors.Is(err, os.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(raw, &s.items); err != nil {
		return nil, err
	}
	// Retours d'avant la 4.0.0 : l'auteur (champ « author », ignoré à la lecture), l'heure exacte et
	// la taille d'écran disparaissent du fichier, réécrit tout de suite.
	changed := bytes.Contains(raw, []byte(`"author":`))
	for i := range s.items {
		changed = anonymize(&s.items[i]) || changed
	}
	if changed {
		if err := s.save(); err != nil {
			return nil, err
		}
	}
	return s, nil
}

// screenRE : la taille d'écran que les infos techniques portaient avant la 4.0.0.
var screenRE = regexp.MustCompile(` · écran \d+ × \d+`)

// anonymize : jour seulement (UTC), infos techniques sans l'écran. Rend true si l'entrée a changé.
func anonymize(it *Item) bool {
	day := it.Created.UTC().Truncate(24 * time.Hour)
	tech := screenRE.ReplaceAllString(it.Tech, "")
	if day.Equal(it.Created) && tech == it.Tech {
		return false
	}
	if it.Updated.Equal(it.Created) {
		it.Updated = day
	}
	it.Created, it.Tech = day, tech
	return true
}

// save écrit le fichier d'un seul coup (disk.WriteFile).
func (s *Store) save() error {
	// Sans échappement HTML (« < » restait « \u003c », six fois plus long) : le fichier n'est
	// jamais servi tel quel, et la page d'administration affiche tout comme du texte.
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	enc.SetIndent("", " ")
	if err := enc.Encode(s.items); err != nil {
		return err
	}
	return disk.WriteFile(s.path, buf.Bytes())
}

// clean retire les caractères de contrôle (sauf saut de ligne dans les textes longs) et coupe.
func clean(s string, max int, multiline bool) string {
	s = strings.TrimSpace(strings.ToValidUTF8(s, ""))
	var b strings.Builder
	n := 0
	for _, r := range s {
		if unicode.IsControl(r) && !(multiline && r == '\n') {
			continue
		}
		if n == max {
			break
		}
		b.WriteRune(r)
		n++
	}
	return b.String()
}

func token() (raw, hash string) {
	b := make([]byte, 32)
	rand.Read(b)
	raw = base64.RawURLEncoding.EncodeToString(b)
	sum := sha256.Sum256([]byte(raw))
	return raw, hex.EncodeToString(sum[:])
}

type NewItem struct {
	Type  string `json:"type"`
	Zone  string `json:"zone"`
	Title string `json:"title"`
	Desc  string `json:"desc"`
	Tech  string `json:"tech"`
	// Author : envoyé par les pages d'avant la 4.0.0 (encore en cache), accepté et jamais gardé.
	Author string `json:"author"`
}

var ErrInvalid = errors.New("proposition incomplète ou invalide")
var ErrFull = errors.New("trop de propositions enregistrées")

// Add enregistre une proposition et rend son numéro et le jeton secret de son auteur.
func (s *Store) Add(in NewItem) (int, string, error) {
	in.Title = clean(in.Title, 80, false)
	in.Desc = clean(in.Desc, 1000, true)
	in.Tech = clean(in.Tech, 200, false)
	if !Types[in.Type] || !Zones[in.Zone] || in.Title == "" || in.Desc == "" {
		return 0, "", ErrInvalid
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.items) >= maxItems {
		return 0, "", ErrFull
	}
	id := 1
	if n := len(s.items); n > 0 {
		id = s.items[n-1].ID + 1
	}
	raw, hash := token()
	it := Item{
		ID: id, Created: time.Now().UTC(), Type: in.Type, Zone: in.Zone, Title: in.Title, Desc: in.Desc,
		Tech: in.Tech, Status: "new", TokenHash: hash,
	}
	it.Updated = it.Created
	anonymize(&it) // aucun auteur ; le jour seulement ; pas d'écran
	s.items = append(s.items, it)
	if err := s.save(); err != nil {
		s.items = s.items[:len(s.items)-1]
		return 0, "", err
	}
	return id, raw, nil
}

// Mine rend les propositions dont la page détient le jeton.
func (s *Store) Mine(tokens []string) []Public {
	want := map[string]bool{}
	for _, t := range tokens {
		if len(t) >= 32 && len(t) <= 64 {
			want[httpx.HashToken(t)] = true
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []Public{}
	for _, it := range s.items {
		if want[it.TokenHash] {
			out = append(out, Public{ID: it.ID, Created: it.Created, Type: it.Type, Zone: it.Zone, Title: it.Title, Status: it.Status, Reply: it.Reply})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID > out[j].ID })
	return out
}

// All rend tout, pour l'administration (sans les empreintes de jetons).
func (s *Store) All() []Item {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]Item, len(s.items))
	for i, it := range s.items {
		it.TokenHash = ""
		out[len(s.items)-1-i] = it
	}
	return out
}

type Update struct {
	Status string `json:"status"`
	Reply  string `json:"reply"`
	Note   string `json:"note"`
}

var ErrNotFound = errors.New("proposition introuvable")

// Delete retire une proposition (administration) : la liste ne peut plus être bloquée par des
// envois abusifs, et une proposition traitée peut être effacée.
func (s *Store) Delete(id int) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.items {
		if s.items[i].ID != id {
			continue
		}
		prev := s.items
		s.items = append(append([]Item{}, s.items[:i]...), s.items[i+1:]...)
		if err := s.save(); err != nil {
			s.items = prev
			return err
		}
		return nil
	}
	return ErrNotFound
}

func (s *Store) Update(id int, u Update) (Item, error) {
	if !Statuses[u.Status] {
		return Item{}, ErrInvalid
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.items {
		if s.items[i].ID != id {
			continue
		}
		prev := s.items[i]
		s.items[i].Status = u.Status
		s.items[i].Reply = clean(u.Reply, 1000, true)
		s.items[i].Note = clean(u.Note, 1000, true)
		s.items[i].Updated = time.Now().UTC().Truncate(time.Second)
		if err := s.save(); err != nil {
			s.items[i] = prev
			return Item{}, err
		}
		out := s.items[i]
		out.TokenHash = ""
		return out, nil
	}
	return Item{}, ErrNotFound
}
