// Carte des stages et des offres : pincer pour dézoomer remonte d'un niveau (ville → département →
// région → France), comme sur une carte. Le pincement pour zoomer ne fait rien : on entre dans une
// zone en la touchant.
//
// Tous les appareils :
//   - écran tactile (téléphone, tablette, ordinateur tactile) : deux doigts qui se rapprochent ;
//   - pavé tactile (Mac, Windows) : Chrome, Edge et Firefox l'envoient comme une molette avec
//     ctrlKey, Safari comme un « gesturechange » (de même sur iPhone et iPad, au lieu des doigts) ;
//   - souris : Ctrl + molette vers soi.
// Au-dessus de la carte, ces gestes ne zooment plus la page (le reste de la page, si).

/** Échelle (log) d'un pas : rapprocher les doigts de 30 % remonte d'un niveau. */
export const STEP = Math.log(0.7);
/** Un pas au plus par animation de la carte (map.js : 520 ms). */
export const GAP = 550;

/**
 * Compteur de pincement, sans le navigateur (test/stages.test.js). scale(k) : échelle depuis
 * l'appel précédent (0,9 : les doigts se sont rapprochés de 10 %). Chaque pincement de STEP appelle
 * onOut() ; un pincement qui continue remonte encore, un pas par GAP au plus. Zoomer d'abord ne
 * met rien de côté (rien en dessous de 1).
 */
export function pinchSteps(onOut, now = () => performance.now()) {
  let acc = 0;
  let last = -Infinity;
  return {
    scale(k) {
      if (!(k > 0) || !Number.isFinite(k)) return;
      acc = Math.min(0, acc + Math.log(k));
      if (acc > STEP || now() - last < GAP) return;
      acc = 0;
      last = now();
      onOut();
    },
    reset() {
      acc = 0;
    },
  };
}

/** Molette : Chrome donne deltaY = -100 × ln(échelle) ; une ligne vaut 16 px, une page 400. */
export const wheelScale = (e) => Math.exp(-(e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1)) / 100);

/** Pincer pour dézoomer au-dessus de el appelle onOut(). */
export function onPinchOut(el, onOut) {
  const steps = pinchSteps(onOut);
  const gestures = 'ongesturechange' in window; // Safari : le pincement arrive aussi en gesturechange

  let lastWheel = 0;
  el.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey) return; // simple défilement : la page défile
      e.preventDefault();
      if (e.timeStamp - lastWheel > 400) steps.reset(); // un nouveau geste repart de zéro
      lastWheel = e.timeStamp;
      steps.scale(wheelScale(e));
    },
    { passive: false },
  );

  let prevScale = 1;
  const gesture = (fn) => (e) => (e.preventDefault(), fn(e));
  el.addEventListener('gesturestart', gesture(() => ((prevScale = 1), steps.reset())));
  el.addEventListener('gesturechange', gesture((e) => (steps.scale(e.scale / prevScale), (prevScale = e.scale))));
  el.addEventListener('gestureend', gesture(() => steps.reset()));

  let prevDist = 0;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const twoFingers = (e) => {
    if (e.touches.length !== 2) return (prevDist = 0), steps.reset();
    if (e.cancelable) e.preventDefault(); // ni défilement ni zoom de la page pendant le pincement
    const d = dist(e.touches);
    if (prevDist && d && !gestures) steps.scale(d / prevDist);
    prevDist = d;
  };
  el.addEventListener('touchstart', twoFingers, { passive: false });
  el.addEventListener('touchmove', twoFingers, { passive: false });
  el.addEventListener('touchend', twoFingers);
  el.addEventListener('touchcancel', twoFingers);
}
