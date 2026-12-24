import { t } from '../../core/i18n';
import { Advice, adviceFor, REACTION_SEC, TurnShape } from '../../engine/DriveGuide';
import type { DriverState, RaceSimulation } from '../../engine/RaceSimulation';

/** Tikungan ditampilkan mulai sejauh ini (m). */
const SHOW_WITHIN_M = 400;
/** Panah belok kanan pada kotak 48x48; belok kiri dicermin lewat CSS. */
const ARROW_PATH: Record<TurnShape, string> = {
  wide: 'M14 42 V32 Q14 20 32 13 M22 9 L34 12 L29 24',
  sharp: 'M12 42 V18 H36 M27 8 L37 18 L27 28',
  hairpin: 'M12 42 V20 A11 11 0 0 1 34 20 V34 M25 26 L34 36 L43 26',
};
const ADVICE_LABEL: Record<Advice, string> = { gas: 'GAS', lift: 'LEPAS GAS', brake: 'REM' };

function turnLabel(shape: TurnShape, left: boolean): string {
  if (shape === 'hairpin') return left ? t('Hairpin kiri') : t('Hairpin kanan');
  if (shape === 'sharp') return left ? t('Kiri tajam') : t('Kanan tajam');
  return left ? t('Kiri tumpul') : t('Kanan tumpul');
}

/** Petunjuk tikungan berikutnya di tengah atas: arah, tajam/tumpul, jarak, dan anjuran gas/rem. */
export class TurnHint {
  private readonly root = document.getElementById('turnHint')!;
  private readonly arrow = document.getElementById('turnHintArrow')!;
  private readonly path = document.getElementById('turnHintPath')!;
  private readonly label = document.getElementById('turnHintLabel')!;
  private readonly distance = document.getElementById('turnHintDistance')!;
  private readonly advice = document.getElementById('turnHintAdvice')!;
  private shown = '';

  constructor(private readonly sim: RaceSimulation) {}

  /** Dipanggil tiap frame; DOM hanya ditulis saat isinya berubah. */
  public update(d: DriverState, active: boolean): void {
    const next = active ? this.sim.nextTurn(d.trackT) : null;
    const meters = next ? next.distance * this.sim.circuitLengthMeters : Infinity;
    const visible = meters <= SHOW_WITHIN_M;
    this.root.classList.toggle('hidden', !visible);
    if (!next || !visible) return;

    const { dir, shape } = next.turn;
    const v = d.speedKmh / 3.6;
    const advice = adviceFor(v, this.sim.guideSpeed(d, d.trackT + this.sim.progressPerSec(d.speedKmh) * REACTION_SEC));
    const label = turnLabel(shape, dir === 'left');
    const distance = next.distance === 0 ? '' : `${Math.ceil(meters / 10) * 10} m`;
    const adviceText = t(ADVICE_LABEL[advice]);
    const key = [dir, shape, label, distance, adviceText].join('|');
    if (key === this.shown) return;
    this.shown = key;
    this.arrow.classList.toggle('left', dir === 'left');
    this.path.setAttribute('d', ARROW_PATH[shape]);
    this.label.textContent = label;
    this.distance.textContent = distance;
    this.advice.textContent = adviceText;
    this.root.dataset.advice = advice;
  }
}
