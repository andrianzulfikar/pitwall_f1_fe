import * as THREE from 'three';
import { CircuitConfig } from './circuits';
import { addMesh, canvasTexture, Disposables, Point, Quads } from './geometry';
import { TUNNEL_WALL_GAP_M } from './RaceSimulation';
import { GROUND_Y, Sample, sampleCurve } from './trackLayout';

/** Terowongan di bawah hotel tepi laut (Monaco): dinding darat rapat, sisi laut bertiang, hotel berjendela di atasnya. */

const STEP_M = 4;
const CEILING_M = 6.5;
/** Bawah ambang di sisi laut; di bawahnya terbuka di antara tiang. */
const LINTEL_M = 5;
const PARAPET_M = 1.1;
/** Atap hotel. */
const TOP_M = 20;
/** Tebal dinding sisi laut, dan lebar massa bangunan di sisi darat (m). */
const SEA_WALL_M = 0.8;
const LAND_MASS_M = 5;
/** Satu tiang tiap sekian sampel. */
const COLUMN_EVERY = 3;
const COLUMN_LEN_M = 2;
/** Redup di aspal dalam terowongan, plus kolam cahaya lampu. */
const SHADE = 0.55;
const POOL = 0.3;
const POOL_PERIOD_M = 14;
const FADE_M = 12;

const WALL = 0x8d867a;
const CEIL = 0x4a4743;
const CONCRETE = 0xb3ada2;
const HOTEL = 0xf3e6cc;
const TRIM = 0x8a6a3c;
const ROOF = 0x9aa0a8;
const LAMP = 0xfff2c4;
/** Texel putih polos di tekstur fasad (untuk bidang tanpa jendela). */
const PLAIN = [0.02, 0.98, 0.02, 0.98, 0.02, 0.98, 0.02, 0.98];

/** Pengali terang aspal per jarak lintasan; 1 di luar terowongan. */
export function tunnelShade(data: CircuitConfig, lapM: number): (s: number) => number {
  const t = data.tunnel;
  if (!t) return () => 1;
  return (s) => {
    const inside = Math.max(0, Math.min(1, Math.min(s - t.from * lapM, t.to * lapM - s) / FADE_M));
    return 1 - inside * (1 - SHADE - POOL * Math.max(0, Math.cos((s / POOL_PERIOD_M) * Math.PI * 2)));
  };
}

export function tunnelSamples(data: CircuitConfig, trackCurve: THREE.Curve<THREE.Vector3>): Sample[] {
  const t = data.tunnel;
  if (!t) return [];
  const all = sampleCurve(trackCurve, STEP_M, true);
  return all.filter((_, i) => i >= t.from * all.length && i <= t.to * all.length);
}

function facadeTexture(): THREE.CanvasTexture {
  return canvasTexture(
    64,
    64,
    (ctx) => {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, 64, 64);
      ctx.fillStyle = '#35506e';
      for (const x of [8, 40]) ctx.fillRect(x, 12, 18, 38);
      ctx.fillStyle = '#c9b894';
      ctx.fillRect(0, 56, 64, 8);
    },
    true
  );
}

export function buildTunnel(
  group: THREE.Group,
  data: CircuitConfig,
  trackCurve: THREE.Curve<THREE.Vector3>,
  disposables: Disposables
): void {
  const samples = tunnelSamples(data, trackCurve);
  if (samples.length < 2) return;
  const inner = new Quads();
  const lamps = new Quads();
  const shell = new Quads();
  const w = data.trackWidth / 2 + TUNNEL_WALL_GAP_M;
  const sea = -w - SEA_WALL_M;
  const land = w + LAND_MASS_M;

  const at = (p: Sample, off: number, y: number, along = 0): Point => [p.x + p.rx * off + p.tx * along, y, p.z + p.rz * off + p.tz * along];
  /** Bidang memanjang a->b di antara dua titik penampang (offset, tinggi di atas jalan; null = tanah). */
  const span = (q: Quads, a: Sample, b: Sample, o0: number, y0: number | null, o1: number, y1: number, color: number, uv = PLAIN) => {
    const h = (p: Sample, y: number | null) => (y === null ? GROUND_Y : p.y + y);
    q.add(at(a, o0, h(a, y0)), at(b, o0, h(b, y0)), at(b, o1, h(b, y1)), at(a, o1, h(a, y1)), color, uv);
  };
  const windows = (a: Sample, b: Sample) => {
    const u0 = a.s / 4;
    const u1 = b.s / 4;
    const v = (TOP_M - CEILING_M) / 3.4;
    return [u0, 0, u1, 0, u1, v, u0, v];
  };

  for (let i = 0; i + 1 < samples.length; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    span(inner, a, b, w, -0.15, w, CEILING_M, WALL);
    span(inner, a, b, -w, CEILING_M, w, CEILING_M, CEIL);
    span(inner, a, b, -w, -0.15, -w, PARAPET_M, WALL);
    span(inner, a, b, -w, LINTEL_M, -w, CEILING_M, WALL);
    span(inner, a, b, sea, PARAPET_M, -w, PARAPET_M, CONCRETE);
    span(inner, a, b, sea, LINTEL_M, -w, LINTEL_M, CEIL);
    if (i % 2 === 0) for (const off of [-w * 0.45, w * 0.45]) span(lamps, a, b, off - 0.25, CEILING_M - 0.05, off + 0.25, CEILING_M - 0.05, LAMP);
    // Kulit luar: dinding penahan + hotel
    span(shell, a, b, sea, null, sea, PARAPET_M, CONCRETE);
    span(shell, a, b, sea, LINTEL_M, sea, CEILING_M, TRIM);
    span(shell, a, b, land, null, land, CEILING_M, CONCRETE);
    for (const off of [sea, land]) span(shell, a, b, off, CEILING_M, off, TOP_M, HOTEL, windows(a, b));
    span(shell, a, b, sea, TOP_M, land, TOP_M, ROOF);
  }
  // Tiang sisi laut
  for (let i = 0; i < samples.length; i += COLUMN_EVERY) {
    const p = samples[i];
    const half = COLUMN_LEN_M / 2;
    for (const off of [-w, sea]) inner.add(at(p, off, p.y, -half), at(p, off, p.y, half), at(p, off, p.y + LINTEL_M, half), at(p, off, p.y + LINTEL_M, -half), CONCRETE);
    for (const end of [-half, half]) inner.add(at(p, -w, p.y, end), at(p, sea, p.y, end), at(p, sea, p.y + LINTEL_M, end), at(p, -w, p.y + LINTEL_M, end), WALL);
  }
  // Muka portal di kedua ujung
  for (const p of [samples[0], samples[samples.length - 1]]) {
    const face = (o0: number, o1: number, y0: number, y1: number, color: number) =>
      shell.add(at(p, o0, y0), at(p, o1, y0), at(p, o1, y1), at(p, o0, y1), color, PLAIN);
    face(sea, -w, GROUND_Y, p.y + CEILING_M, CONCRETE);
    face(w, land, GROUND_Y, p.y + CEILING_M, CONCRETE);
    face(sea, land, p.y + CEILING_M, p.y + CEILING_M + 1.4, TRIM);
    face(sea, land, p.y + CEILING_M + 1.4, p.y + TOP_M, HOTEL);
  }

  const map = facadeTexture();
  disposables.push(map);
  // Bagian dalam tidak bergantung matahari: terang merata oleh lampunya sendiri
  addMesh(group, inner.build(), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }), disposables);
  addMesh(group, lamps.build(), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }), disposables);
  addMesh(group, shell.build(), new THREE.MeshLambertMaterial({ map, vertexColors: true, side: THREE.DoubleSide }), disposables).castShadow = true;
}
