package mailimage

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"testing"
)

// PNG de 1 × 1 pixel.
var png1 = []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\rIDATx\x9cc\xf8\x0f\x00\x00\x01\x01\x00\x05\x18\xd8N\x00\x00\x00\x00IEND\xaeB`\x82")

func origin() string { return "https://hub.test" }

func ask(t *testing.T, s *Service, url string) *httptest.ResponseRecorder {
	t.Helper()
	body, _ := json.Marshal(map[string]string{"url": url})
	req := httptest.NewRequest(http.MethodPost, "/api/mail/image", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", origin())
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	return rec
}

func images(t *testing.T) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Cookie") != "" || r.Header.Get("Referer") != "" {
			t.Errorf("la demande dit d'où elle vient : %v", r.Header)
		}
		switch r.URL.Path {
		case "/logo.png":
			w.Header().Set("Content-Type", "text/plain") // type annoncé faux : le contenu décide
			w.Write(png1)
		case "/logo.svg":
			w.Header().Set("Content-Type", "image/svg+xml")
			w.Write([]byte(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`))
		case "/page":
			w.Header().Set("Content-Type", "image/png")
			w.Write([]byte("<!doctype html><title>pas une image</title>"))
		case "/lourde.png":
			w.Write(append(png1, bytes.Repeat([]byte{0}, maxBytes)...))
		case "/ailleurs":
			http.Redirect(w, r, "/logo.png", http.StatusFound)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestImageFetched(t *testing.T) {
	srv := images(t)
	s := New(Config{AllowedOrigins: []string{origin()}, AllowPrivate: true})
	for _, path := range []string{"/logo.png", "/ailleurs"} {
		rec := ask(t, s, srv.URL+path)
		if rec.Code != 200 || rec.Header().Get("Content-Type") != "image/png" || !bytes.Equal(rec.Body.Bytes(), png1) {
			t.Fatalf("%s : %d %q", path, rec.Code, rec.Header().Get("Content-Type"))
		}
		if rec.Header().Get("Cache-Control") != "no-store" || !strings.Contains(rec.Header().Get("Content-Security-Policy"), "sandbox") {
			t.Fatalf("%s : en-têtes %v", path, rec.Header())
		}
	}
}

func TestOnlyRasterImages(t *testing.T) {
	srv := images(t)
	s := New(Config{AllowedOrigins: []string{origin()}, AllowPrivate: true})
	for path, want := range map[string]int{"/logo.svg": 415, "/page": 415, "/lourde.png": 413, "/absente.png": 502} {
		if rec := ask(t, s, srv.URL+path); rec.Code != want {
			t.Fatalf("%s : %d, attendu %d", path, rec.Code, want)
		}
	}
}

func TestInternalNetworkRefused(t *testing.T) {
	srv := images(t) // 127.0.0.1 : jamais joint en vrai
	s := New(Config{AllowedOrigins: []string{origin()}})
	if rec := ask(t, s, srv.URL+"/logo.png"); rec.Code != http.StatusBadRequest {
		t.Fatalf("port inhabituel accepté : %d", rec.Code)
	}
	// Même adresse sur un port habituel : la connexion elle-même est refusée (adresse vérifiée au
	// moment de joindre, après la résolution du nom).
	for _, local := range []string{"http://127.0.0.1/logo.png", "http://localhost/logo.png", "http://[::1]/logo.png", "http://169.254.169.254/latest/meta-data/"} {
		if rec := ask(t, s, local); rec.Code != http.StatusBadGateway {
			t.Fatalf("%s joint : %d", local, rec.Code)
		}
	}
	for _, bad := range []string{"ftp://example.com/a.png", "https://user:pw@example.com/a.png", "https://example.com:8443/a.png", "javascript:alert(1)", "/relative.png", "https://" + strings.Repeat("a", maxURL) + ".com/a.png"} {
		if rec := ask(t, s, bad); rec.Code != http.StatusBadRequest {
			t.Fatalf("%s accepté : %d", bad, rec.Code)
		}
	}
	for addr, want := range map[string]bool{
		"8.8.8.8": true, "2a00:1450:4007:80b::200e": true,
		"127.0.0.1": false, "10.0.0.8": false, "172.16.4.1": false, "192.168.1.1": false, "169.254.169.254": false,
		"100.64.0.1": false, "0.0.0.0": false, "::1": false, "fd00::1": false, "fe80::1": false, "::ffff:10.0.0.1": false,
		"64:ff9b::a00:1": false, "2002:a00:1::": false, "224.0.0.1": false,
	} {
		if got := Public(netip.MustParseAddr(addr)); got != want {
			t.Fatalf("Public(%s) = %v", addr, got)
		}
	}
}

func TestOtherOriginsRefused(t *testing.T) {
	s := New(Config{AllowedOrigins: []string{origin()}, AllowPrivate: true})
	body, _ := json.Marshal(map[string]string{"url": "https://example.com/a.png"})
	req := httptest.NewRequest(http.MethodPost, "/api/mail/image", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "https://ailleurs.example")
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("autre site : %d", rec.Code)
	}
}
