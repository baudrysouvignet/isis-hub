// Liste d'adresses collée dans « À », « Cc » ou « Cci » : `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseAddresses, looksLikeList, isPersonalAddress } from '../web/js/core/addrlist.js';

test('adresses collées : formats Outlook, BlueMind, tableur', () => {
  const r = parseAddresses('Paul BERNARD <Paul.Bernard@etud.univ-jfc.fr>, Léa MARTIN <lea.martin@etud.univ-jfc.fr>; tom.r@univ-jfc.fr\n"DURAND, Inès" <ines.durand@etud.univ-jfc.fr>');
  assert.deepEqual(r.people, [
    { email: 'paul.bernard@etud.univ-jfc.fr', name: 'Paul BERNARD' },
    { email: 'lea.martin@etud.univ-jfc.fr', name: 'Léa MARTIN' },
    { email: 'tom.r@univ-jfc.fr', name: 'tom.r@univ-jfc.fr' },
    { email: 'ines.durand@etud.univ-jfc.fr', name: 'DURAND, Inès' },
  ]);
  assert.equal(r.rest, '');
});

test('adresses collées : nom avec virgule sans guillemets, parenthèses, doublons, reste', () => {
  const r = parseAddresses('BERNARD, Paul <p@etud.univ-jfc.fr>, Léa M. (lea@etud.univ-jfc.fr), P@etud.univ-jfc.fr, Lea');
  assert.deepEqual(r.people.map((p) => [p.email, p.name]), [
    ['p@etud.univ-jfc.fr', 'BERNARD, Paul'],
    ['lea@etud.univ-jfc.fr', 'Léa M.'],
  ]);
  assert.equal(r.rest, 'Lea', 'le début d’un nom sans adresse reste dans le champ');
  assert.ok(looksLikeList('a@b.fr, c@d.fr'));
  assert.ok(looksLikeList('Léa <lea@b.fr>'));
  assert.ok(!looksLikeList('lea@b.fr'), 'une seule adresse tapée : pas une liste');
  assert.ok(!looksLikeList('Léa Martin'));
});

test('annuaire partagé : jamais d’adresse de messagerie personnelle proposée', () => {
  for (const a of ['prenom.nom@gmail.com', 'x@googlemail.com', 'a@outlook.fr', 'b@hotmail.com', 'c@icloud.com', 'd@yahoo.co.uk', 'e@orange.fr', 'f@free.fr', 'g@proton.me', 'h@pm.me', ' I@GMAIL.COM ']) {
    assert.ok(isPersonalAddress(a), a);
  }
  for (const a of ['lea.martin@etud.univ-jfc.fr', 'tom.r@univ-jfc.fr', 'scolarite@isis.univ-jfc.fr', 'contact@freelance-studio.fr', 'gmail@univ-jfc.fr']) {
    assert.ok(!isPersonalAddress(a), a);
  }
});

test('signature des mails : sous le texte sans « -- », remplacée sans doublon, retirée proprement', async () => {
  const { withSignature } = await import('../web/js/core/mailprefs.js');
  assert.equal(withSignature('Bonjour,\n\nMerci.', 'Léa Martin\nFIE4'), 'Bonjour,\n\nMerci.\n\nLéa Martin\nFIE4', 'une ligne vide, pas de séparateur');
  assert.equal(withSignature('', 'Léa'), '\n\nLéa', 'nouveau message : la place pour écrire au-dessus');
  assert.equal(withSignature('Texte\n\nAncienne', 'Nouvelle', 'Ancienne'), 'Texte\n\nNouvelle', 'remplacée, pas ajoutée deux fois');
  assert.equal(withSignature('Texte\n\nAncienne', '', 'Ancienne'), 'Texte', 'signature vide : retirée');
  // Brouillon de la 4.3.0 : le « -- » au-dessus de l'ancienne signature part avec elle.
  assert.equal(withSignature('Texte\n\n-- \nAncienne', 'Nouvelle', 'Ancienne'), 'Texte\n\nNouvelle');
  assert.equal(withSignature('Texte\n\n-- \nAncienne', '', 'Ancienne'), 'Texte');
  // Seulement des lignes entières : « Léa » dans une phrase n'est pas la signature.
  assert.equal(withSignature('Merci Léa pour tout', 'Léa M.', 'Léa'), 'Merci Léa pour tout\n\nLéa M.');
  // Brouillon de réponse repris : le message cité suit la signature, il reste entier, même s'il
  // contient l'ancienne signature.
  const reply = 'Merci !\n\nLéa\n\nLe 7 déc., Paul a écrit :\n> Bonjour\n> Léa\n> -- \n> Paul';
  assert.equal(withSignature(reply, 'Léa Martin', 'Léa'), 'Merci !\n\nLéa Martin\n\nLe 7 déc., Paul a écrit :\n> Bonjour\n> Léa\n> -- \n> Paul');
  // Transfert repris : la signature du message transféré n'est jamais prise pour la sienne.
  const fwd = 'Pour info\n\nLéa\n\n---------- Message transféré ----------\nDe : Léa\nTexte\n\nLéa';
  assert.equal(withSignature(fwd, 'Léa Martin', 'Léa'), 'Pour info\n\nLéa Martin\n\n---------- Message transféré ----------\nDe : Léa\nTexte\n\nLéa');
  const fwd2 = 'Pour info\n\n---------- Message transféré ----------\nTexte\n-- \nService scolarité';
  assert.equal(withSignature(fwd2, 'Léa', 'Ancienne'), `${fwd2}\n\nLéa`, 'rien de coupé');
  assert.equal(withSignature('Texte', '  '), 'Texte');
});
