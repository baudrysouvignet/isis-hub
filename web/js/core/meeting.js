// Réunion en visio dans un mail (bouton « Réunion » de l'éditeur) : le bloc de texte ajouté au
// message, et sa carte « Rejoindre la réunion » dans la version HTML du mail, comme Outlook le fait
// pour une réunion Teams ou Zoom. Fonctions pures : la salle elle-même est créée par portals/bbb.js.

import { DAYS, MONTHS, weekday } from './dates.js';
import { timeLabel } from './bde.js';

/** Ligne qui encadre le bloc, comme dans Outlook. */
export const RULE = '_'.repeat(40);
const HEAD = 'Réunion en visio';
const JOIN_LABEL = 'Rejoindre la réunion';
const FOOT = 'Visio de l’université (BigBlueButton), depuis un navigateur, sans rien installer.';
/** Lien d'invitation d'une salle de la visio de l'université. */
export const JOIN_RE = /https:\/\/bbb\.univ-jfc\.fr\/rooms\/\w{3}(?:-\w{3}){2,3}\/join/;

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** « Mercredi 17 décembre 2026, de 14 h à 15 h 30 » (jour « AAAA-MM-JJ », heures « HH:MM »). */
export function meetingWhen(day, start, end) {
  const [y, m, d] = day.split('-').map(Number);
  const date = `${cap(DAYS[weekday(day)])} ${d} ${MONTHS[m - 1]} ${y}`;
  return end ? `${date}, de ${timeLabel(start)} à ${timeLabel(end)}` : `${date}, à ${timeLabel(start)}`;
}

/** Bloc de texte de la réunion, tel qu'il s'ajoute au message (et part en texte brut). */
export function meetingBlock({ title, when, url }) {
  const name = oneLine(title);
  return [RULE, '', name ? `${HEAD} · ${name}` : HEAD, oneLine(when), '', `${JOIN_LABEL} :`, url, '', FOOT, RULE].join('\n');
}

/**
 * Message avec le bloc de la réunion : au-dessus de la signature `sig` si elle y est (lignes
 * entières), sinon à la fin du texte. Un message encore vide garde la place pour écrire au-dessus.
 */
export function withMeeting(body, block, sig = '') {
  const b = String(body ?? '');
  const s = String(sig ?? '').trim();
  let at = -1;
  if (s) {
    for (let i = b.lastIndexOf(s); i >= 0; i = i ? b.lastIndexOf(s, i - 1) : -1) {
      const after = i + s.length;
      if ((i === 0 || b[i - 1] === '\n') && (after === b.length || b[after] === '\n')) {
        at = i;
        break;
      }
    }
  }
  if (at < 0) {
    const head = b.replace(/\s+$/, '');
    return head ? `${head}\n\n${block}` : `\n\n${block}`;
  }
  const head = b.slice(0, at).replace(/\s+$/, '');
  return `${head ? `${head}\n\n` : '\n\n'}${block}\n\n${b.slice(at)}`;
}

/** Blocs de réunion d'un texte : [{ from, to, title, when, url }] (lignes `from` à `to` incluses). */
export function meetingsIn(text) {
  const lines = String(text ?? '').split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() !== RULE) continue;
    const j = lines.findIndex((l, k) => k > i && l.trim() === RULE);
    if (j < 0) break;
    const inner = lines.slice(i + 1, j).map((l) => l.trim());
    const url = inner.map((l) => JOIN_RE.exec(l)?.[0]).find(Boolean);
    if (!url) continue;
    const head = inner.find((l) => l.startsWith(HEAD));
    const title = head ? head.slice(HEAD.length).replace(/^\s*·\s*/, '') : '';
    const rest = inner.filter((l) => l && l !== head && !JOIN_RE.test(l) && !l.startsWith(JOIN_LABEL) && l !== FOOT);
    out.push({ from: i, to: j, title, when: rest.join(' · '), url });
    i = j;
  }
  return out;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const URL_RE = /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/g;
const linkify = (s) => {
  let out = '';
  let last = 0;
  for (const m of s.matchAll(URL_RE)) {
    out += esc(s.slice(last, m.index)) + `<a href="${esc(m[0])}" style="color:#1f6f8b">${esc(m[0])}</a>`;
    last = m.index + m[0].length;
  }
  return out + esc(s.slice(last));
};

const FONT = "font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

/** Carte « Rejoindre la réunion » : tableaux et styles en ligne, lus par Outlook comme par les webmails. */
function card({ title, when, url }) {
  const u = esc(url);
  return (
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;margin:18px 0;width:100%;max-width:560px;border:1px solid #d5dde3;border-radius:10px">` +
    `<tr><td style="padding:18px 20px;${FONT};color:#1d2a33">` +
    `<div style="font-size:12px;font-weight:600;letter-spacing:.05em;text-transform:uppercase;color:#5c6f7c">${esc(HEAD)}</div>` +
    (title ? `<div style="font-size:18px;font-weight:600;line-height:1.3;margin:4px 0 2px">${esc(title)}</div>` : '') +
    (when ? `<div style="font-size:14px;color:#3b4d59">${esc(when)}</div>` : '') +
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0 12px"><tr><td style="background:#1f6f8b;border-radius:8px">` +
    `<a href="${u}" style="display:inline-block;padding:11px 20px;${FONT};font-size:14px;font-weight:600;color:#ffffff;text-decoration:none">${esc(JOIN_LABEL)}</a>` +
    `</td></tr></table>` +
    `<div style="font-size:12.5px;color:#5c6f7c">Ou ouvre ce lien : <a href="${u}" style="color:#1f6f8b">${u}</a></div>` +
    `<div style="font-size:12.5px;color:#5c6f7c;margin-top:4px">${esc(FOOT)}</div>` +
    `</td></tr></table>`
  );
}

/** Texte (lignes sans bloc) → paragraphes ; les lignes « > » d'une réponse en citation. */
function prose(lines) {
  let html = '';
  let para = [];
  let quoted = [];
  const flushPara = () => {
    if (para.length) html += `<p style="margin:0 0 12px">${para.map(linkify).join('<br>')}</p>`;
    para = [];
  };
  const flushQuote = () => {
    if (quoted.length) html += `<blockquote style="margin:0 0 12px;padding:0 0 0 12px;border-left:3px solid #d5dde3;color:#5c6f7c">${quoted.map((l) => linkify(l) || '&nbsp;').join('<br>')}</blockquote>`;
    quoted = [];
  };
  for (const line of lines) {
    if (/^>/.test(line)) {
      flushPara();
      quoted.push(line.replace(/^> ?/, ''));
    } else if (!line.trim()) {
      flushPara();
      flushQuote();
    } else {
      flushQuote();
      para.push(line);
    }
  }
  flushPara();
  flushQuote();
  return html;
}

/**
 * Version HTML d'un message qui contient une réunion (carte « Rejoindre la réunion »), ou null : un
 * message sans réunion part en texte seul, comme avant.
 */
export function mailHtml(text) {
  const t = String(text ?? '').replace(/\r\n?/g, '\n');
  const found = meetingsIn(t);
  if (!found.length) return null;
  const lines = t.split('\n');
  let body = '';
  let at = 0;
  for (const m of found) {
    body += prose(lines.slice(at, m.from)) + card(m);
    at = m.to + 1;
  }
  body += prose(lines.slice(at));
  return `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="margin:0;${FONT};font-size:14px;line-height:1.5;color:#1d2a33">${body}</body></html>`;
}
