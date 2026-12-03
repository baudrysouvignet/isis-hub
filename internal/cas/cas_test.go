package cas

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// Le Hub ne retient que l'identifiant, même quand le CAS publie l'adresse et l'affiliation.
func TestValidatorAttributes(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/cas/serviceValidate" || r.URL.Query().Get("service") != ENTService {
			http.Error(w, "non", 400)
			return
		}
		switch r.URL.Query().Get("ticket") {
		case "ST-avec-attributs":
			w.Write([]byte(`<cas:serviceResponse xmlns:cas="http://www.yale.edu/tp/cas"><cas:authenticationSuccess><cas:user>lmartin</cas:user><cas:attributes><cas:mail>lea.martin@etud.univ-jfc.fr</cas:mail><cas:eduPersonAffiliation>student</cas:eduPersonAffiliation></cas:attributes></cas:authenticationSuccess></cas:serviceResponse>`))
		case "ST-sans-attributs":
			w.Write([]byte(`<cas:serviceResponse xmlns:cas="http://www.yale.edu/tp/cas"><cas:authenticationSuccess><cas:user> jdupont </cas:user></cas:authenticationSuccess></cas:serviceResponse>`))
		default:
			w.Write([]byte(`<cas:serviceResponse xmlns:cas="http://www.yale.edu/tp/cas"><cas:authenticationFailure code="INVALID_TICKET">non</cas:authenticationFailure></cas:serviceResponse>`))
		}
	}))
	defer srv.Close()
	validate := Validator(srv.URL, ENTService)
	id, err := validate(context.Background(), "ST-avec-attributs")
	if err != nil || id != (Identity{User: "lmartin"}) {
		t.Fatalf("avec attributs : %+v %v", id, err)
	}
	id, err = validate(context.Background(), "ST-sans-attributs")
	if err != nil || id != (Identity{User: "jdupont"}) {
		t.Fatalf("sans attributs : %+v %v", id, err)
	}
	if _, err := validate(context.Background(), "ST-refuse"); err == nil || !strings.Contains(err.Error(), "refusé") {
		t.Fatalf("ticket refusé : %v", err)
	}
}
