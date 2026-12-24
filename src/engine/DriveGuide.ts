/**
 * Panduan menyetir untuk pemain: anjuran gas/lepas/rem dan tikungan berikutnya. Logika murni, tidak menyentuh kemudi.
 * `curvatures` = rad per lap (positif = belok kiri), `lapM` = panjang lap dalam meter simulasi.
 */
export type Advice = 'gas' | 'lift' | 'brake';
export type TurnShape = 'hairpin' | 'sharp' | 'wide';

export interface Turn {
  /** Posisi lap (0..1) mulai & akhir belokan. */
  start: number;
  end: number;
  dir: 'left' | 'right';
  shape: TurnShape;
}

/** Waktu reaksi: anjuran dibaca di titik yang dicapai mobil sekian detik lagi. */
export const REACTION_SEC = 0.35;
/** Sampai 5% di atas kecepatan aman cukup lepas gas; lebih dari itu rem. */
const LIFT_OVER = 1.05;

export function adviceFor(speedMs: number, safeMs: number): Advice {
  if (speedMs <= safeMs) return 'gas';
  return speedMs <= safeMs * LIFT_OVER ? 'lift' : 'brake';
}

/** Kelengkungan (1/m) minimum yang disebut tikungan, dan belokan total minimum (rad). */
const TURN_CURVATURE = 1 / 230;
const TURN_MIN_RAD = 0.3;
/** Dua belokan searah berjarak kurang dari ini = satu tikungan. */
const MERGE_M = 25;
/** Tajam = radius rata-rata di bagian terketat (m simulasi) di bawah ini; hairpin = tajam dan berbalik arah. */
const SHARP_RADIUS_M = 35;
const PEAK_WINDOW_M = 20;
const HAIRPIN_RAD = 2.1;
const HAIRPIN_RADIUS_M = 22;

export function findTurns(curvatures: number[], lapM: number): Turn[] {
  const n = curvatures.length;
  const ds = lapM / n;
  const dirAt = (i: number) => {
    const k = curvatures[i % n] / lapM;
    return Math.abs(k) > TURN_CURVATURE ? Math.sign(k) : 0;
  };
  // Mulai dari titik lurus supaya tikungan di garis start tidak terbelah
  const first = curvatures.findIndex((_, i) => dirAt(i) === 0);
  if (first < 0) return [];

  const runs: Array<{ from: number; to: number; dir: number }> = [];
  for (let i = first; i < first + n; i++) {
    const dir = dirAt(i);
    if (dir === 0) continue;
    const last = runs[runs.length - 1];
    if (last && last.dir === dir && (i - last.to) * ds <= MERGE_M) last.to = i;
    else runs.push({ from: i, to: i, dir });
  }

  const window = Math.max(1, Math.round(PEAK_WINDOW_M / ds));
  const turns: Turn[] = [];
  for (const { from, to, dir } of runs) {
    let total = 0;
    let tightest = 0;
    for (let i = from; i <= to; i++) {
      total += Math.abs(curvatures[i % n]) / n;
      let sum = 0;
      for (let j = 0; j < window; j++) sum += (curvatures[(i + j) % n] * dir) / lapM;
      tightest = Math.max(tightest, sum / window);
    }
    if (total < TURN_MIN_RAD) continue;
    const shape = total > HAIRPIN_RAD && tightest > 1 / HAIRPIN_RADIUS_M ? 'hairpin' : tightest > 1 / SHARP_RADIUS_M ? 'sharp' : 'wide';
    turns.push({ start: (from % n) / n, end: (to % n) / n, dir: dir > 0 ? 'left' : 'right', shape });
  }
  return turns;
}

/** Tikungan yang sedang atau akan dilewati; `distance` = porsi lap sampai awal tikungan (0 = sedang di dalamnya). */
export function nextTurn(turns: Turn[], t: number): { turn: Turn; distance: number } | null {
  let best: { turn: Turn; distance: number } | null = null;
  for (const turn of turns) {
    const toEnd = (turn.end - t + 1) % 1;
    const toStart = (turn.start - t + 1) % 1;
    const distance = toStart > toEnd ? 0 : toStart;
    if (!best || distance < best.distance) best = { turn, distance };
  }
  return best;
}
