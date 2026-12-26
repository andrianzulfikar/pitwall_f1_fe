/** Perubahan cuaca pada posisi balapan tertentu (dalam lap sejak lampu padam). */
export interface WeatherChange {
  atLap: number;
  rain: boolean;
  heavy: boolean;
}

/** Balapan lebih pendek dari ini tidak punya lap sisa untuk ganti ban. */
const MIN_LAPS_FOR_CHANGE = 3;
/** Mulai sepanjang ini hujan sempat turun lalu berhenti lagi. */
const MIN_LAPS_FOR_TWO_CHANGES = 5;

/** Angka acak 0..1 yang urutannya sama di semua layar dengan seed yang sama. */
export function seededRandom(seed: string): () => number {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let x = Math.imul(h ^ (h >>> 15), 1 | h);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** Cuaca berubah di tengah balapan pada waktu acak, selalu menyisakan lap untuk ke pit. */
export function planWeather(totalLaps: number, startsWet: boolean, random: () => number): WeatherChange[] {
  if (totalLaps < MIN_LAPS_FOR_CHANGE) return [];
  const between = (a: number, b: number) => a + (b - a) * random();
  const heavy = random() < 0.5;
  if (startsWet) return [{ atLap: between(totalLaps * 0.3, Math.min(totalLaps * 0.6, totalLaps - 2)), rain: false, heavy }];
  const start = between(totalLaps * 0.25, totalLaps * 0.35);
  const rain = { atLap: start, rain: true, heavy };
  if (totalLaps < MIN_LAPS_FOR_TWO_CHANGES) return [rain];
  return [rain, { atLap: between(start + totalLaps * 0.2, totalLaps * 0.6), rain: false, heavy }];
}
