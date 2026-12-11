// Écrire, répondre, transférer, avec l'annuaire partagé de la messagerie.
// Le message part par la messagerie universitaire de l'étudiant, à travers le tunnel chiffré :
// ISIS Hub ne voit ni le texte, ni les pièces jointes, ni les destinataires.

import { $, $$, h, icon, lockScroll, motionOK, toast, EASE, EASE_IO } from '../core/dom.js';
import * as D from '../core/dates.js';
import * as mail from '../portals/mail.js';
import { normalize } from '../portals/match.js';
import { parseAddresses, looksLikeList } from '../core/addrlist.js';
import { modal } from './layout.js';
import { openLayer, closeLayer } from '../core/nav.js';
import * as MP from '../core/mailprefs.js';
import { createMeeting } from '../portals/bbb.js';
import { meetingBlock, meetingWhen, withMeeting } from '../core/meeting.js';

const kb = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1).replace('.', ',')} Mo` : `${Math.max(1, Math.round(n / 1024))} Ko`);
const initials = (name) =>
  name
    .split(/[\s@._-]+/)
    .filter((w) => /\p{L}/u.test(w))
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('') || '?';
const avatarClass = (text) => `av-${([...text].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % 6) + 1}`;
const CAT_LABEL = { staff: 'Personnel', etud: 'Étudiant', liste: 'Liste de diffusion', recent: 'Écrit récemment' };

export function createComposer({ app, onSessionLost, onDrafts }) {
  const comp = $('[data-composer]');
  const form = $('[data-cmp-form]', comp);
  const ac = $('[data-ac]', comp);
  const subject = $('[data-cmp-subject]', comp);
  const text = $('[data-cmp-text]', comp);
  const quote = $('[data-cmp-quote]', comp);
  const ccRow = $('[data-cc-row]', comp);
  const ccBtn = $('[data-cc-toggle]', comp);
  const bccRow = $('[data-bcc-row]', comp);
  const bccBtn = $('[data-bcc-toggle]', comp);
  const filesBox = $('[data-cmp-files]', comp);
  const fileInput = $('[data-cmp-file]', comp);
  const error = $('[data-cmp-error]', comp);
  const sendBtn = $('[data-cmp-send]', comp);
  const boxes = { to: $('[data-recips="to"]', comp), cc: $('[data-recips="cc"]', comp), bcc: $('[data-recips="bcc"]', comp) };
  // Téléphone : « À » partage sa ligne avec Annuaire, Cc et Cci ; une aide plus courte, jamais coupée.
  const phoneMQ = matchMedia('(max-width: 759.98px)');
  const toInput = $('[data-recip-input]', boxes.to);
  const fitPlaceholder = () => (toInput.placeholder = phoneMQ.matches ? 'Nom ou adresse' : 'Nom, service ou adresse');
  phoneMQ.addEventListener('change', fitPlaceholder);
  fitPlaceholder();
  // Le texte grandit avec ce qu'on écrit (la page défile, pas une petite zone dans la zone).
  const growText = () => {
    text.style.setProperty('height', 'auto');
    text.style.setProperty('height', `${Math.max(phoneMQ.matches ? 160 : 280, text.scrollHeight + 2)}px`);
  };
  text.addEventListener('input', growText);

  let files = []; // { name, type, size, bytes?, source? }
  let context = {}; // { inReplyTo, references, quoted, forwardOf, draft, outboxCopy (envoi raté : voir mail.send) }
  let acState = { items: [], index: -1, input: null, box: null };
  let searchTimer = null;
  let searchToken = 0;
  // Adresse refusée (Entrée, Envoyer) : dite sous l'objet, effacée dès qu'on corrige le champ.
  let addrError = false;
  const showError = (msg) => {
    error.textContent = msg;
    error.hidden = false;
    addrError = true;
  };
  const clearError = () => {
    if (addrError) error.hidden = true;
    addrError = false;
  };

  // ------------------------------------------------------------ destinataires

  const chips = (box) => $$('.rchip', box).map((c) => ({ address: c.dataset.email, name: c.dataset.name }));

  // Une adresse n'est que dans un champ : ajoutée dans À, Cc ou Cci, elle quitte les deux autres (être
  // à la fois destinataire et en copie n'a pas de sens). `quiet` : message préparé (réponse,
  // brouillon), sans annonce.
  const FIELD = { to: 'À', cc: 'Cc', bcc: 'Cci' };
  function addChip(box, person, { quiet = false } = {}) {
    const address = person.email.toLowerCase();
    if (chips(box).some((c) => c.address === address)) return;
    const target = Object.keys(boxes).find((k) => boxes[k] === box);
    const dups = Object.entries(boxes)
      .filter(([, other]) => other !== box)
      .map(([k, other]) => [k, $$('.rchip', other).find((c) => c.dataset.email === address)])
      .filter(([, c]) => c);
    // Adresse tapée en entier : le nom déjà connu dans l'autre champ (« Tom », pas l'adresse).
    const typed = !person.name || person.name.toLowerCase() === address;
    const name = (typed && dups[0]?.[1].dataset.name) || person.name || address;
    for (const [k, dup] of dups) {
      dup.remove();
      if (!quiet) toast(`${name} passe de ${FIELD[k]} à ${FIELD[target]}.`, 'check');
    }
    const chip = h(
      'span.rchip',
      { title: address, data: { email: address, name } },
      h('span.avatar', { class: avatarClass(address), text: initials(name) }),
      h('span.rchip-n', { text: name }), // un nom long se coupe (…) au lieu d'élargir la ligne
      h('button', {
        type: 'button',
        text: '×',
        attrs: { 'aria-label': `Retirer ${name}` },
        on: { click: () => (chip.remove(), $('[data-recip-input]', box).focus()) },
      }),
    );
    box.insertBefore(chip, $('[data-recip-input]', box));
  }

  function closeAc() {
    clearTimeout(searchTimer); // une recherche encore en route ne rouvre pas la liste
    searchToken++;
    ac.hidden = true;
    acState = { items: [], index: -1, input: null, box: null };
    $$('[data-recip-input]', comp).forEach((i) => i.setAttribute('aria-expanded', 'false'));
  }

  function renderAc(input, box, items, note) {
    // Réponse de l'annuaire arrivée après qu'on a quitté le champ : la liste ne s'ouvre plus par-dessus
    // l'objet (un clic sur l'objet y ajoutait un destinataire).
    if (document.activeElement !== input) return;
    acState = { items, index: items.length ? 0 : -1, input, box };
    ac.replaceChildren(
      ...items.map((p, k) =>
        h(
          'li.ac-item',
          {
            id: `ac-${k}`,
            attrs: { role: 'option', 'aria-selected': String(k === 0) },
            on: {
              mousedown: (e) => {
                e.preventDefault();
                addChip(box, p);
                input.value = '';
                closeAc();
                input.focus();
              },
            },
          },
          h('span.avatar', { class: avatarClass(p.email), text: initials(p.name) }),
          h('span.link-txt', {}, h('b', { text: p.name }), h('span', { text: `${CAT_LABEL[p.cat] ?? ''} · ${p.email}` })),
          p.cat === 'recent' ? h('span.ac-recent', { attrs: { 'aria-hidden': 'true' } }, icon('clock', 'ic ic--xs')) : null,
        ),
      ),
    );
    if (!items.length) ac.replaceChildren(h('li.ac-item', {}, h('span.cs-none', { text: note })));
    // Juste sous le champ tapé (À, Cc ou Cci, sur une ou plusieurs lignes), jamais par-dessus.
    const top = input.getBoundingClientRect().bottom - form.getBoundingClientRect().top + 6;
    ac.style.setProperty('top', `${Math.round(top)}px`);
    ac.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  }

  /** Aide sous le champ quand l'annuaire ne propose personne : ce que fera Entrée, ou pourquoi rien. */
  function addressNote(q, box) {
    if (!/@/.test(q)) return 'Aucun contact trouvé';
    if (!mail.EMAIL_RE.test(q)) return 'Adresse incomplète : prenom.nom@univ-jfc.fr, par exemple';
    if (chips(box).some((c) => c.address === q.toLowerCase())) return 'Déjà dans les destinataires';
    return 'Entrée pour ajouter cette adresse';
  }

  /** Destinataires récents (boîte « Envoyés ») qui correspondent à ce qui est tapé. */
  let recents = [];
  const loadRecents = () =>
    mail
      .recentRecipients()
      .then((list) => (recents = list))
      .catch(() => (recents = []));
  function recentMatches(q, box) {
    const n = normalize(q);
    return recents.filter((p) => !chips(box).some((c) => c.address === p.email) && (!n || normalize(`${p.name} ${p.email}`).includes(n)));
  }

  function suggest(input, box) {
    const q = input.value.trim();
    clearTimeout(searchTimer);
    // Champ vide ou une lettre : les dernières personnes à qui l'étudiant a écrit, en premier.
    if (q.length < 2) {
      const mine = recentMatches(q, box).slice(0, 6);
      return mine.length && document.activeElement === input ? renderAc(input, box, mine, '') : closeAc();
    }
    const token = ++searchToken;
    searchTimer = setTimeout(async () => {
      try {
        const mine = recentMatches(q, box).slice(0, 4);
        const dir = (await mail.searchContacts(q, 8)).filter((p) => !chips(box).some((c) => c.address === p.email) && !mine.some((r) => r.email === p.email));
        const found = [...mine, ...dir].slice(0, 10);
        if (token !== searchToken || input.value.trim() !== q) return;
        renderAc(input, box, found, addressNote(q, box));
      } catch (err) {
        if (token === searchToken) renderAc(input, box, [], `Annuaire indisponible (${err.message})`);
      }
    }, 220);
  }

  /**
   * Liste d'adresses collée (« Paul BERNARD <paul…>, Léa… », une colonne de tableur…) : chaque
   * adresse devient un destinataire ; ce qui n'en était pas une reste dans le champ.
   */
  function takeList(input, box, text) {
    const { people, rest } = parseAddresses(text);
    const before = chips(box).length;
    people.filter((p) => mail.EMAIL_RE.test(p.email)).forEach((p) => addChip(box, p));
    const added = chips(box).length - before;
    input.value = rest;
    closeAc();
    if (added) toast(added > 1 ? `${added} destinataires ajoutés` : '1 destinataire ajouté', 'check');
    return added;
  }

  for (const box of Object.values(boxes)) {
    const input = $('[data-recip-input]', box);
    input.addEventListener('paste', (e) => {
      const text = e.clipboardData?.getData('text/plain') ?? '';
      if (!looksLikeList(text)) return;
      e.preventDefault();
      takeList(input, box, `${input.value} ${text}`);
    });
    // Collage sans événement « paste » (certains claviers de téléphone), ou dépôt de texte. « Nom <adr »
    // tapé à la main attend le « > » : l'adresse n'est pas coupée en route.
    input.addEventListener('input', () => {
      clearError();
      return looksLikeList(input.value) && /[,;\n>]/.test(input.value) ? takeList(input, box, input.value) : suggest(input, box);
    });
    input.addEventListener('focus', () => !input.value && suggest(input, box));
    // Retour dans le champ entre-temps (× d'une puce) : la liste reste ouverte.
    input.addEventListener('blur', () => setTimeout(() => document.activeElement !== input && closeAc(), 150));
    input.addEventListener('keydown', (e) => {
      const { items } = acState;
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && items.length) {
        e.preventDefault();
        acState.index = (acState.index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        $$('.ac-item', ac).forEach((x, k) => x.setAttribute('aria-selected', String(k === acState.index)));
        input.setAttribute('aria-activedescendant', `ac-${acState.index}`);
      }
      if (e.key === 'Enter' || e.key === ',' || e.key === ';') {
        const v = input.value.trim();
        if (!v) return;
        e.preventDefault();
        if (acState.index >= 0 && items[acState.index]) addChip(box, items[acState.index]);
        else if (mail.EMAIL_RE.test(v)) addChip(box, { email: v, name: v });
        else {
          // Ni contact choisi, ni adresse complète : on le dit, au lieu de ne rien faire.
          if (e.key === 'Enter') showError(/@/.test(v) ? `« ${v} » n’est pas une adresse complète.` : `Aucun contact « ${v} » : choisis-le dans la liste ou tape son adresse.`);
          return;
        }
        input.value = '';
        closeAc();
        clearError();
      }
      if (e.key === 'Backspace' && !input.value) $$('.rchip', box).pop()?.remove();
      if (e.key === 'Escape' && !ac.hidden) {
        e.stopPropagation();
        closeAc();
      }
    });
    box.addEventListener('click', (e) => e.target === box && input.focus());
  }
  // Beaucoup de destinataires : quand on écrit ailleurs (objet, message), une ligne À, Cc ou Cci qui
  // tient sur plusieurs lignes se replie sur une seule (« Paul Durand, Tom +4 ») pour laisser la place
  // au message ; la toucher la déplie et y remet le curseur. Rien n'est retiré.
  const FOLD_H = 48; // au-delà, les puces tiennent sur plus d'une ligne
  function foldBox(box, on) {
    let sum = $('.recips-sum', box);
    if (!on) {
      box.classList.remove('is-folded');
      return;
    }
    const list = chips(box);
    if (!list.length || box.closest('[hidden]') || box.classList.contains('is-folded') || box.offsetHeight <= FOLD_H) return;
    // Adresse tapée sans nom : sa partie avant « @ », plus courte. Un seul nom sur un écran étroit.
    const names = list.map((c) => (c.name && c.name !== c.address ? c.name : c.address.split('@')[0]));
    const shown = box.clientWidth < 300 ? 1 : 2;
    const more = names.length - shown;
    const field = FIELD[Object.keys(boxes).find((k) => boxes[k] === box)];
    if (!sum) {
      sum = h('button.recips-sum', { type: 'button', on: { click: () => (foldBox(box, false), $('[data-recip-input]', box).focus()) } });
      box.prepend(sum);
    }
    const others = more > 0 ? ` et ${more} autre${more > 1 ? 's' : ''}` : '';
    // « +4 » : le nom garde la place. (replaceChildren écrivait « null » quand il n'y avait pas de « +N ».)
    sum.replaceChildren(...[h('span.rs-names', { text: names.slice(0, shown).join(', ') }), others && h('span.rs-more', { text: `+${more}` })].filter(Boolean));
    sum.setAttribute('aria-label', `${field} : ${names.length > 1 ? `${names.length} destinataires` : '1 destinataire'}, ${names.slice(0, shown).join(', ')}${others}. Modifier`);
    box.classList.add('is-folded');
  }
  const unfoldAll = () => Object.values(boxes).forEach((b) => foldBox(b, false));
  comp.addEventListener('focusin', (e) => {
    const box = e.target.closest('.recips');
    if (box) return foldBox(box, false);
    // Suggestions, annuaire, boutons Cc/Cci : on est encore sur les destinataires.
    if (e.target.closest('.ac, [data-open-dir], .cmp-cc-toggle')) return;
    Object.values(boxes).forEach((b) => foldBox(b, true));
  });

  // Cc, Cci : une ligne qui a des destinataires ne se masque pas (ils seraient retirés de l'envoi sans
  // que l'on s'en aperçoive). Téléphone : un seul bouton « Cc/Cci » ouvre les deux lignes.
  const showRow = (btn, row, on) => {
    row.hidden = !on;
    btn.setAttribute('aria-pressed', String(on));
  };
  for (const [btn, row, box] of [
    [ccBtn, ccRow, boxes.cc],
    [bccBtn, bccRow, boxes.bcc],
  ]) {
    btn.addEventListener('click', () => {
      if (!row.hidden && chips(box).length) {
        toast('Retire d’abord les destinataires de cette ligne.', 'alert');
        return $('[data-recip-input]', box).focus();
      }
      const on = row.hidden;
      showRow(btn, row, on);
      if (btn === ccBtn && phoneMQ.matches && !(bccRow.hidden === false && chips(boxes.bcc).length)) showRow(bccBtn, bccRow, on);
      if (on) $('input', row).focus();
    });
  }

  // ------------------------------------------------------------ pièces jointes

  function renderFiles() {
    filesBox.hidden = !files.length;
    filesBox.replaceChildren(
      ...files.map((f, i) =>
        h(
          'span.cmp-file',
          { title: f.name }, // nom long coupé (…) : en entier au survol
          icon('clip', 'ic ic--sm'),
          h('span', { text: f.name }),
          h('small', { text: f.source ? `${kb(f.size)} · d’origine` : kb(f.size) }),
          h('button', {
            type: 'button',
            text: '×',
            attrs: { 'aria-label': `Retirer ${f.name}` },
            on: { click: () => (files.splice(i, 1), renderFiles()) },
          }),
        ),
      ),
    );
  }
  async function addFiles(list) {
    for (const file of list) {
      if (!file.size && !file.type) continue; // dossier glissé : ignoré
      const total = files.reduce((n, f) => n + f.size, 0) + file.size;
      if (total > mail.MAX_ATTACHMENTS) {
        toast(`« ${file.name} » dépasse la limite de 15 Mo de pièces jointes.`);
        continue;
      }
      files.push({ name: file.name, type: file.type, size: file.size, bytes: new Uint8Array(await file.arrayBuffer()) });
    }
    renderFiles();
  }
  $('[data-cmp-attach]', comp).addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    await addFiles([...fileInput.files]);
    fileInput.value = '';
  });
  // Glisser des fichiers n'importe où sur le message les ajoute en pièces jointes.
  const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');
  let dragDepth = 0;
  comp.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    comp.classList.add('is-dropping');
  });
  comp.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  comp.addEventListener('dragleave', () => {
    if (--dragDepth <= 0) {
      dragDepth = 0;
      comp.classList.toggle('is-dropping', false);
    }
  });
  comp.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    comp.classList.toggle('is-dropping', false);
    addFiles([...e.dataTransfer.files]);
  });
  // Un fichier lâché à côté ne doit pas remplacer la page (le navigateur l'ouvrirait).
  addEventListener('dragover', (e) => !comp.hidden && hasFiles(e) && e.preventDefault());
  addEventListener('drop', (e) => !comp.hidden && hasFiles(e) && e.preventDefault());

  // ------------------------------------------------------------ affichage

  const reader = $('[data-reader]');
  // « Retour » du téléphone : ferme l'éditeur (et garde le brouillon, comme « Fermer »), sans quitter
  // le Hub. Le mail en dessous, s'il y en a un, reste ouvert et n'est plus atteignable au clavier.
  let layer = null;
  // Ouvert ou fermé, dès la décision (l'animation de fermeture laisse `comp.hidden` à false un instant :
  // « Retour » remettait alors une étape dans l'historique, et le « Retour » suivant ne faisait rien).
  let visible = false;
  const pushLayer = () => {
    layer ??= openLayer(() => {
      layer = null;
      close().finally(() => visible && pushLayer()); // resté ouvert (session perdue) : de nouveau « Retour »
    });
  };
  // État de la page à l'ouverture de l'éditeur, remis tel quel à sa fermeture. Ne pas le déduire du
  // mail ouvert : à côté de la liste (messagerie plein écran, ordinateur), un mail ouvert ne cache
  // pas la liste ; « Répondre » puis « Fermer » la laissait cachée et inerte.
  let before = null;
  // Ce qui a ouvert l'éditeur (bouton « Écrire », « Répondre », brouillon…) : le focus clavier y revient
  // à la fermeture ; sinon (bouton disparu entre-temps) à un repère proche. Il n'allait nulle part.
  let opener = null;
  const focusable = (el) => el?.isConnected && !el.disabled && !el.closest('[inert], [hidden]') && el.getClientRects().length > 0;
  function giveFocusBack(from) {
    const active = document.activeElement;
    if (active && active !== document.body && !comp.contains(active)) return; // le focus est déjà ailleurs, voulu
    const mailFab = $('[data-compose]');
    const replyBtn = reader.hidden ? null : $('[data-reply="one"]', reader);
    const login = $('[data-login-open]'); // session perdue pendant l'écriture : « Se connecter », en haut
    const target = [from, replyBtn, mailFab, login].find(focusable);
    target?.focus({ preventScroll: true });
  }
  function show() {
    if (comp.hidden) {
      before = { overlay: app.classList.contains('has-overlay'), inert: $('[data-bento]').inert, reader: !reader.hidden && !reader.classList.contains('is-docked') };
      const active = document.activeElement;
      opener = active && active !== document.body && !comp.contains(active) ? active : null;
    }
    comp.hidden = false;
    visible = true;
    pushLayer();
    reader.inert = !reader.hidden;
    app.classList.add('has-overlay');
    $('[data-bento]').inert = true;
    lockScroll(true);
    if (motionOK()) comp.animate([{ opacity: 0, transform: 'translateY(24px) scale(.985)' }, { opacity: 1, transform: 'none' }], { duration: 380, easing: EASE });
  }
  function hide() {
    visible = false;
    if (layer) {
      const id = layer;
      layer = null;
      closeLayer(id);
    }
    reader.inert = false;
    const prev = before ?? { overlay: !reader.hidden && !reader.classList.contains('is-docked'), inert: false };
    before = null;
    // Le mail d'en dessous a été fermé entre-temps (session perdue) : plus de voile ni de page figée.
    if (prev.reader && reader.hidden) prev.overlay = prev.inert = false;
    const from = opener;
    opener = null;
    const done = () => {
      comp.hidden = true;
      files = [];
      app.classList.toggle('has-overlay', prev.overlay);
      $('[data-bento]').inert = prev.inert;
      if (!prev.overlay && !app.classList.contains('has-expanded')) lockScroll(false); // messagerie plein écran : reste figée
      if (!visible) giveFocusBack(from); // (rouvert pendant l'animation : le focus reste dans l'éditeur)
    };
    if (motionOK()) comp.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(24px) scale(.985)' }], { duration: 260, easing: EASE_IO }).onfinish = done;
    else done();
  }
  // ------------------------------------------------------------ brouillons
  // Les brouillons sont ceux de la messagerie de l'université (dossier « Brouillons » : retrouvés dans
  // la webmail et Outlook). Fermer un message modifié l'y enregistre ; l'envoyer supprime son brouillon.

  let initial = '';
  /** État du message, pour savoir s'il a changé depuis l'ouverture ou le dernier enregistrement. */
  const snapshot = () =>
    JSON.stringify([chips(boxes.to), ccRow.hidden ? [] : chips(boxes.cc), bccRow.hidden ? [] : chips(boxes.bcc), subject.value, text.value, files.map((f) => f.name)]);
  const dirty = () => snapshot() !== initial;

  /** Le message tel qu'il partirait : destinataires (tapés compris), texte et message cité, pièces jointes. */
  function takeTyped() {
    for (const box of Object.values(boxes)) {
      const input = $('[data-recip-input]', box);
      if (mail.EMAIL_RE.test(input.value.trim())) {
        addChip(box, { email: input.value.trim(), name: input.value.trim() });
        input.value = '';
      }
    }
  }
  async function collect() {
    takeTyped();
    const ready = [];
    // Pièce jointe d'un mail transféré ou d'un brouillon : lue une fois et gardée, le brouillon
    // d'origine disparaissant au premier enregistrement.
    for (const f of files) {
      f.bytes ??= await mail.partBytes(f.from ?? context.forwardOf, f.source);
      ready.push({ name: f.name, type: f.type, bytes: f.bytes });
    }
    let body = text.value;
    if (context.quoted) body += `\n\n${context.quoted.head}\n${context.quoted.lines.map((l) => (context.forwardOf ? l : `> ${l}`)).join('\n')}`;
    return { to: chips(boxes.to), cc: ccRow.hidden ? [] : chips(boxes.cc), bcc: bccRow.hidden ? [] : chips(boxes.bcc), subject: subject.value, text: body, files: ready };
  }

  // Un seul enregistrement à la fois : un deuxième clic, « Fermer » ou « Envoyer » pendant qu'il
  // tourne attendent le même (jamais deux brouillons, jamais un brouillon oublié après l'envoi).
  let saving = null;
  function saveDraft({ quiet = false } = {}) {
    if (saving) return saving;
    const btn = $('[data-cmp-draft]', comp);
    btn.disabled = true;
    saving = (async () => {
      takeTyped();
      const snap = snapshot(); // ce qui est tapé pendant l'enregistrement reste « à enregistrer »
      const saved = await mail.saveDraft(await collect(), context.draft);
      context.draft = saved;
      initial = snap;
      $('[data-cmp-draft-state]', comp).textContent = `Brouillon enregistré à ${D.hhmm(D.paris(new Date()).minutes)}, dans ta messagerie.`;
      if (!quiet) toast('Brouillon enregistré dans ta messagerie (« Brouillons »).', 'check');
      onDrafts?.();
      return saved;
    })().finally(() => {
      saving = null;
      btn.disabled = false;
    });
    return saving;
  }
  /** Session de la messagerie perdue : le message reste ouvert, rien n'est perdu. */
  function keepOnLostSession() {
    error.textContent = 'Session de la messagerie expirée : reconnecte-toi au Hub (« Se connecter », en haut) ; ton message reste ici, envoie-le ou ferme-le ensuite.';
    error.hidden = false;
    addrError = false;
    // Le Hub passe en « Se connecter » (sans rien effacer ici) : sinon rien ne permettait de se
    // reconnecter sans se déconnecter, ce qui efface le message.
    onSessionLost?.('mail');
  }
  $('[data-cmp-draft]', comp).addEventListener('click', () =>
    saveDraft().catch((err) => {
      if (err.name === 'NotSignedIn') return keepOnLostSession();
      error.textContent = `Brouillon non enregistré : ${err.message}`;
      error.hidden = false;
    }),
  );
  $('[data-cmp-discard]', comp).addEventListener('click', async () => {
    if ((dirty() || context.draft) && !confirm(context.draft ? 'Supprimer ce message et son brouillon ?' : 'Supprimer ce message ?')) return;
    const draft = context.draft;
    context.draft = null;
    initial = snapshot();
    hide();
    if (draft) {
      await mail
        .deleteDraft(draft, { toTrash: true })
        .then(() => toast('Brouillon mis à la corbeille.', 'check'))
        .catch((err) => toast(`Brouillon non supprimé : ${err.message}`, 'alert'));
      onDrafts?.();
    }
  });

  /** Reprend un brouillon de la messagerie (liste « Brouillons »). */
  async function editDraft(m) {
    let body = '';
    let html = false;
    try {
      ({ text: body, html } = await mail.draftText(m));
    } catch (err) {
      if (err.name === 'NotSignedIn') return onSessionLost('mail');
      return toast(`Brouillon illisible : ${err.message}`, 'alert');
    }
    const person = (p) => ({ email: p.address, name: p.name || p.address });
    await open({ title: 'Brouillon', to: m.to.map(person), cc: m.cc.map(person), bcc: m.bcc.map(person), subject: m.subject === '(sans objet)' ? '' : m.subject, body, draft: m });
    if (html) $('[data-cmp-draft-state]', comp).textContent = 'Brouillon de la webmail repris en texte simple : sa mise en forme ne sera pas gardée.';
  }

  /** Fermer : un message modifié est d'abord gardé dans « Brouillons » (rien ne se perd). */
  let closing = false;
  async function close() {
    if (!visible || closing) return; // déjà en train de se refermer : un deuxième Échap ou « Retour » ne refait rien
    closing = true;
    try {
      // Ce qui a été tapé pendant un enregistrement en cours est enregistré à son tour.
      for (let i = 0; i < 3 && (saving || dirty()); i++) await (saving ?? saveDraft());
    } catch (err) {
      if (err.name === 'NotSignedIn') return keepOnLostSession();
      if (!confirm(`Brouillon non enregistré (${err.message}). Fermer quand même et perdre ce message ?`)) return;
    } finally {
      closing = false;
    }
    hide();
  }
  $$('[data-cmp-close]', comp).forEach((b) => b.addEventListener('click', close));
  comp.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && ac.hidden && !document.querySelector('dialog[open]')) {
      e.stopPropagation();
      close();
    }
  });

  // Entrée dans un champ d'une ligne (destinataires, objet) n'envoie jamais le message : un mail
  // vide partait. Dans l'objet, elle passe au texte. L'envoi : le bouton, ou Ctrl/⌘ + Entrée.
  form.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || e.target.tagName !== 'INPUT') return;
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) form.requestSubmit();
    else if (e.target === subject) text.focus();
  });

  /**
   * Déconnexion ou session perdue : tout le brouillon est oublié, sans demander (la personne
   * suivante sur cet appareil ne voit ni le texte, ni les destinataires, ni les pièces jointes).
   */
  function reset() {
    unfoldAll();
    $$('.rchip', comp).forEach((c) => c.remove());
    $$('[data-recip-input]', comp).forEach((i) => (i.value = ''));
    subject.value = '';
    text.value = '';
    quote.replaceChildren();
    quote.hidden = true;
    context = { inReplyTo: null, references: [], quoted: null, forwardOf: null, draft: null };
    files = [];
    renderFiles();
    $('[data-cmp-from]', comp).textContent = '';
    closeAc();
    if (!comp.hidden) hide();
  }

  /**
   * Ouvre l'éditeur. `to`, `cc`, `bcc` : [{ email, name }]. `draft` : brouillon de la messagerie repris
   * (remplacé à chaque enregistrement, supprimé à l'envoi) ; pas de signature ajoutée, elle y est déjà.
   */
  async function open({ to = [], cc = [], bcc = [], subject: subj = '', body = '', quoted = null, title = 'Nouveau message', inReplyTo = null, references = [], forwardOf = null, draft = null, focusRecipient = '' } = {}) {
    unfoldAll();
    $$('.rchip', comp).forEach((c) => c.remove());
    $$('[data-recip-input]', comp).forEach((i) => (i.value = '')); // rien de tapé dans le message d'avant
    closeAc();
    to.forEach((p) => addChip(boxes.to, p, { quiet: true }));
    cc.forEach((p) => addChip(boxes.cc, p, { quiet: true }));
    bcc.forEach((p) => addChip(boxes.bcc, p, { quiet: true }));
    ccRow.hidden = !cc.length;
    ccBtn.setAttribute('aria-pressed', String(Boolean(cc.length)));
    bccRow.hidden = !bcc.length;
    bccBtn.setAttribute('aria-pressed', String(Boolean(bcc.length)));
    subject.value = subj;
    // Signature : sous le texte, au-dessus du message cité (ajouté à l'envoi), si elle est activée.
    const sig = MP.signature();
    text.value = sig.on && !draft ? MP.withSignature(body, sig.text) : body;
    error.hidden = true;
    addrError = false;
    quote.hidden = !quoted;
    // Message cité (jusqu'à 400 lignes) : replié derrière son en-tête, comme Gmail ; il part en entier.
    if (quoted) {
      quote.replaceChildren(
        h('details.cmp-quote-d', {},
          h('summary.cmp-quote-head', { text: quoted.head }),
          ...quoted.lines.map((l) => h('p', { text: l || ' ' })),
        ),
      );
    }
    growText();
    $('[data-cmp-title]', comp).textContent = title;
    context = { inReplyTo, references, quoted, forwardOf, draft };
    files = [];
    const from = forwardOf ?? draft; // pièces jointes d'origine, relues au moment d'envoyer
    if (from) {
      files = mail.attachmentParts(from.structure).map((p) => ({ name: p.fileName || 'pièce jointe', type: p.mime, size: p.size ?? 0, source: p, from }));
    }
    renderFiles();
    initial = snapshot();
    $('[data-cmp-draft-state]', comp).textContent = draft ? 'Brouillon repris de ta messagerie.' : 'Fermer garde aussi ton message dans « Brouillons ».';
    show();
    loadRecents();
    try {
      const from = await mail.me();
      $('[data-cmp-from]', comp).textContent = `Envoyé par ta messagerie universitaire (${from.address}), via le tunnel chiffré.`;
    } catch {}
    setTimeout(() => {
      const input = $('[data-recip-input]', boxes.to);
      if (focusRecipient) {
        input.value = focusRecipient;
        input.focus();
        suggest(input, boxes.to);
      } else (to.length ? text : input).focus();
      if (to.length && !focusRecipient) text.setSelectionRange(0, 0);
    }, 60);
  }

  // ------------------------------------------------------------ signature

  const sigDialog = $('[data-sig-sheet]');
  const sigText = $('[data-sig-text]', sigDialog);
  const sigOn = $('[data-sig-on]', sigDialog);
  const sigSheet = modal(sigDialog, {
    onOpen() {
      const sig = MP.signature();
      sigText.value = sig.text;
      sigOn.checked = sig.on || !sig.text; // première signature : ajoutée d'office, décochable
      setTimeout(() => sigText.focus(), 60);
    },
  });
  $('[data-cmp-sig]', comp).addEventListener('click', () => sigSheet.open());
  /** Met la signature dans le message en cours (remplace l'ancienne, `previous`, si elle y est). */
  const putInMessage = (sig, previous = MP.signature().text) => {
    text.value = MP.withSignature(text.value, sig, previous);
    growText();
  };
  $('[data-sig-form]', sigDialog).addEventListener('submit', (e) => {
    e.preventDefault();
    const previous = MP.signature().text;
    const saved = MP.setSignature({ text: sigText.value, on: sigOn.checked });
    if (!comp.hidden && saved.on) putInMessage(saved.text, previous);
    sigSheet.close();
    toast(saved.text ? (saved.on ? 'Signature enregistrée : elle s’ajoute à tes messages.' : 'Signature enregistrée, pas ajoutée d’office.') : 'Signature retirée.', 'check');
  });
  $('[data-sig-insert]', sigDialog).addEventListener('click', () => {
    putInMessage(sigText.value);
    sigSheet.close();
  });

  // ------------------------------------------------------------ réunion en visio
  // Bouton « Réunion » : une salle sur la visio de l'université (portals/bbb.js), et son bloc dans le
  // message (core/meeting.js), qui part aussi en carte « Rejoindre la réunion » (version HTML).

  const meetDialog = $('[data-meet-sheet]');
  const meetForm = $('[data-meet-form]', meetDialog);
  const meetError = $('[data-meet-error]', meetDialog);
  const meetBtn = $('[data-meet-create]', meetDialog);
  const field = (name) => meetForm.elements.namedItem(name);
  const meetSheet = modal(meetDialog, {
    onOpen() {
      // Par défaut : la prochaine demi-heure, pour une heure ; après 19 h, demain à 10 h.
      const now = D.paris(new Date()).minutes;
      let day = D.todayKey();
      let start = Math.ceil((now + 15) / 30) * 30;
      if (start > 19 * 60) {
        day = D.addDays(day, 1);
        start = 10 * 60;
      }
      const end = Math.min(start + 60, 23 * 60 + 55);
      field('title').value = subject.value.replace(/^((re|tr|fwd?)\s*:\s*)+/i, '').trim().slice(0, 80) || 'Réunion';
      field('day').value = day;
      field('day').min = D.todayKey();
      field('start').value = D.hhmm(start);
      field('end').value = D.hhmm(end);
      meetError.hidden = true;
      setTimeout(() => field('title').select(), 60);
    },
  });
  $('[data-cmp-meet]', comp).addEventListener('click', () => meetSheet.open());
  // L'heure de fin suit celle du début (même durée), comme dans un agenda.
  let meetLength = 60;
  const minutesOf = (v) => (/^\d{2}:\d{2}$/.test(v) ? Number(v.slice(0, 2)) * 60 + Number(v.slice(3)) : null);
  field('start').addEventListener('focus', () => {
    const a = minutesOf(field('start').value);
    const b = minutesOf(field('end').value);
    if (a !== null && b !== null && b > a) meetLength = b - a;
  });
  field('start').addEventListener('change', () => {
    const a = minutesOf(field('start').value);
    if (a !== null) field('end').value = D.hhmm(Math.min(a + meetLength, 23 * 60 + 55));
  });
  meetForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = field('title').value.replace(/\s+/g, ' ').trim();
    const day = field('day').value;
    const start = field('start').value;
    const end = field('end').value;
    const fail = (msg) => {
      meetError.textContent = msg;
      meetError.hidden = false;
    };
    if (title.length < 2) return fail('Donne un titre à la réunion.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < D.todayKey()) return fail('Choisis un jour à venir.');
    if (minutesOf(start) === null || minutesOf(end) === null || minutesOf(end) <= minutesOf(start)) return fail('L’heure de fin doit suivre celle du début.');
    meetError.hidden = true;
    meetBtn.disabled = true;
    meetBtn.textContent = 'Création de la salle…';
    try {
      const [, m, d] = day.split('-');
      const room = await createMeeting(`${title} · ${d}/${m}`);
      const block = meetingBlock({ title, when: meetingWhen(day, start, end), url: room.url });
      text.value = withMeeting(text.value, block, MP.signature().text);
      growText();
      meetSheet.close();
      toast('Réunion ajoutée à ton message : la salle est prête sur la visio de l’université.', 'check');
    } catch (err) {
      fail(err.message || 'La visio de l’université ne répond pas, réessaie dans un instant.');
    } finally {
      meetBtn.disabled = false;
      meetBtn.textContent = 'Créer la réunion';
    }
  });

  // ------------------------------------------------------------ envoi

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    // Une adresse tapée sans valider (Entrée) est ajoutée aussi.
    for (const box of Object.values(boxes)) {
      const input = $('[data-recip-input]', box);
      if (mail.EMAIL_RE.test(input.value.trim())) {
        addChip(box, { email: input.value.trim(), name: input.value.trim() });
        input.value = '';
      }
    }
    let to = chips(boxes.to);
    const cc = ccRow.hidden ? [] : chips(boxes.cc);
    const bcc = bccRow.hidden ? [] : chips(boxes.bcc);
    error.hidden = true;
    addrError = false;
    // Texte resté dans À, Cc ou Cci qui n'est pas une adresse : le message ne part pas sans lui (une
    // faute de frappe faisait partir le mail aux autres seulement, sans prévenir).
    const left = Object.values(boxes).map((b) => $('[data-recip-input]', b)).find((i) => i.value.trim() && !i.closest('[hidden]'));
    if (left) {
      left.focus();
      showError(`« ${left.value.trim()} » n’est pas une adresse : corrige-la, choisis un contact ou efface-la.`);
      return;
    }
    if (!to.length && !cc.length && !bcc.length) {
      $('[data-recip-input]', boxes.to).focus();
      showError('Ajoute au moins un destinataire.');
      return;
    }
    if (!subject.value.trim() && !confirm('Envoyer sans objet ?')) return;

    sendBtn.disabled = true;
    const label = $('span', sendBtn);
    label.textContent = 'Envoi…';
    // Recharger ou fermer l'onglet pendant l'envoi le coupait en route (message resté dans la boîte
    // d'envoi, sans que le Hub le dise) : le navigateur demande d'abord confirmation.
    const stay = (ev) => {
      ev.preventDefault();
      ev.returnValue = '';
    };
    addEventListener('beforeunload', stay);
    try {
      if (saving) await saving.catch(() => {}); // brouillon en cours d'enregistrement : connu avant l'envoi
      const { files: ready, text: body } = await collect();
      // Seulement des copies (Cc, Cci) : le message part à toi-même, les autres en copie (comme
      // « destinataires non divulgués »).
      if (!to.length) {
        const me = await mail.me();
        if (me.address) to = [{ address: me.address, name: me.name || me.address }];
      }
      // replace : copie laissée dans la boîte d'envoi par un premier envoi refusé ou pas encore parti,
      // retirée avant d'en créer une autre (jamais deux copies, jamais deux envois).
      const result = await mail.send({ to, cc, bcc, subject: subject.value, text: body, files: ready, inReplyTo: context.inReplyTo, references: context.references, replace: context.outboxCopy });
      context.outboxCopy = null;
      files = [];
      const sentDraft = context.draft;
      context.draft = null;
      initial = snapshot();
      hide();
      if (sentDraft) mail.deleteDraft(sentDraft).catch(() => {}).finally(() => onDrafts?.());
      const all = [...cc, ...bcc].length ? [...to, ...cc, ...bcc].filter((p, i, a) => a.findIndex((q) => q.address === p.address) === i) : to;
      const first = all[0].name || all[0].address;
      const who = all.length > 1 ? `${first} et ${all.length - 1} autre${all.length > 2 ? 's' : ''}` : first;
      toast(
        result.earlier
          ? `Ton premier envoi à ${who} est finalement parti : rien n’a été renvoyé.`
          : result.confirmed
          ? `Message envoyé à ${who}`
          : `Message confié à la messagerie pour ${who} (expédition en cours)`,
        'check',
      );
    } catch (err) {
      if (err && 'copy' in err) context.outboxCopy = err.copy; // copie restée dans la boîte d'envoi (ou plus aucune)
      if (err.name === 'NotSignedIn') return keepOnLostSession();
      error.textContent = `Envoi impossible : ${err.message}`;
      error.hidden = false;
      error.scrollIntoView({ block: 'nearest', behavior: motionOK() ? 'smooth' : 'auto' }); // jamais hors de l'écran
    } finally {
      removeEventListener('beforeunload', stay);
      sendBtn.disabled = false;
      label.textContent = 'Envoyer';
    }
  });

  // ------------------------------------------------------------ annuaire partagé

  const dir = $('[data-dir]');
  const dirSheet = modal(dir);
  const dirList = $('[data-dir-list]', dir);
  const dirSearch = $('[data-dir-search]', dir);
  const dirCount = $('[data-dir-count]', dir);
  let picked = new Map();
  let results = [];
  let dirToken = 0;
  let dirTimer = null;

  function renderDir() {
    const cat = $('[data-dir-cat]:checked', dir)?.value ?? 'all';
    const shown = results.filter((p) => cat === 'all' || p.cat === cat);
    if (dirSearch.value.trim().length < 2) {
      dirList.replaceChildren(h('li.course-empty', { text: 'Tape au moins deux lettres : nom, service ou adresse.' }));
    } else if (!shown.length) {
      dirList.replaceChildren(h('li.course-empty', { text: 'Aucun contact ne correspond.' }));
    } else {
      dirList.replaceChildren(
        ...shown.map((p) => {
          const on = picked.has(p.email);
          return h(
            'li',
            { data: { cat: p.cat } },
            h(
              'button.dir-item',
              {
                type: 'button',
                class: on ? 'is-picked' : '',
                attrs: { 'aria-pressed': String(on) },
                on: {
                  click: () => {
                    if (picked.has(p.email)) picked.delete(p.email);
                    else picked.set(p.email, p);
                    renderDir();
                  },
                },
              },
              h('span.avatar', { class: avatarClass(p.email), text: initials(p.name) }),
              h('span.link-txt', {}, h('b', { text: p.name }), h('span', { text: CAT_LABEL[p.cat] }), h('span.dir-mail', { text: p.email })),
              h('span.dir-check', {}, icon('check', 'ic ic--xs')),
            ),
          );
        }),
      );
    }
    dirCount.textContent = picked.size ? `${picked.size} destinataire${picked.size > 1 ? 's' : ''}` : 'Aucun destinataire';
  }

  dirSearch.addEventListener('input', () => {
    clearTimeout(dirTimer);
    const q = dirSearch.value.trim();
    if (q.length < 2) {
      results = [];
      return renderDir();
    }
    const token = ++dirToken;
    dirTimer = setTimeout(async () => {
      try {
        const found = await mail.searchContacts(q, 40);
        if (token === dirToken) {
          results = found;
          renderDir();
        }
      } catch (err) {
        if (token === dirToken) dirList.replaceChildren(h('li.course-empty', { text: `Annuaire indisponible : ${err.message}` }));
      }
    }, 250);
  });
  $$('[data-dir-cat]', dir).forEach((r) => r.addEventListener('change', renderDir));
  $$('[data-open-dir]', comp).forEach((b) =>
    b.addEventListener('click', () => {
      picked = new Map();
      results = [];
      dirSearch.value = '';
      renderDir();
      dirSheet.open();
      setTimeout(() => dirSearch.focus(), 60);
    }),
  );
  $('[data-dir-ok]', dir).addEventListener('click', () => {
    for (const p of picked.values()) addChip(boxes.to, p);
    dirSheet.close();
  });

  // ------------------------------------------------------------ réponses

  /** Prépare une réponse ou un transfert à partir d'un mail ouvert (avec son texte). */
  async function respond(kind, m, bodyText) {
    const strip = (s) => s.replace(/^((re|tr|fwd?)\s*:\s*)+/i, '');
    const me = await mail.me().catch(() => ({ address: '' }));
    const lines = (bodyText || m.preview || '').replace(/\r\n?/g, '\n').split('\n').slice(0, 400);
    const when = D.fullDate(m.date);
    const fromLabel = m.from.name && m.from.name !== m.from.address ? `${m.from.name} <${m.from.address}>` : m.from.address;
    const person = (p) => ({ email: p.address, name: p.name || p.address });
    if (kind === 'fwd') {
      return open({
        title: 'Transférer',
        subject: `Tr : ${strip(m.subject)}`,
        quoted: { head: `---------- Message transféré ----------\nDe : ${fromLabel}\nDate : ${when}\nObjet : ${m.subject}`, lines },
        forwardOf: m,
      });
    }
    const others = kind === 'all' ? [...m.to, ...m.cc].filter((p) => p.address && p.address.toLowerCase() !== me.address.toLowerCase() && p.address !== m.from.address) : [];
    return open({
      title: kind === 'all' ? 'Répondre à tous' : 'Répondre',
      to: m.from.address ? [person(m.from)] : [],
      cc: others.map(person),
      subject: `Re : ${strip(m.subject)}`,
      body: '\n\n',
      quoted: { head: `Le ${when}, ${fromLabel} a écrit :`, lines },
      inReplyTo: m.messageId,
      references: m.references,
    });
  }

  return { open, respond, close, reset, editDraft, isOpen: () => visible };
}

export { normalize };
