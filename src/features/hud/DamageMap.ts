import { t } from '../../core/i18n';
import { CAR_PARTS, CarPart, partGrade } from '../../engine/CarDamage';
import type { DriverState } from '../../engine/RaceSimulation';

export const PART_LABEL: Record<CarPart, string> = {
  frontWing: 'Sayap depan', floor: 'Lantai mobil', left: 'Bodi kiri', right: 'Bodi kanan', rearWing: 'Sayap belakang',
  fl: 'Suspensi kiri depan', fr: 'Suspensi kanan depan', rl: 'Suspensi kiri belakang', rr: 'Suspensi kanan belakang',
};

/** Mobil dilihat dari atas, hidung ke atas (kotak 60 x 120). Roda digambar bersama lengan suspensinya. */
const wheel = (x: number, y: number, arm: string) => `<rect x="${x}" y="${y}" width="10" height="20" rx="3"/><path class="arm" d="${arm}"/>`;
const SHAPE: Record<CarPart, string> = {
  frontWing: '<path d="M8 5h44l2 9H36v5H24v-5H6z"/>',
  floor: '<path d="M25 21h10l3 24v52H22V45z"/>',
  left: '<path d="M20 47l-7 6v30l7 10z"/>',
  right: '<path d="M40 47l7 6v30l-7 10z"/>',
  rearWing: '<path d="M12 106h36v9H12z"/>',
  fl: wheel(3, 22, 'M13 29l10-1M13 35l9 1'),
  fr: wheel(47, 22, 'M47 29l-10-1M47 35l-9 1'),
  rl: wheel(3, 82, 'M13 94l9-3M13 99l9 1'),
  rr: wheel(47, 82, 'M47 94l-9-3M47 99l-9 1'),
};

/** Peta kerusakan mobil: hijau, kuning, oranye, merah. DOM hanya ditulis saat ada komponen yang berubah. */
export function createDamageMap(el: HTMLElement): (d: DriverState) => void {
  el.innerHTML = `<svg viewBox="0 0 60 120" aria-hidden="true">${CAR_PARTS.map((p) => `<g data-part="${p}">${SHAPE[p]}</g>`).join('')}</svg>`;
  let shown = '';
  return (d) => {
    const grades = CAR_PARTS.map((p) => partGrade(d, p));
    const bad = CAR_PARTS.filter((_, i) => grades[i] === 'broken').map((p) => t(PART_LABEL[p]));
    const label = bad.length > 0 ? t('Rusak: {parts}', { parts: bad.join(', ') }) : t('Kondisi mobil');
    const key = `${grades.join()}|${label}`;
    if (key === shown) return;
    shown = key;
    CAR_PARTS.forEach((p, i) => el.querySelector(`[data-part="${p}"]`)!.setAttribute('class', grades[i]));
    el.setAttribute('aria-label', label);
  };
}
