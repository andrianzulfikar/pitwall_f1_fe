import { DEFAULT_TOTAL_LAPS, F1_TEAMS, MAX_TOTAL_LAPS } from '../core/config';

export type TyreCompound = 'S' | 'M' | 'H' | 'I' | 'W';
export type PaceMode = 'save' | 'balanced' | 'push';
export type ErsMode = 'harvest' | 'auto' | 'overtake';
export type PitState = 'track' | 'pit_in' | 'pit_box' | 'pit_out';
export type RacePhase = 'countdown' | 'racing' | 'finished';

export interface DriverState {
  id: number;
  carNumber: number;
  code: string;
  fullName: string;
  teamId: string;
  teamIndex: number;
  isPlayer: boolean;
  lap: number;
  trackT: number;
  targetTrackT: number;
  totalProgress: number;
  speedKmh: number;
  tyreCompound: TyreCompound;
  tyreLife: number;
  tyreTemp: number;
  fuelKg: number;
  ersBattery: number;
  pace: PaceMode;
  ersMode: ErsMode;
  pitState: PitState;
  pitT: number;
  targetPitT: number;
  pitTimer: number;
  boxRequested: boolean;
  nextTyre: TyreCompound;
  laneOffset: number;
  lateralVelocity: number;
  spinAngle: number;
  spinVelocity: number;
  headingOffset: number;
  bodyDamage: number;
  detachedWheel: 'none' | 'fl' | 'fr' | 'rl' | 'rr';
  damagePullDir: number;
  airHeight: number;
  airVelocity: number;
  rollAngle: number;
  rollVelocity: number;
  pitchAngle: number;
  pitchVelocity: number;
  /** Jatuh dari tepi jembatan/tanjakan: jarak (m) di bawah permukaan trek, laju jatuh, & sisa waktu sebelum dievakuasi. */
  fallDrop: number;
  fallVelocity: number;
  fallTimer: number;
  isRemotePeer?: boolean;
  targetLaneOffset?: number;
}

export interface RadioMessage {
  speaker: string;
  lap: number;
  text: string;
}

export interface RaceSnapshot {
  version: number;
  totalLaps: number;
  trackTempC: number;
  waterPct: number;
  drivers: DriverState[];
  radio: RadioMessage;
}

const DRIVER_NAMES: Record<string, string> = {
  MAR: 'Luca Marino',
  TAN: 'Kai Tanaka',
  HOL: 'L. Holt',
  WES: 'M. Weston',
  KIN: 'A. Lindqvist',
  KLE: 'T. Klein',
  ROY: 'D. Moreau',
  VEG: 'C. Vega',
  MOR: 'J. Vance',
  FLO: 'E. Flores',
  DUB: 'H. Dubois',
  NOV: 'P. Novak',
  ALI: 'R. Alverez',
  COS: 'F. Costa',
  BRA: 'K. Brandt',
  PAR: 'N. Park',
  SIL: 'G. Silva',
  CRU: 'L. Cruz',
  DAS: 'A. Das',
  BER: 'S. Berger',
};

const COMPOUND_SPEED_FACTOR: Record<TyreCompound, number> = {
  S: 1.035,
  M: 1.0,
  H: 0.975,
  I: 0.96,
  W: 0.92,
};

const COMPOUND_WEAR_RATE: Record<TyreCompound, number> = {
  S: 2.3,
  M: 1.45,
  H: 0.95,
  I: 1.2,
  W: 1.0,
};

const G = 9.81;
/** Grip mekanis (g) tanpa downforce. */
const MECH_GRIP_G = 1.8;
/** v² (m²/s²) per 1 g downforce; ~5 g total di 300 km/h. */
const AERO_V2_PER_G = 2150;
/** Grip rumput = porsi dari grip aspal di kecepatan sama: jelas lebih licin, tapi mobil masih bisa dikendalikan. */
const GRASS_GRIP_RATIO = 0.45;
/**
 * Hambatan rumput per detik, sebanding kecepatan (200 km/h → ~22 km/h/s).
 * Dulu nilai tetap 22 km/h/s menyamai dorongan mesin di kecepatan rendah, jadi mobil tak bisa jalan dari rumput.
 */
const GRASS_DRAG_PER_S = 0.11;
/** Batas perlambatan rem sistem (km/h per detik), sebelum dibatasi grip. */
const BRAKE_MAX_KMH_PER_S = 245;
/** Porsi gaya tikung yang dibantu otomatis (0 = murni manual) agar layar sentuh tetap bisa dikendalikan. */
const CORNER_ASSIST = 0;
/** Porsi grip yang tersisa setelah ban melewati puncak slip angle (understeer). */
const SATURATED_GRIP_KEEP = 0.88;
/** Batas kecepatan lateral relatif terhadap kecepatan maju. */
const MAX_SLIP_RATIO = 0.34;
const SLIP_SCRUB_KMH_PER_S = 38;
/** Jarak pandang AI ke depan (m) untuk mengerem sebelum tikungan. */
/** Laju setir (lock/detik): ketuk singkat = belok halus, tahan = makin dalam. Balik ke tengah lebih cepat. */
const STEER_RATE_IN = 1.8;
const STEER_RATE_OUT = 4.5;
const KERB_WIDTH_M = 1.3;
const KERB_GRIP = 0.82;
/** Grip relatif per kompon ban (aspal kering). */
const COMPOUND_GRIP: Record<TyreCompound, number> = { S: 1.06, M: 1.0, H: 0.95, I: 0.9, W: 0.85 };
/** Ban di luar jendela suhu kehilangan grip (dingin/overheat). */
const TYRE_TEMP_IDEAL_C = 95;
const TYRE_TEMP_GRIP_LOSS_PER_C = 0.006;
const TYRE_TEMP_MAX_LOSS = 0.15;

export type TrackSurface = 'asphalt' | 'kerb' | 'grass';

const AI_LOOKAHEAD_M = [0, 40, 90, 150];

const PACE_FACTOR: Record<PaceMode, { speed: number; wear: number; fuel: number; temp: number }> = {
  save: { speed: 0.96, wear: 0.72, fuel: 0.78, temp: -2.0 },
  balanced: { speed: 1.0, wear: 1.0, fuel: 1.0, temp: 0.2 },
  push: { speed: 1.038, wear: 1.42, fuel: 1.28, temp: 3.0 },
};

const BASE_LAP_PROGRESS_PER_SEC = 0.022;
const PIT_ENTRY_T = 0.87;
/** Titik berhenti baku (tanpa geometri) dan patokan `pitT` yang dikirim ke pemain lain. */
export const PIT_BOX_STOP_T = 0.52;
/** Waktu diam di pit box; rata-rata F1 modern ~2,4-2,6 s (rekor 1,80 s McLaren, Qatar 2023). Dipakai juga animasi kru pit. */
export const PIT_STOP_DURATION_SEC = 2.6;
/** Integritas (%) pada atau di bawah ini = mobil wajib pit dan otomatis diarahkan masuk pit. */
const MUST_PIT_INTEGRITY_PCT = 55;
/** Trek setinggi ini (m) dianggap jembatan berpagar (pagar dibangun di TracksideBuildings dengan ambang yang sama). */
export const FENCE_MIN_ELEVATION_M = 2.0;
/** Di bawah tinggi ini mobil yang keluar tepi trek tidak "jatuh". Di atas tinggi dasar Monaco (0,75 m) supaya lintasan datarnya tetap punya run-off. */
const FALL_MIN_ELEVATION_M = 1.0;
/** Lebar kerb di luar tepi aspal (pita kerb = lebar trek + 2,6 m). */
const ROAD_EDGE_EXTRA_M = 1.3;
/** Pusat mobil paling jauh dari tepi aspal saat menempel pagar jembatan (pagar di +1,4 m, setengah lebar mobil ~1 m). */
const FENCE_INNER_M = 0.2;
/** Laju menyamping yang dipantulkan pagar, dan kecepatan yang hilang per m/s benturan. */
const FENCE_BOUNCE = 0.3;
const FENCE_SCRUB_KMH_PER_MS = 4;
const FENCE_DAMAGE_PER_MS = 0.012;
const FALL_GRAVITY = 24;
/** Kerusakan per meter jatuh, maksimum FALL_MAX_DAMAGE (jatuh saja tidak sampai mewajibkan pit pada mobil yang masih mulus). */
const FALL_DAMAGE_PER_M = 0.15;
const FALL_MAX_DAMAGE = 0.5;
/** Mobil yang jatuh dievakuasi marshal kembali ke tepi trek setelah jeda ini. */
const FALL_RECOVER_SEC = 1.5;
const PIT_MAX_HOLD_SEC = 3;
const PIT_LIMIT_KMH = 80;
/** Perlambatan (m/s²) & kecepatan merayap saat masuk teluk pit. */
const PIT_BRAKE_MS2 = 14;
const PIT_CRAWL_KMH = 12;
/** Mobil dari belakang dalam jarak ini (m) di jalan pit menahan pelepasan dari teluk. */
const PIT_RELEASE_GAP_M = 20;
/** Jarak minimum (m) lajur mobil AI dari tepi aspal. */
const AI_LANE_MARGIN_M = 1.5;
// shortcut: porsi pit lane tetap untuk titik tunggu pemain (ujung lurus pit sebelum menyatu), hitung dari geometri bila bentuk pit lane berubah
const PIT_EXIT_HOLD_T = 0.8;

/**
 * Mesin simulasi balap F1 murni (terpisah dari Three.js dan DOM).
 * Menangani 20 pembalap, degradasi ban, BBM, ERS, AI, dan pit stop adaptif.
 */
export class RaceSimulation {
  public drivers: DriverState[] = [];
  public speedMultiplier = 1;
  public isRemoteControlled = false;
  public totalLaps = DEFAULT_TOTAL_LAPS;
  public circuitLengthMeters = 5793;
  public worldTrackLengthMeters = 0;
  public trackHalfWidth = 6.0;
  /** Posisi lap (0..1) pintu masuk & keluar pit lane; diisi SceneManager dari geometri pit lane tiap sirkuit. */
  public pitEntryT = PIT_ENTRY_T;
  public pitExitT = 0.085;
  /** Panjang pit lane dalam meter simulasi; 0 = pakai laju lama berbasis porsi. */
  public pitLaneLengthMeters = 0;
  /** Offset lateral ujung pit lane terhadap garis tengah trek di pitExitT; diisi SceneManager. */
  public pitExitLaneOffset = 0;
  /** Titik berhenti (pitT) di teluk tiap tim; diisi SceneManager. Kosong = titik baku. */
  public pitBoxTs: number[] = [];
  /** Jarak antre (porsi pit lane) mobil kedua satu tim di belakang teluk. */
  public pitQueueT = 0.03;
  public trackTempC = 32.0;
  public waterPct = 0;
  public rainActive = false;
  public safetyCarActive = false;
  public safetyCarT = 0.05;
  public racePhase: RacePhase = 'countdown';
  public startLights = 0;
  public lightsOutTimer = 0;
  private countdownTimer = 0;
  private countdownDurationSec = 3.1;

  public startIntroCountdown(durationSec = 10): void {
    this.reset();
    this.countdownDurationSec = Math.max(3.1, durationSec);
    this.countdownTimer = 0;
    this.startLights = 0;
    this.racePhase = 'countdown';
  }
  public manualDriveEnabled = true;
  public manualDriverId: number | null = 1;
  public gearboxMode: 'auto' | 'manual' = 'auto';
  public manualGear = 1;
  private trackCurvatures: number[] = [];
  /** Tinggi garis tengah trek (m) per sampel lap; diisi SceneManager. Kosong = trek datar (tes). */
  private trackElevations: number[] = [];
  private smoothSteer = 0;
  /** Permukaan di bawah mobil manual & rasio pemakaian grip (0..>1), untuk audio/HUD. */
  public manualSurface: TrackSurface = 'asphalt';
  public manualGripUsage = 0;

  public surfaceAt(laneOffset: number): TrackSurface {
    const off = Math.abs(laneOffset);
    if (off <= this.trackHalfWidth - 0.8) return 'asphalt';
    return off <= this.trackHalfWidth + KERB_WIDTH_M ? 'kerb' : 'grass';
  }

  /** Faktor grip ban: kompon × suhu × keausan. */
  public static tyreGrip(compound: TyreCompound, tyreTempC: number, wearPenalty: number): number {
    const tempLoss = Math.min(TYRE_TEMP_MAX_LOSS, Math.abs(tyreTempC - TYRE_TEMP_IDEAL_C) * TYRE_TEMP_GRIP_LOSS_PER_C);
    return COMPOUND_GRIP[compound] * (1 - tempLoss) * wearPenalty;
  }

  public setTrackCurvature(curvatures: number[]): void {
    this.trackCurvatures = curvatures;
  }

  public setTrackElevation(heights: number[]): void {
    this.trackElevations = heights;
  }

  /** Tinggi trek (m) di posisi lap `t`; 0 bila data elevasi belum ada. */
  public elevationAt(t: number): number {
    return RaceSimulation.sampleLoop(this.trackElevations, t);
  }

  /** Interpolasi linear sampel melingkar (lap tertutup) di posisi `t` 0..1. */
  private static sampleLoop(samples: number[], t: number): number {
    const n = samples.length;
    if (n === 0) return 0;
    const x = (((t % 1) + 1) % 1) * n;
    const i = Math.floor(x) % n;
    const f = x - Math.floor(x);
    return samples[i] * (1 - f) + samples[(i + 1) % n] * f;
  }

  /** Integritas mobil 0..100 (bodi lecet + roda lepas); sama dengan cincin integritas di HUD. */
  public static integrityPct(d: Pick<DriverState, 'bodyDamage' | 'detachedWheel'>): number {
    const pct = (1 - d.bodyDamage * 0.7 - (d.detachedWheel !== 'none' ? 0.35 : 0)) * 100;
    return Math.max(0, Math.min(100, Math.round(pct)));
  }

  /** Rusak berat atau roda lepas: mobil wajib pit dan diarahkan masuk pit otomatis. */
  public static mustPit(d: Pick<DriverState, 'bodyDamage' | 'detachedWheel'>): boolean {
    return d.detachedWheel !== 'none' || RaceSimulation.integrityPct(d) <= MUST_PIT_INTEGRITY_PCT;
  }

  /** Jumlah lap balapan (dibatasi 1..MAX_TOTAL_LAPS); dipanggil dari menu, lobi host, atau room online. */
  public setTotalLaps(laps: number): number {
    const n = Math.round(Number(laps));
    this.totalLaps = Number.isFinite(n) ? Math.max(1, Math.min(MAX_TOTAL_LAPS, n)) : DEFAULT_TOTAL_LAPS;
    return this.totalLaps;
  }

  private effectiveTrackLength(): number {
    return this.worldTrackLengthMeters > 0 ? this.worldTrackLengthMeters : this.circuitLengthMeters;
  }

  /** Kelengkungan trek (1/m) di posisi lap `t`, interpolasi linear; positif = belok kiri. */
  public curvatureAt(t: number): number {
    return RaceSimulation.sampleLoop(this.trackCurvatures, t) / this.effectiveTrackLength();
  }

  /** Kecepatan aman (km/h) di tikungan terketat dalam jarak pandang AI. */
  private cornerSpeedKmh(t: number, gripFactor: number): number {
    const len = this.effectiveTrackLength();
    let k = 0;
    for (const m of AI_LOOKAHEAD_M) k = Math.max(k, Math.abs(this.curvatureAt(t + m / len)));
    if (k <= 1e-6) return Infinity;
    // a = v²k = g(μ + v²/A)·f  =>  v² = gμf / (k - gf/A)
    const denom = k - (G * gripFactor) / AERO_V2_PER_G;
    if (denom <= 0) return Infinity;
    return Math.sqrt((G * MECH_GRIP_G * gripFactor) / denom) * 3.6;
  }

  /** Grip total (m/s²) per permukaan. */
  public static surfaceGripAccel(surface: TrackSurface, speedMs: number, tyreFactor: number): number {
    if (surface === 'grass') return RaceSimulation.gripAccel(speedMs, tyreFactor) * GRASS_GRIP_RATIO;
    return RaceSimulation.gripAccel(speedMs, tyreFactor * (surface === 'kerb' ? KERB_GRIP : 1));
  }

  /** Batas percepatan lateral (m/s²): grip mekanis + downforce yang naik dengan v². */
  public static gripAccel(speedMs: number, gripFactor: number): number {
    return G * (MECH_GRIP_G + (speedMs * speedMs) / AERO_V2_PER_G) * gripFactor;
  }

  public assignOnlineGridSlot(driverId: number, slotOffset: number): void {
    const d = this.drivers.find((x) => x.id === driverId);
    if (!d) return;
    const gridIndex = 18 - (Math.abs(slotOffset) % 8);
    const gridSpacingT = 16 / this.circuitLengthMeters;
    const startT = (0.996 - gridIndex * gridSpacingT + 1) % 1;
    // Mobil AI yang menempati kotak grid ini pindah ke kotak lama pemain agar tidak bertumpuk
    const occupant = this.drivers.find(
      (o) => o.id !== d.id && !o.isRemotePeer && Math.abs(((o.trackT - startT + 1.5) % 1) - 0.5) < gridSpacingT / 2
    );
    if (occupant) {
      occupant.trackT = d.trackT;
      occupant.targetTrackT = d.trackT;
      occupant.totalProgress = d.totalProgress;
      occupant.laneOffset = d.laneOffset;
    }
    d.trackT = startT;
    d.targetTrackT = startT;
    d.totalProgress = startT - 1;
    d.laneOffset = (gridIndex % 2 === 0 ? -1 : 1) * 4.2;
    d.speedKmh = 0;
    d.lateralVelocity = 0;
    d.spinAngle = 0;
    d.spinVelocity = 0;
    d.headingOffset = 0;
    d.bodyDamage = 0;
    d.detachedWheel = 'none';
    d.damagePullDir = 0;
    d.airHeight = 0;
    d.airVelocity = 0;
    d.rollAngle = 0;
    d.rollVelocity = 0;
    d.pitchAngle = 0;
    d.pitchVelocity = 0;
    d.fallDrop = 0;
    d.fallVelocity = 0;
    d.fallTimer = 0;
    this.crashCooldown.delete(d.id);
  }

  /** Samakan hitung mundur ke waktu yang sudah berlalu sejak host memulai (detik), untuk start serentak online. */
  public alignCountdown(elapsedSec: number): void {
    if (this.racePhase !== 'countdown' || !Number.isFinite(elapsedSec)) return;
    const target = Math.max(0, Math.min(this.countdownDurationSec, elapsedSec));
    if (Math.abs(target - this.countdownTimer) > 0.08) this.countdownTimer = target;
  }

  /** Porsi lap per detik pada kecepatan tertentu (untuk proyeksi posisi pemain online). */
  public progressPerSec(speedKmh: number): number {
    return speedKmh / 3.6 / this.effectiveTrackLength();
  }

  public shiftGear(delta: 1 | -1): number {
    this.manualGear = Math.max(1, Math.min(8, this.manualGear + delta));
    return this.manualGear;
  }
  public manualSteer = 0;
  public manualThrottle = 0;
  public manualBrake = 0;
  public radio: RadioMessage = {
    speaker: 'Marino · Race Engineer',
    lap: 1,
    text: 'Radio check. Track is dry and clear. Keep it tidy into Turn 1.',
  };

  private onRadioChange?: (msg: RadioMessage) => void;
  private onTyreChange?: (driverId: number, compound: TyreCompound) => void;
  private onCollision?: (driverId: number) => void;
  private readonly crashCooldown = new Map<number, number>();

  constructor(
    onRadioChange?: (msg: RadioMessage) => void,
    onTyreChange?: (driverId: number, compound: TyreCompound) => void,
    onCollision?: (driverId: number) => void
  ) {
    this.onRadioChange = onRadioChange;
    this.onTyreChange = onTyreChange;
    this.onCollision = onCollision;
    this.reset();
  }

  public reset(): void {
    this.drivers = [];
    this.racePhase = 'countdown';
    this.startLights = 0;
    this.countdownTimer = 0;
    this.lightsOutTimer = 0;
    this.crashCooldown.clear();
    const defaultCompounds: TyreCompound[] = ['M', 'S', 'M', 'H', 'M'];

    for (let i = 0; i < 20; i++) {
      const teamIdx = Math.floor(i / 2);
      const slot = i % 2;
      const team = F1_TEAMS[teamIdx];
      const code = team.drivers[slot];
      const isPlayer = teamIdx === 0;
      const startCompound: TyreCompound = isPlayer ? 'M' : defaultCompounds[i % defaultCompounds.length];

      // Tempatkan 20 mobil di kotak grid start (jarak 8m antar slot)
      const gridIndex = isPlayer ? 18 + slot : i < 2 ? 16 + slot : i - 2;
      const gridSpacingT = 16 / this.circuitLengthMeters;
      const startT = (0.996 - gridIndex * gridSpacingT + 1) % 1;

      this.drivers.push({
        id: i + 1,
        carNumber: isPlayer ? (slot === 0 ? 14 : 27) : 10 + i,
        code,
        fullName: DRIVER_NAMES[code] ?? code,
        teamId: team.id,
        teamIndex: teamIdx,
        isPlayer,
        lap: 1,
        trackT: startT,
        targetTrackT: startT,
        totalProgress: startT - 1,
        speedKmh: 0,
        tyreCompound: startCompound,
        tyreLife: 100,
        tyreTemp: 84,
        fuelKg: 50.0,
        ersBattery: 82,
        pace: 'balanced',
        ersMode: 'auto',
        pitState: 'track',
        pitT: 0,
        targetPitT: 0,
        pitTimer: 0,
        boxRequested: false,
        nextTyre: 'H',
        laneOffset: (gridIndex % 2 === 0 ? -1 : 1) * 4.2,
        lateralVelocity: 0,
        spinAngle: 0,
        spinVelocity: 0,
        headingOffset: 0,
        bodyDamage: 0,
        detachedWheel: 'none',
        damagePullDir: 0,
        airHeight: 0,
        airVelocity: 0,
        rollAngle: 0,
        rollVelocity: 0,
        pitchAngle: 0,
        pitchVelocity: 0,
        fallDrop: 0,
        fallVelocity: 0,
        fallTimer: 0,
      });
    }
  }

  public setPlayerTeam(teamIndex: number): void {
    for (const d of this.drivers) {
      d.isPlayer = d.teamIndex === teamIndex;
    }
  }

  public setManualInput(driverId: number, steer: number, throttle: number, brake: number): void {
    this.manualDriverId = driverId;
    this.manualSteer = Math.max(-1, Math.min(1, steer));
    this.manualThrottle = Math.max(0, Math.min(1, throttle));
    this.manualBrake = Math.max(0, Math.min(1, brake));
  }

  public setDriverPace(driverId: number, pace: PaceMode): void {
    const d = this.drivers.find((x) => x.id === driverId);
    if (d) d.pace = pace;
  }

  public setDriverErs(driverId: number, ersMode: ErsMode): void {
    const d = this.drivers.find((x) => x.id === driverId);
    if (d) d.ersMode = ersMode;
  }

  public setDriverNextTyre(driverId: number, compound: TyreCompound): void {
    const d = this.drivers.find((x) => x.id === driverId);
    if (d) d.nextTyre = compound;
  }

  public toggleRain(): boolean {
    this.rainActive = !this.rainActive;
    const lap = this.getLeaderLap();
    this.emitRadio(
      lap,
      this.rainActive
        ? 'Rain incoming! Track getting slippery, consider Intermediate or Wet tyres.'
        : 'Rain stopped, track drying out. Slick crossover approaching.'
    );
    return this.rainActive;
  }

  public toggleSafetyCar(): boolean {
    this.safetyCarActive = !this.safetyCarActive;
    const lap = this.getLeaderLap();
    if (this.safetyCarActive) {
      const leader = this.getStandings()[0];
      this.safetyCarT = ((leader?.trackT ?? 0) + 0.035) % 1;
      this.emitRadio(lap, 'Safety Car deployed! Pace reduced, good window for a cheap pit stop.');
    } else {
      this.emitRadio(lap, 'Safety Car in this lap. Get ready for green flag!');
    }
    return this.safetyCarActive;
  }

  public toggleBoxRequest(driverId: number): boolean {
    const d = this.drivers.find((x) => x.id === driverId);
    if (!d || d.pitState !== 'track') return false;
    // Pit wajib (rusak berat) tidak bisa dibatalkan
    if (d.boxRequested && RaceSimulation.mustPit(d)) return true;
    d.boxRequested = !d.boxRequested;
    if (d.boxRequested) {
      this.emitRadio(d.lap, `${d.code} pit this lap for ${d.nextTyre} tyres. Pit window open.`);
    }
    return d.boxRequested;
  }

  public step(rawDt: number): void {
    if (this.isRemoteControlled) {
      const alpha = Math.min(1, Math.max(0.01, rawDt) * 12);
      for (const d of this.drivers) {
        if (d.pitState !== 'track') {
          d.pitT += (d.targetPitT - d.pitT) * alpha;
        } else {
          let diff = d.targetTrackT - d.trackT;
          if (diff < -0.5) diff += 1;
          if (diff > 0.5) diff -= 1;
          d.trackT = (d.trackT + diff * alpha + 1) % 1;
        }
      }
      return;
    }
    // Balapan online berjalan real-time: jeda & percepat waktu hanya untuk balapan lokal
    const online = this.drivers.some((d) => d.isRemotePeer);
    const speedMult = online ? 1 : this.speedMultiplier;
    if (speedMult <= 0) return;

    if (this.racePhase === 'countdown') {
      this.countdownTimer += Math.min(rawDt, 0.05);
      const remaining = this.countdownDurationSec - this.countdownTimer;
      if (remaining > 0) {
        if (this.countdownDurationSec > 5.5) {
          this.startLights = remaining <= 5 ? Math.min(5, Math.floor(5 - remaining) + 1) : 0;
        } else {
          this.startLights = Math.min(5, Math.floor(this.countdownTimer / 0.55) + 1);
        }
      } else {
        this.startLights = 0;
        this.racePhase = 'racing';
        this.lightsOutTimer = 1.4;
        this.emitRadio(1, 'LIGHTS OUT AND AWAY WE GO! Hold W, R2 or THROTTLE to accelerate!');
      }
      return;
    }

    if (this.lightsOutTimer > 0) {
      this.lightsOutTimer = Math.max(0, this.lightsOutTimer - rawDt);
    }
    if (this.racePhase === 'finished') return;

    // Frame lambat dipecah jadi sub-langkah (bukan dipotong) agar waktu simulasi = waktu nyata di HP lambat
    const simDt = Math.min(rawDt, 0.25) * speedMult;
    const subSteps = Math.max(speedMult >= 16 ? 4 : 1, Math.ceil(simDt / 0.05));
    const dt = simDt / subSteps;

    for (let s = 0; s < subSteps; s++) {
      // Update kondisi air di trek secara bertahap
      if (this.rainActive) {
        this.waterPct = Math.min(85, this.waterPct + 1.8 * dt);
        this.trackTempC = Math.max(21.0, this.trackTempC - 0.12 * dt);
      } else {
        this.waterPct = Math.max(0, this.waterPct - 1.4 * dt);
        this.trackTempC = Math.min(32.0, this.trackTempC + 0.08 * dt);
      }
      if (this.safetyCarActive) {
        this.safetyCarT = (this.safetyCarT + BASE_LAP_PROGRESS_PER_SEC * 0.58 * dt) % 1;
      }

      for (const d of this.drivers) {
        this.updateDriver(d, dt);
      }
      this.checkCollisions(dt);
    }
  }

  private checkCollisions(dt: number): void {
    for (const [id, rem] of this.crashCooldown) {
      if (rem <= dt) this.crashCooldown.delete(id);
      else this.crashCooldown.set(id, rem - dt);
    }

    for (let i = 0; i < this.drivers.length; i++) {
      const a = this.drivers[i];
      // Mobil yang jatuh di bawah jembatan tidak bisa bersenggolan dengan mobil di atasnya
      if (a.pitState !== 'track' || this.crashCooldown.has(a.id) || a.fallDrop > 0) continue;

      for (let j = i + 1; j < this.drivers.length; j++) {
        const b = this.drivers[j];
        if (b.pitState !== 'track' || this.crashCooldown.has(b.id) || b.fallDrop > 0) continue;

        let dtTrack = Math.abs(a.trackT - b.trackT);
        if (dtTrack > 0.5) dtTrack = 1 - dtTrack;
        const distMeters = dtTrack * this.circuitLengthMeters;
        const lateral = Math.abs(a.laneOffset - b.laneOffset);

        if (distMeters < 5.8 && lateral < 2.2) {
          // Mobil pemain online lain dikendalikan perangkatnya sendiri: efek tabrakan hanya untuk mobil lokal
          const remoteA = a.isRemotePeer ? { ...a } : null;
          const remoteB = b.isRemotePeer ? { ...b } : null;
          this.crashCooldown.set(a.id, 0.7);
          this.crashCooldown.set(b.id, 0.7);

          const relSpeed = Math.abs(a.speedKmh - b.speedKmh);
          const pushDir = a.laneOffset >= b.laneOffset ? 1 : -1;
          const latImpulse = Math.min(11, 4.2 + relSpeed * 0.045);
          const spinImpulse = Math.min(5.5, 1.8 + relSpeed * 0.028);

          if (lateral < 1.4) {
            // Rear-end collision: transfer momentum longitudinal halus
            const aAhead = a.totalProgress >= b.totalProgress;
            const front = aAhead ? a : b;
            const rear = aAhead ? b : a;
            front.speedKmh = Math.min(345, front.speedKmh + Math.max(8, relSpeed * 0.35));
            rear.speedKmh = Math.max(35, rear.speedKmh - Math.max(25, relSpeed * 0.65));
          } else {
            // Side-by-side contact: drop kecepatan proporsional
            const scrub = Math.min(45, 12 + relSpeed * 0.25);
            a.speedKmh = Math.max(45, a.speedKmh - scrub);
            b.speedKmh = Math.max(45, b.speedKmh - scrub);
          }

          // Pantulan lateral & spin/fishtail berbasis kecepatan (bukan teleport kaku)
          a.lateralVelocity += pushDir * latImpulse;
          b.lateralVelocity -= pushDir * latImpulse;
          a.spinVelocity += pushDir * spinImpulse;
          b.spinVelocity -= pushDir * spinImpulse;

          // Kerusakan bodi (lecet) & potensi ban lepas saat benturan roda/samping keras
          const severity = Math.min(0.45, 0.12 + relSpeed / 220);
          a.bodyDamage = Math.min(1, a.bodyDamage + severity);
          b.bodyDamage = Math.min(1, b.bodyDamage + severity);

          if (lateral >= 1.2) {
            if (a.detachedWheel === 'none' && (relSpeed > 40 || a.bodyDamage > 0.55)) {
              a.detachedWheel = pushDir > 0 ? 'fl' : 'fr';
              a.damagePullDir = pushDir > 0 ? -1 : 1;
              if (a.isPlayer) {
                this.emitRadio(a.lap, `WHEEL DETACHED! ${a.code} lost a front wheel, pit for repairs!`);
              }
            }
            if (b.detachedWheel === 'none' && (relSpeed > 40 || b.bodyDamage > 0.55)) {
              b.detachedWheel = pushDir > 0 ? 'fr' : 'fl';
              b.damagePullDir = pushDir > 0 ? 1 : -1;
              if (b.isPlayer) {
                this.emitRadio(b.lap, `WHEEL DETACHED! ${b.code} lost a front wheel, pit for repairs!`);
              }
            }
          }

          // Efek tertabrak hebat / terpelanting saat tabrakan kecepatan tinggi (mis. rear-end >= 75 km/h)
          if (relSpeed >= 75) {
            const launch = Math.min(14, 6.5 + (relSpeed - 75) * 0.06);
            const victim = a.totalProgress >= b.totalProgress ? a : b;
            const other = victim === a ? b : a;
            victim.airVelocity = launch;
            victim.rollVelocity += pushDir * (7.5 + relSpeed * 0.04);
            victim.pitchVelocity += -4.5;
            victim.lateralVelocity += pushDir * 8.0;
            victim.spinVelocity += pushDir * 4.5;

            other.airVelocity = Math.max(other.airVelocity, launch * 0.38);
            other.pitchVelocity += 2.2;
            if (victim.isPlayer || other.isPlayer) {
              const p = victim.isPlayer ? victim : other;
              this.emitRadio(p.lap, `HEAVY CRASH! ${p.code} launched into the air!`);
            }
          }

          if (remoteA) Object.assign(a, remoteA);
          if (remoteB) Object.assign(b, remoteB);
          this.onCollision?.(a.id);
          this.onCollision?.(b.id);
          if (a.isPlayer || b.isPlayer) {
            const p = a.isPlayer ? a : b;
            this.emitRadio(p.lap, `CRASH CONTACT! ${p.code} collided on track!`);
          }
          break;
        }
      }
    }
  }

  private updateDriver(d: DriverState, dt: number): void {
    if (d.lap > this.totalLaps) return;

    // Pemain lain dalam room online (serverless /lobby/sync) — interpolasi halus
    if (d.isRemotePeer) {
      if (d.pitState !== 'track') {
        if (d.pitState === 'pit_box') d.pitTimer -= dt;
        else {
          const limitT = d.pitState === 'pit_in' ? this.pitBoxT(d) : 1;
          d.targetPitT = Math.min(limitT, d.targetPitT + this.pitProgressPerSec(d.speedKmh) * dt);
        }
        d.pitT += (d.targetPitT - d.pitT) * Math.min(1, dt * 6.5);
        return;
      }
      // Target ikut maju sesuai kecepatan peer di antara paket sync (tidak tertinggal ~250 ms + jaringan)
      const step = this.progressPerSec(d.speedKmh) * dt;
      d.targetTrackT = (d.targetTrackT + step) % 1;
      d.totalProgress += step;
      let deltaT = d.targetTrackT - d.trackT;
      if (deltaT > 0.5) deltaT -= 1;
      if (deltaT < -0.5) deltaT += 1;
      // Selisih besar (>60 m, mis. habis pit / lag panjang) langsung disamakan
      const snap = Math.abs(deltaT) * this.effectiveTrackLength() > 60;
      d.trackT = snap ? d.targetTrackT : (d.trackT + step + deltaT * Math.min(1, dt * 6.5) + 1) % 1;
      if (d.targetLaneOffset !== undefined) {
        d.laneOffset += (d.targetLaneOffset - d.laneOffset) * Math.min(1, dt * 6.5);
      }
      return;
    }

    // AI strategi sederhana untuk 18 mobil non-pemain
    if (!d.isPlayer && d.pitState === 'track' && !d.boxRequested && d.tyreLife < 26 && d.lap < this.totalLaps - 3) {
      d.boxRequested = true;
      d.nextTyre = d.tyreCompound === 'S' ? 'M' : 'H';
    }

    // Rusak berat: mobil otomatis diarahkan masuk pit (pemain tidak perlu menekan tombol pit atau mematikan Manual)
    if (d.pitState === 'track' && !d.boxRequested && RaceSimulation.mustPit(d)) {
      d.boxRequested = true;
      if (d.isPlayer) {
        this.emitRadio(d.lap, `${d.code} heavy damage. Pit this lap, the car will steer into the pits on its own.`);
      }
    }

    if (d.pitState !== 'track') {
      this.updatePitSequence(d, dt);
      return;
    }

    const paceCfg = PACE_FACTOR[d.pace];
    const compoundFactor = COMPOUND_SPEED_FACTOR[d.tyreCompound];
    const wearPenalty = d.tyreLife < 20 ? 0.91 : 1.0 - (100 - d.tyreLife) * 0.0005;
    const isWetTyre = d.tyreCompound === 'I' || d.tyreCompound === 'W';
    const weatherPenalty =
      this.waterPct > 28 && !isWetTyre ? 0.84 : this.waterPct < 10 && isWetTyre ? 0.91 : 1.0;
    const scFactor = this.safetyCarActive ? 0.58 : 1.0;

    let ersBoost = 1.0;
    if (d.ersMode === 'overtake' && d.ersBattery > 5) {
      ersBoost = 1.035;
      d.ersBattery = Math.max(0, d.ersBattery - 3.2 * dt);
    } else if (d.ersMode === 'harvest') {
      ersBoost = 0.975;
      d.ersBattery = Math.min(100, d.ersBattery + 2.8 * dt);
    } else {
      d.ersBattery = Math.min(100, Math.max(15, d.ersBattery + (Math.sin(d.trackT * 12) * 0.6) * dt));
    }

    const damageFactor = (1 - d.bodyDamage * 0.25) * (d.detachedWheel !== 'none' ? 0.52 : 1.0);
    const aiVariation = d.isPlayer ? 1.0 : 0.985 + ((d.id % 7) * 0.004);
    const targetAiSpeed = 298 * paceCfg.speed * compoundFactor * wearPenalty * weatherPenalty * scFactor * ersBoost * damageFactor * aiVariation;
    let speedKmh = d.speedKmh;

    const isManualCar = this.manualDriveEnabled && this.manualDriverId === d.id;
    if (isManualCar) {
      // Efek kerusakan: mobil menarik ke sisi roda yang lepas/lecet + getaran setir
      if ((d.detachedWheel !== 'none' || d.bodyDamage > 0.25) && speedKmh > 15) {
        const pullStrength = d.detachedWheel !== 'none' ? 3.2 : 0.9;
        d.laneOffset += d.damagePullDir * pullStrength * (speedKmh / 140) * dt;
        if (d.detachedWheel !== 'none') {
          d.spinVelocity += Math.sin(performance.now() * 0.022) * 0.9 * dt;
        }
      }
      // Belok seperti mobil asli (bukan geser menyamping): diam = tidak geser, bergerak = hidung berputar & melengkung
      const steerDelta = this.manualSteer - this.smoothSteer;
      const towardCenter = Math.abs(this.manualSteer) < Math.abs(this.smoothSteer) || Math.sign(this.manualSteer) !== Math.sign(this.smoothSteer);
      const maxStep = (towardCenter ? STEER_RATE_OUT : STEER_RATE_IN) * dt;
      this.smoothSteer += Math.max(-maxStep, Math.min(maxStep, steerDelta));
      // Grip permukaan: aspal/kerb dapat downforce, rumput hanya gesek rendah
      const surface = this.surfaceAt(d.laneOffset);
      this.manualSurface = surface;
      const tyreFactor = RaceSimulation.tyreGrip(d.tyreCompound, d.tyreTemp, wearPenalty) * weatherPenalty;
      const grip = RaceSimulation.surfaceGripAccel(surface, speedKmh / 3.6, tyreFactor);
      let lateralUsed = 0;
      if (speedKmh >= 3) {
        // Handling berbasis grip: setir meminta percepatan lateral, ban hanya sanggup sebatas grip.
        // Tikungan mendorong mobil ke luar (v²·κ); pemain wajib menyetir & mengerem agar tetap di jalur.
        const v = speedKmh / 3.6;
        const steerAccel = this.smoothSteer * grip;
        const cornerAccel = v * v * this.curvatureAt(d.trackT);
        const slip = Math.abs(cornerAccel) > grip;
        lateralUsed = Math.min(grip, Math.max(Math.abs(cornerAccel), Math.abs(steerAccel)));
        // Rem keras ikut memakai grip (lingkaran gesek sederhana)
        this.manualGripUsage = Math.hypot(Math.max(Math.abs(cornerAccel), Math.abs(steerAccel)), this.manualBrake * grip * 0.6) / grip;
        // Ban hanya mendorong sebesar yang diminta setir (maks = grip). Di luar batas grip, ban melewati
        // puncak slip angle dan cengkeramannya turun (understeer): mobil melebar sebesar v²κ − gaya ban.
        // Dulu ban tetap menarik penuh ke dalam meski setir lurus, jadi mobil seolah menikung sendiri.
        const tyreAccel = slip ? steerAccel * SATURATED_GRIP_KEEP : steerAccel;
        const netAccel = tyreAccel + cornerAccel * (1 - CORNER_ASSIST);
        d.lateralVelocity += netAccel * dt;
        const maxLat = v * MAX_SLIP_RATIO;
        d.lateralVelocity = Math.max(-maxLat, Math.min(maxLat, d.lateralVelocity));
        const speedRamp = Math.min(1, speedKmh / 50);
        d.headingOffset = -Math.atan2(d.lateralVelocity, v) - this.smoothSteer * 0.08 * speedRamp;
        // Ban yang slip menggerus kecepatan (scrub)
        if (slip) speedKmh = Math.max(0, speedKmh - SLIP_SCRUB_KMH_PER_S * dt);
      } else {
        d.headingOffset = 0;
        this.manualGripUsage = 0;
      }

      // Lingkaran gesek: grip yang tersisa setelah menikung membatasi rem & traksi (rumput = rem panjang, ban spin)
      const longGripKmhPerS = Math.sqrt(Math.max(0, grip * grip - lateralUsed * lateralUsed)) * 3.6;
      if (this.manualBrake > 0) {
        const brakeDecel = Math.min(BRAKE_MAX_KMH_PER_S * this.manualBrake, Math.max(longGripKmhPerS, 8));
        speedKmh = Math.max(0, speedKmh - brakeDecel * dt);
      } else if (this.manualThrottle > 0) {
        const gearCaps = [0, 78, 124, 168, 208, 246, 280, 310, 345];
        const baseMax = this.gearboxMode === 'manual' ? gearCaps[this.manualGear] : 340;
        const maxManualSpeed = baseMax * weatherPenalty * scFactor * damageFactor;
        const accelKmhPerSec = Math.min(Math.max(22, 68 * (1 - speedKmh / 390)), Math.max(longGripKmhPerS, 6));
        speedKmh = Math.min(maxManualSpeed, speedKmh + accelKmhPerSec * this.manualThrottle * dt);
      } else {
        // Default tanpa throttle: perlambatan natural (drag + engine braking)
        speedKmh = Math.max(0, speedKmh - 48 * dt);
      }

      // Area pinggir trek / rumput: tanpa efek tabrakan dinding, batas lebar lembut
      const grassLimit = this.trackHalfWidth + 6.5;
      if (Math.abs(d.laneOffset) > grassLimit) {
        d.laneOffset = Math.sign(d.laneOffset) * grassLimit;
      }
      // Rumput menghambat laju secara alami (tanpa batas kecepatan kaku)
      if (this.surfaceAt(d.laneOffset) === 'grass') {
        speedKmh = Math.max(0, speedKmh - speedKmh * GRASS_DRAG_PER_S * dt);
      }
    } else {
      // AI mengerem sebelum tikungan: kecepatan target dibatasi kecepatan tikung di depan
      const aiTarget = Math.min(targetAiSpeed, this.cornerSpeedKmh(d.trackT, wearPenalty * weatherPenalty));
      speedKmh = speedKmh + (aiTarget - speedKmh) * Math.min(1, dt * 3.5);
      // Mobil yang baru diambil alih dari pemain: luruskan hidung & kembali ke aspal
      d.headingOffset *= Math.exp(-4 * dt);
      const aiLaneLimit = Math.max(0, this.trackHalfWidth - AI_LANE_MARGIN_M);
      if (Math.abs(d.laneOffset) > aiLaneLimit && d.fallDrop === 0) {
        const excess = d.laneOffset - Math.sign(d.laneOffset) * aiLaneLimit;
        d.laneOffset -= excess * Math.min(1, dt * 1.5);
      }
    }

    // Integrasi pantulan lateral & yaw/fishtail (spring-return counter-steer)
    if (Math.abs(d.lateralVelocity) > 0.02) {
      d.laneOffset += d.lateralVelocity * dt;
      // Mobil manual tidak diluruskan otomatis: arah bertahan sampai pemain mengoreksi setir
      if (!isManualCar) d.lateralVelocity *= Math.exp(-5.2 * dt);
      if (Math.abs(d.lateralVelocity) < 0.02) d.lateralVelocity = 0;
    }
    if (Math.abs(d.spinAngle) > 0.002 || Math.abs(d.spinVelocity) > 0.002) {
      d.spinVelocity += (-d.spinAngle * 14 - d.spinVelocity * 4.8) * dt;
      d.spinAngle = Math.max(-1.15, Math.min(1.15, d.spinAngle + d.spinVelocity * dt));
      if (Math.abs(d.spinAngle) < 0.002 && Math.abs(d.spinVelocity) < 0.002) {
        d.spinAngle = 0;
        d.spinVelocity = 0;
      }
    }
    // Integrasi lompatan / terpelanting + roll & pitch flip
    if (d.airHeight > 0 || d.airVelocity > 0) {
      d.airVelocity -= 24 * dt;
      d.airHeight += d.airVelocity * dt;
      if (d.airHeight <= 0) {
        d.airHeight = 0;
        d.airVelocity = Math.abs(d.airVelocity) > 2.2 ? Math.abs(d.airVelocity) * 0.42 : 0;
      }
    }
    if (d.airHeight > 0.05) {
      d.rollAngle += d.rollVelocity * dt;
      d.pitchAngle += d.pitchVelocity * dt;
    } else if (
      Math.abs(d.rollAngle) > 0.01 ||
      Math.abs(d.rollVelocity) > 0.01 ||
      Math.abs(d.pitchAngle) > 0.01 ||
      Math.abs(d.pitchVelocity) > 0.01
    ) {
      d.rollVelocity += (-d.rollAngle * 16 - d.rollVelocity * 6) * dt;
      d.pitchVelocity += (-d.pitchAngle * 16 - d.pitchVelocity * 6) * dt;
      d.rollAngle += d.rollVelocity * dt;
      d.pitchAngle += d.pitchVelocity * dt;
      if (Math.abs(d.rollAngle) < 0.01 && Math.abs(d.rollVelocity) < 0.02) {
        d.rollAngle = 0;
        d.rollVelocity = 0;
      }
      if (Math.abs(d.pitchAngle) < 0.01 && Math.abs(d.pitchVelocity) < 0.02) {
        d.pitchAngle = 0;
        d.pitchVelocity = 0;
      }
    }
    speedKmh = this.applyTrackEdge(d, speedKmh, dt);

    const speedMs = speedKmh / 3.6;
    const effectiveLength = this.worldTrackLengthMeters > 0 ? this.worldTrackLengthMeters : this.circuitLengthMeters;
    const progressDelta = (speedMs / effectiveLength) * dt;

    const prevT = d.trackT;
    d.trackT = (d.trackT + progressDelta) % 1;
    d.totalProgress += progressDelta;

    if (d.trackT < prevT) this.crossFinishLine(d);

    // Simpan presisi penuh: pembulatan per frame menelan akselerasi kecil (mobil diam di rumput tak bisa jalan di 60 fps)
    d.speedKmh = speedKmh;
    d.tyreLife = Math.max(5, d.tyreLife - COMPOUND_WEAR_RATE[d.tyreCompound] * paceCfg.wear * 0.14 * dt);
    d.tyreTemp = Math.max(68, Math.min(115, d.tyreTemp + paceCfg.temp * 0.35 * dt));
    d.fuelKg = Math.max(0.5, d.fuelKg - 0.11 * paceCfg.fuel * dt);

    // Masuk pit lane jika box diminta dan melewati titik masuk pit
    if (d.boxRequested && prevT < this.pitEntryT && d.trackT >= this.pitEntryT) {
      d.pitState = 'pit_in';
      d.pitT = 0;
      d.boxRequested = false;
      d.speedKmh = 80;
    }
  }

  /**
   * Batas samping trek. Di jembatan berpagar (elevasi >= FENCE_MIN_ELEVATION_M) mobil memantul dari pagar.
   * Di tanjakan tanpa pagar, mobil yang melewati tepi kerb jatuh ke tanah, lalu dievakuasi ke tepi trek.
   * Mengembalikan kecepatan baru.
   */
  private applyTrackEdge(d: DriverState, speedKmh: number, dt: number): number {
    const elevation = this.elevationAt(d.trackT);
    const fenced = elevation >= FENCE_MIN_ELEVATION_M && d.fallDrop === 0;
    const outerLimit = this.trackHalfWidth + (fenced ? FENCE_INNER_M : 6.5);
    const sign = Math.sign(d.laneOffset) || 1;
    if (Math.abs(d.laneOffset) > outerLimit) {
      d.laneOffset = sign * outerLimit;
      if (d.lateralVelocity * sign > 0) {
        const impactMs = Math.abs(d.lateralVelocity);
        d.lateralVelocity = fenced ? -d.lateralVelocity * FENCE_BOUNCE : 0;
        if (fenced) {
          speedKmh = Math.max(0, speedKmh - impactMs * FENCE_SCRUB_KMH_PER_MS);
          d.bodyDamage = Math.min(1, d.bodyDamage + impactMs * FENCE_DAMAGE_PER_MS);
        }
      }
    }

    const falling = d.fallDrop > 0 || d.fallVelocity > 0;
    const pastEdge = Math.abs(d.laneOffset) > this.trackHalfWidth + ROAD_EDGE_EXTRA_M;
    if (!falling && !(pastEdge && elevation >= FALL_MIN_ELEVATION_M)) return speedKmh;

    // Turun sampai tanah (y 0,2 sama dengan dasar trek datar)
    const maxDrop = Math.max(0, elevation - 0.2);
    if (d.fallTimer <= 0 && d.fallDrop < maxDrop) {
      d.fallVelocity += FALL_GRAVITY * dt;
      d.fallDrop = Math.min(maxDrop, d.fallDrop + d.fallVelocity * dt);
      if (d.fallDrop < maxDrop) return speedKmh;
    }
    d.fallDrop = Math.min(d.fallDrop, maxDrop);
    if (d.fallTimer <= 0) {
      // Mendarat: benturan keras, mobil berhenti
      d.fallTimer = FALL_RECOVER_SEC;
      d.fallVelocity = 0;
      d.bodyDamage = Math.min(1, d.bodyDamage + Math.min(FALL_MAX_DAMAGE, d.fallDrop * FALL_DAMAGE_PER_M));
      if (d.isPlayer) this.emitRadio(d.lap, `${d.code} fell off the track! Marshals are putting the car back.`);
      return 0;
    }
    d.fallTimer -= dt;
    if (d.fallTimer > 0) return 0;
    // Evakuasi: kembali ke tepi trek dari sisi yang sama, diam
    d.fallTimer = 0;
    d.fallDrop = 0;
    d.laneOffset = sign * (this.trackHalfWidth - 2);
    d.lateralVelocity = 0;
    d.headingOffset = 0;
    return 0;
  }

  private updatePitSequence(d: DriverState, dt: number): void {
    if (d.pitState === 'pit_out') {
      // Keluar dari teluk ke jalan pit. Mobil pemain berhenti di pintu keluar sampai pemain tekan gas
      const isManualCar = this.manualDriveEnabled && this.manualDriverId === d.id;
      const go = !isManualCar || this.manualThrottle > 0 || d.pitT < PIT_EXIT_HOLD_T;
      d.speedKmh = go ? Math.min(PIT_LIMIT_KMH, d.speedKmh + 60 * dt) : Math.max(0, d.speedKmh - 120 * dt);
      d.pitT += this.pitProgressPerSec(d.speedKmh) * dt;
      if (d.pitT >= 1.0) this.exitPitLane(d);
      return;
    }

    if (d.pitState === 'pit_in') {
      const boxT = this.pitBoxT(d);
      const waiting = this.isTeamBayBusy(d);
      const stopT = waiting ? boxT - this.pitQueueT : boxT;
      // Mengerem menuju titik berhenti: v = sqrt(2·a·jarak), minimal kecepatan merayap supaya pasti sampai
      const metersPerT = 1 / (this.pitProgressPerSec(3.6) || 1);
      const distM = Math.max(0, stopT - d.pitT) * metersPerT;
      d.speedKmh = distM > 0 ? Math.min(PIT_LIMIT_KMH, Math.max(PIT_CRAWL_KMH, Math.sqrt(2 * PIT_BRAKE_MS2 * distM) * 3.6)) : 0;
      d.pitT = Math.min(Math.max(d.pitT, stopT), d.pitT + this.pitProgressPerSec(d.speedKmh) * dt);
      if (!waiting && d.pitT >= boxT) {
        d.pitT = boxT;
        d.pitState = 'pit_box';
        d.pitTimer = PIT_STOP_DURATION_SEC;
      }
      return;
    }

    d.speedKmh = 0;
    if (d.pitState === 'pit_box') {
      d.pitTimer -= dt;
      // Animasi perbaikan bertahap di pit box: bodi mulus kembali & pasang roda baru
      if (d.bodyDamage > 0) {
        d.bodyDamage = Math.max(0, d.bodyDamage - dt * 0.65);
      }
      if (d.detachedWheel !== 'none' && d.pitTimer <= 1.2) {
        d.detachedWheel = 'none';
        d.damagePullDir = 0;
        if (d.isPlayer) {
          this.emitRadio(d.lap, `${d.code} new tyre fitted! Checking bodywork...`);
        }
      }
      if (d.pitTimer <= 0) {
        // Tiap tim punya teluk sendiri, jadi servis tim lain tidak berpengaruh. Pelepasan hanya ditahan bila ada
        // mobil lewat di jalan pit tepat di belakang, dan dibatasi PIT_MAX_HOLD_SEC agar tidak pernah macet.
        const gapT = this.pitProgressPerSec(3.6) * PIT_RELEASE_GAP_M;
        const approachingCar =
          d.pitTimer > -PIT_MAX_HOLD_SEC &&
          this.drivers.some(
            (other) =>
              other.teamIndex !== d.teamIndex &&
              (other.pitState === 'pit_out' || (other.pitState === 'pit_in' && this.pitBoxT(other) > d.pitT)) &&
              other.pitT > d.pitT - gapT &&
              other.pitT <= d.pitT
          );
        if (approachingCar) {
          if (d.isPlayer) {
            this.emitRadio(d.lap, `${d.code} holding in the pit box for pit lane traffic.`);
          }
          return;
        }

        d.tyreCompound = d.nextTyre;
        d.tyreLife = 100;
        d.tyreTemp = 82;
        d.bodyDamage = 0;
        d.detachedWheel = 'none';
        d.damagePullDir = 0;
        d.pitState = 'pit_out';
        this.onTyreChange?.(d.id, d.tyreCompound);
        if (d.isPlayer) {
          this.emitRadio(d.lap, `${d.code} clean release on fresh ${d.tyreCompound} tyres!`);
        }
      }
      return;
    }

  }

  /** Ujung pit lane sejajar trek: posisi, arah & kecepatan dibawa apa adanya (tanpa lompat ke tengah jalan). */
  private exitPitLane(d: DriverState): void {
    d.pitState = 'track';
    d.pitT = 1;
    const span = (this.pitExitT - this.pitEntryT + 1) % 1;
    const crossedLine = this.pitExitT < d.trackT;
    d.totalProgress += span;
    if (crossedLine) this.crossFinishLine(d);
    d.trackT = this.pitExitT;
    d.targetTrackT = this.pitExitT;
    d.laneOffset = this.pitExitLaneOffset;
    d.lateralVelocity = 0;
    d.headingOffset = 0;
  }

  /** Dipanggil saat mobil melewati garis finis (di trek atau lewat pit lane), setelah `totalProgress` diperbarui. */
  private crossFinishLine(d: DriverState): void {
    // Grid ada di belakang garis: lintasan pertama setelah start (progres ~0) memulai lap 1, belum menyelesaikannya
    if (d.totalProgress < 0.5) return;
    d.lap = Math.min(this.totalLaps + 1, d.lap + 1);
    if (d.lap > this.totalLaps && this.racePhase === 'racing') {
      this.racePhase = 'finished';
      this.emitRadio(this.totalLaps, `CHECKERED FLAG! ${d.code} crosses the finish line!`);
    }
  }

  /** Titik berhenti (pitT) di teluk tim mobil ini. */
  public pitBoxT(d: Pick<DriverState, 'teamIndex'>): number {
    return this.pitBoxTs[d.teamIndex] ?? PIT_BOX_STOP_T;
  }

  /**
   * `pitT` baku untuk dikirim ke pemain lain (titik berhenti selalu PIT_BOX_STOP_T): tim pemain di layar lawan bisa
   * berbeda, jadi teluknya juga berbeda. `fromSharedPitT` mengubahnya kembali ke teluk tim di layar ini.
   */
  public toSharedPitT(d: Pick<DriverState, 'teamIndex' | 'pitT'>): number {
    return RaceSimulation.remapPitT(d.pitT, this.pitBoxT(d), PIT_BOX_STOP_T);
  }

  public fromSharedPitT(d: Pick<DriverState, 'teamIndex'>, sharedT: number): number {
    return RaceSimulation.remapPitT(sharedT, PIT_BOX_STOP_T, this.pitBoxT(d));
  }

  private static remapPitT(t: number, fromBox: number, toBox: number): number {
    return t <= fromBox ? (t / fromBox) * toBox : toBox + ((t - fromBox) / (1 - fromBox)) * (1 - toBox);
  }

  /** Rekan setim masih memakai teluk (atau lebih dulu tiba): mobil ini antre di belakangnya. */
  private isTeamBayBusy(d: DriverState): boolean {
    const boxT = this.pitBoxT(d);
    return this.drivers.some(
      (o) =>
        o.id !== d.id &&
        o.teamIndex === d.teamIndex &&
        (o.pitState === 'pit_box' ||
          (o.pitState === 'pit_out' && o.pitT < boxT + this.pitQueueT) ||
          (o.pitState === 'pit_in' && (o.pitT > d.pitT || (o.pitT === d.pitT && o.id < d.id))))
    );
  }

  private pitProgressPerSec(speedKmh: number): number {
    return this.pitLaneLengthMeters > 0 ? speedKmh / 3.6 / this.pitLaneLengthMeters : (0.22 * speedKmh) / PIT_LIMIT_KMH;
  }

  public getStandings(): DriverState[] {
    return [...this.drivers].sort((a, b) => b.totalProgress - a.totalProgress);
  }

  public getLeaderLap(): number {
    const leader = this.getStandings()[0];
    return Math.min(this.totalLaps, leader?.lap ?? 1);
  }

  public serialize(): string {
    const snap: RaceSnapshot = {
      version: 1,
      totalLaps: this.totalLaps,
      trackTempC: this.trackTempC,
      waterPct: this.waterPct,
      drivers: this.drivers,
      radio: this.radio,
    };
    return JSON.stringify(snap);
  }

  public deserialize(raw: string): boolean {
    try {
      const snap = JSON.parse(raw) as RaceSnapshot;
      if (!snap || snap.version !== 1 || !Array.isArray(snap.drivers) || snap.drivers.length !== 20) {
        return false;
      }
      const clamp = (v: unknown, min: number, max: number, fallback: number): number =>
        typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
      const validTyres: TyreCompound[] = ['S', 'M', 'H', 'I', 'W'];
      // Lap balapan ikut simpanan; tanpa ini mobil dengan lap > totalLaps berhenti selamanya
      this.setTotalLaps(snap.totalLaps);

      this.drivers = snap.drivers.map((d, idx) => ({
        ...d,
        id: idx + 1,
        // Mobil yang sudah finis tetap finis (lap = totalLaps + 1), termasuk saat total lap simpanan dibatasi
        lap: d.lap > snap.totalLaps ? this.totalLaps + 1 : clamp(d.lap, 1, this.totalLaps, 1),
        tyreCompound: validTyres.includes(d.tyreCompound) ? d.tyreCompound : 'M',
        tyreLife: clamp(d.tyreLife, 5, 100, 100),
        tyreTemp: clamp(d.tyreTemp, 40, 130, 84),
        fuelKg: clamp(d.fuelKg, 0.5, 110, 50),
        ersBattery: clamp(d.ersBattery, 0, 100, 80),
        trackT: clamp(d.trackT, 0, 1, 0),
        targetTrackT: clamp(d.trackT, 0, 1, 0),
        fallDrop: 0,
        fallVelocity: 0,
        fallTimer: 0,
      }));
      this.trackTempC = clamp(snap.trackTempC, 10, 60, 32);
      this.waterPct = clamp(snap.waterPct, 0, 100, 0);
      if (snap.radio && typeof snap.radio.text === 'string') {
        this.radio = {
          speaker: String(snap.radio.speaker || 'Race Engineer').slice(0, 60),
          lap: clamp(snap.radio.lap, 1, 200, 1),
          text: snap.radio.text.slice(0, 240),
        };
        this.onRadioChange?.(this.radio);
      }
      for (const d of this.drivers) {
        this.onTyreChange?.(d.id, d.tyreCompound);
      }
      return true;
    } catch {
      return false;
    }
  }

  private emitRadio(lap: number, text: string): void {
    this.radio = {
      speaker: 'Marino · Race Engineer',
      lap,
      text,
    };
    this.onRadioChange?.(this.radio);
  }
}
