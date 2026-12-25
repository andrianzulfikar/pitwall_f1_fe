/**
 * Impor garis tengah sirkuit asli (bacinger/f1-circuits, MIT; lihat THIRD_PARTY_NOTICES.md) ke src/engine/circuits/*.json.
 *
 *   node tools/import-circuits.mjs <folder berisi it-1922.json, mc-1929.json, ...> [id sirkuit]
 *
 * Deterministik. Hasil dalam meter: lintasan start searah +x di z = 20, kanan arah laju (+z) = pit (= infield, kecuali Interlagos & Marina Bay
 * yang berlawanan jarum jam: pit di sisi luar).
 * Deformasi dari aslinya, berurutan (semuanya kecuali relaksasi adalah warp bidang monoton, jadi tidak bisa membuat
 * lintasan saling memotong):
 *  1. putar (tanpa cermin) + skala seragam sehingga panjang akhir = lengthMeters;
 *  2. `stretch`: lintasan start yang terlalu pendek untuk pit + grid dipanjangkan;
 *  3. lintasan start diluruskan (geser z menurut x);
 *  4. ruas di sisi infield digeser menjauh bila tidak muat pit + garasi;
 *  5. relaksasi lokal: radius minimum dan jarak antar ruas.
 * `ref` di JSON = garis setelah langkah 1-4, dipakai tes kemiripan bentuk.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const START_Z = 20;
/** Ruas yang harus lurus sempurna relatif tengah pit (m): jalan pit ±190, garis lap +200, gantry sesudahnya. */
const FLAT_FROM = -200;
const FLAT_TO = 215;
const LAP_X = 200;
const PIT_ENTRY_X = 150;
const PIT_STRAIGHT_X = 112;
const FLAT_TAPER_M = 160;
const PIT_GAP_M = 1.5;
/** Dari garis tengah jalan pit ke muka belakang gedung pit (teluk 5,5 + garasi + gedung), lihat TracksideBuildings. */
const PIT_BUILDING_M = 5.5 + 4.2 + 6 + 7;
const PADDOCK_MIN_M = 8;
const PADDOCK_FULL_M = 50;
/** Ruang antara paddock dan garis tengah ruas lain, di luar setengah lebar (m). */
const PADDOCK_MARGIN_M = 10;
const STEP_M = 4;
/** Jarak minimum antar ruas yang tidak bertetangga = lebar trek + sekian (m). */
const VERGE_M = 20;
/** Ruas dianggap bertetangga bila jarak busurnya < sekian × jarak minimum. */
const ADJACENT_FACTOR = 2.2;
const RADIUS_MARGIN_M = 10;

/** Indeks = titik data asli. `straight` = dua titik acuan lintasan start; `pitAt` = tengah pit dari titik pertama (m). */
const CIRCUITS = {
  monza: { file: 'it-1922', trackWidth: 18, y: 0, straight: [117, 2], pitAt: 520 },
  monaco: {
    file: 'mc-1929', trackWidth: 15, y: 0.75, straight: [111, 128], pitAt: 232,
    // [titik data, tinggi m]: naik Beau Rivage -> Casino, turun lewat Mirabeau/Loews sebelum Portier
    elevation: [[129, 0.75], [136, 1.4], [150, 4.6], [0, 6], [12, 5.8], [22, 3.8], [32, 1.7], [38, 0.75]],
    tunnel: [40, 55.5],
    // Sisi laut: kiri arah laju dari terowongan sampai Rascasse
    sea: [39, 101],
  },
  silverstone: {
    file: 'gb-1948', trackWidth: 18, y: 0, straight: [73, 82], pitAt: 212,
    stretch: { from: 70, to: 150, add: 215 },
  },
  spa: {
    file: 'be-1925', trackWidth: 19, y: 0, straight: [150, 2], pitAt: 262,
    // Eau Rouge/Raidillon naik, Kemmel tinggi, turun lagi menjelang Malmedy
    elevation: [[14, 0.2], [27, 8], [48, 8], [80, 0.2]],
  },
  suzuka: {
    file: 'jp-1962', trackWidth: 18, y: 0, straight: [170, 2], pitAt: 330,
    // Jembatan angka-8: ruas belakang (130R) lewat di atas ruas Degner -> hairpin
    bridge: { lower: [66, 74], upper: [128, 144], height: 7.5, deckHalfM: 45, rampM: 230 },
  },
  redbullring: {
    file: 'at-1969', trackWidth: 18, y: 0, straight: [76, 2], pitAt: 360,
    // Tanjakan T1 -> Remus (T3), lalu turun
    elevation: [[4, 0.2], [18, 8], [30, 6], [52, 2.5], [68, 0.2]],
  },
  interlagos: {
    file: 'br-1940', trackWidth: 18, y: 0, straight: [165, 1], pitAt: 250,
    // Senna S turun ke Curva do Sol, lapangan dalam naik turun, tanjakan Junção ke garis start
    elevation: [[14, 0.2], [44, 2], [72, 6], [104, 6], [140, 0.2]],
  },
  hungaroring: {
    file: 'hu-1986', trackWidth: 18, y: 0, straight: [139, 2], pitAt: 260,
    // Lembah di T3, naik ke T4 dan bagian belakang di punggung bukit
    elevation: [[20, 0.2], [42, 6], [80, 6], [114, 0.2]],
  },
  barcelona: {
    // Tata letak 2023+: dua tikungan terakhir tanpa chicane
    file: 'es-1991', trackWidth: 18, y: 0, straight: [147, 5], pitAt: 240,
    // Naik di T3, turun ke T5, naik lagi ke Campsa (T9)
    elevation: [[14, 0.2], [40, 5], [60, 2.5], [86, 8], [116, 0.2]],
  },
  shanghai: { file: 'cn-2004', trackWidth: 18, y: 0, straight: [138, 1], pitAt: 450 },
  singapore: {
    // Tata letak 2023+ (tanpa tribun terapung)
    // Data aslinya searah jarum jam; balapannya berlawanan, jadi indeks di sini = 114 - indeks data
    file: 'sg-2008', reverse: true, trackWidth: 17, y: 0.75, straight: [112, 1], pitAt: 240,
    // Teluk Marina di kanan Raffles Avenue
    sea: [89, 103], seaSide: 1,
  },
  bahrain: { file: 'bh-2002', trackWidth: 18, y: 0, straight: [91, 2], pitAt: 300 },
};

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smoothstep = (v) => clamp01(v) ** 2 * (3 - 2 * clamp01(v));
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/** Titik data (lon/lat) ke meter: x = timur, z = selatan (tanpa cermin dilihat dari atas). */
function project(file) {
  const coords = JSON.parse(readFileSync(file, 'utf8')).features[0].geometry.coordinates.slice(0, -1);
  const lat = coords.reduce((s, p) => s + p[1], 0) / coords.length;
  return coords.map(([lon, la]) => ({ x: lon * 111320 * Math.cos((lat * Math.PI) / 180), z: -la * 110574 }));
}

/** Putar supaya acuan start = +x, titik pertamanya di (0, START_Z), lalu rapatkan; `u` = posisi dalam indeks data. */
function align(raw, [a, b], scale) {
  const ang = -Math.atan2(raw[b].z - raw[a].z, raw[b].x - raw[a].x);
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  const pts = raw.map((p) => {
    const x = p.x - raw[a].x;
    const z = p.z - raw[a].z;
    return { x: (x * c - z * s) * scale, z: (x * s + z * c) * scale + START_Z };
  });
  const dense = [];
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length];
    const steps = Math.max(1, Math.ceil(dist(p, q) / 2));
    for (let k = 0; k < steps; k++) {
      const f = k / steps;
      dense.push({ x: p.x + (q.x - p.x) * f, z: p.z + (q.z - p.z) * f, u: i + f });
    }
  });
  return dense;
}

const inRange = (u, [a, b]) => (a <= b ? u >= a && u <= b : u >= a || u <= b);

/** Penuh di sekitar lintasan start, melandai ke ruas yang jauh; urutan titik per garis z tetap, jadi tidak memotong. */
function stretch(pts, { from, to, add }) {
  for (const p of pts) p.x += add * clamp01((p.x - from) / (to - from)) * (1 - smoothstep((Math.abs(p.z - START_Z) - 80) / 500));
}

/** Luruskan lintasan start: z digeser sebesar simpangan lintasan start di x yang sama (melandai di luar ujungnya). */
function flatten(pts, straight) {
  const line = pts.filter((p) => inRange(p.u, straight)).map((p) => ({ x: p.x, d: p.z - START_Z })).sort((a, b) => a.x - b.x);
  const first = line[0];
  const last = line[line.length - 1];
  const offset = (x) => {
    if (x <= first.x) return first.d * smoothstep(1 - (first.x - x) / FLAT_TAPER_M);
    if (x >= last.x) return last.d * smoothstep(1 - (x - last.x) / FLAT_TAPER_M);
    const i = Math.max(1, line.findIndex((p) => p.x >= x));
    const a = line[i - 1];
    const b = line[i];
    return a.d + ((b.d - a.d) * (x - a.x)) / (b.x - a.x || 1);
  };
  // Simpangan hanya untuk ruas di sekitar lintasan start; ruas jauh di seberang tidak ikut melengkung
  for (const p of pts) p.z -= offset(p.x) * smoothstep(1 - (Math.abs(p.z - START_Z) - 120) / 200);
}

const inPitSpan = (x) => x > -150 && x < 190;

/** Jarak (m) ruas infield terdekat dari lintasan start di rentang pit/paddock. */
function nearestInfield(pts, straight) {
  let best = Infinity;
  for (const p of pts) if (!inRange(p.u, straight) && inPitSpan(p.x) && p.z - START_Z > 25) best = Math.min(best, p.z - START_Z);
  return best;
}

function pushInfield(pts, straight, need) {
  const gap = nearestInfield(pts, straight);
  if (gap >= need) return 0;
  const push = need - gap;
  for (const p of pts) {
    const wx = smoothstep(1 - Math.max(0, -150 - p.x, p.x - 190) / 140);
    p.z += push * wx * smoothstep((p.z - START_Z - 8) / (gap - 8));
  }
  return push;
}

/** Sampel ulang kurva tertutup berjarak rata mulai dari titik `startIndex`. */
function resample(pts, startIndex) {
  const n = pts.length;
  const at = (i) => pts[(startIndex + i) % n];
  const cum = [0];
  for (let i = 1; i <= n; i++) cum.push(cum[i - 1] + dist(at(i - 1), at(i % n)));
  const total = cum[n];
  const count = Math.round(total / STEP_M);
  const out = [];
  for (let k = 0, i = 0; k < count; k++) {
    const s = (k / count) * total;
    while (cum[i + 1] < s) i++;
    const a = at(i);
    const b = at((i + 1) % n);
    const f = (s - cum[i]) / (cum[i + 1] - cum[i] || 1);
    const du = b.u >= a.u ? b.u - a.u : 0;
    out.push({ x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, u: a.u + du * f });
  }
  return out;
}

function radiusAt(p, i, w) {
  const n = p.length;
  const a = p[(i - w + n) % n];
  const b = p[i];
  const c = p[(i + w) % n];
  const cross = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x));
  return cross < 1e-9 ? Infinity : (dist(a, b) * dist(b, c) * dist(a, c)) / (2 * cross);
}

/** Titik potong dua rentang data (jembatan): indeks sampel di ruas bawah & atas. */
function crossing(p, { lower, upper }) {
  let best = null;
  p.forEach((a, i) => {
    if (!inRange(a.u, lower)) return;
    p.forEach((b, j) => {
      if (inRange(b.u, upper) && (!best || dist(a, b) < best.d)) best = { i, j, d: dist(a, b) };
    });
  });
  return best;
}

function relax(p, cfg, pinned) {
  const n = p.length;
  const hw = cfg.trackWidth / 2;
  const minRadius = hw + RADIUS_MARGIN_M;
  const minGap = cfg.trackWidth + VERGE_M;
  const adjacent = Math.ceil((minGap * ADJACENT_FACTOR) / STEP_M);
  const exempt = cfg.bridge ? crossing(p, cfg.bridge) : null;
  const ringGap = (i, j) => Math.min(Math.abs(i - j), n - Math.abs(i - j));
  const nearCrossing = (i, j) =>
    exempt && ((ringGap(i, exempt.i) < 40 && ringGap(j, exempt.j) < 40) || (ringGap(i, exempt.j) < 40 && ringGap(j, exempt.i) < 40));
  let bad = 0;
  for (let iter = 0; iter < 1500; iter++) {
    bad = 0;
    const dx = new Float64Array(n);
    const dz = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      for (let j = i + adjacent; j < n; j++) {
        const x = p[i].x - p[j].x;
        const z = p[i].z - p[j].z;
        if (Math.abs(x) >= minGap || Math.abs(z) >= minGap || ringGap(i, j) < adjacent) continue;
        const d = Math.hypot(x, z);
        if (d >= minGap - 0.5 || d < 1e-6 || nearCrossing(i, j)) continue;
        bad++;
        const push = (0.3 * (minGap - d)) / d;
        // Sebar ke tetangga supaya pergeserannya halus
        for (let k = -10; k <= 10; k++) {
          const w = smoothstep(1 - Math.abs(k) / 11);
          for (const [idx, sign] of [[(i + k + n) % n, 1], [(j + k + n) % n, -1]]) {
            if (Math.abs(x * push * sign * w) > Math.abs(dx[idx])) dx[idx] = x * push * sign * w;
            if (Math.abs(z * push * sign * w) > Math.abs(dz[idx])) dz[idx] = z * push * sign * w;
          }
        }
      }
    }
    for (let i = 0; i < n; i++) {
      p[i].x += dx[i] * 0.5;
      p[i].z += dz[i] * 0.5;
    }
    const sharp = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      if (radiusAt(p, i, 3) >= minRadius && radiusAt(p, i, 1) >= minRadius * 0.9) continue;
      bad++;
      for (let k = -6; k <= 6; k++) sharp[(i + k + n) % n] = Math.max(sharp[(i + k + n) % n], 1 - Math.abs(k) / 7);
    }
    const next = p.map((q, i) => {
      // Sedikit peredam di awal menghilangkan gerigi data
      const w = Math.max(sharp[i] * 0.5, iter < 4 ? 0.3 : 0);
      const a = p[(i - 1 + n) % n];
      const b = p[(i + 1) % n];
      return { x: q.x + ((a.x + b.x) / 2 - q.x) * w, z: q.z + ((a.z + b.z) / 2 - q.z) * w };
    });
    p.forEach((q, i) => {
      q.x = next[i].x;
      q.z = pinned[i] ? START_Z : next[i].z;
    });
    if (bad === 0 && iter > 4) return `${iter} iterasi`;
  }
  return `sisa ${bad} pelanggaran`;
}

/** Titik kendali: rapat di tikungan, renggang di lurus. */
function controlPoints(p) {
  const n = p.length;
  const want = p.map((_, i) => {
    const r = radiusAt(p, i, 3);
    return r < 45 ? 2 : r < 100 ? 3 : r < 300 ? 5 : 7;
  });
  // Perubahan jarak bertahap, supaya Catmull-Rom tidak bergelombang
  for (let i = 0; i < 2 * n; i++) want[i % n] = Math.min(want[i % n], want[(i - 1 + n) % n] + 1);
  for (let i = 2 * n - 1; i >= 0; i--) want[i % n] = Math.min(want[i % n], want[(i + 1) % n] + 1);
  const picked = [0];
  for (let i = 1; i < n; i++) {
    if (i - picked[picked.length - 1] >= want[i] && n - i >= 2) picked.push(i);
  }
  return picked;
}

const curveOf = (spline) => {
  const c = new THREE.CatmullRomCurve3(spline.map(([x, y, z]) => new THREE.Vector3(x, y * 2.5, z)), true, 'catmullrom', 0.45);
  c.arcLengthDivisions = 4000;
  return c;
};

/** Tinggi (m) per sampel dari kunci [indeks sampel, tinggi], melingkar, peralihan halus. */
function heights(n, keys, base) {
  if (!keys.length) return new Array(n).fill(base);
  const sorted = [...keys].sort((a, b) => a[0] - b[0]);
  return Array.from({ length: n }, (_, i) => {
    let j = sorted.findIndex((k) => k[0] > i);
    if (j < 0) j = 0;
    const b = sorted[j];
    const a = sorted[(j - 1 + sorted.length) % sorted.length];
    const span = (b[0] - a[0] + n) % n || n;
    return a[1] + (b[1] - a[1]) * smoothstep(((i - a[0] + n) % n) / span);
  });
}

const nearestIndex = (p, u) => p.reduce((best, q, i) => (Math.abs(q.u - u) < Math.abs(p[best].u - u) ? i : best), 0);

function build(id, cfg, dir) {
  const target = path.join(ROOT, 'src/engine/circuits', `${id}.json`);
  const data = JSON.parse(readFileSync(target, 'utf8'));
  const raw = project(path.join(dir, `${cfg.file}.json`));
  if (cfg.reverse) raw.reverse();
  const hw = cfg.trackWidth / 2;
  const laneZ = hw + data.pitWidth / 2 + PIT_GAP_M;
  const need = laneZ + PIT_BUILDING_M + PADDOCK_MIN_M + hw + PADDOCK_MARGIN_M;
  let scale = 1;
  let result;
  for (let round = 0; round < 6; round++) {
    const pts = align(raw, cfg.straight, scale);
    if (cfg.stretch) stretch(pts, cfg.stretch);
    flatten(pts, cfg.straight);
    for (const q of pts) q.x -= cfg.pitAt;
    const pushed = pushInfield(pts, cfg.straight, need);
    let start = -1;
    pts.forEach((q, i) => {
      if (inRange(q.u, cfg.straight) && (start < 0 || Math.abs(q.x - LAP_X) < Math.abs(pts[start].x - LAP_X))) start = i;
    });
    const p = resample(pts, start);
    const pinned = p.map((q) => inRange(q.u, cfg.straight) && q.x >= FLAT_FROM && q.x <= FLAT_TO);
    const ref = p.filter((_, i) => i % 6 === 0).map((q) => [q.x, q.z]);
    const relaxed = relax(p, cfg, pinned);
    const n = p.length;
    let keys = (cfg.elevation ?? []).map(([u, h]) => [nearestIndex(p, u), h]);
    if (cfg.bridge) {
      const cross = crossing(p, cfg.bridge);
      const { deckHalfM, rampM, height } = cfg.bridge;
      const at = (m) => (cross.j + Math.round(m / STEP_M) + n) % n;
      keys = [[at(-deckHalfM - rampM), cfg.y], [at(-deckHalfM), height], [at(deckHalfM), height], [at(deckHalfM + rampM), cfg.y]];
    }
    const h = heights(n, keys, cfg.y);
    const spline = controlPoints(p).map((i) => [+p[i].x.toFixed(1), +(h[i] / 2.5).toFixed(2), +p[i].z.toFixed(1)]);
    const curve = curveOf(spline);
    const length = curve.getLength();
    result = { p, spline, curve, length, ref, relaxed, pushed, scale };
    if (Math.abs(length - data.lengthMeters) < 3) break;
    scale *= data.lengthMeters / length;
  }

  const { p, spline, curve, length, ref, relaxed, pushed } = result;
  /** Posisi lap (0..1) titik data `u`. */
  const lapT = (u) => +(nearestIndex(p, u) / p.length).toFixed(4);
  const y = cfg.y / 2.5;
  data.trackWidth = cfg.trackWidth;
  data.mainSpline = spline;
  data.pitSpline = [
    [-PIT_ENTRY_X, y, START_Z],
    [-PIT_STRAIGHT_X, y, START_Z + laneZ],
    [PIT_STRAIGHT_X, y, START_Z + laneZ],
    [PIT_ENTRY_X, y, START_Z],
  ];
  const infield = nearestInfield(p, cfg.straight);
  data.paddockDepthM = Math.floor(Math.max(PADDOCK_MIN_M, Math.min(PADDOCK_FULL_M, infield - laneZ - PIT_BUILDING_M - hw - PADDOCK_MARGIN_M)));
  if (cfg.tunnel) data.tunnel = { from: lapT(cfg.tunnel[0]), to: lapT(cfg.tunnel[1]) };
  if (cfg.sea) data.water = waterPolygon(curve, lapT(cfg.sea[0]), lapT(cfg.sea[1]), hw, cfg.seaSide ?? -1);
  data.ref = ref.map(([x, z]) => [Math.round(x), Math.round(z)]);
  writeFileSync(target, format(data));
  console.log(id, JSON.stringify({
    points: spline.length, length: Math.round(length), scale: +result.scale.toFixed(3), relaxed, pushInfieldM: Math.round(pushed),
    paddockDepthM: data.paddockDepthM, tunnel: data.tunnel,
  }));
}

/** Air: dari satu sisi ruas pelabuhan (-1 kiri, 1 kanan arah laju) melebar jauh ke laut. */
function waterPolygon(curve, from, to, hw, side) {
  const shore = [];
  const normals = [];
  const steps = 40;
  for (let i = 0; i <= steps; i++) {
    const t = from + ((to - from) * i) / steps;
    const d = curve.getTangentAt(t);
    shore.push(curve.getPointAt(t));
    normals.push({ x: -d.z * side, z: d.x * side });
  }
  const sum = normals.reduce((s, q) => ({ x: s.x + q.x, z: s.z + q.z }), { x: 0, z: 0 });
  const len = Math.hypot(sum.x, sum.z);
  const sea = { x: sum.x / len, z: sum.z / len };
  const all = curve.getSpacedPoints(1600);
  const offset = hw + 16;
  // Tepi air mundur bila masih terlalu dekat ruas trek mana pun
  const edge = shore.map((p) => {
    let q = { x: p.x + sea.x * offset, z: p.z + sea.z * offset };
    for (let k = 0; k < 80 && all.some((a) => Math.hypot(a.x - q.x, a.z - q.z) < offset - 1); k++) q = { x: q.x + sea.x * 4, z: q.z + sea.z * 4 };
    return q;
  });
  const out = (q) => ({ x: q.x + sea.x * 1500, z: q.z + sea.z * 1500 });
  return [...edge, out(edge[edge.length - 1]), out(edge[0])].map((q) => [Math.round(q.x), Math.round(q.z)]);
}

/** JSON ringkas: larik titik beberapa per baris. */
function format(data) {
  const lines = Object.entries(data).map(([k, v]) => {
    if (!['mainSpline', 'pitSpline', 'ref', 'water'].includes(k)) return `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`;
    const rows = [];
    for (let i = 0; i < v.length; i += 4) rows.push('    ' + v.slice(i, i + 4).map((q) => JSON.stringify(q)).join(', '));
    return `  ${JSON.stringify(k)}: [\n${rows.join(',\n')}\n  ]`;
  });
  return `{\n${lines.join(',\n')}\n}\n`;
}

const dir = process.argv[2];
if (!dir) throw new Error('pakai: node tools/import-circuits.mjs <folder geojson> [id]');
for (const [id, cfg] of Object.entries(CIRCUITS)) if (!process.argv[3] || process.argv[3] === id) build(id, cfg, dir);
