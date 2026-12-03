// Package httpx : ce que les API du Hub (retours et coffre, Stages, simulateur de salaire) ont en
// commun : la clé du visiteur pour les limites de débit, le contrôle de l'origine (CSRF), la
// lecture d'une requête JSON bornée, les réponses JSON, les cookies de session, les sessions des
// rubriques et le quota par compte.
package httpx

import (
	"encoding/json"
	"io"
	"net"
	"net/http"
	"strings"

	"isishub/internal/visitor"
)

// Guard : les règles d'une API. Toute requête qui modifie quelque chose (ReadJSON, Post) doit être
// un POST venu du site lui-même (en-tête Origin) et, si Header est posé, porter cet en-tête maison
// à « 1 » : un autre site ne peut l'ajouter sans autorisation CORS, que le Hub ne donne jamais.
type Guard struct {
	Header       string // en-tête maison exigé (ex. « X-Hub-Stages ») ; vide : aucun
	TrustProxy   bool   // derrière un proxy inverse : adresse et hôte lus dans X-Forwarded-*
	SecureCookie bool   // cookies « Secure » (site en https)
	origins      map[string]bool
}

// NewGuard : origins sont les origines publiques permises (vide : l'hôte de la requête).
func NewGuard(header string, origins []string, trustProxy, secure bool) *Guard {
	g := &Guard{Header: header, TrustProxy: trustProxy, SecureCookie: secure, origins: map[string]bool{}}
	for _, o := range origins {
		if o = strings.TrimRight(o, "/"); o != "" {
			g.origins[o] = true
		}
	}
	return g
}

// ClientIP rend la clé du visiteur pour les limites de débit : adresse IPv4, ou préfixe IPv6
// (visitor.Key). Elle n'est jamais enregistrée.
func (g *Guard) ClientIP(r *http.Request) string {
	if g.TrustProxy {
		if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
			parts := strings.Split(xff, ",")
			return visitor.Key(strings.TrimSpace(parts[len(parts)-1]))
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return visitor.Key(r.RemoteAddr)
	}
	return visitor.Key(host)
}

// SameOrigin : la requête vient d'une page du site (bloque les requêtes d'un autre site).
func (g *Guard) SameOrigin(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return false
	}
	if len(g.origins) > 0 {
		return g.origins[origin]
	}
	host := r.Host
	if g.TrustProxy && r.Header.Get("X-Forwarded-Host") != "" {
		host = r.Header.Get("X-Forwarded-Host")
	}
	return origin == "https://"+host || origin == "http://"+host
}

// Post : POST du site, avec l'en-tête maison. Répond lui-même l'erreur sinon.
func (g *Guard) Post(w http.ResponseWriter, r *http.Request) bool {
	if r.Method != http.MethodPost {
		Fail(w, http.StatusMethodNotAllowed, "POST attendu")
		return false
	}
	if !g.SameOrigin(r) || (g.Header != "" && r.Header.Get(g.Header) != "1") {
		Fail(w, http.StatusForbidden, "origine refusée")
		return false
	}
	return true
}

// ReadJSON : Post, puis un corps JSON d'au plus max octets, sans champ inconnu, décodé dans v.
func (g *Guard) ReadJSON(w http.ResponseWriter, r *http.Request, max int64, v any) bool {
	if !g.Post(w, r) {
		return false
	}
	if !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
		Fail(w, http.StatusUnsupportedMediaType, "JSON attendu")
		return false
	}
	dec := json.NewDecoder(io.LimitReader(r.Body, max))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		Fail(w, http.StatusBadRequest, "requête illisible")
		return false
	}
	return true
}

// SetCookie pose (ou efface, maxAge < 0) un cookie de session : HttpOnly, SameSite=Strict, Secure
// en https, limité au chemin de l'API qui le lit.
func (g *Guard) SetCookie(w http.ResponseWriter, name, path, value string, maxAge int) {
	http.SetCookie(w, &http.Cookie{
		Name: name, Value: value, Path: path, MaxAge: maxAge,
		HttpOnly: true, Secure: g.SecureCookie, SameSite: http.SameSiteStrictMode,
	})
}

// Reply répond v en JSON, jamais gardé en cache.
func Reply(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

// Fail répond une erreur { error }.
func Fail(w http.ResponseWriter, status int, msg string) {
	Reply(w, status, map[string]string{"error": msg})
}
