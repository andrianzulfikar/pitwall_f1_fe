import * as THREE from 'three';
import { Advice, adviceFor } from './DriveGuide';

/** Jarak antar panah dan jarak pandang panduan (m dunia). */
const SPACING_M = 6.5;
const NEAREST_M = 5;
const ARROW_COUNT = 24;
const ARROW_Y = 0.07;
const COLORS: Record<Advice, THREE.Color> = {
  gas: new THREE.Color(0x22e07a),
  lift: new THREE.Color(0xffc21a),
  brake: new THREE.Color(0xff3325),
};

/** Chevron datar di bidang XZ, menunjuk ke -z; memanjang karena dilihat hampir sejajar aspal. */
function chevronGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape([
    [0, 2.2], [1.05, -0.6], [1.05, -2.2], [0, 0.5], [-1.05, -2.2], [-1.05, -0.6],
  ].map(([x, y]) => new THREE.Vector2(x, y)));
  return new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2);
}

/** Panah di racing line: hijau = gas, kuning = lepas gas, merah = rem, dihitung dari kecepatan mobil sekarang. */
export class GuideArrows {
  public readonly mesh: THREE.InstancedMesh;
  /** Matriks semua panah satu lap; panah diam di aspal, yang digambar hanya yang di depan mobil. */
  private matrices = new Float32Array(0);
  private total = 0;

  constructor() {
    const mat = new THREE.MeshBasicMaterial({
      transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
      polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -8,
    });
    this.mesh = new THREE.InstancedMesh(chevronGeometry(), mat, ARROW_COUNT);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    for (let i = 0; i < ARROW_COUNT; i++) this.mesh.setColorAt(i, COLORS.gas);
  }

  /** Susun ulang untuk sirkuit baru. `laneAt` = racing line (m, positif = kanan). */
  public setTrack(curve: THREE.Curve<THREE.Vector3>, laneAt: (t: number) => number): void {
    this.total = Math.round(curve.getLength() / SPACING_M);
    const points = Array.from({ length: this.total }, (_, i) => {
      const t = i / this.total;
      const p = curve.getPointAt(t);
      const d = curve.getTangentAt(t);
      const len = Math.hypot(d.x, d.z) || 1;
      const lane = laneAt(t);
      return new THREE.Vector3(p.x - (d.z / len) * lane, Math.max(0.2, p.y) + ARROW_Y, p.z + (d.x / len) * lane);
    });
    this.matrices = new Float32Array(this.total * 16);
    const m = new THREE.Matrix4();
    const up = new THREE.Vector3(0, 1, 0);
    points.forEach((p, i) => {
      // Matrix4.lookAt: sumbu -z mengarah ke titik berikutnya
      m.lookAt(p, points[(i + 1) % this.total], up).setPosition(p).toArray(this.matrices, i * 16);
    });
  }

  public update(t: number, speedMs: number, safeAt: (t: number) => number): void {
    const first = Math.ceil(t * this.total + NEAREST_M / SPACING_M);
    const target = this.mesh.instanceMatrix.array;
    for (let i = 0; i < ARROW_COUNT; i++) {
      const slot = (first + i) % this.total;
      for (let k = 0; k < 16; k++) target[i * 16 + k] = this.matrices[slot * 16 + k];
      this.mesh.setColorAt(i, COLORS[adviceFor(speedMs, safeAt(slot / this.total))]);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}
