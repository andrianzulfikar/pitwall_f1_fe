import * as THREE from 'three';
import { CircuitConfig } from './circuits';
import { addMesh, canvasTexture, Disposables, Point, Quads } from './geometry';
import { tunnelShade } from './Tunnel';
import { KERB_WIDTH_M } from './RaceSimulation';
import {
  BARRIER_OFFSET_M,
  FINISH_T,
  GROUND_Y,
  KERB_SPACING_M,
  kerbMask,
  Runoff,
  Sample,
  sampleCurve,
  seededRandom,
  Site,
  vergeProfile,
} from './trackLayout';

/** Tekstur diulang tiap sekian meter. */
const ASPHALT_TILE_M = 6;
const GROUND_TILE_M = 24;
/** Mobil diletakkan di tinggi kurva, jadi permukaan jalan nyaris rata dengan kurva (roda tidak tenggelam). */
const ROAD_Y = 0.005;
export const PIT_Y = 0;
const PAINT_Y = 0.015;
const LINE_IN_M = 0.45;
const LINE_OUT_M = 0.12;
const GRAVEL_TILE_M = 4;
const WHITE = 0xf8fafc;
const DEFAULT_KERB = 0xd93829;
const DEFAULT_GRASS = 0x3f7d4d;
const PAVEMENT = 0x8b8f96;
/** Dinding penahan di tepi ruas tinggi: jarak dari tepi aspal, warna, dan jarak busur "ruas lain". */
const WALL_OFFSET_M = 1.8;
const WALL_COLOR = 0xa8a29a;
const WALL_ARC_M = 90;

const at = (p: Sample, off: number, y: number): Point => [p.x + p.rx * off, y, p.z + p.rz * off];

function noiseTexture(
  base: string,
  dots: Array<[string, number, number]>,
  stripes = false,
  px = 256,
  extra?: (ctx: CanvasRenderingContext2D) => void
): THREE.CanvasTexture {
  return canvasTexture(
    px,
    px,
    (ctx) => {
      const rand = seededRandom(7);
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, px, px);
      if (stripes) {
        ctx.fillStyle = 'rgba(0,0,0,0.13)';
        ctx.fillRect(0, 0, 256, 128);
        // Bercak lebar supaya rumput tidak terlihat seperti cat rata
        for (let i = 0; i < 40; i++) {
          ctx.fillStyle = i % 2 ? 'rgba(255,255,220,0.07)' : 'rgba(0,30,0,0.07)';
          ctx.beginPath();
          ctx.arc(rand() * 256, rand() * 256, 8 + rand() * 22, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      for (const [color, count, size] of dots) {
        ctx.fillStyle = color;
        for (let i = 0; i < count; i++) ctx.fillRect(rand() * px, rand() * px, size, size);
      }
      extra?.(ctx);
    },
    true
  );
}

/** Pita mengikuti sampel; `offsets` dari kiri ke kanan, `shade` mengalikan warna per lajur, `light` per jarak. */
function ribbon(
  samples: Sample[],
  closed: boolean,
  offsets: number[],
  shades: number[],
  yOffset: number,
  light: (s: number) => number = () => 1
): THREE.BufferGeometry {
  const rows = samples.length + (closed ? 1 : 0);
  const total = closed
    ? samples[samples.length - 1].s + (samples[1].s - samples[0].s)
    : samples[samples.length - 1].s;
  // Jumlah ubin bulat supaya sambungan lap tidak terlihat
  const tiles = Math.max(1, Math.round(total / ASPHALT_TILE_M));
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const w = offsets.length;
  for (let i = 0; i < rows; i++) {
    const p = samples[i % samples.length];
    const v = ((i === samples.length ? total : p.s) / total) * tiles;
    for (let c = 0; c < w; c++) {
      pos.push(...at(p, offsets[c], p.y + yOffset));
      uv.push(offsets[c] / ASPHALT_TILE_M, v);
      const k = shades[c] * light(p.s);
      col.push(k, k, k);
    }
    if (i === rows - 1) continue;
    for (let c = 0; c < w - 1; c++) {
      const a = i * w + c;
      idx.push(a, a + 1, a + w + 1, a, a + w + 1, a + w);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

export function buildRoad(
  group: THREE.Group,
  data: CircuitConfig,
  site: Site,
  pitCurve: THREE.Curve<THREE.Vector3>,
  disposables: Disposables
): THREE.MeshLambertMaterial {
  const hw = site.halfWidth;
  const map = noiseTexture(
    '#646a7a',
    [
      ['rgba(255,255,255,0.07)', 14000, 2],
      ['rgba(0,0,0,0.13)', 14000, 2],
      ['rgba(200,205,220,0.16)', 1500, 2],
    ],
    false,
    512
  );
  const asphaltMat = new THREE.MeshLambertMaterial({
    map,
    vertexColors: true,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  asphaltMat.userData.surface = 'asphalt';
  disposables.push(map);
  const lapM = site.samples[site.samples.length - 1].s + site.samples[1].s;
  const road = addMesh(
    group,
    ribbon(site.samples, true, [-hw, -4.5, -2, 2, 4.5, hw], [1, 1, 0.84, 0.84, 1, 1], ROAD_Y, tunnelShade(data, lapM)),
    asphaltMat,
    disposables
  );
  road.receiveShadow = true;
  const half = data.pitWidth / 2;
  const pitGeo = ribbon(sampleCurve(pitCurve, 6, false), false, [-half, half], [0.92, 0.92], PIT_Y);
  const pit = new THREE.Mesh(pitGeo, asphaltMat);
  pit.receiveShadow = true;
  group.add(pit);
  disposables.push(pitGeo);
  return asphaltMat;
}

/** Garis tepi putih, garis start/finish kotak-kotak, dan 20 kotak grid. */
export function buildPaint(
  group: THREE.Group,
  data: CircuitConfig,
  trackCurve: THREE.Curve<THREE.Vector3>,
  site: Site,
  disposables: Disposables
): void {
  const quads = new Quads();
  const hw = site.halfWidth;
  const n = site.samples.length;
  for (let i = 0; i < n; i++) {
    const a = site.samples[i];
    const b = site.samples[(i + 1) % n];
    for (const [l, r] of [
      [-hw + LINE_OUT_M, -hw + LINE_IN_M],
      [hw - LINE_IN_M, hw - LINE_OUT_M],
    ]) {
      quads.add(at(a, l, a.y + PAINT_Y), at(a, r, a.y + PAINT_Y), at(b, r, b.y + PAINT_Y), at(b, l, b.y + PAINT_Y), WHITE);
    }
  }

  const frame = (t: number): Sample => {
    const p = trackCurve.getPointAt(t);
    const d = trackCurve.getTangentAt(t);
    const len = Math.hypot(d.x, d.z) || 1;
    return { x: p.x, y: Math.max(0.2, p.y), z: p.z, h: 0, tx: d.x / len, tz: d.z / len, rx: -d.z / len, rz: d.x / len, s: 0, k: 0 };
  };
  /** Kotak datar: lajur off0..off1, maju dari..ke (m) relatif sampel. */
  const slab = (p: Sample, off0: number, off1: number, from: number, to: number, color: number) => {
    const c = (off: number, fwd: number): Point => [p.x + p.rx * off + p.tx * fwd, p.y + PAINT_Y, p.z + p.rz * off + p.tz * fwd];
    quads.add(c(off0, from), c(off1, from), c(off1, to), c(off0, to), color);
  };

  // Garis start/finish kotak-kotak di bawah gantry
  const finish = frame(FINISH_T);
  const cell = data.trackWidth / 16;
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 16; col++) {
      const from = (row - 1) * 1.1;
      slab(finish, -hw + col * cell, -hw + (col + 1) * cell, from, from + 1.1, (row + col) % 2 === 0 ? WHITE : 0x14161c);
    }
  }

  const gridSpacingT = 16 / data.lengthMeters;
  for (let gi = 0; gi < 20; gi++) {
    const p = frame((0.996 - gi * gridSpacingT + 1) % 1);
    const lane = (gi % 2 === 0 ? -1 : 1) * 4.2;
    slab(p, lane - 1.2, lane + 1.2, 2.61, 2.89, WHITE);
    for (const side of [-1, 1]) slab(p, lane + side * 1.15 - 0.11, lane + side * 1.15 + 0.11, 0, 2.8, WHITE);
  }

  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  addMesh(group, quads.build(), mat, disposables).receiveShadow = true;
}

/** Kerb merah-putih (blok 2 m, sedikit menonjol) hanya di tikungan. */
export function buildKerbs(
  group: THREE.Group,
  data: CircuitConfig,
  trackCurve: THREE.Curve<THREE.Vector3>,
  disposables: Disposables
): void {
  const samples = sampleCurve(trackCurve, KERB_SPACING_M, true);
  const mask = kerbMask(samples);
  const hw = data.trackWidth / 2;
  const color = data.kerbColor ?? DEFAULT_KERB;
  const quads = new Quads();
  const n = samples.length;
  const profile: Array<[number, number]> = [
    [0, ROAD_Y + 0.005],
    [KERB_WIDTH_M * 0.55, ROAD_Y + 0.05],
    [KERB_WIDTH_M, ROAD_Y - 0.02],
  ];
  for (let i = 0; i < n; i++) {
    const a = samples[i];
    const b = samples[(i + 1) % n];
    if (!mask[i] || !mask[(i + 1) % n]) continue;
    for (const side of [-1, 1]) {
      for (let j = 0; j < 2; j++) {
        const [w0, y0] = profile[j];
        const [w1, y1] = profile[j + 1];
        const inner = side > 0 ? [w0, y0] : [w1, y1];
        const outer = side > 0 ? [w1, y1] : [w0, y0];
        const l = side * (hw + inner[0]);
        const r = side * (hw + outer[0]);
        quads.add(
          at(a, l, a.y + inner[1]),
          at(a, r, a.y + outer[1]),
          at(b, r, b.y + outer[1]),
          at(b, l, b.y + inner[1]),
          i % 2 === 0 ? color : WHITE
        );
      }
    }
  }
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  addMesh(group, quads.build(), mat, disposables).receiveShadow = true;
}

/** Perangkap kerikil di sisi luar tikungan: dari tepi kerb sampai garis pagar, satu mesh. */
export function buildGravel(group: THREE.Group, site: Site, runoff: Runoff, disposables: Disposables): void {
  const quads = new Quads();
  const { samples, halfWidth } = site;
  const n = samples.length;
  const inner = halfWidth + KERB_WIDTH_M;
  runoff.gravel.forEach((width, s) => {
    const side = s === 0 ? -1 : 1;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (width[i] === 0 && width[j] === 0) continue;
      const a = samples[i];
      const b = samples[j];
      // Sedikit di atas rumput (y - 0,04), di bawah tepi kerb
      const point = (p: Sample, off: number) => at(p, off * side, p.y - 0.02);
      const outer = (w: number) => inner + (BARRIER_OFFSET_M - KERB_WIDTH_M - 0.1) * w;
      const oa = outer(width[i]);
      const ob = outer(width[j]);
      const va = a.s / GRAVEL_TILE_M;
      const vb = va + Math.hypot(b.x - a.x, b.z - a.z) / GRAVEL_TILE_M;
      const u = (off: number) => off / GRAVEL_TILE_M;
      const corners: Point[] = [point(a, inner), point(a, oa), point(b, ob), point(b, inner)];
      const uvs = [u(inner), va, u(oa), va, u(ob), vb, u(inner), vb];
      if (side > 0) quads.add(corners[0], corners[1], corners[2], corners[3], WHITE, uvs);
      else quads.add(corners[1], corners[0], corners[3], corners[2], WHITE, [u(oa), va, u(inner), va, u(inner), vb, u(ob), vb]);
    }
  });

  const map = noiseTexture(
    '#c8ae80',
    [
      ['rgba(255,244,214,0.55)', 2600, 3],
      ['rgba(90,64,34,0.34)', 2600, 3],
      ['rgba(60,50,40,0.4)', 500, 4],
    ],
    false,
    256,
    // Bekas garukan sejajar trek
    (ctx) => {
      for (let x = 0; x < 256; x += 32) {
        ctx.fillStyle = 'rgba(90,62,30,0.16)';
        ctx.fillRect(x, 0, 9, 256);
        ctx.fillStyle = 'rgba(255,240,200,0.18)';
        ctx.fillRect(x + 9, 0, 6, 256);
      }
    }
  );
  disposables.push(map);
  const mat = new THREE.MeshLambertMaterial({ map, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  mat.userData.surface = 'gravel';
  addMesh(group, quads.build(), mat, disposables).receiveShadow = true;
}

/** Warna rumput circuit dibuat lebih cerah tanpa kehilangan rona khasnya. */
function grassColor(data: CircuitConfig): number {
  if (data.desert) return data.groundColor ?? DEFAULT_GRASS;
  const hsl = { h: 0, s: 0, l: 0 };
  const c = new THREE.Color(data.groundColor ?? DEFAULT_GRASS);
  c.getHSL(hsl, THREE.SRGBColorSpace);
  return c.setHSL(0.32 + (hsl.h - 0.38) * 0.4, 0.45, 0.5 + (hsl.l - 0.37) * 0.4, THREE.SRGBColorSpace).getHex();
}

/** Tanah luas + pita rumput (Monaco: trotoar) yang mengikuti elevasi trek lalu turun ke tanah. */
export function buildGround(
  group: THREE.Group,
  data: CircuitConfig,
  site: Site,
  centerX: number,
  centerZ: number,
  disposables: Disposables
): void {
  const street = !!data.harborWater;
  const map = noiseTexture(
    '#e6e6e6',
    [
      ['rgba(255,255,255,0.55)', 2200, 2],
      ['rgba(0,0,0,0.16)', 3200, 2],
    ],
    !street
  );
  const mat = new THREE.MeshLambertMaterial({
    map,
    color: street ? PAVEMENT : grassColor(data),
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 2,
  });
  mat.userData.surface = street ? 'solid' : data.desert ? 'gravel' : 'grass';
  disposables.push(map, mat);

  /** UV dari posisi dunia: tanah dan pita menyatu tanpa sambungan. */
  const addWorld = (geo: THREE.BufferGeometry) => {
    const pos = geo.getAttribute('position');
    const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / GROUND_TILE_M, pos.getZ(i) / GROUND_TILE_M);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    group.add(mesh);
    disposables.push(geo);
  };

  const plane = new THREE.PlaneGeometry(7000, 7000);
  plane.rotateX(-Math.PI / 2);
  plane.translate(centerX, GROUND_Y, centerZ);
  addWorld(plane);

  const hw = site.halfWidth;
  const n = site.samples.length;
  const total = site.samples[n - 1].s + site.samples[1].s;
  const walls = new Quads();
  /** Jarak busur cukup jauh = ruas lain, bukan sambungan ruas ini. */
  const otherSection = (a: Sample, b: Sample) => Math.min(Math.abs(a.s - b.s), total - Math.abs(a.s - b.s)) > WALL_ARC_M;
  /** Titik profil (offset, y) per sisi; null bila akan menimbun ruas trek lain yang lebih rendah. */
  const column = (p: Sample, side: number): Point[] | null => {
    const v = vergeProfile(hw, p.y, p.h);
    // Ada ruas lain yang lebih rendah di bawah jangkauan lereng: dinding penahan tegak, bukan lereng
    const edge = at(p, (hw + WALL_OFFSET_M) * side, v.y);
    const lowerNear = p.y - GROUND_Y > 1.5 && site.track.near(edge[0], edge[2], v.end - hw - WALL_OFFSET_M + hw + 2, (o) => otherSection(o, p) && p.y - o.y > 1);
    if (lowerNear) {
      // Jalan bawah tepat di bawahnya = jembatan, tanpa tanah sama sekali
      if (site.track.near(edge[0], edge[2], hw + 0.5, (o) => otherSection(o, p) && p.y - o.y > 3)) return null;
      const foot: Point = [edge[0], GROUND_Y, edge[2]];
      return [at(p, (hw - 0.2) * side, v.y), edge, foot];
    }
    let buried = false;
    /** Turunkan q bila berada di atas ruas lain yang lebih rendah; terlalu dalam = lereng menimbun jalan. */
    const sink = (q: Point) =>
      site.track.near(q[0], q[2], hw + 3, (o) => {
        const gap = Math.abs(o.s - p.s);
        if (Math.min(gap, total - gap) < 45 || o.y - 0.05 >= q[1]) return false;
        if (q[1] - o.y > 1.5) buried = true;
        q[1] = o.y - 0.05;
        return false;
      });
    const points = [
      [hw - 0.2, v.y],
      [v.flatTo, v.y],
      [v.end, GROUND_Y + 0.02],
    ].map(([off, y]) => at(p, off * side, y));
    // Bidang di antara titik profil juga bisa melewati jalan, jadi diperiksa rapat sebelum titiknya diturunkan
    for (let j = 0; j < 2; j++) {
      for (let f = 0.2; f < 1; f += 0.2) {
        const [a, b] = [points[j], points[j + 1]];
        sink([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]);
      }
    }
    points.forEach(sink);
    return buried ? null : points;
  };
  /** Bidang tegak (tinggi > 1 m di antara dua titik luarnya) masuk mesh beton. */
  const isWall = (c: Point[]) => Math.hypot(c[2][0] - c[1][0], c[2][2] - c[1][2]) < 0.01;
  const quads = new Quads();
  for (const side of [-1, 1]) {
    let prev = column(site.samples[0], side);
    for (let i = 1; i <= n; i++) {
      const next = column(site.samples[i % n], side);
      if (prev && next) {
        for (let j = 0; j < 2; j++) {
          const target = j === 1 && isWall(prev) && isWall(next) ? walls : quads;
          const color = target === walls ? WALL_COLOR : WHITE;
          if (side > 0) target.add(prev[j], prev[j + 1], next[j + 1], next[j], color);
          else target.add(prev[j + 1], prev[j], next[j], next[j + 1], color);
        }
      }
      prev = next;
    }
  }
  addWorld(quads.build());
  addMesh(group, walls.build(), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), disposables).receiveShadow = true;
}
