// Ambiance du Nouvel An (chargée par ui/ambiance.js) : l'année en or à côté du logo, et, la première
// fois que l'étudiant ouvre le Hub pendant la période (une fois par étudiant et par année, tous
// appareils confondus : core/seen.js), un feu d'artifice qui écrit l'année.
//
// Le spectacle (environ 9 s) : l'écran passe au noir, quelques fusées éclatent, puis une fusée par
// chiffre monte et ses étincelles dessinent l'année en or ; « Bonne année » apparaît dessous, les
// chiffres retombent en pluie dorée et un bouquet final ferme le tout. Toucher l'écran lance une
// fusée là où on touche ; « Passer » ou Échap l'arrête. Mouvement réduit : l'année et « Bonne année »
// en fondu, sans rien qui bouge.
//
// Coût : un <canvas> le temps du spectacle seulement (rien ne tourne ensuite), des étincelles
// dessinées depuis quelques images prêtes à l'avance (pas de flou calculé à chaque image), pas plus
// de 3 000 à la fois, et une taille de canvas plafonnée pour les grands écrans.

import { h } from '../core/dom.js';
import { seen, markSeen, whenKnown } from '../core/seen.js';
import { yearOf } from '../core/seasons.js';

const GOLD = ['#FFF1C1', '#FFD36B', '#FFC14D', '#FFE39A', '#FFB938'];
const FESTIVE = ['#FF5A5F', '#FFD36B', '#5AC8FA', '#BF5AF2', '#32D74B', '#FF9F0A', '#FF375F', '#64D2FF', '#FFFFFF'];
const MAX_PARTICLES = 3000;
const MAX_PIXELS = 5e6; // pixels du canvas au plus (écran 4K : moins net, toujours fluide)
const FONT = '"SF Pro Display", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const LIFT = 1050; // freinage des fusées (px/s², à l'échelle de l'écran) : elles montent en ~1,2 s

const pick = (list) => list[Math.floor(Math.random() * list.length)];
const rand = (a, b) => a + Math.random() * (b - a);
const easeOut = (k) => 1 - (1 - k) ** 3;

function rgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}

/** Une étincelle prête à dessiner : cœur blanc, halo de sa couleur (dessinée en « lighter »). */
function makeSprite(color, size = 64) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const r = size / 2;
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.14, color);
  grad.addColorStop(0.38, rgba(color, 0.32));
  grad.addColorStop(1, rgba(color, 0));
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

/**
 * Points de l'année, échantillonnés sur un canvas hors écran (texte plein), rangés par chiffre ;
 * centres des chiffres (où éclate chaque fusée) et bas du texte (où se place « Bonne année »).
 */
function yearPoints(text, W, H, mid) {
  const c = document.createElement('canvas');
  const g = c.getContext('2d', { willReadFrequently: true });
  let fs = Math.min(H * 0.34, 380);
  g.font = `800 ${fs}px ${FONT}`;
  const fit = (W * 0.86) / g.measureText(text).width;
  if (fit < 1) fs *= fit;
  g.font = `800 ${fs}px ${FONT}`;
  const pad = 6;
  c.width = Math.ceil(g.measureText(text).width) + pad * 2;
  c.height = Math.ceil(fs * 1.15) + pad * 2;
  g.font = `800 ${fs}px ${FONT}`;
  g.textBaseline = 'middle';
  g.fillStyle = '#fff';
  g.fillText(text, pad, c.height / 2);
  const data = g.getImageData(0, 0, c.width, c.height).data;
  const on = (x, y) => x >= 0 && y >= 0 && x < c.width && y < c.height && data[(y * c.width + x) * 4 + 3] > 128;
  const edges = [...text].map((_, i) => pad + g.measureText(text.slice(0, i + 1)).width);
  // Pas de la grille : assez de points pour un chiffre plein et net, pas trop pour un téléphone.
  let filled = 0;
  for (let y = 0; y < c.height; y += 2) for (let x = 0; x < c.width; x += 2) if (on(x, y)) filled += 4;
  const target = W < 600 ? 300 : W < 1100 ? 470 : 620; // des points distincts, comme des étincelles
  const step = Math.max(3, Math.sqrt(filled / target));
  const ox = W / 2 - c.width / 2;
  const oy = mid - c.height / 2;
  const pts = [];
  for (let y = step / 2; y < c.height; y += step) {
    for (let x = step / 2; x < c.width; x += step) {
      const jx = x + (Math.random() - 0.5) * step * 0.55;
      const jy = y + (Math.random() - 0.5) * step * 0.55;
      if (!on(Math.round(jx), Math.round(jy))) continue;
      let d = 0;
      while (d < edges.length - 1 && jx > edges[d]) d++;
      pts.push({ x: ox + jx, y: oy + jy, d });
    }
  }
  const centers = edges.map((e, i) => ({ x: ox + ((i ? edges[i - 1] : pad) + e) / 2, y: mid }));
  return { pts, centers, bottom: mid + fs * 0.42, step };
}

/**
 * Le spectacle, par-dessus tout. Rend { stop() } ; onEnd est appelé une fois l'écran rendu.
 */
export function playShow({ year, onEnd } = {}) {
  const layer = h('div.ny-show', { attrs: { role: 'img', 'aria-label': `Bonne année ${year}` } });
  const skip = h('button.ny-skip', { type: 'button', text: 'Passer' });
  const words = h('p.ny-words', { text: 'Bonne année' });
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let ended = false;
  let raf = 0;
  let timer = 0;
  let canvas = null;

  const keys = (e) => e.key === 'Escape' && end(true);
  function end(fast) {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    document.removeEventListener('keydown', keys);
    layer.classList.add('is-off');
    words.classList.remove('is-on');
    setTimeout(
      () => {
        cancelAnimationFrame(raf);
        if (canvas) canvas.width = canvas.height = 0; // rend la mémoire tout de suite
        layer.remove();
        onEnd?.();
      },
      fast ? 450 : 950,
    );
  }
  skip.addEventListener('click', () => end(true));
  document.addEventListener('keydown', keys);

  if (still) {
    layer.append(h('div.ny-still', {}, h('b', { text: String(year) }), words), skip);
    document.body.append(layer);
    requestAnimationFrame(() => {
      layer.classList.add('is-on');
      words.classList.add('is-on');
    });
    timer = setTimeout(() => end(false), 3600);
    return { stop: () => end(true) };
  }

  canvas = h('canvas.ny-canvas');
  canvas.setAttribute('aria-hidden', 'true');
  layer.append(canvas, words, skip);
  document.body.append(layer);
  const W = innerWidth;
  const H = innerHeight;
  let dpr = Math.min(devicePixelRatio || 1, 2);
  if (W * H * dpr * dpr > MAX_PIXELS) dpr = Math.sqrt(MAX_PIXELS / (W * H));
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const scale = Math.min(1.4, Math.max(0.6, Math.min(W, H) / 800));
  const sprites = new Map([...GOLD, ...FESTIVE].map((c) => [c, makeSprite(c)]));
  const mid = H * 0.42;
  const text = yearPoints(String(year), W, H, mid);
  words.style.setProperty('top', `${Math.round(text.bottom + 22 * scale)}px`);

  const parts = []; // étincelles : { x, y, vx, vy, age, life, size, spr, drag, g, … }
  const rockets = [];
  const add = (p) => parts.length < MAX_PARTICLES && parts.push(p);

  /** Éclat : des étincelles dans toutes les directions, un halo bref au centre. */
  function burst(x, y, color, { n = 110, power = 300, life = 1.6 } = {}) {
    const spr = sprites.get(color);
    add({ x, y, vx: 0, vy: 0, age: 0, life: 0.32, size: 34 * scale, spr, drag: 0, g: 0, flash: true });
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rand(-0.08, 0.08);
      const s = power * scale * (0.55 + 0.45 * Math.random() ** 0.6);
      add({
        x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, age: 0, life: life * rand(0.75, 1.15),
        size: rand(2.4, 3.4) * scale, spr: Math.random() < 0.18 ? sprites.get('#FFFFFF') : spr, drag: 1.7, g: 150 * scale, twinkle: Math.random() < 0.35,
      });
    }
  }

  /** Fusée : monte en laissant une traînée dorée, puis éclate à sa hauteur. */
  function rocket(x, top, then) {
    const vy = -Math.sqrt(2 * LIFT * scale * Math.max(60, H + 10 - top)) * 1.02;
    rockets.push({ x, y: H + 10, vx: rand(-14, 14) * scale, vy, top, then });
  }

  /** Les étincelles d'un chiffre partent de son éclat et dessinent l'année. */
  function writeDigit(d) {
    const c = text.centers[d];
    burst(c.x, c.y, '#FFD36B', { n: 36, power: 190, life: 1 });
    for (const p of text.pts) {
      if (p.d !== d) continue;
      const dx = p.x - c.x;
      const dy = p.y - c.y;
      add({
        x: c.x, y: c.y, sx: c.x, sy: c.y, tx: p.x, ty: p.y, age: 0, life: Infinity, word: true,
        delay: rand(0, 0.12), dur: rand(0.85, 1.25), bend: rand(-0.35, 0.35) * Math.hypot(dx, dy),
        draw: Math.max(7, text.step * 1.45), spr: sprites.get(pick(GOLD)), phase: rand(0, 6.28), speed: rand(5, 11),
      });
    }
  }

  /** Les chiffres retombent en pluie dorée. */
  function fall() {
    for (const p of parts) {
      if (!p.word) continue;
      p.word = false;
      p.vx = rand(-24, 24) * scale;
      p.vy = rand(-30, 10) * scale;
      p.age = 0;
      p.life = rand(1.4, 2.1);
      p.drag = 0.9;
      p.g = 95 * scale;
      p.wait = rand(0, 0.35);
    }
  }

  // Programme : les heures (s) de départ ; la suite part du moment où l'année est écrite, quelle
  // que soit la hauteur de l'écran (les fusées mettent plus ou moins de temps à monter).
  let t = 0;
  const queue = [];
  const at = (time, fn) => queue.push([time, fn]);
  const after = (delay, fn) => at(t + delay, fn);
  const randomBurst = (top = [0.16, 0.4], opts) => rocket(rand(0.16, 0.84) * W, rand(top[0], top[1]) * H, (x, y) => burst(x, y, pick(FESTIVE), opts));
  const sideBurst = (left) => rocket(W * (left ? rand(0.08, 0.2) : rand(0.8, 0.92)), H * rand(0.12, 0.22), (x, y) => burst(x, y, pick(FESTIVE), { n: 80, power: 220 }));
  function written() {
    after(1.2, () => words.classList.add('is-on'));
    after(1.9, () => sideBurst(true));
    after(2.5, () => sideBurst(false));
    after(3.4, () => (fall(), words.classList.remove('is-on')));
    [3.6, 3.85, 4.1].forEach((d) => after(d, () => randomBurst([0.15, 0.35], { n: 140, power: 360 })));
    [4.3, 4.45].forEach((d) => after(d, () => randomBurst([0.12, 0.3], { n: 160, power: 400, life: 1.9 })));
    after(5.8, () => end(false));
  }
  at(0.2, () => randomBurst());
  at(0.55, () => randomBurst());
  at(0.9, () => randomBurst());
  at(1.25, () => randomBurst([0.2, 0.3], { n: 130, power: 340 }));
  text.centers.forEach((c, i, all) => at(1.9 + i * 0.12, () => rocket(c.x + rand(-10, 10), c.y, () => (writeDigit(i), i === all.length - 1 && written()))));
  at(14, () => end(false)); // garde-fou : jamais plus de 14 s

  // Toucher l'écran : une fusée part vers le doigt (une toutes les 150 ms au plus).
  let lastTap = 0;
  layer.addEventListener('pointerdown', (e) => {
    if (e.target === skip || performance.now() - lastTap < 150) return;
    lastTap = performance.now();
    rocket(e.clientX, Math.max(40, e.clientY), (x, y) => burst(x, y, pick(FESTIVE)));
  });

  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000); // onglet caché puis revenu : pas de saut
    last = now;
    t += dt;
    for (let i = queue.length - 1; i >= 0; i--) {
      if (queue[i][0] > t) continue;
      const [, fn] = queue.splice(i, 1)[0];
      fn();
    }

    // Traînées : l'image précédente s'efface peu à peu au lieu de disparaître d'un coup.
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = `rgba(0,0,0,${1 - Math.exp(-dt * 13)})`;
    ctx.fillRect(0, 0, W, H);
    // Cet effacement par couches s'arrête à quelques niveaux du noir (arrondis) : des fantômes gris
    // resteraient. « color-burn » ramène ces presque-noirs au noir sans ternir ce qui brille.
    ctx.globalCompositeOperation = 'color-burn';
    ctx.fillStyle = 'rgb(250,250,250)';
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'lighter';

    for (let i = rockets.length - 1; i >= 0; i--) {
      const r = rockets[i];
      r.vy += LIFT * scale * dt;
      r.x += r.vx * dt;
      r.y += r.vy * dt;
      add({ x: r.x + rand(-1, 1), y: r.y + 4, vx: rand(-12, 12), vy: rand(20, 60), age: 0, life: rand(0.25, 0.45), size: 1.8 * scale, spr: sprites.get('#FFE39A'), drag: 2, g: 60 });
      if (r.y <= r.top || r.vy >= -40) {
        rockets.splice(i, 1);
        r.then(r.x, r.y);
      }
    }

    let w = 0;
    for (const p of parts) {
      let alpha;
      if (p.word) {
        // Vol vers sa place dans le chiffre, en léger arc, puis scintillement.
        p.age += dt;
        const k = Math.min(1, Math.max(0, (p.age - p.delay) / p.dur));
        const e = easeOut(k);
        const nx = -(p.ty - p.sy);
        const ny = p.tx - p.sx;
        const len = Math.hypot(nx, ny) || 1;
        const arc = Math.sin(k * Math.PI) * p.bend;
        p.x = p.sx + (p.tx - p.sx) * e + (nx / len) * arc;
        p.y = p.sy + (p.ty - p.sy) * e + (ny / len) * arc;
        // Arrivée : doux (les points se chevauchent, en « lighter » ils blanchiraient), puis scintillement.
        alpha = k < 1 ? 0.35 + 0.3 * k : 0.5 + 0.22 * Math.sin(t * p.speed + p.phase);
        if (k >= 1 && Math.random() < 0.012) alpha = 1; // une étincelle qui brille un instant
      } else {
        if (p.wait > 0) {
          p.wait -= dt;
          alpha = 0.9;
        } else {
          p.age += dt;
          const damp = Math.exp(-p.drag * dt);
          p.vx *= damp;
          p.vy = p.vy * damp + p.g * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          const k = p.age / p.life;
          if (k >= 1) continue;
          alpha = p.flash ? (1 - k) * 0.9 : (1 - k) ** 1.4;
          if (p.twinkle && k > 0.5 && Math.random() < 0.3) alpha *= 0.25;
        }
      }
      parts[w++] = p;
      const s = p.draw ?? p.size * (p.flash ? 1 : 5);
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      ctx.drawImage(p.spr, p.x - s / 2, p.y - s / 2, s, s);
    }
    parts.length = w;
    ctx.globalAlpha = 1;
    if (!ended) raf = requestAnimationFrame(frame);
  }

  requestAnimationFrame(() => layer.classList.add('is-on'));
  raf = requestAnimationFrame(frame);
  return { stop: () => end(true) };
}

/**
 * Attend que l'écran soit libre : le tableau de bord affiché et visible, sans fenêtre ouverte
 * (nouveautés, visite guidée). Rend false si l'ambiance s'est arrêtée entre-temps.
 */
function whenClear(stopped) {
  const clear = () =>
    document.visibilityState === 'visible' && document.querySelector('[data-screen="dash"]:not([hidden])') && !document.querySelector('dialog[open], .tour, .ny-show');
  return new Promise((resolve) => {
    const check = () => (stopped() ? resolve(false) : clear() ? resolve(true) : setTimeout(check, 400));
    check();
  });
}

/**
 * Le décor du Nouvel An dans `app` : l'année à côté du logo, et le spectacle s'il n'a pas encore
 * été vu cette année (preview : toujours, sans le marquer vu). Rend { replay(), stop() }.
 */
export function newYear(app, { signedIn = () => false, preview = false } = {}) {
  const year = yearOf(new Date());
  const badge = h('span.ny-year', { text: String(year), attrs: { 'aria-hidden': 'true' } });
  let show = null;
  let stopped = false;
  const reveal = (pop) => {
    if (stopped) return;
    badge.classList.toggle('is-new', pop);
    app.querySelector('.top .brand')?.append(badge);
  };
  const play = (pop) => {
    show = playShow({
      year,
      onEnd: () => {
        show = null;
        reveal(pop);
      },
    });
  };

  (async () => {
    if (!preview) await whenKnown(signedIn());
    if (stopped) return;
    if (!preview && seen('nouvelan') === year) return reveal(false);
    if (!(await whenClear(() => stopped))) return;
    if (!preview) markSeen('nouvelan', year);
    play(true);
  })();

  return {
    replay() {
      if (!show && !stopped) play(false);
    },
    stop() {
      stopped = true;
      show?.stop();
      badge.remove();
    },
  };
}
