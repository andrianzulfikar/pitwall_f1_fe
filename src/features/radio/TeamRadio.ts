import { brokenParts, CarPart, partsToReplace } from '../../engine/CarDamage';
import { DriverState, PIT_STOP_DURATION_SEC, RaceSimulation, TyreCompound, WarmupStage } from '../../engine/RaceSimulation';
import lines from './radioLines.json';

export type RadioKey = keyof typeof lines;

/** Teks tiap pesan (en/id); rekamannya di public/audio/radio/<bahasa>/<kunci>.mp3. */
export const RADIO_LINES: Record<RadioKey, { en: string; id: string }> = lines;

/** Keadaan yang diperhatikan tim; dua keadaan berurutan menentukan pesannya. */
export interface RadioState {
  phase: RaceSimulation['racePhase'];
  stage: WarmupStage | null;
  /** Lap kualifikasi (0 = keluar pit), sudah selesai, dan sudah ditutup dengan mobil ini tercepat. */
  qualiLap: number;
  qualiDone: boolean;
  onPole: boolean;
  position: number;
  /** Penalti yang belum dijalani; setelah garis finis hasilnya menunggu waktu ini habis. */
  penaltySec: number;
  offences: number;
  /** Mobil sedang diam menjalani penalti di pit. */
  serving: boolean;
  lap: number;
  totalLaps: number;
  pitState: DriverState['pitState'];
  boxRequested: boolean;
  mustPit: boolean;
  tyresGone: boolean;
  owesStop: boolean;
  tyresLow: boolean;
  integrityPct: number;
  metersToPit: number;
  offTrack: boolean;
  safetyCar: boolean;
  raining: boolean;
  /** Ban yang direkomendasikan karena cuaca berubah. */
  tyreCall: TyreCompound | null;
  tyreChosen: boolean;
  /** Pesan untuk komponen merah, dan untuk semua yang akan diganti di pit (oranye dan merah). */
  broken: RadioKey[];
  replace: RadioKey[];
}

const PART_LINE: Record<CarPart, RadioKey> = {
  frontWing: 'fix_front_wing', rearWing: 'fix_rear_wing', floor: 'fix_floor', left: 'fix_side', right: 'fix_side',
  fl: 'fix_suspension', fr: 'fix_suspension', rl: 'fix_suspension', rr: 'fix_suspension',
};
const PART_KEYS = [...new Set(Object.values(PART_LINE))];
const PENALTY_KEYS: RadioKey[] = ['penalty_warning', 'penalty', 'penalty_serve', 'penalty_finish'];

/** Ban di bawah ini (%) mulai diingatkan; integritas di atas ini saat masuk pit = mobil tidak perlu diperbaiki. */
const TYRE_LOW_PCT = 35;
const CAR_OK_PCT = 80;
/** Integritas turun sebanyak ini (%) sekaligus = benturan yang terlihat dari pit wall. */
const CONTACT_DROP_PCT = 3;
/** Pintu pit terlewat: jaraknya melonjak dari dekat ke hampir satu lap. */
const PIT_NEAR_M = 200;
const PIT_FAR_M = 1000;
/** Posisi baru harus bertahan sekian dtk sebelum disebut, supaya saling salip tidak dibacakan terus. */
const POSITION_SETTLE_SEC = 3;
/** Pesan yang sama tidak diulang dalam waktu ini (dtk), jeda minimum antar pesan biasa, dan umur pesan antre sebelum basi. */
const REPEAT_SEC = 45;
const STALE_SEC = 8;
const GAP_SEC = 4;
/** Teks pesan tampil sedikitnya selama ini (dtk), juga saat suara dimatikan. */
const READ_SEC = 2.5;

/** Pesan penting: memotong antrean dan tidak terkena jeda. */
const URGENT = new Set<RadioKey>(['radio_check', 'quali_start', 'quali_push', 'quali_done', 'quali_pole', 'formation', 'grid', 'go', 'box', 'stay_out', 'pit_lane', 'pit_go', 'damage', 'tyres_gone', 'owe_stop', 'missed_pit', 'last_lap', 'win', 'podium', 'finish', 'safety_car', 'rain_inter', 'rain_wet', 'dry_slick', 'tyre_ok', 'tyre_pick', 'parts_done', ...PART_KEYS, ...PENALTY_KEYS]);

/** Selama mobil dibawa ke pit atau sedang diservis hanya pesan ini yang relevan. */
const PIT_KEYS = new Set<RadioKey>(['box', 'owe_stop', 'damage', 'tyres_gone', 'missed_pit', 'pit_lane', 'car_ok', 'pit_go', 'win', 'podium', 'finish', 'tyre_ok', 'tyre_pick', 'parts_done', ...PART_KEYS, ...PENALTY_KEYS]);

/** Mobil di jalan pit, atau di trek tetapi sudah wajib pit dan dikemudikan otomatis ke sana. */
const headingToPit = (s: RadioState): boolean => s.phase === 'racing' && (s.pitState !== 'track' || (s.mustPit && s.boxRequested));

export function radioState(sim: RaceSimulation, d: DriverState, offTrack: boolean): RadioState {
  return {
    phase: sim.racePhase,
    stage: sim.warmupStage(d),
    qualiLap: sim.qualiLap(d),
    qualiDone: sim.qualiLaps > 0 && sim.qualiDone(d),
    onPole: sim.qualiClosed && d.qualiMs !== undefined && sim.qualiStandings()[0] === d,
    position: sim.getStandings().indexOf(d) + 1,
    penaltySec: d.penaltySec ?? 0,
    offences: d.offences ?? 0,
    serving: d.pitState === 'pit_box' && !!d.penaltySec && d.pitTimer > PIT_STOP_DURATION_SEC,
    lap: d.lap,
    totalLaps: sim.totalLaps,
    pitState: d.pitState,
    boxRequested: d.boxRequested,
    mustPit: RaceSimulation.mustPit(d),
    tyresGone: d.tyresGone === true,
    owesStop: sim.owesPitStop(d),
    tyresLow: d.tyreLife < TYRE_LOW_PCT,
    integrityPct: RaceSimulation.integrityPct(d),
    metersToPit: sim.metersToPitEntry(d),
    offTrack,
    safetyCar: sim.safetyCarActive,
    raining: sim.rainActive,
    tyreCall: sim.weatherTyre(d),
    tyreChosen: d.tyreChosen === true,
    broken: brokenParts(d).map((p) => PART_LINE[p]),
    replace: partsToReplace(d).map((p) => PART_LINE[p]),
  };
}

/** Pesan untuk perubahan dari `a` ke `b`, yang terpenting lebih dulu. Posisi ditangani terpisah (perlu menunggu mantap). */
export function radioCues(a: RadioState, b: RadioState): RadioKey[] {
  const out: RadioKey[] = [];
  if (b.stage === 'quali' && a.stage !== 'quali') out.push('radio_check', 'quali_start');
  if (b.stage === 'quali' && a.stage === 'quali') {
    if (b.onPole && !a.onPole) out.push('quali_pole');
    else if (b.qualiDone && !a.qualiDone) out.push('quali_done');
    if (b.qualiLap === 1 && a.qualiLap === 0) out.push('quali_push');
  }
  if (b.stage === 'formation' && a.stage !== 'formation') out.push('formation');
  if (b.stage === 'grid' && a.stage !== 'grid') out.push('grid');
  if (b.phase === 'racing' && a.phase === 'countdown') out.push('go');
  const finished = (s: RadioState) => s.phase === 'finished' || (s.phase === 'racing' && s.lap > s.totalLaps && s.penaltySec === 0);
  if (b.lap > b.totalLaps && a.lap <= a.totalLaps && a.penaltySec > 0) out.push('penalty_finish');
  if (finished(b)) {
    if (!finished(a)) out.push(b.position === 1 ? 'win' : b.position <= 3 ? 'podium' : 'finish');
    return out;
  }
  if (b.phase !== 'racing' || a.phase !== 'racing') return out;

  const judged = b.offences > a.offences;
  if (judged) out.push(b.penaltySec > 0 ? 'penalty' : 'penalty_warning');
  if (b.serving && !a.serving) out.push('penalty_serve');
  const weatherCall = b.tyreCall !== null && a.tyreCall === null;
  if (weatherCall) out.push(b.tyreCall === 'W' ? 'rain_wet' : b.tyreCall === 'I' ? 'rain_inter' : 'dry_slick');
  if (b.tyreChosen && !a.tyreChosen && (b.tyreCall !== null || b.pitState !== 'track')) out.push('tyre_ok');

  if (b.pitState === 'track' && a.pitState === 'track') {
    if (b.mustPit && !a.mustPit) out.push(b.tyresGone ? 'tyres_gone' : 'damage');
    else if (weatherCall) { /* panggilan ban sudah menyebut box */ }
    else if (b.boxRequested && !a.boxRequested) out.push(b.owesStop ? 'owe_stop' : 'box');
    else if (!b.boxRequested && a.boxRequested) out.push('stay_out');
    else if (b.boxRequested && a.metersToPit < PIT_NEAR_M && b.metersToPit > PIT_FAR_M) out.push('missed_pit');
    if (!b.mustPit && !judged && a.integrityPct - b.integrityPct >= CONTACT_DROP_PCT) out.push('contact');
    const fresh = b.broken.find((k) => !a.broken.includes(k));
    if (fresh && !b.mustPit) out.push(fresh);
  }
  if (b.pitState === 'pit_in' && a.pitState === 'track') {
    out.push(b.tyreChosen ? 'pit_lane' : 'tyre_pick');
    if (b.replace.length > 0) out.push(b.replace[0]);
    else if (b.integrityPct >= CAR_OK_PCT) out.push('car_ok');
  }
  if (b.pitState === 'pit_out' && a.pitState === 'pit_box') out.push(a.replace.length > 0 ? 'parts_done' : 'pit_go');
  if (b.lap === b.totalLaps && a.lap < b.lap && b.totalLaps > 1) out.push('last_lap');
  if (b.safetyCar && !a.safetyCar) out.push('safety_car');
  if (b.raining !== a.raining && !weatherCall) out.push(b.raining ? 'rain' : 'drying');
  if (b.offTrack && !a.offTrack) out.push('off_track');
  if (b.tyresLow && !a.tyresLow && !b.mustPit && b.lap < b.totalLaps) out.push('tyres_low');
  return headingToPit(b) ? out.filter((k) => PIT_KEYS.has(k)) : out;
}

/** Radio tim: memilih pesan dari keadaan balapan dan memutarnya satu per satu. */
export class TeamRadio {
  private prev: RadioState | null = null;
  private driverId = -1;
  private queue: Array<{ key: RadioKey; at: number }> = [];
  private readonly saidAt = new Map<RadioKey, number>();
  private now = 0;
  private freeAt = 0;
  private playedAt = -Infinity;
  private knownPosition = 0;
  private positionSince = 0;
  private lastPosition = 0;

  /** `busy` = rekaman sebelumnya masih dimuat atau terdengar. */
  constructor(
    private readonly play: (key: RadioKey) => void,
    private readonly busy: () => boolean
  ) {}

  public update(state: RadioState, driverId: number, dt: number): void {
    this.now += dt;
    if (!this.prev || driverId !== this.driverId) {
      this.driverId = driverId;
      // Balapan pertama atau ganti tim: pembaruan pertama sudah di teluk pit, pesan pembukanya tetap perlu diucapkan
      const opening = state.stage === 'quali' && state.pitState === 'pit_box';
      this.prev = opening ? { ...state, stage: null } : state;
      this.queue = [];
      this.knownPosition = 0;
      return;
    }
    const keys = radioCues(this.prev, state);
    this.prev = state;
    // Balapan baru: pesan lama tidak berlaku lagi
    if (keys.includes('radio_check') || keys.includes('go')) {
      this.queue = [];
      this.saidAt.clear();
      this.knownPosition = 0;
    }
    if (headingToPit(state)) {
      // Posisi yang berubah karena pit tidak dibahas, juga setelah keluar
      this.queue = this.queue.filter((q) => PIT_KEYS.has(q.key));
      this.knownPosition = 0;
      this.lastPosition = 0;
    }
    keys.push(...this.positionCue(state));
    for (const key of keys) {
      if (this.queue.some((q) => q.key === key) || this.now - (this.saidAt.get(key) ?? -Infinity) < REPEAT_SEC) continue;
      // Penalti yang sedang berjalan hanya beberapa detik: yang masih antre mengalah
      if (key === 'penalty_serve' || key === 'penalty_finish') this.queue = [];
      if (URGENT.has(key)) this.queue = this.queue.filter((q) => URGENT.has(q.key));
      this.queue.push({ key, at: this.now });
    }
    if (this.busy() || this.now - this.playedAt < READ_SEC) {
      this.freeAt = this.now;
      return;
    }
    this.queue = this.queue.filter((q) => this.now - q.at < STALE_SEC);
    const next = this.queue[0]?.key;
    if (!next || (!URGENT.has(next) && this.now < this.freeAt + GAP_SEC)) return;
    this.queue.shift();
    this.saidAt.set(next, this.now);
    this.playedAt = this.now;
    this.play(next);
  }

  private positionCue(s: RadioState): RadioKey[] {
    if (s.phase !== 'racing' || s.pitState !== 'track' || s.lap > s.totalLaps) {
      this.positionSince = this.now;
      return [];
    }
    if (s.position !== this.lastPosition) {
      this.lastPosition = s.position;
      this.positionSince = this.now;
    }
    if (s.position === this.knownPosition || this.now - this.positionSince < POSITION_SETTLE_SEC) return [];
    const before = this.knownPosition;
    this.knownPosition = s.position;
    if (before === 0) return [];
    if (s.position < before) return [s.position === 1 ? 'p1' : s.position === 2 ? 'p2' : s.position === 3 ? 'p3' : 'gained'];
    return ['lost'];
  }
}
