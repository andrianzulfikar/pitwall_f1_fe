import * as THREE from 'three';
import { patchCarPaint } from './Surface';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type LiveryPattern = 'stripe' | 'chevron' | 'split' | 'pinstripe' | 'arrow';
const LIVERY_PATTERNS: LiveryPattern[] = ['stripe', 'chevron', 'split', 'pinstripe', 'arrow'];
const LIVERY_ACCENTS = [0xffffff, 0x0f172a, 0xfacc15, 0xf43f5e, 0x22d3ee];

// Atlas livery (px pada kanvas 512²): tampak atas, tampak samping, dan petak warna polos.
const ATLAS = 512;
const TOP = { x: 0, w: 192, h: 512, halfX: 0.85, zMin: -2.85, zMax: 2.45 };
const SIDE = { x: 192, w: 320, h: 160, zMid: 0.3, lengthM: 3.6, yMin: 0.05, yMax: 1.15 };
const SWATCH_PX = 104;
const SWATCHES = {
  accent: [192, 192],
  secondary: [300, 192],
  white: [408, 192],
  dark: [192, 300],
  primary: [300, 300],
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

/** Bundaran nomor; sx/sy = px per meter supaya tetap bulat di permukaan mobil. */
function paintNumber(ctx: CanvasRenderingContext2D, carNumber: number, x: number, y: number, sx: number, sy: number, radiusM: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(sx / 100, sy / 100); // 1 unit gambar = 1 cm
  const r = radiusM * 100;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#0f172a';
  ctx.font = `900 ${Math.round(r * 1.35)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(carNumber), 0, r * 0.08, r * 1.7);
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
  ctx.fillStyle = colors.primary;
  ctx.fillRect(0, 0, ATLAS, ATLAS);

  ctx.save();
  ctx.beginPath();
  ctx.rect(TOP.x, 0, TOP.w, TOP.h);
  ctx.clip();
  paintPattern(ctx, pattern, TOP.w, TOP.h, colors.secondary, colors.accent);
  ctx.restore();

  // Samping: pola diputar 90° (jadi garis memanjang), hanya setengah bawah supaya warna tim dominan
  ctx.save();
  ctx.translate(SIDE.x, SIDE.h);
  ctx.beginPath();
  ctx.rect(0, -SIDE.h * 0.5, SIDE.w, SIDE.h * 0.5);
  ctx.clip();
  ctx.rotate(-Math.PI / 2);
  paintPattern(ctx, pattern, SIDE.h, SIDE.w, colors.secondary, colors.accent);
  ctx.restore();

  for (const [name, [x, y]] of Object.entries(SWATCHES)) {
    ctx.fillStyle = colors[name as Swatch];
    ctx.fillRect(x, y, SWATCH_PX, SWATCH_PX);
  }

  const topPxPerM = [TOP.w / (TOP.halfX * 2), TOP.h / (TOP.zMax - TOP.zMin)] as const;
  paintNumber(ctx, carNumber, TOP.x + TOP.w / 2, (-1.45 - TOP.zMin) * topPxPerM[1], ...topPxPerM, 0.17);
  const sidePxPerM = [SIDE.w / SIDE.lengthM, SIDE.h / (SIDE.yMax - SIDE.yMin)] as const;
  paintNumber(ctx, carNumber, SIDE.x + SIDE.w / 2, (SIDE.yMax - 0.37) * sidePxPerM[1], ...sidePxPerM, 0.17);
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
    const side = Math.abs(normal.x) > Math.abs(normal.y);
    for (let k = 0; k < 3; k++) {
      const i = t * 3 + k;
      let px: number;
      let py: number;
      if (name) {
        px = SWATCHES[name][0] + SWATCH_PX / 2;
        py = SWATCHES[name][1] + SWATCH_PX / 2;
      } else if (side) {
        // Kiri & kanan dicermin agar nomor tidak terbalik
        const u = 0.5 + (Math.sign(-normal.x) * (pos.getZ(i) - SIDE.zMid)) / SIDE.lengthM;
        px = SIDE.x + THREE.MathUtils.clamp(u, 0.005, 0.995) * SIDE.w;
        py = THREE.MathUtils.clamp((SIDE.yMax - pos.getY(i)) / (SIDE.yMax - SIDE.yMin), 0.005, 0.995) * SIDE.h;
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

// Irisan bodi: [z, setengah lebar, y bawah, y atas, cekungan kokpit]. Hidung di -z.
const BODY_SECTIONS: Array<[number, number, number, number, number]> = [
  [-2.8, 0.06, 0.23, 0.31, 0],
  [-2.55, 0.11, 0.21, 0.38, 0],
  [-1.65, 0.21, 0.18, 0.53, 0],
  [-0.95, 0.32, 0.12, 0.61, 0],
  [-0.6, 0.36, 0.12, 0.65, 0],
  [-0.45, 0.37, 0.12, 0.66, 0.17],
  [0.05, 0.37, 0.12, 0.66, 0.17],
  [0.18, 0.35, 0.12, 0.67, 0],
  [0.3, 0.27, 0.12, 0.96, 0],
  [0.55, 0.28, 0.12, 0.98, 0],
  [1.2, 0.22, 0.14, 0.74, 0],
  [1.85, 0.13, 0.18, 0.52, 0],
  [2.45, 0.05, 0.22, 0.36, 0],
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
  const rings = smoothSections(BODY_SECTIONS).map(([z, w, yb, yt, dip]) => {
    const h = yt - yb;
    const right: Array<[number, number]> = [[0.62, yb], [1, yb + h * 0.3], [0.88, yb + h * 0.68], [0.55, yt], [0.22, yt - dip]];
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

// Sidepod kanan: [z, x luar, y bawah, y atas]; undercut di bawah, menyempit ke belakang (coke-bottle)
const POD_SECTIONS: Array<[number, number, number, number]> = [
  [-0.45, 0.74, 0.3, 0.6],
  [-0.2, 0.8, 0.18, 0.63],
  [0.4, 0.77, 0.13, 0.58],
  [1.05, 0.54, 0.12, 0.45],
  [1.75, 0.27, 0.15, 0.32],
];
const POD_INNER_X = 0.14;

/** side = 1 kanan, -1 kiri. UV dipetakan setelah dicermin, supaya nomor tidak terbalik. */
function sidepod(side: 1 | -1): THREE.BufferGeometry {
  const rings = smoothSections(POD_SECTIONS).map(([z, xo, yb, yt]): V3[] => roundRing([
    [POD_INNER_X, yb, z],
    [xo - 0.13, yb, z],
    [xo, yb + (yt - yb) * 0.55, z],
    [xo - 0.025, yt - 0.045, z],
    [xo - 0.13, yt, z],
    [POD_INNER_X, yt, z],
  ], 0.12));
  const inletStart = (rings.length - 1) * rings[0].length * 2;
  const geo = side > 0 ? loft(rings) : mirrored(loft(rings));
  return paintUv(geo, (t) => (t >= inletStart && t < inletStart + rings[0].length ? 'dark' : null));
}

function helmet(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.17, 18, 12).translate(0, 0.73, -0.05).toNonIndexed();
  return paintUv(geo, (_, c) => (c.z < -0.14 && Math.abs(c.y - 0.75) < 0.06 ? 'accent' : 'white'));
}

/** Semua bagian berlivery (satu material, satu draw call). */
function bodyGeometry(): THREE.BufferGeometry {
  const parts = [
    bodyLoft(),
    sidepod(1),
    sidepod(-1),
    helmet(),
    // Sirip hiu di punggung engine cover
    paintUv(slab((sx, sy, sz) => [sx ? 0.014 : -0.014, sz ? 0.42 + sy * 0.3 : 0.8 + sy * 0.18, sz ? 1.95 : 0.55])),
    // Flap sayap depan (warna aksen) & endplate
    ...bothSides(paintUv(wing(0.16, 1.02, -2.56, -2.4, 0.19, 0.165, 0.07), 'accent')),
    ...bothSides(paintUv(wing(0.16, 1.02, -2.4, -2.26, 0.16, 0.245, 0.085), 'accent')),
    ...bothSides(paintUv(slab((sx, sy, sz) => [sx ? 1.075 : 1.03, sy ? (sz ? 0.38 : 0.24) : 0.09, sz ? -2.12 : -2.76]), 'primary')),
    // Endplate sayap belakang
    ...bothSides(paintUv(slab((sx, sy, sz) => [sx ? 0.79 : 0.745, sy ? 1.14 : 0.62, sz ? 2.72 : lerp(2.36, 2.14, sy)]), 'primary')),
    // Spion & T-cam
    ...bothSides(paintUv(box(0.46, 0.68, 0.66, 0.77, -0.66, -0.54), 'primary')),
    paintUv(box(-0.15, 0.15, 0.975, 1.02, 0.44, 0.52), 'accent'),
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
    // Sayap depan: bidang utama menyapu + pilar hidung
    tint(wing(0, 1.04, -2.83, -2.62, 0.34, 0.1, 0.02, 0.035), CARBON),
    tint(box(0.04, 0.07, 0.13, 0.25, -2.66, -2.48), CARBON),
    // Kaki halo belakang & tangkai + kaca spion
    arm([0.34, 0.83, 0.12], [0.3, 0.62, 0.2]),
    arm([0.3, 0.6, -0.6], [0.5, 0.68, -0.6]),
    tint(box(0.485, 0.655, 0.68, 0.75, -0.545, -0.53), 0x7dd3fc),
  ];
  const halo = new THREE.TorusGeometry(0.36, 0.036, 5, 14, Math.PI)
    .rotateX(-Math.PI / 2)
    .scale(1, 1, 1.35)
    .translate(0, 0.85, 0.08);
  return mergeGeometries([
    ...right,
    ...right.map(mirrored),
    tint(halo, 0x1b2230),
    tint(slab((sx, sy, sz) => [sx ? 0.028 : -0.028, sy ? lerp(0.66, 0.87, sz) : lerp(0.6, 0.82, sz), sz ? -0.37 : -0.64]), 0x1b2230),
    // Sayap belakang: bidang utama, beam wing, pylon, diffuser, lampu
    tint(wing(-0.75, 0.75, 2.18, 2.18, 0.33, 0.9, 0.07, 0.045), CARBON),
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
    // Celah antar elemen sayap depan
    tint(wing(0.2, 1.0, -2.66, -2.5, 0.05, 0.142, 0.01, 0.01), 0x05070b),
    // Bargeboard bertingkat di depan sidepod dan pagar lantai
    ...[0, 1, 2, 3].map((k) => tint(slab((sx, sy, sz) => [0.5 + k * 0.07 + sx * 0.012 + sz * 0.05, sy ? 0.36 - k * 0.04 : 0.12, (sz ? -0.52 : -0.82) + k * 0.03]), CARBON)),
    ...[0, 1, 2].map((k) => tint(slab((sx, sy, sz) => [0.7 + sx * 0.012 + k * 0.04, sy ? 0.19 : 0.11, (sz ? 0.02 : -0.24) + k * 0.26]), ARM_GREY)),
    // Tepi lantai yang melengkung
    tint(slab((sx, sy, sz) => [sx ? (sz ? 0.7 : 0.88) : (sz ? 0.62 : 0.8), 0.12 + sx * 0.035 + sy * 0.012, sz ? 1.15 : -0.1]), CARBON),
    // Kisi-kisi panas di atas sidepod
    ...[0, 1, 2, 3, 4].map((k) => tint(box(0.36, 0.56 - k * 0.025, 0.615 - k * 0.022, 0.628 - k * 0.022, 0.08 + k * 0.11, 0.115 + k * 0.11), 0x05070b)),
    // Saluran rem dan cakram karbon di roda
    tint(box(0.72, 0.84, 0.27, 0.52, FRONT_AXLE_Z - 0.2, FRONT_AXLE_Z - 0.1), CARBON),
    tint(box(0.7, 0.82, 0.25, 0.54, REAR_AXLE_Z - 0.22, REAR_AXLE_Z - 0.1), CARBON),
    tint(new THREE.CylinderGeometry(0.17, 0.17, 0.03, 16).rotateZ(Math.PI / 2).translate(0.8, 0.38, FRONT_AXLE_Z), 0x4b4038),
    // Batang kemudi dan sayap kecil di halo
    arm([0.16, 0.34, FRONT_AXLE_Z - 0.16], [0.86, 0.36, FRONT_AXLE_Z - 0.16]),
    tint(wing(0.3, 0.4, 0.0, 0.03, 0.09, 0.9, 0.03, 0.01), CARBON),
    // Sirip diffuser dan celah endplate belakang
    ...[0.14, 0.28, 0.42].map((x) => tint(slab((sx, sy, sz) => [x + sx * 0.012, sz ? 0.2 + sy * 0.06 : 0.07 + sy * 0.03, sz ? 2.5 : 2.05]), CARBON)),
    ...[0, 1, 2].map((k) => tint(box(0.791, 0.794, 0.96 + k * 0.05, 0.975 + k * 0.05, 2.3, 2.6), 0x05070b)),
    // Baut dan dudukan spion
    arm([0.33, 0.6, -0.5], [0.52, 0.68, -0.58]),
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
    tint(box(-0.13, 0.13, 0.8, 0.808, 0.285, 0.3), METAL),
    tint(slab((sx, sy, sz) => [sx ? 0.2 : -0.2, sy ? 0.78 : 0.62, sz ? 0.24 : 0.16]), 0x1f2733),
    // Setir dan dua tangan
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
    parts.push(tint(dish.translate(s * (h - 0.055), 0, 0), 0x2b3340));
    for (let k = 0; k < SPOKES; k++) {
      const spoke = new THREE.PlaneGeometry(0.026, 0.23).translate(0, 0.135, 0).rotateY((s * Math.PI) / 2);
      parts.push(tint(spoke.rotateX((k / SPOKES) * Math.PI * 2).translate(s * (h - 0.04), 0, 0), 0x8b95a5));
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
      new THREE.RingGeometry(0.288, 0.32, WHEEL_SEGMENTS)
        .rotateY((s * Math.PI) / 2)
        .translate(s * (width / 2 + 0.004), 0, 0)
    )
  );
}

/** Flap DRS dalam koordinat engsel (tepi depan bawah); 0 rad = tertutup (miring). */
const DRS_HINGE: V3 = [0, 0.985, 2.48];
function drsGeometry(): THREE.BufferGeometry {
  return paintUv(wing(-0.745, 0.745, 0, 0, 0.17, 0, 0.13), 'accent');
}

/** Geometri murni (tanpa DOM) supaya bisa diuji di node. */
export function buildCarGeometries() {
  return {
    body: bodyGeometry(),
    detail: detailGeometry(),
    fine: fineGeometry(),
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
  disposables: Disposables
): THREE.Group {
  const assets = carAssets(disposables);
  const car = new THREE.Group();

  const liveryCanvas = document.createElement('canvas');
  liveryCanvas.width = liveryCanvas.height = ATLAS;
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
  fine.castShadow = false;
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
