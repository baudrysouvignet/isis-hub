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
// Jusqu'à la 3.1.1, sauvegardes (« vault », « vault2 »), jetons du jour et jetons de vote dérivaient
// du mot de passe : ils sont effacés au démarrage (PurgePasswordDerived), une fois pour toutes.

import (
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
)

const (
	vaultKeysPerDay = 20       // clés de compte données par compte et par jour
	VaultDir        = "vault3" // sauvegardes avec la clé de compte
)

// VaultAccountKey rend la clé du serveur pour les clés de compte : tirée de VAULT_PEPPER (gardé
// hors du dossier de données), sinon un fichier aléatoire du dossier de données (moins bien : une
// copie du volume la contient).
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
	if err := writeAtomic(path, b); err != nil {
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
		fail(w, http.StatusNotFound, "inconnu")
		return
	}
	var in struct {
		Ticket string `json:"ticket"`
	}
	if !s.readJSON(w, r, 2<<10, &in) {
		return
	}
	if !ticketRE.MatchString(in.Ticket) {
		fail(w, http.StatusBadRequest, "requête invalide")
		return
	}
	if !s.vaultKeyIP.allow(s.clientIP(r)) || !s.vaultKeyAll.allow("*") {
		fail(w, http.StatusTooManyRequests, "trop de demandes, réessaie dans quelques minutes")
		return
	}
	user, err := s.cfg.CASValidate(r.Context(), in.Ticket)
	if err != nil || user == "" {
		fail(w, http.StatusForbidden, "identité non confirmée par l’université")
		return
	}
	k, err := s.keys.issue(user)
	if err != nil {
		fail(w, http.StatusTooManyRequests, "trop de demandes aujourd’hui pour ce compte")
		return
	}
	reply(w, http.StatusOK, map[string]string{"k": k})
}
