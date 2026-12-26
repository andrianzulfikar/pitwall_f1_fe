import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CircuitBounds, CircuitConfig } from './circuits';
import { addMesh, canvasTexture, Disposables, Point, Quads, UvRect } from './geometry';
import { FENCE_MIN_ELEVATION_M } from './RaceSimulation';
import {
  barrierPoint,
  BARRIER_OFFSET_M,
  BarrierSegment,
  GROUND_Y,
  isClear,
  Runoff,
  scatterSpots,
  seededRandom,
  Site,
  Spot,
  STAND_DEPTH_M,
  StandPlan,
} from './trackLayout';

/** Rumput dan batu: jarak (m) dari tepi aspal, setelah kerb sampai sebelum pagar. */
const SCATTER_FROM_M = 2.2;
const SCATTER_TO_M = BARRIER_OFFSET_M - 0.6;
const BOARD_HEIGHT_M = 1.15;
const FENCE_TOP_M = 4.6;
const POST_SPACING_M = 8;

/** Sponsor karangan: nama, slogan kecil, warna dasar, warna teks. */
const SPONSORS: Array<[string, string, string, string]> = [
  ['BRAVIO', 'MOBILE', '#1c46c9', '#ffffff'],
  ['TIRTA COLA', 'ICE COLD', '#d3202f', '#ffffff'],
  ['ARUNA AIR', 'AIRWAYS', '#f4f6fa', '#12337a'],
  ['MOTRIX', 'MOTOR OIL', '#f2c41f', '#15171d'],
  ['KESTREL', 'TYRES', '#15171d', '#f2c41f'],
  ['SOLVANTA', 'ENERGY', '#ef6c1a', '#ffffff'],
  ['PELAGIA', 'CRUISES', '#0f9c93', '#ffffff'],
  ['FERRODYNE', 'TOOLS', '#3a3f4b', '#ffffff'],
  ['NIMBUZ', 'CLOUD', '#ffffff', '#6a2bd9'],
  ['COBRIX', 'INSURANCE', '#0d6b39', '#ffffff'],
  ['DELTAMAR', 'BANK', '#10214d', '#7fd4ff'],
  ['ZEPHYRA', 'WATCHES', '#7b35c4', '#ffffff'],
];
const ATLAS_W = 1024;
const ATLAS_H = 512;
const ROW_PX = 80;

function sponsorRect(i: number): UvRect {
  const u0 = (i % 2) * 0.5;
  const v1 = 1 - (Math.floor(i / 2) * ROW_PX) / ATLAS_H;
  return [u0, v1 - ROW_PX / ATLAS_H, u0 + 0.5, v1];
}
/** Strip abu-abu di bawah atlas: punggung papan. */
const BOARD_BACK: UvRect = [0.1, 0.01, 0.2, 0.04];

function sponsorTexture(): THREE.CanvasTexture {
  return canvasTexture(ATLAS_W, ATLAS_H, (ctx) => {
    ctx.fillStyle = '#79808c';
    ctx.fillRect(0, 0, ATLAS_W, ATLAS_H);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    SPONSORS.forEach(([name, tag, bg, fg], i) => {
      const x = (i % 2) * 512;
      const y = Math.floor(i / 2) * ROW_PX;
      ctx.fillStyle = bg;
      ctx.fillRect(x, y, 512, ROW_PX);
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(x, y, 4, ROW_PX);
      ctx.fillStyle = fg;
      ctx.font = 'italic 900 46px system-ui, sans-serif';
      ctx.fillText(name, x + 256, y + 32, 480);
      ctx.font = 'bold 17px system-ui, sans-serif';
      ctx.fillText(tag, x + 256, y + 65, 480);
    });
  });
}

/** Ban berdiameter 0,62 m; dua baris di antara jangkauan mobil (tepi + 7,5 m) dan papan (+9 m). */
export const TYRE_RADIUS_M = 0.31;
export const TYRE_ROW_OFFSETS_M = [8.25, 8.66];
const TYRE_HEIGHT_M = 0.27;
/** Tinggi tumpukan per baris (ban): belakang lebih tinggi. */
const TYRE_ROW_HIGH = [3, 4];
const TYRE_SIDES = 6;
const TYRE_GROUP = 6;
const TYRE_COLORS_WALL = [0xd8342b, 0xf1f1ec, 0x34373e];

/** Satu tile = satu ban: celah gelap di batas antar ban. */
function tyreTexture(): THREE.CanvasTexture {
  return canvasTexture(
    16,
    64,
    (ctx) => {
      ctx.fillStyle = '#e8e8e8';
      ctx.fillRect(0, 0, 16, 64);
      ctx.fillStyle = '#b4b4b4';
      ctx.fillRect(0, 26, 16, 12);
      ctx.fillStyle = '#141414';
      ctx.fillRect(0, 0, 16, 7);
      ctx.fillRect(0, 57, 16, 7);
    },
    true
  );
}

/** Tumpukan ban: selubung, bibir atas, dan lubang gelap yang sedikit masuk. */
function tyreStack(high: number): THREE.BufferGeometry {
  const height = high * TYRE_HEIGHT_M;
  const side = new THREE.CylinderGeometry(TYRE_RADIUS_M, TYRE_RADIUS_M, height, TYRE_SIDES, 1, true);
  side.translate(0, height / 2, 0);
  const uv = side.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * high);
  /** Bagian atas memakai satu warna dari tekstur: v tengah = karet, v 0 = gelap. */
  const flat = (geo: THREE.BufferGeometry, y: number, v: number) => {
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, y, 0);
    const t = geo.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < t.count; i++) t.setXY(i, 0.5, v);
    return geo;
  };
  const lip = flat(new THREE.RingGeometry(TYRE_RADIUS_M * 0.55, TYRE_RADIUS_M, TYRE_SIDES), height, 0.75);
  const hole = flat(new THREE.CircleGeometry(TYRE_RADIUS_M * 0.55, TYRE_SIDES), height - 0.05, 0.02);
  const parts = [side, lip, hole];
  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return merged;
}

export interface TyreStack {
  x: number;
  y: number;
  z: number;
  row: number;
  /** Urutan sepanjang baris (menentukan warna kelompok). */
  n: number;
}

/** Posisi tumpukan di sepanjang ruas pagar terpilih; baris kedua digeser setengah ban. */
export function tyreStacks(site: Site, walls: BarrierSegment[], rows: number): TyreStack[] {
  const out: TyreStack[] = [];
  const step = TYRE_RADIUS_M * 2 + 0.02;
  for (let row = 0; row < rows; row++) {
    const off = site.halfWidth + TYRE_ROW_OFFSETS_M[row];
    let next = (row * step) / 2;
    let n = 0;
    for (const { a, b, side } of walls) {
      const at = (f: number) => {
        const rx = a.rx + (b.rx - a.rx) * f;
        const rz = a.rz + (b.rz - a.rz) * f;
        // Normal dinormalkan ulang supaya barisnya mengikuti busur, bukan tali busur
        const d = (off * side) / (Math.hypot(rx, rz) || 1);
        return { x: a.x + (b.x - a.x) * f + rx * d, z: a.z + (b.z - a.z) * f + rz * d };
      };
      const len = Math.hypot(at(1).x - at(0).x, at(1).z - at(0).z);
      for (; next < len; next += step) {
        const f = next / len;
        out.push({ ...at(f), y: a.y + (b.y - a.y) * f - 0.04, row, n: n++ });
      }
      next -= len;
    }
  }
  return out;
}

/** Dinding ban: satu InstancedMesh per baris. */
export function buildTyreWalls(
  group: THREE.Group,
  site: Site,
  walls: BarrierSegment[],
  rows: number,
  disposables: Disposables
): void {
  const stacks = tyreStacks(site, walls, rows);
  if (stacks.length === 0) return;
  const map = tyreTexture();
  const mat = new THREE.MeshLambertMaterial({ map });
  disposables.push(map, mat);
  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  for (let row = 0; row < rows; row++) {
    const mine = stacks.filter((s) => s.row === row);
    const geo = tyreStack(TYRE_ROW_HIGH[row]);
    const mesh = new THREE.InstancedMesh(geo, mat, mine.length);
    mine.forEach((s, i) => {
      mesh.setMatrixAt(i, matrix.makeTranslation(s.x, s.y, s.z));
      mesh.setColorAt(i, color.setHex(TYRE_COLORS_WALL[Math.floor(s.n / TYRE_GROUP) % TYRE_COLORS_WALL.length]));
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    disposables.push(geo, mesh);
  }
}

/** Papan sponsor + pagar kawat + tiang. `banners` = quad papan tambahan (gantry) memakai atlas yang sama. */
export function buildBarriers(
  group: THREE.Group,
  site: Site,
  segments: BarrierSegment[],
  banners: Array<{ corners: [Point, Point, Point, Point]; sponsor: number }>,
  disposables: Disposables
): void {
  const boards = new Quads();
  const fence = new Quads();
  const posts: Point[] = [];
  let sinceLastPost = 0;
  let run = 0;
  for (const seg of segments) {
    const { side, a, b, index } = seg;
    if (index === 0) {
      run++;
      sinceLastPost = POST_SPACING_M;
    }
    const pa = barrierPoint(site, a, side);
    const pb = barrierPoint(site, b, side);
    // Kiri-kanan dilihat dari trek: di sisi kanan arah maju ada di kiri penonton, jadi teks tidak terbalik
    const [l, r, ly, ry] = side > 0 ? [pb, pa, b.y, a.y] : [pa, pb, a.y, b.y];
    const quad = (y0: number, y1: number): [Point, Point, Point, Point] => [
      [l.x, ly + y0, l.z],
      [r.x, ry + y0, r.z],
      [r.x, ry + y1, r.z],
      [l.x, ly + y1, l.z],
    ];
    const half = index % 2;
    const u = side > 0 ? (1 - half) * 0.5 : half * 0.5;
    const [u0, v0, u1, v1] = sponsorRect((run * 5 + Math.floor(index / 2) + (side > 0 ? 3 : 0)) % SPONSORS.length);
    const front = quad(-0.05, BOARD_HEIGHT_M);
    boards.rect(...front, [u0 + (u1 - u0) * u, v0, u0 + (u1 - u0) * (u + 0.5), v1]);
    boards.rect(front[1], front[0], front[3], front[2], BOARD_BACK);
    const len = Math.hypot(r.x - l.x, r.z - l.z);
    fence.rect(...quad(BOARD_HEIGHT_M, FENCE_TOP_M), [0, 0, len / 1.1, (FENCE_TOP_M - BOARD_HEIGHT_M) / 1.1]);

    sinceLastPost += len;
    if (sinceLastPost >= POST_SPACING_M) {
      sinceLastPost = 0;
      // Tiang sedikit di belakang papan
      const off = site.halfWidth + 9.15;
      posts.push([a.x + a.rx * off * side, a.y, a.z + a.rz * off * side]);
    }
  }
  const overhead = new Quads();
  for (const banner of banners) overhead.rect(...banner.corners, sponsorRect(banner.sponsor % SPONSORS.length));

  const map = sponsorTexture();
  disposables.push(map);
  const boardMat = new THREE.MeshLambertMaterial({ map, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.18 });
  addMesh(group, boards.build(), boardMat, disposables).castShadow = true;
  // Tanpa bayangan: di aspal bentuknya garis hitam yang menyapu layar
  addMesh(group, overhead.build(), boardMat, disposables);

  const link = canvasTexture(
    64,
    64,
    (ctx) => {
      ctx.strokeStyle = '#d5dbe4';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(64, 64);
      ctx.moveTo(64, 0);
      ctx.lineTo(0, 64);
      ctx.stroke();
      ctx.fillStyle = '#d5dbe4';
      ctx.fillRect(0, 0, 64, 1);
    },
    true
  );
  disposables.push(link);
  const fenceMat = new THREE.MeshLambertMaterial({ map: link, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide });
  addMesh(group, fence.build(), fenceMat, disposables);

  const height = FENCE_TOP_M + 0.15;
  const postGeo = new THREE.CylinderGeometry(0.07, 0.07, height, 3, 1, true);
  postGeo.translate(0, height / 2, 0);
  const postMat = new THREE.MeshLambertMaterial({ color: 0xaab2bf });
  const mesh = new THREE.InstancedMesh(postGeo, postMat, posts.length);
  const m = new THREE.Matrix4();
  posts.forEach(([x, y, z], i) => mesh.setMatrixAt(i, m.makeTranslation(x, y, z)));
  mesh.castShadow = true;
  group.add(mesh);
  disposables.push(postGeo, postMat, mesh);
}

/** Kerumunan penonton di bidang miring; baris kursi digambar supaya tribun terlihat bertingkat. */
function crowdTexture(): THREE.CanvasTexture {
  return canvasTexture(
    256,
    256,
    (ctx) => {
      const rand = seededRandom(11);
      const shirts = ['#e23b3b', '#2f6fe0', '#f2c230', '#22a86b', '#f4f4f4', '#ef7d22', '#8b4fd6', '#19b6c9', '#e85a9b'];
      ctx.fillStyle = '#3b4254';
      ctx.fillRect(0, 0, 256, 256);
      for (let row = 0; row < 16; row++) {
        const y = row * 16;
        ctx.fillStyle = '#9aa3b5';
        ctx.fillRect(0, y + 14, 256, 2);
        for (let x = 0; x < 256; x += 7) {
          if (rand() < 0.07) continue;
          const jitter = rand() * 2;
          ctx.fillStyle = shirts[Math.floor(rand() * shirts.length)];
          ctx.fillRect(x, y + 6 + jitter, 6, 8);
          ctx.fillStyle = rand() < 0.5 ? '#e8b894' : '#8a5a3c';
          ctx.fillRect(x + 1.5, y + 2 + jitter, 3, 4);
        }
      }
    },
    true
  );
}

const STAND_FRONT_M = 1.6;
const STAND_BACK_M = 9.5;
const ROOF_Y_M = 12.5;

export function buildStands(group: THREE.Group, stands: StandPlan[], disposables: Disposables): void {
  const crowd = new Quads();
  const frame = new Quads();
  for (const s of stands) {
    const h = s.length / 2;
    const p = (along: number, away: number, y: number): Point => [s.x + s.ax * along + s.ox * away, s.y + y, s.z + s.az * along + s.oz * away];
    // Penonton menghadap trek; "kiri" penonton dari trek tergantung sisi tribun
    const flip = s.ax * s.oz - s.az * s.ox > 0 ? 1 : -1;
    const L = -h * flip;
    const R = h * flip;
    crowd.rect(p(L, 0.4, STAND_FRONT_M), p(R, 0.4, STAND_FRONT_M), p(R, 13, STAND_BACK_M), p(L, 13, STAND_BACK_M), [0, 0, s.length / 14, 1]);
    const base = GROUND_Y - s.y;
    frame.add(p(L, 0.4, base), p(R, 0.4, base), p(R, 0.4, STAND_FRONT_M), p(L, 0.4, STAND_FRONT_M), 0xd9dee8);
    frame.add(p(L, 13, STAND_BACK_M), p(R, 13, STAND_BACK_M), p(R, 13.4, STAND_BACK_M + 1.6), p(L, 13.4, STAND_BACK_M + 1.6), 0x39414f);
    frame.add(p(R, 13.4, base), p(L, 13.4, base), p(L, 13.4, ROOF_Y_M), p(R, 13.4, ROOF_Y_M), 0x2b313d);
    for (const e of [L, R]) {
      frame.add(p(e, 0.4, base), p(e, 13.4, base), p(e, 13.4, STAND_BACK_M + 1.6), p(e, 0.4, STAND_FRONT_M), 0x525b6b);
    }
    // Atap tipis menaungi tribun
    frame.add(p(L, 3, ROOF_Y_M - 0.3), p(R, 3, ROOF_Y_M - 0.3), p(R, STAND_DEPTH_M, ROOF_Y_M + 0.6), p(L, STAND_DEPTH_M, ROOF_Y_M + 0.6), 0x2b313d);
    frame.add(p(L, 3, ROOF_Y_M - 0.3), p(R, 3, ROOF_Y_M - 0.3), p(R, 3, ROOF_Y_M + 0.2), p(L, 3, ROOF_Y_M + 0.2), 0xe2e8f0);
    const columns = Math.max(2, Math.round(s.length / 14));
    for (let c = 0; c <= columns; c++) {
      const a = -h + (s.length * c) / columns;
      frame.add(p(a - 0.18, 13.2, base), p(a + 0.18, 13.2, base), p(a + 0.18, 13.2, ROOF_Y_M), p(a - 0.18, 13.2, ROOF_Y_M), 0xc3cad6);
    }
  }
  const map = crowdTexture();
  disposables.push(map);
  addMesh(group, crowd.build(), new THREE.MeshLambertMaterial({ map, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.12, side: THREE.DoubleSide }), disposables);
  const shell = addMesh(group, frame.build(), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), disposables);
  shell.castShadow = true;
}

const TREE_GREENS = [0x4ea355, 0x63b261, 0x3c8c56, 0x7fbe62];

/** Gerombolan 3 cemara berlapis (satu instance) supaya hutan rapat tanpa banyak instance. */
function conifer(): THREE.BufferGeometry {
  const pos: number[] = [];
  const cone = (cx: number, cz: number, y0: number, y1: number, r: number) => {
    const sides = 6;
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const b = ((i + 1) / sides) * Math.PI * 2;
      pos.push(cx + Math.cos(b) * r, y0, cz + Math.sin(b) * r, cx + Math.cos(a) * r, y0, cz + Math.sin(a) * r, cx, y1, cz);
    }
  };
  for (const [x, z, k] of [
    [0, 0, 1],
    [4.2, 1.6, 0.72],
    [-2.4, 3.6, 0.85],
  ]) {
    cone(x, z, 0.6 * k, 7.5 * k, 3.1 * k);
    cone(x, z, 4.2 * k, 11.5 * k, 2.3 * k);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

export function buildTrees(
  group: THREE.Group,
  site: Site,
  stands: StandPlan[],
  count: number,
  disposables: Disposables
): void {
  if (count <= 0) return;
  const near = scatterSpots(site, stands, Math.round(count * 0.75), 15, 55, 14, 3);
  const far = scatterSpots(site, stands, count - near.length, 60, 260, 40, 5);
  const spots = near.concat(far);
  const geo = conifer();
  const mat = new THREE.MeshLambertMaterial({ flatShading: true });
  mat.userData.surface = 'leaf';
  const trees = new THREE.InstancedMesh(geo, mat, spots.length);
  const rand = seededRandom(23);
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  spots.forEach((s, i) => {
    dummy.position.set(s.x, s.y - 0.4, s.z);
    dummy.rotation.y = rand() * Math.PI * 2;
    dummy.scale.setScalar(0.75 + rand() * 0.6);
    dummy.updateMatrix();
    trees.setMatrixAt(i, dummy.matrix);
    trees.setColorAt(i, color.setHex(TREE_GREENS[Math.floor(rand() * TREE_GREENS.length)]));
  });
  trees.castShadow = true;
  group.add(trees);
  disposables.push(geo, mat, trees);
}

/** Cincin pegunungan low-poly di cakrawala (satu mesh, ikut kabut). */
export function buildMountains(
  group: THREE.Group,
  data: CircuitConfig,
  bounds: CircuitBounds,
  disposables: Disposables
): void {
  const inner = Math.min(2500, bounds.span * 0.5 + (data.alpine ? 250 : 800));
  const segments = 96;
  const rand = seededRandom(data.lengthMeters);
  const phase = [rand() * 6, rand() * 6, rand() * 6];
  // [jarak tambahan, porsi tinggi, warna]; Alpen: bukit hijau dekat lalu puncak bersalju tipis
  const rings: Array<[number, number, number]> = data.alpine
    ? [
        [0, 0, 0x3f8a4a],
        [220, 0.55, 0x2f6b42],
        [520, 1.6, 0x5d7468],
        [900, 0.3, 0xdfe7ee],
      ]
    : data.desert
      ? [
        [0, 0, 0xb89a6a],
        [220, 0.12, 0xb08f60],
        [460, 0.3, 0xa98a62],
        [800, 0.05, 0xb59a78],
      ]
      : [
        [0, 0, 0x3f7a52],
        [220, 0.45, 0x4d7f68],
        [460, 1, 0x6f8fa0],
        [800, 0.1, 0x6f8fa0],
      ];
  // Arah laut = dari tengah sirkuit ke tengah poligon air
  const water = data.water;
  const seaAngle = water
    ? Math.atan2(water.reduce((s, q) => s + q[1], 0) / water.length - bounds.centerZ, water.reduce((s, q) => s + q[0], 0) / water.length - bounds.centerX)
    : 0;
  const vertex = (i: number, ring: number): Point => {
    const k = i % segments;
    const a = (k / segments) * Math.PI * 2;
    const peak = 150 + 90 * Math.sin(a * 3 + phase[0]) + 60 * Math.sin(a * 7 + phase[1]) + 35 * Math.sin(a * 17 + phase[2]);
    // Sisi pelabuhan Monaco tetap laut terbuka
    const sea = water ? Math.max(0, Math.min(1, (0.6 - Math.cos(a - seaAngle)) * 2)) : 1;
    const wobble = Math.sin(k * 12.9898 + ring * 4.1) * 60;
    const r = inner + rings[ring][0] + (ring ? wobble : 0);
    return [bounds.centerX + Math.cos(a) * r, GROUND_Y - 1 + Math.max(0, peak) * rings[ring][1] * sea, bounds.centerZ + Math.sin(a) * r];
  };
  const quads = new Quads();
  for (let ring = 0; ring < rings.length - 1; ring++) {
    for (let i = 0; i < segments; i++) {
      // Dilihat dari tengah sirkuit
      quads.add(vertex(i, ring), vertex(i + 1, ring), vertex(i + 1, ring + 1), vertex(i, ring + 1), rings[ring + 1][2]);
    }
  }
  addMesh(group, quads.build(), new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide }), disposables);
}

const CITY_HEIGHTS = [14, 24, 38];
const CITY_FOOTPRINT_M = 16;
const CITY_COLORS = [0xf1e3c4, 0xe9b9a0, 0xd8dde6, 0xf4d58d, 0xc7d6e2];

/** Titik di dalam poligon [x, z] (aturan ganjil-genap). */
export function inPolygon(poly: number[][], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Monaco: kota berjendela di belakang pagar + air pelabuhan. */
export function buildMonaco(
  group: THREE.Group,
  data: CircuitConfig,
  site: Site,
  stands: StandPlan[],
  disposables: Disposables
): void {
  const water = data.water ?? [];
  if (water.length > 2) {
    // Bentuk di bidang XY lalu direbahkan: (x, y) -> (x, 0, -y)
    const waterGeo = new THREE.ShapeGeometry(new THREE.Shape(water.map(([x, z]) => new THREE.Vector2(x, -z))));
    waterGeo.rotateX(-Math.PI / 2);
    // Sedikit di atas tanah supaya terlihat
    const waterMat = new THREE.MeshLambertMaterial({ color: 0x1493c9 });
    waterMat.userData.surface = 'water';
    addMesh(group, waterGeo, waterMat, disposables).position.y = GROUND_Y + 0.15;
  }

  const facade = canvasTexture(
    64,
    64,
    (ctx) => {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, 64, 64);
      ctx.fillStyle = '#4b6584';
      for (const x of [8, 40]) ctx.fillRect(x, 14, 18, 36);
      ctx.fillStyle = '#cfd4dc';
      ctx.fillRect(0, 58, 64, 6);
    },
    true
  );
  // Jendela menyala acak saat malam: 4x4 ubin supaya polanya tidak berulang tiap ubin
  const windows = canvasTexture(
    256,
    256,
    (ctx) => {
      const rand = seededRandom(17);
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, 256, 256);
      for (let x = 0; x < 8; x++) {
        for (let y = 0; y < 4; y++) {
          if (rand() > 0.45) continue;
          ctx.fillStyle = rand() < 0.8 ? '#ffc766' : '#bfe4ff';
          ctx.fillRect(x * 32 + 8, y * 64 + 14, 18, 36);
        }
      }
    },
    true
  );
  windows.repeat.set(0.25, 0.25);
  const mat = new THREE.MeshLambertMaterial({ map: facade, emissive: 0xffffff, emissiveMap: windows, emissiveIntensity: 0 });
  mat.userData.nightGlow = 0.9;
  disposables.push(facade, windows, mat);

  const half = CITY_FOOTPRINT_M * 0.75;
  const spots = scatterSpots(site, stands, 420, 24, 130, 22, 41).filter((s) =>
    [-half, half].every((dx) => [-half, half].every((dz) => !inPolygon(water, s.x + dx, s.z + dz)))
  );
  const color = new THREE.Color();
  const m = new THREE.Matrix4();
  CITY_HEIGHTS.forEach((height, h) => {
    const geo = new THREE.BoxGeometry(CITY_FOOTPRINT_M, height, CITY_FOOTPRINT_M);
    geo.translate(0, height / 2, 0);
    const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
    const pos = geo.getAttribute('position');
    const normal = geo.getAttribute('normal');
    for (let i = 0; i < uv.count; i++) {
      // Atap polos (tanpa jendela), dinding diulang tiap 4 x 3,5 m
      if (normal.getY(i) !== 0) uv.setXY(i, 0.02, 0.02);
      else uv.setXY(i, uv.getX(i) * (CITY_FOOTPRINT_M / 4), pos.getY(i) / 3.5);
    }
    const mine = spots.filter((_, i) => i % CITY_HEIGHTS.length === h);
    const mesh = new THREE.InstancedMesh(geo, mat, mine.length);
    mine.forEach((s, i) => {
      mesh.setMatrixAt(i, m.makeTranslation(s.x, GROUND_Y, s.z));
      mesh.setColorAt(i, color.setHex(CITY_COLORS[(i + h) % CITY_COLORS.length]));
    });
    mesh.castShadow = true;
    group.add(mesh);
    disposables.push(geo, mesh);
  });
}

const TUFT_COUNT = 2600;
const STONE_COUNT = 700;

/** Titik rumput dan batu di sela kerb dan pagar: di luar kerikil, ruas trek lain, jalan pit, dan jembatan. */
export function planScatter(site: Site, runoff: Pick<Runoff, 'gravel'>, count: number, seed: number): Spot[] {
  const rand = seededRandom(seed);
  const n = site.samples.length;
  const out: Spot[] = [];
  for (let tries = 0; out.length < count && tries < count * 4; tries++) {
    const i = Math.floor(rand() * n);
    const p = site.samples[i];
    const s = rand() < 0.5 ? 0 : 1;
    const gravel = runoff.gravel[s];
    if (gravel[i] > 0 || gravel[(i + 1) % n] > 0 || gravel[(i + n - 1) % n] > 0) continue;
    const gap = SCATTER_FROM_M + rand() * (SCATTER_TO_M - SCATTER_FROM_M);
    const off = (site.halfWidth + gap) * (s === 0 ? -1 : 1);
    const along = (rand() - 0.5) * 2;
    const x = p.x + p.rx * off + p.tx * along;
    const z = p.z + p.rz * off + p.tz * along;
    if (p.h >= FENCE_MIN_ELEVATION_M || !isClear(site, x, z, SCATTER_FROM_M - 0.4, 3)) continue;
    out.push({ x, y: p.y - 0.05, z });
  }
  return out;
}

/** Rumpun rumput dan batu kecil di tepi trek (dua draw call). Sirkuit jalan raya tidak punya rumput. */
export function buildScatter(group: THREE.Group, data: CircuitConfig, site: Site, runoff: Runoff, disposables: Disposables): THREE.InstancedMesh[] {
  if (data.harborWater) return [];
  const blades: number[] = [];
  for (let i = 0; i < 7; i++) {
    const a = i * 2.4;
    const [dx, dz, r, h] = [Math.cos(a), Math.sin(a), 0.05 + (i % 3) * 0.07, 0.22 + ((i * 5) % 4) * 0.06];
    const [bx, bz] = [dx * r, dz * r];
    const left = [bx - dz * 0.035, 0, bz + dx * 0.035];
    const right = [bx + dz * 0.035, 0, bz - dx * 0.035];
    const tip = [bx + dx * 0.12, h, bz + dz * 0.12];
    // Dua sisi dibuat sendiri: DoubleSide membalik normal sehingga sisi belakang helai menjadi hitam
    blades.push(...left, ...right, ...tip, ...right, ...left, ...tip);
  }
  const tuft = new THREE.BufferGeometry();
  tuft.setAttribute('position', new THREE.Float32BufferAttribute(blades, 3));
  // Normal ke atas: rumpun menerima cahaya yang sama dengan tanahnya
  tuft.setAttribute('normal', new THREE.Float32BufferAttribute(blades.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  const place = (geo: THREE.BufferGeometry, mat: THREE.Material, spots: Spot[], colors: number[], size: [number, number], seed: number) => {
    const mesh = new THREE.InstancedMesh(geo, mat, spots.length);
    const rand = seededRandom(seed);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    spots.forEach((s, i) => {
      dummy.position.set(s.x, s.y, s.z);
      dummy.rotation.y = rand() * Math.PI * 2;
      dummy.scale.setScalar(size[0] + rand() * (size[1] - size[0]));
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, color.setHex(colors[Math.floor(rand() * colors.length)]));
    });
    group.add(mesh);
    disposables.push(geo, mat, mesh);
    return mesh;
  };
  const out = [place(new THREE.IcosahedronGeometry(0.1, 0), new THREE.MeshLambertMaterial({ flatShading: true }), planScatter(site, runoff, STONE_COUNT, 61), [0x8d8577, 0xa79d8b, 0x6f6a61], [0.5, 1.6], 62)];
  if (data.desert) {
    tuft.dispose();
    return out;
  }
  const leaf = new THREE.MeshLambertMaterial();
  leaf.userData.surface = 'leaf';
  out.push(place(tuft, leaf, planScatter(site, runoff, TUFT_COUNT, 63), [0x4f9a3f, 0x6bb04a, 0x86b850, 0x3d8338], [0.8, 1.7], 64));
  return out;
}
