// Heures de la grille de l'emploi du temps (ui/schedule.js) : `npm test` (test/timegrid.test.js).

export const GRID_START = 8 * 60; // la grille couvre 8 h – 19 h, par pas de 5 minutes…
export const GRID_END = 19 * 60;
const GRID_MIN = 6 * 60; // … élargie à l'heure pleine pour un vrai cours plus tôt ou plus tard,
const GRID_MAX = 23 * 60; //   dans ces bornes

/**
 * Heures de la grille pour ces cours : 8 h – 19 h, élargies à l'heure pleine pour couvrir le début et
 * la fin réels de chaque cours (« 18 h – 19 h 30 » : jusqu'à 20 h ; « 7 h 45 » : dès 7 h). Le repas
 * ne compte pas, et les événements du BDE ne sont jamais passés ici : ils gardent leur bande du soir
 * sous la grille. Rend { start, end } en minutes depuis minuit.
 */
export function gridRange(courses) {
  let first = GRID_START;
  let last = GRID_END;
  for (const ev of courses) {
    if (ev.lunch || !(ev.endMin > ev.startMin)) continue;
    first = Math.min(first, ev.startMin);
    last = Math.max(last, ev.endMin);
  }
  return { start: Math.max(GRID_MIN, Math.floor(first / 60) * 60), end: Math.min(GRID_MAX, Math.ceil(last / 60) * 60) };
}
