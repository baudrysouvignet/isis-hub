package feedback

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"isishub/internal/cas"
	"isishub/internal/httpx"
	"isishub/internal/visitor"
)

// ------------------------------------------------------------ service HTTP

type Config struct {
	Store   *Store
	Content *ContentStore
	Stats   *Stats      // compteurs anonymes de fréquentation (facultatif)
	Vault   *VaultStore // coffre synchronisé, anonyme et chiffré (facultatif)
	// VaultKey : clé du serveur pour les clés de compte (voir vaultkey.go).
	VaultKey   []byte
	Exams      *ExamStore // examens signalés par les classes, votes anonymes (facultatif)
	AdminUsers []string   // identifiants universitaires autorisés (ADMIN_USERS) ; vide = pas d'administration
	// CASValidate fait valider un ticket de service par le CAS (internal/cas, cas.Limit).
	CASValidate func(ctx context.Context, ticket string) (cas.Identity, error)
	// IsBDE : identifiant validé par le CAS qui est un compte du BDE (internal/bde). La page le
	// apprend avec la clé de compte, déjà demandée à chaque connexion : rien de plus n'est envoyé.
	IsBDE          func(user string) bool
	AllowedOrigins []string // vide = même hôte que la requête
	TrustProxy     bool
	SecureCookie   bool
}

type Service struct {
	cfg          Config
	web          *httpx.Guard
	submit       *visitor.Limiter // envois par visiteur
	reads        *visitor.Limiter // « mes propositions » par visiteur
	loginIP      *visitor.Limiter // essais de connexion admin par visiteur
	pings        *visitor.Limiter // statistiques : ouvertures comptées par visiteur
	vaultReads   *visitor.Limiter
	vaultWrites  *visitor.Limiter
	vaultCreates *visitor.Limiter // nouvelles sauvegardes, par adresse et par jour
	vaultKeyIP   *visitor.Limiter // clés de compte, par adresse
	rolesIP      *visitor.Limiter // rôles du compte, par adresse (tout un campus derrière une adresse)
	keys         *accountKeys
	examReads    *visitor.Limiter // signaux d'examen lus, par visiteur
	examVotes    *visitor.Limiter // votes envoyés, par visiteur
	examNew      *visitor.Limiter // nouveaux votants comptés, par visiteur et par jour
	examPerEvent *visitor.Limiter // nouveaux votants comptés, par visiteur et par séance
	mu           sync.Mutex
	sessions     map[string]adminSession // empreinte du jeton → session
}

type adminSession struct {
	user    string
	expires time.Time
}

const sessionTTL = 8 * time.Hour
const cookieName = "hub_admin"

func New(cfg Config) *Service {
	s := &Service{
		cfg: cfg, sessions: map[string]adminSession{},
		web:    httpx.NewGuard("", cfg.AllowedOrigins, cfg.TrustProxy, cfg.SecureCookie),
		submit: visitor.NewLimiter(5, 10*time.Minute), reads: visitor.NewLimiter(60, time.Minute),
		loginIP: visitor.NewLimiter(5, 15*time.Minute),
		pings:   visitor.NewLimiter(600, time.Hour), vaultReads: visitor.NewLimiter(120, 10*time.Minute), vaultWrites: visitor.NewLimiter(240, 10*time.Minute), vaultCreates: visitor.NewLimiter(200, 24*time.Hour),
		// Examens : larges, tout un campus peut partager la même adresse. Elles freinent un abus en
		// masse, pas une personne décidée : d'où un signal présenté comme non vérifié.
		examReads: visitor.NewLimiter(300, 10*time.Minute), examVotes: visitor.NewLimiter(120, 10*time.Minute),
		examNew: visitor.NewLimiter(150, 24*time.Hour), examPerEvent: visitor.NewLimiter(6, 24*time.Hour),
		vaultKeyIP: visitor.NewLimiter(60, 15*time.Minute),
		rolesIP:    visitor.NewLimiter(300, 15*time.Minute),
	}
	if len(cfg.VaultKey) > 0 {
		s.keys = newAccountKeys(cfg.VaultKey)
	}
	return s
}

func (s *Service) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	switch p := r.URL.Path; {
	case p == "/api/feedback":
		s.handleSubmit(w, r)
	case p == "/api/feedback/mine":
		s.handleMine(w, r)
	case p == "/api/content":
		s.handleContent(w, r)
	case p == "/api/classes":
		s.handleClasses(w, r)
	case p == "/api/grades":
		s.handleGrades(w, r)
	case p == "/api/vault":
		s.handleVault(w, r)
	case p == "/api/vault/key":
		s.handleVaultKey(w, r)
	case p == "/api/account/roles":
		s.handleRoles(w, r)
	case p == "/api/ping":
		s.handlePing(w, r)
	case p == "/api/exams":
		s.handleExams(w, r)
	case p == "/api/exams/vote":
		s.handleExamVote(w, r)
	case strings.HasPrefix(p, "/api/admin/"):
		if !s.AdminEnabled() {
			httpx.Fail(w, http.StatusNotFound, "inconnu")
			return
		}
		s.handleAdmin(w, r, strings.TrimPrefix(p, "/api/admin/"))
	default:
		httpx.Fail(w, http.StatusNotFound, "inconnu")
	}
}

func (s *Service) handleSubmit(w http.ResponseWriter, r *http.Request) {
	var in NewItem
	if !s.web.ReadJSON(w, r, 8<<10, &in) {
		return
	}
	if !s.submit.Allow(s.web.ClientIP(r)) {
		httpx.Fail(w, http.StatusTooManyRequests, "trop d’envois, réessaie dans quelques minutes")
		return
	}
	id, tok, err := s.cfg.Store.Add(in)
	switch {
	case errors.Is(err, ErrInvalid):
		httpx.Fail(w, http.StatusBadRequest, err.Error())
	case err != nil:
		httpx.Fail(w, http.StatusServiceUnavailable, "enregistrement impossible pour l’instant")
	default:
		httpx.Reply(w, http.StatusCreated, map[string]any{"id": id, "token": tok})
	}
}

func (s *Service) handleMine(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Tokens []string `json:"tokens"`
	}
	if !s.web.ReadJSON(w, r, 8<<10, &in) {
		return
	}
	if len(in.Tokens) > 100 || !s.reads.Allow(s.web.ClientIP(r)) {
		httpx.Fail(w, http.StatusTooManyRequests, "trop de demandes")
		return
	}
	httpx.Reply(w, http.StatusOK, s.cfg.Store.Mine(in.Tokens))
}

// ------------------------------------------------------------ administration

// sessionUser rend l'identifiant de la session administrateur de la requête ("" sinon).
func (s *Service) sessionUser(r *http.Request) string {
	c, err := r.Cookie(cookieName)
	if err != nil || len(c.Value) < 32 {
		return ""
	}
	sum := sha256.Sum256([]byte(c.Value))
	key := hex.EncodeToString(sum[:])
	s.mu.Lock()
	defer s.mu.Unlock()
	sess, ok := s.sessions[key]
	if ok && time.Now().After(sess.expires) {
		delete(s.sessions, key)
		return ""
	}
	if ok && !s.isAdminUser(sess.user) { // identifiant retiré de ADMIN_USERS depuis
		return ""
	}
	return sess.user
}

func (s *Service) session(r *http.Request) bool { return s.sessionUser(r) != "" }

// IsAdmin : la requête porte une session administrateur valide (pour servir la page /admin).
func (s *Service) IsAdmin(r *http.Request) bool { return s.AdminEnabled() && s.session(r) }

func (s *Service) handleAdmin(w http.ResponseWriter, r *http.Request, action string) {
	// En-tête maison obligatoire : un autre site ne peut pas l'ajouter sans autorisation CORS.
	if r.Header.Get("X-Hub-Admin") != "1" {
		httpx.Fail(w, http.StatusForbidden, "en-tête X-Hub-Admin manquant")
		return
	}
	switch {
	case action == "cas":
		var in struct {
			Ticket string `json:"ticket"`
		}
		if !s.web.ReadJSON(w, r, 1<<10, &in) {
			return
		}
		if !s.loginIP.Allow(s.web.ClientIP(r)) {
			httpx.Fail(w, http.StatusTooManyRequests, "trop d’essais, réessaie dans 15 minutes")
			return
		}
		if !cas.TicketRE.MatchString(in.Ticket) || s.cfg.CASValidate == nil {
			httpx.Fail(w, http.StatusBadRequest, "ticket invalide")
			return
		}
		id, err := s.cfg.CASValidate(r.Context(), in.Ticket)
		if errors.Is(err, cas.ErrBusy) {
			httpx.Fail(w, http.StatusServiceUnavailable, "beaucoup de connexions en ce moment, réessaie dans un instant")
			return
		}
		user := id.User
		if err != nil || !s.isAdminUser(user) {
			// Même réponse dans tous les cas : rien ne dit si l'identifiant existe.
			httpx.Fail(w, http.StatusForbidden, "accès refusé")
			return
		}
		b := make([]byte, 32)
		rand.Read(b)
		tok := base64.RawURLEncoding.EncodeToString(b)
		sum := sha256.Sum256([]byte(tok))
		s.mu.Lock()
		for k, sess := range s.sessions {
			if time.Now().After(sess.expires) {
				delete(s.sessions, k)
			}
		}
		s.sessions[hex.EncodeToString(sum[:])] = adminSession{user: user, expires: time.Now().Add(sessionTTL)}
		s.mu.Unlock()
		s.web.SetCookie(w, cookieName, "/", tok, int(sessionTTL.Seconds()))
		httpx.Reply(w, http.StatusOK, map[string]string{"user": user})
	case action == "logout":
		if r.Method != http.MethodPost || !s.web.SameOrigin(r) {
			httpx.Fail(w, http.StatusForbidden, "refusé")
			return
		}
		if c, err := r.Cookie(cookieName); err == nil {
			sum := sha256.Sum256([]byte(c.Value))
			s.mu.Lock()
			delete(s.sessions, hex.EncodeToString(sum[:]))
			s.mu.Unlock()
		}
		s.web.SetCookie(w, cookieName, "/", "", -1)
		httpx.Reply(w, http.StatusOK, map[string]bool{"ok": true})
	case !s.session(r):
		httpx.Fail(w, http.StatusUnauthorized, "connexion administrateur requise")
	case action == "me":
		httpx.Reply(w, http.StatusOK, map[string]string{"user": s.sessionUser(r)})
	case s.adminContent(w, r, action):
		// maquettes et raccourcis
	case action == "stats" && r.Method == http.MethodGet:
		if s.cfg.Stats == nil {
			httpx.Reply(w, http.StatusOK, Summary{})
			return
		}
		httpx.Reply(w, http.StatusOK, s.cfg.Stats.Summary())
	case action == "feedback" && r.Method == http.MethodGet:
		httpx.Reply(w, http.StatusOK, s.cfg.Store.All())
	case strings.HasPrefix(action, "feedback/") && strings.HasSuffix(action, "/delete") && r.Method == http.MethodPost:
		id, err := strconv.Atoi(strings.TrimSuffix(strings.TrimPrefix(action, "feedback/"), "/delete"))
		if err != nil {
			httpx.Fail(w, http.StatusNotFound, "inconnu")
			return
		}
		switch err := s.cfg.Store.Delete(id); {
		case errors.Is(err, ErrNotFound):
			httpx.Fail(w, http.StatusNotFound, err.Error())
		case err != nil:
			httpx.Fail(w, http.StatusServiceUnavailable, "suppression impossible")
		default:
			httpx.Reply(w, http.StatusOK, map[string]bool{"ok": true})
		}
	case strings.HasPrefix(action, "feedback/"):
		id, err := strconv.Atoi(strings.TrimPrefix(action, "feedback/"))
		var in Update
		if err != nil || !s.web.ReadJSON(w, r, 8<<10, &in) {
			if err != nil {
				httpx.Fail(w, http.StatusNotFound, "inconnu")
			}
			return
		}
		item, err := s.cfg.Store.Update(id, in)
		switch {
		case errors.Is(err, ErrNotFound):
			httpx.Fail(w, http.StatusNotFound, err.Error())
		case errors.Is(err, ErrInvalid):
			httpx.Fail(w, http.StatusBadRequest, "statut inconnu")
		case err != nil:
			httpx.Fail(w, http.StatusServiceUnavailable, "enregistrement impossible")
		default:
			httpx.Reply(w, http.StatusOK, item)
		}
	default:
		httpx.Fail(w, http.StatusNotFound, "inconnu")
	}
}
