package tcg

// Export du jeu, pour son déménagement hors du Hub (move.go).
//
// Une archive .tar.gz avec tout ce que le jeu a sur le disque : tcg.json tel quel, octet pour octet,
// les sauvegardes du jour (tcg-backups/) et les images rangées en local (tcg-img/). Avec R2, les
// images restent dans le seau : le nouveau site reçoit les mêmes accès, rien n'est copié.
//
// En dernier, manifest.json : la taille et l'empreinte SHA-256 de chaque fichier, et les comptes du
// jeu (joueurs, cartes, exemplaires). L'import relit tout, recompte, et refuse au moindre écart :
// rien n'est écrit tant que l'archive n'est pas entière et conforme.
//
// La clé du jeu n'est PAS dans l'archive (commande tcg-key, à part) : l'archive seule ne permet pas
// d'essayer des identifiants pour savoir qui joue. Le manifeste n'en porte qu'un contrôle
// (KeyCheck, HMAC d'une phrase fixe), pour qu'un import avec une autre clé soit refusé : les comptes
// y seraient introuvables.

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

const exportFormat = 1

// ExportFile : un fichier de l'archive.
type ExportFile struct {
	Path   string `json:"path"`
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256"`
}

// ExportCounts : ce que contient le jeu exporté (recompté à l'import).
type ExportCounts struct {
	Players    int `json:"players"`
	MailLinked int `json:"mailLinked"` // comptes reliés à une adresse étudiante
	Codes      int `json:"codes"`      // comptes avec un code de récupération
	Cards      int `json:"cards"`
	Printed    int `json:"printed"`  // cartes en jeu
	Copies     int `json:"copies"`   // exemplaires dans les collections
	Numbered   int `json:"numbered"` // dont numérotés
	Replicas   int `json:"replicas"`
	Waves      int `json:"waves"`
	Blobs      int `json:"blobs"` // images, vidéos et musiques citées par le jeu
}

// Manifest : manifest.json, dernier fichier de l'archive.
type Manifest struct {
	Format   int          `json:"format"`
	Created  time.Time    `json:"created"`
	KeyCheck string       `json:"keyCheck"`
	Storage  string       `json:"storage"` // local : images dans l'archive ; r2 : dans le seau
	BlobsIn  int          `json:"blobsIn"` // objets cités présents dans l'archive
	Counts   ExportCounts `json:"counts"`
	Files    []ExportFile `json:"files"`
}

// KeyCheck : contrôle de la clé du jeu (ne la révèle pas).
func KeyCheck(key []byte) string {
	m := hmac.New(sha256.New, key)
	m.Write([]byte("isis-tcg export : clé du jeu v1"))
	return hex.EncodeToString(m.Sum(nil))
}

func countState(st *state) ExportCounts {
	c := ExportCounts{Players: len(st.Players), Cards: len(st.Cards), Waves: len(st.Waves), Blobs: len(blobNames(st))}
	for _, card := range st.Cards {
		if card.Status == StatusPrinted {
			c.Printed++
		}
	}
	for _, p := range st.Players {
		if p.MailKey != "" {
			c.MailLinked++
		}
		if p.Recover != "" {
			c.Codes++
		}
		for _, serials := range p.Owned {
			c.Copies += len(serials)
			for _, s := range serials {
				if s > 0 {
					c.Numbered++
				}
			}
		}
		for _, n := range p.Replicas {
			c.Replicas += n
		}
	}
	return c
}

// blobNames : objets du stockage cités par le jeu (photos et vignettes encore gardées, vidéos,
// musiques).
func blobNames(st *state) map[string]bool {
	out := map[string]bool{}
	add := func(n string) {
		if NameRE.MatchString(n) {
			out[n] = true
		}
	}
	for _, c := range st.Cards {
		if !c.Purged {
			add(c.Img)
			add(c.Thumb)
			add(c.Video)
		}
	}
	for _, t := range st.Tracks {
		add(t.File)
	}
	return out
}

var backupNameRE = regexp.MustCompile(`^tcg-\d{4}-\d{2}-\d{2}\.json$`)

// exportPath : chemin accepté dans l'archive (rien d'autre n'est lu ni écrit).
func exportPath(p string) bool {
	switch {
	case p == "tcg.json" || p == "manifest.json":
		return true
	case strings.HasPrefix(p, "tcg-backups/"):
		return backupNameRE.MatchString(strings.TrimPrefix(p, "tcg-backups/"))
	case strings.HasPrefix(p, "tcg-img/"):
		rest := strings.TrimPrefix(p, "tcg-img/")
		dir, name, ok := strings.Cut(rest, "/")
		return ok && NameRE.MatchString(name) && dir == name[:2]
	}
	return false
}

// Export écrit l'archive du jeu rangé dans `dir` (DATA_DIR). `storage` : « local » ou « r2 ».
func Export(dir string, key []byte, storage string, w io.Writer, now time.Time) (Manifest, error) {
	return exportWith(dir, key, storage, w, now, nil)
}

// ExportTo : l'archive du jeu en cours, pour l'administration (téléchargement). tcg.json est
// d'abord écrit (Flush). Les images rangées ailleurs que dans le dossier (R2) sont ajoutées à
// l'archive : elle se suffit à elle-même, et s'importe telle quelle sur un poste de développement.
func (g *Game) ExportTo(w io.Writer, now time.Time) (Manifest, error) {
	if err := g.Flush(); err != nil {
		return Manifest{}, err
	}
	storage := "local"
	var fetch func(string) ([]byte, error)
	if g.Blobs != nil {
		storage, fetch = g.Blobs.Kind(), g.Blobs.Get
	}
	return exportWith(filepath.Dir(g.path), g.key, storage, w, now, fetch)
}

// exportWith : Export ; `fetch` (facultatif) va chercher les images citées qui ne sont pas dans le
// dossier (stockage R2). Une image introuvable est laissée de côté (BlobsIn le dit).
func exportWith(dir string, key []byte, storage string, w io.Writer, now time.Time, fetch func(string) ([]byte, error)) (Manifest, error) {
	m := Manifest{Format: exportFormat, Created: now.UTC(), KeyCheck: KeyCheck(key), Storage: storage, Files: []ExportFile{}}
	raw, err := os.ReadFile(filepath.Join(dir, "tcg.json"))
	if err != nil {
		return m, fmt.Errorf("tcg.json : %w", err)
	}
	st := &state{}
	if err := json.Unmarshal(raw, st); err != nil {
		return m, fmt.Errorf("tcg.json illisible : %w", err)
	}
	m.Counts = countState(st)
	cited := blobNames(st)

	gz := gzip.NewWriter(w)
	tw := tar.NewWriter(gz)
	add := func(name string, r io.Reader, size int64, mod time.Time) error {
		if err := tw.WriteHeader(&tar.Header{Name: name, Mode: 0o600, Size: size, ModTime: mod.UTC(), Typeflag: tar.TypeReg, Format: tar.FormatPAX}); err != nil {
			return err
		}
		h := sha256.New()
		n, err := io.Copy(io.MultiWriter(tw, h), r)
		if err != nil {
			return err
		}
		if n != size {
			return fmt.Errorf("%s a changé pendant l'export", name)
		}
		m.Files = append(m.Files, ExportFile{Path: name, Size: n, SHA256: hex.EncodeToString(h.Sum(nil))})
		return nil
	}
	addFile := func(name, path string) error {
		f, err := os.Open(path)
		if err != nil {
			return err
		}
		defer f.Close()
		fi, err := f.Stat()
		if err != nil {
			return err
		}
		return add(name, f, fi.Size(), fi.ModTime())
	}

	if err := add("tcg.json", bytes.NewReader(raw), int64(len(raw)), now); err != nil {
		return m, err
	}
	backups, _ := os.ReadDir(backupDir(dir))
	for _, e := range backups {
		if e.Type().IsRegular() && backupNameRE.MatchString(e.Name()) {
			if err := addFile("tcg-backups/"+e.Name(), filepath.Join(backupDir(dir), e.Name())); err != nil {
				return m, err
			}
		}
	}
	imgDir := filepath.Join(dir, "tcg-img")
	var imgs []string
	filepath.WalkDir(imgDir, func(path string, d os.DirEntry, err error) error {
		if err == nil && d.Type().IsRegular() {
			if rel, err := filepath.Rel(imgDir, path); err == nil && exportPath("tcg-img/"+filepath.ToSlash(rel)) {
				imgs = append(imgs, filepath.ToSlash(rel))
			}
		}
		return nil
	})
	sort.Strings(imgs)
	for _, rel := range imgs {
		if err := addFile("tcg-img/"+rel, filepath.Join(imgDir, filepath.FromSlash(rel))); err != nil {
			return m, err
		}
		if cited[filepath.Base(rel)] {
			m.BlobsIn++
			delete(cited, filepath.Base(rel))
		}
	}
	if fetch != nil { // images restantes : dans le stockage (R2), copiées dans l'archive
		names := make([]string, 0, len(cited))
		for n := range cited {
			names = append(names, n)
		}
		sort.Strings(names)
		for _, n := range names {
			data, err := fetch(n)
			if err != nil {
				continue
			}
			if err := add("tcg-img/"+n[:2]+"/"+n, bytes.NewReader(data), int64(len(data)), now); err != nil {
				return m, err
			}
			m.BlobsIn++
		}
	}

	man, _ := json.MarshalIndent(m, "", "  ")
	if err := tw.WriteHeader(&tar.Header{Name: "manifest.json", Mode: 0o600, Size: int64(len(man)), ModTime: now.UTC(), Typeflag: tar.TypeReg, Format: tar.FormatPAX}); err != nil {
		return m, err
	}
	if _, err := tw.Write(man); err != nil {
		return m, err
	}
	if err := tw.Close(); err != nil {
		return m, err
	}
	return m, gz.Close()
}

// readExport relit une archive : chemins permis, chaque fichier haché, manifeste en dernier, tout
// comparé au manifeste, jeu recompté. `sink` reçoit chaque fichier (sauf le manifeste) pendant la
// lecture ; rien n'est sûr avant le retour sans erreur. `key` : clé du jeu à contrôler (nil : non
// contrôlée).
func readExport(r io.Reader, key []byte, sink func(path string, data io.Reader) error) (Manifest, error) {
	var m Manifest
	gz, err := gzip.NewReader(r)
	if err != nil {
		return m, fmt.Errorf("archive illisible : %w", err)
	}
	tr := tar.NewReader(gz)
	seen := map[string]ExportFile{}
	var game []byte // tcg.json
	var manifest []byte
	names := map[string]bool{} // objets du stockage présents
	for {
		hd, err := tr.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return m, fmt.Errorf("archive abîmée : %w", err)
		}
		if manifest != nil {
			return m, errors.New("archive abîmée : un fichier après manifest.json")
		}
		if hd.Typeflag != tar.TypeReg || !exportPath(hd.Name) {
			return m, fmt.Errorf("fichier inattendu dans l'archive : %q", hd.Name)
		}
		if _, dup := seen[hd.Name]; dup {
			return m, fmt.Errorf("fichier en double dans l'archive : %s", hd.Name)
		}
		if hd.Name == "manifest.json" {
			if manifest, err = io.ReadAll(io.LimitReader(tr, 16<<20)); err != nil {
				return m, err
			}
			continue
		}
		h := sha256.New()
		var src io.Reader = io.TeeReader(tr, h)
		var buf bytes.Buffer
		if hd.Name == "tcg.json" {
			src = io.TeeReader(src, &buf)
		}
		cw := &countWriter{}
		src = io.TeeReader(src, cw)
		if sink != nil {
			if err := sink(hd.Name, src); err != nil {
				return m, err
			}
		}
		if _, err := io.Copy(io.Discard, src); err != nil { // le reste, si sink n'a pas tout lu
			return m, fmt.Errorf("archive abîmée : %w", err)
		}
		seen[hd.Name] = ExportFile{Path: hd.Name, Size: cw.n, SHA256: hex.EncodeToString(h.Sum(nil))}
		if hd.Name == "tcg.json" {
			game = buf.Bytes()
		}
		if strings.HasPrefix(hd.Name, "tcg-img/") {
			names[filepath.Base(hd.Name)] = true
		}
	}
	if manifest == nil {
		return m, errors.New("archive incomplète : pas de manifest.json (export interrompu ?)")
	}
	if err := json.Unmarshal(manifest, &m); err != nil {
		return m, fmt.Errorf("manifest.json illisible : %w", err)
	}
	if m.Format != exportFormat {
		return m, fmt.Errorf("format d'export %d inconnu", m.Format)
	}
	if key != nil && !hmac.Equal([]byte(m.KeyCheck), []byte(KeyCheck(key))) {
		return m, errors.New("cette clé n'est pas celle du jeu exporté : les comptes seraient introuvables (TCG_KEY ?)")
	}
	if len(m.Files) != len(seen) {
		return m, fmt.Errorf("%d fichiers annoncés, %d dans l'archive", len(m.Files), len(seen))
	}
	for _, f := range m.Files {
		got, ok := seen[f.Path]
		if !ok {
			return m, fmt.Errorf("fichier annoncé absent : %s", f.Path)
		}
		if got != f {
			return m, fmt.Errorf("%s ne correspond pas au manifeste (taille ou empreinte)", f.Path)
		}
	}
	if game == nil {
		return m, errors.New("archive sans tcg.json")
	}
	st := &state{}
	if err := json.Unmarshal(game, st); err != nil {
		return m, fmt.Errorf("tcg.json illisible : %w", err)
	}
	if got := countState(st); got != m.Counts {
		return m, fmt.Errorf("le jeu ne correspond pas au manifeste : %+v au lieu de %+v", got, m.Counts)
	}
	in := 0
	for n := range blobNames(st) {
		if names[n] {
			in++
		}
	}
	if in != m.BlobsIn {
		return m, fmt.Errorf("%d images du jeu dans l'archive, %d annoncées", in, m.BlobsIn)
	}
	return m, nil
}

type countWriter struct{ n int64 }

func (c *countWriter) Write(p []byte) (int, error) { c.n += int64(len(p)); return len(p), nil }

// VerifyExport relit l'archive sans rien écrire (tcg-verify).
func VerifyExport(r io.Reader, key []byte) (Manifest, error) { return readExport(r, key, nil) }

// Import range l'archive dans `dir`, qui ne doit pas encore avoir de jeu (rien n'est jamais
// écrasé). Tout est d'abord écrit à part, puis mis en place seulement si l'archive est conforme et
// la clé du jeu la bonne. tcg.json est mis en place en dernier.
func Import(r io.Reader, dir string, key []byte) (Manifest, error) {
	if len(key) != 32 {
		return Manifest{}, errors.New("clé du jeu : 32 octets attendus (TCG_KEY)")
	}
	if _, err := os.Stat(filepath.Join(dir, "tcg.json")); err == nil {
		return Manifest{}, errors.New("ce dossier a déjà un jeu (tcg.json) : l'import n'écrase jamais rien")
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return Manifest{}, err
	}
	rnd := make([]byte, 6)
	rand.Read(rnd)
	tmp := filepath.Join(dir, ".import-"+hex.EncodeToString(rnd))
	defer os.RemoveAll(tmp)
	var paths []string
	m, err := readExport(r, key, func(p string, data io.Reader) error {
		dst := filepath.Join(tmp, filepath.FromSlash(p))
		if err := os.MkdirAll(filepath.Dir(dst), 0o700); err != nil {
			return err
		}
		f, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
		if err != nil {
			return err
		}
		if _, err := io.Copy(f, data); err != nil {
			f.Close()
			return err
		}
		paths = append(paths, p)
		return f.Close()
	})
	if err != nil {
		return m, err
	}
	// tcg.json en dernier : tant qu'il n'est pas là, le dossier n'a pas de jeu.
	ordered := make([]string, 0, len(paths))
	for _, p := range paths {
		if p != "tcg.json" {
			ordered = append(ordered, p)
		}
	}
	ordered = append(ordered, "tcg.json")
	var moved []string
	undo := func(err error) (Manifest, error) {
		for _, d := range moved {
			os.Remove(d)
		}
		return m, err
	}
	for _, p := range ordered {
		dst := filepath.Join(dir, filepath.FromSlash(p))
		if _, err := os.Stat(dst); err == nil {
			return undo(fmt.Errorf("%s existe déjà : import arrêté, rien n'est écrasé", p))
		}
		if err := os.MkdirAll(filepath.Dir(dst), 0o700); err != nil {
			return undo(err)
		}
		if err := os.Rename(filepath.Join(tmp, filepath.FromSlash(p)), dst); err != nil {
			return undo(err)
		}
		moved = append(moved, dst)
	}
	return m, nil
}
