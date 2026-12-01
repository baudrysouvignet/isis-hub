package tcg

import (
	"sort"
	"strings"
	"time"
	"unicode"
)

// ImgURL : adresse d'une image du jeu, servie par ce serveur (jamais par un tiers).
func ImgURL(name string) string {
	if name == "" {
		return ""
	}
	return "api/tcg/img/" + name
}

// CardView : une carte imprimée, telle que la voit un joueur.
type CardView struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	Desc    string `json:"desc"`
	Cat     string `json:"cat"`
	Img     string `json:"img,omitempty"`
	Thumb   string `json:"thumb,omitempty"`
	Video   string `json:"video,omitempty"` // extrait de 2 s, sans son
	Music   string `json:"music,omitempty"` // morceau (View.Tracks)
	Author  string `json:"author"`
	Mine    bool   `json:"mine,omitempty"`
	Wave    int    `json:"wave"`
	No      int    `json:"no"`
	Total   int    `json:"total"`
	Rarity  Rarity `json:"rarity"`
	Run     int    `json:"run"`
	Issued  int    `json:"issued"`
	FirstBy string `json:"firstBy,omitempty"`
	Removed bool   `json:"removed,omitempty"`
	Consent bool   `json:"consentOff,omitempty"` // retirée parce qu'une personne a retiré son accord
}

// WaveView : calendrier et avancement d'une vague.
type WaveView struct {
	N              int       `json:"n"`
	ProposalsUntil time.Time `json:"proposalsUntil,omitzero"`
	JuryFrom       time.Time `json:"juryFrom,omitzero"`
	JuryUntil      time.Time `json:"juryUntil,omitzero"`
	ReleaseAt      time.Time `json:"releaseAt"`
	Size           int       `json:"size"`
	PerDay         int       `json:"perDay,omitempty"` // quota de propositions propre à la vague
	Printed        bool      `json:"printed"`
	Total          int       `json:"total"`
	Discovered     int       `json:"discovered"`      // cartes déjà tirées au moins une fois (défi de la promo)
	Video          bool      `json:"video,omitempty"` // les cartes de la vague peuvent avoir un extrait vidéo
	Music          bool      `json:"music,omitempty"` // et une musique de la bibliothèque
}

// Stats : chiffres de la page d'attente.
type Stats struct {
	Proposed int `json:"proposed"`
	Creators int `json:"creators"`
	Accepted int `json:"accepted"`
	Players  int `json:"players"`
}

// Public : ce que voit quelqu'un qui n'a pas (encore) rejoint le jeu. Aucun pseudo.
type Public struct {
	Phase  string         `json:"phase"`
	Season string         `json:"season"`
	Runs   map[Rarity]int `json:"runs"`
	PerDay int            `json:"perDay"`
	// ProposalsClosed : la vague à venir ne reçoit plus de propositions (sa date est passée) et
	// aucune autre vague ne les reçoit encore. L'atelier « Créer » est alors fermé.
	ProposalsClosed bool       `json:"proposalsClosed,omitempty"`
	Waves           []WaveView `json:"waves"`
	Stats           Stats      `json:"stats"`
	Now             time.Time  `json:"now"`
	Move            *MoveView  `json:"move,omitempty"` // déménagement du jeu (move.go)
}

func (g *Game) waveViews() []WaveView {
	out := make([]WaveView, 0, len(g.st.Waves))
	for _, w := range g.st.Waves {
		v := WaveView{N: w.N, ProposalsUntil: w.ProposalsUntil, JuryFrom: w.JuryFrom, JuryUntil: w.JuryUntil, ReleaseAt: w.ReleaseAt, Size: w.Size, PerDay: w.PerDay, Printed: w.Printed, Video: w.Video, Music: w.Music}
		for _, id := range w.Cards { // cartes en jeu seulement : une carte retirée ne compte plus
			if !g.playable(id) {
				continue
			}
			v.Total++
			if g.st.Cards[id].Issued > 0 {
				v.Discovered++
			}
		}
		out = append(out, v)
	}
	return out
}

func (g *Game) stats() Stats {
	s := Stats{Players: len(g.st.Players)}
	creators := map[string]bool{}
	for _, c := range g.st.Cards {
		s.Proposed++
		creators[c.Author] = true
		if c.Status == StatusAccepted || c.Status == StatusPrinted {
			s.Accepted++
		}
	}
	s.Creators = len(creators)
	return s
}

// PublicView : page d'attente et bascule Hub / TCG, sans session.
func (g *Game) PublicView() Public {
	g.mu.Lock()
	defer g.mu.Unlock()
	now := g.now()
	return Public{Phase: g.phase(), Season: g.st.Season.Name, Runs: g.st.Season.Runs, PerDay: g.perDay(now), ProposalsClosed: g.proposalsClosed(now), Waves: g.waveViews(), Stats: g.stats(), Now: now, Move: g.moveView(nil)}
}

func (g *Game) pseudo(pid string) string {
	if p := g.st.Players[pid]; p != nil {
		return p.Pseudo
	}
	return ""
}

// playable : carte imprimée et en jeu (ni retirée, ni inconnue).
func (g *Game) playable(id string) bool {
	c := g.st.Cards[id]
	return c != nil && c.Status == StatusPrinted
}

// inPlay : les cartes de ids encore en jeu (jamais nil).
func (g *Game) inPlay(ids []string) []string {
	out := []string{}
	for _, id := range ids {
		if g.playable(id) {
			out = append(out, id)
		}
	}
	return out
}

func (g *Game) cardView(c *Card, me string) CardView {
	v := CardView{
		ID: c.ID, Title: c.Title, Desc: c.Desc, Cat: c.Cat, Img: ImgURL(c.Img), Thumb: ImgURL(c.Thumb), Video: ImgURL(c.Video), Music: c.Music,
		Author: g.pseudo(c.Author), Mine: c.Author == me && me != "", Wave: c.Wave, No: c.No, Rarity: c.Rarity,
		Run: c.Run, Issued: c.Issued, FirstBy: g.pseudo(c.FirstBy),
	}
	if w := g.wave(c.Wave); w != nil {
		v.Total = len(w.Cards)
	}
	if c.Status == StatusRemoved {
		// Carte retirée : ceux qui l'ont gardent l'exemplaire, sans l'image ni le texte.
		v.Removed, v.Img, v.Thumb, v.Video, v.Music, v.Desc = true, "", "", "", "", ""
		v.Title = "Carte retirée"
		if c.Reason == "personne" {
			// Une personne sur la photo a retiré son accord : l'exemplaire reste, sans photo ni texte.
			v.Title, v.Desc, v.Consent = "Accord retiré", "Une personne sur la photo a retiré son accord : la photo n’est plus montrée. Tu gardes ton exemplaire.", true
		}
	}
	if v.Author == "" {
		v.Author = "Ancien joueur"
	}
	return v
}

// candidateView : carte au jury (auteur masqué, rareté inconnue).
func (g *Game) candidateView(c *Card) CardView {
	return CardView{ID: c.ID, Title: c.Title, Desc: c.Desc, Cat: c.Cat, Img: ImgURL(c.Img), Thumb: ImgURL(c.Thumb), Video: ImgURL(c.Video), Music: c.Music}
}

// ProposalView : une proposition du joueur, avec son statut.
// ProposalView : le suivi d'une de MES propositions, sans rien dévoiler : le titre et
// l'avancement (validation, accords, jury, en jeu), la vignette (affichée floutée par la page ;
// aucune pour une carte bloquée ou retirée, dont l'image n'est plus servie). Jamais la rareté ni le
// nombre de tirages, qui la trahirait.
type ProposalView struct {
	ID      string        `json:"id"`
	Title   string        `json:"title"`
	Thumb   string        `json:"thumb,omitempty"`
	Status  string        `json:"status"`
	AtJury  bool          `json:"atJury,omitempty"`
	JuryEnd time.Time     `json:"juryEnd,omitzero"`
	Wave    int           `json:"wave,omitempty"`    // en jeu : sa vague
	Consent *ConsentCount `json:"consent,omitempty"` // « 2 / 3 d'accord », sans savoir qui
	Reason  string        `json:"reason,omitempty"`  // bloquée : motif et message de l'équipe
	Message string        `json:"message,omitempty"`
	Created time.Time     `json:"created"`
}

// ConsentCount : « 2 / 3 d'accord », pour l'auteur (sans savoir qui).
type ConsentCount struct {
	OK    int `json:"ok"`
	Total int `json:"total"`
}

// BallotView : un bulletin du jury.
// Une série classée ne renvoie plus ni ses cartes ni l'ordre choisi : le classement reste secret,
// même pour le juré, et ne se refait pas.
type BallotView struct {
	N     int        `json:"n"` // numéro du bulletin (celui que /api/tcg/jury attend)
	Cards []CardView `json:"cards"`
	Done  bool       `json:"done,omitempty"` // classée
	At    time.Time  `json:"at,omitzero"`
}

// JuryView : le jury ouvert.
type JuryView struct {
	Wave    int          `json:"wave"`
	Until   time.Time    `json:"until"`
	Jurors  int          `json:"jurors"`
	Players int          `json:"players"`
	Ballots []BallotView `json:"ballots"`
	More    bool         `json:"more"`          // une autre série est ouverte
	Next    time.Time    `json:"next,omitzero"` // ouverture de la série suivante (minuit)
	Max     int          `json:"max"`           // séries au plus pendant ce jury
}

// FeedView : un événement de « Dans la promo ».
type FeedView struct {
	Kind   string    `json:"kind"`
	Player string    `json:"player"`
	Other  string    `json:"other,omitempty"`
	Card   CardView  `json:"card"`
	At     time.Time `json:"at"`
	Mine   bool      `json:"mine,omitempty"`
}

// MatchView : un joueur qui a ce que je cherche, ou cherche mes doubles.
type MatchView struct {
	ID       string   `json:"id"`
	Pseudo   string   `json:"pseudo"`
	Has      []string `json:"has"`   // cartes de ma liste qu'il possède
	Wants    []string `json:"wants"` // mes doubles qu'il cherche
	Initials string   `json:"initials"`
}

// TradeView : un échange de l'historique.
type TradeView struct {
	With string    `json:"with"`
	Gave []Copy    `json:"gave"`
	Got  []Copy    `json:"got"`
	At   time.Time `json:"at"`
}

// InviteView : invitation à un échange en attente.
type InviteView struct {
	Code    string    `json:"code"`
	From    string    `json:"from"`
	Expires time.Time `json:"expires"`
}

// Me : le joueur.
type Me struct {
	ID            string    `json:"id"`
	Pseudo        string    `json:"pseudo"`
	Initials      string    `json:"initials"`
	BoosterReady  bool      `json:"boosterReady"`
	NextBooster   time.Time `json:"nextBooster"`
	Cycle         int       `json:"cycle"`             // boosters déjà ouverts dans le cycle en cours (0 à 2)
	CycleEnd      time.Time `json:"cycleEnd,omitzero"` // début du cycle suivant (24 h après le premier booster)
	BoosterSize   int       `json:"boosterSize"`       // cartes par booster du jour
	PerCycle      int       `json:"perCycle"`          // boosters par cycle
	ProposalsLeft int       `json:"proposalsLeft"`
	Muted         bool      `json:"muted,omitempty"`
	Created       time.Time `json:"created"`
	MailLinked    bool      `json:"mailLinked"`
	RecoverAt     time.Time `json:"recoverAt,omitzero"` // code de récupération créé (move.go)
	RecoverSaved  bool      `json:"recoverSaved,omitempty"`
	Admin         bool      `json:"admin,omitempty"`
}

// View : tout l'état du jeu pour un joueur (un seul appel à l'ouverture du TCG).
type View struct {
	Public
	Me        Me               `json:"me"`
	Cards     []CardView       `json:"cards"`
	Owned     map[string][]int `json:"owned"`
	Replicas  map[string]int   `json:"replicas"` // répliques : comptent pour la collection, ne s'échangent pas
	Wish      []string         `json:"wish"`
	LastDraw  []Pull           `json:"lastDraw,omitempty"`
	Proposals []ProposalView   `json:"proposals"`
	Jury      *JuryView        `json:"jury,omitempty"`
	Feed      []FeedView       `json:"feed"`
	Matches   []MatchView      `json:"matches"`
	Trades    []TradeView      `json:"trades"`
	Invites   []InviteView     `json:"invites"`
	Appear    []AppearView     `json:"appear"`  // cartes où je suis indiqué (accord à donner)
	Leaders   Leaderboard      `json:"leaders"` // classement des créateurs : podium et ma place
	Rewards   *RewardsView     `json:"rewards,omitempty"`
	Advent    *AdventView      `json:"advent,omitempty"` // calendrier de l'Avent, en décembre (advent.go)
	Tracks    []TrackView      `json:"tracks"`           // bibliothèque de musiques (création, lecture des cartes)
}

// Initials : deux lettres pour l'avatar (« Léa M. » → LM).
func Initials(name string) string {
	var out []rune
	for _, w := range strings.Fields(name) {
		for _, r := range w {
			if unicode.IsLetter(r) || unicode.IsDigit(r) {
				out = append(out, unicode.ToUpper(r))
				break
			}
		}
		if len(out) == 2 {
			break
		}
	}
	if len(out) == 0 {
		return "?"
	}
	return string(out)
}

// PlayerView : l'état du jeu vu par le joueur.
func (g *Game) PlayerView(pid string) (View, bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	p := g.st.Players[pid]
	if p == nil {
		return View{}, false
	}
	now := g.now()
	if calendarDay(p.Seen) != calendarDay(now) { // première venue de la journée (calendrier) : un visiteur de plus
		g.activity(now).Visitors++
		p.Seen = now
		g.dirty = true
	} else if now.Sub(p.Seen) > 6*time.Hour {
		p.Seen = now
		g.dirty = true
	}
	v := View{
		Public: Public{Phase: g.phase(), Season: g.st.Season.Name, Runs: g.st.Season.Runs, PerDay: g.perDay(now), ProposalsClosed: g.proposalsClosed(now), Waves: g.waveViews(), Stats: g.stats(), Now: now, Move: g.moveView(p)},
		Me: Me{
			ID: p.ID, Pseudo: p.Pseudo, Initials: Initials(p.Pseudo), Muted: p.Muted, Created: p.Created,
			MailLinked: p.MailKey != "", RecoverAt: p.RecoverAt, RecoverSaved: p.RecoverSaved, Admin: p.Admin,
			ProposalsLeft: g.proposalsLeft(pid, now), NextBooster: g.boosterNext(p, now),
		},
		Owned: map[string][]int{}, Replicas: map[string]int{}, Wish: g.inPlay(p.Wish), Feed: []FeedView{}, Matches: []MatchView{},
		Trades: []TradeView{}, Invites: []InviteView{}, Proposals: []ProposalView{}, Cards: []CardView{},
		Appear:  g.appearances(p),
		Leaders: g.leaderboard(pid),
		Tracks:  g.trackViews(),
	}
	v.Me.BoosterReady = v.Phase == "live" && !now.Before(v.Me.NextBooster)
	v.Me.BoosterSize, v.Me.PerCycle = boosterSize, boostersPerCycle
	if start, n := cycleOf(p, now); n > 0 {
		v.Me.Cycle, v.Me.CycleEnd = n, start.Add(boosterCycle)
		for _, pl := range p.LastDraw { // dernier tirage du cycle (« Revoir mon tirage »), sans les cartes retirées depuis
			if g.playable(pl.Card) {
				v.LastDraw = append(v.LastDraw, pl)
			}
		}
	}
	if v.Me.NextBooster.IsZero() {
		v.Me.NextBooster = now
	}
	v.Rewards = g.rewardsView(p, now)
	v.Advent = g.adventView(p, now)
	if g.frozen() { // déménagement : rien à ouvrir ni à proposer ici
		v.Advent, v.Me.BoosterReady, v.Me.ProposalsLeft = nil, false, 0
	}
	// Cartes en jeu. Une carte retirée (par l'administration, ou après un accord retiré) est masquée
	// pour tout le monde : ni dans les collections, ni dans le décompte, ni dans les échanges. Les
	// exemplaires restent dans les données : « Remettre en jeu » les rend à leurs propriétaires.
	for _, w := range g.st.Waves {
		if !w.Printed {
			continue
		}
		for _, id := range w.Cards {
			if g.playable(id) {
				v.Cards = append(v.Cards, g.cardView(g.st.Cards[id], pid))
			}
		}
	}
	for id, serials := range p.Owned {
		if len(serials) > 0 && g.playable(id) {
			v.Owned[id] = serials
		}
	}
	for id, n := range p.Replicas {
		if n > 0 && g.playable(id) {
			v.Replicas[id] = n
		}
	}
	// Mes propositions : le titre et l'avancement seulement (voir ProposalView), la plus récente
	// d'abord, pour suivre sa carte et relancer les personnes indiquées sans rien dévoiler.
	jw := g.juryWave(now)
	for _, c := range g.st.Cards {
		if c.Author != pid {
			continue
		}
		pv := ProposalView{ID: c.ID, Title: c.Title, Status: c.Status, Created: c.Created}
		switch c.Status {
		case StatusBlocked:
			pv.Reason, pv.Message = BlockReasons[c.Reason], c.Message
		case StatusRemoved:
			pv.Reason = BlockReasons[c.Reason]
		default:
			pv.Thumb = ImgURL(c.Thumb)
		}
		if c.Status == StatusPrinted {
			pv.Wave = c.Wave
		}
		if c.Status == StatusAccepted && jw != nil {
			pv.AtJury, pv.JuryEnd = true, jw.JuryUntil
		}
		if c.Status == StatusConsent && len(c.Tags) > 0 {
			cc := &ConsentCount{Total: len(c.Tags)}
			for _, t := range c.Tags {
				if t.Answer == "ok" {
					cc.OK++
				}
			}
			pv.Consent = cc
		}
		v.Proposals = append(v.Proposals, pv)
	}
	sort.Slice(v.Proposals, func(i, j int) bool { return v.Proposals[i].Created.After(v.Proposals[j].Created) })
	if len(v.Proposals) > 40 {
		v.Proposals = v.Proposals[:40]
	}
	// Jury ouvert : premier bulletin préparé à la demande.
	if jw != nil {
		g.ensureBallot(p, jw)
		jv := &JuryView{Wave: jw.N, Until: jw.JuryUntil, Players: len(g.st.Players), Ballots: []BallotView{}}
		for _, q := range g.st.Players {
			for _, b := range q.Ballots[jw.N] {
				if len(b.Rank) > 0 {
					jv.Jurors++
					break
				}
			}
		}
		for i, b := range p.Ballots[jw.N] {
			if len(b.Rank) > 0 {
				jv.Ballots = append(jv.Ballots, BallotView{N: i, Cards: []CardView{}, Done: true, At: b.At})
				continue
			}
			bv := BallotView{N: i}
			for _, id := range b.Cards {
				if c := g.st.Cards[id]; c != nil && c.Status == StatusAccepted {
					bv.Cards = append(bv.Cards, g.candidateView(c))
				}
			}
			if len(bv.Cards) >= 2 {
				jv.Ballots = append(jv.Ballots, bv)
			}
		}
		jv.Max = maxBallots
		if n := len(p.Ballots[jw.N]); n > 0 && n < maxBallots && len(p.Ballots[jw.N][n-1].Rank) > 0 {
			if n < seriesOpen(jw, now) {
				jv.More = true
			} else {
				jv.Next = nextSeries(jw, now)
			}
		}
		if len(jv.Ballots) > 0 {
			v.Jury = jv
		}
	}
	// Dans la promo : le plus récent d'abord.
	for i := len(g.st.Feed) - 1; i >= 0 && len(v.Feed) < 12; i-- {
		f := g.st.Feed[i]
		c := g.st.Cards[f.Card]
		if c == nil || c.Status != StatusPrinted {
			continue
		}
		v.Feed = append(v.Feed, FeedView{Kind: f.Kind, Player: g.pseudo(f.Player), Other: g.pseudo(f.Other), Card: g.cardView(c, pid), At: f.At, Mine: f.Player == pid || f.Other == pid})
	}
	v.Matches = g.matches(p, now)
	for i := len(p.Trades) - 1; i >= 0 && len(v.Trades) < 10; i-- {
		t := p.Trades[i]
		// Listes jamais nulles : un cadeau (rien en retour) s'écrivait « null » et la page des
		// échanges ne s'affichait plus du tout (3.1.3).
		tv := TradeView{With: g.pseudo(t.With), Gave: append([]Copy{}, t.Gave...), Got: append([]Copy{}, t.Got...), At: t.At}
		if tv.With == "" {
			tv.With = "Ancien joueur"
		}
		v.Trades = append(v.Trades, tv)
	}
	for _, inv := range g.trades.invitesFor(pid, now) {
		inv.From = g.pseudo(inv.From)
		v.Invites = append(v.Invites, inv)
	}
	return v, true
}

// matches : joueurs actifs qui ont des cartes de ma liste ou cherchent mes doubles.
func (g *Game) matches(p *Player, now time.Time) []MatchView {
	wish := map[string]bool{}
	for _, id := range p.Wish {
		if g.playable(id) {
			wish[id] = true
		}
	}
	doubles := map[string]bool{}
	for id, s := range p.Owned {
		if len(s) >= 2 && g.playable(id) {
			doubles[id] = true
		}
	}
	// Jamais nulle : des doubles sans correspondance renvoyaient « null » et la page des échanges
	// ne s'affichait plus (3.1.4).
	out := []MatchView{}
	if len(wish) == 0 && len(doubles) == 0 {
		return out
	}
	for _, q := range g.st.Players {
		if q.ID == p.ID || now.Sub(q.Seen) > 30*24*time.Hour {
			continue
		}
		m := MatchView{ID: q.ID, Pseudo: q.Pseudo, Initials: Initials(q.Pseudo), Has: []string{}, Wants: []string{}}
		for id := range wish {
			if len(q.Owned[id]) > 0 {
				m.Has = append(m.Has, id)
			}
		}
		for _, id := range q.Wish {
			if doubles[id] {
				m.Wants = append(m.Wants, id)
			}
		}
		if len(m.Has)+len(m.Wants) > 0 {
			sort.Strings(m.Has)
			sort.Strings(m.Wants)
			out = append(out, m)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		si, sj := 2*len(out[i].Has)+len(out[i].Wants), 2*len(out[j].Has)+len(out[j].Wants)
		if si != sj {
			return si > sj
		}
		return out[i].Pseudo < out[j].Pseudo
	})
	if len(out) > 6 {
		out = out[:6]
	}
	return out
}
