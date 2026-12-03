package stages

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"isishub/internal/cas"
	"isishub/internal/httpx"
	"isishub/internal/visitor"
)

// Service : l'API de la rubrique, sous /api/stages/.
//
//	GET  status              rubrique ouverte ? (public, aucune donnée)
//	POST join   {ticket}     ticket CAS validé par l'université → session de cet appareil (cookie)
//	POST leave               oublie la session
//	GET  index               recherche et carte (sans aucune adresse e-mail)
//	GET  structure/<id>      contacts d'une structure, avec leurs adresses
//	POST offers/seen {id,at} une page a lu cette offre de l'école sur Alumni (la plus récente est gardée)
//	POST offers/places       villes des offres → lieux sur la carte (voir offers.go)
//	… admin/…                administration (session /admin) : état, dépôt, fichier gardé (éditeur), ouverture
//
// Rien n'est gardé sur qui consulte la rubrique ni sur ce qu'il ouvre : la session ne connaît pas
// l'identifiant (le ticket CAS prouve seulement que c'est un compte de l'université).
type Service struct {
	Store *Store
	// Offers : dernière offre de l'école vue et villes des offres (nil : pas d'offres).
	Offers *Offers
	// CASValidate fait valider un ticket de service par le CAS (internal/cas).
	CASValidate func(ctx context.Context, ticket string) (cas.Identity, error)
	// IsAdmin : la requête porte une session administrateur (cookie de /admin).
	IsAdmin func(r *http.Request) bool
	// IsAdminUser : identifiant listé dans ADMIN_USERS (aperçu avant l'ouverture).
	IsAdminUser    func(login string) bool
	AllowedOrigins []string
	TrustProxy     bool
	SecureCookie   bool

	joins, reads, opens, uploads  *visitor.Limiter
	marks, cities, geoOne, geoAll *visitor.Limiter
	web                           *httpx.Guard
	logins                        *httpx.Quota // connexions par compte et par jour (en mémoire)
}

const (
	cookieName = "hub_stg"
	cookiePath = "/api/stages/"
	csrfHeader = "X-Hub-Stages"
	// loginsPerDay : connexions à la rubrique par compte et par jour (en mémoire, voir httpx.Quota),
	// bien au-delà d'un usage normal (une par appareil, puis une tous les 30 jours).
	loginsPerDay = 20
)

// Init prépare les limites de débit (à appeler une fois).
func (s *Service) Init() *Service {
	// Pas de quota de consultation : la protection repose sur la connexion CAS. Ces plafonds, très
	// au-dessus d'un usage humain, ne protègent que le serveur (en mémoire, par session).
	s.joins = visitor.NewLimiter(300, 15*time.Minute)  // par adresse (tout un campus derrière une IP)
	s.reads = visitor.NewLimiter(240, 10*time.Minute)  // index, par session
	s.opens = visitor.NewLimiter(1500, 10*time.Minute) // fiches, par session
	s.uploads = visitor.NewLimiter(40, time.Hour)      // dépôts, administration
	s.marks = visitor.NewLimiter(60, 10*time.Minute)   // offres vues, par session
	s.cities = visitor.NewLimiter(60, 10*time.Minute)  // villes à situer, par session
	s.geoOne = visitor.NewLimiter(24, time.Hour)       // villes inconnues cherchées, par session
	s.geoAll = visitor.NewLimiter(300, time.Hour)      // villes inconnues cherchées, au total (geo.api.gouv.fr)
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

// ServeHTTP route les requêtes de /api/stages/.
func (s *Service) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	p := strings.TrimPrefix(r.URL.Path, "/api/stages/")
	switch {
	case p == "status" && r.Method == http.MethodGet:
		out := map[string]any{"enabled": s.Store.Enabled()}
		if s.Offers != nil {
			if m := s.Offers.Latest(); m != nil {
				out["offer"] = m // numéro et date d'une offre publique de l'école : rien de personnel
			}
		}
		httpx.Reply(w, http.StatusOK, out)
	case strings.HasPrefix(p, "offers/"):
		s.handleOffers(w, r, strings.TrimPrefix(p, "offers/"))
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
	case p == "index" && r.Method == http.MethodGet:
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
		w.Write(s.Store.Index())
	case strings.HasPrefix(p, "structure/") && r.Method == http.MethodGet:
		key, ok := s.reader(w, r)
		if !ok {
			return
		}
		if !s.opens.Allow(key) {
			httpx.Fail(w, http.StatusTooManyRequests, "Trop de fiches ouvertes d’affilée : réessaie dans quelques minutes.")
			return
		}
		list, found := s.Store.Contacts(strings.TrimPrefix(p, "structure/"))
		switch {
		case !found:
			httpx.Fail(w, http.StatusNotFound, "structure introuvable")
		default:
			httpx.Reply(w, http.StatusOK, map[string]any{"contacts": list})
		}
	case strings.HasPrefix(p, "admin/"):
		s.handleAdmin(w, r, strings.TrimPrefix(p, "admin/"))
	default:
		httpx.Fail(w, http.StatusNotFound, "introuvable")
	}
}

// reader : session valable et rubrique ouverte (ou aperçu d'un identifiant de l'administration).
// Rend l'empreinte de la session (limites de débit en mémoire).
func (s *Service) reader(w http.ResponseWriter, r *http.Request) (string, bool) {
	key, ok := s.session(r)
	if !ok {
		httpx.Fail(w, http.StatusUnauthorized, "Connecte-toi pour voir les stages.")
		return "", false
	}
	if s.Store.Index() == nil || (!s.Store.Enabled() && !s.admin(r)) {
		httpx.Fail(w, http.StatusNotFound, "La rubrique Stages n’est pas ouverte.")
		return "", false
	}
	return key, true
}

// handleOffers : les offres de l'école (offers.go). Session de la rubrique exigée : seul un compte de
// l'université peut dire qu'une offre est parue, ou faire chercher une ville.
func (s *Service) handleOffers(w http.ResponseWriter, r *http.Request, p string) {
	if s.Offers == nil {
		httpx.Fail(w, http.StatusNotFound, "introuvable")
		return
	}
	switch p {
	case "seen":
		var in OfferMark
		if !s.web.ReadJSON(w, r, 1<<10, &in) {
			return
		}
		key, ok := s.reader(w, r)
		if !ok {
			return
		}
		if !s.marks.Allow(key) {
			httpx.Fail(w, http.StatusTooManyRequests, "Trop de demandes : réessaie dans quelques minutes.")
			return
		}
		m, err := s.Offers.See(in)
		if err != nil {
			httpx.Fail(w, http.StatusBadRequest, err.Error())
			return
		}
		httpx.Reply(w, http.StatusOK, map[string]any{"offer": m})
	case "places":
		var in struct {
			Cities []City `json:"cities"`
		}
		if !s.web.ReadJSON(w, r, 16<<10, &in) {
			return
		}
		key, ok := s.reader(w, r)
		if !ok {
			return
		}
		if len(in.Cities) > maxCitiesAsked {
			httpx.Fail(w, http.StatusBadRequest, "trop de villes")
			return
		}
		if !s.cities.Allow(key) {
			httpx.Fail(w, http.StatusTooManyRequests, "Trop de demandes : réessaie dans quelques minutes.")
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
		defer cancel()
		// D'abord le budget de la session : une seule session ne peut pas épuiser celui de tous.
		allow := func() bool { return s.geoOne.Allow(key) && s.geoAll.Allow("*") }
		httpx.Reply(w, http.StatusOK, map[string]any{"places": s.Offers.Places(ctx, in.Cities, allow)})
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
		httpx.Fail(w, http.StatusNotFound, "La rubrique Stages n’est pas ouverte.")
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
		// Le fichier gardé, pour l'éditeur des fiches ; il revient par « upload » une fois retouché.
		d := s.Store.Data()
		if d == nil {
			httpx.Fail(w, http.StatusNotFound, "aucun fichier déposé")
			return
		}
		httpx.Reply(w, http.StatusOK, d)
	case p == "upload":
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
		var d Dataset
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, MaxBytes))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&d); err != nil {
			var tooBig *http.MaxBytesError
			if errors.As(err, &tooBig) {
				httpx.Fail(w, http.StatusRequestEntityTooLarge, "Fichier trop lourd (12 Mo au plus).")
				return
			}
			httpx.Fail(w, http.StatusBadRequest, "Fichier illisible : "+err.Error())
			return
		}
		if err := s.Store.Put(&d); err != nil {
			httpx.Fail(w, http.StatusBadRequest, err.Error())
			return
		}
		httpx.Reply(w, http.StatusOK, s.Store.Status())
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
