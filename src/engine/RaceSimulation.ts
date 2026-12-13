import { F1_TEAMS } from '../core/config';

export type TyreCompound = 'S' | 'M' | 'H' | 'I' | 'W';
export type PaceMode = 'save' | 'balanced' | 'push';
export type ErsMode = 'harvest' | 'auto' | 'overtake';
export type PitState = 'track' | 'pit_in' | 'pit_box' | 'pit_out';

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

const PACE_FACTOR: Record<PaceMode, { speed: number; wear: number; fuel: number; temp: number }> = {
  save: { speed: 0.96, wear: 0.72, fuel: 0.78, temp: -2.0 },
  balanced: { speed: 1.0, wear: 1.0, fuel: 1.0, temp: 0.2 },
  push: { speed: 1.038, wear: 1.42, fuel: 1.28, temp: 3.0 },
};

const TOTAL_LAPS = 53;
const BASE_LAP_PROGRESS_PER_SEC = 0.022;
const PIT_ENTRY_T = 0.87;
const PIT_BOX_STOP_T = 0.52;
const PIT_STOP_DURATION_SEC = 2.6;

/**
 * Mesin simulasi balap F1 murni (terpisah dari Three.js dan DOM).
 * Menangani 20 pembalap, degradasi ban, BBM, ERS, AI, dan pit stop adaptif.
 */
export class RaceSimulation {
  public drivers: DriverState[] = [];
  public speedMultiplier = 1;
  public isRemoteControlled = false;
  public totalLaps = TOTAL_LAPS;
  public circuitLengthMeters = 5793;
  public trackTempC = 32.0;
  public waterPct = 0;
  public rainActive = false;
  public safetyCarActive = false;
  public safetyCarT = 0.05;
  public radio: RadioMessage = {
    speaker: 'Marino · Race Engineer',
    lap: 1,
    text: 'Radio check. Track is dry and clear. Keep it tidy into Turn 1.',
  };

  private onRadioChange?: (msg: RadioMessage) => void;
  private onTyreChange?: (driverId: number, compound: TyreCompound) => void;

  constructor(
    onRadioChange?: (msg: RadioMessage) => void,
    onTyreChange?: (driverId: number, compound: TyreCompound) => void
  ) {
    this.onRadioChange = onRadioChange;
    this.onTyreChange = onTyreChange;
    this.reset();
  }

  public reset(): void {
    this.drivers = [];
    const defaultCompounds: TyreCompound[] = ['M', 'S', 'M', 'H', 'M'];

    for (let i = 0; i < 20; i++) {
      const teamIdx = Math.floor(i / 2);
      const slot = i % 2;
      const team = F1_TEAMS[teamIdx];
      const code = team.drivers[slot];
      const isPlayer = teamIdx === 0;
      const startCompound: TyreCompound = isPlayer ? 'M' : defaultCompounds[i % defaultCompounds.length];

      // Tempatkan 2 mobil tim pemain di P19 & P20 seperti referensi Pitwall.html
      const gridIndex = isPlayer ? 18 + slot : i < 2 ? 16 + slot : i - 2;
      const startT = (0.985 - gridIndex * 0.011 + 1) % 1;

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
        speedKmh: 285,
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
        laneOffset: (gridIndex % 2 === 0 ? -1 : 1) * 2.1,
      });
    }
  }

  public setPlayerTeam(teamIndex: number): void {
    for (const d of this.drivers) {
      d.isPlayer = d.teamIndex === teamIndex;
    }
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
    d.boxRequested = !d.boxRequested;
    if (d.boxRequested) {
      this.emitRadio(d.lap, `${d.code} box this lap for ${d.nextTyre} tyres. Pit window open.`);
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
    if (this.speedMultiplier <= 0) return;
    const simDt = Math.min(rawDt, 0.05) * this.speedMultiplier;
    const subSteps = this.speedMultiplier >= 16 ? 4 : 1;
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
    }
  }

  private updateDriver(d: DriverState, dt: number): void {
    if (d.lap > this.totalLaps) return;

    // AI strategi sederhana untuk 18 mobil non-pemain
    if (!d.isPlayer && d.pitState === 'track' && !d.boxRequested && d.tyreLife < 26 && d.lap < this.totalLaps - 3) {
      d.boxRequested = true;
      d.nextTyre = d.tyreCompound === 'S' ? 'M' : 'H';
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

    const aiVariation = d.isPlayer ? 1.0 : 0.985 + ((d.id % 7) * 0.004);
    const speedKmh = 298 * paceCfg.speed * compoundFactor * wearPenalty * weatherPenalty * scFactor * ersBoost * aiVariation;
    const speedMs = speedKmh / 3.6;
    const progressDelta = (speedMs / this.circuitLengthMeters) * dt;

    const prevT = d.trackT;
    d.trackT = (d.trackT + progressDelta) % 1;
    d.totalProgress += progressDelta;

    if (d.trackT < prevT) {
      d.lap = Math.min(this.totalLaps + 1, d.lap + 1);
    }

    d.speedKmh = Math.round(298 * paceCfg.speed * compoundFactor * ersBoost * wearPenalty * weatherPenalty * scFactor);
    d.tyreLife = Math.max(5, d.tyreLife - COMPOUND_WEAR_RATE[d.tyreCompound] * paceCfg.wear * 0.14 * dt);
    d.tyreTemp = Math.max(68, Math.min(115, d.tyreTemp + paceCfg.temp * 0.35 * dt));
    d.fuelKg = Math.max(0.5, d.fuelKg - 0.11 * paceCfg.fuel * dt);

    // Masuk pit lane jika box diminta dan melewati titik masuk pit
    if (d.boxRequested && prevT < PIT_ENTRY_T && d.trackT >= PIT_ENTRY_T) {
      d.pitState = 'pit_in';
      d.pitT = 0;
      d.boxRequested = false;
      d.speedKmh = 80;
    }
  }

  private updatePitSequence(d: DriverState, dt: number): void {
    const pitSpeedPerSec = 0.22;
    d.speedKmh = d.pitState === 'pit_box' ? 0 : 80;

    if (d.pitState === 'pit_in') {
      d.pitT += pitSpeedPerSec * dt;
      if (d.pitT >= PIT_BOX_STOP_T) {
        d.pitT = PIT_BOX_STOP_T;
        d.pitState = 'pit_box';
        d.pitTimer = PIT_STOP_DURATION_SEC;
      }
      return;
    }

    if (d.pitState === 'pit_box') {
      d.pitTimer -= dt;
      if (d.pitTimer <= 0) {
        // Pit stop adaptif: cek jarak mobil lain di fast lane agar tidak unsafe release
        const approachingCar = this.drivers.some(
          (other) =>
            other.id !== d.id &&
            other.pitState !== 'track' &&
            other.pitT > d.pitT - 0.18 &&
            other.pitT < d.pitT + 0.12
        );
        if (approachingCar) {
          if (d.isPlayer) {
            this.emitRadio(d.lap, `${d.code} holding in box briefly for pit lane traffic.`);
          }
          return;
        }

        d.tyreCompound = d.nextTyre;
        d.tyreLife = 100;
        d.tyreTemp = 82;
        d.pitState = 'pit_out';
        this.onTyreChange?.(d.id, d.tyreCompound);
        if (d.isPlayer) {
          this.emitRadio(d.lap, `${d.code} clean release on fresh ${d.tyreCompound} tyres!`);
        }
      }
      return;
    }

    if (d.pitState === 'pit_out') {
      d.pitT += pitSpeedPerSec * dt;
      if (d.pitT >= 1.0) {
        d.pitState = 'track';
        d.trackT = 0.085;
        d.totalProgress += 0.21;
      }
    }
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

      this.drivers = snap.drivers.map((d, idx) => ({
        ...d,
        id: idx + 1,
        tyreCompound: validTyres.includes(d.tyreCompound) ? d.tyreCompound : 'M',
        tyreLife: clamp(d.tyreLife, 5, 100, 100),
        tyreTemp: clamp(d.tyreTemp, 40, 130, 84),
        fuelKg: clamp(d.fuelKg, 0.5, 110, 50),
        ersBattery: clamp(d.ersBattery, 0, 100, 80),
        trackT: clamp(d.trackT, 0, 1, 0),
        targetTrackT: clamp(d.trackT, 0, 1, 0),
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
