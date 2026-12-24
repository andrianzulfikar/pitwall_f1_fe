import * as THREE from 'three';
import { TYRE_COLORS } from '../core/config';
import { DriverState, PIT_STOP_DURATION_SEC } from './RaceSimulation';

/**
 * Kru pit F1 (20 orang) yang mengganti 4 ban sesuai urutan pit stop modern:
 * 3 orang per roda (gunner, lepas ban, pasang ban) = 12, jack depan & belakang, 2 penahan bodi (stabiliser),
 * 2 penyetel sayap depan, dan 2 pengawas rilis di lampu lalu lintas pit. Refuelling dilarang sejak 2010.
 * Urutan: jack naik → mur dibuka → ban lama keluar → ban baru masuk → mur dikencangkan (gunner berdiri = selesai)
 * → jack turun → lampu hijau. Lampu tetap merah selama mobil ditahan untuk lalu lintas pit lane.
 */

const ramp = (p: number, a: number, b: number): number => Math.max(0, Math.min(1, (p - a) / (b - a)));

/** Fase pit stop 0..1 dari sisa waktu servis di box (>=1 selama mobil ditahan). */
export function pitStopPhase(pitTimer: number): number {
  return ramp(1 - pitTimer / PIT_STOP_DURATION_SEC, 0, 1);
}

export interface PitCrewFrame {
  /** Porsi angkat jack 0..1. */
  lift: number;
  /** Ban lama ditarik keluar dari hub 0..1. */
  oldTyreOut: number;
  /** Ban baru dipasang ke hub 0..1. */
  newTyreIn: number;
  /** Roda terpasang di mobil (false selama ban dilepas sampai ban baru terpasang). */
  wheelOnCar: boolean;
  /** Mobil sudah memakai warna kompon baru. */
  newCompoundShown: boolean;
  /** Wheel gun berputar (membuka / mengencangkan mur). */
  gunActive: boolean;
  /** Gunner berdiri = tanda roda selesai. */
  cornerDone: boolean;
  /** Jack depan sudah turun & bergeser ke samping agar mobil bisa keluar. */
  frontJackClear: number;
}

/** Garis waktu pit stop (fase 0..1). Murni, tanpa Three.js, supaya bisa dites. */
export function pitCrewFrame(phase: number): PitCrewFrame {
  const lift = ramp(phase, 0, 0.08) * (1 - ramp(phase, 0.84, 0.92));
  const oldTyreOut = ramp(phase, 0.14, 0.34);
  const newTyreIn = ramp(phase, 0.36, 0.58);
  return {
    lift,
    oldTyreOut,
    newTyreIn,
    wheelOnCar: phase < 0.14 || phase >= 0.58,
    newCompoundShown: phase >= 0.36,
    gunActive: (phase >= 0.08 && phase < 0.14) || (phase >= 0.58 && phase < 0.76),
    cornerDone: phase >= 0.78,
    frontJackClear: ramp(phase, 0.92, 1),
  };
}

/** Tinggi angkat jack maksimum (m). */
const JACK_LIFT_M = 0.18;
const CREW_COUNT = 20;
/** Kru muncul saat mobil tinggal sedikit lagi tiba di box, dan bubar setelah mobil menjauh. */
const CREW_APPEAR_BEFORE_T = 0.12;
const CREW_LEAVE_AFTER_T = 0.1;
const STAND_HEIGHT = 1.55;
const KNEEL_HEIGHT = 0.9;

/** Posisi roda di koordinat lokal mobil (sama dengan CircuitBuilder): x kanan, z belakang (hidung di -z). */
const WHEELS = [
  { key: 'fl', x: -0.98, z: -1.65 },
  { key: 'fr', x: 0.98, z: -1.65 },
  { key: 'rl', x: -1.02, z: 1.62 },
  { key: 'rr', x: 1.02, z: 1.62 },
] as const;
const WHEEL_Y = 0.38;

export class PitCrew {
  public readonly root = new THREE.Group();
  private readonly bodies: THREE.InstancedMesh;
  private readonly heads: THREE.InstancedMesh;
  private readonly guns: THREE.InstancedMesh;
  private readonly tyres: THREE.InstancedMesh;
  private readonly frontJack: THREE.Mesh;
  private readonly rearJack: THREE.Mesh;
  private readonly lightMat: THREE.MeshBasicMaterial;
  private readonly crewMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
  private readonly tyreColor = new THREE.Color();
  private readonly dummy = new THREE.Object3D();
  private servedDriverId = -1;
  /** Fase terakhir saat mobil di box, dipertahankan selama mobil keluar. */
  private lastPhase = 0;

  /** Satu kru per tim, di teluk tim itu (`pos`, menghadap `tangent`), berbaju warna tim. */
  constructor(
    private readonly teamIndex: number,
    private readonly boxT: number,
    pos: THREE.Vector3,
    tangent: THREE.Vector3,
    teamColor: number,
    disposables: Array<{ dispose: () => void }>
  ) {
    this.crewMat.color.setHex(teamColor);
    this.root.position.set(pos.x, Math.max(0.2, pos.y), pos.z);
    this.root.lookAt(this.root.position.clone().sub(tangent));
    this.root.visible = false;

    const helmetMat = new THREE.MeshLambertMaterial({ color: 0x111827, flatShading: true });
    const gunMat = new THREE.MeshLambertMaterial({ color: 0x64748b, flatShading: true });
    const tyreMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
    const jackMat = new THREE.MeshLambertMaterial({ color: 0xf59e0b, flatShading: true });
    this.lightMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });

    const bodyGeo = new THREE.BoxGeometry(0.5, 1, 0.34);
    bodyGeo.translate(0, 0.5, 0);
    const headGeo = new THREE.SphereGeometry(0.17, 8, 6);
    const gunGeo = new THREE.CylinderGeometry(0.06, 0.08, 0.42, 6);
    gunGeo.rotateZ(Math.PI / 2);
    const tyreGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.38, 10);
    tyreGeo.rotateZ(Math.PI / 2);
    const jackGeo = new THREE.BoxGeometry(0.16, 0.16, 1.1);
    const lightGeo = new THREE.BoxGeometry(0.5, 0.5, 0.2);
    const postGeo = new THREE.CylinderGeometry(0.05, 0.05, 2.2, 6);
    disposables.push(this.crewMat, helmetMat, gunMat, tyreMat, jackMat, this.lightMat, bodyGeo, headGeo, gunGeo, tyreGeo, jackGeo, lightGeo, postGeo);

    this.bodies = new THREE.InstancedMesh(bodyGeo, this.crewMat, CREW_COUNT);
    this.heads = new THREE.InstancedMesh(headGeo, helmetMat, CREW_COUNT);
    this.guns = new THREE.InstancedMesh(gunGeo, gunMat, 4);
    this.tyres = new THREE.InstancedMesh(tyreGeo, tyreMat, 8);
    this.frontJack = new THREE.Mesh(jackGeo, jackMat);
    this.rearJack = new THREE.Mesh(jackGeo, jackMat);
    // Lampu rilis otomatis (pengganti "lollipop man") di depan box, sisi gedung (mobil keluar ke kiri, ke jalan pit)
    const light = new THREE.Mesh(lightGeo, this.lightMat);
    light.position.set(2.6, 2.3, -5.2);
    const post = new THREE.Mesh(postGeo, gunMat);
    post.position.set(2.6, 1.1, -5.2);
    for (const m of [this.bodies, this.heads, this.guns, this.tyres]) m.frustumCulled = false;
    this.root.add(this.bodies, this.heads, this.guns, this.tyres, this.frontJack, this.rearJack, light, post);
  }

  /** Mobil yang sedang dilayani kru (driver id) atau -1. */
  public get servedId(): number {
    return this.servedDriverId;
  }

  /** Pilih mobil tim ini yang sedang/akan diservis dan gambar pose kru. Mengembalikan frame bila ada. */
  public update(drivers: DriverState[]): PitCrewFrame | null {
    const near = (d: DriverState): boolean =>
      d.teamIndex === this.teamIndex &&
      (d.pitState === 'pit_box' ||
        (d.pitState === 'pit_in' && d.pitT > this.boxT - CREW_APPEAR_BEFORE_T) ||
        (d.pitState === 'pit_out' && d.pitT < this.boxT + CREW_LEAVE_AFTER_T));
    const candidates = drivers.filter(near);
    const served =
      candidates.find((d) => d.pitState === 'pit_box') ?? candidates.find((d) => d.pitState === 'pit_out') ?? candidates[0];
    if (!served) {
      this.root.visible = false;
      this.servedDriverId = -1;
      return null;
    }
    if (served.id !== this.servedDriverId) {
      this.servedDriverId = served.id;
      this.lastPhase = 0;
    }
    this.root.visible = true;
    if (served.pitState === 'pit_box') this.lastPhase = pitStopPhase(served.pitTimer);
    const phase = served.pitState === 'pit_in' ? 0 : this.lastPhase;
    const frame = pitCrewFrame(phase);
    this.draw(frame, served);
    this.lightMat.color.setHex(served.pitState === 'pit_out' ? 0x22c55e : 0xef4444);
    return frame;
  }

  /** Angkat jack (m) untuk mobil yang dilayani. */
  public static liftMeters(frame: PitCrewFrame): number {
    return frame.lift * JACK_LIFT_M;
  }

  private place(mesh: THREE.InstancedMesh, i: number, x: number, y: number, z: number, scaleY = 1, rotX = 0): void {
    this.dummy.position.set(x, y, z);
    this.dummy.rotation.set(rotX, 0, 0);
    this.dummy.scale.set(1, scaleY, 1);
    this.dummy.updateMatrix();
    mesh.setMatrixAt(i, this.dummy.matrix);
  }

  private person(i: number, x: number, z: number, height: number): void {
    this.place(this.bodies, i, x, 0, z, height - 0.25);
    this.place(this.heads, i, x, height - 0.1, z);
  }

  private draw(f: PitCrewFrame, served: DriverState): void {
    const gunSpin = f.gunActive ? performance.now() * 0.06 : 0;
    WHEELS.forEach((w, i) => {
      const side = Math.sign(w.x);
      const end = Math.sign(w.z);
      // Gunner berlutut di hub, berdiri (tanda selesai) setelah mur kencang
      this.person(i * 3, side * 1.6, w.z, f.cornerDone ? STAND_HEIGHT : KNEEL_HEIGHT);
      this.place(this.guns, i, side * 1.3, WHEEL_Y, w.z, 1, gunSpin);
      // Ban lama: dari hub ditarik ke luar & ke ujung mobil
      const oldX = w.x + (side * 2.6 - w.x) * f.oldTyreOut;
      const oldZ = w.z + end * 1.4 * f.oldTyreOut;
      this.person(i * 3 + 1, oldX + side * 0.45, oldZ, STAND_HEIGHT);
      // Ban baru: menunggu di samping, lalu didorong ke hub
      const waitX = side * 2.4;
      const waitZ = w.z - end * 0.7;
      const newX = waitX + (w.x - waitX) * f.newTyreIn;
      const newZ = waitZ + (w.z - waitZ) * f.newTyreIn;
      this.person(i * 3 + 2, newX + side * 0.45, newZ, STAND_HEIGHT);

      const tyreOffGround = WHEEL_Y + PitCrew.liftMeters(f);
      this.place(this.tyres, i, oldX, f.oldTyreOut > 0 && !f.wheelOnCar ? tyreOffGround : -50, oldZ);
      this.place(this.tyres, 4 + i, newX, f.newTyreIn < 1 ? tyreOffGround : -50, newZ);
    });
    // Warna ban: lama = kompon terpasang, baru = kompon pilihan berikutnya
    for (let i = 0; i < 8; i++) {
      this.tyreColor.setHex(TYRE_COLORS[i < 4 ? served.tyreCompound : served.nextTyre]);
      this.tyres.setColorAt(i, this.tyreColor);
    }

    // Jack depan di depan hidung (bergeser ke samping setelah turun), jack belakang tetap di tempat
    const frontJackX = 2.2 * f.frontJackClear;
    this.person(12, frontJackX, -3.9, STAND_HEIGHT);
    this.frontJack.position.set(frontJackX * 0.6, 0.25 + PitCrew.liftMeters(f), -3.2);
    this.person(13, 0, 3.5, STAND_HEIGHT);
    this.rearJack.position.set(0, 0.25 + PitCrew.liftMeters(f), 2.95);
    // Penahan bodi di sisi kokpit, penyetel sayap depan berlutut di ujung sayap, pengawas rilis di lampu
    this.person(14, -1.35, -0.2, STAND_HEIGHT);
    this.person(15, 1.35, -0.2, STAND_HEIGHT);
    this.person(16, -1.25, -3.1, KNEEL_HEIGHT);
    this.person(17, 1.25, -3.1, KNEEL_HEIGHT);
    this.person(18, 3.1, -5.0, STAND_HEIGHT);
    this.person(19, 3.1, -3.6, STAND_HEIGHT);

    for (const m of [this.bodies, this.heads, this.guns, this.tyres]) m.instanceMatrix.needsUpdate = true;
    if (this.tyres.instanceColor) this.tyres.instanceColor.needsUpdate = true;
  }
}
