package httpx

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"strings"
	"sync"
	"time"
)

// NewToken tire un jeton de session (32 octets aléatoires) et rend aussi son empreinte, seule
// gardée par le serveur.
func NewToken() (tok, hash string, err error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", "", err
	}
	tok = base64.RawURLEncoding.EncodeToString(b)
	return tok, HashToken(tok), nil
}

// HashToken : empreinte d'un jeton (SHA-256), sous laquelle une session est rangée. Qui lit le
// fichier des sessions n'en tire aucun jeton utilisable.
func HashToken(tok string) string {
	sum := sha256.Sum256([]byte(tok))
	return hex.EncodeToString(sum[:])
}

// MaxSessions : plafond des sessions d'une rubrique. Au-delà, celle qui expire le plus tôt laisse sa
// place : le fichier des sessions (réécrit à chaque connexion) ne grossit pas sans fin.
const MaxSessions = 20_000

// Sessions : les sessions d'une rubrique (Stages, simulateur), empreinte du jeton → date
// d'expiration. Rien sur la personne : ni identifiant, ni adresse, ni ce qu'elle consulte. Le
// verrou est celui du magasin qui la garde (et l'enregistre).
type Sessions map[string]time.Time

// Open ajoute une session valable ttl et rend son jeton.
func (m Sessions) Open(now time.Time, ttl time.Duration) (string, error) {
	tok, h, err := NewToken()
	if err != nil {
		return "", err
	}
	m.Sweep(now)
	for len(m) >= MaxSessions {
		var oldest string
		for k, exp := range m {
			if oldest == "" || exp.Before(m[oldest]) {
				oldest = k
			}
		}
		delete(m, oldest)
	}
	m[h] = now.Add(ttl)
	return tok, nil
}

// Get : la session du jeton est-elle valable ? Rend son empreinte (limites de débit, en mémoire).
func (m Sessions) Get(tok string, now time.Time) (string, bool) {
	if tok == "" {
		return "", false
	}
	h := HashToken(tok)
	exp, ok := m[h]
	if !ok || now.After(exp) {
		return "", false
	}
	return h, true
}

// End oublie la session du jeton ; false si elle n'existait pas.
func (m Sessions) End(tok string) bool {
	h := HashToken(tok)
	if _, ok := m[h]; !ok {
		return false
	}
	delete(m, h)
	return true
}

// UnmarshalJSON relit aussi le format d'avant la 4.0.0 ({ "exp": …, "admin": … }) : l'aperçu
// administrateur n'est plus inscrit dans la session (il est revérifié à chaque requête).
func (m *Sessions) UnmarshalJSON(b []byte) error {
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(b, &raw); err != nil {
		return err
	}
	out := make(Sessions, len(raw))
	for k, v := range raw {
		var exp time.Time
		if err := json.Unmarshal(v, &exp); err != nil {
			var old struct {
				Exp time.Time `json:"exp"`
			}
			if err := json.Unmarshal(v, &old); err != nil {
				return err
			}
			exp = old.Exp
		}
		out[k] = exp
	}
	*m = out
	return nil
}

// Sweep oublie les sessions expirées.
func (m Sessions) Sweep(now time.Time) {
	for k, exp := range m {
		if now.After(exp) {
			delete(m, k)
		}
	}
}

// Quota : nombre d'actions par compte et par jour (connexions à une rubrique, par exemple), tenu en
// mémoire seulement. Le compte n'y figure que sous une empreinte HMAC avec une clé tirée au
// démarrage et jamais écrite : rien ne relie ces compteurs à quelqu'un, ni sur le disque ni d'un
// redémarrage à l'autre. Tout est oublié au changement de jour.
type Quota struct {
	max int
	now func() time.Time

	mu   sync.Mutex
	key  []byte
	day  string
	used map[string]int
}

// NewQuota : max actions par compte et par jour.
func NewQuota(max int) *Quota {
	key := make([]byte, 32)
	rand.Read(key)
	return &Quota{max: max, now: time.Now, key: key, used: map[string]int{}}
}

// Allow compte une action du compte user et dit si elle est permise.
func (q *Quota) Allow(user string) bool {
	m := hmac.New(sha256.New, q.key)
	m.Write([]byte(strings.ToLower(strings.TrimSpace(user))))
	k := string(m.Sum(nil))
	q.mu.Lock()
	defer q.mu.Unlock()
	if day := q.now().UTC().Format("2006-01-02"); day != q.day {
		q.day, q.used = day, map[string]int{}
	}
	if q.used[k] >= q.max {
		return false
	}
	q.used[k]++
	return true
}
