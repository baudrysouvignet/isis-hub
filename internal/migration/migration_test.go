package migration

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

var (
	pepper = strings.Repeat("p", 40)
	other  = strings.Repeat("q", 40)
	backup = "vault3/ab/ab" + strings.Repeat("0", 62) + ".json"
	now    = time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)
)

func write(t *testing.T, dir, rel, body string) {
	t.Helper()
	p := filepath.Join(dir, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
}

// oldHub : un dossier de données comme celui de la prod, avec ce qui ne doit jamais partir.
func oldHub(t *testing.T) string {
	dir := t.TempDir()
	write(t, dir, "feedback.json", `{"items":[1]}`)
	write(t, dir, "classes.json", `{"FIE4":{}}`)
	write(t, dir, "stats.json", `{"days":{}}`)
	write(t, dir, "stages-log.jsonl", "{}\n{}\n")
	write(t, dir, backup, `{"auth":"chiffré"}`)
	write(t, dir, "vault3/ab/.tmp-123", "écriture en cours")
	write(t, dir, "vault-account.key", "SECRET DE DEV")
	write(t, dir, "tcg.json", `{"cards":[]}`)
	write(t, dir, "tcg-backups/old.json", `{}`)
	write(t, dir, "inconnu.txt", "?")
	return dir
}

func archive(t *testing.T, dir, pep string) []byte {
	t.Helper()
	var buf bytes.Buffer
	if _, err := Export(&buf, dir, pep, now); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// entries : le contenu d'une archive, dans l'ordre.
func entries(t *testing.T, raw []byte) (names []string, bodies map[string][]byte) {
	t.Helper()
	plain, err := unseal(raw, pepper)
	if err != nil {
		t.Fatal(err)
	}
	gz, err := gzip.NewReader(bytes.NewReader(plain))
	if err != nil {
		t.Fatal(err)
	}
	tr := tar.NewReader(gz)
	bodies = map[string][]byte{}
	for {
		hd, err := tr.Next()
		if err == io.EOF {
			return
		}
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(tr)
		names = append(names, hd.Name)
		bodies[hd.Name] = b
	}
}

// rebuild : une archive écrite à la main (pour les archives piégées), chiffrée avec le bon poivre :
// les contrôles du contenu tiennent même si quelqu'un avait le poivre.
type item struct {
	name string
	body []byte
	typ  byte
	link string
}

func rebuild(t *testing.T, items []item) []byte {
	t.Helper()
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	for _, it := range items {
		typ := it.typ
		if typ == 0 {
			typ = tar.TypeReg
		}
		hd := &tar.Header{Name: it.name, Mode: 0o600, Size: int64(len(it.body)), Typeflag: typ, Linkname: it.link}
		if typ != tar.TypeReg {
			hd.Size = 0
		}
		if err := tw.WriteHeader(hd); err != nil {
			t.Fatal(err)
		}
		tw.Write(it.body)
	}
	tw.Close()
	gz.Close()
	return seal(buf.Bytes(), pepper)
}

func itemsOf(t *testing.T, raw []byte) []item {
	names, bodies := entries(t, raw)
	var out []item
	for _, n := range names {
		out = append(out, item{name: n, body: bodies[n]})
	}
	return out
}

func manifestOf(t *testing.T, raw []byte) Manifest {
	_, bodies := entries(t, raw)
	var m Manifest
	if err := json.Unmarshal(bodies[manifestName], &m); err != nil {
		t.Fatal(err)
	}
	return m
}

func withManifest(t *testing.T, items []item, m Manifest) []item {
	raw, _ := json.Marshal(m)
	out := append([]item{}, items...)
	out[0] = item{name: manifestName, body: raw}
	return out
}

func TestOffByDefault(t *testing.T) {
	t.Setenv("MIGRATION", "")
	if Enabled(pepper) {
		t.Fatal("allumé sans MIGRATION=1")
	}
	t.Setenv("MIGRATION", "0")
	if Enabled(pepper) {
		t.Fatal("allumé avec MIGRATION=0")
	}
	t.Setenv("MIGRATION", "1")
	if Enabled("") || Enabled(strings.Repeat("p", 31)) {
		t.Fatal("allumé sans vrai poivre")
	}
	if !Enabled(pepper) {
		t.Fatal("MIGRATION=1 et poivre : allumé")
	}
	// Éteint, Mount ne branche rien.
	t.Setenv("MIGRATION", "0")
	mux := http.NewServeMux()
	Mount(mux, Config{Dir: t.TempDir(), Pepper: pepper, IsAdmin: func(*http.Request) bool { return true }})
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("GET", "/api/migration/status", nil))
	if w.Code != http.StatusNotFound {
		t.Fatalf("éteint : %d", w.Code)
	}
}

func TestExportWhitelist(t *testing.T) {
	dir := oldHub(t)
	raw := archive(t, dir, pepper)
	names, bodies := entries(t, raw)
	want := []string{manifestName, "classes.json", "feedback.json", "stages-log.jsonl", "stats.json", backup}
	if strings.Join(names, " ") != strings.Join(want, " ") {
		t.Fatalf("archive : %v\nattendu : %v", names, want)
	}
	for _, n := range names {
		if strings.Contains(string(bodies[n]), "SECRET") || strings.Contains(n, "tcg") {
			t.Fatalf("%s ne doit jamais partir", n)
		}
	}
	if bytes.Contains(raw, []byte("items")) || bytes.Contains(raw, []byte("feedback.json")) || bytes.Contains(raw, []byte(pepper)) || bytes.HasPrefix(raw, []byte{0x1f, 0x8b}) {
		t.Fatal("l'archive se lit sans le poivre")
	}
	m := manifestOf(t, raw)
	if m.PepperCheck == "" || strings.Contains(string(bodies[manifestName]), pepper) {
		t.Fatal("le manifeste prouve le poivre sans le contenir")
	}
	sum := sha256.Sum256(bodies["feedback.json"])
	if m.Files[1].Path != "feedback.json" || m.Files[1].SHA256 != hex.EncodeToString(sum[:]) {
		t.Fatalf("empreinte : %+v", m.Files[1])
	}
}

func TestExportRefusesUnexpectedBackup(t *testing.T) {
	for _, bad := range []string{"vault3/ab/notes.txt", "vault3/zz/ab" + strings.Repeat("0", 62) + ".json", "vault3/x.json"} {
		dir := oldHub(t)
		write(t, dir, bad, "?")
		if _, err := Export(io.Discard, dir, pepper, now); err == nil || !strings.Contains(err.Error(), "inattendu") {
			t.Errorf("%s : %v", bad, err)
		}
	}
	dir := oldHub(t)
	os.Symlink("/etc/passwd", filepath.Join(dir, "vault3", "ab", "ab"+strings.Repeat("1", 62)+".json"))
	if _, err := Export(io.Discard, dir, pepper, now); err == nil {
		t.Error("lien symbolique exporté")
	}
	dir = oldHub(t)
	os.Remove(filepath.Join(dir, "grades.json"))
	os.Symlink("/etc/passwd", filepath.Join(dir, "grades.json"))
	if _, err := Export(io.Discard, dir, pepper, now); err == nil {
		t.Error("lien symbolique exporté")
	}
}

// Export, Stage, Start : les fichiers arrivent tels quels, rien d'autre.
func TestRoundTrip(t *testing.T) {
	t.Setenv("MIGRATION", "1")
	src := oldHub(t)
	raw := archive(t, src, pepper)
	dst := t.TempDir()
	os.MkdirAll(filepath.Join(dst, vaultDir), 0o700) // un Hub neuf a déjà son dossier vide
	write(t, dst, "stats.json", `{"neuf":1}`)        // et ses compteurs du jour
	m, err := Stage(bytes.NewReader(raw), dst, pepper)
	if err != nil {
		t.Fatal(err)
	}
	if len(m.Files) != 5 {
		t.Fatalf("%d fichiers", len(m.Files))
	}
	// Rien n'est en place avant le redémarrage.
	if _, err := os.Stat(filepath.Join(dst, "feedback.json")); err == nil {
		t.Fatal("installé avant le redémarrage")
	}
	if err := Start(dst, pepper); err != nil {
		t.Fatal(err)
	}
	for _, e := range m.Files {
		a, _ := os.ReadFile(filepath.Join(src, filepath.FromSlash(e.Path)))
		b, err := os.ReadFile(filepath.Join(dst, filepath.FromSlash(e.Path)))
		if err != nil || !bytes.Equal(a, b) {
			t.Errorf("%s : différent après import (%v)", e.Path, err)
		}
	}
	for _, gone := range []string{pendingDir, "vault-account.key", "tcg.json", "tcg-backups", "inconnu.txt"} {
		if _, err := os.Stat(filepath.Join(dst, gone)); err == nil {
			t.Errorf("%s ne devrait pas exister", gone)
		}
	}
	leftovers, _ := filepath.Glob(filepath.Join(dst, ".migration-*"))
	if len(leftovers) != 0 {
		t.Errorf("restes : %v", leftovers)
	}
	// Un second démarrage ne fait rien.
	if err := Start(dst, pepper); err != nil {
		t.Fatal(err)
	}
}

// Un Hub qui a déjà des données : l'import les remplace TOUTES. Ce qui n'est pas dans l'archive
// (fichiers de la liste, sauvegardes) est effacé ; le reste du dossier n'est pas touché.
func TestImportReplacesEverything(t *testing.T) {
	t.Setenv("MIGRATION", "1")
	src := oldHub(t)
	raw := archive(t, src, pepper)
	dst := t.TempDir()
	write(t, dst, "feedback.json", `{"items":["ancien"]}`)
	write(t, dst, "content.json", `{"links":["ancien"]}`)
	write(t, dst, "salaires.json", `{"ancien":1}`)
	other := "vault3/cd/cd" + strings.Repeat("1", 62) + ".json"
	write(t, dst, other, "ancienne sauvegarde")
	write(t, dst, "vault-account.key", "clé du serveur")
	if !HasData(dst) {
		t.Fatal("données présentes")
	}
	// Stage ne touche à rien : tout reste jusqu'au redémarrage.
	if _, err := Stage(bytes.NewReader(raw), dst, pepper); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(filepath.Join(dst, "content.json")); !strings.Contains(string(b), "ancien") {
		t.Fatal("données touchées avant le redémarrage")
	}
	if err := Start(dst, pepper); err != nil {
		t.Fatal(err)
	}
	for _, f := range []string{"feedback.json", "classes.json", "stats.json", "stages-log.jsonl", backup} {
		a, _ := os.ReadFile(filepath.Join(src, filepath.FromSlash(f)))
		b, err := os.ReadFile(filepath.Join(dst, filepath.FromSlash(f)))
		if err != nil || !bytes.Equal(a, b) {
			t.Errorf("%s : pas celui de l'archive", f)
		}
	}
	for _, gone := range []string{"content.json", "salaires.json", other} {
		if _, err := os.Stat(filepath.Join(dst, filepath.FromSlash(gone))); err == nil {
			t.Errorf("%s : absent de l'archive, il devait être effacé", gone)
		}
	}
	if b, _ := os.ReadFile(filepath.Join(dst, "vault-account.key")); string(b) != "clé du serveur" {
		t.Error("un fichier hors de la liste a été touché")
	}
	// Archive sans aucune sauvegarde : celles du Hub sont effacées.
	empty := t.TempDir()
	write(t, empty, "content.json", "{}")
	if _, err := Stage(bytes.NewReader(archive(t, empty, pepper)), dst, pepper); err != nil {
		t.Fatal(err)
	}
	if err := Start(dst, pepper); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dst, filepath.FromSlash(backup))); err == nil {
		t.Error("sauvegarde gardée alors que l'archive n'en a aucune")
	}
	if _, err := os.Stat(filepath.Join(dst, "feedback.json")); err == nil {
		t.Error("feedback.json gardé alors que l'archive n'en a pas")
	}
}

func TestStageRefuses(t *testing.T) {
	src := oldHub(t)
	raw := archive(t, src, pepper)
	good := itemsOf(t, raw)
	m := manifestOf(t, raw)

	tampered := append([]item{}, good...)
	tampered[2] = item{name: good[2].name, body: []byte(`{"items":[2]}`)} // feedback.json, même taille
	extraM := m
	extraM.Files = append(append([]Entry{}, m.Files...), Entry{Path: "salaires.json", Size: 1, SHA256: strings.Repeat("0", 64)})
	lyingM := m
	lyingM.Files = append([]Entry{}, m.Files...)
	lyingM.Files[0].Path = "../classes.json"

	var plain bytes.Buffer
	pack(&plain, src, pepper, now)
	flipped := append([]byte{}, raw...)
	flipped[len(flipped)-40] ^= 1
	header := append([]byte{}, raw...)
	header[len(sealMagic)+33] ^= 1 // nonce
	cases := map[string][]byte{
		"pas une archive":       []byte("PK\x03\x04 un zip"),
		"tar.gz en clair":       plain.Bytes(),
		"un octet modifié":      flipped,
		"en-tête modifié":       header,
		"pas du gzip":           seal([]byte("PK\x03\x04 un zip"), pepper),
		"vide":                  rebuild(t, nil),
		"manifeste pas en tête": rebuild(t, append(append([]item{}, good[1:]...), good[0])),
		"fichier modifié":       rebuild(t, tampered),
		"fichier en trop":       rebuild(t, append(append([]item{}, good...), item{name: "content.json", body: []byte("{}")})),
		"fichier manquant":      rebuild(t, good[:len(good)-1]),
		"manifeste en trop":     rebuild(t, withManifest(t, good, extraM)),
		"chemin du manifeste":   rebuild(t, withManifest(t, good, lyingM)),
		"remontée de dossier":   rebuild(t, append(append([]item{}, good...), item{name: "../evil.json", body: []byte("x")})),
		"chemin absolu":         rebuild(t, append(append([]item{}, good...), item{name: "/etc/cron.d/x", body: []byte("x")})),
		"lien symbolique":       rebuild(t, append(append([]item{}, good[:2]...), item{name: "content.json", typ: tar.TypeSymlink, link: "/etc/passwd"})),
		"clé de développement":  rebuild(t, append(append([]item{}, good...), item{name: "vault-account.key", body: []byte("x")})),
		"en double":             rebuild(t, append(append([]item{}, good...), good[2])),
		"archive tronquée":      raw[:len(raw)/2],
		"poivre d'un autre Hub": archive(t, src, other),
	}
	for name, body := range cases {
		dst := t.TempDir()
		if _, err := Stage(bytes.NewReader(body), dst, pepper); err == nil {
			t.Errorf("%s : accepté", name)
		}
		left, _ := os.ReadDir(dst)
		if len(left) != 0 {
			t.Errorf("%s : restes %v", name, left)
		}
	}
	if _, err := os.Stat(filepath.Join(filepath.Dir(t.TempDir()), "evil.json")); err == nil {
		t.Fatal("écrit hors du dossier")
	}
	// Archive refusée sur un Hub qui a des données : elles ne sont pas touchées.
	dst := t.TempDir()
	write(t, dst, "content.json", "à garder")
	if _, err := Stage(bytes.NewReader(cases["fichier modifié"]), dst, pepper); err == nil {
		t.Fatal("archive modifiée acceptée")
	}
	if b, _ := os.ReadFile(filepath.Join(dst, "content.json")); string(b) != "à garder" {
		t.Fatal("données touchées par une archive refusée")
	}
}

func TestStageCaps(t *testing.T) {
	// Bombe : un fichier annoncé plus gros que le plafond.
	big := rebuild(t, []item{{name: manifestName, body: []byte(`{"format":"isis-hub-migration/1","files":[{"path":"feedback.json"}]}`)}})
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	man := []byte(`{"format":"isis-hub-migration/1","files":[{"path":"feedback.json","size":1}]}`)
	tw.WriteHeader(&tar.Header{Name: manifestName, Mode: 0o600, Size: int64(len(man))})
	tw.Write(man)
	tw.WriteHeader(&tar.Header{Name: "feedback.json", Mode: 0o600, Size: maxFile + 1})
	zero := make([]byte, 1<<20)
	for i := 0; i <= maxFile>>20; i++ {
		tw.Write(zero)
	}
	tw.Close()
	gz.Close()
	for name, body := range map[string][]byte{"sans fichier": big, "trop gros": seal(buf.Bytes(), pepper)} {
		dst := t.TempDir()
		if _, err := Stage(bytes.NewReader(body), dst, pepper); err == nil {
			t.Errorf("%s : accepté", name)
		}
	}
}

func TestStartGuards(t *testing.T) {
	src := oldHub(t)
	raw := archive(t, src, pepper)
	staged := func() string {
		dst := t.TempDir()
		if _, err := Stage(bytes.NewReader(raw), dst, pepper); err != nil {
			t.Fatal(err)
		}
		return dst
	}
	// Éteint : rien n'est installé.
	t.Setenv("MIGRATION", "0")
	dst := staged()
	if err := Start(dst, pepper); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dst, "feedback.json")); err == nil {
		t.Fatal("installé avec MIGRATION=0")
	}
	t.Setenv("MIGRATION", "1")
	// Autre poivre au redémarrage : refus, rien d'installé.
	if err := Start(dst, other); err == nil {
		t.Fatal("autre poivre accepté")
	}
	// Fichier modifié pendant l'attente : refus.
	write(t, dst, pendingDir+"/feedback.json", `{"items":[9]}`)
	if err := Start(dst, pepper); err == nil || !strings.Contains(err.Error(), "ne correspond pas") {
		t.Fatalf("fichier modifié : %v", err)
	}
	// Refus au redémarrage : les données du Hub ne sont pas touchées.
	dst = staged()
	write(t, dst, "content.json", "à garder")
	write(t, dst, pendingDir+"/classes.json", `{"modifié":1}`)
	if err := Start(dst, pepper); err == nil {
		t.Fatal("import modifié installé")
	}
	if b, _ := os.ReadFile(filepath.Join(dst, "content.json")); string(b) != "à garder" {
		t.Fatal("données touchées par un import refusé")
	}
	// Coupure au milieu de l'installation : la reprise termine.
	dst = staged()
	os.WriteFile(filepath.Join(dst, pendingDir, applyingMark), nil, 0o600)
	os.Rename(filepath.Join(dst, pendingDir, "feedback.json"), filepath.Join(dst, "feedback.json"))
	if err := Start(dst, pepper); err != nil {
		t.Fatal(err)
	}
	for _, f := range []string{"feedback.json", "classes.json", backup} {
		if _, err := os.Stat(filepath.Join(dst, filepath.FromSlash(f))); err != nil {
			t.Errorf("reprise : %s manque", f)
		}
	}
}

// Les routes : administrateur seulement, POST du site avec l'en-tête, une fois chacune.
func TestRoutes(t *testing.T) {
	t.Setenv("MIGRATION", "1")
	restarted := make(chan struct{}, 1)
	Restart = func() { restarted <- struct{}{} }
	t.Cleanup(func() { Restart = func() { os.Exit(3) } })
	admin := false
	mount := func(dir string) http.Handler {
		mux := http.NewServeMux()
		Mount(mux, Config{Dir: dir, Pepper: pepper, IsAdmin: func(*http.Request) bool { return admin }, AllowedOrigins: []string{"https://hub.test"}})
		return mux
	}
	req := func(h http.Handler, method, path string, body []byte, hdr ...string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, "https://hub.test"+path, bytes.NewReader(body))
		for i := 0; i+1 < len(hdr); i += 2 {
			r.Header.Set(hdr[i], hdr[i+1])
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	site := []string{"Origin", "https://hub.test", "X-Hub-Admin", "1"}
	old := mount(oldHub(t))

	if w := req(old, "GET", "/api/migration/status", nil); w.Code != http.StatusUnauthorized {
		t.Fatalf("sans session : %d", w.Code)
	}
	if w := req(old, "POST", "/api/migration/export", nil, site...); w.Code != http.StatusUnauthorized {
		t.Fatalf("export sans session : %d", w.Code)
	}
	admin = true
	if w := req(old, "GET", "/api/migration/export", nil, site...); w.Code != http.StatusMethodNotAllowed {
		t.Fatalf("export en GET : %d", w.Code)
	}
	if w := req(old, "POST", "/api/migration/export", nil, "Origin", "https://hub.test"); w.Code != http.StatusForbidden {
		t.Fatalf("sans en-tête : %d", w.Code)
	}
	if w := req(old, "POST", "/api/migration/export", nil, "Origin", "https://evil.test", "X-Hub-Admin", "1"); w.Code != http.StatusForbidden {
		t.Fatalf("autre site : %d", w.Code)
	}
	w := req(old, "POST", "/api/migration/export", nil, site...)
	if w.Code != 200 || w.Header().Get("Cache-Control") != "no-store" || !strings.HasPrefix(w.Header().Get("Content-Disposition"), "attachment;") {
		t.Fatalf("export : %d %v", w.Code, w.Header())
	}
	raw := w.Body.Bytes()
	if w := req(old, "POST", "/api/migration/export", nil, site...); w.Code != http.StatusConflict {
		t.Fatalf("second export : %d", w.Code)
	}
	if w := req(old, "POST", "/api/migration/import", []byte("pas une archive"), append(site, "Content-Type", "application/octet-stream")...); w.Code != http.StatusBadRequest {
		t.Fatalf("archive illisible : %d %s", w.Code, w.Body)
	}

	dir := t.TempDir()
	neuf := mount(dir)
	if w := req(neuf, "POST", "/api/migration/import", raw, site...); w.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("sans type : %d", w.Code)
	}
	admin = false
	if w := req(neuf, "POST", "/api/migration/import", raw, append(site, "Content-Type", "application/octet-stream")...); w.Code != http.StatusUnauthorized {
		t.Fatalf("import sans session : %d", w.Code)
	}
	admin = true
	if w := req(neuf, "POST", "/api/migration/import", raw, append(site, "Content-Type", "application/octet-stream")...); w.Code != 200 {
		t.Fatalf("import : %d %s", w.Code, w.Body)
	}
	select {
	case <-restarted:
	case <-time.After(3 * time.Second):
		t.Fatal("pas de redémarrage après l'import")
	}
	if w := req(neuf, "POST", "/api/migration/import", raw, append(site, "Content-Type", "application/octet-stream")...); w.Code != http.StatusConflict {
		t.Fatalf("second import : %d", w.Code)
	}
}
