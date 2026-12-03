package main

import (
	"strings"
	"testing"
)

// S-09 : sans poivre assez long ou sans origine publique en https, le serveur refuse de démarrer
// (sauf un essai sur localhost en http, ou DEV=1).
func TestCheckProduction(t *testing.T) {
	pepper := strings.Repeat("p", minPepper)
	for _, c := range []struct {
		origin, pepper string
		dev, ok        bool
	}{
		{"https://hub.exemple.fr", pepper, false, true},
		{"http://localhost:8090", pepper, false, true},
		{"http://127.0.0.1:8090", pepper, false, true},
		{"https://hub.exemple.fr", "", false, false},
		{"https://hub.exemple.fr", "court", false, false},
		{"", pepper, false, false},
		{"http://hub.exemple.fr", pepper, false, false},
		{"hub.exemple.fr", pepper, false, false},
		{"", "", true, true},
	} {
		err := checkProduction(c.origin, c.pepper, c.dev)
		if (err == nil) != c.ok {
			t.Errorf("checkProduction(%q, %d caractères, dev=%v) = %v", c.origin, len(c.pepper), c.dev, err)
		}
	}
}
