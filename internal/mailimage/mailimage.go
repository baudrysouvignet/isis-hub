// Package mailimage : images d'un mail, chargées quand l'étudiant le demande (« Afficher les images
// de ce mail »).
//
// La page ne charge jamais rien hors de son origine (sa politique de sécurité l'interdit) : pour une
// image d'internet, elle demande au serveur d'aller la chercher. L'expéditeur voit alors le serveur
// d'ISIS Hub, jamais l'adresse IP de l'étudiant. Rien n'est gardé ni journalisé : ni l'adresse de
// l'image, ni qui la demande. Les images jointes au mail (« cid: ») ne passent pas ici : la page les
// lit dans la messagerie, par le tunnel chiffré.
//
// Garde-fous : http ou https sur les ports 80 et 443 seulement ; adresses publiques seulement,
// vérifiées au moment de chaque connexion (redirections comprises : aucun rebond vers le réseau
// interne, même par un nom qui changerait d'adresse) ; 5 Mo au plus ; images matricielles seulement,
// reconnues à leur contenu (jamais au type annoncé), donc jamais de SVG ni de page HTML.
package mailimage

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"syscall"
	"time"

	"isishub/internal/httpx"
	"isishub/internal/visitor"
)

const (
	maxBytes     = 5 << 20 // 5 Mo par image
	maxURL       = 2048
	maxRedirects = 3
	timeout      = 12 * time.Second
)

// Config : origines admises (comme le reste de l'API) ; AllowPrivate et Client pour les tests.
type Config struct {
	AllowedOrigins []string
	TrustProxy     bool
	AllowPrivate   bool // tests seulement : serveur d'images local (adresse et port quelconques)
}

type Service struct {
	web          *httpx.Guard
	limit        *visitor.Limiter
	client       *http.Client
	allowPrivate bool
}

var errBlocked = errors.New("adresse non publique")

func New(cfg Config) *Service {
	s := &Service{
		web: httpx.NewGuard("", cfg.AllowedOrigins, cfg.TrustProxy, false),
		// Large : un campus entier derrière une adresse, et des mails à dizaines d'images.
		limit:        visitor.NewLimiter(1200, 10*time.Minute),
		allowPrivate: cfg.AllowPrivate,
	}
	dialer := &net.Dialer{Timeout: 6 * time.Second, Control: s.control}
	s.client = &http.Client{
		Timeout: timeout,
		Transport: &http.Transport{
			Proxy:                 nil, // jamais de mandataire : la connexion part d'ici, vérifiée
			DialContext:           dialer.DialContext,
			ForceAttemptHTTP2:     true,
			MaxIdleConns:          32,
			IdleConnTimeout:       30 * time.Second,
			TLSHandshakeTimeout:   6 * time.Second,
			ResponseHeaderTimeout: 8 * time.Second,
		},
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= maxRedirects {
				return errors.New("trop de redirections")
			}
			req.Header.Del("Referer") // l'adresse d'avant ne suit pas la redirection
			return s.checkURL(req.URL)
		},
	}
	return s
}

// control : appelé à chaque connexion, avec l'adresse réellement jointe (après la résolution du nom).
func (s *Service) control(_, address string, _ syscall.RawConn) error {
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		return err
	}
	ip, err := netip.ParseAddr(host)
	if err != nil {
		return err
	}
	if !s.allowPrivate && !Public(ip) {
		return errBlocked
	}
	return nil
}

// Plages jamais jointes en plus de celles que netip reconnaît (privées, boucle locale, lien local,
// multidiffusion) : réseau partagé des opérateurs, documentation, bancs d'essai, réservées, et les
// passerelles IPv6 qui emballent une adresse IPv4 (NAT64, 6to4).
var blocked = func() []netip.Prefix {
	var out []netip.Prefix
	for _, p := range []string{"0.0.0.0/8", "100.64.0.0/10", "192.0.0.0/24", "192.0.2.0/24", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "240.0.0.0/4", "64:ff9b::/96", "64:ff9b:1::/48", "2001:db8::/32", "2002::/16"} {
		out = append(out, netip.MustParsePrefix(p))
	}
	return out
}()

// Public : adresse joignable sur internet (ni réseau interne, ni boucle locale, ni réservée).
func Public(ip netip.Addr) bool {
	ip = ip.Unmap()
	if !ip.IsValid() || ip.IsUnspecified() || ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() ||
		ip.IsLinkLocalMulticast() || ip.IsInterfaceLocalMulticast() || ip.IsMulticast() {
		return false
	}
	for _, p := range blocked {
		if p.Contains(ip) {
			return false
		}
	}
	return true
}

// checkURL : http(s), sans identifiants, ports habituels seulement.
func (s *Service) checkURL(u *url.URL) error {
	if u == nil || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil || u.Hostname() == "" {
		return errors.New("adresse d'image refusée")
	}
	if p := u.Port(); p != "" && p != "80" && p != "443" && !s.allowPrivate {
		return errors.New("port refusé")
	}
	return nil
}

// Kind : type d'une image matricielle reconnue à son contenu, ou "" (SVG, HTML, autre).
func Kind(b []byte) string {
	switch t := http.DetectContentType(b); t {
	case "image/png", "image/jpeg", "image/gif", "image/webp", "image/bmp", "image/x-icon":
		return t
	}
	if len(b) >= 12 && string(b[4:8]) == "ftyp" && (string(b[8:12]) == "avif" || string(b[8:12]) == "avis") {
		return "image/avif"
	}
	return ""
}

// ServeHTTP : POST /api/mail/image { url } → l'image. L'adresse part dans le corps, jamais dans
// l'URL de la requête (rien à retrouver dans un historique ou un intermédiaire).
func (s *Service) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	var in struct {
		URL string `json:"url"`
	}
	if !s.web.ReadJSON(w, r, maxURL+256, &in) {
		return
	}
	if !s.limit.Allow(s.web.ClientIP(r)) {
		httpx.Fail(w, http.StatusTooManyRequests, "trop d’images demandées, réessaie dans quelques minutes")
		return
	}
	raw := strings.TrimSpace(in.URL)
	u, err := url.Parse(raw)
	if err != nil || len(raw) > maxURL || s.checkURL(u) != nil {
		httpx.Fail(w, http.StatusBadRequest, "adresse d’image refusée")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		httpx.Fail(w, http.StatusBadRequest, "adresse d’image refusée")
		return
	}
	// Rien qui dise d'où vient la demande : ni cookie, ni page d'origine, ni navigateur de l'étudiant.
	req.Header.Set("User-Agent", "Mozilla/5.0 (compatible; ISIS-Hub-images)")
	req.Header.Set("Accept", "image/avif,image/webp,image/png,image/jpeg,image/gif;q=0.9,*/*;q=0.1")
	res, err := s.client.Do(req)
	if err != nil {
		httpx.Fail(w, http.StatusBadGateway, "image injoignable")
		return
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		httpx.Fail(w, http.StatusBadGateway, "image indisponible")
		return
	}
	if res.ContentLength > maxBytes {
		httpx.Fail(w, http.StatusRequestEntityTooLarge, "image trop lourde")
		return
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, maxBytes+1))
	if err != nil {
		httpx.Fail(w, http.StatusBadGateway, "image interrompue")
		return
	}
	if len(data) > maxBytes {
		httpx.Fail(w, http.StatusRequestEntityTooLarge, "image trop lourde")
		return
	}
	kind := Kind(data)
	if kind == "" {
		httpx.Fail(w, http.StatusUnsupportedMediaType, "ce n’est pas une image")
		return
	}
	h := w.Header()
	h.Set("Content-Type", kind)
	h.Set("Cache-Control", "no-store")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Content-Security-Policy", "default-src 'none'; sandbox")
	h.Set("Content-Disposition", "inline")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}
