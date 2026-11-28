package feedback

// Clé de compte de la sauvegarde anonyme (depuis la 3.1.1).
//
// Jusqu'à la 3.1.0, l'emplacement et la preuve d'une sauvegarde ne dépendaient que de l'identifiant
// et du mot de passe : n'importe qui pouvait refaire le calcul pour un mot de passe candidat et
// demander au serveur si la sauvegarde existait. La route servait d'oracle de mot de passe, hors du
// CAS (pas de verrouillage, aucune trace à l'université).
//
// Désormais la page mêle au secret tiré du mot de passe une **clé de compte** :
//   k = HMAC-SHA-256(clé du serveur, « isis-hub/vault-k/v2: » + identifiant)
// que le serveur ne donne qu'après avoir fait valider un ticket CAS par l'université, et seulement
// pour l'identifiant que l'université renvoie. Sans se connecter au CAS avec le bon mot de passe,
// impossible d'obtenir k, donc de calculer l'emplacement d'une sauvegarde : il n'y a plus rien à
// essayer. Le serveur connaît k mais pas le mot de passe : il ne peut toujours ni lire une sauvegarde
// ni savoir à qui elle appartient. Rien n'est écrit : ni l'identifiant, ni k, ni l'heure. En mémoire
// seulement, sous une empreinte de l'identifiant : le nombre de clés données aujourd'hui.
//
// Anciennes sauvegardes (dossier « vault ») : plus d'écriture, et plus aucune réponse ne dit si une
// sauvegarde existe. Une page qui en garde une la reprend une fois (lecture puis effacement) avec un
// jeton de reprise donné avec k, lié à l'emplacement annoncé : deux emplacements au plus par compte
// et par jour. Un compte ne peut donc tester que deux mots de passe par jour, et seulement pour son
// propre usage (le jeton ne s'obtient qu'avec un ticket CAS, l'emplacement ne se devine pas).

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
	vaultKeysPerDay   = 20               // clés de compte données par compte et par jour
	vaultLegacyPerDay = 2                // anciens emplacements repris par compte et par jour
	vaultMigTTL       = 15 * time.Minute // validité d'un jeton de reprise
	vaultMigUses      = 3                // lecture, nouvelle lecture éventuelle, effacement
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

type migToken struct {
	id   string // ancien emplacement annoncé
	exp  time.Time
	uses int
}

type accountQuota struct {
	day    string
	keys   int
	legacy map[string]bool
}

// accountKeys : clés de compte et jetons de reprise, en mémoire seulement.
type accountKeys struct {
	mu     sync.Mutex
	key    []byte
	quota  map[string]*accountQuota // empreinte de l'identifiant → quota du jour
	tokens map[string]*migToken     // empreinte du jeton → reprise permise
	now    func() time.Time
}

func newAccountKeys(key []byte) *accountKeys {
	return &accountKeys{key: key, quota: map[string]*accountQuota{}, tokens: map[string]*migToken{}, now: time.Now}
}

func (a *accountKeys) mac(label, v string) []byte {
	m := hmac.New(sha256.New, a.key)
	m.Write([]byte(label + v))
	return m.Sum(nil)
}

var errVaultQuota = errors.New("quota")

// issue rend k pour l'identifiant validé par le CAS, et un jeton de reprise par ancien emplacement
// annoncé (dans la limite du jour).
func (a *accountKeys) issue(user string, legacy []string) (string, map[string]string, error) {
	user = strings.ToLower(strings.TrimSpace(user))
	a.mu.Lock()
	defer a.mu.Unlock()
	now := a.now()
	day := now.In(paris).Format("2006-01-02")
	for t, m := range a.tokens {
		if now.After(m.exp) {
			delete(a.tokens, t)
		}
	}
	for u, q := range a.quota {
		if q.day != day {
			delete(a.quota, u)
		}
	}
	uh := hex.EncodeToString(a.mac("isis-hub/vault-quota:", user))
	q := a.quota[uh]
	if q == nil {
		q = &accountQuota{day: day, legacy: map[string]bool{}}
		a.quota[uh] = q
	}
	if q.keys >= vaultKeysPerDay {
		return "", nil, errVaultQuota
	}
	q.keys++
	k := base64.RawURLEncoding.EncodeToString(a.mac("isis-hub/vault-k/v2:", user))
	mig := map[string]string{}
	for _, id := range legacy {
		if !vaultIDRE.MatchString(id) || (!q.legacy[id] && len(q.legacy) >= vaultLegacyPerDay) {
			continue
		}
		q.legacy[id] = true
		b := make([]byte, 32)
		rand.Read(b)
		tok := base64.RawURLEncoding.EncodeToString(b)
		sum := sha256.Sum256([]byte(tok))
		a.tokens[hex.EncodeToString(sum[:])] = &migToken{id: id, exp: now.Add(vaultMigTTL)}
		mig[id] = tok
	}
	return k, mig, nil
}

// allowLegacy : le jeton permet-il d'agir sur cet ancien emplacement ? Chaque usage est compté ;
// done (effacement réussi) clôt le jeton.
func (a *accountKeys) allowLegacy(tok, id string, done bool) bool {
	if tok == "" || len(tok) > 64 {
		return false
	}
	sum := sha256.Sum256([]byte(tok))
	h := hex.EncodeToString(sum[:])
	a.mu.Lock()
	defer a.mu.Unlock()
	m := a.tokens[h]
	if m == nil || m.id != id || a.now().After(m.exp) || m.uses >= vaultMigUses {
		return false
	}
	m.uses++
	if done {
		delete(a.tokens, h)
	}
	return true
}

// handleVaultKey : POST /api/vault/key { ticket, legacy: [anciens emplacements] } → { k, mig }.
func (s *Service) handleVaultKey(w http.ResponseWriter, r *http.Request) {
	if s.cfg.Vault == nil || s.keys == nil || s.cfg.CASValidate == nil {
		fail(w, http.StatusNotFound, "inconnu")
		return
	}
	var in struct {
		Ticket string   `json:"ticket"`
		Legacy []string `json:"legacy"`
	}
	if !s.readJSON(w, r, 4<<10, &in) {
		return
	}
	if !ticketRE.MatchString(in.Ticket) || len(in.Legacy) > vaultLegacyPerDay {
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
	k, mig, err := s.keys.issue(user, in.Legacy)
	if err != nil {
		fail(w, http.StatusTooManyRequests, "trop de demandes aujourd’hui pour ce compte")
		return
	}
	reply(w, http.StatusOK, map[string]any{"k": k, "mig": mig})
}
