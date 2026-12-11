// Package bde : les événements du BDE dans l'emploi du temps de tous, publiés par les comptes du BDE
// que l'administration ajoute.
//
// Comptes du BDE : l'administration tape l'identifiant universitaire et un rôle (« Pôle soirées »).
// Le serveur ne garde pas l'identifiant : seulement son empreinte (HMAC avec une clé tirée de
// VAULT_PEPPER), et le rôle. À la connexion à l'Espace BDE, le ticket CAS validé par l'université
// donne l'identifiant, dont l'empreinte est comparée à la liste ; la session de l'appareil ne
// porte que l'empreinte du compte.
//
// Événements : publics (rien sur personne), jamais deux en même temps (vérifié ici), retirés d'eux-
// mêmes une fois passés. Le rôle de qui a publié n'est montré qu'à l'administration.
//
//	GET  events                    événements à venir (public)
//	POST join {ticket}             compte du BDE ? → session de cet appareil (cookie)
//	GET  me                        rôle du compte de la session
//	POST leave                     oublie la session
//	POST events {event}            publie ou modifie (session du BDE)
//	POST events/remove {id}        retire (session du BDE)
//	… admin, admin/members, admin/members/remove, admin/events/remove : administration (session /admin)
package bde

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"isishub/internal/cas"
	"isishub/internal/disk"
	"isishub/internal/httpx"
	"isishub/internal/visitor"
)

const (
	file        = "bde.json"
	cookieName  = "hub_bde"
	cookiePath  = "/api/bde/"
	csrfHeader  = "X-Hub-Bde"
	adminHeader = "X-Hub-Admin"
	sessionTTL  = 30 * 24 * time.Hour
	maxMembers  = 60
	maxEvents   = 120 // à venir
	maxSessions = 10  // par compte
)

// Member : un compte du BDE. ID : empreinte de l'identifiant ; jamais l'identifiant lui-même.
type Member struct {
	ID    string    `json:"id"`
	Role  string    `json:"role"`
	Added time.Time `json:"added"`
}

// Event : un événement du BDE. By : rôle du compte qui l'a publié (administration seulement).
type Event struct {
	ID      string    `json:"id"`
	Day     string    `json:"day"`   // AAAA-MM-JJ
	Start   string    `json:"start"` // HH:MM
	End     string    `json:"end"`   // HH:MM, après Start, le même jour
	Title   string    `json:"title"`
	Place   string    `json:"place,omitempty"`
	Address string    `json:"address,omitempty"`
	Price   string    `json:"price,omitempty"`
	Link    string    `json:"link,omitempty"` // réservation, https seulement
	Desc    string    `json:"desc,omitempty"`
	By      string    `json:"by,omitempty"`
	Created time.Time `json:"created,omitzero"`
}

type session struct {
	Member string    `json:"m"` // empreinte du compte
	Exp    time.Time `json:"exp"`
}

type state struct {
	Members  []Member           `json:"members"`
	Events   []Event            `json:"events"`
	Sessions map[string]session `json:"sessions"` // empreinte du jeton → session
}

// Store : bde.json, sous verrou.
type Store struct {
	mu   sync.Mutex
	path string
	key  []byte // clé des empreintes d'identifiants
	st   state
	now  func() time.Time
}

// Open lit DATA_DIR/bde.json. pepper : VAULT_PEPPER (vide seulement sur un poste de développement).
func Open(dir, pepper string) (*Store, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	m := hmac.New(sha256.New, []byte(pepper))
	m.Write([]byte("isis-hub/bde-members/v1"))
	s := &Store{path: filepath.Join(dir, file), key: m.Sum(nil), now: time.Now, st: state{Sessions: map[string]session{}}}
	b, err := os.ReadFile(s.path)
	switch {
	case err == nil:
		if err := json.Unmarshal(b, &s.st); err != nil {
			return nil, fmt.Errorf("%s : %w", file, err)
		}
		if s.st.Sessions == nil {
			s.st.Sessions = map[string]session{}
		}
	case !errors.Is(err, os.ErrNotExist):
		return nil, err
	}
	return s, nil
}

// Fingerprint : empreinte d'un identifiant universitaire (minuscules, espaces retirés).
func (s *Store) Fingerprint(user string) string {
	m := hmac.New(sha256.New, s.key)
	m.Write([]byte(strings.ToLower(strings.TrimSpace(user))))
	return hex.EncodeToString(m.Sum(nil))
}

func (s *Store) save() error {
	raw, err := json.Marshal(s.st)
	if err != nil {
		return err
	}
	return disk.WriteFile(s.path, raw)
}

var paris = func() *time.Location {
	if l, err := time.LoadLocation("Europe/Paris"); err == nil {
		return l
	}
	return time.UTC
}()

func (s *Store) today() string { return s.now().In(paris).Format("2006-01-02") }

// prune retire les événements terminés (dès leur heure de fin) et les sessions expirées (sous
// verrou). Vrai si quelque chose a changé.
func (s *Store) prune() bool {
	today, hm := s.today(), s.now().In(paris).Format("15:04")
	kept := s.st.Events[:0]
	for _, e := range s.st.Events {
		if e.Day > today || (e.Day == today && e.End > hm) {
			kept = append(kept, e)
		}
	}
	changed := len(kept) != len(s.st.Events)
	s.st.Events = kept
	now := s.now()
	for h, x := range s.st.Sessions {
		if now.After(x.Exp) {
			delete(s.st.Sessions, h)
			changed = true
		}
	}
	return changed
}

// ------------------------------------------------------------ comptes

func (s *Store) memberByID(id string) (Member, bool) {
	for _, m := range s.st.Members {
		if m.ID == id {
			return m, true
		}
	}
	return Member{}, false
}

// IsMember : l'identifiant validé par le CAS est-il un compte du BDE ? Rend son empreinte.
func (s *Store) IsMember(user string) (string, bool) {
	id := s.Fingerprint(user)
	s.mu.Lock()
	defer s.mu.Unlock()
	_, ok := s.memberByID(id)
	return id, ok
}

// AddMember ajoute (ou renomme) un compte du BDE.
func (s *Store) AddMember(user, role string) (Member, error) {
	user = strings.TrimSpace(user)
	if user == "" || len(user) > 64 || strings.ContainsAny(user, " @/\\") {
		return Member{}, errors.New("Identifiant universitaire attendu (ex. lmartin), sans adresse e-mail.")
	}
	role, err := text(role, 40, "Le rôle")
	if err != nil {
		return Member{}, err
	}
	if role == "" {
		return Member{}, errors.New("Indique un rôle (ex. Pôle soirées).")
	}
	id := s.Fingerprint(user)
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, m := range s.st.Members {
		if m.ID == id {
			s.st.Members[i].Role = role
			return s.st.Members[i], s.save()
		}
	}
	if len(s.st.Members) >= maxMembers {
		return Member{}, fmt.Errorf("%d comptes du BDE au plus.", maxMembers)
	}
	m := Member{ID: id, Role: role, Added: s.now().UTC().Truncate(time.Second)}
	s.st.Members = append(s.st.Members, m)
	return m, s.save()
}

// RemoveMember retire un compte et ferme ses sessions.
func (s *Store) RemoveMember(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	kept := s.st.Members[:0]
	for _, m := range s.st.Members {
		if m.ID != id {
			kept = append(kept, m)
		}
	}
	if len(kept) == len(s.st.Members) {
		return errors.New("Compte inconnu : déjà retiré ?")
	}
	s.st.Members = kept
	for h, x := range s.st.Sessions {
		if x.Member == id {
			delete(s.st.Sessions, h)
		}
	}
	return s.save()
}

// Members : les comptes, par date d'ajout.
func (s *Store) Members() []Member {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]Member{}, s.st.Members...)
}

// ------------------------------------------------------------ sessions

// NewSession ouvre une session pour un compte (le serveur ne garde que l'empreinte du jeton).
func (s *Store) NewSession(member string) (string, error) {
	tok, h, err := httpx.NewToken()
	if err != nil {
		return "", err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.prune()
	// 10 appareils au plus par compte : la plus ancienne session laisse sa place (bde.json ne grossit pas).
	for {
		oldest, n := "", 0
		for k, x := range s.st.Sessions {
			if x.Member != member {
				continue
			}
			n++
			if oldest == "" || x.Exp.Before(s.st.Sessions[oldest].Exp) {
				oldest = k
			}
		}
		if n < maxSessions {
			break
		}
		delete(s.st.Sessions, oldest)
	}
	s.st.Sessions[h] = session{Member: member, Exp: s.now().Add(sessionTTL)}
	return tok, s.save()
}

// Session : le compte de la session du jeton, s'il est toujours du BDE.
func (s *Store) Session(tok string) (Member, bool) {
	if tok == "" {
		return Member{}, false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	x, ok := s.st.Sessions[httpx.HashToken(tok)]
	if !ok || s.now().After(x.Exp) {
		return Member{}, false
	}
	return s.memberByID(x.Member)
}

// EndSession oublie une session.
func (s *Store) EndSession(tok string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	h := httpx.HashToken(tok)
	if _, ok := s.st.Sessions[h]; !ok {
		return nil
	}
	delete(s.st.Sessions, h)
	return s.save()
}

// ------------------------------------------------------------ événements

var (
	dayRE  = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
	timeRE = regexp.MustCompile(`^([01]\d|2[0-3]):[0-5]\d$`)
	idRE   = regexp.MustCompile(`^[0-9a-f]{16}$`)
)

// invisible : caractère de contrôle ou de mise en forme (U+202E, U+200B…), qui peut maquiller un
// titre ou un fichier d'agenda. Le retour à la ligne n'est permis que si newline.
func invisible(v string, newline bool) bool {
	for _, r := range v {
		if (r == '\n' && newline) || r == ' ' {
			continue
		}
		if unicode.IsControl(r) || unicode.In(r, unicode.Cf) {
			return true
		}
	}
	return false
}

// text : une ligne propre (espaces réduits), au plus max caractères.
func text(v string, max int, what string) (string, error) {
	v = strings.Join(strings.Fields(v), " ")
	if !utf8.ValidString(v) || strings.ContainsAny(v, "<>") || invisible(v, false) {
		return "", fmt.Errorf("%s contient des caractères refusés (< ou >, caractères invisibles).", what)
	}
	if utf8.RuneCountInString(v) > max {
		return "", fmt.Errorf("%s : %d caractères au plus.", what, max)
	}
	return v, nil
}

func minutes(hm string) int {
	var h, m int
	fmt.Sscanf(hm, "%d:%d", &h, &m)
	return h*60 + m
}

// Overlaps : deux événements le même jour dont les horaires se croisent.
func Overlaps(a, b Event) bool {
	return a.Day == b.Day && minutes(a.Start) < minutes(b.End) && minutes(b.Start) < minutes(a.End)
}

// clean vérifie et met en forme un événement envoyé par le BDE.
func (s *Store) clean(in Event) (Event, error) {
	var e Event
	var err error
	if e.Title, err = text(in.Title, 60, "Le titre"); err != nil {
		return e, err
	}
	if e.Title == "" {
		return e, errors.New("Donne un titre à l’événement.")
	}
	if e.Place, err = text(in.Place, 60, "Le lieu"); err != nil {
		return e, err
	}
	if e.Address, err = text(in.Address, 120, "L’adresse"); err != nil {
		return e, err
	}
	if e.Price, err = text(in.Price, 40, "Le prix"); err != nil {
		return e, err
	}
	desc := strings.ReplaceAll(strings.TrimSpace(in.Desc), "\r", "")
	if !utf8.ValidString(desc) || strings.ContainsAny(desc, "<>") || invisible(desc, true) || utf8.RuneCountInString(desc) > 400 || strings.Count(desc, "\n") > 6 {
		return e, errors.New("Description : 400 caractères et 7 lignes au plus, sans < ni >.")
	}
	e.Desc = desc
	if link := strings.TrimSpace(in.Link); link != "" {
		u, err := url.Parse(link)
		if err != nil || u.Scheme != "https" || u.Host == "" || len(link) > 300 || u.User != nil {
			return e, errors.New("Le lien de réservation doit être une adresse https://.")
		}
		e.Link = u.String()
	}
	if !dayRE.MatchString(in.Day) {
		return e, errors.New("Choisis le jour de l’événement.")
	}
	d, err := time.ParseInLocation("2006-01-02", in.Day, paris)
	if err != nil {
		return e, errors.New("Jour invalide.")
	}
	today := s.today()
	if in.Day < today {
		return e, errors.New("Ce jour est déjà passé.")
	}
	if d.After(s.now().AddDate(1, 0, 0)) {
		return e, errors.New("Un an à l’avance au plus.")
	}
	if !timeRE.MatchString(in.Start) || !timeRE.MatchString(in.End) || minutes(in.End) <= minutes(in.Start) {
		return e, errors.New("La fin doit venir après l’arrivée, le même jour (une soirée finit au plus tard à 23 h 59).")
	}
	if in.Day == today && in.End <= s.now().In(paris).Format("15:04") {
		return e, errors.New("Cet événement est déjà terminé.")
	}
	e.Day, e.Start, e.End = in.Day, in.Start, in.End
	return e, nil
}

// ErrOverlap : un autre événement du BDE a lieu en même temps.
type ErrOverlap struct{ With Event }

func (e ErrOverlap) Error() string {
	return fmt.Sprintf("Chevauche « %s » (%s – %s) : deux événements du BDE ne peuvent pas avoir lieu en même temps.", e.With.Title, e.With.Start, e.With.End)
}

// Save publie un événement (id vide) ou le modifie. by : rôle du compte.
func (s *Store) Save(in Event, by string) (Event, error) {
	e, err := s.clean(in)
	if err != nil {
		return e, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.prune()
	idx := -1
	if in.ID != "" {
		for i, x := range s.st.Events {
			if x.ID == in.ID {
				idx = i
			}
		}
		if idx < 0 {
			return e, errors.New("Événement introuvable (déjà passé ou retiré ?).")
		}
	}
	for i, x := range s.st.Events {
		if i != idx && Overlaps(x, e) {
			return e, ErrOverlap{With: x}
		}
	}
	e.By = by
	if idx >= 0 {
		e.ID, e.Created = s.st.Events[idx].ID, s.st.Events[idx].Created
		s.st.Events[idx] = e
	} else {
		if len(s.st.Events) >= maxEvents {
			return e, fmt.Errorf("%d événements à venir au plus.", maxEvents)
		}
		b := make([]byte, 8)
		if _, err := rand.Read(b); err != nil {
			return e, err
		}
		e.ID, e.Created = hex.EncodeToString(b), s.now().UTC().Truncate(time.Second)
		s.st.Events = append(s.st.Events, e)
	}
	sort.SliceStable(s.st.Events, func(i, j int) bool {
		return s.st.Events[i].Day+s.st.Events[i].Start < s.st.Events[j].Day+s.st.Events[j].Start
	})
	return e, s.save()
}

// Remove retire un événement.
func (s *Store) Remove(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	kept := s.st.Events[:0]
	for _, e := range s.st.Events {
		if e.ID != id {
			kept = append(kept, e)
		}
	}
	if len(kept) == len(s.st.Events) {
		return errors.New("Événement introuvable : déjà retiré ou passé ?")
	}
	s.st.Events = kept
	return s.save()
}

// Events : les événements à venir (aujourd'hui compris). public : sans le rôle de qui a publié ni
// l'heure de publication (qui dirait quand un compte du BDE était actif).
func (s *Store) Events(public bool) []Event {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.prune() {
		s.save()
	}
	out := append([]Event{}, s.st.Events...)
	if public {
		for i := range out {
			out[i].By = ""
			out[i].Created = time.Time{}
		}
	}
	return out
}

// ------------------------------------------------------------ HTTP

// Service : l'API sous /api/bde/.
type Service struct {
	Store          *Store
	CASValidate    func(ctx context.Context, ticket string) (cas.Identity, error)
	IsAdmin        func(r *http.Request) bool // session d'administration (cookie de /admin)
	AllowedOrigins []string
	TrustProxy     bool
	SecureCookie   bool

	web, admin    *httpx.Guard
	joins, writes *visitor.Limiter
	logins        *httpx.Quota
}

// Init prépare les gardes et limites de débit (à appeler une fois).
func (s *Service) Init() *Service {
	s.web = httpx.NewGuard(csrfHeader, s.AllowedOrigins, s.TrustProxy, s.SecureCookie)
	s.admin = httpx.NewGuard(adminHeader, s.AllowedOrigins, s.TrustProxy, s.SecureCookie)
	s.joins = visitor.NewLimiter(120, 15*time.Minute) // par adresse
	s.writes = visitor.NewLimiter(120, time.Hour)     // par compte
	s.logins = httpx.NewQuota(20)                     // connexions par compte et par jour
	return s
}

func (s *Service) member(r *http.Request) (Member, bool) {
	c, err := r.Cookie(cookieName)
	if err != nil {
		return Member{}, false
	}
	return s.Store.Session(c.Value)
}

// ServeHTTP route /api/bde/.
func (s *Service) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	p := strings.TrimPrefix(r.URL.Path, "/api/bde/")
	switch {
	case p == "events" && r.Method == http.MethodGet:
		httpx.Reply(w, http.StatusOK, map[string]any{"events": s.Store.Events(true)})
	case p == "join":
		s.join(w, r)
	case p == "me" && r.Method == http.MethodGet:
		m, ok := s.member(r)
		if !ok {
			httpx.Fail(w, http.StatusUnauthorized, "connexion à l’Espace BDE requise")
			return
		}
		httpx.Reply(w, http.StatusOK, map[string]string{"role": m.Role})
	case p == "leave":
		if !s.web.Post(w, r) {
			return
		}
		if c, err := r.Cookie(cookieName); err == nil {
			s.Store.EndSession(c.Value)
		}
		s.web.SetCookie(w, cookieName, cookiePath, "", -1)
		httpx.Reply(w, http.StatusOK, map[string]bool{"ok": true})
	case p == "events" || p == "events/remove":
		s.write(w, r, p)
	case p == "admin" || strings.HasPrefix(p, "admin/"):
		s.handleAdmin(w, r, strings.TrimPrefix(strings.TrimPrefix(p, "admin"), "/"))
	default:
		httpx.Fail(w, http.StatusNotFound, "introuvable")
	}
}

func (s *Service) join(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Ticket string `json:"ticket"`
	}
	if !s.web.ReadJSON(w, r, 2<<10, &in) {
		return
	}
	if !cas.TicketRE.MatchString(in.Ticket) || s.CASValidate == nil {
		httpx.Fail(w, http.StatusBadRequest, "ticket invalide")
		return
	}
	if !s.joins.Allow(s.web.ClientIP(r)) {
		httpx.Fail(w, http.StatusTooManyRequests, "Trop d’essais : réessaie dans quelques minutes.")
		return
	}
	id, err := s.CASValidate(r.Context(), in.Ticket)
	if errors.Is(err, cas.ErrBusy) {
		httpx.Fail(w, http.StatusServiceUnavailable, "Beaucoup de connexions en ce moment : réessaie dans un instant.")
		return
	}
	if err != nil || id.User == "" {
		httpx.Fail(w, http.StatusForbidden, "Identité non confirmée par l’université : reconnecte-toi au Hub.")
		return
	}
	if !s.logins.Allow(id.User) {
		httpx.Fail(w, http.StatusTooManyRequests, "Trop de connexions aujourd’hui pour ce compte : réessaie demain.")
		return
	}
	fp, ok := s.Store.IsMember(id.User)
	if !ok {
		httpx.Fail(w, http.StatusForbidden, "Ce compte ne fait pas partie du BDE : demande à l’administration de l’ajouter.")
		return
	}
	tok, err := s.Store.NewSession(fp)
	if err != nil {
		httpx.Fail(w, http.StatusServiceUnavailable, "indisponible pour l’instant")
		return
	}
	m, _ := s.Store.Session(tok)
	s.web.SetCookie(w, cookieName, cookiePath, tok, int(sessionTTL.Seconds()))
	httpx.Reply(w, http.StatusOK, map[string]string{"role": m.Role})
}

func (s *Service) write(w http.ResponseWriter, r *http.Request, p string) {
	m, ok := s.member(r)
	if !ok {
		httpx.Fail(w, http.StatusUnauthorized, "connexion à l’Espace BDE requise")
		return
	}
	tooMany := func() bool {
		if s.writes.Allow(m.ID) {
			return false
		}
		httpx.Fail(w, http.StatusTooManyRequests, "Trop de modifications : réessaie dans une heure.")
		return true
	}
	if p == "events/remove" {
		var in struct {
			ID string `json:"id"`
		}
		if !s.web.ReadJSON(w, r, 1<<10, &in) || tooMany() {
			return
		}
		if !idRE.MatchString(in.ID) || s.Store.Remove(in.ID) != nil {
			httpx.Fail(w, http.StatusNotFound, "Événement introuvable : déjà retiré ou passé ?")
			return
		}
		httpx.Reply(w, http.StatusOK, map[string]bool{"ok": true})
		return
	}
	var in Event
	if !s.web.ReadJSON(w, r, 8<<10, &in) || tooMany() {
		return
	}
	if in.ID != "" && !idRE.MatchString(in.ID) {
		httpx.Fail(w, http.StatusBadRequest, "requête invalide")
		return
	}
	e, err := s.Store.Save(in, m.Role)
	var clash ErrOverlap
	switch {
	case errors.As(err, &clash):
		clash.With.By = ""
		httpx.Reply(w, http.StatusConflict, map[string]any{"error": err.Error(), "with": clash.With})
	case err != nil:
		httpx.Fail(w, http.StatusBadRequest, err.Error())
	default:
		httpx.Reply(w, http.StatusOK, e)
	}
}

func (s *Service) handleAdmin(w http.ResponseWriter, r *http.Request, p string) {
	if s.IsAdmin == nil || !s.IsAdmin(r) {
		httpx.Fail(w, http.StatusForbidden, "session d’administration requise")
		return
	}
	if p == "" && r.Method == http.MethodGet {
		httpx.Reply(w, http.StatusOK, map[string]any{"members": s.Store.Members(), "events": s.Store.Events(false)})
		return
	}
	switch p {
	case "members":
		var in struct {
			User string `json:"user"`
			Role string `json:"role"`
		}
		if !s.admin.ReadJSON(w, r, 2<<10, &in) {
			return
		}
		m, err := s.Store.AddMember(in.User, in.Role)
		if err != nil {
			httpx.Fail(w, http.StatusBadRequest, err.Error())
			return
		}
		httpx.Reply(w, http.StatusOK, m)
	case "members/remove", "events/remove":
		var in struct {
			ID string `json:"id"`
		}
		if !s.admin.ReadJSON(w, r, 1<<10, &in) {
			return
		}
		var err error
		if p == "members/remove" {
			err = s.Store.RemoveMember(in.ID)
		} else {
			err = s.Store.Remove(in.ID)
		}
		if err != nil {
			httpx.Fail(w, http.StatusNotFound, err.Error())
			return
		}
		httpx.Reply(w, http.StatusOK, map[string]bool{"ok": true})
	default:
		httpx.Fail(w, http.StatusNotFound, "introuvable")
	}
}
