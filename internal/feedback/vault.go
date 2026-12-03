package feedback

// Coffre synchronisé, anonyme et chiffré : ce que l'étudiant crée dans ISIS Hub (notes saisies,
// examens marqués, étiquettes et règles de mails) est retrouvé sur tous ses appareils, sans que
// le serveur le lise ni le relie à quelqu'un.
//
// Rien n'est tiré du mot de passe (règle n° 1, voir vaultkey.go). La page reçoit, contre un ticket
// CAS validé par l'université, une clé de compte k, et en tire :
//   - id   = SHA-256(secret[0:32])  → nom de l'enregistrement (64 caractères hexadécimaux)
//   - auth = secret[32:64]          → preuve pour lire / écrire (le serveur n'en garde que l'empreinte)
//   - clé  = secret[64:96]          → AES-GCM, ne quitte jamais l'appareil
// avec secret = HKDF(k). Le serveur ne reçoit que id, auth et des octets chiffrés.
//
// Poivre (VAULT_PEPPER, secret gardé HORS du dossier de données) : le fichier est rangé sous
// HMAC(poivre, id) et la preuve gardée sous HMAC(poivre, auth). Sans le poivre, le dossier ne dit
// ni à qui est un enregistrement ni ce qu'il contient.
//
// Quotas : taille par enregistrement, nombre et volume total, créations par adresse et par jour ;
// un enregistrement sans écriture ni lecture depuis 18 mois est effacé.
//
// « Supprimer mes données » laisse une pierre tombale : la seule empreinte de la preuve, sans aucune
// donnée. Un autre appareil encore branché sur cette sauvegarde reçoit alors 410 et efface sa copie,
// au lieu de tout recréer avec ce qu'il avait gardé. Une nouvelle sauvegarde ne remplace la pierre
// tombale qu'à une création voulue (« fresh », après une vraie connexion, avec une copie vide).

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sync"
	"time"

	"isishub/internal/disk"
	"isishub/internal/httpx"
)

const (
	vaultMaxData     = 256 << 10 // octets chiffrés, encodés en base64
	vaultMaxRecords  = 100_000
	vaultKeepMonths  = 18
	vaultDefaultSize = 2 << 30 // volume total par défaut (VAULT_MAX_BYTES)
)

var (
	vaultIDRE   = regexp.MustCompile(`^[0-9a-f]{64}$`)
	vaultAuthRE = regexp.MustCompile(`^[A-Za-z0-9_-]{43}$`) // 32 octets en base64url
)

// vaultRecord : ce qui est écrit sur le disque. Aucune date précise, aucune adresse.
type vaultRecord struct {
	Auth  string `json:"auth"`  // SHA-256 de la preuve
	V     int64  `json:"v"`     // version (écritures concurrentes)
	Month string `json:"month"` // mois de la dernière écriture, pour purger un jour les comptes abandonnés
	Data  string `json:"data"`  // base64 : IV + texte chiffré AES-GCM
	// Deleted : effacée par son propriétaire (pierre tombale, sans Data).
	Deleted bool `json:"deleted,omitempty"`
}

type VaultStore struct {
	mu       sync.Mutex
	dir      string
	pepper   []byte
	count    int
	bytes    int64
	MaxBytes int64 // volume total des enregistrements
	now      func() time.Time
}

// OpenVaultStore ouvre le coffre (dossier VaultDir). `pepper` : secret du serveur (VAULT_PEPPER),
// vide = sans poivre.
func OpenVaultStore(dir string, pepper ...string) (*VaultStore, error) {
	return OpenVaultStoreNamed(dir, VaultDir, pepper...)
}

// OpenVaultStoreNamed ouvre un coffre dans dir/name.
func OpenVaultStoreNamed(dir, name string, pepper ...string) (*VaultStore, error) {
	dir = filepath.Join(dir, name)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	v := &VaultStore{dir: dir, now: time.Now, MaxBytes: vaultDefaultSize}
	if len(pepper) > 0 && pepper[0] != "" {
		v.pepper = []byte(pepper[0])
	}
	v.mu.Lock()
	v.scan()
	v.mu.Unlock()
	go func() { // purge quotidienne des enregistrements abandonnés
		for range time.Tick(24 * time.Hour) {
			v.mu.Lock()
			v.scan()
			v.mu.Unlock()
		}
	}()
	return v, nil
}

// scan recompte les enregistrements et efface ceux inutilisés depuis vaultKeepMonths mois.
func (v *VaultStore) scan() {
	limit := v.now().UTC().AddDate(0, -vaultKeepMonths, 0).Format("2006-01")
	v.count, v.bytes = 0, 0
	_ = filepath.WalkDir(v.dir, func(path string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() || filepath.Ext(d.Name()) != ".json" {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		// Le mois est écrit avant les données : l'en-tête du fichier suffit (pas de lecture complète).
		if m := monthRE.FindSubmatch(head(path)); m != nil && string(m[1]) < limit {
			os.Remove(path)
			return nil
		}
		v.count++
		v.bytes += info.Size()
		return nil
	})
}

var monthRE = regexp.MustCompile(`"month":"([0-9]{4}-[0-9]{2})"`)

func head(path string) []byte {
	f, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer f.Close()
	b := make([]byte, 256)
	n, _ := f.Read(b)
	return b[:n]
}

func (v *VaultStore) mac(kind, value string) string {
	m := hmac.New(sha256.New, v.pepper)
	m.Write([]byte(kind + ":" + value))
	return hex.EncodeToString(m.Sum(nil))
}

// key : nom du fichier. Avec le poivre, HMAC de l'id : sans le poivre, impossible de vérifier un
// mot de passe candidat contre le dossier.
func (v *VaultStore) key(id string) string {
	if v.pepper == nil {
		return id
	}
	return v.mac("id", id)
}

func (v *VaultStore) path(id string) string {
	k := v.key(id)
	return filepath.Join(v.dir, k[:2], k+".json")
}
func (v *VaultStore) legacyPath(id string) string { return filepath.Join(v.dir, id[:2], id+".json") }

func authHash(auth string) string {
	sum := sha256.Sum256([]byte(auth))
	return hex.EncodeToString(sum[:])
}

// authFor : ce qui est gardé de la preuve (HMAC avec le poivre, sinon SHA-256).
func (v *VaultStore) authFor(auth string) string {
	if v.pepper == nil {
		return authHash(auth)
	}
	return v.mac("auth", auth)
}

func (v *VaultStore) checkAuth(rec *vaultRecord, auth string) bool {
	return subtle.ConstantTimeCompare([]byte(rec.Auth), []byte(v.authFor(auth))) == 1
}

var (
	errVaultNotFound = errors.New("introuvable")
	errVaultDenied   = errors.New("refusé")
	errVaultFull     = errors.New("plein")
	errVaultDeleted  = errors.New("effacée par son propriétaire")
)

func readRecord(path string) (*vaultRecord, int64, error) {
	raw, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, 0, errVaultNotFound
	}
	if err != nil {
		return nil, 0, err
	}
	var rec vaultRecord
	if err := json.Unmarshal(raw, &rec); err != nil {
		return nil, 0, err
	}
	return &rec, int64(len(raw)), nil
}

// open lit l'enregistrement et vérifie la preuve. Un ancien fichier (sans poivre) est converti :
// rangé sous son nouveau nom, preuve re-hachée avec le poivre, ancien fichier effacé.
func (v *VaultStore) open(id, auth string) (*vaultRecord, int64, error) {
	rec, size, err := readRecord(v.path(id))
	if err == nil {
		if !v.checkAuth(rec, auth) {
			return nil, 0, errVaultDenied
		}
		return rec, size, nil
	}
	if !errors.Is(err, errVaultNotFound) || v.pepper == nil {
		return nil, 0, err
	}
	old, oldSize, err := readRecord(v.legacyPath(id))
	if err != nil {
		return nil, 0, err
	}
	if subtle.ConstantTimeCompare([]byte(old.Auth), []byte(authHash(auth))) != 1 {
		return nil, 0, errVaultDenied
	}
	old.Auth = v.authFor(auth)
	newSize, err := v.store(id, old)
	if err != nil {
		return nil, 0, err
	}
	os.Remove(v.legacyPath(id))
	v.bytes += newSize - oldSize
	return old, newSize, nil
}

func (v *VaultStore) store(id string, rec *vaultRecord) (int64, error) {
	raw, _ := json.Marshal(rec)
	if err := os.MkdirAll(filepath.Dir(v.path(id)), 0o700); err != nil {
		return 0, err
	}
	if err := disk.WriteFile(v.path(id), raw); err != nil {
		return 0, err
	}
	return int64(len(raw)), nil
}

// Read rend la version et les octets chiffrés. Une lecture garde l'enregistrement en vie (mois
// mis à jour au plus une fois par mois), pour qu'un étudiant qui ne fait que consulter ne le
// perde pas à la purge.
func (v *VaultStore) Read(id, auth string) (*vaultRecord, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	rec, size, err := v.open(id, auth)
	if err != nil {
		return nil, err
	}
	if rec.Deleted {
		return nil, errVaultDeleted
	}
	if month := v.now().UTC().Format("2006-01"); rec.Month != month {
		rec.Month = month
		if n, err := v.store(id, rec); err == nil {
			v.bytes += n - size
		}
	}
	return rec, nil
}

// Write remplace l'enregistrement si `expected` est sa version actuelle (0 : création).
// En cas de conflit, rend l'enregistrement actuel pour que la page fusionne. Sur une sauvegarde
// effacée, seule une création voulue (fresh, version 0) est acceptée ; sinon errVaultDeleted.
func (v *VaultStore) Write(id, auth string, expected int64, data string, fresh bool) (*vaultRecord, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	rec, size, err := v.open(id, auth)
	created := false
	if err == nil && rec.Deleted {
		if !fresh || expected != 0 {
			return nil, errVaultDeleted
		}
		rec = &vaultRecord{Auth: rec.Auth} // repart de zéro, à la place de la pierre tombale
	}
	switch {
	case errors.Is(err, errVaultNotFound):
		// Rien à cet id : seule une création (version attendue 0) est acceptée, sans rien
		// compter ni écrire sinon (la page fusionne avec une sauvegarde vide puis recrée).
		if expected != 0 {
			return &vaultRecord{}, errConflict
		}
		if v.count >= vaultMaxRecords {
			return nil, errVaultFull
		}
		rec, created = &vaultRecord{Auth: v.authFor(auth)}, true
	case err != nil:
		return nil, err
	}
	if rec.V != expected {
		return rec, errConflict
	}
	next := *rec
	next.V++
	next.Month = v.now().UTC().Format("2006-01")
	next.Data = data
	if grow := int64(len(data)) + 256 - size; grow > 0 && v.bytes+grow > v.MaxBytes {
		return nil, errVaultFull
	}
	n, err := v.store(id, &next)
	if err != nil {
		return nil, err
	}
	// Comptes mis à jour seulement après une écriture réussie.
	if created {
		v.count++
	}
	v.bytes += n - size
	return &next, nil
}

// Stats : nombre et volume des enregistrements (administration, sans rien d'autre).
func (v *VaultStore) Stats() (count int, bytes int64) {
	v.mu.Lock()
	defer v.mu.Unlock()
	return v.count, v.bytes
}

var errConflict = errors.New("conflit")

// Delete efface les données (« Supprimer mes données ») et laisse une pierre tombale : la preuve
// seule, sans donnée, purgée comme le reste au bout de 18 mois sans usage.
func (v *VaultStore) Delete(id, auth string) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	rec, size, err := v.open(id, auth)
	if err != nil {
		return err
	}
	if rec.Deleted {
		return nil
	}
	n, err := v.store(id, &vaultRecord{Auth: rec.Auth, V: rec.V + 1, Month: v.now().UTC().Format("2006-01"), Deleted: true})
	if err != nil {
		return err
	}
	v.bytes += n - size
	return nil
}

func (s *Service) handleVault(w http.ResponseWriter, r *http.Request) {
	if s.cfg.Vault == nil {
		httpx.Fail(w, http.StatusNotFound, "inconnu")
		return
	}
	var in struct {
		Op   string `json:"op"`
		ID   string `json:"id"`
		Auth string `json:"auth"`
		V    int64  `json:"v"`
		Data string `json:"data"`
		S    int    `json:"s"` // 3 : sauvegarde avec la clé de compte (3.1.2)
		// Fresh : création voulue après une connexion (remplace une sauvegarde effacée).
		Fresh bool `json:"fresh,omitempty"`
		// C : preuve de création (rendue avec la clé de compte, voir vaultkey.go), exigée pour v = 0.
		C string `json:"c,omitempty"`
	}
	if !s.web.ReadJSON(w, r, vaultMaxData+1024, &in) {
		return
	}
	// Une page d'avant la 3.1.2 (emplacement tiré du mot de passe) : plus rien ne lui répond.
	if in.S != 3 {
		httpx.Fail(w, http.StatusGone, "mise à jour nécessaire : recharge la page")
		return
	}
	store := s.cfg.Vault
	if !vaultIDRE.MatchString(in.ID) || !vaultAuthRE.MatchString(in.Auth) {
		httpx.Fail(w, http.StatusBadRequest, "identifiant invalide")
		return
	}
	limit := s.vaultReads
	if in.Op != "read" {
		limit = s.vaultWrites
	}
	ip := s.web.ClientIP(r)
	if !limit.Allow(ip) {
		httpx.Fail(w, http.StatusTooManyRequests, "trop de requêtes, réessaie dans quelques minutes")
		return
	}
	// Création d'une sauvegarde (version 0) : seulement avec la preuve rendue à un compte confirmé
	// par l'université (sinon n'importe qui remplirait le disque de sauvegardes inventées), et
	// comptée à part, par adresse et par jour.
	if in.Op == "write" && in.V == 0 && s.keys != nil && !s.keys.validCreate(in.ID, in.C) {
		httpx.Fail(w, http.StatusForbidden, "création refusée : reconnecte-toi au Hub")
		return
	}
	if in.Op == "write" && in.V == 0 && !s.vaultCreates.Allow(ip) {
		httpx.Fail(w, http.StatusTooManyRequests, "trop de nouvelles sauvegardes depuis cette adresse aujourd’hui")
		return
	}
	var rec *vaultRecord
	var err error
	switch in.Op {
	case "read":
		rec, err = store.Read(in.ID, in.Auth)
	case "write":
		if len(in.Data) == 0 || len(in.Data) > vaultMaxData || in.V < 0 {
			httpx.Fail(w, http.StatusBadRequest, "données invalides")
			return
		}
		if _, e := base64.StdEncoding.DecodeString(in.Data); e != nil {
			httpx.Fail(w, http.StatusBadRequest, "données invalides")
			return
		}
		rec, err = store.Write(in.ID, in.Auth, in.V, in.Data, in.Fresh)
	case "delete":
		err = store.Delete(in.ID, in.Auth)
		if err == nil {
			w.Header().Set("Cache-Control", "no-store")
			w.WriteHeader(http.StatusNoContent)
			return
		}
	default:
		httpx.Fail(w, http.StatusBadRequest, "opération inconnue")
		return
	}
	switch {
	case errors.Is(err, errConflict):
		httpx.Reply(w, http.StatusConflict, map[string]any{"v": rec.V, "data": rec.Data})
	case errors.Is(err, errVaultNotFound):
		httpx.Fail(w, http.StatusNotFound, "aucune sauvegarde")
	case errors.Is(err, errVaultDeleted):
		httpx.Fail(w, http.StatusGone, "sauvegarde effacée depuis un autre appareil")
	case errors.Is(err, errVaultDenied):
		httpx.Fail(w, http.StatusForbidden, "refusé")
	case errors.Is(err, errVaultFull):
		httpx.Fail(w, http.StatusInsufficientStorage, "stockage plein")
	case err != nil:
		httpx.Fail(w, http.StatusServiceUnavailable, "sauvegarde indisponible")
	case in.Op == "read":
		httpx.Reply(w, http.StatusOK, map[string]any{"v": rec.V, "data": rec.Data})
	default:
		httpx.Reply(w, http.StatusOK, map[string]any{"v": rec.V})
	}
}
