// Réunion en visio dans un mail (bloc de texte et carte HTML) : `npm test`.
import test from 'node:test';
import assert from 'node:assert/strict';

import { meetingBlock, meetingWhen, withMeeting, meetingsIn, mailHtml, RULE, JOIN_RE } from '../web/js/core/meeting.js';

const URL1 = 'https://bbb.univ-jfc.fr/rooms/abc-def-ghi-jkl/join';

test('réunion : jour et heures en toutes lettres', () => {
  assert.equal(meetingWhen('2026-12-17', '14:00', '15:30'), 'Jeudi 17 décembre 2026, de 14 h à 15 h 30');
  assert.equal(meetingWhen('2027-01-04', '09:05', ''), 'Lundi 4 janvier 2027, à 9 h 05');
});

test('réunion : bloc encadré comme dans Outlook, relu tel quel', () => {
  const block = meetingBlock({ title: '  Point   projet ', when: 'Jeudi 17 décembre 2026, de 14 h à 15 h', url: URL1 });
  const lines = block.split('\n');
  assert.equal(lines[0], RULE);
  assert.equal(lines.at(-1), RULE);
  assert.ok(lines.includes('Réunion en visio · Point projet'));
  assert.ok(lines.includes(URL1));
  assert.deepEqual(meetingsIn(`Bonjour,\n\n${block}\n\nLéa`).map(({ title, when, url }) => ({ title, when, url })), [
    { title: 'Point projet', when: 'Jeudi 17 décembre 2026, de 14 h à 15 h', url: URL1 },
  ]);
  assert.ok(JOIN_RE.test('https://bbb.univ-jfc.fr/rooms/mno-pqr-stu/join'));
  assert.ok(!JOIN_RE.test('https://bbb.evil.fr/rooms/mno-pqr-stu/join'));
});

test('réunion : au-dessus de la signature, sinon à la fin', () => {
  const block = meetingBlock({ title: 'A', when: 'W', url: URL1 });
  assert.equal(withMeeting('Bonjour,\n\nVoici le lien.\n\nLéa Martin\nFIE4', block, 'Léa Martin\nFIE4'), `Bonjour,\n\nVoici le lien.\n\n${block}\n\nLéa Martin\nFIE4`);
  assert.equal(withMeeting('Bonjour,\n\n', block, ''), `Bonjour,\n\n${block}`);
  assert.equal(withMeeting('', block, ''), `\n\n${block}`, 'message vide : la place pour écrire au-dessus');
  assert.equal(withMeeting('\n\nLéa', block, 'Léa'), `\n\n${block}\n\nLéa`, 'nouveau message signé');
  assert.equal(withMeeting('Merci Léa', block, 'Léa'), `Merci Léa\n\n${block}`, 'la signature en lignes entières seulement');
});

test('réunion : carte HTML seulement s’il y a une réunion, texte échappé', () => {
  assert.equal(mailHtml('Bonjour,\n\nÀ demain.'), null, 'sans réunion : texte seul, comme avant');
  const block = meetingBlock({ title: 'Projet <b>&</b> "test"', when: 'Jeudi 17 décembre 2026, de 14 h à 15 h', url: URL1 });
  const html = mailHtml(`Bonjour <script>alert(1)</script>,\n\nLe lien : https://exemple.fr/a?b=1&c=2.\n\n${block}\n\nLéa\n\nLe 7 déc., Paul a écrit :\n> Merci\n> <img src=x>`);
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.ok(!html.includes('<script>') && html.includes('&lt;script&gt;'), 'texte échappé');
  assert.ok(!html.includes('<img') && html.includes('&lt;img src=x&gt;'), 'citation échappée');
  assert.ok(html.includes('Projet &lt;b&gt;&amp;&lt;/b&gt; &quot;test&quot;'), 'titre échappé');
  assert.equal(html.match(new RegExp(`href="${URL1}"`, 'g')).length, 2, 'bouton et lien en clair');
  assert.ok(html.includes('>Rejoindre la réunion</a>'));
  assert.ok(html.includes('<a href="https://exemple.fr/a?b=1&amp;c=2"'), 'liens du texte cliquables, sans le point final');
  assert.ok(html.includes('<blockquote'), 'message cité en citation');
  assert.ok(!html.includes(RULE), 'les lignes du bloc deviennent la carte');
});

test('réunion : un lien d’ailleurs n’est jamais pris pour une réunion', () => {
  const fake = [RULE, 'Réunion en visio · Piège', 'Rejoindre la réunion :', 'https://bbb.univ-jfc.fr.evil.com/rooms/abc-def-ghi/join', RULE].join('\n');
  assert.equal(mailHtml(fake), null);
  assert.deepEqual(meetingsIn(`> ${RULE}\n> ${URL1}\n> ${RULE}`), [], 'bloc cité dans une réponse : reste une citation');
});
