import * as THREE from 'three';
import { patchCarPaint } from './Surface';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type LiveryPattern = 'stripe' | 'chevron' | 'split' | 'pinstripe' | 'arrow';
const LIVERY_PATTERNS: LiveryPattern[] = ['stripe', 'chevron', 'split', 'pinstripe', 'arrow'];
const LIVERY_ACCENTS = [0xffffff, 0x0f172a, 0xfacc15, 0xf43f5e, 0x22d3ee];

// Atlas livery (unit pada kotak 512²): tampak atas, sisi kiri, sisi kanan, dan petak warna polos.
const ATLAS = 512;
const TOP = { x: 0, w: 192, h: 512, halfX: 0.85, zMin: -2.85, zMax: 2.45 };
const SIDE = { x: 192, w: 320, h: 160, zMid: 0.3, lengthM: 3.6, yMin: 0.05, yMax: 1.15 };
const SWATCH_PX = 56;
const SWATCHES = {
  accent: [192, 330],
  secondary: [256, 330],
  white: [320, 330],
  dark: [384, 330],
  primary: [448, 330],
} as const;
type Swatch = keyof typeof SWATCHES;

const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

/** Pola dasar pada bidang w×h; dipakai untuk tampak atas dan (diputar) tampak samping. */
function paintPattern(ctx: CanvasRenderingContext2D, pattern: LiveryPattern, w: number, h: number, secondary: string, accent: string): void {
  const poly = (...pts: number[]) => {
    ctx.beginPath();
    for (let i = 0; i < pts.length; i += 2) ctx.lineTo(pts[i] * w, pts[i + 1] * h);
    ctx.fill();
  };
  const band = (color: string, x: number, y: number, bw: number, bh: number) => {
    ctx.fillStyle = color;
    ctx.fillRect(x * w, y * h, bw * w, bh * h);
  };
  switch (pattern) {
    case 'stripe':
      band(secondary, 0.39, 0, 0.22, 1);
      band(accent, 0.33, 0, 0.05, 1);
      band(accent, 0.62, 0, 0.05, 1);
      break;
    case 'chevron':
      for (let y = 0.05; y < 1; y += 0.3) {
        ctx.fillStyle = secondary;
        poly(0, y, 0.5, y + 0.1, 1, y, 1, y + 0.08, 0.5, y + 0.18, 0, y + 0.08);
      }
      break;
    case 'split':
      ctx.fillStyle = accent;
      poly(0, 0.93, 1, 0.45, 1, 1, 0, 1);
      ctx.fillStyle = secondary;
      poly(0, 1, 1, 0.52, 1, 1);
      break;
    case 'pinstripe':
      for (let x = 0.08; x < 1; x += 0.2) band(accent, x, 0, 0.035, 1);
      band(secondary, 0, 0.68, 1, 0.32);
      break;
    case 'arrow':
      ctx.fillStyle = secondary;
      poly(0.5, 0.08, 0.95, 0.5, 0.7, 0.5, 0.7, 1, 0.3, 1, 0.3, 0.5, 0.05, 0.5);
      break;
  }
}

/** Tepi atas bidang gelap di sisi mobil: [0 depan..1 belakang, 0 atas..1 bawah]; tiap tim beda lekuknya. */
const SIDE_SWEEP: Record<LiveryPattern, Array<[number, number]>> = {
  stripe: [[0.2, 1], [0.3, 0.74], [0.56, 0.66], [0.8, 0.42], [1, 0.26]],
  chevron: [[0.3, 1], [0.42, 0.62], [0.52, 0.72], [0.66, 0.42], [0.76, 0.52], [1, 0.12]],
  split: [[0.44, 1], [0.58, 0.6], [0.72, 0.2], [0.8, 0], [1, 0]],
  pinstripe: [[0.12, 1], [0.24, 0.8], [0.6, 0.74], [1, 0.4]],
  arrow: [[0.26, 0.82], [0.62, 0.5], [0.82, 0.44], [1, 0.36]],
};
const luminance = (c: number) => (0.3 * ((c >> 16) & 255) + 0.59 * ((c >> 8) & 255) + 0.11 * (c & 255)) / 255;

/** Satu sisi bodi: bidang gelap bawah-belakang, dua garis di tepinya, nama game, dan nomor. `front` = -1 hidung di kiri kanvas. */
function paintSide(ctx: CanvasRenderingContext2D, y0: number, front: 1 | -1, primary: number, pattern: LiveryPattern, carNumber: number, colors: Record<Swatch, string>): void {
  const { w, h } = SIDE;
  const px = (f: number) => (front < 0 ? f : 1 - f) * w;
  const sweep = SIDE_SWEEP[pattern];
  ctx.save();
  ctx.translate(SIDE.x, y0);
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  ctx.clip();
  const area = (color: string, lift: number) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    for (const [f, v] of sweep) ctx.lineTo(px(f), (v - lift) * h);
    ctx.lineTo(px(1), h);
    ctx.lineTo(px(sweep[0][0]), h);
    ctx.fill();
  };
  area(colors.accent, 0.1);
  area(colors.secondary, 0.065);
  // Mobil yang sudah gelap memakai warna kedua timnya
  area(luminance(primary) < 0.16 ? colors.secondary : colors.dark, 0);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const label = (text: string, f: number, v: number, size: number, fill: string, edge: string) => {
    ctx.font = `italic 900 ${size}px Archivo, system-ui, sans-serif`;
    ctx.lineWidth = size * 0.16;
    ctx.strokeStyle = edge;
    ctx.strokeText(text, px(f), v * h);
    ctx.fillStyle = fill;
    ctx.fillText(text, px(f), v * h);
  };
  const light = luminance(primary) > 0.5;
  label('PITRACE', 0.5, 0.63, 21, '#ffffff', colors.dark);
  label(String(carNumber), 0.68, 0.3, 30, light ? colors.dark : '#ffffff', light ? '#ffffff' : colors.dark);
  ctx.restore();
}

/** Nomor di hidung; dibaca dari depan. */
function paintNoseNumber(ctx: CanvasRenderingContext2D, primary: number, carNumber: number, dark: string): void {
  const light = luminance(primary) > 0.5;
  ctx.save();
  ctx.translate(TOP.x + TOP.w / 2, ((-1.75 - TOP.zMin) / (TOP.zMax - TOP.zMin)) * TOP.h);
  ctx.rotate(Math.PI);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.font = 'italic 900 24px Archivo, system-ui, sans-serif';
  ctx.lineWidth = 5;
  ctx.strokeStyle = light ? '#ffffff' : dark;
  ctx.strokeText(String(carNumber), 0, 0);
  ctx.fillStyle = light ? dark : '#ffffff';
  ctx.fillText(String(carNumber), 0, 0);
  ctx.restore();
}

/** Menggambar livery (atlas pola + aksen + nomor) ke kanvas; dipakai ulang saat warna mobil diganti. */
export function drawLivery(
  canvas: HTMLCanvasElement,
  primary: number,
  secondary: number,
  accent: number,
  pattern: LiveryPattern,
  carNumber: number
): void {
  const ctx = canvas.getContext('2d')!;
  const colors: Record<Swatch, string> = {
    primary: hex(primary), secondary: hex(secondary), accent: hex(accent), white: '#f1f5f9', dark: '#0b0f19',
  };
  ctx.setTransform(canvas.width / ATLAS, 0, 0, canvas.height / ATLAS, 0, 0);
  ctx.fillStyle = colors.primary;
  ctx.fillRect(0, 0, ATLAS, ATLAS);

  ctx.save();
  ctx.beginPath();
  ctx.rect(TOP.x, 0, TOP.w, TOP.h);
  ctx.clip();
  paintPattern(ctx, pattern, TOP.w, TOP.h, colors.secondary, colors.accent);
  ctx.restore();

  paintSide(ctx, 0, -1, primary, pattern, carNumber, colors);
  paintSide(ctx, SIDE.h, 1, primary, pattern, carNumber, colors);

  for (const [name, [x, y]] of Object.entries(SWATCHES)) {
    ctx.fillStyle = colors[name as Swatch];
    ctx.fillRect(x, y, SWATCH_PX, SWATCH_PX);
  }
  paintNoseNumber(ctx, primary, carNumber, colors.dark);
}

/** Livery deterministik per mobil: dua mobil satu tim berbagi pola, beda aksen. */
export function liveryFor(carIndex: number, teamColor: number, roofColor: number) {
  const teamIdx = Math.floor(carIndex / 2);
  return {
    primary: teamColor,
    secondary: roofColor,
    accent: LIVERY_ACCENTS[(teamIdx + (carIndex % 2) * 2) % LIVERY_ACCENTS.length],
    pattern: LIVERY_PATTERNS[teamIdx % LIVERY_PATTERNS.length],
  };
}

// ---------------------------------------------------------------- geometri

export type V3 = [number, number, number];

/** Kotak yang 8 sudutnya dipetakan bebas (sx/sy/sz = 0|1, arah naik = arah +x/+y/+z). */
export function slab(corner: (sx: number, sy: number, sz: number) => V3): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    pos.setXYZ(i, ...corner(pos.getX(i) + 0.5, pos.getY(i) + 0.5, pos.getZ(i) + 0.5));
  }
  geo.computeVertexNormals();
  return geo;
}

export const lerp = THREE.MathUtils.lerp;
export const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
  slab((sx, sy, sz) => [sx ? x1 : x0, sy ? y1 : y0, sz ? z1 : z0]);

/** Bilah sayap: dari x0 ke x1, tepi depan boleh menyapu (lead), tepi belakang lebih tinggi (rise). */
const wing = (x0: number, x1: number, lead0: number, lead1: number, chord: number, y: number, rise: number, thick = 0.028) =>
  slab((sx, sy, sz) => [sx ? x1 : x0, y + sz * rise + sy * thick, (sx ? lead1 : lead0) + sz * chord]);

/** Cermin kiri-kanan (urutan segitiga ikut dibalik agar tetap menghadap luar). */
export function mirrored(src: THREE.BufferGeometry): THREE.BufferGeometry {
  const geo = src.clone().scale(-1, 1, 1);
  for (const attr of Object.values(geo.attributes) as THREE.BufferAttribute[]) {
    const a = attr.array;
    const n = attr.itemSize;
    for (let t = 0; t < attr.count; t += 3) {
      for (let k = 0; k < n; k++) {
        const i = (t + 1) * n + k;
        const j = (t + 2) * n + k;
        [a[i], a[j]] = [a[j], a[i]];
      }
    }
  }
  return geo;
}

export const bothSides = (geo: THREE.BufferGeometry) => [geo, mirrored(geo)];

/**
 * Kulit melewati irisan (ring CCW dilihat dari +z, urut z naik), normal halus, ujung ditutup.
 * Urutan segitiga: per segmen, per sisi (2), lalu tutup depan (n), tutup belakang (n).
 */
function loft(rings: V3[][]): THREE.BufferGeometry {
  const n = rings[0].length;
  const verts: number[] = rings.flat(2);
  const index: number[] = [];
  for (let s = 0; s < rings.length - 1; s++) {
    for (let j = 0; j < n; j++) {
      const a = s * n + j;
      const b = s * n + ((j + 1) % n);
      index.push(a, b, a + n, b, b + n, a + n);
    }
  }
  // Tutup ujung pakai vertex sendiri supaya sisinya tetap tajam
  for (const end of [0, rings.length - 1]) {
    const base = verts.length / 3;
    const ring = rings[end];
    verts.push(...ring.flat());
    for (const k of [0, 1, 2]) verts.push(ring.reduce((sum, p) => sum + p[k], 0) / n);
    for (let j = 0; j < n; j++) {
      const a = base + j;
      const b = base + ((j + 1) % n);
      index.push(base + n, ...(end === 0 ? [b, a] : [a, b]));
    }
  }
  // Irisan boleh berurutan ke arah mana pun: volume negatif berarti sisinya terbalik
  let volume = 0;
  const at = (i: number) => new THREE.Vector3().fromArray(verts, i * 3);
  for (let t = 0; t < index.length; t += 3) volume += at(index[t]).dot(at(index[t + 1]).cross(at(index[t + 2])));
  if (volume < 0) for (let t = 0; t < index.length; t += 3) [index[t + 1], index[t + 2]] = [index[t + 2], index[t + 1]];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((verts.length / 3) * 2), 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo.toNonIndexed();
}

/**
 * UV per segitiga: petak warna bila `swatch` mengembalikan nama, selain itu proyeksi atas/samping.
 * `at` = indeks segitiga + titik tengahnya.
 */
export function paintUv(geo: THREE.BufferGeometry, swatch?: Swatch | ((tri: number, c: THREE.Vector3) => Swatch | null)): THREE.BufferGeometry {
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const tri = new THREE.Triangle(a, b, c);
  for (let t = 0; t < pos.count / 3; t++) {
    a.fromBufferAttribute(pos, t * 3);
    b.fromBufferAttribute(pos, t * 3 + 1);
    c.fromBufferAttribute(pos, t * 3 + 2);
    tri.getNormal(normal);
    tri.getMidpoint(mid);
    const name = typeof swatch === 'function' ? swatch(t, mid) : swatch;
    const side = Math.abs(normal.x) > Math.abs(normal.y) * 0.5;
    for (let k = 0; k < 3; k++) {
      const i = t * 3 + k;
      let px: number;
      let py: number;
      if (name) {
        px = SWATCHES[name][0] + SWATCH_PX / 2;
        py = SWATCHES[name][1] + SWATCH_PX / 2;
      } else if (side) {
        // Kiri & kanan punya petak sendiri: hidungnya ada di ujung kanvas yang berlawanan
        const u = 0.5 + (Math.sign(-normal.x) * (pos.getZ(i) - SIDE.zMid)) / SIDE.lengthM;
        px = SIDE.x + THREE.MathUtils.clamp(u, 0.005, 0.995) * SIDE.w;
        py = THREE.MathUtils.clamp((SIDE.yMax - pos.getY(i)) / (SIDE.yMax - SIDE.yMin), 0.01, 0.99) * SIDE.h + (normal.x > 0 ? SIDE.h : 0);
      } else {
        px = TOP.x + THREE.MathUtils.clamp(0.5 + pos.getX(i) / (TOP.halfX * 2), 0.005, 0.995) * TOP.w;
        py = THREE.MathUtils.clamp((pos.getZ(i) - TOP.zMin) / (TOP.zMax - TOP.zMin), 0.005, 0.995) * TOP.h;
      }
      uv.setXY(i, px / ATLAS, 1 - py / ATLAS);
    }
  }
  return geo;
}

/** Warna polos per vertex (bagian gelap/detail digabung jadi satu draw call). */
export function tint(src: THREE.BufferGeometry, color: number): THREE.BufferGeometry {
  const geo = src.index ? src.toNonIndexed() : src;
  geo.deleteAttribute('uv');
  const c = new THREE.Color(color);
  const count = geo.attributes.position.count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) c.toArray(colors, i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

// Irisan bodi: [z, setengah lebar, y bawah, y atas, cekungan kokpit, lebar puncak, lebar bahu]. Hidung di -z.
const BODY_SECTIONS: Array<[number, number, number, number, number, number, number]> = [
  [-2.8, 0.1, 0.2, 0.27, 0, 0.7, 0.95],
  [-2.62, 0.135, 0.19, 0.335, 0, 0.7, 0.95],
  [-1.65, 0.2, 0.23, 0.54, 0, 0.62, 0.95],
  [-0.95, 0.3, 0.15, 0.68, 0, 0.6, 0.92],
  [-0.62, 0.36, 0.12, 0.725, 0, 0.62, 0.92],
  [-0.47, 0.37, 0.12, 0.735, 0.26, 0.7, 0.95],
  [0.08, 0.37, 0.12, 0.75, 0.26, 0.7, 0.95],
  [0.2, 0.35, 0.12, 0.77, 0, 0.5, 0.88],
  [0.31, 0.29, 0.12, 1.08, 0, 0.36, 0.62],
  [0.6, 0.29, 0.12, 1.09, 0, 0.3, 0.6],
  [1.2, 0.23, 0.14, 0.95, 0, 0.16, 0.6],
  [1.85, 0.14, 0.18, 0.72, 0, 0.14, 0.7],
  [2.45, 0.05, 0.24, 0.46, 0, 0.3, 0.9],
];
const AIRBOX_SEGMENT = 7;
/** Irisan tambahan per ruas supaya bodi melengkung halus. */
const SMOOTH = 3;

/** Irisan di antara dua irisan asli (Catmull-Rom), dibatasi keduanya supaya tidak menggelembung. */
export function smoothSections<T extends number[]>(sections: T[]): T[] {
  const out: T[] = [];
  for (let i = 0; i < sections.length - 1; i++) {
    const [p0, p1, p2, p3] = [sections[Math.max(0, i - 1)], sections[i], sections[i + 1], sections[Math.min(sections.length - 1, i + 2)]];
    for (let k = 0; k < SMOOTH; k++) {
      const t = k / SMOOTH;
      out.push(p1.map((b, c) => {
        if (c === 0) return lerp(b, p2[c], t);
        const [a, d, e] = [p0[c], p2[c], p3[c]];
        const v = 0.5 * (2 * b + (d - a) * t + (2 * a - 5 * b + 4 * d - e) * t * t + (3 * b - a - 3 * d + e) * t * t * t);
        return THREE.MathUtils.clamp(v, Math.min(b, d), Math.max(b, d));
      }) as T);
    }
  }
  out.push(sections[sections.length - 1]);
  return out;
}

/** Sudut irisan dibulatkan: sisi j menjadi titik 2j dan 2j+1. */
const roundRing = (ring: V3[], cut = 0.22): V3[] =>
  ring.flatMap((a, j) => {
    const b = ring[(j + 1) % ring.length];
    const mix = (t: number): V3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
    return [mix(cut), mix(1 - cut)];
  });

function bodyLoft(): THREE.BufferGeometry {
  const rings = smoothSections(BODY_SECTIONS).map(([z, w, yb, yt, dip, top, shoulder]) => {
    const h = yt - yb;
    const right: Array<[number, number]> = [[0.62, yb], [1, yb + h * 0.3], [shoulder, yb + h * 0.7], [top, yt], [top * 0.45, yt - dip]];
    const left = right.map(([x, y]) => [-x, y]).reverse();
    return roundRing([left[4], ...right, ...left.slice(0, 4)].map(([x, y]): V3 => [x * w, y, z]));
  });
  const sides = rings[0].length;
  return paintUv(loft(rings), (t) => {
    const seg = Math.floor(t / (sides * 2 * SMOOTH));
    const j = Math.floor((Math.floor(t / 2) % sides) / 2);
    if (seg >= BODY_SECTIONS.length - 1 || j < 4 || j > 6) return null;
    const cockpit = BODY_SECTIONS[seg][4] + BODY_SECTIONS[seg + 1][4] > 0;
    return cockpit || seg === AIRBOX_SEGMENT ? 'dark' : null;
  });
}

// Sidepod kanan: [z, x luar, y bawah, y atas]; sisi bawah masuk ke dalam (undercut), menyempit dan turun ke belakang
const POD_SECTIONS: Array<[number, number, number, number]> = [
  [-0.52, 0.72, 0.43, 0.66],
  [-0.3, 0.8, 0.3, 0.69],
  [0.3, 0.8, 0.17, 0.66],
  [1.0, 0.6, 0.14, 0.53],
  [1.65, 0.33, 0.15, 0.38],
  [2.05, 0.18, 0.18, 0.3],
];
const POD_INNER_X = 0.14;

/** side = 1 kanan, -1 kiri. UV dipetakan setelah dicermin, supaya nomor tidak terbalik. */
function sidepod(side: 1 | -1): THREE.BufferGeometry {
  const rings = smoothSections(POD_SECTIONS).map(([z, xo, yb, yt]): V3[] => roundRing([
    [POD_INNER_X, yb, z],
    [Math.max(POD_INNER_X + 0.02, xo - 0.24), yb, z],
    [xo - 0.015, yb + (yt - yb) * 0.55, z],
    [xo, yt - (yt - yb) * 0.25, z],
    [Math.max(POD_INNER_X + 0.02, xo - 0.15), yt, z],
    [POD_INNER_X, yt, z],
  ], 0.12));
  const inletStart = (rings.length - 1) * rings[0].length * 2;
  const geo = side > 0 ? loft(rings) : mirrored(loft(rings));
  return paintUv(geo, (t) => (t >= inletStart && t < inletStart + rings[0].length ? 'dark' : null));
}

function helmet(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.165, 20, 14).scale(0.92, 1, 1.08).translate(0, 0.745, 0).toNonIndexed();
  return paintUv(geo, (_, c) => (c.z < -0.06 && Math.abs(c.y - 0.755) < 0.05 ? 'dark' : c.y > 0.845 ? 'accent' : c.y < 0.675 ? 'primary' : 'white'));
}

/** Profil sayap [z, y] dalam satuan tali busur; tepi depan tumpul, tepi belakang tipis. */
const FOIL: Array<[number, number]> = [[0, 0], [0.12, -0.5], [0.6, -0.3], [1, 0], [0.6, 0.45], [0.12, 0.5]];
/** Bilah sayap melengkung. Tiap irisan: [x, z depan, y depan, tali busur, naik ke belakang, tebal]. */
type FoilSection = [number, number, number, number, number, number];
function foil(sections: FoilSection[]): THREE.BufferGeometry {
  return loft(sections.map(([x, z, y, chord, rise, thick]) => FOIL.map(([c, h]): V3 => [x, y + c * rise + h * thick, z + c * chord])));
}

/** Pelat tipis mengikuti garis [z, y bawah, y atas, x]; dipakai endplate dan papan samping. */
function plate(sections: Array<[number, number, number, number]>, thick = 0.02): THREE.BufferGeometry {
  return loft(sections.map(([z, y0, y1, x]): V3[] => [[x, y0, z], [x + thick, y0, z], [x + thick, y1, z], [x, y1, z]]));
}

/** Pipa lentur berpenampang pipih lewat titik-titik; ujungnya tertanam di bodi. */
function pipe(points: V3[], radius: number, segments: number, flat = 1): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(p[0], p[1] / flat, p[2])));
  return new THREE.TubeGeometry(curve, segments, radius, 8).scale(1, flat, 1).toNonIndexed();
}

/** Halo tebal sewarna mobil: lengkung di atas helm dan satu tiang di depan. */
function halo(): THREE.BufferGeometry[] {
  return [
    paintUv(pipe([[-0.33, 0.72, 0.36], [-0.35, 0.9, 0.17], [-0.32, 0.985, -0.12], [-0.17, 1.01, -0.4], [0, 1.015, -0.47],
      [0.17, 1.01, -0.4], [0.32, 0.985, -0.12], [0.35, 0.9, 0.17], [0.33, 0.72, 0.36]], 0.044, 30, 0.8), 'primary'),
    paintUv(pipe([[0, 0.68, -0.72], [0, 0.86, -0.61], [0, 1.0, -0.46]], 0.03, 6), 'primary'),
  ];
}

/** Semua bagian berlivery (satu material, satu draw call). */
function bodyGeometry(): THREE.BufferGeometry {
  const parts = [
    bodyLoft(),
    sidepod(1),
    sidepod(-1),
    helmet(),
    ...halo(),
    // Bantalan di bibir kokpit
    paintUv(pipe([[0, 0.735, -0.52], [0.2, 0.74, -0.45], [0.25, 0.75, -0.15], [0.23, 0.765, 0.16], [0, 0.775, 0.22], [-0.23, 0.765, 0.16], [-0.25, 0.75, -0.15], [-0.2, 0.74, -0.45], [0, 0.735, -0.52]], 0.034, 28), 'dark'),
    // Sirip hiu di punggung engine cover
    paintUv(slab((sx, sy, sz) => [sx ? 0.012 : -0.012, sz ? 0.45 + sy * 0.42 : 0.9 + sy * 0.19, sz ? 2.12 : 0.62])),
    // Sayap depan: bilah utama turun di tengah, naik ke endplate; dua flap di atasnya
    ...bothSides(paintUv(foil([[0, -2.84, 0.13, 0.3, 0.02, 0.03], [0.3, -2.8, 0.115, 0.32, 0.03, 0.035], [0.7, -2.72, 0.13, 0.34, 0.05, 0.035], [1.05, -2.6, 0.17, 0.34, 0.06, 0.03]]), 'primary')),
    ...bothSides(paintUv(foil([[0.13, -2.62, 0.205, 0.2, 0.05, 0.022], [0.5, -2.53, 0.19, 0.24, 0.1, 0.026], [1.05, -2.38, 0.225, 0.22, 0.1, 0.022]]), 'accent')),
    ...bothSides(paintUv(foil([[0.15, -2.47, 0.27, 0.16, 0.05, 0.018], [0.55, -2.36, 0.295, 0.2, 0.11, 0.022], [1.05, -2.22, 0.33, 0.18, 0.1, 0.018]]), 'primary')),
    ...bothSides(paintUv(plate([[-2.76, 0.09, 0.2, 1.06], [-2.5, 0.07, 0.33, 1.07], [-2.2, 0.07, 0.43, 1.1], [-2.02, 0.09, 0.44, 1.13]]), 'primary')),
    // Papan samping di depan sidepod
    ...bothSides(paintUv(plate([[-0.86, 0.13, 0.36, 0.56], [-0.66, 0.11, 0.42, 0.63], [-0.42, 0.11, 0.34, 0.68]]), 'primary')),
    ...bothSides(paintUv(plate([[-0.8, 0.19, 0.25, 0.585], [-0.6, 0.18, 0.27, 0.655], [-0.44, 0.17, 0.25, 0.69]], 0.022), 'accent')),
    // Endplate sayap belakang: bagian bawah masuk ke dalam
    ...bothSides(paintUv(plate([[2.12, 0.84, 1.1, 0.75], [2.3, 0.72, 1.16, 0.765], [2.55, 0.66, 1.17, 0.77], [2.74, 0.68, 1.17, 0.77]], 0.024), 'primary')),
    ...bothSides(paintUv(plate([[2.24, 0.78, 0.84, 0.772], [2.55, 0.72, 0.83, 0.777], [2.73, 0.72, 0.83, 0.777]], 0.024), 'accent')),
    // Spion & T-cam
    ...bothSides(paintUv(foil([[0.47, -0.67, 0.835, 0.13, 0, 0.1], [0.58, -0.67, 0.84, 0.13, 0, 0.115], [0.72, -0.64, 0.835, 0.1, 0, 0.09]]), 'primary')),
    paintUv(box(-0.02, 0.02, 1.06, 1.16, 0.62, 0.72), 'dark'),
    paintUv(foil([[-0.17, 0.58, 1.175, 0.13, 0, 0.03], [0, 0.55, 1.175, 0.2, 0, 0.045], [0.17, 0.58, 1.175, 0.13, 0, 0.03]]), 'accent'),
  ];
  return mergeGeometries(parts);
}

const CARBON = 0x141a24;
const ARM_GREY = 0x252d3a;

/** Lengan suspensi: batang segi-4 dari a ke b (sumbu kiri dicermin). */
export function arm(a: V3, b: V3): THREE.BufferGeometry {
  const from = new THREE.Vector3(...a);
  const dir = new THREE.Vector3(...b).sub(from);
  const geo = new THREE.CylinderGeometry(0.026, 0.026, dir.length(), 4, 1, true);
  geo.translate(0, dir.length() / 2, 0);
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
  geo.translate(from.x, from.y, from.z);
  return tint(geo, ARM_GREY);
}

/** Wishbone atas & bawah + pushrod untuk satu roda kanan. */
function suspension(axleZ: number, innerX: number, topY: number): THREE.BufferGeometry[] {
  const hubX = 0.86;
  return [
    ...[topY, 0.23].flatMap((y) => [-0.34, 0.32].map((dz) => arm([innerX, y, axleZ + dz], [hubX, y + 0.02, axleZ]))),
    arm([innerX, topY, axleZ + 0.08], [0.8, 0.24, axleZ]),
  ];
}

/** Semua bagian gelap (warna per vertex, satu draw call, dipakai bersama 20 mobil). */
function detailGeometry(): THREE.BufferGeometry {
  const right = [
    ...suspension(FRONT_AXLE_Z, 0.16, 0.47),
    ...suspension(REAR_AXLE_Z, 0.12, 0.44),
    // Lantai: melebar di sidepod, menyempit sebelum ban belakang
    tint(slab((sx, sy, sz) => [sx ? (sz ? 0.82 : 0.6) : 0, sy ? 0.115 : 0.07, sz ? 0.35 : -0.85]), CARBON),
    tint(slab((sx, sy, sz) => [sx ? (sz ? 0.5 : 0.82) : 0, sy ? 0.115 : 0.07, sz ? 2.05 : 0.35]), CARBON),
    // Pilar hidung ke sayap depan
    tint(box(0.045, 0.07, 0.12, 0.25, -2.74, -2.5), CARBON),
    // Tangkai + kaca spion
    arm([0.33, 0.66, -0.56], [0.56, 0.8, -0.6]),
    tint(box(0.485, 0.7, 0.8, 0.875, -0.548, -0.54), 0x9fb4cc),
  ];
  return mergeGeometries([
    ...right,
    ...right.map(mirrored),
    // Sayap belakang: bidang utama, beam wing, pylon, diffuser, lampu
    tint(foil([[-0.76, 2.16, 0.95, 0.34, 0.05, 0.04], [-0.35, 2.13, 0.9, 0.36, 0.07, 0.05], [0.35, 2.13, 0.9, 0.36, 0.07, 0.05], [0.76, 2.16, 0.95, 0.34, 0.05, 0.04]]), CARBON),
    tint(wing(-0.75, 0.75, 2.3, 2.3, 0.2, 0.43, 0.06), CARBON),
    tint(box(-0.025, 0.025, 0.3, 0.92, 2.3, 2.42), CARBON),
    tint(slab((sx, sy, sz) => [sx ? 0.55 : -0.55, (sz ? 0.25 : 0.07) + sy * 0.035, sz ? 2.5 : 2.0]), CARBON),
    tint(box(-0.09, 0.09, 0.26, 0.36, 2.44, 2.52), 0x7f1d1d),
    // Kamera onboard kecil di hidung
    tint(box(-0.035, 0.035, 0.5, 0.56, -1.66, -1.56), 0x94a3b8),
  ]);
}

/** Detail kecil yang hanya digambar saat mobil dekat: satu draw call, dipakai bersama 20 mobil. */
function fineGeometry(): THREE.BufferGeometry {
  const METAL = 0x9aa3b2;
  const right = [
    // Sirip di bawah sayap depan & pelat kecil di endplate
    ...[0.34, 0.52, 0.7].map((x) => tint(slab((sx, sy, sz) => [x + sx * 0.012 + sz * 0.05, sy ? 0.1 : 0.045, sz ? -2.36 : -2.7]), CARBON)),
    tint(wing(1.075, 1.16, -2.6, -2.52, 0.24, 0.17, 0.05, 0.014), CARBON),
    // Bargeboard bertingkat di depan sidepod dan pagar lantai
    ...[0, 1, 2, 3].map((k) => tint(slab((sx, sy, sz) => [0.5 + k * 0.07 + sx * 0.012 + sz * 0.05, sy ? 0.36 - k * 0.04 : 0.12, (sz ? -0.52 : -0.82) + k * 0.03]), CARBON)),
    ...[0, 1, 2].map((k) => tint(slab((sx, sy, sz) => [0.7 + sx * 0.012 + k * 0.04, sy ? 0.19 : 0.11, (sz ? 0.02 : -0.24) + k * 0.26]), ARM_GREY)),
    // Tepi lantai yang melengkung
    tint(slab((sx, sy, sz) => [sx ? (sz ? 0.7 : 0.88) : (sz ? 0.62 : 0.8), 0.12 + sx * 0.035 + sy * 0.012, sz ? 1.15 : -0.1]), CARBON),
    // Kisi-kisi panas di atas sidepod
    ...[0, 1, 2, 3, 4].map((k) => tint(box(0.38, 0.6 - k * 0.025, 0.672 - k * 0.01, 0.682 - k * 0.012, 0.0 + k * 0.1, 0.035 + k * 0.1), 0x05070b)),
    // Saluran rem dan cakram karbon di roda
    tint(box(0.72, 0.84, 0.27, 0.52, FRONT_AXLE_Z - 0.2, FRONT_AXLE_Z - 0.1), CARBON),
    tint(box(0.7, 0.82, 0.25, 0.54, REAR_AXLE_Z - 0.22, REAR_AXLE_Z - 0.1), CARBON),
    tint(new THREE.CylinderGeometry(0.17, 0.17, 0.03, 16).rotateZ(Math.PI / 2).translate(0.8, 0.38, FRONT_AXLE_Z), 0x4b4038),
    // Batang kemudi
    arm([0.16, 0.34, FRONT_AXLE_Z - 0.16], [0.86, 0.36, FRONT_AXLE_Z - 0.16]),
    // Sirip diffuser dan celah endplate belakang
    ...[0.14, 0.28, 0.42].map((x) => tint(slab((sx, sy, sz) => [x + sx * 0.012, sz ? 0.2 + sy * 0.06 : 0.07 + sy * 0.03, sz ? 2.5 : 2.05]), CARBON)),
    ...[0, 1, 2].map((k) => tint(box(0.791, 0.794, 0.96 + k * 0.05, 0.975 + k * 0.05, 2.3, 2.6), 0x05070b)),
  ];
  return mergeGeometries([
    ...right,
    ...right.map(mirrored),
    // Knalpot, dudukan jack, lampu hujan, dan antena
    tint(new THREE.CylinderGeometry(0.055, 0.065, 0.3, 14, 1, true).rotateX(Math.PI / 2).translate(0, 0.46, 2.22), METAL),
    tint(new THREE.CircleGeometry(0.052, 14).translate(0, 0.46, 2.2), 0x120c0a),
    ...[0, 1, 2].map((k) => tint(box(-0.06, 0.06, 0.275 + k * 0.028, 0.293 + k * 0.028, 2.52, 2.528), 0xff3b30)),
    tint(new THREE.CylinderGeometry(0.004, 0.008, 0.16, 5).translate(0, 0.62, -1.2), METAL),
    tint(new THREE.CylinderGeometry(0.004, 0.004, 0.12, 5).translate(0.06, 0.64, -1.05), METAL),
    // Lubang udara airbox berbingkai dan sandaran kepala
    tint(box(-0.09, 0.09, 0.93, 0.938, 0.24, 0.27), METAL),
    tint(slab((sx, sy, sz) => [sx ? 0.2 : -0.2, sy ? 0.8 : 0.62, sz ? 0.24 : 0.16]), 0x1f2733),
  ]);
}

/** Setir dan dua tangan yang diam; terpisah karena kamera helm menggantinya dengan yang berputar (Cockpit.ts). */
function handsGeometry(): THREE.BufferGeometry {
  return mergeGeometries([
    tint(box(-0.13, 0.13, 0.6, 0.71, -0.38, -0.36), 0x0b0f16),
    ...[-1, 1].map((s) => tint(new THREE.SphereGeometry(0.045, 8, 6).translate(s * 0.13, 0.66, -0.35), 0xe5e7eb)),
  ]);
}

const TYRE_RADIUS = 0.38;
export const FRONT_TYRE_WIDTH_M = 0.32;
const REAR_TYRE_WIDTH_M = 0.36;
const FRONT_AXLE_Z = -1.65;
const REAR_AXLE_Z = 1.62;
const WHEEL_SEGMENTS = 28;
const SPOKES = 10;

/** Ban (bahu membulat) + velg berjari-jari di kedua sisi; sumbu putar = x. */
export function wheelGeometry(width: number): THREE.BufferGeometry {
  const h = width / 2;
  const profile = [[0.255, -h], [0.33, -h], [0.366, -h + 0.025], [TYRE_RADIUS, -h + 0.075],
    [TYRE_RADIUS, h - 0.075], [0.366, h - 0.025], [0.33, h], [0.255, h]].map(([r, y]) => new THREE.Vector2(r, y));
  const parts = [tint(new THREE.LatheGeometry(profile, WHEEL_SEGMENTS).rotateZ(Math.PI / 2), 0x14161c)];
  for (const s of [-1, 1]) {
    const dish = new THREE.CircleGeometry(0.256, WHEEL_SEGMENTS).rotateY((s * Math.PI) / 2);
    parts.push(tint(dish.translate(s * (h - 0.05), 0, 0), 0x1c212b));
    for (let k = 0; k < SPOKES; k++) {
      const spoke = new THREE.PlaneGeometry(0.026, 0.23).translate(0, 0.135, 0).rotateY((s * Math.PI) / 2);
      parts.push(tint(spoke.rotateX((k / SPOKES) * Math.PI * 2).translate(s * (h - 0.036), 0, 0), 0x4a5363));
    }
    const hub = new THREE.CylinderGeometry(0.055, 0.07, 0.05, 8).rotateZ((-s * Math.PI) / 2);
    parts.push(tint(hub.translate(s * (h - 0.035), 0, 0), 0x9ca3af));
  }
  return mergeGeometries(parts);
}

/** Cincin warna kompon di kedua dinding samping. */
export function tyreRingGeometry(width: number): THREE.BufferGeometry {
  return mergeGeometries(
    [-1, 1].map((s) =>
      new THREE.RingGeometry(0.302, 0.328, WHEEL_SEGMENTS)
        .rotateY((s * Math.PI) / 2)
        .translate(s * (width / 2 + 0.004), 0, 0)
    )
  );
}

/** Flap DRS dalam koordinat engsel (tepi depan bawah); 0 rad = tertutup (miring). */
const DRS_HINGE: V3 = [0, 0.985, 2.48];
function drsGeometry(): THREE.BufferGeometry {
  return paintUv(foil([[-0.745, 0, 0.014, 0.17, 0.13, 0.03], [0.745, 0, 0.014, 0.17, 0.13, 0.03]]), 'dark');
}

/** Geometri murni (tanpa DOM) supaya bisa diuji di node. */
export function buildCarGeometries() {
  return {
    body: bodyGeometry(),
    detail: detailGeometry(),
    fine: fineGeometry(),
    hands: handsGeometry(),
    drs: drsGeometry(),
    frontWheel: wheelGeometry(FRONT_TYRE_WIDTH_M),
    rearWheel: wheelGeometry(REAR_TYRE_WIDTH_M),
    frontRing: tyreRingGeometry(FRONT_TYRE_WIDTH_M),
    rearRing: tyreRingGeometry(REAR_TYRE_WIDTH_M),
  };
}

// ---------------------------------------------------------------- mobil

type Disposables = Array<{ dispose: () => void }>;

/** Bayangan bulat lembut di bawah mobil. */
function shadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(0,0,0,0.6)');
  g.addColorStop(0.6, 'rgba(0,0,0,0.45)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

function buildCarAssets() {
  const shadowMap = shadowTexture();
  const detailMat = new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 30, specular: 0x222222 });
  patchCarPaint(detailMat, 0.45);
  return {
    ...buildCarGeometries(),
    shadow: new THREE.PlaneGeometry(2.7, 6.2).rotateX(-Math.PI / 2),
    warn: new THREE.BoxGeometry(0.2, 0.14, 0.08),
    detailMat,
    wheelMat: new THREE.MeshLambertMaterial({ vertexColors: true }),
    warnMat: new THREE.MeshBasicMaterial({ color: 0xff2222 }),
    shadowMap,
    shadowMat: new THREE.MeshBasicMaterial({ map: shadowMap, transparent: true, depthWrite: false }),
  };
}

// Satu set aset per sirkuit: array disposables baru setiap sirkuit dibangun, jadi tidak ada pakai-setelah-dispose
const assetCache = new WeakMap<Disposables, ReturnType<typeof buildCarAssets>>();

function carAssets(disposables: Disposables) {
  let assets = assetCache.get(disposables);
  if (!assets) {
    assets = buildCarAssets();
    assetCache.set(disposables, assets);
    disposables.push(...Object.values(assets));
  }
  return assets;
}

/** Merakit 1 mobil F1 low-poly prosedural; geometri dipakai bersama seluruh grid. */
export function createF1Car(
  livery: ReturnType<typeof liveryFor>,
  carNumber: number,
  tyreColor: number,
  disposables: Disposables,
  /** Lebar kanvas livery; pajangan dari dekat butuh lebih tajam daripada 20 mobil di trek. */
  liveryPx = ATLAS
): THREE.Group {
  const assets = carAssets(disposables);
  const car = new THREE.Group();

  const liveryCanvas = document.createElement('canvas');
  liveryCanvas.width = liveryCanvas.height = liveryPx;
  drawLivery(liveryCanvas, livery.primary, livery.secondary, livery.accent, livery.pattern, carNumber);
  const liveryTex = new THREE.CanvasTexture(liveryCanvas);
  liveryTex.colorSpace = THREE.SRGBColorSpace;
  liveryTex.anisotropy = 4;
  // Warna material = putih (tidak mengubah livery); kerusakan menggelapkannya lewat lerp di SceneManager
  const bodyMat = new THREE.MeshPhongMaterial({ color: 0xffffff, map: liveryTex, shininess: 70, specular: 0x333333 });
  patchCarPaint(bodyMat, 1);
  const tyreMat = new THREE.MeshLambertMaterial({ color: tyreColor });
  disposables.push(liveryTex, bodyMat, tyreMat);

  const part = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D = car) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    parent.add(mesh);
    return mesh;
  };

  part(assets.shadow, assets.shadowMat).position.y = 0.05;
  car.children[0].castShadow = false;
  // Disembunyikan selama kamera kokpit: diganti interior dari Cockpit.ts
  const shell = [part(assets.body, bodyMat), part(assets.detail, assets.detailMat)];
  const fine = part(assets.fine, assets.detailMat, shell[1]);
  const hands = part(assets.hands, assets.detailMat, fine);
  fine.castShadow = hands.castShadow = false;
  const drsFlap = new THREE.Group();
  drsFlap.position.set(...DRS_HINGE);
  car.add(drsFlap);
  part(assets.drs, bodyMat, drsFlap);

  // 4 roda: pivot (setir & visibilitas) > spinner (putaran)
  const frontPivots: THREE.Group[] = [];
  const wheelSpinners: THREE.Group[] = [];
  const wheelsByKey = {} as Record<'fl' | 'fr' | 'rl' | 'rr', THREE.Group>;
  const wheelOffsets: Array<[number, number, boolean, 'fl' | 'fr' | 'rl' | 'rr']> = [
    [-0.98, FRONT_AXLE_Z, true, 'fl'],
    [0.98, FRONT_AXLE_Z, true, 'fr'],
    [-1.02, REAR_AXLE_Z, false, 'rl'],
    [1.02, REAR_AXLE_Z, false, 'rr'],
  ];
  for (const [wx, wz, isFront, key] of wheelOffsets) {
    const pivot = new THREE.Group();
    pivot.position.set(wx, TYRE_RADIUS, wz);
    const spinner = new THREE.Group();
    part(isFront ? assets.frontWheel : assets.rearWheel, assets.wheelMat, spinner);
    part(isFront ? assets.frontRing : assets.rearRing, tyreMat, spinner).castShadow = false;
    pivot.add(spinner);
    car.add(pivot);
    wheelSpinners.push(spinner);
    wheelsByKey[key] = pivot;
    if (isFront) frontPivots.push(pivot);
  }

  // Lampu belakang F1 merah berkedip saat mobil rusak / butuh masuk pit
  const rearWarnLight = new THREE.Mesh(assets.warn, assets.warnMat);
  rearWarnLight.position.set(0, 0.31, 2.52);
  rearWarnLight.visible = false;
  car.add(rearWarnLight);

  Object.assign(car.userData, {
    shell,
    fine,
    hands,
    bodyMat,
    baseColor: new THREE.Color(0xffffff),
    livery: { ...livery, carNumber, canvas: liveryCanvas, texture: liveryTex },
    tyreMat,
    frontPivots,
    wheelSpinners,
    wheelsByKey,
    drsFlap,
    rearWarnLight,
  });
  return car;
}
