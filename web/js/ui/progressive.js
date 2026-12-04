// Longue liste sur téléphone (cours Moodle) : les premiers éléments seulement, puis la suite en
// faisant défiler. Au bout de la liste, une ligne « Encore N … » en ajoute quand elle approche de
// l'écran (ou au toucher, ou au clavier). Sur ordinateur et tablette, rien ne change : la tuile a sa
// hauteur et défile en elle-même.

import { h } from '../core/dom.js';

const PHONE = '(max-width: 759.98px)';
const AHEAD = '0px 0px 320px 0px'; // la suite arrive un peu avant que le bout de la liste soit visible

/**
 * Pagine `list` (un <ul>) : items() rend ses éléments à paginer, dans l'ordre. Rend
 * { pause(on), destroy() } ; pause(true) montre tout (une recherche est en cours).
 */
export function progressive(list, { items, page = 8, label = (n) => `Encore ${n}` }) {
  const phone = matchMedia(PHONE);
  let shown = page;
  let paused = false;
  const btn = h('button.list-more-b', { type: 'button' });
  const more = h('li.list-more', {}, btn);

  function apply() {
    const all = items();
    const limit = phone.matches && !paused ? shown : Infinity;
    all.forEach((el, i) => el.classList.toggle('is-later', i >= limit));
    const left = Math.max(0, all.length - limit);
    more.hidden = left === 0;
    if (left) btn.textContent = label(left);
  }
  const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && grow(), { rootMargin: AHEAD });
  function grow() {
    if (more.hidden) return;
    shown += page;
    apply();
    // Toujours en vue après l'ajout (éléments courts) : on observe à nouveau, pour continuer.
    io.unobserve(more);
    if (!more.hidden) io.observe(more);
  }
  btn.addEventListener('click', grow);
  phone.addEventListener('change', apply);
  list.append(more);
  io.observe(more);
  apply();
  return {
    pause(on) {
      paused = on;
      apply();
    },
    destroy() {
      io.disconnect();
      phone.removeEventListener('change', apply);
      more.remove();
    },
  };
}
