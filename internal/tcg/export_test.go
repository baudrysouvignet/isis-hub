package tcg

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

var (
	imgA = strings.Repeat("a", 40) + ".webp" // photo des cartes de propose()
	imgB = strings.Repeat("b", 40) + ".webp" // vignette
)

// exportGame : un jeu en cours écrit sur le disque, avec ses sauvegardes et ses images en local.
// a est relié à une adresse, b a un code de récupération.
func exportGame(t *testing.T) (g *Game, clk *clock, dir string, ps []string, code string) {
	t.Helper()
	g, clk, ps = liveGame(t)
	dir = filepath.Dir(g.path)
	a, b := ps[0], ps[1]
	g.OpenBooster(a)
	g.OpenBooster(b)
	if err := g.LinkMail(a, "alice.a@etud.univ-jfc.fr"); err != nil {
		t.Fatal(err)
	}
	code, err := g.NewRecovery(b, "b")
	if err != nil {
		t.Fatal(err)
	}
	g.dirty = true
	if err := g.Flush(); err != nil {
		t.Fatal(err)
	}
	for name, data := range map[string]string{"aa/" + imgA: "photo", "bb/" + imgB: "vignette", "notes.txt": "pas une image du jeu"} {
		p := filepath.Join(dir, "tcg-img", filepath.FromSlash(name))
		os.MkdirAll(filepath.Dir(p), 0o700)
		if err := os.WriteFile(p, []byte(data), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	return g, clk, dir, ps, code
}

func exportOf(t *testing.T, g *Game, dir string) ([]byte, Manifest) {
	t.Helper()
	var buf bytes.Buffer
	m, err := Export(dir, g.key, "local", &buf, g.now())
	if err != nil {
		t.Fatal(err)
	}
	return buf.Bytes(), m
}

// Export puis import sur un autre « serveur » avec la même clé du jeu : mêmes comptes, mêmes
// collections, mêmes images, et le code de récupération sert là-bas.
func TestExportImportKeepsAccounts(t *testing.T) {
	g, clk, dir, ps, code := exportGame(t)
	a, b := ps[0], ps[1]
	arch, m := exportOf(t, g, dir)
	c := m.Counts
	if c.Players != 2 || c.MailLinked != 1 || c.Codes != 1 || c.Copies == 0 || c.Printed == 0 || c.Blobs != 2 || m.BlobsIn != 2 {
		t.Fatalf("manifeste : %+v, images %d", c, m.BlobsIn)
	}
	paths := map[string]bool{}
	for _, f := range m.Files {
		paths[f.Path] = true
	}
	if !paths["tcg.json"] || !paths["tcg-img/aa/"+imgA] || paths["tcg-img/notes.txt"] || len(m.Files) < 4 {
		t.Fatalf("fichiers : %v", paths)
	}

	// La clé du jeu n'est pas dans l'archive, ni le poivre, ni le code.
	plain := untar(t, arch)
	for _, secret := range []string{hex.EncodeToString(g.key), string(g.key), "poivre-de-test", code, NormalizeRecovery(code)} {
		if bytes.Contains(plain, []byte(secret)) {
			t.Fatalf("secret dans l'archive : %q", secret)
		}
	}
	if k, _ := GameKey(t.TempDir(), "poivre-de-test"); !bytes.Equal(k, g.key) || m.KeyCheck != KeyCheck(g.key) {
		t.Fatal("GameKey ne rend pas la clé du jeu")
	}

	if _, err := VerifyExport(bytes.NewReader(arch), g.key); err != nil {
		t.Fatal(err)
	}
	if _, err := VerifyExport(bytes.NewReader(arch), nil); err != nil {
		t.Fatal(err)
	}
	other, _ := GameKey(t.TempDir(), "un autre poivre")
	if _, err := VerifyExport(bytes.NewReader(arch), other); err == nil || !strings.Contains(err.Error(), "clé") {
		t.Fatalf("mauvaise clé : %v", err)
	}

	// Nouveau serveur : rien d'importé avec une autre clé, puis import avec la bonne.
	dir2 := t.TempDir()
	if _, err := Import(bytes.NewReader(arch), dir2, other); err == nil {
		t.Fatal("import avec une autre clé")
	}
	assertEmpty(t, dir2)
	if _, err := Import(bytes.NewReader(arch), dir2, g.key); err != nil {
		t.Fatal(err)
	}
	orig, _ := os.ReadFile(filepath.Join(dir, "tcg.json"))
	got, _ := os.ReadFile(filepath.Join(dir2, "tcg.json"))
	if !bytes.Equal(orig, got) {
		t.Fatal("tcg.json importé différent de l'original")
	}
	if _, err := Import(bytes.NewReader(arch), dir2, g.key); err == nil || !strings.Contains(err.Error(), "déjà") {
		t.Fatalf("second import par-dessus le premier : %v", err)
	}

	g2, err := OpenWithKey(dir2, g.key, Local{Dir: filepath.Join(dir2, "tcg-img")})
	if err != nil {
		t.Fatal(err)
	}
	g2.now = clk.now
	// Le même identifiant retrouve le même compte, sans en créer un autre.
	tok, created, err := g2.Join("a", "Autre A.")
	if err != nil || created || g2.PlayerID(tok) != a {
		t.Fatalf("compte de a : %q créé=%v %v", g2.PlayerID(tok), created, err)
	}
	for _, pid := range ps {
		p1, p2 := g.st.Players[pid], g2.st.Players[pid]
		if !reflect.DeepEqual(p1.Owned, p2.Owned) || !reflect.DeepEqual(p1.Replicas, p2.Replicas) || p1.Pseudo != p2.Pseudo {
			t.Fatalf("collection de %s changée", pid)
		}
	}
	// L'adresse étudiante retrouve a (connexion par mail du nouveau site).
	if g2.st.Players[a].MailKey != g2.mailKey("Alice.A@etud.univ-jfc.fr") {
		t.Fatal("l'empreinte de l'adresse ne retrouve pas le compte")
	}
	// Le code se revoit aussi sur le nouveau site (même clé), puis il rend b.
	if again, _, _, err := g2.MyRecovery(b, "b"); err != nil || again != code {
		t.Fatalf("code revu sur le nouveau site : %q, %v", again, err)
	}
	if pid, err := g2.RedeemRecovery(code); err != nil || pid != b {
		t.Fatalf("code de b sur le nouveau site : %q, %v", pid, err)
	}
	if data, err := g2.Blobs.Get(imgA); err != nil || string(data) != "photo" {
		t.Fatalf("image importée : %q, %v", data, err)
	}
}

// Une archive abîmée, incomplète ou modifiée est refusée, et l'import n'écrit rien.
func TestExportRejectsDamage(t *testing.T) {
	g, _, dir, _, _ := exportGame(t)
	arch, _ := exportOf(t, g, dir)
	cases := map[string][]byte{
		"tronquée": arch[:len(arch)/2],
		"tcg.json modifié": retar(t, arch, func(name string, data []byte) (string, []byte, bool) {
			if name == "tcg.json" {
				return name, bytes.Replace(data, []byte(`"Alice A."`), []byte(`"Alice Z."`), 1), true
			}
			return name, data, true
		}),
		"sans manifeste": retar(t, arch, func(name string, data []byte) (string, []byte, bool) { return name, data, name != "manifest.json" }),
		"une sauvegarde en moins": retar(t, arch, func(name string, data []byte) (string, []byte, bool) {
			return name, data, !strings.HasPrefix(name, "tcg-backups/")
		}),
		"chemin hors du dossier": retar(t, arch, func(name string, data []byte) (string, []byte, bool) {
			if strings.HasPrefix(name, "tcg-img/aa/") {
				return "../../evil.webp", data, true
			}
			return name, data, true
		}),
		"image mal rangée": retar(t, arch, func(name string, data []byte) (string, []byte, bool) {
			if strings.HasPrefix(name, "tcg-img/aa/") {
				return "tcg-img/zz/" + imgA, data, true
			}
			return name, data, true
		}),
	}
	for what, bad := range cases {
		_, err := VerifyExport(bytes.NewReader(bad), g.key)
		if err == nil {
			t.Fatalf("archive %s acceptée", what)
		}
		t.Logf("archive %s : %v", what, err)
		d := t.TempDir()
		if _, err := Import(bytes.NewReader(bad), d, g.key); err == nil {
			t.Fatalf("archive %s importée", what)
		}
		assertEmpty(t, d)
	}
	if _, err := os.Stat(filepath.Join(filepath.Dir(dir), "evil.webp")); err == nil {
		t.Fatal("fichier écrit hors du dossier")
	}
}

func assertEmpty(t *testing.T, dir string) {
	t.Helper()
	entries, _ := os.ReadDir(dir)
	if len(entries) > 0 {
		var names []string
		for _, e := range entries {
			names = append(names, e.Name())
		}
		t.Fatalf("import refusé, mais le dossier n'est pas vide : %v", names)
	}
}

// untar : contenu décompressé de l'archive (tar compris).
func untar(t *testing.T, arch []byte) []byte {
	t.Helper()
	zr, err := gzip.NewReader(bytes.NewReader(arch))
	if err != nil {
		t.Fatal(err)
	}
	out, err := io.ReadAll(zr)
	if err != nil {
		t.Fatal(err)
	}
	return out
}

// retar : la même archive, chaque fichier passé par f (nom, contenu, gardé ?).
func retar(t *testing.T, arch []byte, f func(name string, data []byte) (string, []byte, bool)) []byte {
	t.Helper()
	zr, _ := gzip.NewReader(bytes.NewReader(arch))
	tr := tar.NewReader(zr)
	var buf bytes.Buffer
	zw := gzip.NewWriter(&buf)
	tw := tar.NewWriter(zw)
	for {
		hd, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		data, _ := io.ReadAll(tr)
		name, data, keep := f(hd.Name, data)
		if !keep {
			continue
		}
		tw.WriteHeader(&tar.Header{Name: name, Mode: 0o600, Size: int64(len(data)), ModTime: time.Now(), Typeflag: tar.TypeReg})
		tw.Write(data)
	}
	tw.Close()
	zw.Close()
	return buf.Bytes()
}

// fakeR2 : un stockage d'images ailleurs que dans le dossier (comme R2).
type fakeR2 struct{ files map[string][]byte }

func (f *fakeR2) Put(name string, data []byte, _ string) error { f.files[name] = data; return nil }
func (f *fakeR2) Get(name string) ([]byte, error) {
	if d, ok := f.files[name]; ok {
		return d, nil
	}
	return nil, os.ErrNotExist
}
func (f *fakeR2) Delete(name string) error { delete(f.files, name); return nil }
func (f *fakeR2) Kind() string             { return "r2" }

// L'export depuis l'administration : téléchargeable à tout moment, images de R2 comprises, sans la
// clé ; l'archive se relit et s'importe telle quelle.
func TestAdminExportDownload(t *testing.T) {
	g, clk, dir, _, _ := exportGame(t)
	os.RemoveAll(filepath.Join(dir, "tcg-img")) // les images sont « dans R2 »
	g.Blobs = &fakeR2{files: map[string][]byte{imgA: []byte("photo"), imgB: []byte("vignette")}}
	svc := (&Service{Game: g, IsAdmin: func(r *http.Request) bool { return r.Header.Get("Cookie") == "hub_admin=ok" }, AllowedOrigins: []string{"https://hub.test"}}).Init()
	get := func(path string, admin bool) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", "https://hub.test"+path, nil)
		r.Header.Set("X-Hub-Admin", "1")
		if admin {
			r.Header.Set("Cookie", "hub_admin=ok")
		}
		w := httptest.NewRecorder()
		svc.ServeHTTP(w, r)
		return w
	}
	if w := get("/api/tcg/admin/export", false); w.Code != 401 {
		t.Fatalf("export sans administration : %d", w.Code)
	}
	if w := get("/api/tcg/admin/key", false); w.Code != 401 {
		t.Fatalf("clé sans administration : %d", w.Code)
	}
	w := get("/api/tcg/admin/export", true)
	if w.Code != 200 || w.Header().Get("Content-Type") != "application/gzip" || !strings.Contains(w.Header().Get("Content-Disposition"), "isis-tcg-") {
		t.Fatalf("export : %d %v", w.Code, w.Header())
	}
	arch := w.Body.Bytes()
	m, err := VerifyExport(bytes.NewReader(arch), g.key)
	if err != nil {
		t.Fatal(err)
	}
	if m.Storage != "r2" || m.BlobsIn != 2 || m.Counts.Blobs != 2 {
		t.Fatalf("images de R2 dans l'archive : %+v", m)
	}
	if bytes.Contains(untar(t, arch), []byte(hex.EncodeToString(g.key))) {
		t.Fatal("clé dans l'archive")
	}
	kw := get("/api/tcg/admin/key", true)
	var k map[string]string
	json.Unmarshal(kw.Body.Bytes(), &k)
	if k["key"] != hex.EncodeToString(g.key) || kw.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("clé : %v", k)
	}
	// Importée ailleurs, avec la clé : les images sont là, en local.
	dir2 := t.TempDir()
	if _, err := Import(bytes.NewReader(arch), dir2, g.key); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(filepath.Join(dir2, "tcg-img", imgA[:2], imgA)); err != nil || string(data) != "photo" {
		t.Fatalf("image importée : %q %v", data, err)
	}
	_ = clk
}
