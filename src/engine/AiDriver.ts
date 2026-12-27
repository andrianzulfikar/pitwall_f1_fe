/**
 * Logika murni mobil AI: profil kecepatan, racing line, lalu lintas (menyalip / mengikuti), dan gaya pembalap.
 * Jarak "trek" = skala kecepatan (effectiveTrackLength); jarak "tabrakan" = circuitLengthMeters.
 */
import type { TeamDef } from '../core/teams';
import { G } from './CarPhysics';

/** Grip mekanis (g) tanpa downforce, dan v² (m²/s²) per 1 g downforce; disetel agar waktu lap AI tetap ±2% dari model lama. */
const MECH_GRIP_G = 1.3;
const AERO_V2_PER_G = 1300;
const V_CAP_MS = 120;
/** Perlambatan rencana untuk backward pass; mobil punya cadangan agar bisa mengikuti profil. */
const PLAN_BRAKE_MS2 = 20;
const CAR_BRAKE_MS2 = 30;
/** Akselerasi: dibatasi traksi di bawah, tenaga (W/kg) di atas, dikurangi drag — mirip CarPhysics. */
const ACCEL_TRACTION_MS2 = 11;
const ACCEL_POWER_W_PER_KG = 850;
const DRAG_PER_M = 0.001;
const ACCEL_MIN_MS2 = 0.4;

/** Profil dihitung untuk beberapa tingkat grip lalu diinterpolasi: rem tetap benar saat grip turun. */
const GRIP_MIN = 0.3;
const GRIP_STEP = 0.1;
const GRIP_LEVELS = 9;
const DEFAULT_SAMPLES = 400;

/** Racing line: selisih kelengkungan halus-sempit dan halus-lebar memberi pola luar-dalam-luar. */
const LINE_NARROW_M = 18;
const LINE_WIDE_M = 70;
const LINE_REF_CURVATURE = 1 / 160;

const LAT_MAX_MS = 4.5;
/** Laju samping per m/s laju maju (~11°): mobil diam tidak bergeser. */
const LAT_SLOPE = 0.2;
/** Manuver keluar saat terhenti tepat di belakang mobil lain dan ada lajur kosong. */
const LAT_MANOEUVRE_MS = 1.2;
const LANE_GAIN = 3;

/** Jarak (m tabrakan) untuk mengikuti; senggolan terjadi di bawah 5,8 m & lateral 2,2 m. */
const FOLLOW_GAP_M = 9;
const CLEAR_GAP_M = 6.5;
const FOLLOW_BRAKE_MS2 = 16;
const BLOCK_LATERAL_M = 2.4;
const SIDE_SEP_M = 2.7;
const PASS_SEP_M = 3.2;
/** Berapa lajur ke tiap sisi yang dicoba saat lajur terdekat tertutup. */
const PASS_LANES = 3;
/** Selisih lateral minimum agar mobil dianggap di samping, bukan di depan/belakang. */
const BESIDE_M = 1.8;
const ALONGSIDE_M = 7.5;
const LOOK_MAX_M = 300;
const PASS_COMMIT_SEC = 1.5;
/** Waktu pandang (detik) untuk tidak pindah ke lajur yang terisi mobil lebih lambat. */
const ENTRY_SEC = 1.2;
const CREEP_MS = 6;
/** Di bawah safety car hanya mobil yang nyaris berhenti boleh dilewati. */
const SC_PASSABLE_MS = 20;
const MAX_ID = 64;
/** Lawan sejauh ini (m) di depan diserang. */
const ATTACK_GAP_M = 60;

/** Porsi kemampuan yang datang dari level tim. */
const TEAM_SKILL_SHARE = 0.6;

export class AiTrack {
  private curvatures: number[] | null = null;
  private lengthM = 0;
  private halfWidth = 0;
  private margin = 0;
  private samples = 0;
  private profiles: Float64Array[] = [];
  private line: Float64Array = new Float64Array(0);

  /** Hitung ulang hanya bila kelengkungan, panjang, atau lebar trek berubah. `curvatures` = rad per lap. */
  public ensure(curvatures: number[], lengthM: number, halfWidth: number, margin: number): void {
    if (curvatures === this.curvatures && lengthM === this.lengthM && halfWidth === this.halfWidth && margin === this.margin) return;
    this.curvatures = curvatures;
    this.lengthM = lengthM;
    this.halfWidth = halfWidth;
    this.margin = margin;
    const n = curvatures.length || DEFAULT_SAMPLES;
    this.samples = n;
    const k = new Float64Array(n);
    for (let i = 0; i < curvatures.length; i++) k[i] = curvatures[i] / lengthM;
    this.profiles = Array.from({ length: GRIP_LEVELS }, (_, l) => buildProfile(k, lengthM / n, GRIP_MIN + l * GRIP_STEP));
    this.line = buildLine(k, lengthM / n, Math.max(0, halfWidth - margin));
  }

  /** Kecepatan maksimum (m/s) di posisi lap `t` agar masih sempat mengerem untuk semua tikungan di depan. */
  public speedAt(t: number, grip: number): number {
    const x = Math.max(0, Math.min(GRIP_LEVELS - 1.0001, (grip - GRIP_MIN) / GRIP_STEP));
    const l = Math.floor(x);
    const a = sample(this.profiles[l], t, this.samples);
    return a + (sample(this.profiles[l + 1], t, this.samples) - a) * (x - l);
  }

  /** Waktu lap ideal (dtk) dari profil kecepatan grip penuh, tanpa batas akselerasi. */
  public idealLapSec(): number {
    const v = this.profiles[Math.round((1 - GRIP_MIN) / GRIP_STEP)];
    return v.reduce((sec, ms) => sec + this.lengthM / this.samples / ms, 0);
  }

  /** Offset lateral racing line (m, positif = kanan). */
  public lineAt(t: number): number {
    return sample(this.line, t, this.samples);
  }
}

function sample(a: Float64Array, t: number, n: number): number {
  const x = (((t % 1) + 1) % 1) * n;
  const i = Math.floor(x) % n;
  const f = x - Math.floor(x);
  return a[i] * (1 - f) + a[(i + 1) % n] * f;
}

/** Kecepatan tikung tiap titik, lalu VP[i] = min(VP[i], sqrt(VP[i+1]² + 2·rem·ds)) dua putaran. */
function buildProfile(k: Float64Array, ds: number, grip: number): Float64Array {
  const n = k.length;
  const v = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    // v²|k| = g·f·(μ + v²/A)  =>  v² = gμf / (|k| - gf/A)
    const denom = Math.abs(k[i]) - (G * grip) / AERO_V2_PER_G;
    v[i] = denom <= 0 ? V_CAP_MS : Math.min(V_CAP_MS, Math.sqrt((G * MECH_GRIP_G * grip) / denom));
  }
  for (let j = 2 * n - 1; j >= 0; j--) {
    const i = j % n;
    const next = v[(i + 1) % n];
    v[i] = Math.min(v[i], Math.sqrt(next * next + 2 * PLAN_BRAKE_MS2 * grip * ds));
  }
  return v;
}

/** Rata-rata bergerak melingkar, tiga kali (mendekati Gaussian). */
function smooth(a: Float64Array, radius: number): Float64Array {
  const n = a.length;
  const r = Math.max(1, Math.min(Math.floor((n - 1) / 2), Math.round(radius)));
  let src = a;
  for (let pass = 0; pass < 3; pass++) {
    const out = new Float64Array(n);
    let sum = 0;
    for (let j = -r; j <= r; j++) sum += src[(j + n) % n];
    for (let i = 0; i < n; i++) {
      out[i] = sum / (2 * r + 1);
      sum += src[(i + r + 1) % n] - src[(i - r + n) % n];
    }
    src = out;
  }
  return src;
}

/** Tikungan kiri (k > 0): apex di kiri (offset negatif), masuk & keluar di kanan. */
function buildLine(k: Float64Array, ds: number, limit: number): Float64Array {
  const narrow = smooth(k, LINE_NARROW_M / ds);
  const wide = smooth(k, LINE_WIDE_M / ds);
  const out = new Float64Array(k.length);
  for (let i = 0; i < k.length; i++) out[i] = -limit * Math.tanh((narrow[i] - wide[i]) / LINE_REF_CURVATURE);
  return smooth(out, LINE_NARROW_M / 2 / ds);
}

export interface DriverForm {
  /** Pengali kecepatan puncak. */
  pace: number;
  /** Pengali grip tikungan & rem. */
  corner: number;
  /** Seberapa lebih awal mengerem (m). */
  brakeM: number;
}

/** Bilangan 0..1 deterministik; semua klien online mendapat nilai yang sama. */
function hash01(a: number, b: number): number {
  let h = Math.imul(a, 0x27d4eb2d) ^ Math.imul(b, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/** Kemampuan tetap per pembalap + sedikit naik turun per lap. */
/** `rank` = urutan level tim (0 = terbaik .. 19): tim kuat lebih cepat, tapi pembalapnya tetap bervariasi. */
/** AI tim terlemah menahan diri sekian km/h di bawah laju puncak mobilnya; tim berlevel 100 memakai semuanya. */
const AI_HOLD_BACK_KMH = 4;
/** Tambahan grip tikungan semua AI, dan tambahan lagi untuk tim berlevel 100 (kuadrat level: hanya papan atas yang terasa). */
const AI_CORNER = 0.03;
const AI_TOP_TEAM_CORNER = 0.025;

export type AiLevel = 'easy' | 'normal' | 'hard';
export const DEFAULT_AI_LEVEL: AiLevel = 'hard';
/** Porsi laju AI per tingkat. Mudah disetel setara pemain yang hanya mengikuti panah panduan. */
export const AI_LEVEL_SPEED: Record<AiLevel, number> = { easy: 0.76, normal: 0.88, hard: 1 };
/** Tingkat AI dari localStorage / select; yang tidak dikenal jadi bawaan. */
export function parseAiLevel(raw: unknown): AiLevel {
  return (Object.keys(AI_LEVEL_SPEED) as AiLevel[]).find((l) => l === raw) ?? DEFAULT_AI_LEVEL;
}

export const aiTopKmh = (team: TeamDef): number => team.topSpeedKmh - AI_HOLD_BACK_KMH * (1 - team.level / 100);
export const aiCornerBonus = (team: TeamDef): number => AI_CORNER + AI_TOP_TEAM_CORNER * (team.level / 100) ** 2;

export function driverForm(id: number, lap: number, out: DriverForm, rank = (id * 7) % 20): DriverForm {
  // 7 dan 13 koprima dengan 20: 20 pembalap tersebar rata
  const skill = TEAM_SKILL_SHARE * (1 - rank / 19) + (1 - TEAM_SKILL_SHARE) * (((id * 7) % 20) / 19);
  const braking = ((id * 13) % 20) / 19;
  const day = hash01(id, lap) - 0.5;
  // Selisih terbaik dan terlemah sengaja kecil supaya rombongan tetap rapat dan saling menyalip
  out.pace = 0.995 + 0.016 * skill + 0.004 * day;
  out.corner = 1 + 0.025 * skill + 0.01 * day;
  out.brakeM = 3 * (1 - braking) + 2 * (day + 0.5);
  return out;
}

/** Kecepatan baru (m/s) menuju `target` dengan akselerasi & rem terbatas. */
export function aiSpeed(v: number, target: number, grip: number, dt: number): number {
  if (v > target) return Math.max(target, v - CAR_BRAKE_MS2 * Math.min(1, grip) * dt);
  const accel = Math.max(ACCEL_MIN_MS2, Math.min(ACCEL_TRACTION_MS2 * Math.min(1, grip), ACCEL_POWER_W_PER_KG / Math.max(1, v)) - DRAG_PER_M * v * v);
  return Math.min(target, v + accel * dt);
}

/** Lajur baru menuju `target`, laju samping dibatasi laju maju. */
export function aiSteer(lane: number, target: number, speedMs: number, manoeuvre: boolean, dt: number): number {
  const rate = Math.min(LAT_MAX_MS, Math.max(speedMs * LAT_SLOPE, manoeuvre ? LAT_MANOEUVRE_MS : 0)) * dt;
  return lane + Math.max(-rate, Math.min(rate, (target - lane) * Math.min(1, LANE_GAIN * dt)));
}

export interface TrafficCar {
  id: number;
  trackT: number;
  laneOffset: number;
  speedKmh: number;
  pitState: string;
  fallDrop: number;
}

/**
 * Keputusan lalu lintas. `snapshot` sekali per langkah (posisi semua mobil serentak), lalu `plan` per mobil AI;
 * hasilnya di `lane`, `maxSpeed`, `manoeuvre`. Tanpa alokasi.
 */
export class AiTraffic {
  public lane = 0;
  public maxSpeed = Infinity;
  public manoeuvre = false;

  private count = 0;
  private lapM = 1;
  private readonly s = new Float64Array(MAX_ID);
  private readonly lat = new Float64Array(MAX_ID);
  private readonly vel = new Float64Array(MAX_ID);
  private readonly ids = new Int32Array(MAX_ID);
  private readonly active = new Uint8Array(MAX_ID);
  /** Per id: offset dari lajur sasaran saat menyalip (0 = tidak), id sasaran, sisa waktu komitmen. */
  private readonly offset = new Float64Array(MAX_ID);
  private readonly target = new Int32Array(MAX_ID);
  private readonly commit = new Float64Array(MAX_ID);

  public reset(): void {
    this.offset.fill(0);
    this.commit.fill(0);
  }

  public snapshot(cars: readonly TrafficCar[], lapMeters: number): void {
    this.count = Math.min(MAX_ID, cars.length);
    this.lapM = lapMeters;
    for (let i = 0; i < this.count; i++) {
      const c = cars[i];
      this.s[i] = c.trackT * lapMeters;
      this.lat[i] = c.laneOffset;
      this.vel[i] = c.speedKmh / 3.6;
      this.ids[i] = c.id;
      this.active[i] = c.pitState === 'track' && c.fallDrop === 0 ? 1 : 0;
    }
  }

  /** Mobil `i` keluar dari jalan pit dan segera ada di lajur `lane`: AI di trek tidak boleh pindah ke sana. */
  public merging(i: number, trackT: number, lane: number): void {
    this.s[i] = (((trackT % 1) + 1) % 1) * this.lapM;
    this.lat[i] = lane;
    this.active[i] = 1;
  }

  /** Jarak (m tabrakan) mobil `j` di depan (+) / belakang (-) mobil `i`. */
  private gap(i: number, j: number): number {
    let d = this.s[j] - this.s[i];
    if (d > this.lapM / 2) d -= this.lapM;
    else if (d < -this.lapM / 2) d += this.lapM;
    return d;
  }

  /** Mobil `i` sedang memburu mobil di depannya. */
  public isChasing(i: number): boolean {
    for (let j = 0; j < this.count; j++) {
      if (j === i || !this.active[j]) continue;
      const g = this.gap(i, j);
      if (g > 0 && g < ATTACK_GAP_M) return true;
    }
    return false;
  }

  /** Lajur `c` kosong dari samping/belakang mobil `i` sampai sedikit melewati sasaran. */
  private isFree(i: number, obstacle: number, c: number, ratio: number): boolean {
    const ahead = this.gap(i, obstacle) + 20;
    const from = this.lat[i];
    for (let j = 0; j < this.count; j++) {
      if (j === i || j === obstacle || !this.active[j]) continue;
      const g = this.gap(i, j);
      const behind = ALONGSIDE_M + Math.max(0, this.vel[j] - this.vel[i]) * ratio;
      if (g < -behind || g > ahead) continue;
      if (Math.abs(this.lat[j] - c) < BLOCK_LATERAL_M) return false;
      // Mobil di samping yang berada di antara lajur sekarang dan tujuan
      if (Math.abs(g) < ALONGSIDE_M && Math.abs(this.lat[j] - from) >= BESIDE_M && (this.lat[j] - from) * (this.lat[j] - c) < 0) return false;
    }
    return true;
  }

  /**
   * @param desired kecepatan (m/s) yang diinginkan tanpa mobil lain
   * @param line lajur yang dituju bila jalan kosong
   * @param ratio m tabrakan per m trek
   */
  public plan(i: number, desired: number, line: number, limit: number, ratio: number, safetyCar: boolean, dt: number): void {
    const id = this.ids[i] % MAX_ID;
    const lane = this.lat[i];
    const v = this.vel[i];
    this.commit[id] -= dt;

    // Lepas komitmen: sasaran sudah terlewati / hilang / lajurnya tertutup sebelum sejajar
    let obstacle = -1;
    if (this.offset[id] !== 0) {
      for (let j = 0; j < this.count; j++) if (this.ids[j] === this.target[id] && this.active[j]) obstacle = j;
      const g = obstacle < 0 ? 0 : this.gap(i, obstacle);
      const c = obstacle < 0 ? 0 : this.lat[obstacle] + this.offset[id];
      if (
        obstacle < 0 || g < -ALONGSIDE_M - 2 || g > LOOK_MAX_M || Math.abs(c) > limit + PASS_SEP_M - BLOCK_LATERAL_M ||
        (this.commit[id] <= 0 && (g > ALONGSIDE_M || v < CREEP_MS) && !this.isFree(i, obstacle, Math.max(-limit, Math.min(limit, c)), ratio))
      ) {
        this.offset[id] = 0;
        obstacle = -1;
      }
    }

    // Cari mobil lebih lambat terdekat di lajur kita atau di racing line
    let nearest = -1;
    let nearestGap = LOOK_MAX_M;
    for (let j = 0; j < this.count; j++) {
      if (j === i || !this.active[j]) continue;
      const g = this.gap(i, j);
      if (g <= 0 || g >= nearestGap || this.vel[j] >= desired - 0.5) continue;
      if (g > 25 + Math.max(0, desired - this.vel[j]) * ratio * 2.5) continue;
      if (Math.abs(this.lat[j] - lane) >= SIDE_SEP_M && Math.abs(this.lat[j] - line) >= SIDE_SEP_M) continue;
      nearest = j;
      nearestGap = g;
    }
    // Sasaran baru bila belum menyalip, atau ada penghalang lain yang lebih dekat di lajur salip
    const blocksPass = nearest >= 0 && this.offset[id] !== 0 && nearest !== obstacle && this.commit[id] <= 0 &&
      Math.abs(this.lat[nearest] - (this.lat[obstacle] + this.offset[id])) < BLOCK_LATERAL_M;
    if (nearest >= 0 && (this.offset[id] === 0 || blocksPass) && !(safetyCar && this.vel[nearest] > SC_PASSABLE_MS)) {
      let best = 0;
      let bestCost = Infinity;
      for (let n = -PASS_LANES; n <= PASS_LANES; n++) {
        if (n === 0) continue;
        const c = Math.max(-limit, Math.min(limit, this.lat[nearest] + n * PASS_SEP_M));
        if (Math.abs(c - this.lat[nearest]) < BLOCK_LATERAL_M || !this.isFree(i, nearest, c, ratio)) continue;
        const cost = Math.abs(c - lane) + 0.2 * Math.abs(c - line);
        if (cost < bestCost) {
          bestCost = cost;
          best = n * PASS_SEP_M;
        }
      }
      if (best !== 0) {
        this.offset[id] = best;
        this.target[id] = this.ids[nearest];
        this.commit[id] = PASS_COMMIT_SEC;
        obstacle = nearest;
      }
    }

    const passing = this.offset[id] !== 0;
    let want = passing ? this.lat[obstacle] + this.offset[id] : line;
    want = Math.max(-limit, Math.min(limit, want));

    // Jangan memotong mobil di samping / datang cepat dari belakang (juga mobil pemain),
    // dan jangan masuk lajur mobil lambat di depan yang sudah dekat
    let lo = -limit;
    let hi = limit;
    for (let j = 0; j < this.count; j++) {
      if (j === i || !this.active[j]) continue;
      const g = this.gap(i, j);
      const off = this.lat[j] - lane;
      const behind = ALONGSIDE_M + Math.max(0, this.vel[j] - v) * ratio * 0.6;
      const ahead = ALONGSIDE_M + Math.max(0, v - this.vel[j]) * ratio * ENTRY_SEC;
      const beside = g > -behind && g < ALONGSIDE_M && Math.abs(off) >= BESIDE_M;
      const entering = g >= ALONGSIDE_M && g < ahead && Math.abs(off) >= BLOCK_LATERAL_M;
      if (!beside && !entering) continue;
      if (off > 0) hi = Math.min(hi, this.lat[j] - SIDE_SEP_M);
      else lo = Math.max(lo, this.lat[j] + SIDE_SEP_M);
    }
    this.lane = lo > hi ? lane : Math.max(lo, Math.min(hi, want));

    let cap = Infinity;
    let blocked = false;
    for (let j = 0; j < this.count; j++) {
      if (j === i || !this.active[j]) continue;
      const g = this.gap(i, j);
      const off = Math.abs(this.lat[j] - lane);
      if (g <= 0 || g > LOOK_MAX_M || off >= BLOCK_LATERAL_M) continue;
      // Jarak henti; bila lajur tujuan melewati mobil ini, sisakan ruang untuk keluar dari belakangnya
      const clears = passing && Math.abs(this.lat[j] - this.lane) >= BLOCK_LATERAL_M;
      const stop = clears ? CLEAR_GAP_M + ((BLOCK_LATERAL_M - off) * ratio) / LAT_SLOPE : FOLLOW_GAP_M;
      const room = (g - Math.max(FOLLOW_GAP_M, clears ? Math.min(stop, g) : stop)) / ratio;
      let allowed = this.vel[j] + (room > 0 ? Math.min(Math.sqrt(2 * FOLLOW_BRAKE_MS2 * room), room * 2) : room * 2);
      if (clears) allowed = g >= stop - 1 ? Math.max(allowed, CREEP_MS) : Math.min(allowed, this.vel[j]);
      if (allowed < cap) cap = allowed;
      if (clears && g < stop) blocked = true;
    }
    this.maxSpeed = Math.max(0, cap);
    this.manoeuvre = blocked;
  }
}
