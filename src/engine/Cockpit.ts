import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { arm, bothSides, box, lerp, mirrored, paintUv, slab, tint, V3 } from './CarModel';
import { MAX_RPM } from './CarPhysics';

/** Mata pembalap dalam koordinat mobil (hidung di -z) dan tunduknya pandangan (rad). */
export const COCKPIT_EYE: V3 = [0, 0.86, 0.15];
export const COCKPIT_PITCH_RAD = -0.075;
/** Kamera di atas airbox, melihat ke bawah lewat helm dan halo. */
export const HELMET_EYE: V3 = [0, 1.4, 0.56];
export const HELMET_PITCH_RAD = -0.17;
/** Kaca spion kanan: x dalam, x luar, y bawah, y atas, z. Yang kiri dicermin.
 * Untuk kamera helm letaknya di spion bodi (CarModel), tetapi lebih besar supaya mobil di belakang terbaca di HP. */
export const HELMET_MIRROR = { x0: 0.49, x1: 0.75, y0: 0.81, y1: 0.945, z: -0.53 };
export const COCKPIT_MIRROR = { x0: 0.375, x1: 0.585, y0: 0.755, y1: 0.835, z: -0.6 };

const CARBON = 0x1c222d;
const TRIM = 0x3a4454;
const GLOVE = 0xd8dee8;
const GRIP = 0x8a4b22;
const WHEEL_POS: V3 = [0, 0.625, -0.36];
const WHEEL_TILT_RAD = -0.3;
/** Putaran roda kemudi saat setir penuh; lebih kecil dari aslinya supaya tangan tidak menutupi jalan. */
const WHEEL_LOCK_RAD = 0.7;

const SCREEN_W = 320;
const SCREEN_H = 200;
const LED_COUNT = 15;
const LED_START_RPM = 8500;

const mirrorHousing = (m: typeof HELMET_MIRROR) => box(m.x0 - 0.012, m.x1 + 0.012, m.y0 - 0.012, m.y1 + 0.012, m.z - 0.07, m.z);

/** Bagian berwarna tim (memakai material livery mobil itu sendiri, jadi ikut warna dan kerusakan). */
function shellGeometry(): THREE.BufferGeometry {
  return mergeGeometries([
    // Hidung: menyempit dan menurun ke depan
    paintUv(slab((sx, sy, sz) => {
      const w = lerp(0.07, 0.31, sz);
      return [sx ? w : -w, sy ? lerp(0.36, 0.69, sz) : lerp(0.24, 0.4, sz), lerp(-2.75, -0.72, sz)];
    })),
    // Bibir kokpit dan punggung sidepod, miring ke luar
    ...bothSides(paintUv(slab((sx, sy, sz) => [sx ? 0.43 : 0.33, sy ? lerp(0.7, 0.755, sz) : 0.45, sz ? 0.5 : -0.75]), 'primary')),
    ...bothSides(paintUv(slab((sx, sy, sz) => [sx ? lerp(0.62, 0.8, sz) : 0.42, sy ? (sx ? 0.55 : lerp(0.67, 0.72, sz)) : 0.3, sz ? 0.5 : -0.7]), 'primary')),
    // Rumah kaca spion
    ...bothSides(paintUv(mirrorHousing(COCKPIT_MIRROR), 'dark')),
  ]);
}

/** Bagian gelap yang diam: dinding dalam, dasbor, halo, tangkai spion. */
function frameGeometry(): THREE.BufferGeometry {
  const halo = new THREE.TorusGeometry(0.4, 0.035, 6, 18, Math.PI).rotateX(-Math.PI / 2).scale(1, 1, 1.5).translate(0, 1.16, 0.05);
  return mergeGeometries([
    ...bothSides(tint(slab((sx, sy, sz) => [sx ? 0.335 : 0.3, sy ? lerp(0.69, 0.75, sz) : 0.3, sz ? 0.5 : -0.72]), CARBON)),
    tint(slab((sx, sy, sz) => [(sx ? 1 : -1) * 0.31, sy ? lerp(0.7, 0.66, sz) : 0.4, sz ? -0.52 : -0.74]), CARBON),
    tint(halo, TRIM),
    tint(slab((sx, sy, sz) => [(sx ? 1 : -1) * 0.014, sy ? 1.17 : 0.68, (sy ? -0.52 : -0.8) + sz * 0.07]), TRIM),
    ...bothSides(arm([0.36, 0.68, -0.64], [COCKPIT_MIRROR.x0 + 0.03, COCKPIT_MIRROR.y0, COCKPIT_MIRROR.z - 0.03])),
  ]);
}

const cylinder = (r: number, depth: number, x: number, y: number, z: number, color: number) =>
  tint(new THREE.CylinderGeometry(r, r, depth, 12).rotateX(Math.PI / 2).translate(x, y, z), color);

/** Roda kemudi + sarung tangan, pusat putar di (0,0,0), menghadap +z. */
function wheelGeometry(): THREE.BufferGeometry {
  const plate = new THREE.Shape();
  plate.moveTo(-0.13, 0.105);
  plate.lineTo(0.13, 0.105);
  plate.quadraticCurveTo(0.165, 0.1, 0.165, 0.06);
  plate.lineTo(0.145, -0.06);
  plate.quadraticCurveTo(0.12, -0.125, 0.07, -0.13);
  plate.lineTo(-0.07, -0.13);
  plate.quadraticCurveTo(-0.12, -0.125, -0.145, -0.06);
  plate.lineTo(-0.165, 0.06);
  plate.quadraticCurveTo(-0.165, 0.1, -0.13, 0.105);
  const face = 0.012;
  const right = [
    // Pegangan, sarung tangan yang menggenggam, ibu jari, manset
    tint(new THREE.CapsuleGeometry(0.021, 0.16, 3, 8).rotateZ(0.1).translate(0.182, -0.005, 0), GRIP),
    tint(new THREE.SphereGeometry(0.05, 10, 8).scale(0.72, 1.05, 0.8).translate(0.197, 0.0, 0.004), GLOVE),
    ...[0.034, 0.011, -0.012, -0.034].map((y) => tint(new THREE.CapsuleGeometry(0.0115, 0.04, 2, 6).rotateZ(Math.PI / 2 + 0.1).translate(0.185, y, 0.036), GLOVE)),
    tint(new THREE.CapsuleGeometry(0.012, 0.035, 2, 6).rotateZ(0.9).translate(0.15, 0.05, 0.026), GLOVE),
    tint(new THREE.CylinderGeometry(0.036, 0.046, 0.1, 10).rotateX(-0.5).rotateZ(0.35).translate(0.222, -0.082, 0.03), TRIM),
    cylinder(0.0095, 0.012, 0.128, 0.078, face, 0xef4444),
    cylinder(0.0095, 0.012, 0.128, 0.042, face, 0x3b82f6),
    cylinder(0.0095, 0.012, 0.122, 0.006, face, 0x22c55e),
    cylinder(0.0095, 0.012, 0.116, -0.03, face, 0xfacc15),
  ];
  const dials = [[-0.062, 0xfacc15], [0, 0x38bdf8], [0.062, 0x22c55e]].flatMap(([x, color]) => [
    cylinder(0.021, 0.012, x, -0.082, face, color),
    cylinder(0.014, 0.022, x, -0.082, face, CARBON),
  ]);
  return mergeGeometries([
    tint(new THREE.ExtrudeGeometry(plate, { depth: 0.02, bevelEnabled: false }).translate(0, 0, -0.012), CARBON),
    ...right,
    ...right.map(mirrored),
    ...dials,
  ]);
}

/** Geometri murni (tanpa DOM) supaya bisa diuji di node. */
export function buildCockpitGeometries() {
  const helmetMirrors = mergeGeometries(bothSides(paintUv(mirrorHousing(HELMET_MIRROR), 'primary')));
  return { shell: shellGeometry(), frame: frameGeometry(), wheel: wheelGeometry(), helmetMirrors };
}

export interface DashData {
  speedKmh: number;
  gear: string;
  rpm: number;
  ersPct: number;
}

/** Interior kokpit yang dipasang ke mobil fokus selama kamera kokpit aktif. */
export class Cockpit {
  public readonly group = new THREE.Group();
  private readonly geometries = buildCockpitGeometries();
  private readonly darkMat = new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 25, specular: 0x222222 });
  private readonly shell: THREE.Mesh;
  private readonly frame: THREE.Mesh;
  private readonly helmetMirrors: THREE.Mesh;
  private readonly wheel = new THREE.Group();
  private readonly screen: THREE.CanvasTexture;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly screenMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private shownDash = '';

  constructor() {
    this.shell = new THREE.Mesh(this.geometries.shell, this.darkMat);
    this.wheel.add(new THREE.Mesh(this.geometries.wheel, this.darkMat));
    const canvas = document.createElement('canvas');
    canvas.width = SCREEN_W;
    canvas.height = SCREEN_H;
    this.ctx = canvas.getContext('2d')!;
    this.screen = new THREE.CanvasTexture(canvas);
    this.screen.colorSpace = THREE.SRGBColorSpace;
    this.screenMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.208, 0.13),
      new THREE.MeshBasicMaterial({ map: this.screen, toneMapped: false })
    );
    this.screenMesh.position.set(0, 0.031, 0.0125);
    this.wheel.add(this.screenMesh);

    const mount = new THREE.Group();
    mount.position.set(...WHEEL_POS);
    mount.rotation.x = WHEEL_TILT_RAD;
    mount.add(this.wheel);
    this.frame = new THREE.Mesh(this.geometries.frame, this.darkMat);
    this.helmetMirrors = new THREE.Mesh(this.geometries.helmetMirrors, this.darkMat);
    this.group.add(this.shell, this.frame, this.helmetMirrors, mount);
  }

  /** `wheelOnly`: bodi mobil tetap digambar, jadi hanya roda kemudi, layarnya, dan rumah spion yang dipasang. */
  public attach(car: THREE.Group, wheelOnly: boolean): void {
    this.shell.visible = this.frame.visible = !wheelOnly;
    this.helmetMirrors.visible = wheelOnly;
    this.shell.material = this.helmetMirrors.material = car.userData.bodyMat as THREE.Material;
    car.add(this.group);
  }

  /** `steer` -1..1, positif = kanan. */
  public update(steer: number, dash: DashData): void {
    this.wheel.rotation.z = -steer * WHEEL_LOCK_RAD;
    const speed = Math.round(dash.speedKmh);
    const leds = Math.round(THREE.MathUtils.clamp((dash.rpm - LED_START_RPM) / (MAX_RPM - LED_START_RPM), 0, 1) * LED_COUNT);
    const ers = Math.round(dash.ersPct);
    const key = `${speed}|${dash.gear}|${leds}|${ers}`;
    if (key === this.shownDash) return;
    this.shownDash = key;
    this.draw(String(speed), dash.gear, leds, ers);
    this.screen.needsUpdate = true;
  }

  private draw(speed: string, gear: string, leds: number, ers: number): void {
    const { ctx } = this;
    ctx.fillStyle = '#05070b';
    ctx.fillRect(0, 0, SCREEN_W, SCREEN_H);
    for (let i = 0; i < LED_COUNT; i++) {
      ctx.fillStyle = i >= leds ? '#1c2430' : i < 5 ? '#22e07a' : i < 10 ? '#ffc21a' : '#5b8cff';
      ctx.beginPath();
      ctx.arc(20 + i * 20, 20, 8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#4ff0d0';
    ctx.font = '800 62px system-ui, sans-serif';
    ctx.fillText(speed, 76, 104, 128);
    ctx.fillStyle = '#ffb020';
    ctx.font = '900 118px system-ui, sans-serif';
    ctx.fillText(gear, 190, 112);
    ctx.fillStyle = '#8b98ab';
    ctx.font = '700 22px system-ui, sans-serif';
    ctx.fillText('KM/H', 76, 152);
    ctx.fillText('ERS', 280, 176);
    ctx.fillStyle = '#1c2430';
    ctx.fillRect(264, 50, 32, 108);
    ctx.fillStyle = '#22e07a';
    const h = (108 * ers) / 100;
    ctx.fillRect(264, 158 - h, 32, h);
  }

  public dispose(): void {
    this.group.removeFromParent();
    Object.values(this.geometries).forEach((g) => g.dispose());
    this.screenMesh.geometry.dispose();
    this.screenMesh.material.dispose();
    this.screen.dispose();
    this.darkMat.dispose();
  }
}
