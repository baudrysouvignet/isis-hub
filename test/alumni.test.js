// Offres de stage de l'école, lues sur Alumni avec la session de l'étudiant (portals/alumni.js), et
// leur place dans la rubrique Stages (stages/offers.js) : `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CookieJar, createClient } from '../web/js/net/session.js';
import { useTransport } from '../web/js/net/http.js';
import { PORTAL_HOSTS } from '../web/js/portals/config.js';
import * as A from '../web/js/portals/alumni.js';
import * as O from '../web/js/stages/offers.js';

const enc = new TextEncoder();
const NOW = Date.parse('2026-12-03T14:00:00');

// Deux offres de l'école, une autre offre, un doublon, une offre de plus de 6 mois.
const RESULTS = [
  { job_id: 656394, title: '[ISIS] Stage Entrepôt données de santé', company_name: 'CHU DE POITIERS', city: 'POITIERS', zip: '', country_iso: 'FR', country: 'France', published_on: '2026-12-01 09:19:42', contract: 'Stage', sector: 'Etablissements de santé', link: '/fr/jobboard/offer/stage/-isis-stage-entrepot-donnees-de-sante/656394', author: 'Une Personne' },
  { job_id: 660434, title: '[ISIS] Stage pré-embauche Chargé(e) de mission SIH', company_name: 'Cap Santé', city: 'Montpellier', zip: '', country_iso: 'FR', published_on: '2026-12-02 10:17:13', contract: 'Stage', link: '/fr/jobboard/offer/stage/x/660434' },
  { job_id: 662833, title: 'Business Manager - Luxembourg (H/F)', company_name: 'Square Management', city: 'Strassen', published_on: '2026-12-02 19:13:00' },
  { id: 'Job_656394_fr', title: '[ISIS] Stage Entrepôt données de santé', published_on: '2026-12-01 09:19:42' },
  { job_id: 500000, title: '[ISIS] Vieille offre', company_name: 'Ancienne', city: 'Albi', published_on: '2026-05-20 10:00:00' },
  { job_id: 635070, title: '[ISIS] 2 Ingénieurs Delivery imagerie H/F', company_name: 'ENOVACOM', city: '', published_on: '2026-11-25 11:14:39', link: 'javascript:alert(1)' },
];

test('les offres de l’école : « [ISIS] », moins de 6 mois, sans doublon, les plus récentes d’abord', () => {
  const list = A.toOffers(RESULTS, NOW);
  assert.deepEqual(list.map((o) => o.id), [660434, 656394, 635070]);
  const chu = list[1];
  assert.equal(chu.title, 'Stage Entrepôt données de santé');
  assert.equal(chu.city, 'Poitiers');
  assert.equal(chu.path, '/jobboard/offer/stage/-isis-stage-entrepot-donnees-de-sante/656394');
  assert.equal(chu.by, 'Une Personne', 'la personne de l’école qui a publié l’annonce');
  assert.equal(list[2].path, '/jobboard/index/index?jobTitle=%5BISIS%5D', 'lien douteux remplacé par la liste');
  assert.deepEqual(A.latestOf(list), { id: 660434, at: '2026-12-02 10:17:13' });
  assert.equal(A.latestOf([]), null);
  // Une offre datée dans le futur n'est pas « la plus récente » (elle masquerait les vraies nouvelles).
  const future = [...list, { id: 999, at: '2026-12-04 09:00:00' }];
  assert.deepEqual(A.latestOf(future, NOW), { id: 660434, at: '2026-12-02 10:17:13' });
});

test('liens vers Alumni : par la connexion ENT du site, qui ramène à l’offre', () => {
  const url = new URL(A.alumniLink('/jobboard/offer/stage/x/660434'));
  assert.equal(url.origin, 'https://alumni.univ-jfc.fr');
  assert.equal(url.pathname, '/authentication/index/caslogin');
  assert.equal(url.searchParams.get('ssoPostLoginRedirection'), '/jobboard/offer/stage/x/660434');
  assert.ok(PORTAL_HOSTS.has('alumni.univ-jfc.fr'));
  const body = new URLSearchParams(A.searchBody(50));
  assert.equal(body.get('entities_list'), 'Job');
  assert.equal(body.get('q[title,company_name]'), '[ISIS]');
  assert.equal(body.get('from'), '50');
});

test('le détail : annonce, durée, contact, entreprise et pièce jointe (sur Alumni seulement)', () => {
  const d = A.toDetail({
    description: '<p>Mission</p>',
    unpublished_at: '2027-01-15',
    description_file: 'http://alumni.univ-jfc.fr/medias/doc/2146804306b0e81b77a26d.pdf',
    _embedded: {
      duration: { name: { fr: 'De 3 à 6 mois' } },
      contract: { name: { fr: 'Stage', en: 'Internship' } },
      company: { id: 142082, name: 'CHU DE POITIERS', description: 'Le CHU', city: 'POITIERS', zip: '' },
      recruiter: { firstname: 'Jean', lastname: 'Dupont', email: 'j.dupont@exemple.fr', phone: '05 49 00 00 00', function: '', _embedded: { civility: { name: 'MALE' } } },
    },
  });
  assert.equal(d.text, '<p>Mission</p>');
  assert.equal(d.duration, 'De 3 à 6 mois');
  assert.equal(d.until, '2027-01-15');
  assert.equal(d.file, 'https://alumni.univ-jfc.fr/medias/doc/2146804306b0e81b77a26d.pdf', 'pièce jointe en HTTPS');
  assert.deepEqual(d.contact, { civ: 'M.', name: 'Jean Dupont', role: '', email: 'j.dupont@exemple.fr', phone: '05 49 00 00 00' });
  assert.deepEqual([d.company.id, d.company.text, d.company.city], [142082, 'Le CHU', 'Poitiers']);
  assert.equal(A.fileUrl('https://evil.example/medias/doc/a.pdf'), '', 'pièce jointe hors d’Alumni refusée');
  assert.equal(A.fileUrl('http://alumni.univ-jfc.fr/../etc/passwd'), '');
  assert.equal(A.toDetail({ _embedded: { recruiter: { email: 'pas une adresse' } } }).contact, null);
  assert.deepEqual(A.toCompany({ description: '', provided_description: 'Présentation' }), { text: 'Présentation' });
});

test('détail : l’API et la page de l’offre réunies (présentation de l’entreprise, « Proposé par »)', () => {
  const page = {
    text: 'Texte de la page',
    company: 'La Plateforme des Données de Santé / Le Health Data Hub',
    by: { name: 'Camille Martin', role: 'Chargée des relations entreprises' },
    contact: { civ: 'M.', name: 'Jean Dupont', role: '', email: 'j.dupont@exemple.fr', phone: '' },
    bref: [{ icon: 'mdi mdi-briefcase-outline', text: 'Stage' }, { icon: 'mdi mdi-timer-sand', text: 'De 3 à 6 mois' }, { icon: 'mdi mdi-home', text: 'Télétravail partiel' }],
  };
  const api = A.toDetail({ description: '', _embedded: { contract: { name: { fr: 'Stage' } }, company: { id: 6849, name: 'PDS', description: '' } } });
  const d = A.mergeDetail(api, page);
  assert.equal(d.text, 'Texte de la page', 'annonce vide dans l’API : celle de la page');
  assert.equal(d.company.text, 'La Plateforme des Données de Santé / Le Health Data Hub');
  assert.equal(d.company.id, 6849);
  assert.deepEqual(d.by, page.by);
  assert.equal(d.duration, 'De 3 à 6 mois', 'durée lue dans « En bref »');
  assert.deepEqual(d.extra, ['Télétravail partiel'], 'le reste d’« En bref », sans doublon');
  assert.equal(d.contact.email, 'j.dupont@exemple.fr');
  // API seule (page illisible), ou page seule (API refusée) : la fiche garde ce qu'elle a.
  assert.equal(A.mergeDetail(api, null).by, null);
  const only = A.mergeDetail(null, page);
  assert.deepEqual([only.contract, only.duration, only.company.text.slice(0, 12)], ['Stage', 'De 3 à 6 mois', 'La Plateform']);
});

test('le HTML d’Alumni est lu sans scripts, styles ni gestionnaires (rien de bloqué à signaler)', () => {
  const html = '<head><link rel="preload" onload="this.rel=1"><style>a{}</style><script>x()</script></head><body onload="go()"><div id="bodyContent_description" style="color:red" data-style="garde"><p onclick=\'a()\'>Texte</p></div><div data-person="{&quot;id&quot;:29}"></div><svg><script>y()</script></svg></body>';
  const out = A.stripActive(html);
  assert.doesNotMatch(out, /<script|<style|<link|onload|onclick|style="color|<svg/i);
  assert.match(out, /id="bodyContent_description" data-style="garde"><p>Texte<\/p>/);
  assert.match(out, /data-person="\{&quot;id&quot;:29\}"/);
});

// ------------------------------------------------------------------ session Alumni

/** Faux portails : CAS (session TGC) et Alumni (connexion ENT, jeton anti-CSRF, recherche). */
function fakeAlumni({ activated = true } = {}) {
  const calls = [];
  const raw = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers });
    const u = new URL(url);
    const cookie = init.headers?.Cookie ?? '';
    const html = (logged) => `<script>window.vueConfig={"auth":{"id":${logged ? 7 : 'null'},"isLoggedIn":${logged}}};</script><script>(function(){var token = "${'ab12'.repeat(16)}";})()</script>`;
    const ok = (body, extra = {}) => ({ status: 200, body: enc.encode(body), setCookies: [], ...extra });
    const go = (location, setCookies = []) => ({ status: 302, location, setCookies, body: new Uint8Array() });
    if (u.host === 'auth.univ-jfc.fr' && u.pathname === '/cas/login') {
      const service = u.searchParams.get('service');
      return /TGC=/.test(cookie) ? go(`${service}${service.includes('?') ? '&' : '?'}ticket=ST-1-abc`) : ok('<form>CAS</form>');
    }
    if (u.pathname === '/authentication/index/caslogin') {
      if (!u.searchParams.get('ticket')) return go(`https://auth.univ-jfc.fr/cas/login?service=${encodeURIComponent(url)}`);
      return activated ? go(u.searchParams.get('ssoPostLoginRedirection'), ['PHPSESSID=s1; path=/']) : go('/fr/sso-login/4124', ['PHPSESSID=s0; path=/']);
    }
    if (u.pathname === '/fr/sso-login/4124') return ok(html(false));
    if (u.pathname === '/jobboard/index/index') return ok(html(true));
    if (u.pathname === '/fullsearch.php') {
      if (!/PHPSESSID=s1/.test(cookie)) return go('/fr/login?redirect=%2F');
      assert.equal(init.headers['X-CSRF-TOKEN'], 'ab12'.repeat(16), 'jeton anti-CSRF de la session joint');
      assert.equal(init.headers['X-Requested-With'], 'XMLHttpRequest');
      return ok(JSON.stringify({ hits: RESULTS.length, results: RESULTS }));
    }
    if (u.pathname === '/fr/login') return ok(html(false));
    return { status: 404, body: new Uint8Array(), setCookies: [] };
  };
  const jar = new CookieJar();
  jar.store(new URL('https://auth.univ-jfc.fr/cas/login'), ['TGC=tgc; Path=/cas']);
  useTransport(createClient({ raw, jar, allowedHosts: PORTAL_HOSTS }));
  return calls;
}

test('sans session Alumni : connexion ENT du site par le CAS, puis la recherche', async () => {
  A.reset();
  const calls = fakeAlumni();
  const list = await A.offers({ force: true });
  assert.ok(list.some((o) => o.id === 660434));
  const searches = calls.filter((c) => c.url.endsWith('/fullsearch.php'));
  assert.equal(searches.length, 2, 'un essai, puis un après la connexion');
  assert.ok(calls.some((c) => c.url.startsWith('https://auth.univ-jfc.fr/cas/login?service=')), 'passé par le CAS');
  assert.ok(!calls.some((c) => /password|username/.test(c.url)), 'aucun identifiant envoyé');
});

test('compte Alumni pas encore activé : le Hub le dit, sans rien accepter', async () => {
  A.reset();
  const calls = fakeAlumni({ activated: false });
  await assert.rejects(A.offers({ force: true }), A.NeedsActivation);
  assert.equal(calls.filter((c) => c.method === 'POST' && !c.url.endsWith('/fullsearch.php')).length, 0, 'aucun formulaire envoyé (CGU)');
});

// ------------------------------------------------------------------ dans la rubrique Stages

const offers = () => A.toOffers(RESULTS, NOW);
const known = new Map([['fr:34172', { id: 'fr:34172', n: 'Montpellier', dep: '34', reg: '76', x: 680.8, y: 850.5 }]]);
const found = new Map([
  ['poitiers|', { id: 'fr:86194', n: 'Poitiers', dep: '86', reg: '75', x: 403.3, y: 528.6 }],
  ['montpellier|', { id: 'fr:34172', n: 'Montpellier', dep: '34', reg: '76', x: 680.8, y: 850.5 }],
]);

test('les villes des offres : demandées une fois, celles de la rubrique réutilisées', () => {
  const { keys, cities } = O.citiesToAsk([...offers(), ...offers()]);
  assert.deepEqual(keys, ['montpellier|', 'poitiers|']);
  assert.deepEqual(cities, [{ city: 'Montpellier' }, { city: 'Poitiers' }]);
  const placed = O.placeOffers(offers(), found, (id) => known.get(id));
  assert.equal(placed[0].p, known.get('fr:34172'), 'même commune que des stages : même pastille');
  assert.equal(placed[1].p.id, 'fr:86194');
  assert.equal(placed[2].p.zone, 'inconnu', 'sans ville : lieu non renseigné');
});

test('zones, recherche et pastilles de la carte', () => {
  const placed = O.placeOffers(offers(), found, (id) => known.get(id));
  assert.equal(O.offersIn(placed, { kind: 'fr' }).length, 3);
  assert.deepEqual(O.offersIn(placed, { kind: 'reg', code: '76' }).map((o) => o.id), [660434]);
  assert.deepEqual(O.offersIn(placed, { kind: 'place', id: 'fr:86194' }).map((o) => o.id), [656394]);
  assert.deepEqual(O.offersIn(placed, { kind: 'fr' }, 'entrepot').map((o) => o.id), [656394]);
  const counts = O.withOffers({ places: [{ id: 'fr:34172', name: 'Montpellier', x: 680.8, y: 850.5, n: 4, cos: 2 }] }, placed);
  const mtp = counts.places.find((p) => p.id === 'fr:34172');
  const poi = counts.places.find((p) => p.id === 'fr:86194');
  assert.deepEqual([mtp.n, mtp.o, poi.n, poi.o], [4, 1, 0, 1]);
  assert.equal(counts.places.length, 2, 'l’offre sans lieu n’est pas sur la carte');
});

test('nouvelles offres et pastille de l’onglet', () => {
  const [mtp, chu] = offers();
  const seen = { id: 656394, at: '2026-12-01 09:19:42' };
  assert.equal(O.isNew(mtp, seen), true);
  assert.equal(O.isNew(chu, seen), false);
  assert.equal(O.isNew(chu, null, NOW), true, 'première visite : moins de 7 jours');
  assert.equal(O.isNew(chu, null, NOW + 10 * 864e5), false);
  assert.equal(O.hasNewOffer({ id: 660434, at: '2026-12-02 10:17:13' }, seen), true);
  assert.equal(O.hasNewOffer(seen, seen), false);
  assert.equal(O.hasNewOffer(seen, { id: 660434, at: '2026-12-02 10:17:13' }), false, 'déjà vue plus récente');
  assert.equal(O.hasNewOffer(null, seen), false);
  assert.equal(O.hasNewOffer(seen, null), true, 'jamais rien vu');
  assert.deepEqual(O.newest(seen, { id: 660434, at: '2026-12-02 10:17:13' }), { id: 660434, at: '2026-12-02 10:17:13' });
  assert.equal(O.newest(null, null), null);
});

test('la même structure dans la rubrique : même nom ou autre nom, la même ville d’abord', () => {
  const [, chu] = O.placeOffers(offers(), found, (id) => known.get(id));
  const companies = [
    { id: 'c1', n: 'CHU de Poitiers', p: 'fr:86194', k: ['s1'], variants: [] },
    { id: 'c2', n: 'Centre hospitalier', p: 'fr:81065', k: ['s2', 's3'], variants: ['CHU DE POITIERS'] },
    { id: 'c3', n: 'CHU', p: 'fr:31555', k: ['s4'] },
  ];
  assert.deepEqual(O.sameCompanies(chu, companies).map((c) => c.id), ['c1', 'c2']);
  // Un nom contenu dans l'autre compte par mots entiers seulement.
  const others = [
    { id: 'd1', n: 'Entreprise Démo Toulouse 11', p: 'x', k: ['s5'] },
    { id: 'd2', n: 'Pharmacie centrale', p: 'x', k: ['s6'] },
    { id: 'd3', n: 'Groupe Entreprise Démo Toulouse 1 Sud', p: 'x', k: ['s7'] },
  ];
  assert.deepEqual(O.sameCompanies({ company: 'Entreprise Démo Toulouse 1', p: {} }, others).map((c) => c.id), ['d3']);
  assert.deepEqual(O.sameCompanies({ company: 'PHARMA', p: {} }, others), []);
  assert.equal(O.sectorOf(chu), 'Santé');
  assert.equal(O.colorOf('CHU DE POITIERS'), O.colorOf('chu de poitiers'));
  assert.equal(O.ago('2026-12-02 10:17:13', NOW), 'hier');
  assert.equal(O.ago('2026-11-26 10:00:00', NOW), 'il y a une semaine');
});
