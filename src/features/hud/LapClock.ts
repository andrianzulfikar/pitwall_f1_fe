import type { DriverState, RaceSimulation } from '../../engine/RaceSimulation';

const SECTORS = 3;
/** Lap yang baru selesai tetap terbaca sebentar sebelum lap baru menggantikannya (dtk). */
const HOLD_SEC = 4;

export interface LapView {
  /** Waktu lap berjalan, atau lap yang baru selesai selama ditahan; kosong = belum ada lap. */
  lapMs?: number;
  /** Waktu tiap sektor (sepertiga putaran); kosong = belum selesai. */
  splits: Array<number | undefined>;
  /** Sektor yang sedang dijalani (0..2), atau -1 bila tidak ada lap berjalan. */
  sector: number;
  bestMs?: number;
}

/** Catatan waktu lap & sektor mobil yang dilihat; lap kualifikasi dan balapan sama-sama masuk lap terbaik. */
export class LapClock {
  private key = '';
  private lap = 0;
  private startSec = 0;
  /** Lap dilihat sejak garis start; lap yang diikuti dari tengah (muat simpanan, ganti mobil) tidak dicatat. */
  private whole = false;
  private splits: number[] = [];
  private bestMs?: number;
  private lastClock = 0;
  private held: { lapMs: number; splits: number[]; untilSec: number } | null = null;

  public update(sim: RaceSimulation, d: DriverState): LapView {
    const clock = sim.clockSec;
    if (clock < this.lastClock) this.bestMs = undefined;
    const quali = sim.warmupStage(d) === 'quali' && !sim.qualiClosed;
    const racing = sim.racePhase === 'racing';
    // Garis finis bisa menutup balapan di langkah yang sama; lap terakhirnya tetap dicatat
    const key = `${d.id}|${quali ? 'q' : racing || sim.racePhase === 'finished' ? 'r' : ''}`;
    // qualiLine 0 = garis start lap pertama, jadi lap ke-n dimulai di garis n-1
    const lap = quali ? (d.qualiLine ?? -1) + 1 : d.lap;
    const last = quali ? sim.qualiLaps : sim.totalLaps;

    if (key !== this.key || clock < this.lastClock) {
      if (!key.startsWith(`${this.key.split('|')[0]}|`)) this.bestMs = undefined;
      this.key = key;
      this.held = null;
      this.begin(lap, clock, quali ? lap === 0 : d.lap === 1 && d.totalProgress < 0.02);
    } else if (lap !== this.lap) {
      const now = quali ? d.qualiLineSec ?? clock : clock;
      const lapMs = (now - this.startSec) * 1000;
      if (this.whole && this.lap >= 1 && lap === this.lap + 1 && this.splits.length === SECTORS - 1) {
        const splits = [...this.splits, lapMs - this.splits.reduce((a, b) => a + b, 0)];
        this.held = { lapMs, splits, untilSec: clock + HOLD_SEC };
        this.bestMs = Math.min(this.bestMs ?? Infinity, lapMs);
      }
      this.begin(lap, now, true);
    }
    this.lastClock = clock;

    const running = (quali || racing) && lap >= 1 && lap <= last;
    if (this.held && (!running || clock < this.held.untilSec)) return { ...this.held, sector: -1, bestMs: this.bestMs };
    if (!running) return { splits: [], sector: -1, bestMs: this.bestMs };

    const lapMs = (clock - this.startSec) * 1000;
    // Hanya maju satu sektor: di grid mobil masih di belakang garis (posisi 0,98) dan belum menempuh apa pun
    if (Math.floor(d.trackT * SECTORS) === this.splits.length + 1) this.splits.push(lapMs - this.splits.reduce((a, b) => a + b, 0));
    return { lapMs, splits: this.whole ? this.splits : [], sector: Math.min(this.splits.length, SECTORS - 1), bestMs: this.bestMs };
  }

  private begin(lap: number, startSec: number, whole: boolean): void {
    this.lap = lap;
    this.startSec = startSec;
    this.whole = whole;
    this.splits = [];
  }
}
