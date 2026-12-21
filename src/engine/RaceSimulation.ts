import { F1_TEAMS } from '../core/config';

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
  public worldTrackLengthMeters = 0;
  public trackHalfWidth = 6.0;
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

  public setTrackCurvature(curvatures: number[]): void {
    this.trackCurvatures = curvatures;
  }

  public assignOnlineGridSlot(driverId: number, slotOffset: number): void {
    const d = this.drivers.find((x) => x.id === driverId);
    if (!d) return;
    const gridIndex = 18 - (Math.abs(slotOffset) % 8);
    const gridSpacingT = 16 / this.circuitLengthMeters;
    const startT = (0.996 - gridIndex * gridSpacingT + 1) % 1;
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
    this.crashCooldown.delete(d.id);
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
        this.emitRadio(1, 'LIGHTS OUT AND AWAY WE GO! Hold W / R2 / GAS to accelerate!');
      }
      return;
    }

    if (this.lightsOutTimer > 0) {
      this.lightsOutTimer = Math.max(0, this.lightsOutTimer - rawDt);
    }
    if (this.racePhase === 'finished') return;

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
      if (a.pitState !== 'track' || this.crashCooldown.has(a.id)) continue;

      for (let j = i + 1; j < this.drivers.length; j++) {
        const b = this.drivers[j];
        if (b.pitState !== 'track' || this.crashCooldown.has(b.id)) continue;

        let dtTrack = Math.abs(a.trackT - b.trackT);
        if (dtTrack > 0.5) dtTrack = 1 - dtTrack;
        const distMeters = dtTrack * this.circuitLengthMeters;
        const lateral = Math.abs(a.laneOffset - b.laneOffset);

        if (distMeters < 5.8 && lateral < 2.2) {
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
                this.emitRadio(a.lap, `WHEEL DETACHED! ${a.code} lost front tyre, box for repairs!`);
              }
            }
            if (b.detachedWheel === 'none' && (relSpeed > 40 || b.bodyDamage > 0.55)) {
              b.detachedWheel = pushDir > 0 ? 'fr' : 'fl';
              b.damagePullDir = pushDir > 0 ? 1 : -1;
              if (b.isPlayer) {
                this.emitRadio(b.lap, `WHEEL DETACHED! ${b.code} lost front tyre, box for repairs!`);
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
      let deltaT = d.targetTrackT - d.trackT;
      if (deltaT > 0.5) deltaT -= 1;
      if (deltaT < -0.5) deltaT += 1;
      d.trackT = (d.trackT + deltaT * Math.min(1, dt * 6.5) + 1) % 1;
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

    if (this.manualDriveEnabled && this.manualDriverId === d.id) {
      // Efek kerusakan: mobil menarik ke sisi roda yang lepas/lecet + getaran setir
      if ((d.detachedWheel !== 'none' || d.bodyDamage > 0.25) && speedKmh > 15) {
        const pullStrength = d.detachedWheel !== 'none' ? 3.2 : 0.9;
        d.laneOffset += d.damagePullDir * pullStrength * (speedKmh / 140) * dt;
        if (d.detachedWheel !== 'none') {
          d.spinVelocity += Math.sin(performance.now() * 0.022) * 0.9 * dt;
        }
      }
      // True manual heading (tanpa auto-steer tikungan):
      // Jika tidak belok saat masuk tikungan, jalan berputar di bawah mobil sehingga mobil meluncur lurus keluar
      const speedMsNow = speedKmh / 3.6;
      if (this.manualSteer !== 0) {
        d.headingOffset = Math.max(-0.68, Math.min(0.68, d.headingOffset - this.manualSteer * 1.65 * dt));
      } else {
        d.headingOffset *= Math.exp(-2.2 * dt);
        if (Math.abs(d.headingOffset) < 0.005) d.headingOffset = 0;
      }

      if (this.trackCurvatures.length > 0 && speedKmh > 25) {
        const cIdx = Math.floor((((d.trackT % 1) + 1) % 1) * this.trackCurvatures.length) % this.trackCurvatures.length;
        const curvature = this.trackCurvatures[cIdx];
        if (Math.abs(curvature) > 0.025) {
          d.headingOffset = Math.max(
            -0.78,
            Math.min(0.78, d.headingOffset + curvature * (speedMsNow / 35) * 0.55 * dt)
          );
        }
      }

      d.laneOffset += -Math.sin(d.headingOffset) * speedMsNow * 0.65 * dt;

      if (this.manualBrake > 0) {
        speedKmh = Math.max(0, speedKmh - 245 * this.manualBrake * dt);
      } else if (this.manualThrottle > 0) {
        const gearCaps = [0, 78, 124, 168, 208, 246, 280, 310, 345];
        const baseMax = this.gearboxMode === 'manual' ? gearCaps[this.manualGear] : 340;
        const maxManualSpeed = baseMax * weatherPenalty * scFactor * damageFactor;
        const accelKmhPerSec = Math.max(22, 68 * (1 - speedKmh / 390));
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
      // Di rumput (di luar tepi aspal): kecepatan maksimal jauh berkurang (maks 95 km/h)
      const isOnGrass = Math.abs(d.laneOffset) > this.trackHalfWidth - 0.5;
      if (isOnGrass) {
        const grassMaxKmh = 95;
        if (speedKmh > grassMaxKmh) {
          speedKmh = Math.max(grassMaxKmh, speedKmh - 140 * dt);
        }
      }
    } else {
      speedKmh = speedKmh + (targetAiSpeed - speedKmh) * Math.min(1, dt * 3.5);
    }

    // Integrasi pantulan lateral & yaw/fishtail (spring-return counter-steer)
    if (Math.abs(d.lateralVelocity) > 0.02) {
      d.laneOffset += d.lateralVelocity * dt;
      d.lateralVelocity *= Math.exp(-5.2 * dt);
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
    const outerLimit = this.trackHalfWidth + 6.5;
    if (Math.abs(d.laneOffset) > outerLimit) {
      const sign = Math.sign(d.laneOffset);
      d.laneOffset = sign * outerLimit;
      if (d.lateralVelocity * sign > 0) d.lateralVelocity = 0;
    }

    const speedMs = speedKmh / 3.6;
    const effectiveLength = this.worldTrackLengthMeters > 0 ? this.worldTrackLengthMeters : this.circuitLengthMeters;
    const progressDelta = (speedMs / effectiveLength) * dt;

    const prevT = d.trackT;
    d.trackT = (d.trackT + progressDelta) % 1;
    d.totalProgress += progressDelta;

    if (d.trackT < prevT) {
      d.lap = Math.min(this.totalLaps + 1, d.lap + 1);
      if (d.lap > this.totalLaps && this.racePhase === 'racing') {
        this.racePhase = 'finished';
        this.emitRadio(this.totalLaps, `CHECKERED FLAG! ${d.code} crosses the finish line!`);
      }
    }

    d.speedKmh = Math.round(speedKmh);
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
