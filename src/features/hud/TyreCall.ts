import { t } from '../../core/i18n';
import { partsToReplace } from '../../engine/CarDamage';
import { pitStopPhase } from '../../engine/PitCrew';
import type { DriverState, RaceSimulation, TyreCompound } from '../../engine/RaceSimulation';
import { PART_LABEL } from './DamageMap';

/** Lama (dtk) rekomendasi tampil di trek; setelah itu pilihannya muncul di pit. */
export const TYRE_ASK_SEC = 5;
/** Fase pit stop saat kru mulai memasang ban baru: sesudah ini pilihan tidak bisa diubah. */
const FITTING_PHASE = 0.36;
const TYRES: TyreCompound[] = ['S', 'M', 'H', 'I', 'W'];
export const TYRE_NAME: Record<TyreCompound, string> = { S: 'Lunak', M: 'Sedang', H: 'Keras', I: 'Intermediate', W: 'Basah' };

export type TyreCallMode = 'ask' | 'pick' | null;

/** Kapan rekomendasi dan daftar pilihan ban tampil. Tanpa DOM supaya bisa dites. */
export class TyreCallTimer {
  private driverId = -1;
  private asked = false;
  public left = 0;

  public update(sim: RaceSimulation, d: DriverState, dt: number): TyreCallMode {
    if (d.id !== this.driverId) {
      this.driverId = d.id;
      this.asked = false;
      this.left = 0;
    }
    if (d.pitState === 'pit_in' || d.pitState === 'pit_box') {
      this.left = 0;
      const open = d.pitState === 'pit_in' || pitStopPhase(d.pitTimer) < FITTING_PHASE;
      return sim.racePhase === 'racing' && open && !d.tyreChosen ? 'pick' : null;
    }
    this.left = Math.max(0, this.left - dt);
    if (!sim.weatherTyre(d)) {
      this.asked = false;
      this.left = 0;
    } else if (!this.asked) {
      this.asked = true;
      this.left = TYRE_ASK_SEC;
    }
    return this.left > 0 && !d.tyreChosen ? 'ask' : null;
  }
}

/** Kartu ban di bawah layar: tawaran Ya/Nanti di trek, lalu pilihan lengkap di pit. */
export class TyreCall {
  private readonly timer = new TyreCallTimer();
  private mode: TyreCallMode = null;
  private driver: DriverState | null = null;
  private shown = '';

  constructor(
    private readonly el: HTMLElement,
    private readonly sim: RaceSimulation,
    private readonly choose: (d: DriverState, compound: TyreCompound) => void
  ) {
    const act = (target: EventTarget | null) => {
      const btn = (target as HTMLElement).closest<HTMLButtonElement>('button[data-tyre]');
      if (!btn || btn.disabled || !this.driver) return;
      if (btn.dataset.tyre) this.choose(this.driver, btn.dataset.tyre as TyreCompound);
      else this.timer.left = 0;
    };
    // Saat disentuh, bukan `click`: browser HP tidak mengirim click selama jari lain menahan gas
    el.addEventListener('pointerdown', (e) => act(e.target));
    el.addEventListener('click', (e) => {
      if (e.detail === 0) act(e.target);
    });
  }

  /** `d` = null: mobil ini tidak dikendalikan pemain di layar ini. */
  public update(d: DriverState | null, dt: number): void {
    this.driver = d;
    this.mode = d ? this.timer.update(this.sim, d, dt) : null;
    const key = d && this.mode ? `${this.mode}|${d.nextTyre}|${t('Ya')}|${partsToReplace(d).join()}` : '';
    if (key !== this.shown) {
      this.shown = key;
      this.el.classList.toggle('hidden', !key);
      this.el.innerHTML = !d || !key ? '' : this.mode === 'ask' ? this.askHtml(d) : this.pickHtml(d);
    }
    const count = this.el.querySelector('.tyre-count');
    const left = String(Math.ceil(this.timer.left));
    if (count && count.textContent !== left) count.textContent = left;
  }

  /** Tombol Ya, tombol Y, atau X di kontroler. false = tidak ada yang sedang ditawarkan. */
  public accept(): boolean {
    if (!this.mode || !this.driver) return false;
    this.choose(this.driver, this.driver.nextTyre);
    return true;
  }

  public get picking(): boolean {
    return this.mode === 'pick';
  }

  private askHtml(d: DriverState): string {
    const why = this.sim.rainActive ? t('Hujan turun') : t('Lintasan mengering');
    return `<span class="tyre-dot tyre-${d.nextTyre.toLowerCase()}">${d.nextTyre}</span>
      <span class="tyre-why">${why}<strong>${t('Ban {name}?', { name: t(TYRE_NAME[d.nextTyre]) })}</strong></span>
      <button class="tyre-yes" data-tyre="${d.nextTyre}">${t('Ya')} <span class="tyre-count" aria-hidden="true"></span></button>
      <button data-tyre="">${t('Nanti')}</button>`;
  }

  private pickHtml(d: DriverState): string {
    const parts = partsToReplace(d).map((p) => t(PART_LABEL[p]));
    const best = this.sim.suggestedTyre(d);
    return `<div class="tyre-title"><strong>${t('Pilih ban')}</strong>${parts.length > 0 ? `<span>${t('Diganti: {parts}', { parts: parts.join(', ') })}</span>` : ''}</div>
      <div class="tyre-options">${TYRES.map((c) => `<button class="tyre-${c.toLowerCase()}" data-tyre="${c}" aria-pressed="${c === d.nextTyre}" ${this.sim.suitsWeather(d, c) ? '' : 'disabled'}>
        <b>${c}</b><small>${t(c === best ? 'Saran' : TYRE_NAME[c])}</small></button>`).join('')}</div>`;
  }
}
