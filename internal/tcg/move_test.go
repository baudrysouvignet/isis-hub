package tcg

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"
)

var shownCodeRE = regexp.MustCompile(`^ISIS(-[0-9A-HJKMNP-TV-Z]{5}){5}$`)

// Code de récupération : créé pour son propre compte seulement, gardé en empreinte, utilisable une
// fois, et le dernier annule les précédents.
func TestRecoveryCode(t *testing.T) {
	g, _, ps := liveGame(t)
	a, b := ps[0], ps[1]
	if _, err := g.NewRecovery(a, "b"); err == nil {
		t.Fatal("code créé avec l'identifiant d'un autre joueur")
	}
	if _, err := g.NewRecovery(a, ""); err == nil {
		t.Fatal("code créé sans identifiant confirmé")
	}
	code, err := g.NewRecovery(a, " A ")
	if err != nil || !shownCodeRE.MatchString(code) {
		t.Fatalf("code : %q, %v", code, err)
	}
	norm := NormalizeRecovery(code)
	p := g.st.Players[a]
	if p.Recover == "" || strings.Contains(p.Recover, norm) || p.RecoverAt.IsZero() {
		t.Fatalf("empreinte gardée : %+v", p.Recover)
	}
	raw := g.marshalForTest(t)
	if strings.Contains(raw, norm) || strings.Contains(raw, code) {
		t.Fatal("le code est écrit dans tcg.json")
	}
	v := playerView(t, g, a)
	if v.Me.RecoverAt.IsZero() {
		t.Fatal("la vue ne dit pas qu'un code existe")
	}

	// Saisie : minuscules, espaces, sans « ISIS- », O pour 0 et I ou L pour 1.
	typed := strings.ToLower(strings.ReplaceAll(strings.TrimPrefix(code, "ISIS-"), "-", " "))
	typed = strings.NewReplacer("0", "o", "1", "l").Replace(typed)
	if NormalizeRecovery(typed) != norm || NormalizeRecovery("isis-"+typed) != norm {
		t.Fatalf("saisie %q non reconnue", typed)
	}
	for _, bad := range []string{"", "ISIS", norm[:24], norm + "A", norm[:24] + "U", norm[:24] + "é"} {
		if NormalizeRecovery(bad) != "" {
			t.Fatalf("%q accepté", bad)
		}
	}

	// Le code se revoit autant de fois qu'on veut, pour son propre identifiant seulement.
	for i := 0; i < 3; i++ {
		if again, at, saved, err := g.MyRecovery(a, "A"); err != nil || again != code || !at.Equal(p.RecoverAt) || saved {
			t.Fatalf("revoir le code : %q %v %v %v", again, at, saved, err)
		}
	}
	if _, _, _, err := g.MyRecovery(a, "b"); err == nil {
		t.Fatal("code revu avec l'identifiant d'un autre joueur")
	}
	if _, _, _, err := g.MyRecovery(b, "b"); err == nil {
		t.Fatal("code revu alors qu'il n'y en a pas")
	}
	if p.RecoverEnc == "" || strings.Contains(p.RecoverEnc, norm) {
		t.Fatalf("copie chiffrée : %q", p.RecoverEnc)
	}
	// Code de la 3.2.1 (empreinte seulement) : il marche encore, mais ne se réaffiche pas.
	enc := p.RecoverEnc
	p.RecoverEnc = ""
	if _, _, _, err := g.MyRecovery(a, "a"); err == nil || !strings.Contains(err.Error(), "3.2.2") {
		t.Fatalf("ancien code : %v", err)
	}
	p.RecoverEnc = enc

	// Un nouveau code annule l'ancien ; un code ne sert qu'une fois.
	code2, _ := g.NewRecovery(a, "a")
	if again, _, _, _ := g.MyRecovery(a, "a"); again != code2 {
		t.Fatalf("le code revu n'est pas le dernier : %q", again)
	}
	if _, err := g.RedeemRecovery(code); err == nil {
		t.Fatal("l'ancien code sert encore")
	}
	if pid, err := g.RedeemRecovery(code2); err != nil || pid != a {
		t.Fatalf("code du joueur : %q, %v", pid, err)
	}
	if _, err := g.RedeemRecovery(code2); err == nil {
		t.Fatal("code utilisé deux fois")
	}
	if g.st.Players[a].Recover != "" || g.st.Players[a].RecoverEnc != "" {
		t.Fatal("code gardé après usage")
	}

	// Compteurs de l'administration : b relié à une adresse, a avec un code.
	g.LinkMail(b, "bob.b@etud.univ-jfc.fr")
	g.NewRecovery(a, "a")
	m := g.AdminOverview().Move
	if m.Players != 2 || m.Mail != 1 || m.Code != 1 || m.Neither != 0 {
		t.Fatalf("compteurs : %+v", m)
	}
	c := mustJoin(t, g, "c", "Chloé C.")
	g.st.Players[c].Seen = g.now()
	if m := g.AdminOverview().Move; m.Neither != 1 || m.NeitherActive != 1 {
		t.Fatalf("compte sans adresse ni code : %+v", m)
	}
}

// Les phases : préparation (aperçu de l'administrateur), annonce (visible de tous, le jeu continue),
// migration (lecture seule), déménagé (figé, adresse du nouveau site exigée).
func TestMovePhases(t *testing.T) {
	g, clk, ps := liveGame(t)
	a, b := ps[0], ps[1]
	g.st.Players[b].Admin = true
	if playerView(t, g, a).Move != nil || g.PublicView().Move != nil {
		t.Fatal("encart montré en préparation")
	}
	if mv := playerView(t, g, b).Move; mv == nil || !mv.Preview || mv.Phase != "" {
		t.Fatalf("aperçu de l'administrateur : %+v", mv)
	}
	at := clk.now().Add(5 * 24 * time.Hour)
	for _, bad := range []Move{
		{Phase: "bientot", At: at},
		{Phase: MoveAnnounce},
		{Phase: MoveMoved, At: at},
		{Phase: MoveAnnounce, At: at, URL: "tcg.exemple.fr"},
		{Phase: MoveAnnounce, At: at, URL: "http://tcg.exemple.fr"},
		{Phase: MoveAnnounce, At: at, URL: "javascript:alert(1)"},
		{Phase: MoveAnnounce, At: at, URL: "https://moi:secret@tcg.exemple.fr"},
		{Phase: MoveAnnounce, At: at, URL: "https://" + strings.Repeat("a", 200) + ".fr"},
	} {
		if err := g.SaveMove(bad); err == nil {
			t.Fatalf("phase acceptée : %+v", bad)
		}
	}

	// Annonce : tout le monde la voit, la page publique aussi, et le jeu continue.
	if err := g.SaveMove(Move{Phase: MoveAnnounce, At: at, URL: " https://tcg.exemple.fr "}); err != nil {
		t.Fatal(err)
	}
	for _, pid := range ps {
		mv := playerView(t, g, pid).Move
		if mv == nil || mv.Preview || mv.Phase != MoveAnnounce || !mv.At.Equal(at) || mv.URL != "https://tcg.exemple.fr" {
			t.Fatalf("annonce vue par %s : %+v", pid, mv)
		}
	}
	if mv := g.PublicView().Move; mv == nil || mv.Phase != MoveAnnounce {
		t.Fatalf("annonce sur la page publique : %+v", mv)
	}
	noNulls(t, "page publique pendant l'annonce", g.PublicView())
	if _, err := g.OpenBooster(a); err != nil {
		t.Fatalf("booster pendant l'annonce : %v", err)
	}
	if m := g.AdminOverview().Move; m.Phase != MoveAnnounce || m.Since.IsZero() || !m.At.Equal(at) {
		t.Fatalf("phase dans l'administration : %+v", m)
	}

	// Migration : lecture seule. Ni nouveau joueur, ni code, ni vague imprimée, ni image effacée.
	g.SaveWave(WaveInput{ReleaseAt: clk.now().Add(time.Hour), Size: 10})
	if err := g.SaveMove(Move{Phase: MoveFrozen, At: at}); err != nil {
		t.Fatal(err)
	}
	if _, _, err := g.Join("nouveau", "Nina N."); err == nil {
		t.Fatal("nouveau joueur pendant la migration")
	}
	if _, _, err := g.Join("a", "Alice A."); err != nil {
		t.Fatalf("un joueur existant se reconnecte : %v", err)
	}
	if _, err := g.NewRecovery(a, "a"); err == nil {
		t.Fatal("code créé pendant la migration")
	}
	g.st.Players[a].Seen = time.Time{}
	if v := playerView(t, g, a); v.Me.BoosterReady || v.Me.ProposalsLeft != 0 || v.Move.Phase != MoveFrozen {
		t.Fatalf("vue pendant la migration : prêt %v, propositions %d, %+v", v.Me.BoosterReady, v.Me.ProposalsLeft, v.Move)
	}
	// Vague 2 arrivée à sa date (sans carte : sortie hors migration, elle serait repoussée d'un jour).
	w2 := g.st.Waves[len(g.st.Waves)-1]
	rel := w2.ReleaseAt
	// Une carte bloquée depuis longtemps : sa photo serait effacée du stockage (partagé avec le
	// nouveau site, avec R2).
	var old *Card
	for _, c := range g.st.Cards {
		old = c
		break
	}
	old.Status, old.Decided = StatusBlocked, clk.now().Add(-30*24*time.Hour)
	clk.add(2 * time.Hour)
	g.Tick()
	if w2.Printed || !w2.ReleaseAt.Equal(rel) {
		t.Fatal("vague traitée pendant la migration")
	}
	if old.Purged {
		t.Fatal("photo effacée pendant la migration")
	}

	// Déménagé : figé aussi ; retour en préparation : le jeu reprend (la bascule reste réversible).
	if err := g.SaveMove(Move{Phase: MoveMoved, At: at, URL: "https://tcg.exemple.fr"}); err != nil || !g.Frozen() {
		t.Fatalf("déménagé : %v", err)
	}
	if err := g.SaveMove(Move{}); err != nil || g.Frozen() || playerView(t, g, a).Move != nil {
		t.Fatalf("retour en préparation : %v", err)
	}
	g.Tick()
	if w2.ReleaseAt.Equal(rel) || !old.Purged {
		t.Fatal("la vague et le ménage ne reprennent pas après le retour")
	}
}

// Par l'API, pendant la migration : tout ce qui écrit est refusé, joueurs et administration, sauf la
// phase et la déconnexion.
func TestMoveFreezeHTTP(t *testing.T) {
	dir := t.TempDir()
	clk := &clock{t: time.Date(2026, 11, 24, 9, 0, 0, 0, Paris)}
	svc := newService(t, dir, clk)
	admin := &api{t: t, svc: svc, admin: true}
	admin.must("POST", "/api/tcg/admin/season", map[string]any{"enabled": true, "name": "Saison 1", "perDay": 3, "paceDays": 14, "runs": map[string]int{"commune": 0, "rare": 25, "epique": 10, "legendaire": 3, "unique": 1}}, 200)
	lea := &api{t: t, svc: svc}
	lea.must("POST", "/api/tcg/join", map[string]any{"ticket": "ST-lea-123456789", "pseudo": "Léa L."}, 200)
	at := clk.now().Add(72 * time.Hour)
	admin.must("POST", "/api/tcg/admin/move", map[string]any{"phase": "frozen", "at": at}, 200)
	for _, path := range []string{"/api/tcg/booster", "/api/tcg/advent", "/api/tcg/wish", "/api/tcg/trade/new", "/api/tcg/recover", "/api/tcg/recover/saved", "/api/tcg/leave", "/api/tcg/mail"} {
		if code, out := lea.do("POST", path, map[string]any{}); code != 409 || !strings.Contains(out["error"].(string), "lecture seule") {
			t.Fatalf("%s pendant la migration : %d %v", path, code, out)
		}
	}
	if code, _ := admin.do("POST", "/api/tcg/admin/wave", map[string]any{"n": 0, "releaseAt": at, "size": 10}); code != 409 {
		t.Fatalf("administration pendant la migration : %d", code)
	}
	nina := &api{t: t, svc: svc}
	if code, _ := nina.do("POST", "/api/tcg/join", map[string]any{"ticket": "ST-nina-123456789", "pseudo": "Nina N."}); code != 409 {
		t.Fatalf("inscription pendant la migration : %d", code)
	}
	lea.must("GET", "/api/tcg/state", nil, 200)
	// Revoir son code reste possible : il n'écrit rien (Léa n'en a pas : 404, pas 409).
	if code, _ := lea.do("POST", "/api/tcg/recover/show", map[string]any{"ticket": "ST-lea-123456789"}); code != 404 {
		t.Fatalf("revoir son code pendant la migration : %d", code)
	}
	lea.must("POST", "/api/tcg/logout", map[string]any{}, 200)
	admin.must("POST", "/api/tcg/admin/move", map[string]any{"phase": "", "at": at}, 200)
	nina.must("POST", "/api/tcg/join", map[string]any{"ticket": "ST-nina-123456789", "pseudo": "Nina N."}, 200)
}

// Par l'API : un ticket CAS neuf est exigé, et il doit être celui du compte de la session.
func TestRecoverHTTP(t *testing.T) {
	dir := t.TempDir()
	clk := &clock{t: time.Date(2026, 11, 24, 9, 0, 0, 0, Paris)}
	svc := newService(t, dir, clk)
	lea := &api{t: t, svc: svc}
	lea.must("POST", "/api/tcg/join", map[string]any{"ticket": "ST-lea-123456789", "pseudo": "Léa L."}, 200)
	lea.must("POST", "/api/tcg/recover", map[string]any{}, 400)
	lea.must("POST", "/api/tcg/recover", map[string]any{"ticket": "ST-x"}, 400)
	lea.must("POST", "/api/tcg/recover", map[string]any{"ticket": "ST-tom-123456789"}, 403) // le ticket d'un autre
	out := lea.must("POST", "/api/tcg/recover", map[string]any{"ticket": "ST-lea-987654321"}, 200)
	if !shownCodeRE.MatchString(out["code"].(string)) {
		t.Fatalf("code rendu : %v", out)
	}
	if st := lea.must("GET", "/api/tcg/state", nil, 200); st["me"].(map[string]any)["recoverSaved"] != nil {
		t.Fatal("code gardé avant de le dire")
	}
	shown := lea.must("POST", "/api/tcg/recover/show", map[string]any{"ticket": "ST-lea-555555555"}, 200)
	if shown["code"] != out["code"] || shown["saved"] != false {
		t.Fatalf("code revu : %v", shown)
	}
	lea.must("POST", "/api/tcg/recover/show", map[string]any{"ticket": "ST-tom-555555555"}, 403)
	lea.must("POST", "/api/tcg/recover/show", map[string]any{}, 400)
	lea.must("POST", "/api/tcg/recover/saved", nil, 200)
	if st := lea.must("GET", "/api/tcg/state", nil, 200); st["me"].(map[string]any)["recoverSaved"] != true {
		t.Fatal("« J'ai gardé mon code » pas retenu")
	}
	anon := &api{t: t, svc: svc}
	anon.must("POST", "/api/tcg/recover", map[string]any{"ticket": "ST-lea-123456789"}, 401)
	for i := 0; i < 5; i++ {
		lea.do("POST", "/api/tcg/recover", map[string]any{"ticket": "ST-lea-123456789"})
	}
	if code, _ := lea.do("POST", "/api/tcg/recover", map[string]any{"ticket": "ST-lea-123456789"}); code != 429 {
		t.Fatalf("limite de codes par jour : %d", code)
	}
	// Le Hub n'utilise jamais un code : pas de route pour ça.
	if code, _ := lea.do("POST", "/api/tcg/redeem", map[string]any{"code": out["code"]}); code != 404 {
		t.Fatalf("route d'utilisation du code dans le Hub : %d", code)
	}
	admin := &api{t: t, svc: svc, admin: true}
	admin.must("POST", "/api/tcg/admin/move", map[string]any{"phase": "announce", "at": clk.now().Add(48 * time.Hour), "url": "https://tcg.exemple.fr"}, 200)
	admin.must("POST", "/api/tcg/admin/move", map[string]any{"phase": "announce", "at": clk.now(), "url": "ftp://x"}, 400)
	ov := admin.must("GET", "/api/tcg/admin/overview", nil, 200)
	if mv := ov["move"].(map[string]any); mv["url"] != "https://tcg.exemple.fr" || mv["code"].(float64) != 1 || mv["saved"] != nil && mv["saved"].(float64) != 0 {
		t.Fatalf("aperçu admin : %v", mv)
	}
	if st := lea.must("GET", "/api/tcg/state", nil, 200); st["move"] == nil || st["me"].(map[string]any)["recoverAt"] == nil {
		t.Fatalf("vue du joueur : move %v, me %v", st["move"], st["me"])
	}
}

func playerView(t *testing.T, g *Game, pid string) View {
	t.Helper()
	v, ok := g.PlayerView(pid)
	if !ok {
		t.Fatalf("joueur %s introuvable", pid)
	}
	noNulls(t, "vue du joueur", v)
	return v
}

// marshalForTest : tcg.json tel qu'il serait écrit.
func (g *Game) marshalForTest(t *testing.T) string {
	t.Helper()
	g.dirty = true
	g.Flush()
	raw, err := os.ReadFile(filepath.Join(filepath.Dir(g.path), "tcg.json"))
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}
