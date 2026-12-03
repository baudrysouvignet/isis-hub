package feedback

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"isishub/internal/cas"
)

const testPepper = "poivre-de-test-assez-long-pour-servir"

// keyAPI : coffre courant, clé de compte, et un faux CAS (« ST-<identifiant>-… » est valable).
func keyAPI(t *testing.T) *Service {
	dir := t.TempDir()
	cur, err := OpenVaultStore(dir, testPepper)
	if err != nil {
		t.Fatal(err)
	}
	key, err := VaultAccountKey(dir, testPepper)
	if err != nil {
		t.Fatal(err)
	}
	return New(Config{Vault: cur, VaultKey: key, CASValidate: func(_ context.Context, ticket string) (cas.Identity, error) {
		parts := strings.Split(ticket, "-")
		if len(parts) < 3 || parts[1] == "faux" {
			return cas.Identity{}, errors.New("refusé")
		}
		return cas.Identity{User: parts[1]}, nil
	}})
}

func keyCall(s *Service, body map[string]any) (int, map[string]any) {
	raw, _ := json.Marshal(body)
	req := httptest.NewRequest(http.MethodPost, "http://hub.test/api/vault/key", strings.NewReader(string(raw)))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "http://hub.test")
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	var out map[string]any
	json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

// La clé de compte vient du poivre et de l'identité validée par le CAS, jamais du mot de passe.
func TestVaultAccountKey(t *testing.T) {
	s := keyAPI(t)
	if code, _ := keyCall(s, map[string]any{"ticket": "ST-faux-123456789"}); code != http.StatusForbidden {
		t.Fatalf("ticket refusé par l'université : %d", code)
	}
	if code, _ := keyCall(s, map[string]any{"ticket": "pas un ticket"}); code != http.StatusBadRequest {
		t.Fatalf("ticket mal formé : %d", code)
	}
	if code, _ := keyCall(s, map[string]any{"ticket": "ST-lmartin-123456789", "password": "x"}); code != http.StatusBadRequest {
		t.Fatalf("champ inconnu accepté : %d", code)
	}
	_, a1 := keyCall(s, map[string]any{"ticket": "ST-lmartin-123456789"})
	_, a2 := keyCall(s, map[string]any{"ticket": "ST-LMartin-223456789"})
	_, b := keyCall(s, map[string]any{"ticket": "ST-hbernard-123456789"})
	if a1["k"] == nil || a1["k"] != a2["k"] || a1["k"] == b["k"] {
		t.Fatalf("clés : %v %v %v", a1["k"], a2["k"], b["k"])
	}
	for i := 2; i < vaultKeysPerDay; i++ {
		if code, _ := keyCall(s, map[string]any{"ticket": "ST-lmartin-323456789"}); code != http.StatusOK {
			t.Fatalf("clé n° %d : %d", i+1, code)
		}
	}
	if code, _ := keyCall(s, map[string]any{"ticket": "ST-lmartin-423456789"}); code != http.StatusTooManyRequests {
		t.Fatalf("au-delà du quota : %d", code)
	}
	// Une page d'avant la 3.1.2 (emplacement tiré du mot de passe) ne reçoit plus aucune réponse
	// utile, quelle que soit l'opération.
	for _, op := range []string{"read", "write", "delete"} {
		for _, scheme := range []any{nil, 2} {
			if code, _ := vaultCall(s, map[string]any{"op": op, "id": vID, "auth": vAuth, "v": 0, "data": "AAAA", "s": scheme}); code != http.StatusGone {
				t.Fatalf("%s, schéma %v : %d (attendu 410)", op, scheme, code)
			}
		}
	}
}

// Au démarrage, tout ce qui dérivait du mot de passe disparaît : sauvegardes, jetons du jour,
// jetons de vote. Rien n'est relu.
func TestPurgePasswordDerived(t *testing.T) {
	dir := t.TempDir()
	for _, name := range []string{"vault/ab", "vault2/cd"} {
		os.MkdirAll(filepath.Join(dir, name), 0o700)
		os.WriteFile(filepath.Join(dir, name, "x.json"), []byte(`{"auth":"…"}`), 0o600)
	}
	os.MkdirAll(filepath.Join(dir, VaultDir, "ef"), 0o700)
	os.WriteFile(filepath.Join(dir, VaultDir, "ef", "y.json"), []byte(`{"auth":"…"}`), 0o600)
	if err := PurgePasswordDerived(dir); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"vault", "vault2"} {
		if _, err := os.Stat(filepath.Join(dir, name)); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("%s encore là", name)
		}
	}
	if _, err := os.Stat(filepath.Join(dir, VaultDir, "ef", "y.json")); err != nil {
		t.Fatal("les nouvelles sauvegardes doivent rester")
	}

	// Jetons du jour d'avant la 3.1.2 : oubliés ; les compteurs restent.
	tok := "AAAAAAAAAAAAAAAAAAAAAA"
	os.WriteFile(filepath.Join(dir, "stats.json"), []byte(`{"days":{"2026-11-28":{"unique":4,"visits":9,"accounts":3}},"tokenDay":"2026-11-28","masks":{"`+tok+`":1},"tokens":["`+tok+`"]}`), 0o600)
	st, err := OpenStats(dir)
	if err != nil {
		t.Fatal(err)
	}
	st.now = func() time.Time { return time.Date(2026, 11, 28, 15, 0, 0, 0, paris) }
	if d := st.Summary().Today; d.Accounts != 3 || d.Visits != 9 {
		t.Fatalf("compteurs perdus : %+v", d)
	}
	st.Flush()
	raw, _ := os.ReadFile(filepath.Join(dir, "stats.json"))
	if strings.Contains(string(raw), tok) || !strings.Contains(string(raw), `"scheme":3`) {
		t.Fatalf("jetons tirés du mot de passe encore écrits : %s", raw)
	}

	// Jetons de vote d'avant la 3.1.2 : oubliés.
	os.WriteFile(filepath.Join(dir, "exams.json"), []byte(`{"classes":{"FIE4":{"ade-123":{"day":"2026-11-30","voters":["`+tok+`"]}}}}`), 0o600)
	ex, err := OpenExams(dir)
	if err != nil {
		t.Fatal(err)
	}
	ex.Flush()
	raw, _ = os.ReadFile(filepath.Join(dir, "exams.json"))
	if strings.Contains(string(raw), tok) {
		t.Fatalf("jetons de vote tirés du mot de passe encore écrits : %s", raw)
	}
}

// Sans poivre, la clé du serveur est un fichier du dossier de données, relu au redémarrage.
func TestVaultAccountKeyFile(t *testing.T) {
	dir := t.TempDir()
	a, err := VaultAccountKey(dir, "")
	if err != nil || len(a) != 32 {
		t.Fatal(err)
	}
	b, _ := VaultAccountKey(dir, "")
	c, _ := VaultAccountKey(dir, "poivre")
	if string(a) != string(b) || string(a) == string(c) {
		t.Fatal("clé du serveur instable ou indépendante du poivre")
	}
}

// Le serveur tire de k le même emplacement que la page (net/sync.js : accountSecret puis
// credentials). Valeur de référence calculée par le code de la page (WebCrypto, sous Node).
func TestSyncIDMatchesPage(t *testing.T) {
	k, _ := base64.RawURLEncoding.DecodeString("q2nFJ4kX7v0b9QwYp5rT1sL8mN3cA6dE0fG2hH4jK8o")
	id, err := syncID(k)
	if err != nil || id != "7d56125a07d70945690a3698aa5bb83922ed2351c3d4c81b0f3fc043af91ff47" {
		t.Fatalf("syncID = %q %v", id, err)
	}
}

// #2 / S-27 : créer une sauvegarde exige la preuve rendue avec la clé de compte ; sans elle, ou
// avec celle d'un autre emplacement, refusé. Lire ou écrire une sauvegarde existante n'en a pas besoin.
func TestVaultCreateNeedsProof(t *testing.T) {
	s := keyAPI(t)
	code, out := keyCall(s, map[string]any{"ticket": "ST-lmartin-123456789"})
	if code != 200 || out["c"] == nil {
		t.Fatalf("clé de compte : %d %v", code, out)
	}
	k, _ := base64.RawURLEncoding.DecodeString(out["k"].(string))
	id, _ := syncID(k)
	c := out["c"].(string)
	data := base64.StdEncoding.EncodeToString([]byte("chiffré"))
	auth := strings.Repeat("A", 43)
	write := func(id, c string, v int) int {
		body := map[string]any{"op": "write", "id": id, "auth": auth, "v": v, "data": data, "s": 3}
		if c != "" {
			body["c"] = c
		}
		raw, _ := json.Marshal(body)
		req := httptest.NewRequest(http.MethodPost, "http://hub.test/api/vault", strings.NewReader(string(raw)))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Origin", "http://hub.test")
		rec := httptest.NewRecorder()
		s.ServeHTTP(rec, req)
		return rec.Code
	}
	other := strings.Repeat("ab", 32)
	if got := write(id, "", 0); got != http.StatusForbidden {
		t.Fatalf("création sans preuve : %d", got)
	}
	if got := write(other, c, 0); got != http.StatusForbidden {
		t.Fatalf("preuve d'un autre emplacement : %d", got)
	}
	if got := write(id, c, 0); got != http.StatusOK {
		t.Fatalf("création avec la preuve : %d", got)
	}
	if got := write(id, "", 1); got != http.StatusOK {
		t.Fatalf("écriture suivante, sans preuve : %d", got)
	}
}
