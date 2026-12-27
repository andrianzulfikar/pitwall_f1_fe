/**
 * Penalti tabrakan, disederhanakan dari pedoman FIA: yang dihukum hanya pembalap yang "predominantly to blame", dua
 * pelanggaran pertama cukup peringatan (kecuali yang keras), dan yang tampak sengaja paling berat. Durasinya dipendekkan (F1 memakai 5 sampai 10 dtk ke atas).
 */

/** Paling banyak (dtk) yang dijalani dalam satu pit stop. */
export const MAX_PENALTY_SEC = 5;
export const PENALTY_SEC = { light: 2, careless: 3, reckless: MAX_PENALTY_SEC } as const;
/** Pelanggaran ringan dan sedang sebanyak ini hanya diperingatkan. */
export const FREE_WARNINGS = 2;
/** Setelah senggolan kedua mobil dianggap hilang kendali selama ini: benturan susulannya tidak dinilai. */
export const SHUNTED_SEC = 3;
/** Lama (dtk) keputusan tampil di chip status. */
export const RULING_SHOWN_SEC = 5;

export type Offence = keyof typeof PENALTY_SEC;

/** Selisih laju (km/h) saat menabrak dari belakang, dan laju menyamping (m/s) ke arah lawan saat bersisian. */
const REAR_KMH: Record<Offence, number> = { light: 30, careless: 60, reckless: 110 };
const SIDE_MS: Record<Offence, number> = { light: 2.5, careless: 4.5, reckless: 7 };
/** Lawan juga bergerak mendekat, sedikitnya sebanyak ini dari laju sendiri: insiden balap biasa, tidak ada yang dihukum. */
const SHARED_BLAME = 0.5;
/** Lawan memotong ke lajur mobil ini secepat ini (m/s) tepat sebelum ditabrak dari belakang. */
const CUT_IN_MS = 1;
/** Lawan di belakang yang lebih kencang sebanyak ini (km/h) dianggap menabrak dari belakang. */
const HIT_FROM_BEHIND_KMH = 10;

export interface Contact {
  /** Bodi segaris (menabrak dari belakang), bukan bersisian. */
  rearEnd: boolean;
  /** Mobil yang dinilai ada di depan. */
  ahead: boolean;
  /** Laju mobil yang dinilai dikurangi laju lawan (km/h). */
  closingKmh: number;
  /** Laju menyamping masing-masing ke arah lawannya (m/s); negatif = menjauh. */
  towardMs: number;
  otherTowardMs: number;
}

const grade = (value: number, limits: Record<Offence, number>): Offence | null =>
  value >= limits.reckless ? 'reckless' : value >= limits.careless ? 'careless' : value >= limits.light ? 'light' : null;

/** Kesalahan mobil yang dinilai; null = lawannya yang salah, atau insiden balap biasa. */
export function judgeContact(c: Contact): Offence | null {
  if (c.rearEnd) return c.ahead || c.otherTowardMs > CUT_IN_MS ? null : grade(c.closingKmh, REAR_KMH);
  // Ditabrak mobil yang lebih kencang dari belakang, walau hanya di sudut bodi
  if (c.ahead && c.closingKmh < -HIT_FROM_BEHIND_KMH) return null;
  return c.otherTowardMs > c.towardMs * SHARED_BLAME ? null : grade(c.towardMs, SIDE_MS);
}
