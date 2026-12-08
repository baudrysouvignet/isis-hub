package feedback

// Clé de compte de la sauvegarde anonyme (depuis la 3.1.2) : rien n'est tiré du mot de passe.
//
// Règle n° 1 d'ISIS Hub : aucune clé, aucun emplacement, aucune preuve, aucun jeton n'est construit
// à partir du mot de passe universitaire, ni sur le serveur ni sur l'appareil. Même un serveur
// entièrement piraté (disque, poivre, mémoire) ne détient rien qui permette d'essayer un mot de passe.
//
// La clé vient de deux choses :
//   - le poivre du serveur (VAULT_PEPPER, gardé hors du dossier de données) ;
//   - l'identité prouvée par l'INUC : un ticket CAS que l'université valide elle-même.
//   k = HMAC-SHA-256(clé du serveur, « isis-hub/vault-k/v3: » + identifiant)
// Le serveur ne la donne qu'après avoir fait valider un ticket CAS, et seulement pour l'identifiant
// que l'université renvoie. La page en tire (HKDF) l'emplacement de la sauvegarde, sa preuve, la clé
// AES-GCM des données, le jeton du jour et les jetons de vote. Rien n'est écrit : ni l'identifiant, ni
// k. En mémoire seulement, sous une empreinte de l'identifiant : le nombre de clés données aujourd'hui.
//
// Ce que ça change : sans la clé du serveur, le dossier de données ne dit ni à qui est une sauvegarde
// ni ce qu'elle contient. Avec elle (serveur entièrement pris), on pourrait relier et lire les données
// (notes, règles, classe), mais jamais rien apprendre d'un mot de passe : aucun fichier n'en dépend.
//
// Preuve de création (4.0.0) : avec k, le serveur rend c = HMAC(clé du serveur, « vault-create: » +
// id), où id est l'emplacement que la page tirera de k (même calcul : HKDF puis SHA-256). Créer une
// sauvegarde exige c : seul un compte que l'université a confirmé peut en créer une, à son seul
// emplacement. Le serveur n'apprend rien de plus (il connaît déjà k), et rien ne vient du mot de passe.
//
// Jusqu'à la 3.1.1, sauvegardes (« vault », « vault2 »), jetons du jour et jetons de vote dérivaient
// du mot de passe : ils sont effacés au démarrage (PurgePasswordDerived), une fois pour toutes.

import (
	"crypto/hkdf"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"isishub/internal/cas"
	"isishub/internal/disk"
	"isishub/internal/httpx"
)

const (
	vaultKeysPerDay = 20       // clés de compte données par compte et par jour
	VaultDir        = "vault3" // sauvegardes avec la clé de compte
)

// VaultAccountKey rend la clé du serveur pour les clés de compte : tirée de VAULT_PEPPER (gardé
// hors du dossier de données, exigé en production : voir checkProduction dans cmd/isis-hub). Sur un
// poste de développement sans poivre (DEV=1), un fichier aléatoire du dossier de données.
func VaultAccountKey(dir, pepper string) ([]byte, error) {
	if pepper != "" {
		m := hmac.New(sha256.New, []byte(pepper))
		m.Write([]byte("isis-hub/vault-account-key/v2"))
		return m.Sum(nil), nil
	}
	path := filepath.Join(dir, "vault-account.key")
	if b, err := os.ReadFile(path); err == nil && len(b) == 32 {
		return b, nil
	} else if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return nil, err
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	if err := disk.WriteFile(path, b); err != nil {
		return nil, err
	}
	return b, nil
}

// PurgePasswordDerived efface les sauvegardes d'avant la 3.1.2, dont l'emplacement, la preuve et le
// contenu chiffré dépendaient du mot de passe (une seule suffisait pour en essayer). Les données
// restent sur les appareils des étudiants et repartent dans « vault3 » à leur prochaine visite.
func PurgePasswordDerived(dir string) error {
	for _, name := range []string{"vault", "vault2"} {
		if err := os.RemoveAll(filepath.Join(dir, name)); err != nil {
			return err
		}
	}
	return nil
}

// accountKeys : clés de compte, quotas en mémoire seulement.
type accountKeys struct {
	mu    sync.Mutex
	key   []byte
	quota map[string]*accountQuota // empreinte de l'identifiant → clés données aujourd'hui
	now   func() time.Time
}

type accountQuota struct {
	day  string
	keys int
}

func newAccountKeys(key []byte) *accountKeys {
	return &accountKeys{key: key, quota: map[string]*accountQuota{}, now: time.Now}
}

func (a *accountKeys) mac(label, v string) []byte {
	m := hmac.New(sha256.New, a.key)
	m.Write([]byte(label + v))
	return m.Sum(nil)
}

var errVaultQuota = errors.New("quota")

// syncID : l'emplacement de la sauvegarde que la page tire de k (net/sync.js : accountSecret puis
// credentials) : secret = HKDF-SHA-256(k, sel de 32 zéros, « isis-hub/sync/v3 », 96 octets), puis
// id = SHA-256(secret[0:32]) en hexadécimal.
func syncID(k []byte) (string, error) {
	secret, err := hkdf.Key(sha256.New, k, make([]byte, 32), "isis-hub/sync/v3", 96)
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(secret[:32])
	return hex.EncodeToString(sum[:]), nil
}

// createProof : la preuve qui permet de créer la sauvegarde id (voir l'en-tête).
func (a *accountKeys) createProof(id string) string {
	return base64.RawURLEncoding.EncodeToString(a.mac("isis-hub/vault-create:", id))
}

// validCreate : c est la preuve de création de id.
func (a *accountKeys) validCreate(id, c string) bool {
	return c != "" && hmac.Equal([]byte(c), []byte(a.createProof(id)))
}

// issue rend k pour l'identifiant validé par le CAS.
func (a *accountKeys) issue(user string) (string, error) {
	user = strings.ToLower(strings.TrimSpace(user))
	a.mu.Lock()
	defer a.mu.Unlock()
	day := a.now().In(paris).Format("2006-01-02")
	for u, q := range a.quota {
		if q.day != day {
			delete(a.quota, u)
		}
	}
	uh := hex.EncodeToString(a.mac("isis-hub/vault-quota:", user))
	q := a.quota[uh]
	if q == nil {
		q = &accountQuota{day: day}
		a.quota[uh] = q
	}
	if q.keys >= vaultKeysPerDay {
		return "", errVaultQuota
	}
	q.keys++
	return base64.RawURLEncoding.EncodeToString(a.mac("isis-hub/vault-k/v3:", user)), nil
}

// handleVaultKey : POST /api/vault/key { ticket } → { k }.
func (s *Service) handleVaultKey(w http.ResponseWriter, r *http.Request) {
	if s.cfg.Vault == nil || s.keys == nil || s.cfg.CASValidate == nil {
		httpx.Fail(w, http.StatusNotFound, "inconnu")
		return
	}
	var in struct {
		Ticket string `json:"ticket"`
	}
	if !s.web.ReadJSON(w, r, 2<<10, &in) {
		return
	}
	if !cas.TicketRE.MatchString(in.Ticket) {
		httpx.Fail(w, http.StatusBadRequest, "requête invalide")
		return
	}
	if !s.vaultKeyIP.Allow(s.web.ClientIP(r)) {
		httpx.Fail(w, http.StatusTooManyRequests, "trop de demandes, réessaie dans quelques minutes")
		return
	}
	id, err := s.cfg.CASValidate(r.Context(), in.Ticket)
	if errors.Is(err, cas.ErrBusy) {
		httpx.Fail(w, http.StatusServiceUnavailable, "beaucoup de connexions en ce moment, réessaie dans un instant")
		return
	}
	user := id.User
	if err != nil || user == "" {
		httpx.Fail(w, http.StatusForbidden, "identité non confirmée par l’université")
		return
	}
	k, err := s.keys.issue(user)
	if err != nil {
		httpx.Fail(w, http.StatusTooManyRequests, "trop de demandes aujourd’hui pour ce compte")
		return
	}
	raw, _ := base64.RawURLEncoding.DecodeString(k)
	place, err := syncID(raw)
	if err != nil {
		httpx.Fail(w, http.StatusServiceUnavailable, "sauvegarde indisponible")
		return
	}
	out := s.rolesOf(user)
	out["k"], out["c"] = k, s.keys.createProof(place)
	httpx.Reply(w, http.StatusOK, out)
}

// rolesOf : rôles du compte, pour que la page montre « Accéder à l'administration » ou « Espace BDE »
// dans le menu. L'identité est déjà connue ici (ticket validé à l'instant), rien n'est gardé.
// login : l'identifiant validé, rendu à la page de ce même compte (marque du compte dans ses menus,
// la même quelle que soit la forme tapée).
func (s *Service) rolesOf(user string) map[string]any {
	out := map[string]any{"login": strings.ToLower(user)}
	if s.isAdminUser(user) {
		out["admin"] = true
	}
	if s.cfg.IsBDE != nil && s.cfg.IsBDE(user) {
		out["bde"] = true
	}
	return out
}

// handleRoles : POST /api/account/roles { ticket } → { login, admin?, bde? }.
//
// Redemandé par la page à son ouverture (et au retour sur l'appli, au plus une fois par heure) : un
// compte ajouté au BDE ou à l'administration voit son entrée dans le menu sans se reconnecter ni
// ouvrir de lien, même dans l'appli de l'écran d'accueil. Même preuve que la clé de compte (ticket
// validé par l'université), sans clé rendue ni quota de clés consommé ; rien n'est gardé.
func (s *Service) handleRoles(w http.ResponseWriter, r *http.Request) {
	if s.cfg.CASValidate == nil {
		httpx.Fail(w, http.StatusNotFound, "inconnu")
		return
	}
	var in struct {
		Ticket string `json:"ticket"`
	}
	if !s.web.ReadJSON(w, r, 2<<10, &in) {
		return
	}
	if !cas.TicketRE.MatchString(in.Ticket) {
		httpx.Fail(w, http.StatusBadRequest, "requête invalide")
		return
	}
	if !s.rolesIP.Allow(s.web.ClientIP(r)) {
		httpx.Fail(w, http.StatusTooManyRequests, "trop de demandes, réessaie dans quelques minutes")
		return
	}
	id, err := s.cfg.CASValidate(r.Context(), in.Ticket)
	if errors.Is(err, cas.ErrBusy) {
		httpx.Fail(w, http.StatusServiceUnavailable, "beaucoup de connexions en ce moment, réessaie dans un instant")
		return
	}
	if err != nil || id.User == "" {
		httpx.Fail(w, http.StatusForbidden, "identité non confirmée par l’université")
		return
	}
	httpx.Reply(w, http.StatusOK, s.rolesOf(id.User))
}
