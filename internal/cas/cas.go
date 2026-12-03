// Package cas valide un ticket de service auprès du CAS de l'université (INUC) et rend
// l'identifiant du compte.
//
// Le serveur ISIS Hub ne voit jamais la connexion de l'étudiant (le chiffrement se fait dans la
// page). Pour prouver une identité, la page, déjà connectée au CAS, demande un ticket de service
// pour l'ENT (service enregistré auprès du CAS) sans le suivre, puis le transmet au serveur, qui le
// fait valider DIRECTEMENT par auth.univ-jfc.fr (serviceValidate) : c'est l'université qui répond
// avec l'identifiant, la page ne peut pas le falsifier. Le ticket est à usage unique.
package cas

import (
	"context"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

// ENTService : le service pour lequel le ticket est demandé (enregistré auprès du CAS de l'INUC).
const ENTService = "https://ent.univ-jfc.fr/uPortal/Login"

// TicketRE : forme d'un ticket de service.
var TicketRE = regexp.MustCompile(`^ST-[A-Za-z0-9._-]{8,256}$`)

// Identity : ce que le Hub retient de la réponse de l'université pour un ticket : l'identifiant, et
// rien d'autre (ni adresse, ni affiliation, même si le CAS les publie).
type Identity struct {
	User string
}

type response struct {
	Success *struct {
		User string `xml:"user"`
	} `xml:"authenticationSuccess"`
	Failure *struct {
		Code string `xml:"code,attr"`
	} `xml:"authenticationFailure"`
}

// Validator rend une fonction qui fait valider un ticket par le CAS et rend l'identité.
func Validator(casBase, service string) func(ctx context.Context, ticket string) (Identity, error) {
	client := &http.Client{
		Timeout: 10 * time.Second,
		// Le CAS répond directement ; aucune redirection n'est attendue ni suivie.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	return func(ctx context.Context, ticket string) (Identity, error) {
		u := fmt.Sprintf("%s/cas/serviceValidate?service=%s&ticket=%s", strings.TrimRight(casBase, "/"), url.QueryEscape(service), url.QueryEscape(ticket))
		req, _ := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
		req.Header.Set("User-Agent", "ISIS-Hub")
		res, err := client.Do(req)
		if err != nil {
			return Identity{}, err
		}
		defer res.Body.Close()
		if res.StatusCode != http.StatusOK {
			return Identity{}, fmt.Errorf("CAS HTTP %d", res.StatusCode)
		}
		return parse(io.LimitReader(res.Body, 64<<10))
	}
}

// Errors de Limit : ticket mal formé (rien n'est demandé au CAS), ou trop de validations en cours.
var (
	ErrTicket = errors.New("ticket mal formé")
	ErrBusy   = errors.New("CAS occupé, réessaie dans un instant")
)

// Limit : au plus n validations à la fois auprès du CAS, pour tout le serveur ; une demande attend
// sa place au plus wait. Un ticket mal formé est refusé tout de suite, sans prendre de place ni
// solliciter le CAS. Remplace les plafonds globaux par période (« 3000 par quart d'heure ») : un
// tiers pouvait les épuiser avec des tickets bidon et bloquer tout le monde ; ici, il ne fait
// qu'attendre son tour, et le CAS de l'université ne reçoit jamais plus de n demandes à la fois.
// Les limites par visiteur restent celles de chaque API.
func Limit(validate func(ctx context.Context, ticket string) (Identity, error), n int, wait time.Duration) func(ctx context.Context, ticket string) (Identity, error) {
	slots := make(chan struct{}, n)
	return func(ctx context.Context, ticket string) (Identity, error) {
		if !TicketRE.MatchString(ticket) {
			return Identity{}, ErrTicket
		}
		t := time.NewTimer(wait)
		defer t.Stop()
		select {
		case slots <- struct{}{}:
		case <-t.C:
			return Identity{}, ErrBusy
		case <-ctx.Done():
			return Identity{}, ctx.Err()
		}
		defer func() { <-slots }()
		return validate(ctx, ticket)
	}
}

func parse(r io.Reader) (Identity, error) {
	var out response
	if err := xml.NewDecoder(r).Decode(&out); err != nil {
		return Identity{}, errors.New("réponse du CAS illisible")
	}
	if out.Success == nil || strings.TrimSpace(out.Success.User) == "" {
		return Identity{}, errors.New("ticket refusé par le CAS")
	}
	return Identity{User: strings.TrimSpace(out.Success.User)}, nil
}
