import * as THREE from 'three';
import { F1_TEAMS } from '../core/config';
import { CircuitBounds, CircuitConfig } from './circuits';
import { buildPitCurve, buildPitLayout, PitLayout } from './PitBays';
import {
  FALL_MIN_ELEVATION_M,
  FENCE_MIN_ELEVATION_M,
  KERB_WIDTH_M,
  RUNOFF_GRAVEL_LEFT,
  RUNOFF_TUNNEL,
  RUNOFF_TYRES_LEFT,
} from './RaceSimulation';

/** Logika tata letak murni (tanpa canvas/DOM) supaya bisa diuji di node. */

export const BARRIER_OFFSET_M = 9;
export const BARRIER_SPACING_M = 3.5;
/** Jarak minimum pagar ke ruas trek mana pun, di luar setengah lebar trek (m). */
const BARRIER_CLEAR_M = 8;
export const KERB_SPACING_M = 2;
const KERB_CURVATURE = 1 / 230;
const KERB_RUN_M = 8;
export const GROUND_Y = -0.6;
const ARC_DIVISIONS = 4000;
/** Posisi lap gantry start: tepat di depan kotak pole (grid ada di ujung lap). */
export const FINISH_T = 0.001;

const HEADING_SAMPLES = 8000;

/** Arah trek (rad, positif = ke kiri) per sampel lap, dari tangen kurva yang sama dengan yang dipakai render. */
export function trackHeadings(curve: THREE.Curve<THREE.Vector3>): number[] {
  const p = new THREE.Vector3();
  return Array.from({ length: HEADING_SAMPLES }, (_, i) => {
    curve.getTangentAt(i / HEADING_SAMPLES, p);
    return Math.atan2(p.x, p.z);
  });
}

export function buildTrackCurves(data: CircuitConfig) {
  // Titik sudah dalam meter (tools/import-circuits.mjs); y disimpan 1/2,5
  const mainPts = data.mainSpline.map(([x, y, z]) => new THREE.Vector3(x, y * 2.5, z));
  const trackCurve = new THREE.CatmullRomCurve3(mainPts, true, 'catmullrom', 0.45);
  // Bawaan 200 bagian terlalu kasar untuk 5-7 km (posisi lap & kelengkungan jadi bergerigi)
  trackCurve.arcLengthDivisions = ARC_DIVISIONS;

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const pt of trackCurve.getSpacedPoints(720)) {
    minX = Math.min(minX, pt.x);
    maxX = Math.max(maxX, pt.x);
    minZ = Math.min(minZ, pt.z);
    maxZ = Math.max(maxZ, pt.z);
  }
  const bounds: CircuitBounds = {
    centerX: (minX + maxX) * 0.5,
    centerZ: (minZ + maxZ) * 0.5,
    span: Math.max(maxX - minX, maxZ - minZ),
    maxX,
  };

  const { curve: pitCurve, straightStart, straightEnd } = buildPitCurve(data);
  const pitLayout = buildPitLayout(pitCurve, straightStart, straightEnd, data.pitWidth, F1_TEAMS.length);
  return { trackCurve, pitCurve, pitLayout, bounds };
}

export interface Sample {
  x: number;
  y: number;
  z: number;
  /** Tinggi di atas tanah sekitarnya: sama dengan y, kecuali di sirkuit perbukitan (tanah ikut naik). */
  h: number;
  /** Arah maju (horizontal) dan arah kanan trek. */
  tx: number;
  tz: number;
  rx: number;
  rz: number;
  /** Jarak dari awal kurva (m). */
  s: number;
  /** Kelengkungan (1/m), positif = belok kanan. */
  k: number;
}

/** Sampel berjarak rata; kurva tertutup tidak mengulang titik awal. */
export function sampleCurve(curve: THREE.Curve<THREE.Vector3>, spacing: number, closed: boolean, hills = false): Sample[] {
  const length = curve.getLength();
  const segments = Math.max(4, Math.ceil(length / spacing));
  const count = closed ? segments : segments + 1;
  const out: Sample[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / segments;
    const p = curve.getPointAt(t);
    const d = curve.getTangentAt(t);
    const len = Math.hypot(d.x, d.z) || 1;
    const tx = d.x / len;
    const tz = d.z / len;
    const y = Math.max(0.2, p.y);
    out.push({ x: p.x, y, z: p.z, h: hills ? 0.2 : y, tx, tz, rx: -tz, rz: tx, s: t * length, k: 0 });
  }
  const ds = (length / segments) * 4;
  for (let i = 0; i < count; i++) {
    const a = out[closed ? (i - 2 + count) % count : Math.max(0, i - 2)];
    const b = out[closed ? (i + 2) % count : Math.min(count - 1, i + 2)];
    out[i].k = Math.atan2(a.tx * b.tz - a.tz * b.tx, a.tx * b.tx + a.tz * b.tz) / ds;
  }
  return out;
}

/** Kerb hanya di tikungan, diperpanjang sedikit sebelum & sesudahnya. */
export function kerbMask(samples: Sample[]): boolean[] {
  const n = samples.length;
  const run = Math.round(KERB_RUN_M / KERB_SPACING_M);
  const mask = new Array<boolean>(n).fill(false);
  for (let i = 0; i < n; i++) {
    if (Math.abs(samples[i].k) <= KERB_CURVATURE) continue;
    for (let j = -run; j <= run; j++) mask[(i + j + n) % n] = true;
  }
  return mask;
}

const CELL_M = 40;
const cellKey = (cx: number, cz: number): number => (cx + 2000) * 8192 + (cz + 2000);

export class PointGrid {
  private readonly cells = new Map<number, Sample[]>();
  constructor(points: Sample[]) {
    for (const p of points) {
      const key = cellKey(Math.floor(p.x / CELL_M), Math.floor(p.z / CELL_M));
      const cell = this.cells.get(key);
      if (cell) cell.push(p);
      else this.cells.set(key, [p]);
    }
  }

  /** True jika ada titik dalam radius r yang lolos `test`. */
  near(x: number, z: number, r: number, test?: (p: Sample) => boolean): boolean {
    const r2 = r * r;
    for (let cx = Math.floor((x - r) / CELL_M); cx <= Math.floor((x + r) / CELL_M); cx++) {
      for (let cz = Math.floor((z - r) / CELL_M); cz <= Math.floor((z + r) / CELL_M); cz++) {
        const cell = this.cells.get(cellKey(cx, cz));
        if (!cell) continue;
        for (const p of cell) {
          if ((p.x - x) ** 2 + (p.z - z) ** 2 < r2 && (!test || test(p))) return true;
        }
      }
    }
    return false;
  }
}

/** Dari tengah teluk ke muka belakang gedung pit (teluk, garasi, gedung), lihat TracksideBuildings. */
export const PIT_BUILDING_BACK_M = 4.2 + 6 + 7;
export const PADDOCK_DEPTH_M = 50;
/** Radius bebas dari sumbu terowongan di luar setengah lebar trek (m): menutup seluruh massa bangunannya. */
const TUNNEL_CLEAR_M = 14;

export interface Site {
  /** Sampel trek tiap BARRIER_SPACING_M. */
  samples: Sample[];
  halfWidth: number;
  track: PointGrid;
  pit: PointGrid;
  pitHalfWidth: number;
  tunnelT?: { from: number; to: number };
  /** Sumbu terowongan: tidak boleh ada apa pun otomatis di dekatnya. */
  tunnel: PointGrid;
  /** Area pit & paddock: tidak boleh ada pagar/pohon/tribun otomatis. */
  keepOut: { minX: number; maxX: number; minZ: number; maxZ: number };
}

export function buildSite(
  data: CircuitConfig,
  trackCurve: THREE.Curve<THREE.Vector3>,
  pitCurve: THREE.Curve<THREE.Vector3>,
  pitLayout: PitLayout
): Site {
  const samples = sampleCurve(trackCurve, BARRIER_SPACING_M, true, data.hills);
  const halfWidth = data.trackWidth / 2;
  const { tunnel } = data;
  return {
    tunnelT: tunnel,
    tunnel: new PointGrid(tunnel ? samples.filter((_, i) => i >= tunnel.from * samples.length && i <= tunnel.to * samples.length) : []),
    samples,
    halfWidth,
    track: new PointGrid(samples),
    pit: new PointGrid(sampleCurve(pitCurve, 2, false)),
    pitHalfWidth: data.pitWidth / 2,
    keepOut: {
      minX: pitLayout.bays[0].x - 30,
      maxX: pitLayout.bays[pitLayout.bays.length - 1].x + 45,
      minZ: 20 + halfWidth,
      maxZ: pitLayout.laneZ + pitLayout.bayOffsetM + PIT_BUILDING_BACK_M + (data.paddockDepthM ?? PADDOCK_DEPTH_M),
    },
  };
}

/** Titik (x,z) bebas dari semua ruas trek (di luar halfWidth + margin), jalan pit, dan area paddock. */
export function isClear(site: Site, x: number, z: number, margin: number, pitMargin = 2): boolean {
  const k = site.keepOut;
  if (x > k.minX && x < k.maxX && z > k.minZ && z < k.maxZ) return false;
  if (site.tunnel.near(x, z, site.halfWidth + TUNNEL_CLEAR_M)) return false;
  return !site.track.near(x, z, site.halfWidth + margin) && !site.pit.near(x, z, site.pitHalfWidth + pitMargin);
}

export interface BarrierSegment {
  side: -1 | 1;
  a: Sample;
  b: Sample;
  /** Indeks ruas di dalam deretannya (dipakai untuk panel iklan). */
  index: number;
}

export function barrierPoint(site: Site, p: Sample, side: number): { x: number; z: number } {
  const off = (site.halfWidth + BARRIER_OFFSET_M) * side;
  return { x: p.x + p.rx * off, z: p.z + p.rz * off };
}

/**
 * Ruas pagar di kedua sisi. Dibuang bila memotong ruas trek lain, jalan pit, paddock, bagian dalam hairpin
 * (garis offset berbalik arah) atau jembatan (pagar jembatan sendiri sudah ada).
 */
export function barrierSegments(site: Site): BarrierSegment[] {
  const { samples } = site;
  const n = samples.length;
  const out: BarrierSegment[] = [];
  for (const side of [-1, 1] as const) {
    let run: BarrierSegment[] = [];
    const flush = () => {
      // Panel = 2 ruas; potongan pendek sendirian terlihat seperti sampah
      if (run.length >= 4) out.push(...run.slice(0, run.length - (run.length % 2)));
      run = [];
    };
    for (let i = 0; i < n; i++) {
      const a = samples[i];
      const b = samples[(i + 1) % n];
      const pa = barrierPoint(site, a, side);
      const pb = barrierPoint(site, b, side);
      const ok =
        a.h < FENCE_MIN_ELEVATION_M &&
        b.h < FENCE_MIN_ELEVATION_M &&
        (pb.x - pa.x) * a.tx + (pb.z - pa.z) * a.tz > 0 &&
        [pa, pb, { x: (pa.x + pb.x) / 2, z: (pa.z + pb.z) / 2 }].every((p) => isClear(site, p.x, p.z, BARRIER_CLEAR_M));
      if (ok) run.push({ side, a, b, index: run.length });
      else flush();
    }
    flush();
  }
  return out;
}

/** Tikungan untuk kerikil & dinding ban: cukup tajam dan total beloknya berarti (bukan sekadar lengkungan). */
const CORNER_CURVATURE = 1 / 280;
const CORNER_MIN_TURN = (20 * Math.PI) / 180;
const MAX_CORNERS = 16;
/** Titik belok & keluar tikungan = tempat kelengkungan masih sekian porsi dari puncaknya. */
const CORNER_EDGE_SHARE = 0.35;
const GRAVEL_LEAD_M = 15;
const GRAVEL_TRAIL_M = 45;
const GRAVEL_MERGE_M = 25;
const GRAVEL_MIN_M = 20;
const GRAVEL_TAPER_M = 18;
/** Dinding ban hanya di area mobil biasanya melebar (mulai tengah tikungan), supaya segitiganya hemat. */
const TYRE_WALL_M = 18;

export interface Corner {
  /** Indeks sampel titik belok & keluar (end boleh >= jumlah sampel: melewati garis lap). */
  start: number;
  end: number;
  /** Sisi luar tikungan: -1 kiri, 1 kanan. */
  side: -1 | 1;
  turn: number;
}

export function sharpCorners(samples: Sample[]): Corner[] {
  const n = samples.length;
  const spacing = samples[1].s;
  const dir = (i: number) => (Math.abs(samples[i % n].k) > CORNER_CURVATURE ? Math.sign(samples[i % n].k) : 0);
  const first = samples.findIndex((_, i) => dir(i) === 0);
  const out: Corner[] = [];
  for (let i = first; i >= 0 && i < first + n; ) {
    const d = dir(i);
    let j = i + 1;
    if (d !== 0) {
      let turn = 0;
      let peak = 0;
      for (j = i; dir(j) === d; j++) {
        turn += Math.abs(samples[j % n].k) * spacing;
        peak = Math.max(peak, Math.abs(samples[j % n].k));
      }
      if (turn >= CORNER_MIN_TURN) {
        let start = i;
        let end = j - 1;
        while (Math.abs(samples[start % n].k) < peak * CORNER_EDGE_SHARE) start++;
        while (Math.abs(samples[end % n].k) < peak * CORNER_EDGE_SHARE) end--;
        // k positif = belok kanan, sisi luarnya kiri
        out.push({ start, end, side: d > 0 ? -1 : 1, turn });
      }
    }
    i = j;
  }
  return out.sort((a, b) => b.turn - a.turn).slice(0, MAX_CORNERS);
}

export interface Runoff {
  /** Lebar kerikil 0..1 per sampel, [kiri, kanan]. */
  gravel: [Float32Array, Float32Array];
  /** Ruas pagar yang diberi dinding ban. */
  walls: BarrierSegment[];
  /** Bit RUNOFF_* per sampel untuk simulasi. */
  bits: Uint8Array;
}

/** Bebas dari ruas trek lain, pit, paddock, dan cukup rendah: dari tepi kerb sampai garis pagar. */
function runoffFits(site: Site, p: Sample, side: number): boolean {
  if (p.h >= FALL_MIN_ELEVATION_M) return false;
  return [KERB_WIDTH_M + 1, 5.5, BARRIER_OFFSET_M].every((off) => {
    const d = (site.halfWidth + off) * side;
    return isClear(site, p.x + p.rx * d, p.z + p.rz * d, Math.min(off - 0.5, BARRIER_CLEAR_M), 2.5);
  });
}

/** Kerikil di sisi luar tikungan tajam (`gravel` false = sirkuit jalan raya, hanya dinding ban). */
export function planRunoff(site: Site, gravel: boolean): Runoff {
  const { samples } = site;
  const n = samples.length;
  const spacing = samples[1].s;
  const count = (m: number) => Math.round(m / spacing);
  const wrap = (i: number) => ((i % n) + n) % n;
  const corners = sharpCorners(samples);
  /** Sampel yang masuk rentang `range` tiap tikungan yang sisi luarnya `side`. */
  const span = (side: number, range: (c: Corner) => [number, number]): Uint8Array => {
    const mask = new Uint8Array(n);
    for (const c of corners) {
      if (c.side !== side) continue;
      const [from, to] = range(c);
      for (let i = from; i <= to; i++) mask[wrap(i)] = 1;
    }
    return mask;
  };
  const trap = (c: Corner): [number, number] => [c.start - count(GRAVEL_LEAD_M), c.end + count(GRAVEL_TRAIL_M)];
  const wall = (c: Corner): [number, number] => {
    const mid = Math.round((c.start + c.end) / 2);
    return [mid, mid + count(TYRE_WALL_M) - 1];
  };

  const widths = ([-1, 1] as const).map((side) => {
    const width = new Float32Array(n);
    if (!gravel) return width;
    const fits = samples.map((p) => runoffFits(site, p, side));
    const mask = span(side, trap).map((on, i) => (on && fits[i] ? 1 : 0));
    // Celah pendek antar tikungan disambung
    for (let i = 0; i < n; i++) {
      if (!mask[i] || mask[wrap(i + 1)]) continue;
      let gap = 1;
      while (gap <= count(GRAVEL_MERGE_M) && !mask[wrap(i + gap)] && fits[wrap(i + gap)]) gap++;
      if (mask[wrap(i + gap)]) for (let j = 1; j < gap; j++) mask[wrap(i + j)] = 1;
    }
    // Potongan terlalu pendek dibuang; ujung dibuat meruncing
    for (let i = 0; i < n; i++) {
      if (!mask[i] || mask[wrap(i - 1)]) continue;
      let len = 1;
      while (len < n && mask[wrap(i + len)]) len++;
      if (len < count(GRAVEL_MIN_M)) continue;
      for (let j = 0; j < len; j++) width[wrap(i + j)] = Math.min(1, ((Math.min(j, len - 1 - j) + 0.5) * spacing) / GRAVEL_TAPER_M);
    }
    return width;
  }) as [Float32Array, Float32Array];

  const tyres = [span(-1, wall), span(1, wall)];
  const index = new Map(samples.map((p, i) => [p, i]));
  const walls = barrierSegments(site).filter((seg) => tyres[seg.side < 0 ? 0 : 1][index.get(seg.a)!]);
  const bits = new Uint8Array(n);
  widths.forEach((width, s) => width.forEach((w, i) => (bits[i] |= w >= 0.5 ? RUNOFF_GRAVEL_LEFT << s : 0)));
  for (const seg of walls) bits[index.get(seg.a)!] |= RUNOFF_TYRES_LEFT << (seg.side < 0 ? 0 : 1);
  const { tunnelT } = site;
  if (tunnelT) for (let i = 0; i < n; i++) if (i >= tunnelT.from * n && i <= tunnelT.to * n) bits[i] |= RUNOFF_TUNNEL;
  return { gravel: widths, walls, bits };
}

/** Lebar rumput datar dari garis tengah: lebih sempit di bagian tinggi (cuma bahu jalan). `h` = tinggi di atas tanah. */
export function vergeProfile(halfWidth: number, trackY: number, h = trackY): { flatTo: number; end: number; y: number } {
  const y = trackY - 0.04;
  const flatTo = halfWidth + (h < FENCE_MIN_ELEVATION_M ? BARRIER_OFFSET_M + 2 : 1.8);
  return { flatTo, end: flatTo + Math.max(3, (y - GROUND_Y) * 1.5), y };
}

/** Tinggi tanah di jarak `offset` dari garis tengah trek. */
export function terrainY(halfWidth: number, trackY: number, offset: number, h = trackY): number {
  const v = vergeProfile(halfWidth, trackY, h);
  const f = Math.max(0, Math.min(1, (offset - v.flatTo) / (v.end - v.flatTo)));
  return v.y + (GROUND_Y - v.y) * f;
}

export interface StandPlan {
  /** Tengah sisi depan tribun. */
  x: number;
  y: number;
  z: number;
  /** Arah memanjang dan arah menjauhi trek. */
  ax: number;
  az: number;
  ox: number;
  oz: number;
  length: number;
}

export const STAND_DEPTH_M = 16;
const STAND_GAP_M = 12;
const CORNER_STAND_TS = [0.08, 0.16, 0.26, 0.36, 0.46, 0.56, 0.66, 0.76, 0.85, 0.93];

function standFits(site: Site, s: StandPlan): boolean {
  for (let a = -s.length / 2; a <= s.length / 2; a += 6) {
    for (let d = 0; d <= STAND_DEPTH_M; d += STAND_DEPTH_M / 2) {
      if (!isClear(site, s.x + s.ax * a + s.ox * d, s.z + s.az * a + s.oz * d, STAND_GAP_M - 1.5, 4)) return false;
    }
  }
  return true;
}

function standAt(site: Site, p: Sample, side: number, length: number): StandPlan {
  const off = (site.halfWidth + STAND_GAP_M) * side;
  return {
    x: p.x + p.rx * off,
    y: terrainY(site.halfWidth, p.y, Math.abs(off), p.h),
    z: p.z + p.rz * off,
    ax: p.tx,
    az: p.tz,
    ox: p.rx * side,
    oz: p.rz * side,
    length,
  };
}

/** Tribun utama panjang di seberang pit & di kedua sisi grid, lalu tribun tikungan di sisi luar. */
export function planStands(site: Site): StandPlan[] {
  const out: StandPlan[] = [];
  const n = site.samples.length;
  /** Tribun terpanjang yang muat di posisi itu. */
  const addLong = (p: Sample, side: number, longest: number) => {
    for (let length = longest; length >= 60; length -= 40) {
      const plan = standAt(site, p, side, length);
      const overlaps = out.some((o) => o.ox * plan.ox + o.oz * plan.oz > 0 && Math.hypot(o.x - plan.x, o.z - plan.z) < (o.length + length) / 2);
      if (!overlaps && standFits(site, plan)) {
        out.push(plan);
        return;
      }
    }
  };
  const main = site.samples.find((p) => p.x >= -30 && p.x < -20 && Math.abs(p.z - 20) < 3 && p.tx > 0.9);
  if (main) addLong(main, -1, 260);
  const grid = site.samples[Math.floor(0.988 * n)];
  for (const side of [-1, 1]) addLong(grid, side, 220);
  for (const t of CORNER_STAND_TS) {
    const p = site.samples[Math.floor(t * n)];
    if (p.h >= FENCE_MIN_ELEVATION_M) continue;
    const outside = p.k > 0 ? -1 : 1;
    for (const side of [outside, -outside]) {
      const plan = standAt(site, p, side, 42);
      const crowded = out.some((o) => Math.hypot(o.x - plan.x, o.z - plan.z) < o.length / 2 + 35);
      if (!crowded && standFits(site, plan)) {
        out.push(plan);
        break;
      }
    }
  }
  return out;
}

export function inStand(stands: StandPlan[], x: number, z: number, pad: number): boolean {
  return stands.some((s) => {
    const dx = x - s.x;
    const dz = z - s.z;
    const along = dx * s.ax + dz * s.az;
    const away = dx * s.ox + dz * s.oz;
    return Math.abs(along) < s.length / 2 + pad && away > -pad && away < STAND_DEPTH_M + pad;
  });
}

export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Spot {
  x: number;
  y: number;
  z: number;
}

/** Titik acak di sepanjang trek, di belakang pagar; makin dekat makin padat. */
export function scatterSpots(
  site: Site,
  stands: StandPlan[],
  count: number,
  minOffset: number,
  spread: number,
  margin: number,
  seed: number,
  maxX = Infinity
): Spot[] {
  const rand = seededRandom(seed);
  const out: Spot[] = [];
  for (let tries = 0; out.length < count && tries < count * 5; tries++) {
    const p = site.samples[Math.floor(rand() * site.samples.length)];
    const side = rand() < 0.5 ? -1 : 1;
    const off = site.halfWidth + minOffset + rand() ** 2 * spread;
    const x = p.x + p.rx * off * side + (rand() - 0.5) * 8;
    const z = p.z + p.rz * off * side + (rand() - 0.5) * 8;
    if (x > maxX || !isClear(site, x, z, margin, 12) || inStand(stands, x, z, 8)) continue;
    out.push({ x, y: terrainY(site.halfWidth, Math.min(p.y, 3), off, p.h), z });
  }
  return out;
}
