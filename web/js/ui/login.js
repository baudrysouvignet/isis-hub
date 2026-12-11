// Écran de connexion. Le mot de passe ne quitte ce formulaire que pour la requête chiffrée
// adressée au CAS ; le champ est vidé dès l'envoi et rien n'en est gardé.

import { $, h, icon, restartClass } from '../core/dom.js';
import { themeOf, setTheme, onThemeChange } from '../core/theme.js';

const THEMES = ['auto', 'light', 'dark'];
const THEME_NAMES = { auto: 'automatique', light: 'clair', dark: 'sombre' };

export function createLogin({ onSubmit, onSkip }) {
  const screen = $('[data-screen="login"]');
  const form = $('[data-login-form]', screen);
  const id = $('#login-id', screen);
  const pw = $('[data-pw]', screen);
  const err = $('[data-login-error]', screen);
  const errText = $('span', err);
  const toggle = $('[data-pw-toggle]', screen);
  const submit = $('[data-login-submit]', screen);
  const label = $('[data-submit-label]', submit);
  const caps = $('[data-caps]', screen);

  // ---- Accueil : « Bonjour » ou « Bonsoir », dates du petit aperçu (décoratif).
  const hour = new Date().getHours();
  $('[data-greeting]', screen).textContent = hour >= 5 && hour < 18 ? 'Bonjour' : 'Bonsoir';
  $('[data-lg-today]', screen).textContent = new Date().toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
  const due = new Date(Date.now() + 4 * 864e5);
  const month = due.toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '').toUpperCase();
  $('[data-lg-due]', screen).replaceChildren(String(due.getDate()), h('small', { text: month }));

  // ---- Thème : automatique → clair → sombre (le même réglage que dans le Hub, gardé sur l'appareil).
  const themeBtn = $('[data-login-theme]', screen);
  const showTheme = (t) => {
    for (const ic of themeBtn.querySelectorAll('[data-ic]')) ic.hidden = ic.dataset.ic !== t;
    const next = THEMES[(THEMES.indexOf(t) + 1) % THEMES.length];
    themeBtn.setAttribute('aria-label', `Thème : ${THEME_NAMES[t]}. Passer en ${THEME_NAMES[next]}`);
  };
  themeBtn.addEventListener('click', () => setTheme(THEMES[(THEMES.indexOf(themeOf()) + 1) % THEMES.length]));
  onThemeChange(() => showTheme(themeOf()));
  showTheme(themeOf());

  // ---- Majuscules activées (le navigateur le dit ; rien ne quitte la page).
  const checkCaps = (e) => {
    if (typeof e.getModifierState === 'function') caps.hidden = !e.getModifierState('CapsLock');
  };
  pw.addEventListener('keydown', checkCaps);
  pw.addEventListener('keyup', checkCaps);
  pw.addEventListener('blur', () => (caps.hidden = true));

  // ---- Afficher ou masquer le mot de passe (sur cet écran seulement). L'écran quitté, il est de
  // nouveau masqué : après « Se déconnecter », la personne suivante ne tape pas le sien en clair.
  let plain = false;
  function setPlain(on) {
    plain = on;
    pw.type = plain ? 'text' : 'password';
    toggle.setAttribute('aria-pressed', String(plain));
    toggle.setAttribute('aria-label', plain ? 'Masquer le mot de passe' : 'Afficher le mot de passe');
    toggle.replaceChildren(icon(plain ? 'eyeOff' : 'eye'));
  }
  toggle.addEventListener('click', () => {
    setPlain(!plain);
    pw.focus();
  });

  $('[data-skip-login]', screen).addEventListener('click', onSkip);

  function busy(on) {
    submit.disabled = on;
    id.readOnly = pw.readOnly = on;
    $('.spinner', submit)?.remove();
    if (on) submit.prepend(h('span.spinner'));
    label.textContent = on ? 'Connexion chiffrée…' : 'Se connecter';
  }

  function showError(message) {
    errText.textContent = message;
    err.hidden = false;
    restartClass(err, 'alert--error');
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!form.reportValidity()) return;
    err.hidden = true;
    [id, pw].forEach((f) => f.removeAttribute('aria-invalid'));
    busy(true);
    // Le mot de passe ne reste dans le champ que le temps de la connexion : vidé à la fin, qu'elle
    // réussisse ou non (à retaper si elle échoue). Pas avant : le navigateur doit pouvoir proposer
    // de l'enregistrer au moment de l'envoi.
    const password = pw.value;
    try {
      await onSubmit(id.value.trim(), password);
    } catch (error) {
      if (error.name === 'LoginRefused') {
        [id, pw].forEach((f) => f.setAttribute('aria-invalid', 'true'));
        showError(error.message);
      } else if (navigator.onLine === false) showError('Pas de connexion à Internet : reconnecte-toi au réseau, puis réessaie.');
      // Le moteur de connexion chiffrée (WebAssembly) ne démarre pas dans ce navigateur : le CAS n'y est
      // pour rien, et réessayer ne change rien. La raison exacte reste affichée.
      else if (error.name === 'PortalUnreachable' && error.code === 'engine')
        showError(`Ce navigateur n’arrive pas à lancer la connexion chiffrée d’ISIS Hub (${error.message.replace(/^Portail injoignable \((?:moteur indisponible : )?|\)$/g, '')}). Recharge la page ; si ça recommence, mets ton navigateur à jour ou essaie-en un autre.`);
      else if (error.name === 'PortalUnreachable') showError('Le CAS de l’université ne répond pas. Vérifie ta connexion, puis réessaie dans un instant.');
      else showError(`Connexion impossible : ${error.message}`);
      pw.focus();
    } finally {
      pw.value = '';
      busy(false);
    }
  });

  return {
    /** Étape affichée sur le bouton pendant la connexion (ex. « Récupération de tes données… »). */
    step: (text) => {
      if (submit.disabled) label.textContent = text;
    },
    show(message) {
      if (message) showError(message);
      else err.hidden = true;
      setTimeout(() => (id.value ? pw : id).focus({ preventScroll: true }), 60);
    },
    hide() {
      pw.value = '';
      setPlain(false);
    },
    /** « Se déconnecter » : rien du compte d'avant ne reste dans le formulaire (poste partagé). */
    reset() {
      id.value = '';
      pw.value = '';
      setPlain(false);
      err.hidden = true;
      [id, pw].forEach((f) => f.removeAttribute('aria-invalid'));
    },
  };
}
