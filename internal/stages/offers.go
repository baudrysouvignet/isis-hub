package stages

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode"

	"golang.org/x/text/unicode/norm"
	"isishub/internal/disk"
)

// Offres de stage de l'école : celles qu'ISIS publie sur le site Alumni de l'INU Champollion
// (alumni.univ-jfc.fr), repérées par « [ISIS] » dans le titre.
//
// Le serveur ne lit jamais le site Alumni. Chaque étudiant y lit les offres depuis sa page, avec sa
// propre session, ouverte par le CAS comme celle de Moodle. Le serveur garde seulement deux choses,
// communes à tous et sans rien sur qui a vu quoi :
//   - la plus récente des offres vues par quelqu'un (son numéro et sa date de publication). Les
//     autres étudiants voient ainsi une pastille sur l'onglet Stages quand il y a du nouveau ;
//   - où sont les villes des offres (commune, département, région, point sur la carte). Chaque ville
//     est cherchée une fois dans l'API Découpage administratif de l'État (geo.api.gouv.fr), qui ne
//     reçoit que son nom et son code postal.

const offersFile = "stages-offers.json"

// MaxOfferMonths : une offre publiée il y a plus de 6 mois n'est plus d'actualité (ni affichée par
// la page, ni retenue ici). Même règle dans web/js/portals/alumni.js.
const MaxOfferMonths = 6

// OfferMark : une offre, par son numéro sur Alumni et sa date de publication (heure de Paris).
type OfferMark struct {
	ID int64  `json:"id"`
	At string `json:"at"` // AAAA-MM-JJ HH:MM:SS
}

// newer : m vient après o (date de publication, puis numéro).
func (m OfferMark) newer(o *OfferMark) bool {
	return o == nil || m.At > o.At || (m.At == o.At && m.ID > o.ID)
}

// City : la ville d'une offre en France, telle qu'Alumni l'écrit.
type City struct {
	City string `json:"city"`
	Zip  string `json:"zip,omitempty"`
}

const (
	maxCitiesAsked = 40   // villes par demande
	maxCitiesKept  = 3000 // villes gardées (au-delà, une nouvelle ville est située sans être gardée)
	maxLookups     = 12   // villes inconnues cherchées par demande
	missTTL        = 24 * time.Hour
	// maxAhead : une offre ne peut pas être publiée plus tard que maintenant (marge pour l'écart
	// d'horloge avec Alumni). Plus large, une date inventée dans le futur restait « la plus récente »
	// et masquait les vraies nouvelles offres jusqu'à cette date.
	maxAhead = 5 * time.Minute
	atLayout = "2006-01-02 15:04:05"
)

var zipRE = regexp.MustCompile(`^\d{5}$`)

type offersState struct {
	Latest *OfferMark        `json:"latest,omitempty"`
	Places map[string]*Place `json:"places"` // ville → lieu
}

// Offers : la dernière offre vue et les villes déjà situées (stages-offers.json).
type Offers struct {
	dir string
	now func() time.Time
	// Geocode situe une ville (nil, nil : introuvable). Par défaut : geo.api.gouv.fr.
	Geocode func(ctx context.Context, c City) (*Place, error)

	mu       sync.Mutex
	st       offersState
	misses   map[string]time.Time // villes introuvables, en mémoire seulement (un jour) : un nom inventé n'est jamais écrit
	inflight map[string]chan struct{}
}

// OpenOffers lit ce qui est gardé dans dir.
func OpenOffers(dir string) (*Offers, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	o := &Offers{dir: dir, now: time.Now, st: offersState{Places: map[string]*Place{}}, misses: map[string]time.Time{}, inflight: map[string]chan struct{}{}}
	o.Geocode = o.geoAPI
	b, err := os.ReadFile(filepath.Join(dir, offersFile))
	switch {
	case errors.Is(err, os.ErrNotExist):
	case err != nil:
		return nil, err
	default:
		if err := json.Unmarshal(b, &o.st); err != nil {
			return nil, fmt.Errorf("%s illisible : %w", offersFile, err)
		}
		if o.st.Places == nil {
			o.st.Places = map[string]*Place{}
		}
		// Jusqu'à la 3.4.0, les villes introuvables étaient écrites (nil) : elles ne le sont plus.
		for k, p := range o.st.Places {
			if p == nil {
				delete(o.st.Places, k)
			}
		}
	}
	return o, nil
}

func (o *Offers) save() error {
	b, err := json.Marshal(o.st)
	if err != nil {
		return err
	}
	return disk.WriteFile(filepath.Join(o.dir, offersFile), b)
}

// Latest : la plus récente des offres vues (nil si aucune).
func (o *Offers) Latest() *OfferMark {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.st.Latest == nil {
		return nil
	}
	if t, err := time.ParseInLocation(atLayout, o.st.Latest.At, paris); err != nil || t.Before(o.now().AddDate(0, -MaxOfferMonths, 0)) {
		return nil // plus d'actualité : plus de pastille
	}
	m := *o.st.Latest
	return &m
}

var paris = func() *time.Location {
	if l, err := time.LoadLocation("Europe/Paris"); err == nil {
		return l
	}
	return time.FixedZone("CET", 3600)
}()

// See : une page a lu l'offre m sur Alumni. Gardée si elle est plus récente que la dernière connue.
// La date doit être plausible : ni dans le futur, ni plus vieille que MaxOfferAge (une offre de plus
// de 6 mois n'est plus d'actualité). Une valeur inventée ne bloque rien longtemps : la prochaine
// vraie offre, publiée plus tard, la remplace.
func (o *Offers) See(m OfferMark) (*OfferMark, error) {
	if m.ID < 1 || m.ID > 1e12 {
		return nil, errors.New("numéro d’offre invalide")
	}
	t, err := time.ParseInLocation(atLayout, m.At, paris)
	if err != nil {
		return nil, errors.New("date d’offre invalide")
	}
	now := o.now()
	if t.After(now.Add(maxAhead)) || t.Before(now.AddDate(0, -MaxOfferMonths, 0)) {
		return nil, errors.New("date d’offre invraisemblable")
	}
	m.At = t.Format(atLayout)
	o.mu.Lock()
	defer o.mu.Unlock()
	if m.newer(o.st.Latest) {
		prev := o.st.Latest
		o.st.Latest = &m
		if err := o.save(); err != nil {
			o.st.Latest = prev
			return nil, err
		}
	}
	cur := *o.st.Latest
	return &cur, nil
}

// cityKey : la ville, sans accents ni majuscules, et son code postal.
func cityKey(c City) string {
	return foldName(c.City) + "|" + c.Zip
}

// foldName : minuscules, sans accents, « St » → « saint », tirets et apostrophes en espaces.
func foldName(s string) string {
	var b strings.Builder
	for _, r := range norm.NFD.String(strings.ToLower(s)) {
		switch {
		case unicode.Is(unicode.Mn, r):
		case unicode.IsLetter(r) || unicode.IsDigit(r):
			b.WriteRune(r)
		default:
			b.WriteByte(' ')
		}
	}
	words := strings.Fields(b.String())
	for i, w := range words {
		switch w {
		case "st":
			words[i] = "saint"
		case "ste":
			words[i] = "sainte"
		}
	}
	return strings.Join(words, " ")
}

// Places situe les villes demandées, dans l'ordre (nil : introuvable, ou pas encore cherchée).
// Une ville inconnue n'est cherchée que si allow() le permet (plafond global), et au plus
// maxLookups par appel, quatre à la fois : les autres le seront au suivant.
func (o *Offers) Places(ctx context.Context, cities []City, allow func() bool) []*Place {
	out := make([]*Place, len(cities))
	type ask struct {
		i   int
		key string
		c   City
	}
	var todo []ask
	for i, c := range cities {
		c.City = strings.TrimSpace(c.City)
		if !zipRE.MatchString(c.Zip) {
			c.Zip = ""
		}
		if c.City == "" && c.Zip == "" || utf8Len(c.City) > 80 {
			continue
		}
		key := cityKey(c)
		if p, known := o.cached(key); known {
			out[i] = clonePlace(p)
			continue
		}
		todo = append(todo, ask{i, key, c})
	}
	var wg sync.WaitGroup
	sem := make(chan struct{}, 4)
	asked := map[string]bool{}
	for _, a := range todo {
		if asked[a.key] {
			continue // même ville deux fois : une seule recherche
		}
		if len(asked) >= maxLookups || (allow != nil && !allow()) {
			break
		}
		asked[a.key] = true
		wg.Add(1)
		sem <- struct{}{}
		go func(a ask) {
			defer wg.Done()
			defer func() { <-sem }()
			o.lookup(ctx, a.key, a.c)
		}(a)
	}
	wg.Wait()
	for _, a := range todo {
		if p, known := o.cached(a.key); known {
			out[a.i] = clonePlace(p)
		}
	}
	return out
}

func clonePlace(p *Place) *Place {
	if p == nil {
		return nil
	}
	cp := *p
	return &cp
}

func utf8Len(s string) int { return len([]rune(s)) }

func (o *Offers) cached(key string) (*Place, bool) {
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.known(key)
}

// known : la ville est-elle déjà située (ou introuvable depuis moins d'un jour) ? Verrou tenu.
func (o *Offers) known(key string) (*Place, bool) {
	if p, ok := o.st.Places[key]; ok {
		return p, true
	}
	if t, ok := o.misses[key]; ok {
		if o.now().Sub(t) < missTTL {
			return nil, true
		}
		delete(o.misses, key)
	}
	return nil, false
}

// lookup : une seule recherche à la fois par ville ; une panne n'est pas retenue (on recherchera).
func (o *Offers) lookup(ctx context.Context, key string, c City) (*Place, bool) {
	o.mu.Lock()
	if p, ok := o.known(key); ok {
		o.mu.Unlock()
		return p, true
	}
	if ch, busy := o.inflight[key]; busy {
		o.mu.Unlock()
		select {
		case <-ch:
		case <-ctx.Done():
			return nil, false
		}
		return o.cached(key)
	}
	ch := make(chan struct{})
	o.inflight[key] = ch
	o.mu.Unlock()

	p, err := o.Geocode(ctx, c)

	o.mu.Lock()
	defer o.mu.Unlock()
	delete(o.inflight, key)
	close(ch)
	if err != nil {
		return nil, false
	}
	if p == nil {
		if len(o.misses) >= maxCitiesKept {
			o.misses = map[string]time.Time{}
		}
		o.misses[key] = o.now()
		return nil, true
	}
	// Plafond atteint (très au-delà de l'usage) : la ville est rendue sans être gardée. Les villes
	// déjà situées restent : rien ne peut vider ce qui sert à tout le monde.
	if len(o.st.Places) < maxCitiesKept {
		o.st.Places[key] = p
		o.save() // une écriture manquée sera refaite à la prochaine ville
	}
	return p, true
}

// ------------------------------------------------------------- geo.api.gouv.fr

var geoClient = &http.Client{Timeout: 6 * time.Second}

type commune struct {
	Nom    string `json:"nom"`
	Code   string `json:"code"`
	Dep    string `json:"codeDepartement"`
	Reg    string `json:"codeRegion"`
	Centre *struct {
		Coordinates []float64 `json:"coordinates"` // longitude, latitude
	} `json:"centre"`
}

var outreMer = map[string]string{"971": "Guadeloupe", "972": "Martinique", "973": "Guyane", "974": "La Réunion", "976": "Mayotte"}

func (o *Offers) geoAPI(ctx context.Context, c City) (*Place, error) {
	ask := func(q url.Values) ([]commune, error) {
		q.Set("fields", "nom,code,codeDepartement,codeRegion,centre")
		q.Set("boost", "population")
		q.Set("limit", "8")
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://geo.api.gouv.fr/communes?"+q.Encode(), nil)
		if err != nil {
			return nil, err
		}
		req.Header.Set("Accept", "application/json")
		req.Header.Set("User-Agent", "ISIS-Hub")
		res, err := geoClient.Do(req)
		if err != nil {
			return nil, err
		}
		defer res.Body.Close()
		if res.StatusCode != http.StatusOK {
			return nil, fmt.Errorf("geo.api.gouv.fr : HTTP %d", res.StatusCode)
		}
		var list []commune
		if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&list); err != nil {
			return nil, err
		}
		return list, nil
	}
	want := foldName(c.City)
	if c.Zip != "" {
		list, err := ask(url.Values{"codePostal": {c.Zip}})
		if err != nil {
			return nil, err
		}
		if m := pickCommune(list, want, true); m != nil {
			return toPlace(*m), nil
		}
	}
	if want == "" {
		return nil, nil
	}
	list, err := ask(url.Values{"nom": {c.City}})
	if err != nil {
		return nil, err
	}
	if m := pickCommune(list, want, false); m != nil {
		return toPlace(*m), nil
	}
	return nil, nil
}

// pickCommune : la commune qui porte ce nom (la plus peuplée d'abord, l'API les trie ainsi). Avec un
// code postal, une seule commune suffit même si le nom diffère (« Paris 15 » → Paris).
func pickCommune(list []commune, want string, byZip bool) *commune {
	for i := range list {
		if foldName(list[i].Nom) == want {
			return &list[i]
		}
	}
	if byZip && len(list) == 1 {
		return &list[0]
	}
	return nil
}

func toPlace(m commune) *Place {
	p := &Place{ID: "fr:" + m.Code, N: m.Nom, Dep: m.Dep, Reg: m.Reg}
	if name, ok := outreMer[m.Dep]; ok {
		p.ID, p.Zone, p.Pays = "om:"+foldName(m.Nom), "om", name
		return p
	}
	if m.Centre != nil && len(m.Centre.Coordinates) == 2 {
		x, y := MapXY(m.Centre.Coordinates[1], m.Centre.Coordinates[0])
		p.X, p.Y = &x, &y
	}
	return p
}

// MapXY : un point (latitude, longitude) dans le repère de la carte de la rubrique (web/js/stages/
// geo.js) : Lambert 93 en kilomètres, décalé (ajusté sur les villes de la carte, à 0,2 près).
func MapXY(lat, lon float64) (float64, float64) {
	e, n := lambert93(lat, lon)
	return math.Round((e/1000-89.983)*10) / 10, math.Round((7129.744-n/1000)*10) / 10
}

// lambert93 : projection officielle de la France métropolitaine (RGF93, EPSG:2154), en mètres.
func lambert93(lat, lon float64) (float64, float64) {
	const (
		e  = 0.0818191910428158
		n  = 0.7256077650532670
		c  = 11754255.426096
		xs = 700000.0
		ys = 12655612.049876
	)
	phi := lat * math.Pi / 180
	l := math.Log(math.Tan(math.Pi/4+phi/2) * math.Pow((1-e*math.Sin(phi))/(1+e*math.Sin(phi)), e/2))
	r := c * math.Exp(-n*l)
	g := n * (lon - 3) * math.Pi / 180
	return xs + r*math.Sin(g), ys - r*math.Cos(g)
}
