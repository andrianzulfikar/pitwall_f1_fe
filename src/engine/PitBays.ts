import * as THREE from 'three';
import { CircuitConfig } from './circuits';

/**
 * Tata letak pit: jalan pit lurus + satu teluk (bay) per tim di kanan jalan, di depan gedung tim itu.
 * Mobil melipir dari jalan pit ke teluk timnya, diservis di sana, lalu kembali ke jalan pit.
 */

/** Jarak antar gedung tim di sepanjang jalan pit (m). */
export const PIT_BAY_SPACING_M = 20;
/** Jarak tepi jalan pit ke tengah teluk (m): cukup untuk kru di sisi jalan tanpa menginjak jalan pit. */
const BAY_CLEARANCE_M = 5.5;
/** Ruas lurus sejajar di teluk, sebelum & sesudah titik berhenti (m). */
const BAY_STRAIGHT_M = 3;
/** Panjang manuver melipir jalan pit <-> teluk (m). */
const BAY_MERGE_M = 13;
/** Mobil kedua dari tim yang sama menunggu sejauh ini (m) di belakang titik berhenti. */
export const PIT_QUEUE_M = 11;

export interface PitLayout {
  /** Panjang jalan pit (m dunia). */
  lengthM: number;
  /** Tengah deretan gedung (x) dan garis tengah jalan pit di ruas lurus (z). */
  centerX: number;
  laneZ: number;
  /** Jarak ke kanan dari garis tengah jalan pit ke tengah teluk (m). */
  bayOffsetM: number;
  /** Per tim: x teluk & posisi pitT (0..1) titik berhentinya. */
  bays: Array<{ x: number; boxT: number }>;
}

/** Titik bantu ini (m) dari kedua ujung menjaga ruas lurus tetap lurus; tanpa itu spline menggembung ±3 m ke arah gedung. */
const STRAIGHT_GUARD_M = 12;

/** Kurva jalan pit: keluar dari trek, ruas lurus di depan gedung tim, lalu menyatu lagi ke trek. */
export function buildPitCurve(
  data: Pick<CircuitConfig, 'pitSpline' | 'trackWidth'>,
  pitScale: number
): { curve: THREE.CatmullRomCurve3; straightStart: THREE.Vector3; straightEnd: THREE.Vector3 } {
  const [entry, straightStart, straightEnd, exit] = data.pitSpline.map(
    ([x, y, z]) => new THREE.Vector3(x * pitScale, y * 2.5, (z - 20) * 1.3 + 20)
  );
  // Ujung masuk & keluar menyatu di lajur sisi pit, sejajar trek (arah mobil tidak berubah saat pindah jalur)
  const mergeZ = 20 + data.trackWidth * 0.5 - 3;
  entry.setZ(mergeZ);
  exit.setZ(mergeZ);
  const shifted = (p: THREE.Vector3, dx: number) => p.clone().setX(p.x + dx);
  const curve = new THREE.CatmullRomCurve3(
    [
      shifted(entry, -40),
      entry,
      straightStart,
      shifted(straightStart, STRAIGHT_GUARD_M),
      shifted(straightEnd, -STRAIGHT_GUARD_M),
      straightEnd,
      exit,
      shifted(exit, 40),
    ],
    false
  );
  return { curve, straightStart, straightEnd };
}

/** `straightStart`/`straightEnd` = ujung ruas lurus jalan pit (sejajar sumbu x, arah +x). */
export function buildPitLayout(
  curve: THREE.Curve<THREE.Vector3>,
  straightStart: THREE.Vector3,
  straightEnd: THREE.Vector3,
  pitWidth: number,
  teamCount: number
): PitLayout {
  const centerX = (straightStart.x + straightEnd.x) / 2;
  const p = new THREE.Vector3();
  const tAtX = (x: number): number => {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      if (curve.getPointAt(mid, p).x < x) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };
  return {
    lengthM: curve.getLength(),
    centerX,
    laneZ: straightStart.z,
    bayOffsetM: pitWidth / 2 + BAY_CLEARANCE_M,
    bays: Array.from({ length: teamCount }, (_, i) => {
      const x = centerX + (i - (teamCount - 1) / 2) * PIT_BAY_SPACING_M;
      return { x, boxT: tAtX(x) };
    }),
  };
}

/** Porsi melipir ke teluk: 0 = di jalan pit, 1 = sejajar di teluk. */
export function pitBayBlend(distanceToBoxM: number): number {
  const s = Math.max(0, Math.min(1, 1 - (Math.abs(distanceToBoxM) - BAY_STRAIGHT_M) / BAY_MERGE_M));
  return s * s * (3 - 2 * s);
}

const _tangent = new THREE.Vector3();

/** Posisi mobil di jalan pit / teluk timnya pada `pitT`. */
export function pitCarPosition(
  curve: THREE.Curve<THREE.Vector3>,
  layout: PitLayout,
  teamIndex: number,
  pitT: number,
  out: THREE.Vector3
): THREE.Vector3 {
  const t = Math.max(0, Math.min(1, pitT));
  curve.getPointAt(t, out);
  const bay = layout.bays[teamIndex];
  const blend = bay ? pitBayBlend((t - bay.boxT) * layout.lengthM) : 0;
  if (blend === 0) return out;
  curve.getTangentAt(t, _tangent).normalize();
  // Kanan arah laju = tangent × up
  const off = blend * layout.bayOffsetM;
  out.x -= _tangent.z * off;
  out.z += _tangent.x * off;
  return out;
}
