/**
 * Dinamika mobil F1 (murni, tanpa three.js) untuk mobil yang disetir manual, dalam kerangka trek (Frenet).
 * Konvensi internal: psi, yawRate, vy, delta positif = ke KIRI. `laneOffset`/`lateralVelocity` positif = ke kanan,
 * jadi n_dot = -(vx·sin psi + vy·cos psi), dan headingOffset = psi (negatif = hidung ke kanan).
 * Tanpa bantuan apa pun (ESC, TC, ABS, pelurusan ke arah jalan): roda bisa mengunci, spin, dan mobil bisa melintir.
 */

export const G = 9.81;
/** Substep fisika terpanjang (s): hasil sama di 30/60/120 fps dan tetap stabil saat waktu dipercepat. */
export const PHYSICS_DT = 1 / 120;

// Massa & geometri
export const CAR_MASS_KG = 800;
const WHEELBASE_M = 3.6;
/** Porsi bobot statis di roda depan. */
const WEIGHT_FRONT = 0.46;
const CG_TO_FRONT_M = WHEELBASE_M * (1 - WEIGHT_FRONT);
const CG_TO_REAR_M = WHEELBASE_M * WEIGHT_FRONT;
const CG_HEIGHT_M = 0.25;
const TRACK_WIDTH_M = 1.6;
const YAW_INERTIA_KGM2 = 1100;

// Aero
const AIR_DENSITY = 1.225;
const FRONTAL_AREA_M2 = 1.5;
const CD = 0.9;
// Acuan awal 0,7 membuat top speed DRS ~370 km/h dengan tenaga yang sama; 0,81 (-10%) memberi ~345 km/h.
const CD_DRS = 0.81;
const CL = 3.0;
const CL_DRS = 2.4;
const AERO_FRONT = 0.42;
/** Ground effect: ride height turun dengan kecepatan, downforce naik sampai +10% lalu mentok. */
const GROUND_EFFECT_MAX = 0.1;
const GROUND_EFFECT_FULL_MS = 60;
const ROLLING_RESISTANCE = 0.012;

// Ban
/** Koefisien gesek puncak pada beban acuan (kompon M, suhu ideal, aspal). */
const TYRE_MU = 2.1;
const TYRE_LOAD_REF_N = 4000;
/** mu turun 10% setiap kenaikan satu beban acuan (load sensitivity). */
const TYRE_LOAD_SENSITIVITY = 0.1;
/** Setelan mobil (bukan bantuan): ban belakang lebih lebar & kaku, jadi mobil cenderung understeer sampai pemain memancing ekornya. */
const REAR_MU = 1.25;
const REAR_PEAK_SLIP_RAD = (3.6 * Math.PI) / 180;
/**
 * Brake balance (porsi depan). Di atas 60% roda depan mengunci lebih dulu dan mobil tidak mau belok, di bawah 54% ekornya
 * yang mengunci. Brake migration: pedal penuh lebih ke depan, bergeser ke belakang saat pedal dilepas menuju tikungan.
 */
const BRAKE_BIAS_FULL = 0.6;
const BRAKE_BIAS_LIGHT = 0.55;
/** Cakram karbon: kapasitas panas per as (J/°C), pendinginan per detik (diam + per m/s), dan daya gigit menurut suhu. */
const DISC_HEAT_FRONT = 3300;
const DISC_HEAT_REAR = 2500;
const DISC_COOL_BASE = 0.015;
const DISC_COOL_PER_MS = 0.0006;
const DISC_AIR_C = 30;
const DISC_START_C = 450;
const DISC_COLD_C = 100;
const DISC_WORK_C = 350;
const DISC_FADE_C = 1000;
const DISC_COLD_BITE = 0.65;
const DISC_FADE_PER_C = 0.00125;
const DISC_FADE_BITE = 0.75;
export const PEAK_SLIP_RAD = (4.5 * Math.PI) / 180;
const PEAK_SLIP_RATIO = 0.1;
/** Grip yang tersisa saat ban sudah meluncur (roda terkunci / spin). */
const SLIDE_GRIP = 0.78;
/** Slip memanjang roda yang spin; makin besar, makin sedikit sisa gaya sampingnya. Roda terkunci = 1. */
const SPIN_SLIP_RATIO = 0.15;
/** Laju (per detik) roda mulai / berhenti meluncur, dan porsi grip tempat ia kembali menggigit. */
const SLIDE_RATE_PER_S = 14;
const REGRIP_SHARE = 0.9;
const PACEJKA_C_LAT = 1.2;
const PACEJKA_C_LONG = 1.65;

// Powertrain
export const MAX_RPM = 15000;
export const IDLE_RPM = 4500;
/** Kecepatan (km/h) tiap gigi pada MAX_RPM. */
const GEAR_REDLINE_KMH = [0, 105, 145, 185, 225, 262, 295, 325, 355];
const UPSHIFT_FIRST_RPM = 11800;
const UPSHIFT_RPM = 14000;
/** Turun gigi bila putaran di gigi bawah masih di bawah ini (beda dari titik naik = tidak bolak-balik). */
const DOWNSHIFT_TO_FIRST_RPM = 10000;
const DOWNSHIFT_RPM = 12800;
const SHIFT_MIN_SEC = 0.15;
const ICE_POWER_W = 600_000;
/** Dorongan roda terbesar di gigi rendah (torsi × rasio), setara 0-100 km/h ~2,5 s: di aspal kering ban menahannya, di trek licin atau ban aus tetap bisa spin. */
const MAX_DRIVE_N = 11_000;
/** Peta pedal: awal injakan halus, penuh di ujung. */
const PEDAL_CURVE = 1.5;
/** MGU-K, regulasi 2014-2025. */
export const MGUK_POWER_W = 120_000;
const MGUK_AUTO_W = 80_000;
/** Perubahan baterai (% per detik) pada gas/rem penuh. */
const ERS_DRAIN_PER_S = 3.2;
const ERS_AUTO_DRAIN_PER_S = 1.2;
const ERS_BRAKE_CHARGE_PER_S = 4;
const ERS_HARVEST_CHARGE_PER_S = 2.8;
const ENGINE_BRAKE_N = 3000;
/** Di atas batas kecepatan (safety car/rusak/limiter gigi) mobil diperlambat sekuat ini. */
const LIMITER_BRAKE_N = 6000;
/** Traksi minimum (m/s²) di bawah 60 km/h supaya mobil selalu bisa berangkat, juga di jalan licin. */
const TRACTION_FLOOR_MS2 = 4.6;
const TRACTION_FLOOR_BELOW_MS = 60 / 3.6;
/** Saat setir dibelokkan, lantai itu menyisakan grip belakang supaya mobil tetap berbelok di rumput basah. */
const TRACTION_FLOOR_GRIP_SHARE = 0.8;
const TRACTION_FLOOR_STEER_FULL = 0.2;

// Rem & pedal
/** Rem penuh mulai mengunci roda di bawah ~110 km/h, saat downforce tinggal sedikit. */
const BRAKE_MAX_N = 26_000;
/** Laju kaki menekan / melepas pedal (per detik). Tombol hanya 0/1, jadi ketukan = pedal sebagian. */
const THROTTLE_RATE_IN = 2.2;
const THROTTLE_RATE_OUT = 6;
const BRAKE_RATE_IN = 10;
const BRAKE_RATE_OUT = 10;
/** Kaki kanan untuk tombol rem 0/1 (sentuh & keyboard): tekanan di kecepatan rendah, laju tekanan penuh, porsi yang dilepas saat setir penuh. */
const FOOT_LOW_SPEED = 0.62;
const FOOT_FULL_MS = 45;
const FOOT_TRAIL_OFF = 0.45;
/** Kaki di pedal gas: mulai menahan di bawah grip ini, penuh menahan sejauh BLEND di bawahnya. */
const FOOT_DRY_GRIP = 0.85;
const FOOT_DRY_BLEND = 0.1;
const FOOT_MIN_GRIP = 0.6;
/** Porsi grip belakang yang dipakai menikung pada setir penuh, dan cadangan untuk perpindahan beban. */
const FOOT_LATERAL_SHARE = 0.9;
const FOOT_MARGIN = 0.9;
/** Mundur: rem ditekan lagi setelah mobil berhenti. */
const REVERSE_ACCEL_MS2 = 4;
const REVERSE_TOP_MS = 25 / 3.6;
/** Di rumput & kerikil: mundur langsung aktif saat rem ditahan di bawah laju ini, dan boleh lebih cepat. */
const LOOSE_REVERSE_BELOW_MS = 1.5;
const LOOSE_REVERSE_TOP_MS = 40 / 3.6;
/** Laju puncak (km/h) dengan tenaga standar tanpa DRS; dasar menghitung tenaga tiap tim. */
const BASE_TOP_KMH = 328;
const STANDSTILL_MS = 0.4;

// Benturan pembatas: putaran (rad/s) per m/s benturan
const WALL_SPIN_PER_MS = 0.12;
const WALL_SPIN_MAX = 3;
const WALL_FLAT_SIN = 0.1;

// Setir
/** Laju setir (lock/detik): ketuk singkat = belok halus, tahan = makin dalam. Balik ke tengah lebih cepat. */
const STEER_RATE_IN = 2.6;
const STEER_RATE_OUT = 4.5;
/** Di kecepatan tinggi setir masuk lebih lambat; lock penuh tetap tercapai supaya tikungan cepat bisa diambil. */
const STEER_SLOWDOWN_START_KMH = 100;
const STEER_SLOWDOWN_FULL_KMH = 300;
const STEER_RATE_IN_HIGH_SPEED = 0.9;
const MAX_WHEEL_ANGLE_RAD = 0.33;
const LOCK_SLIP_SHARE = 0.35;
const KINEMATIC_BLEND_PER_S = 45;
/** Di bawah KINEMATIC_MS murni kinematik, di atas DYNAMIC_MS murni dinamik (tanpa getar dari diam). */
const KINEMATIC_MS = 4;
const DYNAMIC_MS = 9;

// Bodi (visual)
const PITCH_RAD_PER_G = 0.01;
const ROLL_RAD_PER_G = 0.01;
const MAX_BODY_RAD = (3 * Math.PI) / 180;

export type ErsDeploy = 'harvest' | 'auto' | 'overtake';

export interface CarInput {
  steer: number;
  throttle: number;
  brake: number;
}

/** Kondisi sekitar untuk satu substep. `battery` diubah di tempat oleh stepCar. */
export interface CarEnv {
  /** Pengali grip: ban × cuaca × permukaan. */
  grip: number;
  massKg: number;
  powerFactor: number;
  /** Batas kecepatan (safety car, rusak, ban salah); Infinity = tidak ada. */
  capKmh: number;
  /** Hambatan sebanding kecepatan (rumput), per detik. */
  dragPerS: number;
  ers: ErsDeploy;
  battery: number;
  manualGear: number | null;
  drsAllowed: boolean;
  /** > 0 di rumput & kerikil: dorongan minimum (m/s²) maju dan mundur supaya mobil tidak terjebak. */
  looseGroundPush: number;
}

export interface CarState {
  /** Id pembalap pemilik state; -1 = harus disamakan ulang dari DriverState. */
  id: number;
  vx: number;
  vy: number;
  yawRate: number;
  psi: number;
  steer: number;
  /** Sudut roda depan (rad), positif = kiri. */
  delta: number;
  gear: number;
  rpm: number;
  shiftTimer: number;
  drs: boolean;
  axG: number;
  ayG: number;
  pitch: number;
  roll: number;
  gripUsage: number;
  /** Pedal sebenarnya (0..1) setelah gerak kaki. */
  throttle: number;
  brake: number;
  /** 0 = roda menggigit, 1 = as itu terkunci / spin. */
  slideFront: number;
  slideRear: number;
  reverse: boolean;
  /** Rem sudah dilepas sejak berhenti, jadi tekanan berikutnya = mundur. */
  reverseArmed: boolean;
  /** Porsi gaya rem di as depan (brake balance) pada pengereman terakhir. */
  brakeFrontShare: number;
  /** Suhu cakram rem (°C) as depan & belakang. */
  discFrontC: number;
  discRearC: number;
  /** Nilai terakhir yang ditulis ke DriverState; beda = diubah pihak lain (tabrakan, pagar, dsb). */
  lastSpeedKmh: number;
  lastLateral: number;
  lastHeading: number;
}

export function createCarState(): CarState {
  return {
    id: -1, vx: 0, vy: 0, yawRate: 0, psi: 0, steer: 0, delta: 0, gear: 1, rpm: IDLE_RPM, shiftTimer: 0,
    drs: false, axG: 0, ayG: 0, pitch: 0, roll: 0, gripUsage: 0, throttle: 0, brake: 0, slideFront: 0, slideRear: 0, reverse: false, reverseArmed: false, brakeFrontShare: 0.5, discFrontC: DISC_START_C, discRearC: DISC_START_C, lastSpeedKmh: 0, lastLateral: 0, lastHeading: 0,
  };
}

/** Sudut ke rentang -π..π. */
export const wrapAngle = (a: number): number => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

/** Laju menyamping terhadap jalan (m/s, positif = kanan). */
const lateralOf = (car: CarState): number => -(car.vx * Math.sin(car.psi) + car.vy * Math.cos(car.psi));

const clamp = (v: number, min: number, max: number): number => (v < min ? min : v > max ? max : v);

/** DriverState tetap sumber kebenaran: serap perubahan dari luar (atau ambil alih mobil baru). */
export function syncCar(
  car: CarState,
  d: { id: number; speedKmh: number; lateralVelocity: number; headingOffset: number },
  kappa: number
): void {
  const fresh = car.id !== d.id;
  if (!fresh && d.speedKmh === car.lastSpeedKmh && d.lateralVelocity === car.lastLateral && d.headingOffset === car.lastHeading) return;
  const speed = Math.max(0, d.speedKmh / 3.6);
  const before = car.lastSpeedKmh / 3.6;
  if (fresh || before < 0.1) {
    car.vx = speed;
    car.vy = 0;
  } else {
    car.vx *= speed / before;
    car.vy *= speed / before;
  }
  car.psi = wrapAngle(fresh ? d.headingOffset : car.psi + d.headingOffset - car.lastHeading);
  // Impuls samping ditambahkan sebagai kecepatan tegak lurus jalan, ke mana pun hidung menghadap
  if (fresh || d.lateralVelocity !== car.lastLateral) {
    const impulse = d.lateralVelocity - lateralOf(car);
    car.vx -= impulse * Math.sin(car.psi);
    car.vy -= impulse * Math.cos(car.psi);
  }
  if (fresh) {
    Object.assign(car, createCarState(), { id: d.id, vx: car.vx, vy: car.vy, psi: car.psi });
    car.yawRate = kappa * car.vx;
    car.gear = autoGearFor(d.speedKmh);
  }
}

/**
 * Benturan pembatas di sisi `side` (1 = kanan) dengan laju tegak lurus `impactMs`: mobil memantul, badan bergesek, dan
 * ujung yang menyentuh didorong menjauh. Tabrakan tegak lurus tidak meluruskan mobil. Mengembalikan kecepatan (km/h).
 */
export function hitWall(car: CarState, side: number, impactMs: number, bounce: number, friction: number): number {
  const sin = Math.sin(car.psi);
  const cos = Math.cos(car.psi);
  const along = car.vx * cos - car.vy * sin;
  const kept = Math.sign(along) * Math.max(0, Math.abs(along) - friction * (1 + bounce) * impactMs);
  const lateral = -side * impactMs * bounce;
  car.vx = kept * cos - lateral * sin;
  car.vy = -kept * sin - lateral * cos;
  // sin < 0 = hidung ke kanan; sisi yang menempel rata tidak memutar mobil
  const lever = clamp((-side * sin) / WALL_FLAT_SIN, -1, 1) * cos;
  car.yawRate = clamp(car.yawRate * 0.5 + side * lever * WALL_SPIN_PER_MS * impactMs, -WALL_SPIN_MAX, WALL_SPIN_MAX);
  car.lastSpeedKmh = Math.hypot(car.vx, car.vy) * 3.6;
  car.lastLateral = lateral;
  return car.lastSpeedKmh;
}

export function autoGearFor(speedKmh: number): number {
  let g = 1;
  while (g < 8 && rpmAt(speedKmh, g) >= (g === 1 ? UPSHIFT_FIRST_RPM : UPSHIFT_RPM)) g++;
  return g;
}

export const rpmAt = (speedKmh: number, gear: number): number => (speedKmh / GEAR_REDLINE_KMH[gear]) * MAX_RPM;

/** Pengali tenaga supaya laju puncak mobil = `topKmh`: di laju puncak tenaga sebanding v³. */
export const teamPowerFactor = (topKmh: number): number => (topKmh / BASE_TOP_KMH) ** 3;

export function groundEffect(speedMs: number): number {
  return 1 + GROUND_EFFECT_MAX * Math.min(1, (speedMs / GROUND_EFFECT_FULL_MS) ** 2);
}

export function downforceN(speedMs: number, drs: boolean): number {
  return 0.5 * AIR_DENSITY * FRONTAL_AREA_M2 * (drs ? CL_DRS : CL) * groundEffect(speedMs) * speedMs * speedMs;
}

export function dragN(speedMs: number, drs: boolean): number {
  return 0.5 * AIR_DENSITY * FRONTAL_AREA_M2 * (drs ? CD_DRS : CD) * speedMs * speedMs;
}

/** Magic Formula Pacejka ternormalisasi (-1..1), puncak tepat di `peak`. */
function pacejka(slip: number, peak: number, c: number): number {
  const b = Math.tan(Math.PI / (2 * c)) / peak;
  return Math.sin(c * Math.atan(b * slip));
}
export const pacejkaLateral = (slipRad: number, peakSlipRad = PEAK_SLIP_RAD): number => pacejka(slipRad, peakSlipRad, PACEJKA_C_LAT);
export const pacejkaLongitudinal = (slipRatio: number): number => pacejka(slipRatio, PEAK_SLIP_RATIO, PACEJKA_C_LONG);
/** Puncak kurva longitudinal: titik kerja TC & ABS. */
const PEAK_LONG = pacejkaLongitudinal(PEAK_SLIP_RATIO);

/** Gaya puncak satu ban (N) untuk beban Fz, sebelum pengali grip. */
function tyrePeakN(fz: number): number {
  return TYRE_MU * fz * clamp(1 - TYRE_LOAD_SENSITIVITY * (fz / TYRE_LOAD_REF_N - 1), 0.7, 1.1);
}

/** Sisa gaya pada satu arah saat arah lain sudah memakai `used` dari puncak `peak` (elips gesek). */
export function ellipseRemainder(peak: number, used: number): number {
  const u = peak > 0 ? Math.min(1, Math.abs(used) / peak) : 1;
  return peak * Math.sqrt(1 - u * u);
}

/** Beban empat roda (N) ke `out` [depan-kiri, depan-kanan, belakang-kiri, belakang-kanan]. */
export function wheelLoads(massKg: number, downforce: number, ax: number, ay: number, out: number[] = [0, 0, 0, 0]): number[] {
  const front = massKg * G * WEIGHT_FRONT + downforce * AERO_FRONT - (massKg * ax * CG_HEIGHT_M) / WHEELBASE_M;
  const rear = massKg * G * (1 - WEIGHT_FRONT) + downforce * (1 - AERO_FRONT) + (massKg * ax * CG_HEIGHT_M) / WHEELBASE_M;
  // ay positif (kiri) memindahkan beban ke roda kanan; depan menanggung 52%
  const lateral = (massKg * ay * CG_HEIGHT_M) / TRACK_WIDTH_M;
  out[0] = Math.max(0, front / 2 - lateral * 0.52);
  out[1] = Math.max(0, front / 2 + lateral * 0.52);
  out[2] = Math.max(0, rear / 2 - lateral * 0.48);
  out[3] = Math.max(0, rear / 2 + lateral * 0.48);
  return out;
}

const loads = [0, 0, 0, 0];

/**
 * Sudut roda depan untuk input setir -1..1. Lock penuh = sudut tikungan sekuat grip + sisa slip supaya ban depan
 * mendekati puncaknya, jadi mengecil saat cepat. Porsi slip baru terasa di ujung setir (pangkat empat) sehingga
 * input sebagian ≈ porsi grip yang sama (tidak peka berlebih di kecepatan tinggi).
 */
export function wheelAngle(steer: number, speedMs: number, maxLatAccel: number): number {
  const v = Math.max(speedMs, 8);
  const angle = steer * Math.atan((WHEELBASE_M * maxLatAccel) / (v * v)) + Math.sign(steer) * steer ** 4 * PEAK_SLIP_RAD * LOCK_SLIP_SHARE;
  return clamp(angle, -MAX_WHEEL_ANGLE_RAD, MAX_WHEEL_ANGLE_RAD);
}

/** Batas percepatan menikung (m/s²) yang dipakai untuk lock setir & kontrol stabilitas. */
export function maxLateralAccel(speedMs: number, grip: number, massKg: number): number {
  wheelLoads(massKg, downforceN(speedMs, false), 0, 0, loads);
  return (grip * (tyrePeakN(loads[0]) * 2 + tyrePeakN(loads[2]) * 2 * REAR_MU)) / massKg;
}

const approach = (value: number, target: number, rateIn: number, rateOut: number, dt: number): number =>
  value + clamp(target - value, -rateOut * dt, rateIn * dt);

/** Daya gigit cakram karbon: lemah saat dingin, penuh di jendela kerjanya, lalu fading. */
export function discBite(tempC: number): number {
  if (tempC < DISC_WORK_C) return DISC_COLD_BITE + (1 - DISC_COLD_BITE) * clamp((tempC - DISC_COLD_C) / (DISC_WORK_C - DISC_COLD_C), 0, 1);
  return Math.max(DISC_FADE_BITE, 1 - Math.max(0, tempC - DISC_FADE_C) * DISC_FADE_PER_C);
}

const discTemp = (tempC: number, powerW: number, capacity: number, speed: number, dt: number): number =>
  tempC + (powerW / capacity - (tempC - DISC_AIR_C) * (DISC_COOL_BASE + DISC_COOL_PER_MS * speed)) * dt;

/**
 * Injakan gas dari tombol yang hanya 0/1: di jalan licin kaki menahan gas sebatas sisa grip roda belakang, di aspal
 * kering tetap penuh. Kaki mengira ban masih cocok dengan cuacanya, jadi ban kering di genangan tetap bisa spin.
 */
export function buttonThrottle(steer: number, speedMs: number, grip: number, massKg: number): number {
  const slippery = clamp((FOOT_DRY_GRIP - grip) / FOOT_DRY_BLEND, 0, 1);
  if (slippery === 0) return 1;
  const w = wheelLoads(massKg, downforceN(speedMs, false), 0, 0);
  const peak = Math.max(grip, FOOT_MIN_GRIP) * REAR_MU * 2 * tyrePeakN(w[2]) * PEAK_LONG;
  const room = ellipseRemainder(peak, peak * FOOT_LATERAL_SHARE * Math.min(1, Math.abs(steer))) * FOOT_MARGIN;
  const engine = Math.min(MAX_DRIVE_N, (ICE_POWER_W + MGUK_POWER_W) / Math.max(speedMs, 8));
  return 1 + (Math.min(1, (room / engine) ** (1 / PEDAL_CURVE)) - 1) * slippery;
}

/**
 * Tekanan pedal dari tombol rem yang hanya 0/1, seperti kaki pembalap: penuh di kecepatan tinggi, dikurangi saat downforce
 * habis, dan dilepas bertahap saat setir dibelokkan (trail braking). Bukan ABS: roda tetap mengunci bila gripnya kurang.
 */
export function buttonBrake(steer: number, speedMs: number, grip: number): number {
  const bySpeed = FOOT_LOW_SPEED + (1 - FOOT_LOW_SPEED) * Math.min(1, speedMs / FOOT_FULL_MS);
  return clamp(bySpeed * (1 - FOOT_TRAIL_OFF * Math.min(1, Math.abs(steer))) * Math.min(1, grip), 0, 1);
}

/** Mundur baru aktif bila rem dilepas lalu ditekan lagi saat mobil sudah diam; gas mengembalikannya ke maju. */
function updateReverse(car: CarState, input: CarInput, loose: boolean): void {
  if (input.throttle > 0) car.reverse = false;
  else if (loose && input.brake > 0 && Math.hypot(car.vx, car.vy) < LOOSE_REVERSE_BELOW_MS) car.reverse = true;
  if (Math.hypot(car.vx, car.vy) > STANDSTILL_MS) car.reverseArmed = false;
  else if (input.brake === 0) car.reverseArmed = true;
  else if (car.reverseArmed && input.throttle === 0) car.reverse = true;
}

function updateSteer(car: CarState, target: number, dt: number): void {
  const towardCenter = Math.abs(target) < Math.abs(car.steer) || target * car.steer < 0;
  const highSpeed = clamp((car.vx * 3.6 - STEER_SLOWDOWN_START_KMH) / (STEER_SLOWDOWN_FULL_KMH - STEER_SLOWDOWN_START_KMH), 0, 1);
  const rateIn = STEER_RATE_IN + (STEER_RATE_IN_HIGH_SPEED - STEER_RATE_IN) * highSpeed;
  const maxStep = (towardCenter ? STEER_RATE_OUT : rateIn) * dt;
  car.steer += clamp(target - car.steer, -maxStep, maxStep);
}

function updateGear(car: CarState, throttle: number, manualGear: number | null, dt: number): void {
  const kmh = Math.abs(car.vx) * 3.6;
  car.shiftTimer = Math.max(0, car.shiftTimer - dt);
  if (manualGear !== null) car.gear = manualGear;
  else if (car.shiftTimer === 0) {
    const g = car.gear;
    let next = g;
    if (g < 8 && rpmAt(kmh, g) >= (g === 1 ? UPSHIFT_FIRST_RPM : UPSHIFT_RPM)) next = g + 1;
    else if (g > 1 && rpmAt(kmh, g - 1) < (g === 2 ? DOWNSHIFT_TO_FIRST_RPM : DOWNSHIFT_RPM)) next = g - 1;
    if (next !== g) {
      car.gear = next;
      car.shiftTimer = SHIFT_MIN_SEC;
    }
  }
  car.rpm = clamp(Math.max(rpmAt(kmh, car.gear), IDLE_RPM + throttle * 5000), IDLE_RPM, MAX_RPM);
}

/** Porsi tenaga mesin terhadap puncak menurut putaran. */
function torqueCurve(rpm: number): number {
  if (rpm < 10500) return 0.35 + (0.65 * rpm) / 10500;
  return rpm > 12500 ? 1 - (0.05 * (rpm - 12500)) / 2500 : 1;
}

/** Gaya dorong mesin + MGU-K di roda (N); sekaligus mengisi/menguras baterai. */
function driveForce(car: CarState, throttle: number, env: CarEnv, dt: number): number {
  let mguk = 0;
  if (env.ers === 'harvest') env.battery += ERS_HARVEST_CHARGE_PER_S * dt;
  else if (env.battery > 0 && throttle > 0) {
    mguk = env.ers === 'overtake' ? MGUK_POWER_W : MGUK_AUTO_W;
    env.battery -= (env.ers === 'overtake' ? ERS_DRAIN_PER_S : ERS_AUTO_DRAIN_PER_S) * throttle * dt;
  }
  env.battery = clamp(env.battery, 0, 100);
  // Harvest memakai sebagian tenaga mesin untuk mengisi baterai
  const ice = ICE_POWER_W * torqueCurve(car.rpm) * (env.ers === 'harvest' ? 0.95 : 1);
  if (rpmAt(Math.abs(car.vx) * 3.6, car.gear) >= MAX_RPM) return 0;
  return Math.min(MAX_DRIVE_N, (ice + mguk) / Math.max(Math.abs(car.vx), 8)) * env.powerFactor * throttle ** PEDAL_CURVE;
}

/**
 * Gaya satu as (N) dari permintaan memanjang `fx` dan gaya samping murni ban. Selama masih dalam lingkaran gesek ban
 * menggigit; lewat dari itu roda terkunci/spin dan gayanya berbalik melawan arah luncuran (setir tidak lagi berpengaruh).
 */
function axleForce(fx: number, pureY: number, peak: number, slide: number, slipAngle: number, slipRatio: number, out: AxleForce): void {
  const grip = peak * PEAK_LONG;
  const held = clamp(fx, -grip, grip);
  const roomY = grip > 0 ? ellipseRemainder(peak, held / PEAK_LONG) : 0;
  const slideAngle = Math.atan2(Math.sin(slipAngle), slipRatio * Math.max(Math.cos(slipAngle), 0.1));
  out.x = held + (Math.sign(fx) * SLIDE_GRIP * peak * Math.cos(slideAngle) - held) * slide;
  const biteY = clamp(pureY, -roomY, roomY);
  out.y = biteY + (SLIDE_GRIP * peak * Math.sin(slideAngle) - biteY) * slide;
}

interface AxleForce { x: number; y: number }
const frontForce: AxleForce = { x: 0, y: 0 };
const rearForce: AxleForce = { x: 0, y: 0 };

/** Roda mulai meluncur bila gaya yang diminta melewati grip, dan menggigit lagi setelah permintaannya turun. */
function nextSlide(slide: number, demand: number, peak: number, dt: number): number {
  const grip = peak * PEAK_LONG * (slide > 0.5 ? REGRIP_SHARE : 1);
  return approach(slide, Math.abs(demand) > grip ? 1 : 0, SLIDE_RATE_PER_S, SLIDE_RATE_PER_S, dt);
}

/** Satu substep (dt <= PHYSICS_DT). Mengembalikan n_dot (m/s, positif = kanan). `psi` diputar tanpa kelengkungan jalan. */
export function stepCar(car: CarState, input: CarInput, env: CarEnv, dt: number): number {
  const m = env.massKg;
  updateReverse(car, input, env.looseGroundPush > 0);
  updateSteer(car, input.steer, dt);
  car.throttle = approach(car.throttle, input.throttle, THROTTLE_RATE_IN, THROTTLE_RATE_OUT, dt);
  car.brake = approach(car.brake, car.reverse ? 0 : input.brake, BRAKE_RATE_IN, BRAKE_RATE_OUT, dt);
  updateGear(car, car.throttle, env.manualGear, dt);
  if (!env.drsAllowed || input.brake > 0 || input.throttle < 0.95 || Math.abs(car.steer) > 0.25) car.drs = false;
  else if (Math.abs(car.steer) < 0.1) car.drs = true;

  const v = car.vx;
  const speed = Math.hypot(v, car.vy);
  const forward = v < 0 ? -1 : 1;
  // Memakai `loads` untuk beban statis, jadi dihitung sebelum beban dinamis di bawah
  const ayMax = maxLateralAccel(speed, env.grip, m);
  wheelLoads(m, downforceN(speed, car.drs), car.axG * G, car.ayG * G, loads);
  const loadF = loads[0] + loads[1];
  const loadR = loads[2] + loads[3];
  const peakF = env.grip * (tyrePeakN(loads[0]) + tyrePeakN(loads[1]));
  const peakR = env.grip * REAR_MU * (tyrePeakN(loads[2]) + tyrePeakN(loads[3]));

  const vRef = Math.max(Math.abs(v), DYNAMIC_MS);
  const travelF = Math.atan2(car.vy + CG_TO_FRONT_M * car.yawRate, vRef);
  const travelR = Math.atan2(car.vy - CG_TO_REAR_M * car.yawRate, vRef);
  car.delta = -wheelAngle(car.steer, speed, ayMax);
  // Setir balas: roda boleh diputar sejauh arah luncuran, sebesar yang dipegang pemain
  if (v > 0 && car.steer * travelF < 0) {
    car.delta = clamp(car.delta + Math.abs(car.steer) * travelF, -MAX_WHEEL_ANGLE_RAD, MAX_WHEEL_ANGLE_RAD);
  }
  const slipF = forward * car.delta - travelF;
  const slipR = -travelR;

  let fxF = 0;
  let fxR = 0;
  let heatF = 0;
  let heatR = 0;
  let resist = dragN(speed, car.drs) + ROLLING_RESISTANCE * (loadF + loadR) + env.dragPerS * speed * m;
  if (car.reverse) {
    const loose = env.looseGroundPush > 0;
    if (v > -(loose ? LOOSE_REVERSE_TOP_MS : REVERSE_TOP_MS)) fxR = -(loose ? env.looseGroundPush : REVERSE_ACCEL_MS2) * m * input.brake;
  } else {
    if (car.brake > 0) {
      // Depan hidrolik murni. Belakang brake-by-wire: MGU-K memanen dulu, sisanya cakram, jadi totalnya tetap sesuai pedal
      const demand = BRAKE_MAX_N * car.brake;
      const bias = BRAKE_BIAS_LIGHT + (BRAKE_BIAS_FULL - BRAKE_BIAS_LIGHT) * car.brake;
      const rear = demand * (1 - bias);
      const harvest = env.battery < 100 && speed > 1 ? Math.min(rear, MGUK_POWER_W / speed) : 0;
      const front = demand * bias * discBite(car.discFrontC);
      const rearDisc = (rear - harvest) * discBite(car.discRearC);
      car.brakeFrontShare = front / (front + harvest + rearDisc);
      fxF = -forward * front;
      fxR = -forward * (harvest + rearDisc);
      heatF = front * speed;
      heatR = rearDisc * speed;
      env.battery = Math.min(100, env.battery + ((ERS_BRAKE_CHARGE_PER_S * harvest * speed) / MGUK_POWER_W) * dt);
    }
    if (car.throttle > 0) fxR += driveForce(car, car.throttle, env, dt);
    else {
      resist += ENGINE_BRAKE_N;
      if (env.ers === 'harvest') driveForce(car, 0, env, dt);
    }
  }
  const overKmh = speed * 3.6 - Math.min(env.capKmh, env.manualGear !== null ? GEAR_REDLINE_KMH[car.gear] : Infinity);
  if (overKmh >= 0 && fxR > 0) fxR = 0;
  if (overKmh > 1) resist += LIMITER_BRAKE_N;

  // Roda terkunci tidak menggesek cakram, hanya menggerus ban
  car.discFrontC = discTemp(car.discFrontC, heatF * (1 - car.slideFront), DISC_HEAT_FRONT, speed, dt);
  car.discRearC = discTemp(car.discRearC, heatR * (1 - car.slideRear), DISC_HEAT_REAR, speed, dt);
  car.slideFront = nextSlide(car.slideFront, fxF, peakF, dt);
  car.slideRear = nextSlide(car.slideRear, fxR, peakR, dt);
  // Roda spin masih berputar maju (gaya samping tersisa); roda terkunci hanya terseret
  axleForce(fxF, peakF * pacejkaLateral(slipF), peakF, car.slideFront, slipF, 1, frontForce);
  axleForce(fxR, peakR * pacejkaLateral(slipR, REAR_PEAK_SLIP_RAD), peakR, car.slideRear, slipR, fxR * forward > 0 ? SPIN_SLIP_RATIO : 1, rearForce);
  if (car.throttle > 0 && !car.reverse && car.brake === 0 && speed < TRACTION_FLOOR_BELOW_MS && overKmh < 0) {
    const floor = Math.max(TRACTION_FLOOR_MS2, env.looseGroundPush) * m;
    const turning = Math.min(1, Math.abs(car.steer) / TRACTION_FLOOR_STEER_FULL);
    const cap = floor + (Math.min(floor, peakR * TRACTION_FLOOR_GRIP_SHARE) - floor) * turning;
    rearForce.x = Math.max(rearForce.x, cap * car.throttle);
  }
  // Mundur di tanah lepas tidak dibatasi grip ban
  if (car.reverse && env.looseGroundPush > 0) rearForce.x = Math.min(rearForce.x, fxR);

  const sin = Math.sin(car.delta);
  const cos = Math.cos(car.delta);
  const fyFront = frontForce.y * cos + frontForce.x * sin;
  const drive = frontForce.x * cos + rearForce.x - frontForce.y * sin;
  // Hambatan melawan arah gerak sebenarnya, juga saat mobil meluncur menyamping
  const along = speed > 0.01 ? resist / speed : 0;
  const ax = (drive - along * v) / m;
  const ay = (fyFront + rearForce.y - along * car.vy) / m;

  const yawMoment = CG_TO_FRONT_M * fyFront - CG_TO_REAR_M * rearForce.y;
  const nextVx = v + (ax + car.vy * car.yawRate) * dt;
  // Rem & hambatan berhenti di nol, tidak mendorong mobil ke arah sebaliknya
  const pushing = car.reverse ? fxR < 0 : car.throttle > 0;
  car.vx = !pushing && Math.abs(v) < DYNAMIC_MS && nextVx * v <= 0 ? 0 : nextVx;
  car.vy += (ay - v * car.yawRate) * dt;
  car.yawRate += (yawMoment / YAW_INERTIA_KGM2) * dt;
  blendKinematic(car, dt);
  car.psi = wrapAngle(car.psi + car.yawRate * dt);

  updateTelemetry(car, ax, ay, dt);
  const usedF = Math.hypot(frontForce.y / (peakF || 1), (0.6 * frontForce.x) / (peakF || 1));
  car.gripUsage = speed < 1 ? 0 : Math.max(usedF, Math.abs(slipF) / PEAK_SLIP_RAD, Math.abs(slipR) / PEAK_SLIP_RAD, 1.3 * Math.max(car.slideFront, car.slideRear));

  return lateralOf(car);
}

/** Kecepatan rendah mengikuti geometri setir (kinematik), supaya mobil pelan tidak bergetar. */
function blendKinematic(car: CarState, dt: number): void {
  const kin = clamp((DYNAMIC_MS - Math.hypot(car.vx, car.vy)) / (DYNAMIC_MS - KINEMATIC_MS), 0, 1);
  if (kin === 0) return;
  const r = (car.vx * Math.tan(car.delta)) / WHEELBASE_M;
  const k = kin * Math.min(1, KINEMATIC_BLEND_PER_S * dt);
  car.yawRate += (r - car.yawRate) * k;
  car.vy += (r * CG_TO_REAR_M - car.vy) * k;
}

function updateTelemetry(car: CarState, ax: number, ay: number, dt: number): void {
  // Perpindahan beban lewat suspensi tidak seketika
  const k = Math.min(1, dt * 20);
  car.axG += (ax / G - car.axG) * k;
  car.ayG += (ay / G - car.ayG) * k;
  // Pitch positif = hidung naik (squat), roll positif = sisi kanan naik
  car.pitch = clamp(car.axG * PITCH_RAD_PER_G, -MAX_BODY_RAD, MAX_BODY_RAD);
  car.roll = clamp(-car.ayG * ROLL_RAD_PER_G, -MAX_BODY_RAD, MAX_BODY_RAD);
}
