// Package migration : outil TEMPORAIRE pour déménager les données d'ISIS Hub d'un serveur à un autre
// (décembre 2026 : l'école réhéberge le Hub). À RETIRER une fois le déménagement fait : voir
// RETRAIT.md à côté de ce fichier. Rien d'autre ne dépend de ce paquet.
//
// Éteint par défaut. Il n'existe que si le serveur démarre avec MIGRATION=1 ET un VAULT_PEPPER de
// production ; sinon, ni route ni bouton, et un import en attente n'est pas installé.
//
//   - export (ancien serveur) : POST /api/migration/export rend une archive des données, CHIFFRÉE
//     et authentifiée (AES-256-GCM, clé tirée de VAULT_PEPPER) : sans le poivre, le fichier ne se
//     lit pas, et un seul octet modifié le fait refuser. Une seule fois par démarrage. Liste fermée de fichiers (sauvegardes chiffrées, retours,
//     statistiques, emplois du temps, maquettes de notes, stages, simulateur, contenus, comptes et
//     événements du BDE) : jamais la
//     clé de développement ni les restes du TCG ; un fichier inattendu dans les sauvegardes fait
//     échouer l'export plutôt que d'être oublié. Un manifeste donne la taille et l'empreinte SHA-256
//     de chaque fichier, et un contrôle du poivre (HMAC d'une phrase fixe : il ne révèle pas le
//     poivre).
//
//   - import (nouveau serveur) : POST /api/migration/import, une fois par démarrage. L'import
//     REMPLACE TOUTES les données du Hub : ce qui n'est pas dans l'archive est effacé. L'archive
//     est d'abord relue et vérifiée en entier (chemins, tailles, empreintes, liste exacte, même
//     poivre) dans un dossier à part ; rien n'est touché pendant que le Hub tourne, et une archive
//     refusée ne change rien. Le serveur s'arrête alors (Docker le relance) et, au démarrage, Start
//     revérifie puis installe les fichiers AVANT que le Hub ouvre ses données : rien de ce qu'il a
//     en mémoire ne peut écraser l'import.
//
// Tout passe par la session d'administration (ticket CAS validé par le serveur), en POST, depuis
// une page du site, avec l'en-tête X-Hub-Admin. Le journal du serveur note export et import, sans
// aucune donnée.
package migration

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"isishub/internal/httpx"
)

// Fichiers du dossier de données qui déménagent (liste fermée), plus les sauvegardes chiffrées.
var files = []string{
	"feedback.json", "content.json", "classes.json", "grades.json", "stats.json", "exams.json", "crous.json",
	"stages.json", "stages-state.json", "stages-offers.json", "stages-log.jsonl",
	"salaires.json", "salaires-state.json", "bde.json",
}

// Sauvegardes : vault3/<2 premiers caractères>/<HMAC de l'identifiant, 64 hex>.json
var vaultFile = regexp.MustCompile(`^vault3/([0-9a-f]{2})/([0-9a-f]{64})\.json$`)

const (
	vaultDir     = "vault3"
	pendingDir   = ".migration-entrante" // import vérifié, installé au prochain démarrage
	applyingMark = ".installation"       // dans pendingDir : installation commencée (reprise après coupure)
	manifestName = "manifest.json"
	format       = "isis-hub-migration/1"
	minPepper    = 32

	maxFile    = 64 << 20  // un fichier
	maxTotal   = 256 << 20 // l'archive décompressée (prod, décembre 2026 : 5 Mo)
	maxSealed  = maxTotal + 1<<20
	maxEntries = 100000
	slow       = 10 * time.Minute // délai d'envoi ou de réception d'une archive
)

// Fichiers qui, présents, disent que le Hub a déjà des données, que l'import remplacera (affiché
// avant l'import). Un Hub neuf ne crée au démarrage que le dossier vault3 vide, et au plus
// crous.json et stats.json.
var precious = []string{"feedback.json", "content.json", "classes.json", "grades.json", "stages.json", "salaires.json", "stages-state.json", "salaires-state.json", "bde.json"}

// Enabled : l'outil est allumé (MIGRATION=1) avec un vrai poivre. Sans poivre, pas de migration :
// le contrôle qui protège les sauvegardes ne vaudrait rien.
func Enabled(pepper string) bool { return os.Getenv("MIGRATION") == "1" && len(pepper) >= minPepper }

// PepperCheck : preuve du poivre sans le révéler (HMAC d'une phrase propre à cet outil).
func PepperCheck(pepper string) string {
	m := hmac.New(sha256.New, []byte(pepper))
	m.Write([]byte("isis-hub/migration/pepper-check/v1"))
	return hex.EncodeToString(m.Sum(nil))
}

// Fichier d'archive : sealMagic, contrôle du poivre (32 octets), nonce (12), puis le tar.gz chiffré
// et authentifié par AES-256-GCM (en-tête en données associées).
const sealMagic = "ISIS-HUB-MIGRATION/1\n"

func archiveKey(pepper string) []byte {
	m := hmac.New(sha256.New, []byte(pepper))
	m.Write([]byte("isis-hub/migration/archive-key/v1"))
	return m.Sum(nil)
}

func gcm(pepper string) cipher.AEAD {
	block, _ := aes.NewCipher(archiveKey(pepper)) // clé de 32 octets : jamais d'erreur
	aead, _ := cipher.NewGCM(block)
	return aead
}

// seal chiffre et authentifie une archive avec la clé tirée du poivre.
func seal(plain []byte, pepper string) []byte {
	check, _ := hex.DecodeString(PepperCheck(pepper))
	head := append([]byte(sealMagic), check...)
	nonce := make([]byte, 12)
	if _, err := rand.Read(nonce); err != nil {
		panic(err) // pas d'aléa : rien à faire de sûr
	}
	head = append(head, nonce...)
	return gcm(pepper).Seal(head, nonce, plain, head)
}

// unseal : l'archive en clair, si elle vient d'un Hub au même poivre et n'a pas été modifiée.
func unseal(sealed []byte, pepper string) ([]byte, error) {
	n := len(sealMagic)
	if len(sealed) < n+32+12+16 || string(sealed[:n]) != sealMagic {
		return nil, errors.New("ce n'est pas une archive de migration d'ISIS Hub")
	}
	check, _ := hex.DecodeString(PepperCheck(pepper))
	if !hmac.Equal(sealed[n:n+32], check) {
		return nil, errors.New("VAULT_PEPPER différent de celui de l'ancien serveur : l'archive ne se lit pas, et les sauvegardes des étudiants seraient illisibles. Mettre le même poivre, redémarrer, puis recommencer")
	}
	head := sealed[:n+32+12]
	plain, err := gcm(pepper).Open(nil, sealed[n+32:n+32+12], sealed[len(head):], head)
	if err != nil {
		return nil, errors.New("archive modifiée ou abîmée")
	}
	return plain, nil
}

// Entry : un fichier de l'archive.
type Entry struct {
	Path   string `json:"path"`
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256"`
}

// Manifest : premier fichier de l'archive.
type Manifest struct {
	Format      string    `json:"format"`
	Created     time.Time `json:"created"`
	PepperCheck string    `json:"pepperCheck"`
	Files       []Entry   `json:"files"`
}

// allowed : chemin d'un fichier qui peut déménager.
func allowed(p string) bool {
	for _, f := range files {
		if p == f {
			return true
		}
	}
	m := vaultFile.FindStringSubmatch(p)
	return m != nil && strings.HasPrefix(m[2], m[1])
}

// collect : les fichiers à exporter, triés. Un fichier inattendu dans les sauvegardes est une
// erreur (il serait perdu) ; seules les écritures en cours (.tmp-*) sont ignorées.
func collect(dir string) ([]string, error) {
	var out []string
	for _, f := range files {
		st, err := os.Lstat(filepath.Join(dir, f))
		switch {
		case errors.Is(err, fs.ErrNotExist):
		case err != nil:
			return nil, err
		case !st.Mode().IsRegular():
			return nil, fmt.Errorf("%s n'est pas un fichier ordinaire", f)
		default:
			out = append(out, f)
		}
	}
	root := filepath.Join(dir, vaultDir)
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			if path == root && errors.Is(err, fs.ErrNotExist) {
				return nil
			}
			return err
		}
		if d.IsDir() {
			return nil
		}
		rel, _ := filepath.Rel(dir, path)
		rel = filepath.ToSlash(rel)
		switch {
		case strings.HasPrefix(d.Name(), ".tmp-"):
			return nil
		case !d.Type().IsRegular() || !allowed(rel):
			return fmt.Errorf("fichier inattendu dans les sauvegardes : %s (export arrêté)", rel)
		}
		out = append(out, rel)
		return nil
	})
	sort.Strings(out)
	return out, err
}

func hashFile(path string) (Entry, error) {
	f, err := os.Open(path)
	if err != nil {
		return Entry{}, err
	}
	defer f.Close()
	h := sha256.New()
	n, err := io.Copy(h, io.LimitReader(f, maxFile+1))
	if err != nil {
		return Entry{}, err
	}
	if n > maxFile {
		return Entry{}, fmt.Errorf("%s : plus de %d Mo", filepath.Base(path), maxFile>>20)
	}
	return Entry{Size: n, SHA256: hex.EncodeToString(h.Sum(nil))}, nil
}

// Export écrit dans w l'archive chiffrée des données de dir (voir seal). Un fichier qui change
// pendant la lecture fait échouer l'export (taille ou empreinte différente).
func Export(w io.Writer, dir, pepper string, now time.Time) (Manifest, error) {
	var buf bytes.Buffer
	m, err := pack(&buf, dir, pepper, now)
	if err != nil {
		return m, err
	}
	_, err = w.Write(seal(buf.Bytes(), pepper))
	return m, err
}

// pack : le tar.gz en clair, manifeste d'abord, puis les fichiers.
func pack(w io.Writer, dir, pepper string, now time.Time) (Manifest, error) {
	m := Manifest{Format: format, Created: now.UTC().Truncate(time.Second), PepperCheck: PepperCheck(pepper)}
	paths, err := collect(dir)
	if err != nil {
		return m, err
	}
	var total int64
	for _, p := range paths {
		e, err := hashFile(filepath.Join(dir, filepath.FromSlash(p)))
		if err != nil {
			return m, err
		}
		e.Path = p
		if total += e.Size; total > maxTotal || len(m.Files) >= maxEntries {
			return m, errors.New("données trop volumineuses pour une seule archive")
		}
		m.Files = append(m.Files, e)
	}
	gz := gzip.NewWriter(w)
	tw := tar.NewWriter(gz)
	man, _ := json.MarshalIndent(m, "", " ")
	if err := tw.WriteHeader(&tar.Header{Name: manifestName, Mode: 0o600, Size: int64(len(man)), ModTime: m.Created, Format: tar.FormatPAX}); err != nil {
		return m, err
	}
	if _, err := tw.Write(man); err != nil {
		return m, err
	}
	for _, e := range m.Files {
		f, err := os.Open(filepath.Join(dir, filepath.FromSlash(e.Path)))
		if err != nil {
			return m, err
		}
		h := sha256.New()
		err = tw.WriteHeader(&tar.Header{Name: e.Path, Mode: 0o600, Size: e.Size, ModTime: m.Created, Format: tar.FormatPAX})
		if err == nil {
			_, err = io.Copy(io.MultiWriter(tw, h), io.LimitReader(f, e.Size))
		}
		f.Close()
		if err != nil {
			return m, fmt.Errorf("%s : %w", e.Path, err)
		}
		if hex.EncodeToString(h.Sum(nil)) != e.SHA256 {
			return m, fmt.Errorf("%s a changé pendant l'export : recommencer", e.Path)
		}
	}
	if err := tw.Close(); err != nil {
		return m, err
	}
	return m, gz.Close()
}

// HasData : le Hub a déjà des données, qu'un import remplacerait.
func HasData(dir string) bool {
	for _, f := range precious {
		if _, err := os.Lstat(filepath.Join(dir, f)); err == nil {
			return true
		}
	}
	has := false
	filepath.WalkDir(filepath.Join(dir, vaultDir), func(_ string, d fs.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			has = true
			return fs.SkipAll
		}
		return nil
	})
	return has
}

// Stage lit une archive, la vérifie entièrement, et la dépose dans dir/.migration-entrante (rien
// n'est mis en place, les données du Hub ne sont pas touchées). Toute anomalie la refuse et ne
// laisse rien derrière elle.
func Stage(r io.Reader, dir, pepper string) (Manifest, error) {
	in := filepath.Join(dir, pendingDir)
	if err := os.RemoveAll(in); err != nil {
		return Manifest{}, err
	}
	tmp, err := os.MkdirTemp(dir, ".migration-lecture-")
	if err != nil {
		return Manifest{}, err
	}
	defer os.RemoveAll(tmp) // après le renommage, il n'existe plus
	sealed, err := io.ReadAll(io.LimitReader(r, maxSealed+1))
	if err != nil {
		return Manifest{}, errors.New("archive incomplète (envoi interrompu)")
	}
	if len(sealed) > maxSealed {
		return Manifest{}, errors.New("archive trop volumineuse")
	}
	plain, err := unseal(sealed, pepper)
	if err != nil {
		return Manifest{}, err
	}
	m, raw, err := read(bytes.NewReader(plain), tmp)
	if err != nil {
		return m, err
	}
	if !hmac.Equal([]byte(m.PepperCheck), []byte(PepperCheck(pepper))) {
		return m, errors.New("VAULT_PEPPER différent de celui de l'ancien serveur : les sauvegardes des étudiants seraient illisibles. Mettre le même poivre, redémarrer, puis recommencer")
	}
	if err := verify(tmp, "", m); err != nil {
		return m, err
	}
	if err := os.WriteFile(filepath.Join(tmp, manifestName), raw, 0o600); err != nil {
		return m, err
	}
	return m, os.Rename(tmp, in)
}

// read : décompresse l'archive dans dst, avec ses garde-fous (manifeste en tête, chemins permis,
// fichiers ordinaires, tailles annoncées et plafonds). Rend le manifeste et son texte.
func read(r io.Reader, dst string) (Manifest, []byte, error) {
	var m Manifest
	var raw []byte
	gz, err := gzip.NewReader(r)
	if err != nil {
		return m, nil, errors.New("ce n'est pas une archive de migration (gzip attendu)")
	}
	tr := tar.NewReader(gz)
	var total int64
	for i := 0; ; i++ {
		hd, err := tr.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return m, nil, errors.New("archive abîmée ou incomplète")
		}
		if i == 0 {
			if hd.Name != manifestName || hd.Typeflag != tar.TypeReg || hd.Size > 16<<20 {
				return m, nil, errors.New("archive sans manifeste en tête")
			}
			raw, err = io.ReadAll(io.LimitReader(tr, 16<<20))
			if err != nil || json.Unmarshal(raw, &m) != nil || m.Format != format {
				return m, nil, errors.New("manifeste illisible ou d'un autre format")
			}
			if len(m.Files) > maxEntries {
				return m, nil, errors.New("trop de fichiers")
			}
			continue
		}
		if i > len(m.Files) {
			return m, nil, errors.New("plus de fichiers que le manifeste n'en annonce")
		}
		if hd.Typeflag != tar.TypeReg || !allowed(hd.Name) || hd.Size < 0 || hd.Size > maxFile {
			return m, nil, fmt.Errorf("fichier refusé dans l'archive : %q", hd.Name)
		}
		if total += hd.Size; total > maxTotal {
			return m, nil, errors.New("archive trop volumineuse")
		}
		path := filepath.Join(dst, filepath.FromSlash(hd.Name))
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			return m, nil, err
		}
		f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
		if err != nil {
			return m, nil, fmt.Errorf("fichier en double dans l'archive : %q", hd.Name)
		}
		n, err := io.Copy(f, io.LimitReader(tr, hd.Size+1))
		if cerr := f.Close(); err == nil {
			err = cerr
		}
		if err != nil || n != hd.Size {
			return m, nil, fmt.Errorf("%s : taille incorrecte", hd.Name)
		}
	}
	if raw == nil {
		return m, nil, errors.New("archive vide")
	}
	return m, raw, nil
}

// verify : les fichiers du manifeste, avec leurs tailles et empreintes, et rien d'autre dans in
// (hors manifeste et repère). Si done n'est pas vide (installation reprise après une coupure), un
// fichier absent de in peut déjà être à sa place dans done.
func verify(in, done string, m Manifest) error {
	want := map[string]Entry{}
	for _, e := range m.Files {
		if !allowed(e.Path) {
			return fmt.Errorf("chemin refusé dans le manifeste : %q", e.Path)
		}
		if _, dup := want[e.Path]; dup {
			return fmt.Errorf("fichier en double dans le manifeste : %q", e.Path)
		}
		want[e.Path] = e
	}
	err := filepath.WalkDir(in, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		rel, _ := filepath.Rel(in, path)
		rel = filepath.ToSlash(rel)
		if rel == manifestName || rel == applyingMark {
			return nil
		}
		if _, ok := want[rel]; !ok || !d.Type().IsRegular() {
			return fmt.Errorf("fichier absent du manifeste : %q", rel)
		}
		return nil
	})
	if err != nil {
		return err
	}
	for _, e := range m.Files {
		got, err := hashFile(filepath.Join(in, filepath.FromSlash(e.Path)))
		if errors.Is(err, fs.ErrNotExist) && done != "" {
			got, err = hashFile(filepath.Join(done, filepath.FromSlash(e.Path)))
		}
		if errors.Is(err, fs.ErrNotExist) {
			return fmt.Errorf("archive incomplète : %s manque", e.Path)
		}
		if err != nil {
			return err
		}
		if got.Size != e.Size || got.SHA256 != e.SHA256 {
			return fmt.Errorf("%s ne correspond pas au manifeste (fichier modifié ou abîmé)", e.Path)
		}
	}
	return nil
}

// Start : à appeler au démarrage, AVANT que le Hub ouvre ses données. Si un import vérifié attend
// (dossier .migration-entrante) et que l'outil est allumé, il est revérifié puis mis en place à la
// place de TOUTES les données du Hub : fichiers de la liste et sauvegardes absents de l'archive
// sont effacés. Une coupure en cours d'installation est reprise au démarrage suivant.
// Éteint, Start ne fait rien (un import en attente est seulement signalé). Une anomalie empêche le
// démarrage : rien n'est installé, l'erreur dit quoi faire.
func Start(dir, pepper string) error {
	in := filepath.Join(dir, pendingDir)
	if _, err := os.Stat(in); errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if !Enabled(pepper) {
		log.Printf("migration : un import attend dans %s mais MIGRATION n'est pas à 1 : rien n'est installé", pendingDir)
		return nil
	}
	raw, err := os.ReadFile(filepath.Join(in, manifestName))
	if err != nil {
		return fmt.Errorf("migration : %s sans manifeste : effacer ce dossier et refaire l'import", pendingDir)
	}
	var m Manifest
	if json.Unmarshal(raw, &m) != nil || m.Format != format {
		return errors.New("migration : manifeste de l'import en attente illisible")
	}
	if !hmac.Equal([]byte(m.PepperCheck), []byte(PepperCheck(pepper))) {
		return errors.New("migration : import en attente, mais VAULT_PEPPER diffère de celui de l'ancien serveur : rien n'est installé")
	}
	_, err = os.Stat(filepath.Join(in, applyingMark))
	resumed := err == nil
	done := ""
	if resumed {
		done = dir
	}
	if err := verify(in, done, m); err != nil {
		return fmt.Errorf("migration : import en attente refusé : %w", err)
	}
	if err := os.WriteFile(filepath.Join(in, applyingMark), nil, 0o600); err != nil {
		return err
	}
	// Chaque étape peut être rejouée après une coupure. Un fichier encore dans le dossier entrant
	// remplace celui du Hub ; un fichier de la liste absent de l'archive est effacé ; un fichier de
	// l'archive qui n'est plus dans le dossier entrant est déjà à sa place (reprise).
	inArchive := map[string]bool{}
	vaultIn := false
	for _, e := range m.Files {
		inArchive[e.Path] = true
		vaultIn = vaultIn || strings.HasPrefix(e.Path, vaultDir+"/")
	}
	for _, f := range files {
		src, dst := filepath.Join(in, f), filepath.Join(dir, f)
		if _, err := os.Lstat(src); err == nil {
			if err := os.Rename(src, dst); err != nil {
				return err
			}
		} else if !inArchive[f] {
			if err := os.Remove(dst); err != nil && !errors.Is(err, fs.ErrNotExist) {
				return err
			}
		}
	}
	// Les sauvegardes : le dossier entier, remplacé (ou vidé si l'archive n'en a aucune).
	if _, err := os.Stat(filepath.Join(in, vaultDir)); err == nil || !vaultIn {
		if err := os.RemoveAll(filepath.Join(dir, vaultDir)); err != nil {
			return err
		}
		if vaultIn {
			if err := os.Rename(filepath.Join(in, vaultDir), filepath.Join(dir, vaultDir)); err != nil {
				return err
			}
		}
	}
	if err := os.RemoveAll(in); err != nil {
		return err
	}
	log.Printf("migration : import installé (%d fichiers, archive du %s)", len(m.Files), m.Created.Format("2006-01-02 15:04 MST"))
	return nil
}

// ------------------------------------------------------------------ routes

// Config : ce que l'outil emprunte au serveur.
type Config struct {
	Dir            string
	Pepper         string
	IsAdmin        func(*http.Request) bool // session d'administration (ticket CAS validé)
	AllowedOrigins []string
	TrustProxy     bool
	Headers        func(http.Header) // en-têtes de sécurité du site
	Flush          func()            // compteurs gardés en mémoire, écrits avant l'export
}

// Restart : après un import vérifié, arrêt du serveur (Docker le relance, et Start installe
// l'import). Remplacé par les tests.
var Restart = func() { os.Exit(3) }

type service struct {
	cfg      Config
	guard    *httpx.Guard
	mu       sync.Mutex
	busy     bool // export en cours
	exported bool
	imported bool
}

// Mount branche /api/migration/ si l'outil est allumé ; sinon ne fait rien (les adresses répondent
// alors comme toute adresse inconnue de l'API).
func Mount(mux *http.ServeMux, cfg Config) {
	if !Enabled(cfg.Pepper) {
		return
	}
	s := &service{cfg: cfg, guard: httpx.NewGuard("X-Hub-Admin", cfg.AllowedOrigins, cfg.TrustProxy, false)}
	mux.Handle("/api/migration/", s)
	log.Printf("migration : MIGRATION=1, outil de déménagement des données allumé. Remettre MIGRATION=0 une fois fini.")
}

func (s *service) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if s.cfg.Headers != nil {
		s.cfg.Headers(w.Header())
	}
	w.Header().Set("Cache-Control", "no-store")
	if !s.cfg.IsAdmin(r) {
		httpx.Fail(w, http.StatusUnauthorized, "connexion administrateur requise")
		return
	}
	switch r.URL.Path {
	case "/api/migration/status":
		if r.Method != http.MethodGet {
			httpx.Fail(w, http.StatusMethodNotAllowed, "GET attendu")
			return
		}
		paths, err := collect(s.cfg.Dir)
		vault := 0
		for _, p := range paths {
			if strings.HasPrefix(p, vaultDir+"/") {
				vault++
			}
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		st := map[string]any{"files": len(paths), "backups": vault, "hasData": HasData(s.cfg.Dir), "exported": s.exported, "imported": s.imported}
		if err != nil {
			st["problem"] = err.Error()
		}
		httpx.Reply(w, http.StatusOK, st)
	case "/api/migration/export":
		s.export(w, r)
	case "/api/migration/import":
		s.importArchive(w, r)
	default:
		httpx.Fail(w, http.StatusNotFound, "introuvable")
	}
}

func (s *service) export(w http.ResponseWriter, r *http.Request) {
	if !s.guard.Post(w, r) {
		return
	}
	s.mu.Lock()
	if s.exported || s.busy {
		s.mu.Unlock()
		httpx.Fail(w, http.StatusConflict, "export déjà fait depuis le dernier démarrage du serveur")
		return
	}
	s.busy = true
	s.mu.Unlock()
	ok := false
	defer func() {
		s.mu.Lock()
		s.busy, s.exported = false, ok
		s.mu.Unlock()
	}()
	if s.cfg.Flush != nil {
		s.cfg.Flush()
	}
	// Archive faite en entier avant le premier octet : une erreur reçoit encore une vraie réponse.
	var buf bytes.Buffer
	m, err := Export(&buf, s.cfg.Dir, s.cfg.Pepper, time.Now())
	if err != nil {
		log.Printf("migration : export refusé : %v", err)
		httpx.Fail(w, http.StatusInternalServerError, err.Error())
		return
	}
	http.NewResponseController(w).SetWriteDeadline(time.Now().Add(slow))
	name := fmt.Sprintf("isis-hub-donnees-%s.chiffre", time.Now().UTC().Format("2006-01-02-1504"))
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", `attachment; filename="`+name+`"`)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if _, err := w.Write(buf.Bytes()); err != nil {
		// Envoi coupé : l'archive tronquée sera refusée à l'import. L'export reste possible.
		log.Printf("migration : export interrompu : %v", err)
		return
	}
	ok = true
	log.Printf("migration : données exportées (%d fichiers, archive chiffrée)", len(m.Files))
}

func (s *service) importArchive(w http.ResponseWriter, r *http.Request) {
	if !s.guard.Post(w, r) {
		return
	}
	if r.Header.Get("Content-Type") != "application/octet-stream" {
		httpx.Fail(w, http.StatusUnsupportedMediaType, "archive de migration attendue")
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.imported {
		httpx.Fail(w, http.StatusConflict, "import déjà fait : le serveur redémarre")
		return
	}
	http.NewResponseController(w).SetReadDeadline(time.Now().Add(slow))
	m, err := Stage(http.MaxBytesReader(w, r.Body, maxSealed), s.cfg.Dir, s.cfg.Pepper)
	if err != nil {
		log.Printf("migration : import refusé : %v", err)
		httpx.Fail(w, http.StatusBadRequest, err.Error())
		return
	}
	s.imported = true
	log.Printf("migration : import vérifié (%d fichiers), installé au redémarrage du serveur", len(m.Files))
	httpx.Reply(w, http.StatusOK, map[string]any{"files": len(m.Files), "created": m.Created})
	http.NewResponseController(w).Flush()
	go func() { time.Sleep(time.Second); Restart() }()
}
