import type { QualityPreset } from '../core/config';

/** Pilihan pemain; selain `auto`, artinya tingkat tertinggi yang boleh dipakai. */
export type GraphicsChoice = 'auto' | QualityPreset;

export interface QualityStep {
  preset: QualityPreset;
  maxPixelRatio: number;
  /** Bayangan dan pantulan. */
  worldFx: boolean;
  /** Bloom, fokus, dan buram gerak. */
  post: boolean;
}

/** Dari terbaik ke teringan. */
export const QUALITY_STEPS: QualityStep[] = [
  { preset: 'high', maxPixelRatio: 2, worldFx: true, post: true },
  { preset: 'balanced', maxPixelRatio: 1.5, worldFx: true, post: true },
  { preset: 'balanced', maxPixelRatio: 1, worldFx: true, post: true },
  { preset: 'balanced', maxPixelRatio: 1, worldFx: false, post: true },
  { preset: 'balanced', maxPixelRatio: 1, worldFx: false, post: false },
  { preset: 'ultra-light', maxPixelRatio: 1, worldFx: false, post: false },
  { preset: 'ultra-light', maxPixelRatio: 0.75, worldFx: false, post: false },
];
const LAST = QUALITY_STEPS.length - 1;

const LOW_FPS = 40;
const HIGH_FPS = 55;
const DOWN_AFTER_SEC = 2;
const UP_AFTER_SEC = 8;
/** Setelah pindah tingkat, pemasangan shader membuat FPS turun sesaat. */
const SETTLE_SEC = 1.5;
/** Tingkat yang sudah sekian kali terlalu berat tidak dicoba lagi. */
const MAX_FAILS = 2;
/** Turun sampai terendah tetapi FPS tidak naik sekian kali lipat = dibatasi perangkat (mis. mode hemat baterai 30 FPS). */
const USEFUL_GAIN = 1.15;

export function parseGraphicsChoice(raw: unknown): GraphicsChoice {
  return raw === 'high' || raw === 'balanced' || raw === 'ultra-light' ? raw : 'auto';
}

const ceilingOf = (choice: GraphicsChoice): number => (choice === 'auto' ? 0 : QUALITY_STEPS.findIndex((s) => s.preset === choice));

/** Mencari tingkat grafik terbaik yang tetap lancar: turun cepat saat berat, naik pelan saat longgar. */
export class AutoQuality {
  private index: number;
  private ceiling: number;
  private readonly fails = QUALITY_STEPS.map(() => 0);
  private lowSec = 0;
  private highSec = 0;
  private settleSec = SETTLE_SEC;
  private lowFps = LOW_FPS;
  /** Tingkat dan FPS sebelum rangkaian penurunan yang sedang berjalan. */
  private descent: { level: number; fps: number } | null = null;
  private outOfMem = false;

  /** `learned` = tingkat yang terakhir lancar di HP ini; null = belum pernah balapan. `lowMemory` = memori grafisnya pernah habis. */
  constructor(choice: GraphicsChoice, learned: number | null, weakDevice: boolean, lowMemory = false) {
    this.ceiling = ceilingOf(choice);
    const known = learned !== null && Number.isInteger(learned) && learned >= 0 && learned <= LAST;
    this.index = Math.max(this.ceiling, known ? learned : weakDevice ? 2 : 1);
    if (lowMemory) this.outOfMemory();
  }

  get step(): QualityStep {
    return QUALITY_STEPS[this.index];
  }

  get level(): number {
    return this.index;
  }

  /** Tingkat untuk sesi berikutnya: selama penurunan belum terbukti menolong, tingkat asalnya yang disimpan. */
  get savedLevel(): number {
    return this.descent?.level ?? this.index;
  }

  /** Disimpan pemanggil supaya sesi berikutnya tidak menghabiskan memori lagi. */
  get lowMemory(): boolean {
    return this.outOfMem;
  }

  /** Pilihan pemain langsung dipakai; `auto` meneruskan dari tingkat sekarang. */
  choose(choice: GraphicsChoice): void {
    this.ceiling = ceilingOf(choice);
    this.fails.fill(0);
    this.outOfMem = false;
    this.lowFps = LOW_FPS;
    this.descent = null;
    this.moveTo(choice === 'auto' ? this.index : this.ceiling);
  }

  /** Memori grafis habis: turun ke Rendah dan jangan naik lagi sampai pemain memilih ulang. `remember` = juga di sesi berikutnya. */
  outOfMemory(remember = true): void {
    const low = ceilingOf('ultra-light');
    this.outOfMem ||= remember;
    this.descent = null;
    this.fails.fill(MAX_FAILS, 0, low);
    this.moveTo(Math.max(low, this.index));
  }

  /** FPS rata-rata selama `sec` terakhir. true = tingkat berganti. */
  sample(fps: number, sec: number): boolean {
    if (this.settleSec > 0) {
      this.settleSec -= sec;
      return false;
    }
    if (fps >= LOW_FPS) this.descent = null;
    if (fps >= HIGH_FPS) this.lowFps = LOW_FPS;
    this.lowSec = fps < this.lowFps ? this.lowSec + sec : 0;
    this.highSec = fps >= HIGH_FPS ? this.highSec + sec : 0;
    if (this.lowSec >= DOWN_AFTER_SEC && this.index < LAST) {
      this.descent ??= { level: this.index, fps };
      this.fails[this.index]++;
      this.moveTo(this.index + 1);
      return true;
    }
    if (this.lowSec >= DOWN_AFTER_SEC && this.descent) {
      const { level, fps: before } = this.descent;
      this.descent = null;
      if (fps < before * USEFUL_GAIN) {
        // Menurunkan grafik tidak menolong: kembalikan gambarnya, turun lagi hanya bila jauh lebih berat dari batas itu
        for (let i = level; i < LAST; i++) this.fails[i]--;
        this.lowFps = fps * 0.85;
        this.moveTo(level);
        return true;
      }
    }
    if (this.highSec >= UP_AFTER_SEC && this.index > this.ceiling && this.fails[this.index - 1] < MAX_FAILS) {
      this.moveTo(this.index - 1);
      return true;
    }
    return false;
  }

  /** Hitungan dimulai lagi, mis. setelah kembali dari menu. */
  restart(): void {
    this.descent = null;
    this.resetTimers();
  }

  private resetTimers(): void {
    this.lowSec = this.highSec = 0;
    this.settleSec = SETTLE_SEC;
  }

  private moveTo(index: number): void {
    this.index = index;
    this.resetTimers();
  }
}
