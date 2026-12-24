export const kAppVersionLabel = 'v0.0.13';
export const kAppEnv = import.meta.env?.MODE === 'production' ? 'prod' : 'local';

/** Jumlah lap balapan: default 5, pilihan sama di menu Single Player & lobi host, dibatasi juga di LobbyFn BE. */
export const DEFAULT_TOTAL_LAPS = 5;
export const MAX_TOTAL_LAPS = 30;
export const LAP_OPTIONS = [1, 3, 5, 10, 15, 20, 30] as const;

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
  shadows: boolean;
  treeCount: number;
  /** Baris dinding ban. */
  tyreRows: number;
}

export const QUALITY_PRESETS: Record<QualityPreset, QualityConfig> = {
  'ultra-light': {
    maxPixelRatio: 1.0,
    antialias: false,
    shadows: false,
    treeCount: 80,
    tyreRows: 1,
  },
  balanced: {
    maxPixelRatio: 1.5,
    antialias: true,
    shadows: false,
    treeCount: 160,
    tyreRows: 2,
  },
  high: {
    maxPixelRatio: 2.0,
    antialias: true,
    shadows: true,
    treeCount: 240,
    tyreRows: 2,
  },
};

export interface TeamDef {
  id: string;
  name: string;
  color: number;
  roofColor: number;
  drivers: [string, string];
}

export const F1_TEAMS: TeamDef[] = [
  { id: 'volt', name: 'Volt Racing', color: 0x10b981, roofColor: 0x059669, drivers: ['MAR', 'TAN'] },
  { id: 'apex', name: 'Apex GP', color: 0xef4444, roofColor: 0xdc2626, drivers: ['HOL', 'WES'] },
  { id: 'cobalt', name: 'Cobalt Works', color: 0x3b82f6, roofColor: 0x2563eb, drivers: ['KIN', 'KLE'] },
  { id: 'solar', name: 'Solaris F1', color: 0xf97316, roofColor: 0xea580c, drivers: ['ROY', 'VEG'] },
  { id: 'silver', name: 'Silver Arrow', color: 0x94a3b8, roofColor: 0x64748b, drivers: ['MOR', 'FLO'] },
  { id: 'viper', name: 'Viper Scuderia', color: 0x84cc16, roofColor: 0x65a30d, drivers: ['DUB', 'NOV'] },
  { id: 'onyx', name: 'Onyx Motorsport', color: 0x334155, roofColor: 0x1e293b, drivers: ['ALI', 'COS'] },
  { id: 'azure', name: 'Azure Racing', color: 0x06b6d4, roofColor: 0x0891b2, drivers: ['BRA', 'PAR'] },
  { id: 'crimson', name: 'Crimson Bull', color: 0x6366f1, roofColor: 0x4f46e5, drivers: ['SIL', 'CRU'] },
  { id: 'nova', name: 'Nova Haas', color: 0xeab308, roofColor: 0xca8a04, drivers: ['DAS', 'BER'] },
];

export const TYRE_COLORS = {
  S: 0xef4444,
  M: 0xeab308,
  H: 0xf8fafc,
  I: 0x22c55e,
  W: 0x3b82f6,
} as const;
