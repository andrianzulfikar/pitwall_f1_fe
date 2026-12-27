import { DEFAULT_TOTAL_LAPS, F1_TEAMS, gridIndexOf, MAX_TOTAL_LAPS } from '../core/config';
import { brokenParts, CarPart, hitPart } from './CarDamage';
import { planWeather, seededRandom, WeatherChange } from './RaceWeather';
import { FREE_WARNINGS, judgeContact, MAX_PENALTY_SEC, PENALTY_SEC, RULING_SHOWN_SEC, SHUNTED_SEC } from './Stewards';
import { AI_LEVEL_SPEED, type AiLevel, DEFAULT_AI_LEVEL, aiCornerBonus, aiTopKmh, AiTrack, AiTraffic, aiSpeed, aiSteer, driverForm, type DriverForm } from './AiDriver';
import { pitBayBlend } from './PitBays';
import { buttonThrottle, CAR_MASS_KG, teamPowerFactor, createCarState, hitWall, PHYSICS_DT, stepCar, syncCar, wrapAngle, type CarEnv, type CarInput } from './CarPhysics';
import { findTurns, nextTurn, Turn } from './DriveGuide';

export type TyreCompound = 'S' | 'M' | 'H' | 'I' | 'W';
export type PaceMode = 'save' | 'balanced' | 'push';
export type ErsMode = 'harvest' | 'auto' | 'overtake';
export type PitState = 'track' | 'pit_in' | 'pit_box' | 'pit_out';
/** `formation` = pemanasan sebelum hitung mundur, tidak dihitung: lap kualifikasi (bila ada) lalu langsung satu lap formasi. */
export type RacePhase = 'formation' | 'countdown' | 'racing' | 'finished';

/** Tahap pemanasan satu mobil: tiap mobil pindah sendiri saat melewati garis, jadi tidak ada yang berhenti menunggu. */
export type WarmupStage = 'quali' | 'formation' | 'grid';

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
  /** Pemain sudah menentukan ban pit stop berikutnya; tanpa ini pilihannya ditampilkan di pit. */
  tyreChosen?: boolean;
  /** Kerusakan tiap komponen (0..1); kosong = mulus. */
  parts?: Partial<Record<CarPart, number>>;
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
  /** Laporan pemain lain berhenti datang: posisinya di layar ini tidak bisa dipercaya. */
  peerStale?: boolean;
  /** Pemain lain sudah menyelesaikan kualifikasinya menurut layarnya sendiri; `totalProgress` di sini hasil proyeksi. */
  peerQualiDone?: boolean;
  /** Laju (km/h) mobil pemain lain di jalan pit pada layar ini; bisa beda dari `speedKmh` kirimannya saat ia mengejar. */
  pitShownKmh?: number;
  /** Waktu lokal (ms) saat finis; kosong = belum finis. Menentukan urutan finis. */
  finishedAt?: number;
  /** Lap kualifikasi terbaik (ms, waktu simulasi); kosong = belum punya catatan waktu. */
  qualiMs?: number;
  /** Garis start terakhir yang dilewati saat kualifikasi (0 = awal lap pertama), dan waktunya (dtk). */
  qualiLine?: number;
  qualiLineSec?: number;
  /** Waktu lokal (ms) mobil ini masuk area grid di akhir lap formasi; tanpa kualifikasi menentukan urutan grid. Sejak itu mobil berjalan sendiri ke kotaknya. */
  formationAt?: number;
  /** Kotak grid (0 = pole) yang sedang dituju, dan sudah berhenti di sana. */
  gridSlot?: number;
  gridParked?: boolean;
  targetLaneOffset?: number;
  /** Jumlah pit stop yang sudah selesai. */
  pitStops?: number;
  /** Penalti (dtk) yang belum dijalani: mobil diam selama itu sebelum kru bekerja, atau ditambahkan ke waktu finis. */
  penaltySec?: number;
  /** Banyaknya tabrakan yang salahnya sendiri, dan sisa waktu (dtk) keputusan terakhir tampil. */
  offences?: number;
  rulingSec?: number;
  /** Ban habis: wajib pit walau bodinya utuh. */
  tyresGone?: boolean;
  /** Lama (dtk) tertahan di jalan pit setelah keluar teluk, dan id mobil pemain lain yang sudah terlalu lama menahan (tidak ditunggu lagi). */
  pitHeldSec?: number;
  pitIgnored?: number[];
}

/** Yang sudah finis di depan menurut waktu finis, sisanya menurut jarak tempuh. */
export function compareRacePosition(a: DriverState, b: DriverState): number {
  const fa = a.finishedAt ?? Infinity;
  const fb = b.finishedAt ?? Infinity;
  return fa === fb ? b.totalProgress - a.totalProgress : fa - fb;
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
  /** Tidak ada di simpanan lama. */
  rainActive?: boolean;
  rainPeakPct?: number;
  weatherPlan?: WeatherChange[];
  drivers: DriverState[];
  radio: RadioMessage;
}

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

/** Grip rumput = porsi dari grip aspal di kecepatan sama: jelas lebih licin, tapi mobil masih bisa dikendalikan. */
const GRASS_GRIP_RATIO = 0.45;
/**
 * Hambatan rumput per detik, sebanding kecepatan (200 km/h → ~22 km/h/s).
 * Dulu nilai tetap 22 km/h/s menyamai dorongan mesin di kecepatan rendah, jadi mobil tak bisa jalan dari rumput.
 */
const GRASS_DRAG_PER_S = 0.11;
/** Kerikil: hambatan ±3x rumput dan lebih licin (rem kurang efektif, jadi hambatan harus menutupinya); hambatannya sebanding kecepatan supaya mobil diam selalu bisa keluar. */
const GRAVEL_GRIP_RATIO = 0.38;
const GRAVEL_DRAG_PER_S = 0.35;
/** Dorongan minimum (m/s²) di rumput & kerikil di bawah 60 km/h: mobil yang terjebak cepat kembali ke aspal, maju maupun mundur. */
const OFF_TRACK_PUSH_MS2 = 8;
/** Lapisan air hanya membuat ban meluncur di aspal; di rumput & kerikil grip ban tidak turun lebih dari ini. */
const OFF_TRACK_MIN_TYRE_GRIP = 0.7;
export const KERB_WIDTH_M = 1.3;
const KERB_GRIP = 0.82;
/** Grip relatif per kompon ban (aspal kering). */
const COMPOUND_GRIP: Record<TyreCompound, number> = { S: 1.06, M: 1.0, H: 0.95, I: 0.82, W: 0.77 };
/**
 * Grip menurut genangan air: pasangan [air %, grip], M kering = 1. Disetel lewat waktu lap terhadap lap kering, mengikuti
 * patokan Pirelli: ban kering kalah dari I mulai 110-112% (grip 0,83) dan I kalah dari W mulai 118% (grip 0,745).
 */
const WATER_GRIP: Record<'slick' | 'I' | 'W', Array<[number, number]>> = {
  slick: [[0, 1], [5, 1], [28, 0.82], [45, 0.64], [85, 0.42]],
  I: [[0, 0.82], [28, 0.83], [45, 0.8], [65, 0.745], [85, 0.64]],
  W: [[0, 0.77], [28, 0.78], [65, 0.745], [85, 0.7]],
};
/** Ban di luar jendela suhu kehilangan grip (dingin/overheat). */
const TYRE_TEMP_IDEAL_C = 95;
const TYRE_TEMP_GRIP_LOSS_PER_C = 0.006;
const TYRE_TEMP_MAX_LOSS = 0.15;

export type TrackSurface = 'asphalt' | 'kerb' | 'grass' | 'gravel';

/** Bit data pinggir trek per sampel lap: kerikil & dinding ban, per sisi. */
export const RUNOFF_GRAVEL_LEFT = 1;
export const RUNOFF_GRAVEL_RIGHT = 2;
export const RUNOFF_TYRES_LEFT = 4;
export const RUNOFF_TYRES_RIGHT = 8;
/** Posisi lap ini di dalam terowongan: dinding rapat di kedua sisi. */
export const RUNOFF_TUNNEL = 16;
/** Jarak dinding terowongan dari tepi aspal (m); pusat mobil berhenti setengah lebar mobil sebelumnya. */
export const TUNNEL_WALL_GAP_M = 2.5;
const CAR_HALF_WIDTH_M = 1.1;

/** DRS: hanya bila lintasan sejauh ini ke depan (m) cukup lurus (radius > 400 m). */
const DRS_LOOKAHEAD_M = [0, 50, 100, 150];
const DRS_MAX_CURVATURE = 1 / 400;
const DRS_MIN_KMH = 100;
const DRS_MAX_WATER_PCT = 10;
/** Batas kecepatan dasar (km/h) yang dikali faktor safety car / kerusakan / ban salah. */
const LIMITED_TOP_KMH = 340;
/** Di belakang safety car semua mobil AI memakai laju dasar yang sama, apa pun timnya. */
const SAFETY_CAR_BASE_KMH = 298;

export type Weather = 'dry' | 'light' | 'heavy';
export const WEATHERS: Weather[] = ['dry', 'light', 'heavy'];
/** Air di trek (%): puncak hujan ringan / deras, batas ban kering, dan batas ban Intermediate. */
const LIGHT_RAIN_PCT = 45;
const HEAVY_RAIN_PCT = 85;
const SLICK_WATER_PCT = 28;
const HEAVY_WATER_PCT = 60;
/** Laju rata-rata balapan (m/s) untuk memperkirakan lap dari waktu; hanya untuk cuaca online, supaya sama di semua layar. */
const RACE_AVG_MS = 42;
const GRID_SPACING_M = 16;
/** Lap formasi: laju rata-rata yang memberi waktunya (m/s, pembalap pelan pun sempat), pace AI, dan suhu ban sesudahnya. */
const FORMATION_MS = 40;
/** Batas waktu lap kualifikasi terhadap lap ideal sirkuitnya: sirkuit berkelok jauh lebih lambat dari laju rata-rata di atas. */
const QUALI_LAP_RATIO = 1.9;
/** Kualifikasi: mobil pemain langsung keluar dari teluk pit, yang lain menyusul dengan jeda ini (dtk) mulai dari yang terdekat ke pintu keluar. */
const QUALI_OWN_RELEASE_SEC = 1.5;
const QUALI_FIRST_RELEASE_SEC = 4;
const QUALI_RELEASE_GAP_SEC = 1.2;
/** Lama (dtk) layar meredup, dan lama terang kembali, saat pindah dari kualifikasi ke lap pemanasan. */
export const QUALI_FADE_SEC = 1.1;
/** Suhu ban di awal lap pemanasan, dan porsi lap saat bannya sudah panas. */
const COLD_TYRE_C = 70;
const WARM_TYRES_AT = 0.75;
const FORMATION_AI_PACE = 0.8;
/** ERS mobil AI: mulai dipakai menyerang di atas sekian %, berhenti di cadangan, dan laju isi ulangnya (%/dtk). */
const AI_ERS_ATTACK_PCT = 40;
const AI_ERS_RESERVE_PCT = 15;
const AI_ERS_RECHARGE_PER_S = 1.6;
/** Area grid mulai sejauh ini (m) di belakang kotak terakhir; dari sana mobil diarahkan otomatis ke kotaknya. */
const GRID_ENTRY_M = 120;
const GRID_CRUISE_KMH = 110;
const GRID_CRAWL_KMH = 10;
const GRID_ACCEL_KMH_PER_S = 35;
const GRID_LANE_M = 4.2;
/** Laju menyamping (m/s) ke lajur kotak grid: paling banyak sekian, sebanding laju mobil, dan sedikit saat hampir berhenti. */
const GRID_LATERAL_MS = 5;
const GRID_STEER_RATIO = 0.35;
const GRID_CREEP_LATERAL_MS = 0.4;
/** Menuju grid: jarak mengekor, panjang mobil (keduanya jarak lintasan, m), dan jarak samping antar titik tengah mobil supaya tidak bersentuhan. */
const GRID_GAP_M = 14;
const GRID_ALONGSIDE_M = 9;
const GRID_SIDE_GAP_M = 2.4;
/** Suhu ban saat start balapan, sama untuk semua. */
const FORMATION_TYRE_C = 92;
/** Lewat waktu lap formasi ditambah sekian dtk, grid ditutup supaya pemain diam tidak menahan yang lain. */
const FORMATION_GRACE_SEC = 60;
/** Online: grid dari pemimpin room tak kunjung datang sekian dtk setelah batas itu, layar ini memakai urutannya sendiri. */
const FORMATION_ONLINE_FALLBACK_SEC = 5;

const PACE_FACTOR: Record<PaceMode, { speed: number; wear: number; fuel: number; temp: number }> = {
  save: { speed: 0.96, wear: 0.72, fuel: 0.78, temp: -2.0 },
  balanced: { speed: 1.0, wear: 1.0, fuel: 1.0, temp: 0.2 },
  push: { speed: 1.038, wear: 1.42, fuel: 1.28, temp: 3.0 },
};

const BASE_LAP_PROGRESS_PER_SEC = 0.022;
/** Meter simulasi per meter dunia yang digambar (lap dipersingkat dengan skala ini). */
export const WORLD_SCALE = 0.65;
const PIT_ENTRY_T = 0.87;
/** Titik berhenti baku (tanpa geometri) dan patokan `pitT` yang dikirim ke pemain lain. */
export const PIT_BOX_STOP_T = 0.52;
/** Jarak menyamping teluk baku (m) selama geometri belum dipasang. */
const PIT_BAY_OFFSET_M = 5;
/** Waktu diam di pit box; rata-rata F1 modern ~2,4-2,6 s (rekor 1,80 s McLaren, Qatar 2023). Dipakai juga animasi kru pit. */
export const PIT_STOP_DURATION_SEC = 2.6;
/** Integritas (%) pada atau di bawah ini = mobil wajib pit dan otomatis diarahkan masuk pit. */
export const MUST_PIT_INTEGRITY_PCT = 30;
/** Ban tersisa sekian (%) = wajib pit, selama masih ada lap berikutnya. */
const MUST_PIT_TYRE_LIFE = 12;
/** Keausan ban tambahan: per detik di rumput/kerikil, per putaran (spin), dan per detik roda terkunci. */
const OFF_TRACK_WEAR_PER_S = { grass: 1.2, gravel: 2 };
const OFF_TRACK_WEAR_MIN_KMH = 30;
const SPIN_WEAR = 9;
const LOCK_WEAR_PER_S = 5;
/** Hidung melewati sudut ini (rad) terhadap jalan = spin; dihitung sekali sampai mobil lurus lagi. */
const SPIN_START_RAD = 1.6;
const SPIN_END_RAD = 0.5;
/** Trek setinggi ini (m) dianggap jembatan berpagar (pagar dibangun di TracksideBuildings dengan ambang yang sama). */
export const FENCE_MIN_ELEVATION_M = 2.0;
/** Di bawah tinggi ini mobil yang keluar tepi trek tidak "jatuh". Di atas tinggi dasar Monaco (0,75 m) supaya lintasan datarnya tetap punya run-off. */
export const FALL_MIN_ELEVATION_M = 1.0;
/** Lebar kerb di luar tepi aspal (pita kerb = lebar trek + 2,6 m). */
const ROAD_EDGE_EXTRA_M = 1.3;
/** Pusat mobil paling jauh dari tepi aspal saat menempel pagar jembatan (pagar di +1,4 m, setengah lebar mobil ~1 m). */
const FENCE_INNER_M = 0.2;
/** Laju menyamping yang dipantulkan pagar, dan kecepatan yang hilang per m/s benturan. */
const FENCE_BOUNCE = 0.3;
const FENCE_SCRUB_KMH_PER_MS = 4;
const FENCE_DAMAGE_PER_MS = 0.005;
/** Jarak pusat mobil terjauh dari tepi aspal di run-off (rumput/kerikil). */
export const RUNOFF_LIMIT_M = 6.5;
/** Pembatas samping: pantulan, kecepatan hilang & kerusakan per m/s benturan. Dinding ban lebih empuk dari pagar. */
interface Wall { limitM: number; bounce: number; scrubKmhPerMs: number; damagePerMs: number }
const BRIDGE_FENCE: Wall = { limitM: FENCE_INNER_M, bounce: FENCE_BOUNCE, scrubKmhPerMs: FENCE_SCRUB_KMH_PER_MS, damagePerMs: FENCE_DAMAGE_PER_MS };
const TYRE_WALL: Wall = { limitM: RUNOFF_LIMIT_M, bounce: 0.15, scrubKmhPerMs: 3, damagePerMs: 0.0025 };
/** Papan pembatas sepanjang lap (mobil manual). */
const BARRIER: Wall = { limitM: RUNOFF_LIMIT_M, bounce: 0.2, scrubKmhPerMs: 4, damagePerMs: 0.0045 };
/** Gesekan badan mobil dengan pembatas; menempel pelan (m/s) tidak merusak. */
const WALL_FRICTION = 0.3;
const MIN_DAMAGE_IMPACT_MS = 2.5;
/** Kerusakan senggolan antar mobil: dasar, per km/h selisih laju, dan batas sekali benturan. */
/** Dua mobil berjarak lebih dari ini (m) saat beradu samping = roda dengan roda, bukan bodi. */
const WHEEL_CONTACT_M = 2.5;
/** Sinus sudut hidung terhadap pembatas: di atas ini yang kena roda, lalu sayap. */
const WALL_WHEEL_SIN = 0.12;
const WALL_NOSE_SIN = 0.4;
const CONTACT_DAMAGE = 0.03;
const CONTACT_DAMAGE_PER_KMH = 1 / 450;
const CONTACT_DAMAGE_MAX = 0.28;
/** Roda depan lepas hanya pada benturan roda sekeras ini, atau bodi yang sudah hancur. */
const WHEEL_OFF_REL_KMH = 110;
const WHEEL_OFF_BODY_DAMAGE = 0.85;
/** Di bawah laju ini setelah benturan, pemain diberi tahu cara mundur. */
const STUCK_KMH = 20;
const CAR_HALF_LENGTH_M = 2.6;
/** Mobil yang berputar sejauh ini (rad) sedang hilang kendali. */
const SPUN_RAD = 0.4;
/** Laju menyamping (m/s) yang tidak mungkin dicapai mobil. */
const LANE_JUMP_MS = 25;
/** Laju menyamping diratakan selama ini (dtk), supaya koreksi setir sesaat tidak dianggap menyerang lawan. */
const LANE_SMOOTH_SEC = 0.2;
/** Rasio panjang busur terkecil di sisi dalam tikungan (mencegah pembagian nol di hairpin). */
const MIN_ARC_RATIO = 0.3;
const TUNNEL_WALL: Wall = { limitM: TUNNEL_WALL_GAP_M - CAR_HALF_WIDTH_M, bounce: 0.2, scrubKmhPerMs: 3, damagePerMs: 0.0035 };
const FALL_GRAVITY = 24;
/** Kerusakan per meter jatuh, maksimum FALL_MAX_DAMAGE (jatuh saja tidak sampai mewajibkan pit pada mobil yang masih mulus). */
const FALL_DAMAGE_PER_M = 0.08;
const FALL_MAX_DAMAGE = 0.3;
/** Mobil yang jatuh dievakuasi marshal kembali ke tepi trek setelah jeda ini. */
const FALL_RECOVER_SEC = 1.5;
const PIT_LIMIT_KMH = 80;
/** Sisa lap sebanyak ini atau kurang: ban lunak cukup awet. */
const SOFT_LAPS = 3;
/** Balapan sependek ini tidak punya lap untuk pit stop wajib. */
const MIN_LAPS_FOR_PIT = 3;
/** Paling lama (dtk) mobil lain, yang posisinya di layar ini tertunda, boleh menahan mobil di jalan pit. */
const PIT_PEER_HOLD_SEC = 1.5;
/** Di bawah laju ini di jalan pit = sedang tertahan (merayap di belakang mobil lain pun termasuk). */
const PIT_HELD_KMH = 40;
/** Laju terbesar mobil pemain lain di layar ini saat mengejar posisi laporannya di jalan pit. */
const PEER_CATCH_UP_KMH = 110;
/** Hidung pemain paling miring (rad) yang masih bisa masuk pintu pit. */
const PIT_ENTRY_MAX_YAW = 0.7;
const PIT_STRAIGHTEN_PER_S = 5;
/** Perlambatan (m/s²) & kecepatan merayap saat masuk teluk pit. */
const PIT_BRAKE_MS2 = 14;
const PIT_CRAWL_KMH = 12;
/** Meter simulasi per meter dunia (sama dengan skala pitLaneLengthMeters di SceneManager). */
const PIT_WORLD_SCALE = 0.65;
/** Porsi grip yang dipakai panduan pemain; sisanya cadangan untuk setir yang tidak sempurna. */
const GUIDE_GRIP_SHARE = 0.8;
/** Jarak pusat ke pusat minimum antar mobil di jalan pit (m dunia; mobil ~5,5 m). */
const PIT_GAP_M = 8;
/** Selisih menyamping (m) di bawah ini = masih selajur; lebih dari lebar mobil karena mobil yang melipir serong. */
const PIT_SAME_LANE_M = 4.3;
/** Rem tegas saat mobil masuk terlalu cepat (m/s²), di jalan pit & sebelum pintu masuk. */
const PIT_ENTRY_BRAKE_MS2 = 30;
const PIT_APPROACH_BRAKE_MS2 = 22;
/** Lampu merah pintu keluar: lajur yang dijaga (m menyamping), ruang di sekitar pintu (m), dan pandangan ke belakang (s). */
const PIT_EXIT_LANE_M = 3.5;
const PIT_EXIT_CLEAR_M = 8;
const PIT_EXIT_LOOK_SEC = 3.4;
/** Lebih pelan dari ini (m/s) mobil di trek dianggap diam: yang keluar pit menghindarinya sendiri. */
const PIT_EXIT_IGNORE_MS = 5;
/** Jarak minimum (m) lajur mobil AI dari tepi aspal. */
const AI_LANE_MARGIN_M = 1.5;
/** Jarak setelah start (m) sebelum AI sepenuhnya pindah dari lajur grid ke racing line. */
const AI_MERGE_M = 500;
// shortcut: porsi pit lane tetap untuk titik tunggu pemain (ujung lurus pit sebelum menyatu), hitung dari geometri bila bentuk pit lane berubah
const PIT_EXIT_HOLD_T = 0.8;
/** Pemain online yang belum finis ditunggu paling lama sekian ms setelah pemain pertama finis. */
export const ONLINE_FINISH_TIMEOUT_MS = 60_000;

/**
 * Mesin simulasi balap F1 murni (terpisah dari Three.js dan DOM).
 * Menangani 20 pembalap, degradasi ban, BBM, ERS, AI, dan pit stop adaptif.
 */
export class RaceSimulation {
  public drivers: DriverState[] = [];
  public speedMultiplier = 1;
  public isRemoteControlled = false;
  /** Mobil pemain ini di room online; null = balapan lokal. Online selesai setelah semua pemain finis. */
  public onlineDriverId: number | null = null;
  /** Menonton room online: mobil di layar ini tidak dikirim dan tidak ikut dihitung. */
  public onlineSpectating = false;
  /** Hanya untuk balapan lokal: online tiap layar menghitung AI sendiri, jadi tingkatnya harus sama. */
  public aiLevel: AiLevel = DEFAULT_AI_LEVEL;
  /** Waktu lokal (ms) pemain online pertama finis; dasar batas tunggu pemain yang belum finis. */
  private firstOnlineFinishAt: number | null = null;
  /** Waktu lokal (ms) hitung mundur balapan ini dimulai; finis yang lebih tua milik balapan sebelumnya. */
  public raceStartedAt = 0;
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
  /** Titik berhenti (pitT) dan jarak menyamping (m, kanan positif) teluk tiap pembalap (indeks id-1); diisi SceneManager. */
  public pitBoxTs: number[] = [];
  public pitBayOffsets: number[] = [];
  public trackTempC = 32.0;
  public waterPct = 0;
  public rainActive = false;
  private rainPeakPct = HEAVY_RAIN_PCT;
  /** Cuaca berubah sendiri di tengah balapan; dinyalakan main.ts. */
  public changeableWeather = false;
  private startWeather: Weather = 'dry';
  /** Online: seed bersama dari room; tanpa itu cuaca online tidak berubah supaya semua layar tetap sama. */
  private weatherSeed: string | null = null;
  private weatherPlan: WeatherChange[] = [];
  /** Waktu lokal (ms) lampu padam menurut waktu room. */
  private lightsOutAt = 0;
  /** Tim pemain; bertahan saat `reset()`. */
  private playerTeamIndex = 0;
  public safetyCarActive = false;
  public safetyCarT = 0.05;
  public racePhase: RacePhase = 'countdown';
  public startLights = 0;
  public lightsOutTimer = 0;
  private countdownTimer = 0;
  private countdownDurationSec = 3.1;

  /** Batas (dtk) pemanasan; selama itu `countdownTimer` mengukur waktunya. */
  private formationCapSec = 0;
  /** Lap kualifikasi sebelum lap formasi pada balapan ini. */
  public qualiLaps = 0;
  /** Jam kualifikasi (dtk simulasi), dan urutan hasilnya (id); null = belum ditutup, waktu masih bisa berubah. */
  private qualiClock = 0;
  private qualiOrder: number[] | null = null;
  /** Batas (dtk) kualifikasi, sisa waktu pergantian ke lap pemanasan, dan apakah lap pemanasan sudah mulai. */
  private qualiCapSec = 0;
  private transitionSec = 0;
  private warmupLapOn = false;
  /** Urutan grid (id pembalap, pole dulu) yang dipakai balapan ini; null sebelum lap formasi selesai. */
  public gridOrder: number[] | null = null;

  public startIntroCountdown(durationSec = 10, formationLap = false, qualiLaps = 0): void {
    this.reset();
    this.qualiLaps = formationLap ? qualiLaps : 0;
    if (this.qualiLaps > 0) for (const d of this.drivers) this.placeInPit(d);
    const lapSec = this.effectiveTrackLength() / FORMATION_MS;
    // Lap keluar pit ikut dihitung
    this.ensureAiTrack();
    this.qualiCapSec = Math.ceil((this.qualiLaps + 1) * Math.max(lapSec, this.aiTrack.idealLapSec() * QUALI_LAP_RATIO)) + FORMATION_GRACE_SEC;
    this.formationCapSec = formationLap ? Math.ceil(lapSec) + FORMATION_GRACE_SEC : 0;
    this.countdownDurationSec = Math.max(3.1, durationSec);
    this.countdownTimer = 0;
    this.startLights = 0;
    this.racePhase = formationLap ? 'formation' : 'countdown';
  }

  /** Awal kualifikasi: mobil diam di teluk pitnya, satu lap keluar pit sebelum garis start pertama. */
  private placeInPit(d: DriverState): void {
    const span = (this.pitExitT - this.pitEntryT + 1) % 1;
    const exitProgress = this.pitExitT - (this.pitExitT < 0.5 ? 1 : 2);
    d.pitT = d.targetPitT = this.pitBoxT(d);
    d.trackT = d.targetTrackT = this.pitEntryT;
    Object.assign(d, { pitState: 'pit_box', pitTimer: 0, totalProgress: exitProgress - span });
  }

  /** Detik kualifikasi saat mobil ini boleh keluar dari teluk pitnya. */
  public qualiReleaseSec(d: DriverState): number {
    const own = this.onlineDriverId ?? this.manualDriverId;
    if (d.id === own) return QUALI_OWN_RELEASE_SEC;
    const ahead = this.drivers.filter((o) => o !== d && o.id !== own && (this.pitBoxT(o) > this.pitBoxT(d) || (this.pitBoxT(o) === this.pitBoxT(d) && o.id < d.id)));
    return QUALI_FIRST_RELEASE_SEC + ahead.length * QUALI_RELEASE_GAP_SEC;
  }

  /** Catat waktu lap kualifikasi saat mobil ini melewati garis; `before` = progres sebelum langkah ini. */
  private timeQualiLap(d: DriverState, before: number, dt: number): void {
    const line = Math.floor(d.totalProgress);
    // Mundur melewati garis lalu maju lagi tidak memulai atau menutup lap lagi
    if (this.qualiOrder || line < 0 || line > this.qualiLaps || line <= (d.qualiLine ?? -1) || before >= line) return;
    const sec = this.qualiClock - (dt * (d.totalProgress - line)) / (d.totalProgress - before);
    if (d.qualiLineSec !== undefined) d.qualiMs = Math.min(d.qualiMs ?? Infinity, Math.round((sec - d.qualiLineSec) * 1000));
    d.qualiLine = line;
    d.qualiLineSec = sec;
  }

  /** Urutan kualifikasi sementara atau akhir; yang belum punya waktu di belakang. Setelah grid ditetapkan mengikuti grid. */
  public qualiStandings(): DriverState[] {
    const order = this.gridOrder ?? this.qualiOrder;
    if (order) return order.map((id) => this.drivers.find((d) => d.id === id)!);
    return [...this.drivers].sort((a, b) => (a.qualiMs ?? Infinity) - (b.qualiMs ?? Infinity) || a.id - b.id);
  }

  public get qualiClosed(): boolean {
    return this.qualiOrder !== null;
  }

  /** Mobil ini sudah menyelesaikan semua lap kualifikasinya. */
  public qualiDone(d: DriverState): boolean {
    return d.isRemotePeer ? d.peerQualiDone === true : d.totalProgress >= this.qualiLaps;
  }

  /** Waktu terbaik tiap pembalap (ms, indeks = id - 1, 0 = tanpa waktu) setelah semua selesai atau batas waktu habis; null = masih berjalan. */
  public qualiResult(): number[] | null {
    if (this.racePhase !== 'formation' || this.qualiLaps === 0) return null;
    if (!this.qualiOrder && this.countdownTimer < this.qualiCapSec && !this.drivers.every((d) => this.qualiDone(d))) return null;
    return [...this.drivers].sort((a, b) => a.id - b.id).map((d) => d.qualiMs ?? 0);
  }

  /**
   * Tutup kualifikasi dengan hasil ini, lalu pindah ke lap pemanasan. Online: `elapsedSec` = waktu sejak pemimpin room
   * menutupnya, dan hasilnya menggantikan hasil layar ini karena waktu AI berbeda di tiap layar.
   */
  public applyQuali(times: number[], elapsedSec = 0): void {
    if (this.racePhase !== 'formation' || this.qualiLaps === 0 || times.length !== this.drivers.length) return;
    const first = this.qualiOrder === null;
    for (const d of this.drivers) {
      d.qualiMs = times[d.id - 1] || undefined;
      if (!d.gridParked) d.gridSlot = undefined;
    }
    this.qualiOrder = null;
    this.qualiOrder = this.qualiStandings().map((d) => d.id);
    if (!first) return;
    if (elapsedSec < QUALI_FADE_SEC) this.transitionSec = 2 * QUALI_FADE_SEC - Math.max(0, elapsedSec);
    else this.startWarmupLap(elapsedSec - QUALI_FADE_SEC);
  }

  /** Semua mobil berdiri di grid hasil kualifikasi dengan ban dingin, lalu langsung menjalani lap pemanasan. */
  private startWarmupLap(elapsedSec = 0): void {
    this.qualiStandings().forEach((d, slot) => {
      this.placeOnGrid(d, slot);
      Object.assign(d, { formationAt: undefined, gridSlot: undefined, gridParked: undefined } satisfies Partial<DriverState>);
      if (!d.isRemotePeer) Object.assign(d, { tyreLife: 100, tyreTemp: COLD_TYRE_C, fuelKg: 50, ersBattery: 82 });
    });
    this.warmupLapOn = true;
    this.countdownTimer = elapsedSec;
  }

  private stepTransition(dt: number): void {
    if (this.transitionSec <= 0) return;
    const before = this.transitionSec;
    this.transitionSec = Math.max(0, before - dt);
    if (before > QUALI_FADE_SEC && this.transitionSec <= QUALI_FADE_SEC) this.startWarmupLap();
  }

  /** Gelapnya layar (0..1) selama pergantian; penuh sesaat di tengahnya, saat mobil dipindah. */
  public get fade(): number {
    if (this.transitionSec <= 0) return 0;
    const x = Math.min(1, 1.35 * (1 - Math.abs(this.transitionSec - QUALI_FADE_SEC) / QUALI_FADE_SEC));
    return x * x * (3 - 2 * x);
  }
  public manualDriveEnabled = true;
  public manualDriverId: number | null = 1;
  public gearboxMode: 'auto' | 'manual' = 'auto';
  public manualGear = 1;
  private trackCurvatures: number[] = [];
  private trackHeadings: number[] = [];
  /** Tinggi garis tengah trek (m) per sampel lap; diisi SceneManager. Kosong = trek datar (tes). */
  private trackElevations: number[] = [];
  /** Bit RUNOFF_* per sampel lap; diisi SceneManager. Kosong = rumput saja (tes). */
  private runoff: Uint8Array = new Uint8Array(0);
  /** State fisika mobil manual (juga dibaca HUD, audio & render: gigi, rpm, DRS, sudut bodi). */
  public readonly car = createCarState();
  private readonly carInput: CarInput = { steer: 0, throttle: 0, brake: 0 };
  private readonly carEnv: CarEnv = {
    grip: 1, massKg: CAR_MASS_KG, powerFactor: 1, capKmh: Infinity, dragPerS: 0,
    ers: 'auto', battery: 0, manualGear: null, drsAllowed: false, looseGroundPush: 0,
  };
  private readonly aiTrack = new AiTrack();
  /** Turunan data trek untuk panduan pemain; dihitung ulang saat sirkuit berganti. */
  private turns: Turn[] | null = null;
  private guideTrack: AiTrack | null = null;
  private readonly aiTraffic = new AiTraffic();
  private readonly aiForm: DriverForm = { pace: 1, corner: 1, brakeM: 0 };
  /** Permukaan di bawah mobil manual & rasio pemakaian grip (0..>1), untuk audio/HUD. */
  public manualSurface: TrackSurface = 'asphalt';
  public manualGripUsage = 0;

  /** Grip mobil manual sekarang (ban × cuaca × permukaan), untuk tekanan tombol rem. */
  public get manualGrip(): number {
    return this.carEnv.grip;
  }

  /** Injakan gas dari tombol 0/1 untuk mobil manual. Di rumput dan kerikil penuh, supaya mobil bisa keluar. */
  public buttonThrottle(steer: number, speedMs: number): number {
    if (this.manualSurface === 'grass' || this.manualSurface === 'gravel') return 1;
    return buttonThrottle(Math.max(Math.abs(steer), Math.abs(this.car.steer)), speedMs, this.carEnv.grip, this.carEnv.massKg);
  }

  /** Tanpa `t` (posisi lap) kerikil tidak diperhitungkan. */
  public surfaceAt(laneOffset: number, t?: number): TrackSurface {
    const off = Math.abs(laneOffset);
    if (off <= this.trackHalfWidth - 0.8) return 'asphalt';
    if (off <= this.trackHalfWidth + KERB_WIDTH_M) return 'kerb';
    const gravel = laneOffset > 0 ? RUNOFF_GRAVEL_RIGHT : RUNOFF_GRAVEL_LEFT;
    return t !== undefined && this.runoffAt(t) & gravel ? 'gravel' : 'grass';
  }

  public setRunoff(bits: Uint8Array): void {
    this.runoff = bits;
  }

  private runoffAt(t: number): number {
    const n = this.runoff.length;
    return n === 0 ? 0 : this.runoff[Math.floor((((t % 1) + 1) % 1) * n) % n];
  }

  /** Air puncak hujan yang sedang turun; 0 = tidak hujan. */
  public get rainPct(): number {
    return this.rainActive ? this.rainPeakPct : 0;
  }

  public isInTunnel(t: number): boolean {
    return (this.runoffAt(t) & RUNOFF_TUNNEL) !== 0;
  }

  /** Grip kompon di jalan dengan genangan `waterPct`, sebelum suhu & keausan. */
  public static compoundGrip(compound: TyreCompound, waterPct: number): number {
    const slick = compound !== 'I' && compound !== 'W';
    const curve = WATER_GRIP[slick ? 'slick' : compound];
    const hi = curve.findIndex(([water]) => water >= waterPct);
    const base = hi < 0 ? curve[curve.length - 1][1] : hi === 0 ? curve[0][1]
      : curve[hi - 1][1] + ((curve[hi][1] - curve[hi - 1][1]) * (waterPct - curve[hi - 1][0])) / (curve[hi][0] - curve[hi - 1][0]);
    return slick ? base * COMPOUND_GRIP[compound] : base;
  }

  /** Faktor grip ban: kompon × air × suhu × keausan. */
  public static tyreGrip(compound: TyreCompound, tyreTempC: number, wearPenalty: number, waterPct = 0): number {
    const tempLoss = Math.min(TYRE_TEMP_MAX_LOSS, Math.abs(tyreTempC - TYRE_TEMP_IDEAL_C) * TYRE_TEMP_GRIP_LOSS_PER_C);
    return RaceSimulation.compoundGrip(compound, waterPct) * (1 - tempLoss) * wearPenalty;
  }

  public setTrackCurvature(curvatures: number[]): void {
    this.trackCurvatures = curvatures;
    this.turns = null;
    this.guideTrack = null;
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

  /** Rusak berat, roda lepas, atau ban habis: mobil wajib pit dan dibawa ke pit otomatis. */
  public static mustPit(d: Pick<DriverState, 'bodyDamage' | 'detachedWheel' | 'tyresGone'>): boolean {
    return d.tyresGone === true || d.detachedWheel !== 'none' || RaceSimulation.integrityPct(d) <= MUST_PIT_INTEGRITY_PCT;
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

  /** Arah trek (rad, searah `psi`) per sampel dari kurva yang digambar, supaya hidung mobil tidak bergoyang di layar. */
  public setTrackHeading(headings: number[]): void {
    this.trackHeadings = headings;
  }

  /** Belokan jalan (rad, positif = kiri) sepanjang `ds` meter simulasi dari posisi lap `t`. */
  private trackTurn(t: number, ds: number): number {
    if (this.trackHeadings.length === 0) return this.curvatureAt(t) * ds;
    return wrapAngle(this.headingAt(t + ds / this.effectiveTrackLength()) - this.headingAt(t));
  }

  private headingAt(t: number): number {
    const h = this.trackHeadings;
    const x = (((t % 1) + 1) % 1) * h.length;
    const i = Math.floor(x) % h.length;
    return h[i] + wrapAngle(h[(i + 1) % h.length] - h[i]) * (x - Math.floor(x));
  }

  /** Pengali grip permukaan relatif terhadap aspal. */
  public static surfaceGripFactor(surface: TrackSurface): number {
    if (surface === 'gravel') return GRAVEL_GRIP_RATIO;
    return surface === 'grass' ? GRASS_GRIP_RATIO : surface === 'kerb' ? KERB_GRIP : 1;
  }

  /** Taruh mobil diam di kotak grid `index`, dengan bodi mulus. */
  private placeOnGrid(d: DriverState, index: number): void {
    d.trackT = d.targetTrackT = this.gridT(index);
    Object.assign(d, {
      totalProgress: d.trackT - 1,
      laneOffset: RaceSimulation.gridLane(index),
      speedKmh: 0, lateralVelocity: 0, spinAngle: 0, spinVelocity: 0, headingOffset: 0,
      bodyDamage: 0, parts: undefined, detachedWheel: 'none', damagePullDir: 0, airHeight: 0, airVelocity: 0,
      rollAngle: 0, rollVelocity: 0, pitchAngle: 0, pitchVelocity: 0, fallDrop: 0, fallVelocity: 0, fallTimer: 0,
      boxRequested: false, pitState: 'track', pitT: 0, targetPitT: 0,
    } satisfies Partial<DriverState>);
    if (this.car.id === d.id) this.car.id = -1;
    this.crashCooldown.delete(d.id);
  }

  /** Urutan grid (id): hasil kualifikasi, atau tanpa kualifikasi urutan tiba (yang belum selesai menurut jarak tempuh). */
  public formationOrder(): number[] {
    if (this.qualiOrder) return [...this.qualiOrder];
    return [...this.drivers]
      .sort((a, b) => {
        const fa = a.formationAt ?? Infinity;
        const fb = b.formationAt ?? Infinity;
        return fa === fb ? b.totalProgress - a.totalProgress : fa - fb;
      })
      .map((d) => d.id);
  }

  /** Grid hasil lap formasi; null selama masih ada yang ditunggu dan batas waktu belum habis. */
  public formationResult(): number[] | null {
    if (this.racePhase !== 'formation' || (this.qualiLaps > 0 && !this.warmupLapOn)) return null;
    // Mobil pemain lain diparkir oleh perangkatnya sendiri; di sini terlihat dari lajunya yang sudah nol
    const ready = this.countdownTimer >= this.formationCapSec || this.drivers.every((d) => d.formationAt !== undefined && (d.isRemotePeer ? d.speedKmh < 1 : d.gridParked === true));
    return ready ? this.formationOrder() : null;
  }

  /**
   * Lap formasi selesai: semua ke kotak menurut `order` dengan ban hangat, lalu lampu start.
   * Selama hitung mundur masih boleh diganti: grid room bisa datang setelah layar ini memakai urutannya sendiri.
   */
  public applyGrid(order: number[], elapsedSec = 0): boolean {
    const replacing = this.racePhase === 'countdown' && this.gridOrder !== null;
    if ((this.racePhase !== 'formation' && !replacing) || order.length !== this.drivers.length || new Set(order).size !== order.length) return false;
    const cars = order.map((id) => this.drivers.find((d) => d.id === id));
    if (!cars.every((d) => d !== undefined)) return false;
    cars.forEach((d, slot) => {
      // Mobil pemain lain ikut ditaruh: selama hitung mundur posisinya tidak diinterpolasi
      this.placeOnGrid(d, slot);
      if (!d.isRemotePeer) Object.assign(d, { tyreLife: 100, tyreTemp: FORMATION_TYRE_C, fuelKg: 50, ersBattery: 82 });
    });
    this.gridOrder = [...order];
    this.transitionSec = 0;
    this.racePhase = 'countdown';
    this.countdownTimer = 0;
    this.alignCountdown(elapsedSec);
    this.emitRadio(1, 'Formation lap done. Back on the grid, watch the lights.');
    return true;
  }

  /** Online: waktu sejak host memulai (detik) untuk batas lap formasi dan awal balapan ini. */
  public alignFormation(elapsedSec: number): void {
    if (this.racePhase !== 'formation' || !Number.isFinite(elapsedSec)) return;
    this.raceStartedAt = Date.now() - elapsedSec * 1000;
    // Lap pemanasan setelah kualifikasi punya hitungannya sendiri (`applyQuali`)
    if (!this.qualiOrder && Math.abs(elapsedSec - this.countdownTimer) > 0.08) this.countdownTimer = Math.max(0, elapsedSec);
  }

  /** Samakan hitung mundur ke waktu sejak grid ditetapkan (detik), untuk start serentak online. */
  public alignCountdown(elapsedSec: number): void {
    if (this.racePhase !== 'countdown' || !Number.isFinite(elapsedSec)) return;
    this.lightsOutAt = Date.now() + (this.countdownDurationSec - elapsedSec) * 1000;
    const target = Math.max(0, Math.min(this.countdownDurationSec, elapsedSec));
    if (Math.abs(target - this.countdownTimer) > 0.08) this.countdownTimer = target;
  }

  /** Mobil kemudi manual ini sedang memakai gigi mundur. */
  public isReversing(driverId: number): boolean {
    return this.car.id === driverId && this.car.reverse;
  }

  /** Jarak (m) mobil ini ke pintu pit. */
  public metersToPitEntry(d: Pick<DriverState, 'trackT'>): number {
    return ((this.pitEntryT - d.trackT + 1) % 1) * this.circuitLengthMeters;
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
  private readonly pitReminder = new Set<number>();
  /** Mobil pemain yang sudah dipanggil ke pit karena cuaca, dan karena komponen merah. */
  private readonly weatherCall = new Set<number>();
  private readonly partCall = new Set<number>();
  private spinning = false;
  private readonly crashCooldown = new Map<number, number>();
  /** Sisa waktu (dtk) mobil yang baru bersenggolan dianggap hilang kendali, offset lateral langkah sebelumnya, dan laju menyampingnya. */
  private readonly shunted = new Map<number, number>();
  private readonly lastLane = new Map<number, number>();
  private readonly laneMs = new Map<number, number>();
  /** Balapan lokal: sisa penalti (dtk) yang ditambahkan ke waktu finis pemain sebelum hasilnya sah. */
  private finishHoldSec = 0;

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
    this.formationCapSec = 0;
    this.qualiLaps = 0;
    this.qualiClock = 0;
    this.qualiOrder = null;
    this.transitionSec = 0;
    this.warmupLapOn = false;
    this.gridOrder = null;
    this.lightsOutTimer = 0;
    this.firstOnlineFinishAt = null;
    this.raceStartedAt = Date.now();
    this.car.id = -1;
    this.crashCooldown.clear();
    this.shunted.clear();
    this.lastLane.clear();
    this.laneMs.clear();
    this.finishHoldSec = 0;
    this.pitReminder.clear();
    this.weatherCall.clear();
    this.partCall.clear();
    this.weatherSeed = null;
    this.weatherPlan = [];
    // Balapan sebelumnya bisa berakhir dengan cuaca lain
    if (this.changeableWeather) this.setWeather(this.startWeather);
    this.spinning = false;
    this.aiTraffic.reset();
    const defaultCompounds: TyreCompound[] = ['M', 'S', 'M', 'H', 'M'];

    for (let i = 0; i < 20; i++) {
      const teamIdx = Math.floor(i / 2);
      const slot = i % 2;
      const team = F1_TEAMS[teamIdx];
      const code = team.drivers[slot];
      const isPlayer = teamIdx === this.playerTeamIndex;
      const startCompound = this.tyreForWeather(isPlayer ? 'M' : defaultCompounds[i % defaultCompounds.length]);

      // Kotak grid menurut level pengalaman tim (jarak 16 m antar baris selang-seling)
      const gridIndex = gridIndexOf(i + 1);
      const startT = this.gridT(gridIndex);

      this.drivers.push({
        id: i + 1,
        carNumber: 10 + i,
        code,
        fullName: team.driverNames[slot],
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
        nextTyre: this.tyreForWeather('H'),
        laneOffset: RaceSimulation.gridLane(gridIndex),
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

  /** Lajur (m) kotak grid `index`: selang-seling kiri dan kanan. */
  private static gridLane(index: number): number {
    return (index % 2 === 0 ? -1 : 1) * GRID_LANE_M;
  }

  /** Posisi lap kotak grid `index` (0 = pole). */
  private gridT(index: number): number {
    return (0.996 - (index * GRID_SPACING_M) / this.circuitLengthMeters + 1) % 1;
  }

  /** Ban basah bila treknya basah; selain itu `dry`. */
  private tyreForWeather(dry: TyreCompound): TyreCompound {
    if (dry === 'I' || dry === 'W') dry = 'M';
    // Saat hujan baru turun genangannya belum penuh; bannya dipilih untuk puncaknya
    const water = Math.max(this.waterPct, this.rainPct);
    return water > HEAVY_WATER_PCT ? 'W' : water > SLICK_WATER_PCT ? 'I' : dry;
  }

  /** Cuaca pilihan host / menu, dipasang sebelum `reset()` supaya ban start AI cocok. */
  public setWeather(weather: Weather): void {
    this.startWeather = weather;
    this.rainActive = weather !== 'dry';
    this.rainPeakPct = weather === 'light' ? LIGHT_RAIN_PCT : HEAVY_RAIN_PCT;
    this.waterPct = this.rainActive ? this.rainPeakPct : 0;
    this.trackTempC = this.rainActive ? 24 : 32;
  }

  public setPlayerTeam(teamIndex: number): void {
    this.playerTeamIndex = teamIndex;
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

  /** `chosen` = keputusan final; false = baru digeser di daftar pilihan (kontroler). */
  public setDriverNextTyre(driverId: number, compound: TyreCompound, chosen = true): void {
    const d = this.drivers.find((x) => x.id === driverId);
    if (d) Object.assign(d, { nextTyre: compound, tyreChosen: chosen });
  }

  /** Seed cuaca bersama untuk balapan online ini. */
  public setWeatherSeed(seed: string): void {
    this.weatherSeed = seed;
  }

  /** Lap balapan yang sudah berjalan. Online memakai waktu room karena posisi mobil di tiap layar sedikit berbeda. */
  private raceLaps(): number {
    if (this.isOnlineRace()) return (((Date.now() - this.lightsOutAt) / 1000) * RACE_AVG_MS) / this.effectiveTrackLength();
    return Math.max(...this.drivers.map((d) => d.totalProgress));
  }

  private stepWeather(): void {
    while (this.weatherPlan.length > 0 && this.raceLaps() >= this.weatherPlan[0].atLap) {
      const next = this.weatherPlan.shift()!;
      if (next.rain) this.rainPeakPct = next.heavy ? HEAVY_RAIN_PCT : LIGHT_RAIN_PCT;
      if (next.rain !== this.rainActive) this.setRain(next.rain);
    }
  }

  /** Ban yang direkomendasikan bila jenis ban sekarang salah untuk cuaca; null = tidak perlu ganti atau tak ada lap sisa. */
  public weatherTyre(d: DriverState): TyreCompound | null {
    if (this.racePhase !== 'racing' || d.pitState !== 'track' || d.lap >= this.totalLaps) return null;
    return this.suitsWeather(d, d.tyreCompound) ? null : this.suggestedTyre(d);
  }

  /** Jenis ban ini (kering atau basah) sama dengan yang terbaik sekarang. */
  public suitsWeather(d: DriverState, compound: TyreCompound): boolean {
    const wet = (c: TyreCompound) => c === 'I' || c === 'W';
    return wet(this.suggestedTyre(d)) === wet(compound);
  }

  /** Ban terbaik untuk pit stop sekarang. */
  public suggestedTyre(d: DriverState): TyreCompound {
    return this.tyreForWeather(this.totalLaps - d.lap <= SOFT_LAPS ? 'S' : 'M');
  }

  /** Tombol hujan: sejak itu cuaca di tangan pemain. */
  public toggleRain(): boolean {
    this.weatherPlan = [];
    this.setRain(!this.rainActive);
    return this.rainActive;
  }

  private setRain(on: boolean): void {
    this.rainActive = on;
    const lap = this.getLeaderLap();
    this.emitRadio(
      lap,
      this.rainActive
        ? 'Rain incoming! Track getting slippery, consider Intermediate or Wet tyres.'
        : 'Rain stopped, track drying out. Slick crossover approaching.'
    );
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
    // Pit wajib (rusak berat atau ban salah untuk cuaca) tidak bisa dibatalkan
    if (d.boxRequested && (RaceSimulation.mustPit(d) || this.weatherTyre(d))) return true;
    d.boxRequested = !d.boxRequested;
    if (d.boxRequested) {
      this.emitRadio(d.lap, `${d.code} pit this lap for ${d.nextTyre} tyres. Pit window open.`);
    }
    return d.boxRequested;
  }

  /** Jam simulasi (dtk) untuk catatan waktu lap di HUD. */
  public get clockSec(): number {
    return this.qualiClock;
  }

  /** Benar-benar berhenti; balapan online berjalan terus walau tombol jeda ditekan. */
  public get paused(): boolean {
    return this.speedMultiplier <= 0 && !this.drivers.some((d) => d.isRemotePeer);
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

    if (this.racePhase === 'formation') this.countdownTimer += Math.min(rawDt, 0.25) * speedMult;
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
        const seed = this.isOnlineRace() ? this.weatherSeed : String(Math.random());
        if (this.changeableWeather && seed !== null) this.weatherPlan = planWeather(this.totalLaps, this.rainActive, seededRandom(seed));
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

    if (this.racePhase === 'racing') this.stepWeather();
    this.stepTransition(simDt);
    for (let s = 0; s < subSteps; s++) {
      // Waktu finis memakai jam dinding, penalti memakai waktu simulasi: disamakan supaya jeda tidak menghapus penalti
      const held = this.finishHoldSec > 0 ? this.heldAtFinish() : undefined;
      if (held) held.finishedAt = Date.now() + this.finishHoldSec * 1000;
      // Update kondisi air di trek secara bertahap
      if (this.rainActive) {
        this.waterPct = Math.min(Math.max(this.waterPct, this.rainPeakPct), this.waterPct + 1.8 * dt);
        this.trackTempC = Math.max(21.0, this.trackTempC - 0.12 * dt);
      } else {
        this.waterPct = Math.max(0, this.waterPct - 1.4 * dt);
        this.trackTempC = Math.min(32.0, this.trackTempC + 0.08 * dt);
      }
      if (this.safetyCarActive) {
        this.safetyCarT = (this.safetyCarT + BASE_LAP_PROGRESS_PER_SEC * 0.58 * dt) % 1;
      }

      this.aiTraffic.snapshot(this.drivers, this.circuitLengthMeters);
      this.drivers.forEach((d, i) => {
        if (d.pitState !== 'pit_out' || d.pitT <= PIT_EXIT_HOLD_T) return;
        this.aiTraffic.merging(i, this.pitExitT - ((1 - d.pitT) * this.pitMetersPerT()) / this.effectiveTrackLength(), this.pitExitLaneOffset);
      });
      this.qualiClock += dt;
      for (let i = 0; i < this.drivers.length; i++) {
        this.updateDriver(this.drivers[i], i, dt);
      }
      this.checkCollisions(dt);
      if (this.finishHoldSec > 0 && this.racePhase === 'racing' && (this.finishHoldSec -= dt) <= 0) this.endRace();
    }
    this.checkOnlineFinish();
    this.checkFormationEnd();
  }

  /** Balapan lokal memakai grid hasilnya sendiri; online menunggu grid room (MultiplayerService) kecuali tak kunjung datang. */
  private checkFormationEnd(): void {
    const times = this.qualiOrder ? null : this.qualiResult();
    if (times && (!this.isOnlineRace() || this.countdownTimer >= this.qualiCapSec + FORMATION_ONLINE_FALLBACK_SEC)) this.applyQuali(times);
    const result = this.formationResult();
    if (result && (!this.isOnlineRace() || this.countdownTimer >= this.formationCapSec + FORMATION_ONLINE_FALLBACK_SEC)) this.applyGrid(result);
  }

  public isOnlineRace(): boolean {
    return this.onlineDriverId !== null || this.onlineSpectating;
  }

  private onlinePlayers(): DriverState[] {
    return this.drivers.filter((d) => d.id === this.onlineDriverId || d.isRemotePeer);
  }

  /** Online selesai saat semua pemain finis, atau batas tunggu setelah pemain pertama finis habis. */
  private checkOnlineFinish(): void {
    if (!this.isOnlineRace() || this.racePhase !== 'racing') return;
    const players = this.onlinePlayers();
    for (const p of players) {
      if (p.finishedAt) this.firstOnlineFinishAt = Math.min(this.firstOnlineFinishAt ?? Infinity, p.finishedAt);
    }
    // Penonton bisa masuk sebelum data pemain tiba: tanpa pemain, balapan belum boleh dianggap selesai
    const allFinished = players.length > 0 && this.onlinePlayersStillRacing() === 0;
    if (allFinished || this.onlineSecondsLeft() === 0) this.endRace();
  }

  /** Sisa detik sampai balapan online ditutup; null = belum ada pemain yang finis. */
  public onlineSecondsLeft(): number | null {
    if (this.firstOnlineFinishAt === null) return null;
    return Math.max(0, Math.ceil((this.firstOnlineFinishAt + ONLINE_FINISH_TIMEOUT_MS - Date.now()) / 1000));
  }

  /** Jumlah pemain (bukan AI) di room online yang belum finis, termasuk pemain ini. */
  public onlinePlayersStillRacing(): number {
    return this.onlinePlayers().filter((d) => d.lap <= this.totalLaps).length;
  }

  /** Keluar dari room: aturan balapan lokal berlaku lagi, jadi selesai bila sudah ada yang finis. */
  public leaveOnlineRace(): void {
    this.onlineDriverId = null;
    this.onlineSpectating = false;
    this.firstOnlineFinishAt = null;
    if (this.racePhase === 'racing' && this.drivers.some((d) => d.lap > this.totalLaps)) this.endRace();
  }

  /** Balapan lokal: pemain sudah melewati garis finis, penaltinya masih dihitung. */
  private heldAtFinish(): DriverState | undefined {
    return this.drivers.find((d) => d.lap > this.totalLaps && (d.penaltySec ?? 0) > 0);
  }

  private endRace(): void {
    this.racePhase = 'finished';
    if (!this.isOnlineRace()) {
      // Yang belum finis diurutkan menurut jarak: penalti yang belum dijalani dijadikan jarak
      for (const d of this.drivers) {
        if (d.lap <= this.totalLaps && d.penaltySec) d.totalProgress -= d.penaltySec * this.progressPerSec(Math.max(d.speedKmh, RACE_AVG_MS * 3.6));
      }
    }
    this.emitRadio(this.totalLaps, `CHECKERED FLAG! ${this.getStandings()[0].code} wins the race!`);
  }

  /**
   * Mobil yang jatuh di bawah jembatan tidak bisa bersenggolan dengan mobil di atasnya. Yang sedang diarahkan ke kotak
   * grid atau sudah parkir juga tidak: urutannya sudah pasti dan tidak boleh didorong keluar kotak.
   */
  private canCollide(d: DriverState): boolean {
    return d.pitState === 'track' && !this.crashCooldown.has(d.id) && d.fallDrop === 0 && !(this.racePhase === 'formation' && d.formationAt !== undefined);
  }

  /** Selama kualifikasi dan lap formasi benturan apa pun tidak mengurangi integritas. */
  private addDamage(d: DriverState, amount: number, part: CarPart): void {
    if (this.racePhase === 'formation') return;
    d.bodyDamage = Math.min(1, d.bodyDamage + amount);
    hitPart(d, part, amount);
  }

  /** Komponen yang kena saat dua mobil bersenggolan. `side` = sisi mobil ini yang menghadap lawan. */
  private static contactPart(ahead: boolean, side: 'l' | 'r', lateral: number, distMeters: number): CarPart {
    if (lateral < 1.4) return ahead ? 'rearWing' : 'frontWing';
    if (distMeters < WHEEL_CONTACT_M) return side === 'l' ? 'left' : 'right';
    return `${ahead ? 'r' : 'f'}${side}`;
  }

  /** Komponen yang kena pembatas di sisi `sign` (kanan positif), menurut arah hidung mobil. */
  private wallPart(sign: number, onPhysics: boolean): CarPart {
    const noseIn = onPhysics ? -Math.sin(this.car.psi) * sign : 0;
    if (Math.abs(noseIn) > WALL_NOSE_SIN) return noseIn > 0 ? 'frontWing' : 'rearWing';
    if (Math.abs(noseIn) > WALL_WHEEL_SIN) return `${noseIn > 0 ? 'f' : 'r'}${sign > 0 ? 'r' : 'l'}`;
    return sign > 0 ? 'right' : 'left';
  }

  /** Nilai benturan mobil yang disetir pemain di layar ini; yang disetir otomatis atau sedang hilang kendali tidak dihukum. */
  private judge(p: DriverState, other: DriverState, rearEnd: boolean): void {
    const lost = (d: DriverState) => this.shunted.has(d.id) || Math.abs(d.spinAngle) > SPUN_RAD || d.airHeight > 0;
    const mine = this.manualDriveEnabled && p.id === this.manualDriverId && !p.isRemotePeer;
    if (!mine || this.racePhase !== 'racing' || p.lap > this.totalLaps || other.peerStale || lost(p) || lost(other)) return;
    const side = Math.sign(other.laneOffset - p.laneOffset);
    const offence = judgeContact({
      rearEnd,
      ahead: this.isAheadOnTrack(p, other),
      closingKmh: p.speedKmh - other.speedKmh,
      towardMs: (this.laneMs.get(p.id) ?? 0) * side,
      otherTowardMs: -(this.laneMs.get(other.id) ?? 0) * side,
    });
    // Lap pertama padat: hanya tabrakan keras yang dinilai
    if (!offence || (p.lap === 1 && offence !== 'reckless')) return;
    p.offences = (p.offences ?? 0) + 1;
    p.rulingSec = RULING_SHOWN_SEC;
    if (offence !== 'reckless' && p.offences <= FREE_WARNINGS) return;
    p.penaltySec = Math.min(MAX_PENALTY_SEC, (p.penaltySec ?? 0) + PENALTY_SEC[offence]);
  }

  private isAheadOnTrack(a: DriverState, b: DriverState): boolean {
    return (a.trackT - b.trackT + 1) % 1 < 0.5;
  }

  private checkCollisions(dt: number): void {
    for (const [id, rem] of this.shunted) {
      if (rem <= dt) this.shunted.delete(id);
      else this.shunted.set(id, rem - dt);
    }
    for (const d of this.drivers) {
      const last = this.lastLane.get(d.id);
      const ms = last === undefined || dt <= 0 ? 0 : (d.laneOffset - last) / dt;
      // Lompatan posisi (keluar pit, dievakuasi) bukan gerak menyamping
      const was = this.laneMs.get(d.id) ?? 0;
      this.laneMs.set(d.id, Math.abs(ms) > LANE_JUMP_MS ? 0 : was + (ms - was) * Math.min(1, dt / LANE_SMOOTH_SEC));
      this.lastLane.set(d.id, d.laneOffset);
      if (d.rulingSec) d.rulingSec = Math.max(0, d.rulingSec - dt);
    }
    for (const [id, rem] of this.crashCooldown) {
      if (rem <= dt) this.crashCooldown.delete(id);
      else this.crashCooldown.set(id, rem - dt);
    }

    for (let i = 0; i < this.drivers.length; i++) {
      const a = this.drivers[i];
      if (!this.canCollide(a)) continue;

      for (let j = i + 1; j < this.drivers.length; j++) {
        const b = this.drivers[j];
        if (!this.canCollide(b)) continue;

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

          this.judge(a, b, lateral < 1.4);
          this.judge(b, a, lateral < 1.4);
          // Siapa pun yang salah, keduanya terpental: pantulan ke mobil lain bukan pelanggaran baru
          this.shunted.set(a.id, SHUNTED_SEC);
          this.shunted.set(b.id, SHUNTED_SEC);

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
          const severity = Math.min(CONTACT_DAMAGE_MAX, CONTACT_DAMAGE + relSpeed * CONTACT_DAMAGE_PER_KMH);
          const aAhead = a.totalProgress >= b.totalProgress;
          this.addDamage(a, severity, RaceSimulation.contactPart(aAhead, pushDir > 0 ? 'l' : 'r', lateral, distMeters));
          this.addDamage(b, severity, RaceSimulation.contactPart(!aAhead, pushDir > 0 ? 'r' : 'l', lateral, distMeters));

          if (lateral >= 1.2 && this.racePhase !== 'formation') {
            if (a.detachedWheel === 'none' && (relSpeed > WHEEL_OFF_REL_KMH || a.bodyDamage > WHEEL_OFF_BODY_DAMAGE)) {
              a.detachedWheel = pushDir > 0 ? 'fl' : 'fr';
              a.damagePullDir = pushDir > 0 ? -1 : 1;
              if (a.isPlayer) {
                this.emitRadio(a.lap, `WHEEL DETACHED! ${a.code} lost a front wheel, pit for repairs!`);
              }
            }
            if (b.detachedWheel === 'none' && (relSpeed > WHEEL_OFF_REL_KMH || b.bodyDamage > WHEEL_OFF_BODY_DAMAGE)) {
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

  private updateDriver(d: DriverState, index: number, dt: number): void {
    // Pemain lain dalam room online (serverless /lobby/sync) — interpolasi halus
    if (d.isRemotePeer) {
      if (d.pitState !== 'track') {
        if (d.pitState === 'pit_box') d.pitTimer -= dt;
        else {
          const limitT = d.pitState === 'pit_in' ? this.pitBoxT(d) : 1;
          d.targetPitT = Math.min(limitT, d.targetPitT + this.pitProgressPerSec(d.speedKmh) * dt);
        }
        this.moveShownPeer(d, dt);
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

    if (this.racePhase === 'formation' && this.warmupStage(d) !== 'quali') {
      if (d.formationAt === undefined && d.fallDrop === 0 && this.reachedGridZone(d)) {
        d.formationAt = Date.now();
      }
      if (d.formationAt !== undefined) {
        // Kotak menurut hasil kualifikasi; tanpa kualifikasi kotak berikutnya yang kosong
        d.gridSlot ??= this.qualiOrder ? this.qualiOrder.indexOf(d.id) : this.drivers.filter((o) => o !== d && o.formationAt !== undefined).length;
        this.driveToGrid(d, dt);
        return;
      }
    }
    this.planPitStop(d);

    // Rusak berat: pit diminta otomatis, dan main.ts menyerahkan kemudi ke AI sampai servis selesai
    if (d.pitState === 'track' && this.racePhase !== 'formation' && !d.boxRequested && RaceSimulation.mustPit(d)) {
      d.boxRequested = true;
      this.matchNextTyre(d);
      if (d.isPlayer) {
        this.emitRadio(d.lap, d.tyresGone
          ? `${d.code} tyres are gone. Box this lap, the car will drive itself to the pits.`
          : `${d.code} heavy damage. Box this lap, the car will drive itself to the pits.`);
      }
    }

    if (d.pitState !== 'track') {
      if (this.car.id === d.id) this.car.id = -1;
      this.updatePitSequence(d, dt);
      return;
    }

    const paceCfg = PACE_FACTOR[d.pace];
    const compoundFactor = COMPOUND_SPEED_FACTOR[d.tyreCompound];
    const wearPenalty = RaceSimulation.wearPenalty(d);
    const scFactor = this.safetyCarActive ? 0.58 : 1.0;
    const formationFactor = this.warmupStage(d) === 'formation' ? FORMATION_AI_PACE : 1;

    const damageFactor = (1 - d.bodyDamage * 0.25) * (d.detachedWheel !== 'none' ? 0.52 : 1.0);
    let speedKmh = d.speedKmh;
    /** Jarak tempuh mobil manual dari fisika (m); null = pakai kecepatan akhir. */
    let drivenM: number | null = null;

    const isManualCar = this.manualDriveEnabled && this.manualDriverId === d.id;
    if (!isManualCar && this.car.id === d.id) this.car.id = -1;
    if (isManualCar && d.fallTimer > 0) {
      // Menunggu dievakuasi marshal: diam total
      speedKmh = 0;
      d.lateralVelocity = 0;
    } else if (isManualCar) {
      // Efek kerusakan: mobil menarik ke sisi roda yang lepas/lecet + getaran setir
      if ((d.detachedWheel !== 'none' || d.bodyDamage > 0.25) && speedKmh > 15) {
        const pullStrength = d.detachedWheel !== 'none' ? 3.2 : 0.9;
        d.laneOffset += d.damagePullDir * pullStrength * (speedKmh / 140) * dt;
        if (d.detachedWheel !== 'none') {
          d.spinVelocity += Math.sin(performance.now() * 0.022) * 0.9 * dt;
        }
      }
      const tyreGrip = RaceSimulation.tyreGrip(d.tyreCompound, d.tyreTemp, wearPenalty, this.waterPct);
      const limit = scFactor * damageFactor;
      drivenM = this.driveManualCar(d, dt, tyreGrip, paceCfg.speed ** 2 * damageFactor * teamPowerFactor(F1_TEAMS[d.teamIndex].topSpeedKmh), limit < 1 ? LIMITED_TOP_KMH * limit : Infinity);
      speedKmh = this.car.lastSpeedKmh;
    } else {
      let ersBoost = 1.0;
      if (!d.isPlayer && this.racePhase === 'racing') this.aiErs(d, index, dt);
      if (d.ersMode === 'overtake' && d.ersBattery > 5) {
        ersBoost = 1.035;
        d.ersBattery = Math.max(0, d.ersBattery - 3.2 * dt);
      } else if (d.ersMode === 'harvest') {
        ersBoost = 0.975;
        d.ersBattery = Math.min(100, d.ersBattery + 2.8 * dt);
      } else {
        d.ersBattery = Math.min(100, Math.max(15, d.ersBattery + (Math.sin(d.trackT * 12) * 0.6) * dt));
      }
      speedKmh = this.driveAiCar(
        d, index, dt,
        (this.safetyCarActive ? SAFETY_CAR_BASE_KMH : aiTopKmh(F1_TEAMS[d.teamIndex])) * paceCfg.speed * compoundFactor * wearPenalty * scFactor * formationFactor * ersBoost * damageFactor,
        wearPenalty * this.aiWaterGrip(d.tyreCompound)
      );
    }

    // Integrasi pantulan lateral & yaw/fishtail (spring-return counter-steer). Mobil manual diintegrasi di CarPhysics.
    if (!isManualCar && Math.abs(d.lateralVelocity) > 0.02) {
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
    speedKmh = this.applyTrackEdge(d, speedKmh, dt);

    const progressDelta = (drivenM ?? (speedKmh / 3.6) * dt) / this.effectiveTrackLength();

    const prevT = d.trackT;
    d.trackT = (((d.trackT + progressDelta) % 1) + 1) % 1;
    d.totalProgress += progressDelta;
    if (progressDelta > 0 && this.racePhase === 'formation') this.timeQualiLap(d, d.totalProgress - progressDelta, dt);

    if (progressDelta > 0 && d.trackT < prevT) this.crossFinishLine(d);

    // Simpan presisi penuh: pembulatan per frame menelan akselerasi kecil (mobil diam di rumput tak bisa jalan di 60 fps)
    d.speedKmh = speedKmh;
    const abuse = isManualCar && d.fallDrop === 0 ? this.abuseWear(d, dt) : 0;
    // Ban baru dipasang di grid, jadi pemanasan tidak mengausnya
    if (this.racePhase !== 'formation') d.tyreLife = Math.max(5, d.tyreLife - COMPOUND_WEAR_RATE[d.tyreCompound] * paceCfg.wear * 0.14 * dt - abuse);
    d.tyreTemp = Math.max(68, Math.min(115, d.tyreTemp + paceCfg.temp * 0.35 * dt));
    if (this.warmupStage(d) === 'formation') {
      d.tyreTemp = Math.max(d.tyreTemp, COLD_TYRE_C + (FORMATION_TYRE_C - COLD_TYRE_C) * Math.max(0, Math.min(1, d.totalProgress / WARM_TYRES_AT)));
    }
    d.fuelKg = Math.max(0.5, d.fuelKg - 0.11 * paceCfg.fuel * dt);

    // Masuk pit lane jika box diminta dan melewati titik masuk pit
    if (d.boxRequested && this.racePhase !== 'formation' && progressDelta > 0 && prevT < this.pitEntryT && d.trackT >= this.pitEntryT) {
      // Pintu pit ada di sisi kanan; pemain harus mengarahkan mobilnya sendiri ke sana
      if (isManualCar && (d.laneOffset < 0 || Math.abs(d.headingOffset) > PIT_ENTRY_MAX_YAW)) {
        this.emitRadio(d.lap, `${d.code} missed the pit entry. Keep right next lap.`);
        return;
      }
      const gapT = this.pitGapT();
      const atEntry = this.drivers.find((o) => o !== d && o.pitState === 'pit_in' && o.pitT < gapT);
      if (atEntry) {
        // Mulut pit masih terisi: tahan sesaat di pintu masuk supaya tidak menumpuk
        d.trackT = prevT;
        d.totalProgress -= progressDelta;
        d.speedKmh = Math.min(speedKmh, atEntry.speedKmh);
        return;
      }
      d.pitState = 'pit_in';
      d.pitT = 0;
      d.boxRequested = false;
    }
  }

  /** Tahap pemanasan mobil ini; null di luar pemanasan. */
  public warmupStage(d: DriverState): WarmupStage | null {
    if (this.racePhase !== 'formation') return null;
    if (d.formationAt !== undefined) return 'grid';
    return this.qualiLaps > 0 && !this.warmupLapOn ? 'quali' : 'formation';
  }

  /** Lap kualifikasi ke berapa (1..qualiLaps); 0 = lap keluar pit. */
  public qualiLap(d: DriverState): number {
    return Math.max(0, Math.min(this.qualiLaps, Math.floor(d.totalProgress) + 1));
  }

  /**
   * Saatnya mobil ini diambil alih menuju grid. Yang datang kencang diambil lebih awal sejauh jarak pengeremannya, baik ke
   * zona grid maupun ke ekor antrean yang sudah menuju grid, supaya tidak menembus mobil di depannya.
   */
  private reachedGridZone(d: DriverState): boolean {
    const len = this.effectiveTrackLength();
    const brakingM = (toKmh: number) => Math.max(0, (d.speedKmh / 3.6) ** 2 - (toKmh / 3.6) ** 2) / (2 * PIT_BRAKE_MS2);
    if (d.totalProgress >= this.gridT(this.drivers.length - 1) - (GRID_ENTRY_M + brakingM(GRID_CRUISE_KMH)) / len) return true;
    return d.totalProgress > 0.5 && this.drivers.some((o) =>
      o !== d && o.formationAt !== undefined && o.totalProgress > d.totalProgress &&
      (o.totalProgress - d.totalProgress) * len < GRID_GAP_M + brakingM(o.speedKmh));
  }

  /** Akhir lap formasi: mobil berjalan sendiri ke kotak grid yang didapat, melambat, lalu berhenti tepat di sana. */
  private driveToGrid(d: DriverState, dt: number): void {
    if (d.gridParked || d.gridSlot === undefined) return;
    if (this.car.id === d.id) this.car.id = -1;
    const len = this.effectiveTrackLength();
    const slotProgress = this.gridT(d.gridSlot);
    const lane = RaceSimulation.gridLane(d.gridSlot);
    const m = this.circuitLengthMeters;
    const others = this.drivers.filter((o) => o !== d && o.pitState === 'track');
    const aheadM = (o: DriverState) => (o.totalProgress - d.totalProgress) * m;
    // Langsung ke sisi kotaknya; lewat tengah hanya untuk melewati mobil yang (akan) parkir di sisi yang sama di belakang kotak ini
    const inTheWay = others.some((o) => {
      const slot = o.gridSlot ?? this.qualiOrder?.indexOf(o.id) ?? -1;
      return slot > d.gridSlot! && RaceSimulation.gridLane(slot) === lane && aheadM(o) > -GRID_ALONGSIDE_M;
    });
    const aim = inTheWay ? 0 : lane;

    // Mengekor mobil di depan yang ada di lajur ini atau di lajur tujuan
    let limit = slotProgress;
    let target = Math.min(GRID_CRUISE_KMH, Math.max(GRID_CRAWL_KMH, Math.sqrt(2 * PIT_BRAKE_MS2 * Math.max(0, slotProgress - d.totalProgress) * len) * 3.6));
    for (const o of others) {
      const gapM = aheadM(o);
      if (gapM < 0 || (gapM === 0 && o.id > d.id)) continue;
      if (Math.min(Math.abs(o.laneOffset - d.laneOffset), Math.abs(o.laneOffset - aim)) >= GRID_SIDE_GAP_M) continue;
      const roomM = Math.max(0, gapM - GRID_GAP_M) * (len / m);
      target = Math.min(target, Math.sqrt((o.speedKmh / 3.6) ** 2 + 2 * PIT_BRAKE_MS2 * roomM) * 3.6);
      limit = Math.min(limit, o.totalProgress - GRID_ALONGSIDE_M / m);
    }
    d.speedKmh = d.speedKmh > target ? Math.max(target, d.speedKmh - PIT_ENTRY_BRAKE_MS2 * 3.6 * dt) : Math.min(target, d.speedKmh + GRID_ACCEL_KMH_PER_S * dt);
    const next = Math.max(d.totalProgress, Math.min(limit, d.totalProgress + (d.speedKmh / 3.6) * (dt / len)));
    d.totalProgress = next;
    d.trackT = d.targetTrackT = ((next % 1) + 1) % 1;

    // Pindah lajur sebanding laju, dan menunggu bila ada mobil di sampingnya
    const lateral = Math.min(GRID_LATERAL_MS, GRID_CREEP_LATERAL_MS + (d.speedKmh / 3.6) * GRID_STEER_RATIO) * dt;
    let side = Math.max(-lateral, Math.min(lateral, aim - d.laneOffset));
    if (others.some((o) => {
      const apart = o.laneOffset - d.laneOffset;
      return Math.abs(aheadM(o)) < GRID_ALONGSIDE_M && apart * side > 0 && Math.abs(apart - side) < GRID_SIDE_GAP_M;
    })) side = 0;
    d.laneOffset += side;
    const yaw = dt > 0 ? -Math.atan2(side / dt, Math.max(d.speedKmh / 3.6, 8)) : 0;
    d.headingOffset += (yaw - d.headingOffset) * Math.min(1, dt * 6);
    // Sisa putaran atau lompatan dari senggolan terakhir diredam
    const settle = Math.exp(-PIT_STRAIGHTEN_PER_S * dt);
    d.lateralVelocity = d.spinVelocity = d.airVelocity = d.rollVelocity = d.pitchVelocity = 0;
    d.spinAngle *= settle;
    d.airHeight *= settle;
    d.rollAngle *= settle;
    d.pitchAngle *= settle;

    if (next < slotProgress - 1e-9 || Math.abs(lane - d.laneOffset) > 0.05) return;
    this.placeOnGrid(d, d.gridSlot);
    d.totalProgress = slotProgress;
    d.gridParked = true;
  }

  /** Setiap pembalap berhenti minimal sekali: lap pit AI disebar per mobil, pemain diingatkan di lap pit terakhir. */
  private planPitStop(d: DriverState): void {
    if (this.racePhase !== 'racing' || d.pitState !== 'track') return;
    const lapsLeft = this.totalLaps - d.lap;
    d.tyresGone = d.tyreLife <= MUST_PIT_TYRE_LIFE && lapsLeft > 0;
    if (d.isPlayer) this.callForRepairs(d);
    if (d.boxRequested || lapsLeft < 1) return;
    if (d.isPlayer) {
      const mine = this.onlineDriverId === null ? d.id === this.manualDriverId || !this.manualDriveEnabled : d.id === this.onlineDriverId;
      const reminded = this.pitReminder.has(d.id);
      if (this.totalLaps < MIN_LAPS_FOR_PIT || d.pitStops || reminded) return;
      if (mine ? lapsLeft === 1 : d.lap >= this.plannedPitLap(d)) {
        this.pitReminder.add(d.id);
        d.boxRequested = true;
        this.matchNextTyre(d);
        if (mine) this.emitRadio(d.lap, `${d.code} you still owe a pit stop. Box this lap.`);
      }
      return;
    }
    const due = this.totalLaps >= MIN_LAPS_FOR_PIT && !d.pitStops && d.lap >= this.plannedPitLap(d);
    if (!due && !this.wrongForWater(d.tyreCompound) && !(d.tyreLife < 26 && lapsLeft > 1)) return;
    d.boxRequested = true;
    d.nextTyre = this.tyreForWeather(lapsLeft <= SOFT_LAPS ? 'S' : d.tyreCompound === 'S' ? 'M' : 'H');
  }

  /** Mobil pemain dipanggil ke pit sekali per kejadian: ban salah untuk cuaca, atau ada komponen merah. */
  private callForRepairs(d: DriverState): void {
    const tyre = this.weatherTyre(d);
    if (!tyre) {
      // Cuaca berbalik sebelum sempat pit: panggilannya batal, kecuali ada alasan lain
      if (this.weatherCall.delete(d.id) && d.boxRequested) {
        d.boxRequested = RaceSimulation.mustPit(d) || brokenParts(d).length > 0 || this.owesPitStop(d);
        if (!this.suitsWeather(d, d.nextTyre)) d.nextTyre = this.suggestedTyre(d);
        d.tyreChosen = false;
      }
    }
    else if (!this.weatherCall.has(d.id)) {
      this.weatherCall.add(d.id);
      Object.assign(d, { boxRequested: true, nextTyre: tyre, tyreChosen: false });
    }
    if (brokenParts(d).length === 0) this.partCall.delete(d.id);
    else if (!this.partCall.has(d.id) && d.lap < this.totalLaps) {
      this.partCall.add(d.id);
      d.boxRequested = true;
      this.matchNextTyre(d);
    }
  }

  private wrongForWater(compound: TyreCompound): boolean {
    return compound === 'I' || compound === 'W' ? !this.rainActive && this.waterPct < 10 : this.waterPct > SLICK_WATER_PCT;
  }

  /** Pit otomatis: pilihan ban pemain dipakai, kecuali jenisnya salah untuk air di trek. */
  private matchNextTyre(d: DriverState): void {
    if (this.wrongForWater(d.nextTyre)) d.nextTyre = this.tyreForWeather(d.nextTyre);
  }

  /** Mobil ini belum pernah pit dan sekarang kesempatan terakhirnya. */
  public owesPitStop(d: DriverState): boolean {
    return this.totalLaps >= MIN_LAPS_FOR_PIT && !d.pitStops && this.totalLaps - d.lap === 1;
  }

  /** Lap pit terencana: rekan setim di lap berbeda supaya tidak antre di teluk yang sama. */
  private plannedPitLap(d: DriverState): number {
    const first = Math.max(1, Math.floor(this.totalLaps * 0.25));
    const window = Math.max(1, Math.ceil(this.totalLaps * 0.8) - first);
    const slot = (d.id - 1) % 2;
    return first + ((d.teamIndex + slot * Math.ceil(window / 2)) % window);
  }

  /** Spin dan keluar trek menggerus ban mobil yang disetir manual. */
  private abuseWear(d: DriverState, dt: number): number {
    const car = this.car;
    let wear = LOCK_WEAR_PER_S * (car.brake > 0 ? Math.max(car.slideFront, car.slideRear) : 0) * dt;
    const surface = this.manualSurface;
    if ((surface === 'grass' || surface === 'gravel') && d.speedKmh > OFF_TRACK_WEAR_MIN_KMH) wear += OFF_TRACK_WEAR_PER_S[surface] * dt;
    const yaw = Math.abs(car.psi);
    if (yaw > SPIN_START_RAD && !this.spinning) {
      this.spinning = true;
      wear += SPIN_WEAR;
    } else if (yaw < SPIN_END_RAD) this.spinning = false;
    return wear;
  }

  /** Racing line di posisi lap `t` (m dari garis tengah, positif = kanan). */
  public guideLane(t: number): number {
    this.ensureAiTrack();
    return this.aiTrack.lineAt(t);
  }

  /** Kecepatan aman (m/s) untuk panduan pemain di posisi lap `t`, sudah termasuk jarak rem ke tikungan berikutnya. */
  public guideSpeed(d: DriverState, t: number): number {
    if (!this.guideTrack) {
      const len = this.effectiveTrackLength();
      const n = this.trackCurvatures.length;
      // Di sisi dalam tikungan radiusnya lebih kecil daripada di garis tengah; terasa di hairpin sempit
      const onLine = this.trackCurvatures.map((k, i) => k / Math.max(MIN_ARC_RATIO, 1 + (k / len) * this.guideLane(i / n) * WORLD_SCALE));
      this.guideTrack = new AiTrack();
      this.guideTrack.ensure(onLine, len, this.trackHalfWidth, AI_LANE_MARGIN_M);
    }
    const grip = RaceSimulation.tyreGrip(d.tyreCompound, d.tyreTemp, RaceSimulation.wearPenalty(d), this.waterPct);
    return this.guideTrack.speedAt(t, grip * GUIDE_GRIP_SHARE);
  }

  /** Tikungan yang sedang atau akan dilewati dari posisi lap `t`. */
  public nextTurn(t: number): ReturnType<typeof nextTurn> {
    this.turns ??= findTurns(this.trackCurvatures, this.effectiveTrackLength());
    return nextTurn(this.turns, t);
  }

  private ensureAiTrack(): void {
    this.aiTrack.ensure(this.trackCurvatures, this.effectiveTrackLength(), this.trackHalfWidth, AI_LANE_MARGIN_M);
  }

  private static wearPenalty(d: DriverState): number {
    return d.tyreLife < 20 ? 0.91 : 1.0 - (100 - d.tyreLife) * 0.0005;
  }

  /** Grip AI di jalan basah. Beda antar-kompon kering sudah ada di kecepatan puncaknya, jadi di sini tidak dihitung lagi. */
  private aiWaterGrip(compound: TyreCompound): number {
    const grip = RaceSimulation.compoundGrip(compound, this.waterPct);
    return compound === 'I' || compound === 'W' ? grip : grip / COMPOUND_GRIP[compound];
  }

  /** AI menyerang mobil di depannya dengan ERS, lalu mengisi baterainya saat tidak ada yang diburu. */
  private aiErs(d: DriverState, index: number, dt: number): void {
    const chasing = !this.safetyCarActive && this.aiTraffic.isChasing(index);
    if (chasing && d.ersBattery > AI_ERS_ATTACK_PCT) d.ersMode = 'overtake';
    else if (!chasing || d.ersBattery <= AI_ERS_RESERVE_PCT) d.ersMode = 'auto';
    if (d.ersMode === 'auto') d.ersBattery = Math.min(100, d.ersBattery + AI_ERS_RECHARGE_PER_S * dt);
  }

  /** Kecepatan & lajur mobil AI (lihat AiDriver). Mengembalikan kecepatan baru (km/h). */
  private driveAiCar(d: DriverState, index: number, dt: number, topKmh: number, grip: number): number {
    const len = this.effectiveTrackLength();
    const limit = Math.max(0, this.trackHalfWidth - AI_LANE_MARGIN_M);
    this.ensureAiTrack();
    const form = driverForm(d.id, d.lap, this.aiForm, gridIndexOf(d.id));
    // Mobil pemain yang sedang disetir AI tanpa variasi kemampuan
    if (d.isPlayer) {
      form.pace = 1;
      form.corner = 1;
      form.brakeM = 0;
    } else form.corner += aiCornerBonus(F1_TEAMS[d.teamIndex]);
    const v = d.speedKmh / 3.6;
    const carGrip = grip * form.corner;
    let desired = Math.min(
      (topKmh * form.pace) / 3.6,
      this.aiTrack.speedAt(d.trackT + (v * dt + form.brakeM) / len, carGrip)
    );
    // Lap pemanasan dan safety car punya lajunya sendiri
    if (!this.isOnlineRace() && !this.safetyCarActive && this.warmupStage(d) !== 'formation') desired *= AI_LEVEL_SPEED[this.aiLevel];
    // Mau masuk pit: sudah melambat ke batas pit saat tiba di pintu masuk
    if (d.boxRequested) {
      const toEntryM = ((this.pitEntryT - d.trackT + 1) % 1) * len;
      desired = Math.min(desired, Math.sqrt((PIT_LIMIT_KMH / 3.6) ** 2 + 2 * PIT_APPROACH_BRAKE_MS2 * toEntryM));
    }
    const merge = d.lap > 1 ? 1 : Math.max(0, Math.min(1, (d.totalProgress * len) / AI_MERGE_M));
    const line = d.laneOffset + (this.aiTrack.lineAt(d.trackT) - d.laneOffset) * merge;
    const traffic = this.aiTraffic;
    // Lap pemanasan: urutan dijaga seperti saat safety car, hanya mobil yang merayap boleh dilewati
    traffic.plan(index, desired, line, limit, this.circuitLengthMeters / len, this.safetyCarActive || this.warmupStage(d) === 'formation', dt);
    const next = aiSpeed(v, Math.min(desired, traffic.maxSpeed), carGrip, dt);
    const lane = d.fallDrop === 0 ? aiSteer(d.laneOffset, traffic.lane, next, traffic.manoeuvre, dt) : d.laneOffset;
    // Hidung mengikuti arah gerak (positif = kiri) supaya pindah lajur tidak terlihat bergeser menyamping
    const yaw = dt > 0 ? -Math.atan2((lane - d.laneOffset) / dt, Math.max(next, 8)) : 0;
    d.headingOffset += (yaw - d.headingOffset) * Math.min(1, dt * 6);
    d.laneOffset = lane;
    return next * 3.6;
  }

  /** Fisika mobil manual dalam substep tetap. Mengembalikan jarak tempuh (m). */
  private driveManualCar(d: DriverState, dt: number, tyreGrip: number, powerFactor: number, capKmh: number): number {
    const car = this.car;
    const env = this.carEnv;
    const input = this.carInput;
    const len = this.effectiveTrackLength();
    syncCar(car, d, this.curvatureAt(d.trackT));
    input.steer = this.manualSteer;
    input.throttle = this.manualThrottle;
    input.brake = this.manualBrake;
    env.massKg = CAR_MASS_KG + d.fuelKg;
    env.powerFactor = powerFactor;
    env.capKmh = capKmh;
    env.ers = d.ersMode;
    env.battery = d.ersBattery;
    env.manualGear = this.gearboxMode === 'manual' ? this.manualGear : null;
    env.drsAllowed = this.drsAllowed(d);

    const steps = Math.max(1, Math.ceil(dt / PHYSICS_DT - 1e-6));
    const h = dt / steps;
    let dist = 0;
    // Dunia digambar 1/WORLD_SCALE kali jarak simulasi; gerak menyamping ikut skala itu supaya garis lurus tetap lurus
    const drawn = this.worldTrackLengthMeters > 0 ? 1 / WORLD_SCALE : 1;
    for (let i = 0; i < steps; i++) {
      const t = d.trackT + dist / len;
      const surface = this.surfaceAt(d.laneOffset, t);
      this.manualSurface = surface;
      const offTrack = surface === 'grass' || surface === 'gravel';
      env.grip = (offTrack ? Math.max(tyreGrip, OFF_TRACK_MIN_TYRE_GRIP) : tyreGrip) * RaceSimulation.surfaceGripFactor(surface);
      env.looseGroundPush = offTrack ? OFF_TRACK_PUSH_MS2 : 0;
      env.dragPerS = surface === 'gravel' ? GRAVEL_DRAG_PER_S : surface === 'grass' ? GRASS_DRAG_PER_S : 0;
      d.lateralVelocity = stepCar(car, input, env, h);
      d.laneOffset += d.lateralVelocity * h * drawn;
      // Maju menurut arah jalan; sisi luar tikungan menempuh jarak lebih panjang
      const along = car.vx * Math.cos(car.psi) - car.vy * Math.sin(car.psi);
      const ds = (along * h) / Math.max(MIN_ARC_RATIO, 1 + (d.laneOffset * this.curvatureAt(t)) / drawn);
      // Jalan berbelok di bawah mobil, mobilnya sendiri tidak ikut berputar
      car.psi = wrapAngle(car.psi - this.trackTurn(t, ds));
      dist += ds;
    }
    d.ersBattery = env.battery;
    d.headingOffset = car.psi;
    this.manualGripUsage = car.gripUsage;
    car.lastSpeedKmh = Math.hypot(car.vx, car.vy) * 3.6;
    car.lastLateral = d.lateralVelocity;
    car.lastHeading = d.headingOffset;
    return dist;
  }

  private drsAllowed(d: DriverState): boolean {
    if (this.rainActive || this.safetyCarActive || this.waterPct >= DRS_MAX_WATER_PCT) return false;
    if (d.speedKmh < DRS_MIN_KMH || this.surfaceAt(d.laneOffset) !== 'asphalt') return false;
    const len = this.effectiveTrackLength();
    return DRS_LOOKAHEAD_M.every((m) => Math.abs(this.curvatureAt(d.trackT + m / len)) < DRS_MAX_CURVATURE);
  }

  private tyreWallAt(d: DriverState): boolean {
    return (this.runoffAt(d.trackT) & (d.laneOffset > 0 ? RUNOFF_TYRES_RIGHT : RUNOFF_TYRES_LEFT)) !== 0;
  }

  /**
   * Batas samping trek. Di jembatan berpagar (elevasi >= FENCE_MIN_ELEVATION_M) mobil memantul dari pagar,
   * dan mobil manual juga memantul (lebih empuk) dari dinding ban.
   * Di tanjakan tanpa pagar, mobil yang melewati tepi kerb jatuh ke tanah, lalu dievakuasi ke tepi trek.
   * Mengembalikan kecepatan baru.
   */
  private applyTrackEdge(d: DriverState, speedKmh: number, dt: number): number {
    const elevation = this.elevationAt(d.trackT);
    const fenced = elevation >= FENCE_MIN_ELEVATION_M && d.fallDrop === 0;
    const manual = this.manualDriveEnabled && this.manualDriverId === d.id;
    const inTunnel = this.isInTunnel(d.trackT);
    const wall = fenced ? BRIDGE_FENCE : inTunnel ? TUNNEL_WALL : !manual || d.fallDrop > 0 ? null : this.tyreWallAt(d) ? TYRE_WALL : BARRIER;
    const sign = Math.sign(d.laneOffset) || 1;
    const onPhysics = manual && this.car.id === d.id;
    // Mobil yang menyerong menyentuh pembatas lebih dulu dengan hidung atau ekornya
    const reach = onPhysics
      ? CAR_HALF_LENGTH_M * Math.abs(Math.sin(this.car.psi)) - CAR_HALF_WIDTH_M * (1 - Math.abs(Math.cos(this.car.psi)))
      : 0;
    const outerLimit = this.trackHalfWidth + (wall?.limitM ?? RUNOFF_LIMIT_M) - reach;
    if (Math.abs(d.laneOffset) > outerLimit) {
      d.laneOffset = sign * outerLimit;
      const impactMs = d.lateralVelocity * sign;
      if (impactMs > 0) {
        d.lateralVelocity = wall ? -d.lateralVelocity * wall.bounce : 0;
        if (wall) {
          if (impactMs > MIN_DAMAGE_IMPACT_MS) this.addDamage(d, impactMs * wall.damagePerMs, this.wallPart(sign, onPhysics));
          if (onPhysics) {
            speedKmh = hitWall(this.car, sign, impactMs, wall.bounce, WALL_FRICTION);
            if (speedKmh < STUCK_KMH && impactMs > MIN_DAMAGE_IMPACT_MS) this.emitRadio(d.lap, 'Into the barrier! Release the brake, then hold it to reverse.');
          }
          else speedKmh = Math.max(0, speedKmh - impactMs * wall.scrubKmhPerMs);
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
      this.addDamage(d, Math.min(FALL_MAX_DAMAGE, d.fallDrop * FALL_DAMAGE_PER_M), 'floor');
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
    d.headingOffset *= Math.exp(-PIT_STRAIGHTEN_PER_S * dt);
    if (d.pitState === 'pit_out') {
      // Keluar dari teluk ke jalan pit sampai menyatu ke trek; pemain hanya perlu mengerem bila ingin menunggu.
      // Dulu mobil pemain diam di pintu keluar sampai gas ditekan, dan semua mobil di belakangnya ikut antre.
      const braking = this.manualDriveEnabled && this.manualDriverId === d.id && this.manualBrake > 0;
      d.speedKmh = !braking ? Math.min(PIT_LIMIT_KMH, d.speedKmh + 60 * dt) : Math.max(0, d.speedKmh - 120 * dt);
      const follow = this.pitFollow(d);
      let limitT = follow.t;
      let limitKmh = follow.kmh;
      // Lampu merah pintu keluar; yang sudah melewati titik tunggu jalan terus
      const redLight = d.pitT <= PIT_EXIT_HOLD_T && this.pitExitBlocked(d);
      if (redLight) {
        limitT = Math.min(limitT, PIT_EXIT_HOLD_T);
        limitKmh = Math.min(limitKmh, this.pitBrakeKmh(PIT_EXIT_HOLD_T - d.pitT, 0));
      }
      if (d.isPlayer && d.speedKmh > 1 && limitKmh < 1 && limitT === PIT_EXIT_HOLD_T) this.emitRadio(d.lap, 'Red light at the pit exit. Wait for traffic to clear.');
      d.speedKmh = Math.min(d.speedKmh, limitKmh);
      // Dihitung berturut-turut: sekadar mengekor mobil yang tetap berjalan bukan tertahan
      d.pitHeldSec = !braking && !redLight && d.speedKmh < PIT_HELD_KMH ? (d.pitHeldSec ?? 0) + dt : 0;
      if ((d.pitHeldSec ?? 0) > PIT_PEER_HOLD_SEC && follow.peerId !== undefined) {
        d.pitIgnored = [...(d.pitIgnored ?? []), follow.peerId];
        d.pitHeldSec = 0;
      }
      d.pitT = Math.max(d.pitT, Math.min(limitT, d.pitT + this.pitProgressPerSec(d.speedKmh) * dt));
      if (d.pitT >= 1.0) this.exitPitLane(d);
      return;
    }

    if (d.pitState === 'pit_in') {
      const stopT = this.pitBoxT(d);
      // Mengerem menuju titik berhenti: v = sqrt(2·a·jarak), minimal kecepatan merayap supaya pasti sampai
      const metersPerT = 1 / (this.pitProgressPerSec(3.6) || 1);
      const distM = Math.max(0, stopT - d.pitT) * metersPerT;
      const toStop = distM > 0 ? Math.min(PIT_LIMIT_KMH, Math.max(PIT_CRAWL_KMH, Math.sqrt(2 * PIT_BRAKE_MS2 * distM) * 3.6)) : 0;
      const follow = this.pitFollow(d);
      const target = Math.min(toStop, follow.kmh);
      d.speedKmh = Math.max(target, d.speedKmh - PIT_ENTRY_BRAKE_MS2 * 3.6 * dt);
      d.pitT = Math.max(d.pitT, Math.min(stopT, follow.t, d.pitT + this.pitProgressPerSec(d.speedKmh) * dt));
      if (d.pitT >= stopT) {
        d.pitT = stopT;
        d.pitState = 'pit_box';
        // Penalti dijalani dulu: kru baru boleh menyentuh mobil sesudahnya
        d.pitTimer = PIT_STOP_DURATION_SEC + (d.penaltySec ?? 0);
      }
      return;
    }

    d.speedKmh = 0;
    if (this.racePhase === 'formation') {
      // Kualifikasi: keluar dari teluk menurut giliran, tanpa servis
      if (this.qualiClock >= this.qualiReleaseSec(d) && !this.pitTrafficAtBox(d)) d.pitState = 'pit_out';
      return;
    }
    if (d.pitState === 'pit_box') {
      d.pitTimer -= dt;
      if (d.pitTimer > PIT_STOP_DURATION_SEC) return;
      d.penaltySec = 0;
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
        // Ditahan selama ada mobil melaju di jalan pit yang sudah terlalu dekat untuk berhenti di belakang mobil ini.
        // Mobil yang diam tidak menahan, jadi tidak mungkin saling tunggu.
        if (this.pitTrafficAtBox(d)) {
          if (d.isPlayer) {
            this.emitRadio(d.lap, `${d.code} holding in the pit box for pit lane traffic.`);
          }
          return;
        }

        d.tyreCompound = d.nextTyre;
        d.tyreLife = 100;
        d.tyreTemp = 82;
        d.bodyDamage = 0;
        d.parts = undefined;
        d.tyreChosen = false;
        this.weatherCall.delete(d.id);
        d.detachedWheel = 'none';
        d.damagePullDir = 0;
        d.tyresGone = false;
        d.pitStops = (d.pitStops ?? 0) + 1;
        d.pitHeldSec = 0;
        d.pitIgnored = undefined;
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
    if (this.racePhase === 'formation') return;
    // Grid ada di belakang garis: lintasan pertama setelah start (progres ~0) memulai lap 1, belum menyelesaikannya
    // Yang sudah finis boleh terus berjalan (tidak menghalangi garis finis) tanpa menambah lap
    // Mundur melewati garis lalu maju lagi juga tidak menambah lap
    if (d.totalProgress < d.lap - 0.5 || d.lap > this.totalLaps) return;
    d.lap++;
    if (d.lap <= this.totalLaps) return;
    // Penalti yang belum dijalani di pit ditambahkan ke waktu finis
    const held = d.penaltySec ?? 0;
    d.finishedAt = Date.now() + held * 1000;
    if (this.racePhase !== 'racing' || this.isOnlineRace()) d.penaltySec = 0;
    else if (held > 0) this.finishHoldSec = held;
    else this.endRace();
  }

  /** Titik berhenti (pitT) di teluk mobil ini; tiap pembalap punya teluk sendiri, jadi tidak ada antrean. */
  public pitBoxT(d: Pick<DriverState, 'id'>): number {
    return this.pitBoxTs[d.id - 1] ?? PIT_BOX_STOP_T;
  }

  /**
   * `pitT` baku untuk dikirim ke pemain lain (titik berhenti selalu PIT_BOX_STOP_T): mobil pemain di layar lawan bisa
   * berbeda, jadi teluknya juga berbeda. `fromSharedPitT` mengubahnya kembali ke teluknya di layar ini.
   */
  public toSharedPitT(d: Pick<DriverState, 'id' | 'pitT'>): number {
    return RaceSimulation.remapPitT(d.pitT, this.pitBoxT(d), PIT_BOX_STOP_T);
  }

  public fromSharedPitT(d: Pick<DriverState, 'id'>, sharedT: number): number {
    return RaceSimulation.remapPitT(sharedT, PIT_BOX_STOP_T, this.pitBoxT(d));
  }

  private static remapPitT(t: number, fromBox: number, toBox: number): number {
    return t <= fromBox ? (t / fromBox) * toBox : toBox + ((t - fromBox) / (1 - fromBox)) * (1 - toBox);
  }

  private static pitKmh(d: DriverState): number {
    return d.isRemotePeer ? (d.pitShownKmh ?? 0) : d.speedKmh;
  }

  /** Mobil melaju di jalan pit yang sudah terlalu dekat untuk berhenti di belakang mobil yang keluar dari teluk ini. */
  private pitTrafficAtBox(d: DriverState): boolean {
    const metersPerT = this.pitMetersPerT();
    return this.drivers.some((other) => {
      const kmh = RaceSimulation.pitKmh(other);
      if (other === d || kmh < 1 || other.pitT > d.pitT) return false;
      if (other.pitState !== 'pit_out' && !(other.pitState === 'pit_in' && this.pitBoxT(other) > d.pitT)) return false;
      const stopM = (kmh / 3.6) ** 2 / (2 * PIT_BRAKE_MS2);
      return (d.pitT - other.pitT) * metersPerT < stopM + PIT_GAP_M * PIT_WORLD_SCALE;
    });
  }

  /**
   * Keadaan pit pemain lain dari jaringan. Laporannya tetap jadi sasaran, tapi mobil di layar ini mengikuti aturan jalan
   * pit yang sama dengan mobil lokal: laporan yang tertunda, atau teluk yang berbeda di tiap layar, bisa menumpuk mobil.
   */
  public syncPeerPit(d: DriverState, state: PitState, sharedT: number): void {
    const reported = this.fromSharedPitT(d, sharedT);
    if (state !== 'track' && d.pitState === 'track') {
      const slot = this.freePitSlot(d, state, reported);
      if (slot < 0) {
        // Mulut pit masih terisi: tunggu di pintu masuk sampai laporan berikutnya
        d.targetTrackT = this.pitEntryT;
        d.speedKmh = 0;
        return;
      }
      d.pitT = slot;
      d.pitShownKmh = 0;
    }
    if (state === 'pit_box' && d.pitState !== 'pit_box') d.pitTimer = PIT_STOP_DURATION_SEC;
    d.targetPitT = reported;
    if (state === 'pit_out' && d.pitState === 'pit_box' && this.pitTrafficAtBox(d)) return;
    d.pitState = state;
  }

  /** Tempat kosong terdekat di `t` atau di belakangnya; -1 bila jalan pit penuh sampai pintu masuk. */
  private freePitSlot(d: DriverState, state: PitState, t: number): number {
    const gapT = this.pitGapT();
    const probe = { ...d, pitState: state };
    for (let moved = true; moved; ) {
      moved = false;
      for (const o of this.drivers) {
        if (o.id === d.id || o.pitState === 'track' || Math.abs(o.pitT - t) >= gapT * (1 - 1e-6)) continue;
        if (Math.abs(this.pitLateral(probe, t) - this.pitLateral(o, o.pitT)) >= PIT_SAME_LANE_M) continue;
        t = o.pitT - gapT;
        moved = true;
      }
    }
    return t < 0 ? -1 : t;
  }

  /** Mobil pemain lain mengejar posisi laporannya tanpa menembus mobil di depannya. */
  private moveShownPeer(d: DriverState, dt: number): void {
    const follow = this.pitFollow(d);
    const before = d.pitT;
    const step = Math.min((d.targetPitT - d.pitT) * Math.min(1, dt * 6.5), this.pitProgressPerSec(Math.min(PEER_CATCH_UP_KMH, follow.kmh)) * dt);
    d.pitT = Math.max(before, Math.min(follow.t, before + step));
    d.pitShownKmh = dt > 0 ? ((d.pitT - before) / dt / this.pitProgressPerSec(3.6)) * 3.6 : 0;
  }

  private pitMetersPerT(): number {
    return 1 / (this.pitProgressPerSec(3.6) || 1);
  }

  private pitGapT(): number {
    return (PIT_GAP_M * PIT_WORLD_SCALE) / this.pitMetersPerT();
  }

  /** Jarak menyamping (m, kanan positif) dari jalan pit bila mobil berada di `pitT`. Yang keluar teluk dianggap sudah mengambil jalan pit. */
  private pitLateral(d: DriverState, pitT: number): number {
    if (d.pitState === 'pit_out') return 0;
    return pitBayBlend(((pitT - this.pitBoxT(d)) * this.pitMetersPerT()) / PIT_WORLD_SCALE) * (this.pitBayOffsets[d.id - 1] ?? PIT_BAY_OFFSET_M);
  }

  /** v = sqrt(v_depan² + 2·a·ruang), ruang dalam porsi pit lane. */
  private pitBrakeKmh(roomT: number, aheadKmh: number): number {
    return Math.sqrt((aheadKmh / 3.6) ** 2 + 2 * PIT_BRAKE_MS2 * Math.max(0, roomT) * this.pitMetersPerT()) * 3.6;
  }

  /** Batas posisi & kecepatan dari mobil selajur terdekat di depan (hanya yang di depan, jadi tidak saling tunggu). */
  private pitFollow(d: DriverState): { t: number; kmh: number; peerId?: number } {
    const gapT = this.pitGapT();
    let t = 1 + gapT;
    let kmh = Infinity;
    /** Pemain lain yang paling membatasi mobil ini. */
    let peerId: number | undefined;
    for (const o of this.drivers) {
      if (o === d || o.pitState === 'track' || o.pitT < d.pitT || (o.pitT === d.pitT && o.id > d.id)) continue;
      // Dua pemain bisa saling melihat lawannya di depan (laporan tertunda), lalu saling tunggu selamanya
      if (o.isRemotePeer && d.pitIgnored?.includes(o.id)) continue;
      const lat = this.pitLateral(o, o.pitT);
      const stopT = o.pitT - gapT;
      if (
        Math.abs(this.pitLateral(d, stopT) - lat) >= PIT_SAME_LANE_M &&
        Math.abs(this.pitLateral(d, o.pitT) - lat) >= PIT_SAME_LANE_M
      ) continue;
      if (stopT < t) peerId = o.isRemotePeer && !d.isRemotePeer ? o.id : undefined;
      t = Math.min(t, stopT);
      kmh = Math.min(kmh, this.pitBrakeKmh(stopT - d.pitT, stopT > d.pitT ? RaceSimulation.pitKmh(o) : 0));
    }
    return { t, kmh, peerId };
  }

  /** Ada mobil di trek yang akan berada di lajur pintu keluar saat mobil ini sampai di sana. */
  private pitExitBlocked(d: DriverState): boolean {
    const len = this.effectiveTrackLength();
    const pitMs = PIT_LIMIT_KMH / 3.6;
    const arriveSec = ((1 - d.pitT) * this.pitMetersPerT()) / pitMs + (PIT_LIMIT_KMH - d.speedKmh) / 120;
    return this.drivers.some((o) => {
      if (o === d || o.pitState !== 'track' || o.fallDrop > 0) return false;
      if (Math.abs(o.laneOffset - this.pitExitLaneOffset) >= PIT_EXIT_LANE_M) return false;
      const v = o.speedKmh / 3.6;
      // Mobil yang berhenti atau posisi pemain lain yang macet di layar ini tidak akan pernah lewat
      if (v < PIT_EXIT_IGNORE_MS || (o.isRemotePeer && o.peerStale)) return false;
      const behindM = (((this.pitExitT - o.trackT + 1.5) % 1) - 0.5) * len - v * arriveSec;
      return behindM > -PIT_EXIT_CLEAR_M && behindM < PIT_EXIT_CLEAR_M + Math.max(0, v - pitMs) * PIT_EXIT_LOOK_SEC;
    });
  }

  private pitProgressPerSec(speedKmh: number): number {
    return this.pitLaneLengthMeters > 0 ? speedKmh / 3.6 / this.pitLaneLengthMeters : (0.22 * speedKmh) / PIT_LIMIT_KMH;
  }

  public getStandings(): DriverState[] {
    return [...this.drivers].sort(compareRacePosition);
  }

  /** Urutan untuk HUD: selama kualifikasi menurut waktu lap (jarak tempuh saat itu tidak berarti apa pun), selebihnya posisi balapan. */
  public liveStandings(): DriverState[] {
    return this.racePhase === 'formation' && this.qualiLaps > 0 ? this.qualiStandings() : this.getStandings();
  }

  /** Posisi untuk HUD; null = kualifikasi masih berjalan dan pembalap ini belum punya waktu, jadi belum punya posisi. */
  public livePosition(d: DriverState): number | null {
    if (this.racePhase === 'formation' && this.qualiLaps > 0 && !this.qualiClosed && d.qualiMs === undefined) return null;
    return this.liveStandings().indexOf(d) + 1;
  }

  public getLeaderLap(): number {
    const leader = this.getStandings()[0];
    return Math.min(this.totalLaps, leader?.lap ?? 1);
  }

  /** Kualifikasi dan lap pemanasan tidak ikut disimpan: posisi di pit atau di belakang garis tidak bisa dilanjutkan. */
  public get canSave(): boolean {
    return this.racePhase !== 'formation';
  }

  public serialize(): string {
    const snap: RaceSnapshot = {
      version: 1,
      totalLaps: this.totalLaps,
      trackTempC: this.trackTempC,
      waterPct: this.waterPct,
      rainActive: this.rainActive,
      rainPeakPct: this.rainPeakPct,
      weatherPlan: this.weatherPlan,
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

      this.car.id = -1;
      this.drivers = snap.drivers.map((d, idx) => ({
        ...d,
        id: idx + 1,
        // Mobil yang sudah finis tetap finis (lap = totalLaps + 1), termasuk saat total lap simpanan dibatasi
        lap: d.lap > snap.totalLaps ? this.totalLaps + 1 : clamp(d.lap, 1, this.totalLaps, 1),
        finishedAt: Number.isFinite(d.finishedAt) ? d.finishedAt : undefined,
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
        penaltySec: clamp(d.penaltySec, 0, MAX_PENALTY_SEC, 0),
        rulingSec: 0,
        formationAt: undefined,
        gridSlot: undefined,
        gridParked: undefined,
      }));
      // Dimuat saat lap formasi: posisi simpanan bukan lap formasi, jadi langsung balapan
      if (this.racePhase === 'formation') this.racePhase = 'racing';
      this.formationCapSec = 0;
      this.transitionSec = 0;
      this.qualiLaps = 0;
      this.qualiOrder = null;
      this.playerTeamIndex = this.drivers.find((d) => d.isPlayer)?.teamIndex ?? this.playerTeamIndex;
      this.trackTempC = clamp(snap.trackTempC, 10, 60, 32);
      this.waterPct = clamp(snap.waterPct, 0, 100, 0);
      this.rainActive = snap.rainActive === true;
      this.rainPeakPct = clamp(snap.rainPeakPct, 0, 100, HEAVY_RAIN_PCT);
      this.weatherPlan = (Array.isArray(snap.weatherPlan) ? snap.weatherPlan : [])
        .filter((w) => Number.isFinite(w?.atLap))
        .slice(0, 2)
        .map((w) => ({ atLap: w.atLap, rain: w.rain === true, heavy: w.heavy === true }));
      this.weatherCall.clear();
      this.partCall.clear();
      this.pitReminder.clear();
      this.crashCooldown.clear();
      this.shunted.clear();
      this.lastLane.clear();
      this.laneMs.clear();
      this.finishHoldSec = this.heldAtFinish()?.penaltySec ?? 0;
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
