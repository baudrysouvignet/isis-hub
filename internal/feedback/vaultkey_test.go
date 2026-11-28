package feedback

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// keyAPI : coffre courant, anciennes sauvegardes, clé de compte, et un faux CAS
// (« ST-<identifiant>-… » est valable).
func keyAPI(t *testing.T) (*Service, *VaultStore) {
	dir := t.TempDir()
	cur, err := OpenVaultStoreNamed(dir, "vault2", "poivre-de-test-assez-long-pour-servir")
	if err != nil {
		t.Fatal(err)
	}
	old, err := OpenVaultStore(dir, "poivre-de-test-assez-long-pour-servir")
	if err != nil {
		t.Fatal(err)
	}
	key, err := VaultAccountKey(dir, "poivre-de-test-assez-long-pour-servir")
	if err != nil {
		t.Fatal(err)
	}
	s := New(Config{Vault: cur, VaultLegacy: old, VaultKey: key, CASValidate: func(_ context.Context, ticket string) (string, error) {
		parts := strings.Split(ticket, "-")
		if len(parts) < 3 || parts[1] == "faux" {
			return "", errors.New("refusé")
		}
		return parts[1], nil
	}})
	return s, old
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

// L'ancienne route ne répond plus « bon mot de passe / mauvais » : sans jeton de reprise, tout est
// absent ; on ne peut plus rien y écrire.
func TestVaultLegacyIsNoLongerAnOracle(t *testing.T) {
	s, old := keyAPI(t)
	data := base64.StdEncoding.EncodeToString([]byte("octets chiffrés"))
	if _, err := old.Write(vID, vAuth, 0, data); err != nil {
		t.Fatal(err)
	}
	for name, body := range map[string]map[string]any{
		"bon mot de passe":     {"op": "read", "id": vID, "auth": vAuth, "s": nil},
		"mauvais mot de passe": {"op": "read", "id": vID, "auth": vBad, "s": nil},
		"absente":              {"op": "read", "id": strings.Repeat("e", 64), "auth": vAuth, "s": nil},
		"effacement":           {"op": "delete", "id": vID, "auth": vAuth, "s": nil},
		"jeton inventé":        {"op": "read", "id": vID, "auth": vAuth, "s": nil, "mig": "AAAA"},
	} {
		if code, _ := vaultCall(s, body); code != http.StatusNotFound {
			t.Fatalf("%s : %d (attendu 404, comme une absence)", name, code)
		}
	}
	if code, _ := vaultCall(s, map[string]any{"op": "write", "id": vID, "auth": vAuth, "v": 1, "data": data, "s": nil}); code != http.StatusGone {
		t.Fatalf("écriture dans l'ancien coffre : %d", code)
	}
	// Le nouveau coffre ne contient rien à cet emplacement : l'ancien id n'y sert à rien.
	if code, _ := vaultCall(s, map[string]any{"op": "read", "id": vID, "auth": vAuth}); code != http.StatusNotFound {
		t.Fatalf("nouveau coffre : %d", code)
	}
}

func TestVaultAccountKey(t *testing.T) {
	s, old := keyAPI(t)
	// Pas de clé sans ticket validé par l'université.
	if code, _ := keyCall(s, map[string]any{"ticket": "ST-faux-123456789"}); code != http.StatusForbidden {
		t.Fatalf("ticket refusé : %d", code)
	}
	if code, _ := keyCall(s, map[string]any{"ticket": "pas un ticket"}); code != http.StatusBadRequest {
		t.Fatalf("ticket mal formé : %d", code)
	}
	// La clé dépend du compte validé, toujours la même pour lui, différente pour un autre.
	_, a1 := keyCall(s, map[string]any{"ticket": "ST-lmartin-123456789"})
	_, a2 := keyCall(s, map[string]any{"ticket": "ST-LMartin-223456789"})
	_, b := keyCall(s, map[string]any{"ticket": "ST-hbernard-123456789"})
	if a1["k"] == nil || a1["k"] != a2["k"] || a1["k"] == b["k"] {
		t.Fatalf("clés : %v %v %v", a1["k"], a2["k"], b["k"])
	}
	// Quota par compte et par jour.
	for i := 2; i < vaultKeysPerDay; i++ {
		if code, _ := keyCall(s, map[string]any{"ticket": "ST-lmartin-323456789"}); code != http.StatusOK {
			t.Fatalf("clé n° %d : %d", i+1, code)
		}
	}
	if code, _ := keyCall(s, map[string]any{"ticket": "ST-lmartin-423456789"}); code != http.StatusTooManyRequests {
		t.Fatalf("au-delà du quota : %d", code)
	}

	// Reprise : un jeton par ancien emplacement annoncé, deux emplacements par compte et par jour.
	data := base64.StdEncoding.EncodeToString([]byte("ancienne sauvegarde"))
	if _, err := old.Write(vID, vAuth, 0, data); err != nil {
		t.Fatal(err)
	}
	other := strings.Repeat("a", 64)
	third := strings.Repeat("b", 64)
	_, r := keyCall(s, map[string]any{"ticket": "ST-cmoreau-123456789", "legacy": []string{vID, other}})
	mig, _ := r["mig"].(map[string]any)
	tok, _ := mig[vID].(string)
	if tok == "" || mig[other] == nil {
		t.Fatalf("jetons de reprise : %v", r)
	}
	_, r2 := keyCall(s, map[string]any{"ticket": "ST-cmoreau-223456789", "legacy": []string{third}})
	if m, _ := r2["mig"].(map[string]any); len(m) != 0 {
		t.Fatalf("troisième emplacement du jour accepté : %v", r2)
	}
	// Le jeton ne sert que pour son emplacement.
	if code, _ := vaultCall(s, map[string]any{"op": "read", "id": other, "auth": vAuth, "s": nil, "mig": tok}); code != http.StatusNotFound {
		t.Fatalf("jeton utilisé ailleurs : %d", code)
	}
	if code, _ := vaultCall(s, map[string]any{"op": "read", "id": vID, "auth": vBad, "s": nil, "mig": tok}); code != http.StatusNotFound {
		t.Fatalf("mauvaise preuve avec jeton : %d (attendu 404, pas 403)", code)
	}
	code, out := vaultCall(s, map[string]any{"op": "read", "id": vID, "auth": vAuth, "s": nil, "mig": tok})
	if code != http.StatusOK || out["data"] != data {
		t.Fatalf("reprise : %d %v", code, out)
	}
	if code, _ := vaultCall(s, map[string]any{"op": "delete", "id": vID, "auth": vAuth, "s": nil, "mig": tok}); code != http.StatusNoContent {
		t.Fatalf("effacement de l'ancienne : %d", code)
	}
	// Reprise terminée : le jeton ne sert plus, l'ancienne sauvegarde n'existe plus.
	if code, _ := vaultCall(s, map[string]any{"op": "read", "id": vID, "auth": vAuth, "s": nil, "mig": tok}); code != http.StatusNotFound {
		t.Fatalf("jeton encore valable : %d", code)
	}
	if _, err := old.Read(vID, vAuth); !errors.Is(err, errVaultNotFound) {
		t.Fatalf("ancienne sauvegarde encore là : %v", err)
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
