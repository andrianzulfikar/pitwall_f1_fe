export const kAppVersionLabel = 'v0.0.17';
export const kAppEnv = import.meta.env?.MODE === 'production' ? 'prod' : 'local';

/** Jumlah lap balapan: default 5, pilihan sama di menu Single Player & lobi host, dibatasi juga di LobbyFn BE. */
export const DEFAULT_TOTAL_LAPS = 5;
export const MAX_TOTAL_LAPS = 30;
export const LAP_OPTIONS = [1, 3, 5, 10, 15, 20, 30] as const;
/** Lap kualifikasi sebelum lap formasi; batas atasnya sama dengan MAX_QUALI_LAPS di LobbyFn (BE). */
export const QUALI_LAP_OPTIONS = [1, 2, 3, 5] as const;
export const DEFAULT_QUALI_LAPS = 1;

export function parseQualiLaps(raw: unknown): number {
  return QUALI_LAP_OPTIONS.find((n) => n === Number(raw)) ?? DEFAULT_QUALI_LAPS;
}

/** Nama pemain masuk ke innerHTML HUD: buang karakter HTML di sini, jangan hanya mengandalkan filter BE. */
export function cleanPlayerName(raw: unknown): string {
  return String(raw ?? '').replace(/[<>&"'`]/g, '').trim().slice(0, 24);
}

export type QualityPreset = 'ultra-light' | 'balanced' | 'high';
export type CameraPreset = 'line' | 'wide' | 'follow' | 'onboard' | 'cockpit' | 'chase' | 'pit' | 'paddock' | 'circuit';
export type TimeOfDay = 'day' | 'afternoon' | 'night';
export const TIME_ORDER: TimeOfDay[] = ['day', 'afternoon', 'night'];
/** Nilai waktu balapan dari localStorage / select; yang tidak dikenal jadi siang. */
export function parseTimeOfDay(raw: unknown): TimeOfDay {
  return TIME_ORDER.find((t) => t === raw) ?? 'day';
}

export interface QualityConfig {
  maxPixelRatio: number;
  antialias: boolean;
  /** Tingkat bayangan (0 = tanpa bayangan). */
  cascades: number;
  /** Pantulan dunia di bodi mobil dan air: ukuran sisi kubus (px, 0 = mati) dan jarak antar sisi, dihitung dari bingkai tanpa bayangan jauh. */
  reflectionPx: number;
  reflectionEvery: number;
  treeCount: number;
  /** Baris dinding ban. */
  tyreRows: number;
}

export const QUALITY_PRESETS: Record<QualityPreset, QualityConfig> = {
  'ultra-light': {
    maxPixelRatio: 1.0,
    antialias: false,
    cascades: 0,
    reflectionPx: 0,
    reflectionEvery: 1,
    treeCount: 80,
    tyreRows: 1,
  },
  balanced: {
    maxPixelRatio: 1.5,
    antialias: true,
    cascades: 2,
    reflectionPx: 64,
    reflectionEvery: 2,
    treeCount: 160,
    tyreRows: 2,
  },
  high: {
    maxPixelRatio: 2.0,
    antialias: true,
    cascades: 3,
    reflectionPx: 128,
    reflectionEvery: 1,
    treeCount: 240,
    tyreRows: 2,
  },
};

export { F1_TEAMS, gridIndexOf, shuffleNames } from './teams';
export type { TeamDef } from './teams';

export const TYRE_COLORS = {
  S: 0xef4444,
  M: 0xeab308,
  H: 0xf8fafc,
  I: 0x22c55e,
  W: 0x3b82f6,
} as const;
