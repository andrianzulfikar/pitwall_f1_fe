import type { DriverState } from './RaceSimulation';

export const CAR_PARTS = ['frontWing', 'floor', 'left', 'right', 'rearWing', 'fl', 'fr', 'rl', 'rr'] as const;
/** `left`/`right` = bodi samping; `fl`..`rr` = roda dan suspensinya. */
export type CarPart = (typeof CAR_PARTS)[number];
export type PartGrade = 'ok' | 'light' | 'worn' | 'broken';

/** Batas kerusakan komponen (0..1): kuning, oranye, merah. */
const LIGHT = 0.15;
const WORN = 0.4;
const BROKEN = 0.7;
/** Benturan terpusat di satu komponen, jadi komponen lebih cepat rusak daripada integritas seluruh mobil. */
const PART_SHARE = 4;

type Damaged = Pick<DriverState, 'parts' | 'detachedWheel'>;

export function hitPart(d: Damaged, part: CarPart, amount: number): void {
  // Objek baru, bukan diubah di tempat: checkCollisions memulihkan mobil pemain lain dari salinan dangkal
  d.parts = { ...d.parts, [part]: Math.min(1, (d.parts?.[part] ?? 0) + amount * PART_SHARE) };
}

export function partGrade(d: Damaged, part: CarPart): PartGrade {
  const v = d.detachedWheel === part ? 1 : (d.parts?.[part] ?? 0);
  return v >= BROKEN ? 'broken' : v >= WORN ? 'worn' : v >= LIGHT ? 'light' : 'ok';
}

/** Komponen merah: wajib diganti di pit. */
export function brokenParts(d: Damaged): CarPart[] {
  return CAR_PARTS.filter((p) => partGrade(d, p) === 'broken');
}

/** Komponen oranye dan merah, yang merah dulu: yang diganti tim saat pit stop. */
export function partsToReplace(d: Damaged): CarPart[] {
  return [...brokenParts(d), ...CAR_PARTS.filter((p) => partGrade(d, p) === 'worn')];
}
