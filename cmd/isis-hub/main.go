// isis-hub : sert l'appli ISIS Hub, son relais aveugle et les calendriers filtrés, dans un seul binaire.
//
//	isis-hub                  démarre le serveur (variables d'environnement ci-dessous)
//	isis-hub manifest         affiche les empreintes des fichiers intégrés
//	isis-hub verify <url>     compare un site en ligne à ce binaire, fichier par fichier
//	isis-hub healthcheck      vérifie que le serveur local répond (sonde Docker)
//
// Variables : ADDR (:8080), PUBLIC_ORIGIN (https://hub.exemple.fr), TRUST_PROXY (1 derrière un
// proxy inverse), MAX_CONNS_PER_IP (8), MAX_CONNS (2000), MAX_STREAMS (64), DATA_DIR (data) pour les
// retours et la répartition des classes, ADMIN_USERS (identifiants universitaires administrateurs,
// séparés par des virgules ; vide = pas d'administration), VAULT_PEPPER (secret du serveur, voir
// feedback/vaultkey.go). CAS_URL ne sert qu'aux tests (faux CAS).
package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
	_ "time/tzdata" // heure de Paris dans l'image (FROM scratch, sans fuseaux) : jours des événements, calendriers

	"isishub/internal/bde"
	"isishub/internal/calendar"
	"isishub/internal/cas"
	"isishub/internal/crous"
	"isishub/internal/feedback"
	"isishub/internal/mailimage"
	"isishub/internal/migration" // MIGRATION (temporaire) : voir internal/migration/RETRAIT.md
	"isishub/internal/salaires"
	"isishub/internal/site"
	"isishub/internal/stages"
	"isishub/internal/wisp"
	"isishub/web"
)

// Version est fixée à la compilation (-ldflags "-X main.Version=…").
var Version = "dev"

// Portals : les seules destinations que le relais accepte. Liste fixe, compilée dans le binaire.
var Portals = []string{
	"auth.univ-jfc.fr:443",      // CAS (connexion)
	"adecampus.univ-jfc.fr:443", // ADE (emploi du temps)
	"mail.univ-jfc.fr:443",      // BlueMind (messagerie)
	"moodle.univ-jfc.fr:443",    // Moodle
	"alumni.univ-jfc.fr:443",    // Alumni (offres de stage de l'école)
	"bbb.univ-jfc.fr:443",       // visio de l'université (BigBlueButton)
}

func env(name, def string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return def
}

func envInt(name string, def int) int {
	n, err := strconv.Atoi(os.Getenv(name))
	if err != nil || n <= 0 {
		return def
	}
	return n
}

func main() {
	log.SetFlags(0)
	cmd := "serve"
	if len(os.Args) > 1 {
		cmd = os.Args[1]
	}
	var err error
	switch cmd {
	case "serve":
		err = serve()
	case "manifest":
		err = printManifest()
	case "verify":
		if len(os.Args) < 3 {
			err = errors.New("usage : isis-hub verify https://adresse-du-site/")
		} else {
			err = verify(os.Args[2])
		}
	case "healthcheck":
		err = healthcheck()
	default:
		err = fmt.Errorf("commande inconnue : %s", cmd)
	}
	if err != nil {
		log.Println("isis-hub :", err)
		os.Exit(1)
	}
}

func newSite() (*site.Site, error) {
	origin := strings.TrimRight(os.Getenv("PUBLIC_ORIGIN"), "/")
	connect := ""
	switch {
	case strings.HasPrefix(origin, "https://"):
		connect = "wss://" + strings.TrimPrefix(origin, "https://")
	case strings.HasPrefix(origin, "http://"):
		connect = "ws://" + strings.TrimPrefix(origin, "http://")
	}
	return site.New(web.Files, site.Options{Version: Version, ConnectTo: connect, HSTS: strings.HasPrefix(origin, "https://")})
}

// minPepper : longueur minimale de VAULT_PEPPER (« openssl rand -base64 48 » en donne 64).
const minPepper = 32

// checkProduction : le serveur refuse de démarrer plutôt que de tourner moins protégé. Sans
// VAULT_PEPPER, la clé des sauvegardes serait dans le dossier de données : une copie du volume
// suffirait à les relier à chaque identifiant. Sans PUBLIC_ORIGIN en https, ni cookies « Secure »,
// ni HSTS, ni contrôle strict de l'origine. Seul un essai sur cette machine (localhost) se passe
// de https ; DEV=1 (poste de développement) lève les deux exigences.
func checkProduction(origin, pepper string, dev bool) error {
	if dev {
		return nil
	}
	if len(pepper) < minPepper {
		return fmt.Errorf("VAULT_PEPPER manquant ou trop court (%d caractères au moins) : le générer une fois avec « openssl rand -base64 48 », hors du dossier de données (DEV=1 pour un poste de développement)", minPepper)
	}
	u, err := url.Parse(origin)
	if origin == "" || err != nil || u.Host == "" {
		return errors.New("PUBLIC_ORIGIN manquant : l'adresse publique du site, par ex. https://hub.exemple.fr (DEV=1 pour un poste de développement)")
	}
	local := u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1" || u.Hostname() == "::1"
	if u.Scheme != "https" && !(u.Scheme == "http" && local) {
		return errors.New("PUBLIC_ORIGIN doit être en https (seul un essai sur localhost peut être en http)")
	}
	return nil
}

// app : le serveur assemblé (routes, services, fichiers de données), sans écouter de port. serve
// l'écoute ; les tests de routes (main_test.go) l'interrogent directement.
type app struct {
	handler http.Handler
	site    *site.Site
	flush   func() // compteurs et examens écrits sur le disque (arrêt)
	admins  int
}

// build assemble le serveur d'après l'environnement (voir l'en-tête du fichier).
func build() (*app, error) {
	s, err := newSite()
	if err != nil {
		return nil, err
	}
	// Réglages communs à tous les services, lus une fois.
	origin := strings.TrimRight(os.Getenv("PUBLIC_ORIGIN"), "/")
	pepper := os.Getenv("VAULT_PEPPER")
	if err := checkProduction(origin, pepper, os.Getenv("DEV") == "1"); err != nil {
		return nil, err
	}
	var origins []string
	if origin != "" {
		origins = []string{origin}
	}
	dataDir := env("DATA_DIR", "data")
	trustProxy := os.Getenv("TRUST_PROXY") == "1"
	secure := strings.HasPrefix(origin, "https://")
	casURL := env("CAS_URL", "https://auth.univ-jfc.fr")
	// Au plus 8 validations à la fois auprès du CAS de l'université, pour tout le serveur (cas.Limit).
	casValidate := cas.Limit(cas.Validator(casURL, cas.ENTService), 8, 5*time.Second)
	relay := wisp.New(wisp.Config{
		Targets:        Portals,
		AllowedOrigins: origins,
		TrustProxy:     trustProxy,
		MaxConnsPerIP:  envInt("MAX_CONNS_PER_IP", 96), // tout un campus peut sortir par une adresse
		MaxConns:       envInt("MAX_CONNS", 2000),
		MaxStreams:     envInt("MAX_STREAMS", 16),
	})

	// Répartition des emplois du temps : celle livrée avec le code, remplacée par celle de
	// l'administration si elle existe.
	rawClasses, err := web.Files.ReadFile("data/classes.json")
	if err != nil {
		return nil, err
	}
	var defaults calendar.Data
	if err := json.Unmarshal(rawClasses, &defaults); err != nil {
		return nil, fmt.Errorf("classes.json : %w", err)
	}
	if err := migration.Start(dataDir, pepper); err != nil { // MIGRATION (temporaire) : import en attente, avant toute donnée
		return nil, err
	}
	store, err := feedback.Open(dataDir)
	if err != nil {
		return nil, fmt.Errorf("retours : %w", err)
	}
	content, err := feedback.OpenContent(dataDir, defaults)
	if err != nil {
		return nil, fmt.Errorf("contenu : %w", err)
	}
	// VAULT_PEPPER : secret du serveur, gardé hors du dossier de données. Sauvegardes anonymes sous
	// une clé de compte tirée du poivre et de l'identité CAS, jamais du mot de passe (voir
	// feedback/vaultkey.go). Ce qui dérivait du mot de passe jusqu'à la 3.1.1 est effacé ici.
	if err := feedback.PurgePasswordDerived(dataDir); err != nil {
		return nil, fmt.Errorf("coffre (effacement des anciennes sauvegardes) : %w", err)
	}
	vaultStore, err := feedback.OpenVaultStore(dataDir, pepper)
	if err != nil {
		return nil, fmt.Errorf("coffre : %w", err)
	}
	vaultKey, err := feedback.VaultAccountKey(dataDir, pepper)
	if err != nil {
		return nil, fmt.Errorf("clé des sauvegardes : %w", err)
	}
	if n := envInt("VAULT_MAX_BYTES", 0); n > 0 {
		vaultStore.MaxBytes = int64(n)
	}
	stats, err := feedback.OpenStats(dataDir)
	if err != nil {
		return nil, fmt.Errorf("statistiques : %w", err)
	}
	exams, err := feedback.OpenExams(dataDir)
	if err != nil {
		return nil, fmt.Errorf("examens signalés : %w", err)
	}
	// Calendriers filtrés par groupe, langue et parcours (abonnement des agendas).
	calendars := calendar.New(content.Classes())
	calendars.TrustProxy = trustProxy
	content.OnChange = calendars.SetData
	// Dates des semestres d'après ADE (internal/calendar/semesters.go) : lues en arrière-plan dès le
	// démarrage ; jamais pendant les tests (pas de réseau).
	calendars.AutoDates = !testing.Testing()
	content.Resolve = calendars.Resolve
	calendars.Warm()

	var admins []string
	for _, u := range strings.Split(os.Getenv("ADMIN_USERS"), ",") {
		if u = strings.TrimSpace(u); u != "" {
			admins = append(admins, u)
		}
	}
	// Événements du BDE : publiés par les comptes du BDE que l'administration ajoute (empreintes
	// d'identifiants seulement), montrés à tous dans l'emploi du temps.
	bdeStore, err := bde.Open(dataDir, pepper)
	if err != nil {
		return nil, fmt.Errorf("BDE : %w", err)
	}
	api := feedback.New(feedback.Config{
		Store:       store,
		Content:     content,
		Stats:       stats,
		Vault:       vaultStore,
		VaultKey:    vaultKey,
		Exams:       exams,
		AdminUsers:  admins,
		CASValidate: casValidate,
		IsBDE: func(user string) bool {
			_, ok := bdeStore.IsMember(user)
			return ok
		},
		AllowedOrigins: origins,
		TrustProxy:     trustProxy,
		SecureCookie:   secure,
	})

	// Rubrique Stages : fermée tant que l'administration ne l'ouvre pas (données déposées en JSON).
	stagesStore, err := stages.Open(dataDir)
	if err != nil {
		return nil, fmt.Errorf("stages : %w", err)
	}
	// Offres de l'école : lues sur Alumni par chaque page ; ici, la dernière vue et les villes situées.
	stagesOffers, err := stages.OpenOffers(dataDir)
	if err != nil {
		return nil, fmt.Errorf("offres de stage : %w", err)
	}
	stagesAPI := (&stages.Service{
		Store:          stagesStore,
		Offers:         stagesOffers,
		CASValidate:    casValidate,
		IsAdmin:        api.IsAdmin,
		IsAdminUser:    api.IsAdminUser,
		AllowedOrigins: origins,
		TrustProxy:     trustProxy,
		SecureCookie:   secure,
	}).Init()

	// Simulateur de salaire : fermé tant que l'administration ne l'ouvre pas. Les réponses du
	// sondage restent sur le serveur, la page ne reçoit que des groupes d'au moins 5 réponses.
	salairesStore, err := salaires.Open(dataDir)
	if err != nil {
		return nil, fmt.Errorf("salaires : %w", err)
	}
	salairesAPI := (&salaires.Service{
		Store:          salairesStore,
		CASValidate:    casValidate,
		IsAdmin:        api.IsAdmin,
		IsAdminUser:    api.IsAdminUser,
		AllowedOrigins: origins,
		TrustProxy:     trustProxy,
		SecureCookie:   secure,
	}).Init()

	bdeAPI := (&bde.Service{
		Store:          bdeStore,
		CASValidate:    casValidate,
		IsAdmin:        api.IsAdmin,
		AllowedOrigins: origins,
		TrustProxy:     trustProxy,
		SecureCookie:   secure,
	}).Init()

	mux := http.NewServeMux()
	mux.Handle("/api/bde/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.Headers(w.Header())
		bdeAPI.ServeHTTP(w, r)
	}))
	migration.Mount(mux, migration.Config{ // MIGRATION (temporaire) : rien sans MIGRATION=1
		Dir: dataDir, Pepper: pepper, IsAdmin: api.IsAdmin, AllowedOrigins: origins, TrustProxy: trustProxy,
		Headers: s.Headers, Flush: func() { stats.Flush(); exams.Flush() },
	})
	mux.Handle("/wisp/", relay)
	// Images d'un mail, à la demande de l'étudiant : le serveur les va chercher (l'expéditeur ne
	// voit pas son adresse IP), sans rien garder ; la page ne charge toujours rien d'ailleurs.
	images := mailimage.New(mailimage.Config{AllowedOrigins: origins, TrustProxy: trustProxy})
	mux.Handle("/api/mail/image", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.Headers(w.Header())
		images.ServeHTTP(w, r)
	}))
	mux.Handle("/api/stages/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.Headers(w.Header())
		stagesAPI.ServeHTTP(w, r)
	}))
	mux.Handle("/api/salaires/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.Headers(w.Header())
		salairesAPI.ServeHTTP(w, r)
	}))
	mux.Handle("/calendar/", calendars)
	// Page d'administration : elle n'existe que pour une session administrateur. Sinon, retour à
	// l'accueil avec « #admin » : si l'étudiant connecté figure dans ADMIN_USERS, la page fait
	// valider son identité par le CAS (voir internal/feedback/cas.go) puis revient ici.
	adminPage := func(w http.ResponseWriter, r *http.Request) {
		if !api.IsAdmin(r) {
			w.Header().Set("Cache-Control", "no-store")
			http.Redirect(w, r, "/#admin", http.StatusFound)
			return
		}
		r2 := r.Clone(r.Context())
		r2.URL.Path = "/admin.html"
		s.ServeHTTP(w, r2)
	}
	mux.HandleFunc("/admin", adminPage)
	// /admin.html est servi comme tout fichier du manifeste : Transparence et « isis-hub verify »
	// doivent pouvoir comparer son empreinte. Son code est public (dépôt) ; tout ce qu'il affiche
	// passe par /api/admin/, qui exige la session d'administration.
	mux.Handle("/api/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.Headers(w.Header())
		api.ServeHTTP(w, r)
	}))
	// Menu public du Resto U' de Castres, relu au plus toutes les 15 minutes ; une semaine de menus
	// déjà vus est gardée dans DATA_DIR/crous.json (les sources ne donnent que celui du jour).
	menus := crous.New()
	if err := menus.Persist(filepath.Join(dataDir, "crous.json")); err != nil {
		log.Printf("menus du CROUS : %v (historique repris de zéro)", err)
	}
	mux.Handle("/api/crous", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.Headers(w.Header())
		menus.ServeHTTP(w, r)
	}))
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		io.WriteString(w, "ok\n")
	})
	mux.Handle("/", s)
	return &app{
		handler: mux,
		site:    s,
		flush: func() {
			stats.Flush() // compteurs du jour écrits avant l'arrêt
			exams.Flush()
		},
		admins: len(admins),
	}, nil
}

func serve() error {
	a, err := build()
	if err != nil {
		return err
	}
	srv := &http.Server{
		Addr:              env("ADDR", ":8080"),
		Handler:           a.handler,
		ReadHeaderTimeout: 10 * time.Second,
		// Corps envoyé goutte à goutte, réponse jamais lue : la connexion ne reste pas ouverte
		// indéfiniment. Sans effet sur le relais : upgrade() lève ces délais après la réponse 101.
		ReadTimeout:    30 * time.Second,
		WriteTimeout:   120 * time.Second, // large : libcurl.wasm (1,4 Mo) sur un réseau mobile lent
		IdleTimeout:    120 * time.Second,
		MaxHeaderBytes: 32 << 10,
		ErrorLog:       log.New(io.Discard, "", 0), // aucun journal de requête, même en erreur
	}
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	// Arrêt (mise à jour, redémarrage) : le processus attend que tout soit écrit avant de sortir.
	// ListenAndServe rend la main dès l'appel à Shutdown : sans cette attente, les dernières
	// secondes (compteurs, examens) pouvaient être perdues.
	flushed := make(chan struct{})
	go func() {
		defer close(flushed)
		<-stop
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		srv.Shutdown(ctx)
		a.flush()
	}()
	// Seule ligne écrite par le serveur : de quoi comparer avec le dépôt, rien sur les visiteurs.
	admin := "administration désactivée"
	if a.admins > 0 {
		admin = fmt.Sprintf("administration : %d identifiant(s)", a.admins)
	}
	log.Printf("ISIS Hub %s sur %s · empreinte %s · %d fichiers · relais limité à %s · %s",
		Version, srv.Addr, a.site.Manifest.Fingerprint, len(a.site.Manifest.Files), strings.Join(Portals, ", "), admin)
	if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	<-flushed
	return nil
}

func printManifest() error {
	s, err := newSite()
	if err != nil {
		return err
	}
	names := make([]string, 0, len(s.Manifest.Files))
	for n := range s.Manifest.Files {
		names = append(names, n)
	}
	sort.Strings(names)
	for _, n := range names {
		fmt.Printf("%s  %s\n", s.Manifest.Files[n], n)
	}
	fmt.Printf("\nempreinte globale : %s\n", s.Manifest.Fingerprint)
	return nil
}

func get(client *http.Client, url string) ([]byte, error) {
	res, err := client.Get(url)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("HTTP %d", res.StatusCode)
	}
	return io.ReadAll(io.LimitReader(res.Body, 64<<20))
}

// verify télécharge chaque fichier du site en ligne et compare son empreinte à celle du binaire.
func verify(base string) error {
	base = strings.TrimRight(base, "/") + "/"
	s, err := newSite()
	if err != nil {
		return err
	}
	client := &http.Client{Timeout: 30 * time.Second}
	raw, err := get(client, base+"manifest.json")
	if err != nil {
		return fmt.Errorf("manifest.json : %w", err)
	}
	var remote site.Manifest
	if err := json.Unmarshal(raw, &remote); err != nil {
		return fmt.Errorf("manifest.json illisible : %w", err)
	}
	bad := 0
	names := make([]string, 0, len(s.Manifest.Files))
	for n := range s.Manifest.Files {
		names = append(names, n)
	}
	for n := range remote.Files {
		if _, ok := s.Manifest.Files[n]; !ok {
			names = append(names, n)
		}
	}
	sort.Strings(names)
	for _, n := range names {
		want, known := s.Manifest.Files[n]
		body, err := get(client, base+n)
		switch {
		case !known:
			fmt.Printf("✗ %s : servi en ligne mais absent du code\n", n)
			bad++
		case err != nil:
			fmt.Printf("✗ %s : %v\n", n, err)
			bad++
		default:
			sum := sha256.Sum256(body)
			if got := hex.EncodeToString(sum[:]); got != want {
				fmt.Printf("✗ %s : contenu différent\n", n)
				bad++
			} else {
				fmt.Printf("✓ %s\n", n)
			}
		}
	}
	if remote.Fingerprint != s.Manifest.Fingerprint {
		fmt.Printf("✗ empreinte annoncée %s ≠ %s\n", remote.Fingerprint, s.Manifest.Fingerprint)
		bad++
	}
	if bad > 0 {
		return fmt.Errorf("%d écart(s) : le site ne sert pas exactement ce code", bad)
	}
	fmt.Printf("\nLe site sert exactement ce code (%d fichiers, empreinte %s).\n", len(names), s.Manifest.Fingerprint)
	return nil
}

func healthcheck() error {
	addr := env("ADDR", ":8080")
	if strings.HasPrefix(addr, ":") {
		addr = "127.0.0.1" + addr
	}
	client := &http.Client{Timeout: 3 * time.Second}
	_, err := get(client, "http://"+addr+"/healthz")
	return err
}
