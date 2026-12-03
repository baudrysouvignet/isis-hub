package salaires

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"isishub/internal/cas"
	"isishub/internal/httpx"
	"isishub/internal/visitor"
)

// Service : l'API du simulateur, sous /api/salaires/.
//
//	GET  status              simulateur ouvert ? (public ; le nombre de réponses une fois ouvert)
//	POST join   {ticket}     ticket CAS validé par l'université → session de cet appareil (cookie)
//	POST leave               oublie la session
//	GET  info                catégories, chiffres du sondage, conseils relus
//	POST estimate {f,target} le calcul pour un profil (rien n'est gardé)
//	… admin/…                administration (session /admin) : état, dépôt, éditeur, ouverture
//
// La session ne connaît pas l'identifiant : le ticket CAS prouve seulement que c'est un compte de
// l'université. Les profils envoyés ne sont ni gardés ni notés.
type Service struct {
	Store          *Store
	CASValidate    func(ctx context.Context, ticket string) (cas.Identity, error)
	IsAdmin        func(r *http.Request) bool // session administrateur (cookie de /admin)
	IsAdminUser    func(login string) bool    // identifiant de ADMIN_USERS (aperçu avant l'ouverture)
	AllowedOrigins []string
	TrustProxy     bool
	SecureCookie   bool

	joins, reads, calcs, uploads *visitor.Limiter
	web                          *httpx.Guard
	logins                       *httpx.Quota // connexions par compte et par jour (en mémoire)
}

const (
	cookieName = "hub_sal"
	cookiePath = "/api/salaires/"
	csrfHeader = "X-Hub-Salaires"
	// loginsPerDay : connexions au simulateur par compte et par jour (en mémoire, voir httpx.Quota).
	loginsPerDay = 20
)

// Init prépare les limites de débit (à appeler une fois).
func (s *Service) Init() *Service {
	s.joins = visitor.NewLimiter(300, 15*time.Minute) // par adresse (un campus derrière une IP)
	s.reads = visitor.NewLimiter(120, 10*time.Minute) // info, par session
	s.calcs = visitor.NewLimiter(900, 10*time.Minute) // calculs, par session (bien au-delà d'un usage humain)
	s.uploads = visitor.NewLimiter(60, time.Hour)     // dépôts et enregistrements, administration
	s.logins = httpx.NewQuota(loginsPerDay)
	s.web = httpx.NewGuard(csrfHeader, s.AllowedOrigins, s.TrustProxy, s.SecureCookie)
	return s
}

// session : la session du cookie de cet appareil, et son empreinte (limites de débit en mémoire).
func (s *Service) session(r *http.Request) (string, bool) {
	c, err := r.Cookie(cookieName)
	if err != nil {
		return "", false
	}
	return s.Store.Session(c.Value)
}

// admin : la requête porte une session d'administration, revérifiée contre ADMIN_USERS à chaque
// fois (l'aperçu d'une rubrique fermée n'est jamais inscrit dans la session de la rubrique).
func (s *Service) admin(r *http.Request) bool { return s.IsAdmin != nil && s.IsAdmin(r) }

// reader : session valable et simulateur ouvert (ou aperçu d'un identifiant de l'administration).
func (s *Service) reader(w http.ResponseWriter, r *http.Request) (string, bool) {
	key, ok := s.session(r)
	if !ok {
		httpx.Fail(w, http.StatusUnauthorized, "Connecte-toi pour ouvrir le simulateur.")
		return "", false
	}
	if s.Store.InfoJSON() == nil || (!s.Store.Enabled() && !s.admin(r)) {
		httpx.Fail(w, http.StatusNotFound, "Le simulateur n’est pas ouvert.")
		return "", false
	}
	return key, true
}

// ServeHTTP route les requêtes de /api/salaires/.
func (s *Service) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	p := strings.TrimPrefix(r.URL.Path, "/api/salaires/")
	switch {
	case p == "status" && r.Method == http.MethodGet:
		on := s.Store.Enabled()
		out := map[string]any{"enabled": on}
		if on {
			out["n"] = s.Store.N()
		}
		httpx.Reply(w, http.StatusOK, out)
	case p == "join":
		s.handleJoin(w, r)
	case p == "leave":
		if !s.web.Post(w, r) {
			return
		}
		if c, err := r.Cookie(cookieName); err == nil {
			s.Store.EndSession(c.Value)
		}
		s.web.SetCookie(w, cookieName, cookiePath, "", -1)
		httpx.Reply(w, http.StatusOK, map[string]bool{"ok": true})
	case p == "info" && r.Method == http.MethodGet:
		key, ok := s.reader(w, r)
		if !ok {
			return
		}
		if !s.reads.Allow(key) {
			httpx.Fail(w, http.StatusTooManyRequests, "Trop de demandes : réessaie dans quelques minutes.")
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.Write(s.Store.InfoJSON())
	case p == "estimate":
		var in struct {
			F      Profile `json:"f"`
			Target string  `json:"target"`
		}
		if !s.web.ReadJSON(w, r, 4<<10, &in) {
			return
		}
		key, ok := s.reader(w, r)
		if !ok {
			return
		}
		if !s.calcs.Allow(key) {
			httpx.Fail(w, http.StatusTooManyRequests, "Trop de calculs d’affilée : réessaie dans quelques minutes.")
			return
		}
		target := 0
		if in.Target == "total" {
			target = 1
		}
		est, found := s.Store.Estimate(in.F, target)
		if !found {
			httpx.Fail(w, http.StatusNotFound, "Le simulateur n’est pas ouvert.")
			return
		}
		httpx.Reply(w, http.StatusOK, est)
	case strings.HasPrefix(p, "admin/"):
		s.handleAdmin(w, r, strings.TrimPrefix(p, "admin/"))
	default:
		httpx.Fail(w, http.StatusNotFound, "introuvable")
	}
}

func (s *Service) handleJoin(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Ticket string `json:"ticket"`
	}
	if !s.web.ReadJSON(w, r, 2<<10, &in) {
		return
	}
	// Forme du ticket d'abord : un ticket bidon ne coûte rien, ni au visiteur ni au CAS.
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
	admin := s.IsAdminUser != nil && s.IsAdminUser(id.User)
	if !s.Store.Enabled() && !admin {
		httpx.Fail(w, http.StatusNotFound, "Le simulateur n’est pas ouvert.")
		return
	}
	tok, err := s.Store.NewSession() // l'identifiant n'est pas gardé
	if err != nil {
		httpx.Fail(w, http.StatusServiceUnavailable, "indisponible pour l’instant")
		return
	}
	s.web.SetCookie(w, cookieName, cookiePath, tok, int(sessionTTL.Seconds()))
	httpx.Reply(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Service) handleAdmin(w http.ResponseWriter, r *http.Request, p string) {
	if !s.admin(r) {
		httpx.Fail(w, http.StatusForbidden, "session d’administration requise")
		return
	}
	switch {
	case p == "status" && r.Method == http.MethodGet:
		httpx.Reply(w, http.StatusOK, s.Store.Status())
	case p == "data" && r.Method == http.MethodGet:
		d := s.Store.Data()
		if d == nil {
			httpx.Fail(w, http.StatusNotFound, "aucun fichier déposé")
			return
		}
		httpx.Reply(w, http.StatusOK, d)
	case p == "upload" || p == "save":
		// upload : export brut du sondage ou format du Hub ; save : le format du Hub, retouché dans
		// l'éditeur. Les deux sont validés en entier avant de remplacer quoi que ce soit.
		if !s.web.Post(w, r) {
			return
		}
		if !s.uploads.Allow("admin") {
			httpx.Fail(w, http.StatusTooManyRequests, "Trop de dépôts : réessaie dans une heure.")
			return
		}
		if !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
			httpx.Fail(w, http.StatusUnsupportedMediaType, "JSON attendu")
			return
		}
		raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, MaxBytes))
		if err != nil {
			var tooBig *http.MaxBytesError
			if errors.As(err, &tooBig) {
				httpx.Fail(w, http.StatusRequestEntityTooLarge, "Fichier trop lourd (4 Mo au plus).")
				return
			}
			httpx.Fail(w, http.StatusBadRequest, "fichier illisible")
			return
		}
		if p == "save" && IsSurvey(raw) {
			httpx.Fail(w, http.StatusBadRequest, "format « isis-hub-salaires » attendu")
			return
		}
		d, rep, err := Decode(raw, time.Now())
		if err != nil {
			httpx.Fail(w, http.StatusBadRequest, err.Error())
			return
		}
		if err := s.Store.Put(d); err != nil {
			httpx.Fail(w, http.StatusBadRequest, err.Error())
			return
		}
		httpx.Reply(w, http.StatusOK, map[string]any{"status": s.Store.Status(), "report": rep})
	case p == "enabled":
		var in struct {
			On bool `json:"on"`
		}
		if !s.web.ReadJSON(w, r, 256, &in) {
			return
		}
		if err := s.Store.SetEnabled(in.On); err != nil {
			httpx.Fail(w, http.StatusConflict, err.Error())
			return
		}
		httpx.Reply(w, http.StatusOK, s.Store.Status())
	case p == "delete":
		if !s.web.Post(w, r) {
			return
		}
		if err := s.Store.Delete(); err != nil {
			httpx.Fail(w, http.StatusServiceUnavailable, "suppression impossible")
			return
		}
		httpx.Reply(w, http.StatusOK, s.Store.Status())
	default:
		httpx.Fail(w, http.StatusNotFound, "introuvable")
	}
}
