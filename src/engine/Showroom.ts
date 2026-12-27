import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { F1_TEAMS } from '../core/teams';
import { createF1Car, liveryFor } from './CarModel';
import { surfaceUniforms } from './Surface';

/** Garasi pit malam di belakang menu utama: mobil kita dipajang, semuanya prosedural. */

// Ukuran ruang (m). Pintu gulung di dinding belakang menghadap pit lane.
const BACK_Z = -7;
const FRONT_Z = 12;
const HALF_W = 9.5;
const WALL_H = 6;
const DOOR_HALF = 4.3;
const DOOR_H = 2.75;
/** Hidung mobil (-z lokal) mengarah ke kiri bawah layar. */
const CAR_YAW = 2.3;

const CAM_DIST = 9.2;
const CAM_HEIGHT = 2.2;
const LOOK_Y = 0.6;
const MIN_FOV = 28;
const SWAY_RAD = THREE.MathUtils.degToRad(12);
const SWAY_PERIOD_S = 24;
const PANEL_MAX = 0.6;
const PANEL_EASE = 6;
/** Letak mobil di layar tanpa panel: mendatar di kanan menu, tegak di atas tombol dan dilihat lebih dari samping. */
const WIDE_VIEW = { x: 0.67, y: 0.45, halfTan: 0.6, yaw: 0 };
const TALL_VIEW = { x: 0.5, y: 0.3, halfTan: 0.36, yaw: 0.5 };
/** Lebar bebas di bawah ini membuat mobil ikut dikecilkan. */
const FULL_SIZE_FREE = 0.55;
/** Lantai tembus sebagian: mobil cermin di bawahnya jadi pantulan. */
const FLOOR_OPACITY = 0.84;

type Disposables = Array<{ dispose: () => void }>;

function canvasTexture(w: number, h: number, paint: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  paint(canvas.getContext('2d')!);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Beri warna per vertex supaya banyak benda jadi satu draw call. */
function colored(geo: THREE.BufferGeometry, color: number): THREE.BufferGeometry {
  const c = new THREE.Color(color);
  const colors = new Float32Array(geo.attributes.position.count * 3);
  for (let i = 0; i < colors.length; i += 3) c.toArray(colors, i);
  return geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

const block = (color: number, w: number, h: number, d: number, x: number, y: number, z: number) =>
  colored(new THREE.BoxGeometry(w, h, d).translate(x, y, z), color);

/** Dinding, rak ban, dan lemari perkakas (kena cahaya). */
function litParts(): THREE.BufferGeometry[] {
  const WALL = 0x1b2333;
  const STEEL = 0x6b7688;
  const side = (HALF_W - DOOR_HALF);
  const depth = FRONT_Z - BACK_Z;
  const parts = [
    ...[-1, 1].flatMap((s) => [
      block(WALL, side, WALL_H, 0.2, s * (DOOR_HALF + side / 2), WALL_H / 2, BACK_Z - 0.1),
      block(0x121826, 0.2, WALL_H, depth, s * (HALF_W + 0.1), WALL_H / 2, BACK_Z + depth / 2),
      // Rusuk dinding samping
      ...[-5, -2, 1].map((z) => block(0x222c40, 0.12, WALL_H, 0.25, s * (HALF_W - 0.06), WALL_H / 2, z)),
    ]),
    block(WALL, DOOR_HALF * 2, WALL_H - DOOR_H, 0.2, 0, (WALL_H + DOOR_H) / 2, BACK_Z - 0.1),
    // Gulungan pintu di atas bukaan
    colored(new THREE.CylinderGeometry(0.2, 0.2, DOOR_HALF * 2, 12).rotateZ(Math.PI / 2).translate(0, DOOR_H + 0.2, BACK_Z + 0.1), 0x3a4558),
    // Rak ban di kanan: tiang dan papan
    ...[5, 8.6].map((x) => block(STEEL, 0.08, 2.5, 0.7, x, 1.25, BACK_Z + 0.5)),
    ...[0.12, 0.98, 1.84].map((y) => block(STEEL, 3.68, 0.06, 0.7, 6.8, y, BACK_Z + 0.5)),
  ];
  // Lemari perkakas di kiri, dengan garis laci
  for (let i = 0; i < 3; i++) {
    const x = -5.45 - i * 1.3;
    parts.push(block(i === 1 ? 0x2c3a55 : 0x7a1c24, 1.2, 1.15, 0.7, x, 0.6, BACK_Z + 0.55));
    for (let k = 0; k < 4; k++) parts.push(block(0xaab4c4, 1.05, 0.035, 0.03, x, 0.3 + k * 0.24, BACK_Z + 0.92));
    parts.push(block(0x1c2434, 1.2, 0.7, 0.4, x, 2.1, BACK_Z + 0.2));
  }
  return parts;
}

// Garis neon merah di tepi pintu & lampu putih di atasnya: [w, h, x, y, warna]
const STRIPS: Array<[number, number, number, number, number]> = [
  [0.07, DOOR_H, -DOOR_HALF - 0.06, DOOR_H / 2, 0xff2a3c],
  [0.07, DOOR_H, DOOR_HALF + 0.06, DOOR_H / 2, 0xff2a3c],
  [DOOR_HALF * 2 + 0.2, 0.06, 0, DOOR_H + 0.45, 0xff2a3c],
  [7, 0.1, 0, 3.6, 0xe8f4ff],
];

/** Benda menyala sendiri: lampu dan pit lane di luar (terang apa pun cahayanya). */
function glowingParts(): THREE.BufferGeometry[] {
  return [
    ...STRIPS.map(([w, h, x, y, color]) => block(color, w, h, 0.05, x, y, BACK_Z + 0.04)),
    // Aspal pit lane, garis, tembok beton, pagar, lalu tribun
    colored(new THREE.PlaneGeometry(40, 8).rotateX(-Math.PI / 2).translate(0, -0.01, BACK_Z - 4), 0x59616f),
    colored(new THREE.PlaneGeometry(40, 0.18).rotateX(-Math.PI / 2).translate(0, 0, BACK_Z - 1.4), 0xe8edf5),
    colored(new THREE.PlaneGeometry(40, 0.14).rotateX(-Math.PI / 2).translate(0, 0, BACK_Z - 3.6), 0xf2c230),
    block(0xaab1bc, 40, 0.75, 0.4, 0, 0.37, BACK_Z - 5),
    block(0xd9202e, 40, 0.14, 0.42, 0, 0.82, BACK_Z - 5),
    ...Array.from({ length: 21 }, (_, i) => block(0x3b4352, 0.07, 0.8, 0.07, i * 1.6 - 16, 1.25, BACK_Z - 5)),
    block(0x78828f, 40, 0.04, 0.04, 0, 1.6, BACK_Z - 5),
    colored(new THREE.PlaneGeometry(44, 8).translate(0, 3, BACK_Z - 10.6), 0x232c3f),
    block(0xcfd8e6, 40, 0.1, 0.1, 0, 3.75, BACK_Z - 7),
  ];
}

/** Pendar aditif murah: bidang bergradasi di atas tiap lampu. */
function glowParts(): THREE.BufferGeometry[] {
  return STRIPS.map(([w, h, x, y, color]) => {
    const upright = h > w;
    const geo = new THREE.PlaneGeometry(upright ? h : w * 1.04, upright ? 0.8 : 0.7);
    if (upright) geo.rotateZ(Math.PI / 2);
    return colored(geo.translate(x, y, BACK_Z + 0.09), color);
  });
}

/** Lantai gelap mengilap: garis kuning menuju pintu, pantulan lampu, dan bayangan di bawah mobil. */
function paintFloor(ctx: CanvasRenderingContext2D, size: number): void {
  const px = (x: number) => ((x + HALF_W) / (HALF_W * 2)) * size;
  const py = (z: number) => ((z - BACK_Z) / (FRONT_Z - BACK_Z)) * size;
  const base = ctx.createLinearGradient(0, 0, 0, size);
  base.addColorStop(0, '#34435c');
  base.addColorStop(0.3, '#172133');
  base.addColorStop(1, '#0a0f19');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);

  const streak = (x: number, halfW: number, zEnd: number, color: string) => {
    const g = ctx.createLinearGradient(0, 0, 0, py(zEnd));
    g.addColorStop(0, `rgba(${color},0.5)`);
    g.addColorStop(1, `rgba(${color},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(px(x - halfW), 0, px(halfW) - px(-halfW), py(zEnd));
  };
  for (const s of [-1, 1]) streak(s * DOOR_HALF, 0.18, 2, '255,42,60');
  streak(-1.4, 0.5, 0, '210,230,255');
  streak(2.2, 0.25, -1, '210,230,255');

  ctx.strokeStyle = '#d9a514';
  ctx.lineWidth = size * 0.006;
  for (const [x0, x1] of [[-DOOR_HALF + 0.35, -5], [DOOR_HALF - 0.35, 5]]) {
    ctx.beginPath();
    ctx.moveTo(px(x0), py(BACK_Z));
    ctx.lineTo(px(x1), py(FRONT_Z));
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(px(-DOOR_HALF + 0.4), py(-4.2));
  ctx.lineTo(px(DOOR_HALF - 0.4), py(-4.2));
  ctx.stroke();

  ctx.save();
  ctx.translate(px(0), py(0));
  ctx.scale(size / (HALF_W * 2), size / (FRONT_Z - BACK_Z));
  // Sorot lampu di lantai memisahkan siluet mobil gelap dari latar
  const pool = ctx.createRadialGradient(0, 0, 0, 0, 0, 5);
  pool.addColorStop(0, 'rgba(120,150,205,0.42)');
  pool.addColorStop(1, 'rgba(120,150,205,0)');
  ctx.fillStyle = pool;
  ctx.fillRect(-5, -5, 10, 10);
  // Elips gelap kabur, searah badan mobil
  ctx.rotate(-CAR_YAW);
  ctx.scale(1.9, 3.4);
  const shade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  shade.addColorStop(0, 'rgba(0,0,0,0.8)');
  shade.addColorStop(0.6, 'rgba(0,0,0,0.55)');
  shade.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = shade;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

/** Kursi tribun acak (merah/abu/putih), sama di setiap kunjungan. */
function seats(disposables: Disposables): THREE.InstancedMesh {
  const COLS = 90;
  const ROWS = 9;
  const geo = new THREE.BoxGeometry(0.24, 0.17, 0.1);
  const mat = new THREE.MeshBasicMaterial();
  const mesh = new THREE.InstancedMesh(geo, mat, COLS * ROWS);
  const palette = [0xc8323c, 0xc8323c, 0x7d8694, 0xd8dde6, 0x39445a];
  const m = new THREE.Matrix4();
  const c = new THREE.Color();
  let seed = 7;
  for (let i = 0; i < COLS * ROWS; i++) {
    const row = Math.floor(i / COLS);
    mesh.setMatrixAt(i, m.makeTranslation((i % COLS) * 0.34 - COLS * 0.17, 1.15 + row * 0.27, BACK_Z - 6.6 - row * 0.4));
    seed = (seed * 16807) % 2147483647;
    mesh.setColorAt(i, c.setHex(palette[seed % palette.length]));
  }
  disposables.push(geo, mat, mesh);
  return mesh;
}

/** Ban F1 di rak dan tumpukan di lantai: ban + tutup velg, dua draw call. */
function tyres(disposables: Disposables): THREE.InstancedMesh[] {
  const m = new THREE.Matrix4();
  const spots: THREE.Matrix4[] = [];
  // Berdiri di rak, sisi velg menghadap depan
  for (const y of [0.54, 1.4, 2.26]) for (let i = 0; i < 4; i++) spots.push(m.makeRotationX(Math.PI / 2).setPosition(5.5 + i * 0.86, y, BACK_Z + 0.55).clone());
  // Rebah bertumpuk di lantai
  for (const [x, z, n] of [[6.4, -3.4, 4], [7.4, -2.5, 3], [-7.6, -3, 2]]) {
    for (let i = 0; i < n; i++) spots.push(m.identity().setPosition(x, 0.18 + i * 0.35, z).clone());
  }
  const profile = [[0.22, -0.17], [0.34, -0.17], [0.39, -0.11], [0.39, 0.11], [0.34, 0.17], [0.22, 0.17]].map(([r, y]) => new THREE.Vector2(r, y));
  const parts: Array<[THREE.BufferGeometry, number]> = [
    [new THREE.LatheGeometry(profile, 18), 0x232833],
    [new THREE.CylinderGeometry(0.23, 0.23, 0.3, 18), 0x59657a],
  ];
  return parts.map(([geo, color]) => {
    const mat = new THREE.MeshPhongMaterial({ color, shininess: 25, specular: 0x222222 });
    const mesh = new THREE.InstancedMesh(geo, mat, spots.length);
    spots.forEach((spot, i) => mesh.setMatrixAt(i, spot));
    disposables.push(geo, mat, mesh);
    return mesh;
  });
}

export class Showroom {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(32, 16 / 9, 0.5, 80);
  private readonly disposables: Disposables = [];
  /** Sumber daya mobil yang sedang dipajang; array baru tiap mobil (kunci cache aset CarModel). */
  private carDisposables: Disposables = [];
  private car: THREE.Group | null = null;
  private mirror: THREE.Object3D | null = null;
  private carKey = '';
  private width = 16;
  private height = 9;
  private panel = 0;
  private panelTarget = 0;
  private time = 0;
  private readonly still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  private readonly savedSky = new THREE.Color();

  constructor() {
    this.scene.background = new THREE.Color(0x070a12);
    const keep = <T extends { dispose: () => void }>(item: T): T => {
      this.disposables.push(item);
      return item;
    };
    const add = (parts: THREE.BufferGeometry[], mat: THREE.Material) => {
      const mesh = new THREE.Mesh(keep(mergeGeometries(parts)), keep(mat));
      parts.forEach((p) => p.dispose());
      this.scene.add(mesh);
      return mesh;
    };
    add(litParts(), new THREE.MeshLambertMaterial({ vertexColors: true }));
    add(glowingParts(), new THREE.MeshBasicMaterial({ vertexColors: true }));
    const glow = keep(canvasTexture(4, 64, (ctx) => {
      const g = ctx.createLinearGradient(0, 0, 0, 64);
      g.addColorStop(0, '#000');
      g.addColorStop(0.5, '#666');
      g.addColorStop(1, '#000');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 4, 64);
    }));
    add(glowParts(), new THREE.MeshBasicMaterial({ map: glow, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));

    const floorTex = keep(canvasTexture(1024, 1024, (ctx) => paintFloor(ctx, 1024)));
    const floor = new THREE.Mesh(
      keep(new THREE.PlaneGeometry(HALF_W * 2, FRONT_Z - BACK_Z).rotateX(-Math.PI / 2).translate(0, 0, (BACK_Z + FRONT_Z) / 2)),
      keep(new THREE.MeshBasicMaterial({ map: floorTex, transparent: true, opacity: FLOOR_OPACITY }))
    );
    // Digambar sebelum bayangan mobil dan pendar
    floor.renderOrder = -1;
    this.scene.add(floor, seats(this.disposables), ...tyres(this.disposables));

    const key = new THREE.DirectionalLight(0xfff4e6, 2.7);
    key.position.set(2, 6, 7);
    // Cahaya tepi dari pintu supaya siluet mobil gelap tetap terbaca
    const rim = new THREE.DirectionalLight(0x9cc4ff, 2.6);
    rim.position.set(-6, 4, -5);
    this.scene.add(new THREE.HemisphereLight(0xb9cbee, 0x1a1c26, 1.1), key, rim);
    this.place();
  }

  setCar(driverId: number, carNumber: number, tyreColor: number): void {
    const key = `${driverId}|${carNumber}|${tyreColor}`;
    if (key === this.carKey) return;
    this.removeCar();
    this.carKey = key;
    const team = F1_TEAMS[Math.floor((driverId - 1) / 2)];
    const car = createF1Car(liveryFor(driverId - 1, team.color, team.roofColor), carNumber, tyreColor, this.carDisposables, 1024);
    // userData berisi objek three.js yang tidak boleh ikut diserialisasi clone()
    car.userData = {};
    car.rotation.y = CAR_YAW;
    const mirror = car.clone();
    mirror.remove(mirror.children[0]); // bayangan tidak ikut dipantulkan
    mirror.scale.y = -1;
    this.car = car;
    this.mirror = mirror;
    this.scene.add(car, mirror);
  }

  setPanel(frac: number): void {
    this.panelTarget = THREE.MathUtils.clamp(frac, 0, PANEL_MAX);
  }

  resize(w: number, h: number): void {
    this.width = Math.max(1, w);
    this.height = Math.max(1, h);
    this.camera.aspect = this.width / this.height;
    this.camera.fov = Math.max(MIN_FOV, THREE.MathUtils.radToDeg(2 * Math.atan(this.view.halfTan / this.camera.aspect)));
    this.place();
  }

  update(dt: number): void {
    if (this.still) this.panel = this.panelTarget;
    else {
      this.time += dt;
      this.panel += (this.panelTarget - this.panel) * Math.min(1, dt * PANEL_EASE);
    }
    this.place();
  }

  /** Sudut pandang mendatar tetap, supaya mobil tidak terpotong di layar yang lebih sempit. */
  private get view() {
    return this.height > this.width ? TALL_VIEW : WIDE_VIEW;
  }

  private place(): void {
    const yaw = this.view.yaw + Math.sin((this.time / SWAY_PERIOD_S) * Math.PI * 2) * SWAY_RAD;
    this.camera.position.set(Math.sin(yaw) * CAM_DIST, CAM_HEIGHT, Math.cos(yaw) * CAM_DIST);
    this.camera.lookAt(0, LOOK_Y, 0);
    const free = 1 - this.panel;
    const x = Math.max(this.view.x, this.panel + free * 0.5);
    this.camera.zoom = Math.min(1, free / FULL_SIZE_FREE);
    this.camera.setViewOffset(this.width, this.height, this.width * (0.5 - x), this.height * (0.5 - this.view.y), this.width, this.height);
  }

  render(renderer: THREE.WebGLRenderer): void {
    // Cat mobil membaca cuaca balapan lewat uniform bersama: samakan selama garasi, lalu kembalikan
    const u = surfaceUniforms;
    const detail = u.uDetail.value;
    const keyLight = u.uKey.value;
    const env = u.uEnvOn.value;
    this.savedSky.copy(u.uSky.value);
    u.uDetail.value = 1;
    u.uKey.value = 1;
    u.uEnvOn.value = 0;
    u.uSky.value.setHex(0x7f9ccc);
    renderer.render(this.scene, this.camera);
    u.uDetail.value = detail;
    u.uKey.value = keyLight;
    u.uEnvOn.value = env;
    u.uSky.value.copy(this.savedSky);
  }

  private removeCar(): void {
    if (this.car) this.scene.remove(this.car, this.mirror!);
    for (const item of this.carDisposables) item.dispose();
    this.carDisposables = [];
    this.car = this.mirror = null;
    this.carKey = '';
  }

  dispose(): void {
    this.removeCar();
    for (const item of this.disposables) item.dispose();
  }
}
