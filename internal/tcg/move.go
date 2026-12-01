package tcg

// Déménagement d'ISIS TCG hors du Hub (préparation, étape 1).
//
// Le jeu partira sur son propre site (nouveau conteneur, sous-domaine), avec ses données copiées une
// fois (export.go). Le nouveau site n'aura pas le CAS. Il demandera « Souhaites-tu lier un compte
// existant ? » : le joueur entre son code de récupération, retrouve son compte, puis choisit un
// identifiant et un mot de passe propres au nouveau site. L'empreinte de l'adresse étudiante que la
// page du Hub relie déjà au compte (Player.MailKey, LinkMail) reste un second moyen de le retrouver.
//
// Le code de récupération : le Hub le crée après avoir fait valider un ticket CAS par l'université
// (c'est elle qui dit à qui est le compte, pas la page). Il est tiré au hasard (125 bits) : rien ne
// vient du mot de passe, ni de l'identifiant. Le serveur garde son empreinte (HMAC avec la clé du jeu,
// la même sur le nouveau site), qui sert à le reconnaître, et une copie chiffrée (AES-GCM, clé tirée
// de la clé du jeu), pour que le joueur puisse le revoir autant de fois qu'il veut, toujours après un
// ticket CAS neuf. Une copie du dossier de données seule ne permet ni de le lire ni de le deviner : la
// clé du jeu vient de VAULT_PEPPER, gardé hors du dossier. Un seul code par compte : en refaire un
// annule l'ancien. Il sert une fois (RedeemRecovery, sur le nouveau site seulement).
//
// L'administration choisit la phase du déménagement (Move.Phase) :
//
//	""        préparation : rien pour les joueurs ; l'administrateur voit l'encart, pour l'essayer
//	announce  annonce : chacun voit la date ; à sa venue, un code de récupération lui est créé et
//	          montré (s'il n'en a pas), et la page lui demande de le garder ; le jeu continue
//	frozen    migration : le jeu est en lecture seule (plus de boosters, d'échanges, de propositions,
//	          de votes, ni de nouveaux joueurs ; l'administration non plus, sauf la phase), et rien
//	          n'est effacé du stockage d'images : c'est le moment de l'export
//	moved     déménagé : toujours figé ici, l'encart envoie vers le nouveau site
//
// En lecture seule, rien de ce qui compte n'est écrit après l'export : l'archive est le jeu.

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Phases du déménagement.
const (
	MovePrep     = ""
	MoveAnnounce = "announce"
	MoveFrozen   = "frozen"
	MoveMoved    = "moved"
)

// Move : phase du déménagement, choisie par l'administration.
type Move struct {
	Phase string    `json:"phase,omitempty"`
	At    time.Time `json:"at,omitzero"`    // date de la migration (lecture seule)
	URL   string    `json:"url,omitempty"`  // adresse du nouveau site
	Since time.Time `json:"since,omitzero"` // début de la phase
}

// MoveView : le déménagement vu par le joueur (et la page publique).
type MoveView struct {
	Phase   string    `json:"phase,omitempty"`
	At      time.Time `json:"at,omitzero"`
	URL     string    `json:"url,omitempty"`
	Preview bool      `json:"preview,omitempty"` // préparation : aperçu de l'administrateur
}

// MoveAdmin : la phase et l'état des comptes, pour l'administration (des totaux, jamais qui).
type MoveAdmin struct {
	Phase         string    `json:"phase,omitempty"`
	At            time.Time `json:"at,omitzero"`
	URL           string    `json:"url,omitempty"`
	Since         time.Time `json:"since,omitzero"`
	Players       int       `json:"players"`
	Mail          int       `json:"mail"`          // reliés à une adresse étudiante : retrouvés sur le nouveau site
	Code          int       `json:"code"`          // avec un code de récupération pas encore utilisé
	Saved         int       `json:"saved"`         // dont le joueur a dit l'avoir gardé
	Neither       int       `json:"neither"`       // ni adresse ni code : perdus sans le Hub
	NeitherActive int       `json:"neitherActive"` // dont venus ces 30 derniers jours
}

// frozen (verrou tenu) : migration ou déménagé, le jeu est en lecture seule.
func (g *Game) frozen() bool {
	return g.st.Move.Phase == MoveFrozen || g.st.Move.Phase == MoveMoved
}

// Frozen : le jeu est-il en lecture seule (déménagement) ?
func (g *Game) Frozen() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.frozen()
}

// ErrFrozen : écriture refusée pendant le déménagement.
var ErrFrozen = &Error{Status: http.StatusConflict, Msg: "ISIS TCG déménage : ici, le jeu est en lecture seule. Tes cartes sont en sécurité."}

// Alphabet de Crockford : ni I, ni L, ni O, ni U (lus 1, 1, 0 à la saisie).
const recoverAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

const recoverLen = 25 // 25 × 5 bits = 125 bits

// newRecoveryCode : « ISIS-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX » et sa forme normalisée.
func newRecoveryCode() (shown, norm string) {
	b := make([]byte, recoverLen)
	rand.Read(b)
	for i := range b {
		b[i] = recoverAlphabet[b[i]&31]
	}
	norm = string(b)
	return showRecovery(norm), norm
}

// NormalizeRecovery : code tapé (majuscules ou non, tirets, espaces, « ISIS- » ou non) → 25
// caractères, "" s'il n'en a pas la forme.
func NormalizeRecovery(s string) string {
	var b strings.Builder
	for _, r := range strings.ToUpper(s) {
		switch {
		case r == 'O':
			b.WriteByte('0')
		case r == 'I' || r == 'L':
			b.WriteByte('1')
		case r < 128 && strings.ContainsRune(recoverAlphabet, r):
			b.WriteRune(r)
		case r == '-' || r == ' ' || r == '\t' || r == '.':
		default:
			return ""
		}
	}
	n := b.String()
	if len(n) == recoverLen+4 && strings.HasPrefix(n, "1S1S") { // « ISIS » lu avec I → 1
		n = n[4:]
	}
	if len(n) != recoverLen {
		return ""
	}
	return n
}

func (g *Game) recoverKey(norm string) string {
	m := hmac.New(sha256.New, g.key)
	m.Write([]byte("recover:" + norm))
	return hex.EncodeToString(m.Sum(nil))
}

// NewRecovery : nouveau code de récupération du joueur `pid`. `login` : identifiant que le CAS vient
// de confirmer ; il doit être celui de ce compte (une session ouverte sur un appareil partagé ne
// suffit pas à créer le code d'un autre).
func (g *Game) NewRecovery(pid, login string) (string, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	p := g.st.Players[pid]
	if p == nil {
		return "", ErrNotFound
	}
	if strings.TrimSpace(login) == "" || g.st.Keys[g.loginKey(login)] != pid {
		return "", userErr(http.StatusForbidden, "Ce compte du jeu n’est pas celui de ton identifiant universitaire : reconnecte-toi au Hub, puis réessaie.")
	}
	if g.frozen() {
		return "", ErrFrozen
	}
	shown, norm := newRecoveryCode()
	p.Recover, p.RecoverAt, p.RecoverSaved = g.recoverKey(norm), g.now(), false
	p.RecoverEnc = g.sealRecovery(norm)
	g.dirty = true
	return shown, nil
}

// MyRecovery : le code du joueur, à revoir (même identifiant confirmé par le CAS que NewRecovery). Pas
// d'écriture : permis pendant la migration, quand le joueur en a le plus besoin.
func (g *Game) MyRecovery(pid, login string) (code string, at time.Time, saved bool, err error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	p := g.st.Players[pid]
	if p == nil {
		return "", time.Time{}, false, ErrNotFound
	}
	if strings.TrimSpace(login) == "" || g.st.Keys[g.loginKey(login)] != pid {
		return "", time.Time{}, false, userErr(http.StatusForbidden, "Ce compte du jeu n’est pas celui de ton identifiant universitaire : reconnecte-toi au Hub, puis réessaie.")
	}
	if p.Recover == "" {
		return "", time.Time{}, false, userErr(http.StatusNotFound, "Tu n’as pas encore de code de récupération.")
	}
	norm, err := g.openRecovery(p.RecoverEnc)
	if err != nil || g.recoverKey(norm) != p.Recover {
		// Code créé en 3.2.1 (empreinte seulement) : il marche toujours, mais ne peut pas être réaffiché.
		return "", p.RecoverAt, p.RecoverSaved, userErr(http.StatusConflict, "Ce code ne peut pas être réaffiché (créé avant la 3.2.2). Si tu ne l’as plus, crée-en un nouveau.")
	}
	return showRecovery(norm), p.RecoverAt, p.RecoverSaved, nil
}

// showRecovery : forme montrée (« ISIS-XXXXX-… ») d'un code normalisé.
func showRecovery(norm string) string {
	parts := []string{"ISIS"}
	for i := 0; i+5 <= len(norm); i += 5 {
		parts = append(parts, norm[i:i+5])
	}
	return strings.Join(parts, "-")
}

func (g *Game) recoverAEAD() cipher.AEAD {
	m := hmac.New(sha256.New, g.key)
	m.Write([]byte("tcg-recover-chiffrement"))
	block, _ := aes.NewCipher(m.Sum(nil))
	aead, _ := cipher.NewGCM(block)
	return aead
}

func (g *Game) sealRecovery(norm string) string {
	a := g.recoverAEAD()
	nonce := make([]byte, a.NonceSize())
	rand.Read(nonce)
	return base64.RawStdEncoding.EncodeToString(a.Seal(nonce, nonce, []byte(norm), []byte("recover")))
}

func (g *Game) openRecovery(enc string) (string, error) {
	raw, err := base64.RawStdEncoding.DecodeString(enc)
	a := g.recoverAEAD()
	if err != nil || len(raw) < a.NonceSize() {
		return "", errors.New("code illisible")
	}
	out, err := a.Open(nil, raw[:a.NonceSize()], raw[a.NonceSize():], []byte("recover"))
	return string(out), err
}

// RecoverySaved : le joueur dit avoir gardé son code (la page ne le lui redemande plus).
func (g *Game) RecoverySaved(pid string) error {
	g.mu.Lock()
	defer g.mu.Unlock()
	p := g.st.Players[pid]
	if p == nil {
		return ErrNotFound
	}
	if p.Recover == "" {
		return userErr(http.StatusConflict, "Aucun code de récupération à garder : crée-en un.")
	}
	if !p.RecoverSaved {
		p.RecoverSaved = true
		g.dirty = true
	}
	return nil
}

// RedeemRecovery : le joueur de ce code, qui ne sert plus ensuite (nouveau site seulement : le Hub
// n'a pas de route pour l'utiliser).
func (g *Game) RedeemRecovery(code string) (string, error) {
	norm := NormalizeRecovery(code)
	if norm == "" {
		return "", userErr(http.StatusBadRequest, "Ce code n’a pas la bonne forme : ISIS- suivi de 25 lettres et chiffres.")
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	k := g.recoverKey(norm)
	for id, p := range g.st.Players {
		if p.Recover != "" && hmac.Equal([]byte(p.Recover), []byte(k)) {
			p.Recover, p.RecoverAt, p.RecoverSaved, p.RecoverEnc = "", time.Time{}, false, ""
			g.dirty = true
			return id, nil
		}
	}
	return "", userErr(http.StatusNotFound, "Code inconnu, ou déjà utilisé.")
}

// SaveMove : phase du déménagement. L'annonce et la migration ont besoin d'une date ; « déménagé »,
// de l'adresse du nouveau site.
func (g *Game) SaveMove(in Move) error {
	in.URL = strings.TrimSpace(in.URL)
	switch in.Phase {
	case MovePrep, MoveAnnounce, MoveFrozen, MoveMoved:
	default:
		return userErr(http.StatusBadRequest, "Phase inconnue.")
	}
	if in.URL != "" {
		u, err := url.Parse(in.URL)
		local := err == nil && u.Scheme == "http" && (u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1")
		if err != nil || (u.Scheme != "https" && !local) || u.Host == "" || u.User != nil || len(in.URL) > 200 {
			return userErr(http.StatusBadRequest, "Adresse du nouveau site attendue, en https:// (200 caractères au plus).")
		}
	}
	if in.Phase != MovePrep && in.At.IsZero() {
		return userErr(http.StatusBadRequest, "Choisis la date de la migration.")
	}
	if in.Phase == MoveMoved && in.URL == "" {
		return userErr(http.StatusBadRequest, "Indique l’adresse du nouveau site : l’encart y envoie les joueurs.")
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	in.Since = g.st.Move.Since
	if in.Phase != g.st.Move.Phase {
		in.Since = g.now()
	}
	if in.Phase == MovePrep {
		in = Move{At: in.At, URL: in.URL}
	}
	g.st.Move = in
	g.dirty = true
	return nil
}

// moveView (verrou tenu) : la phase vue par ce joueur (p nil : page publique). En préparation, rien,
// sauf l'aperçu de l'administrateur.
func (g *Game) moveView(p *Player) *MoveView {
	m := g.st.Move
	if m.Phase != MovePrep {
		return &MoveView{Phase: m.Phase, At: m.At, URL: m.URL}
	}
	if p != nil && p.Admin {
		return &MoveView{Preview: true, At: m.At, URL: m.URL}
	}
	return nil
}

// moveAdmin (verrou tenu).
func (g *Game) moveAdmin(now time.Time) MoveAdmin {
	m := g.st.Move
	a := MoveAdmin{Phase: m.Phase, At: m.At, URL: m.URL, Since: m.Since, Players: len(g.st.Players)}
	for _, p := range g.st.Players {
		if p.MailKey != "" {
			a.Mail++
		}
		if p.Recover != "" {
			a.Code++
			if p.RecoverSaved {
				a.Saved++
			}
		}
		if p.MailKey == "" && p.Recover == "" {
			a.Neither++
			if now.Sub(p.Seen) < 30*24*time.Hour {
				a.NeitherActive++
			}
		}
	}
	return a
}
