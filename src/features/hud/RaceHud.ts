import {
  DriverState,
  ErsMode,
  PaceMode,
  RaceSimulation,
  RadioMessage,
  TyreCompound,
} from '../../engine/RaceSimulation';

const TYRE_BADGE_CLASS: Record<TyreCompound, string> = {
  S: 'tyre-s',
  M: 'tyre-m',
  H: 'tyre-h',
  I: 'tyre-i',
  W: 'tyre-w',
};

/**
 * Mengelola tampilan Telemetry HUD bergaya Pitwall.html:
 * Live Timing 20 pembalap, panel strategi 2 pembalap tim, Team Radio, dan kontrol kecepatan.
 */
export class RaceHud {
  private readonly sim: RaceSimulation;
  private readonly timingBody: HTMLElement;
  private readonly lapBadge: HTMLElement;
  private readonly weatherTrack: HTMLElement;
  private readonly teamCardsRoot: HTMLElement;
  private readonly radioSpeaker: HTMLElement;
  private readonly radioText: HTMLElement;
  public selectedDriverId = 1;
  public onCommand?: (driverId: number, action: 'pace' | 'ers' | 'tyre' | 'box', val?: string) => void;

  constructor(sim: RaceSimulation) {
    this.sim = sim;
    this.timingBody = document.getElementById('timingBody')!;
    this.lapBadge = document.getElementById('lapBadge')!;
    this.weatherTrack = document.getElementById('weatherTrack')!;
    this.teamCardsRoot = document.getElementById('teamCards')!;
    this.radioSpeaker = document.getElementById('radioSpeaker')!;
    this.radioText = document.getElementById('radioText')!;

    this.bindSpeedControls();
    this.bindTeamActions();
    this.render();
  }

  public showRadio(msg: RadioMessage): void {
    this.radioSpeaker.textContent = `${msg.speaker} · L${msg.lap}`;
    this.radioText.textContent = msg.text;
  }

  private bindSpeedControls(): void {
    document.querySelectorAll<HTMLButtonElement>('.speed-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mult = Number(btn.dataset.speed ?? '1');
        this.sim.speedMultiplier = mult;
        document.querySelectorAll('.speed-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
      });
    });
  }

  private bindTeamActions(): void {
    this.teamCardsRoot.addEventListener('click', (e) => {
      const target = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
      if (!target) return;

      const driverId = Number(target.dataset.driverId);
      const action = target.dataset.action;

      if (action === 'pace') {
        this.sim.setDriverPace(driverId, target.dataset.val as PaceMode);
        this.onCommand?.(driverId, 'pace', target.dataset.val);
      } else if (action === 'ers') {
        this.sim.setDriverErs(driverId, target.dataset.val as ErsMode);
        this.onCommand?.(driverId, 'ers', target.dataset.val);
      } else if (action === 'tyre') {
        this.sim.setDriverNextTyre(driverId, target.dataset.val as TyreCompound);
        this.onCommand?.(driverId, 'tyre', target.dataset.val);
      } else if (action === 'box') {
        this.sim.toggleBoxRequest(driverId);
        this.onCommand?.(driverId, 'box');
      }
      this.render();
    });
  }

  public render(): void {
    const standings = this.sim.getStandings();
    const leader = standings[0];
    this.lapBadge.textContent = `LAP ${this.sim.getLeaderLap()} / ${this.sim.totalLaps}`;
    const weatherLabel = this.sim.rainActive ? 'Rain' : this.sim.waterPct > 15 ? 'Damp' : 'Clear';
    const scLabel = this.sim.safetyCarActive ? ' · SC' : '';
    this.weatherTrack.innerHTML = `<strong>${weatherLabel}${scLabel}</strong> · ${this.sim.trackTempC.toFixed(1)}°C · Water ${Math.round(this.sim.waterPct)}%`;

    this.timingBody.innerHTML = standings
      .map((d, idx) => {
        const gapSec = idx === 0 ? 'Leader' : `+${((leader.totalProgress - d.totalProgress) * 82).toFixed(1)}s`;
        const rowClass = d.isPlayer ? 'timing-row player-row' : 'timing-row';
        return `<div class="${rowClass}">
          <span class="t-pos">${idx + 1}</span>
          <span class="t-code">${d.code}</span>
          <span class="tyre-dot ${TYRE_BADGE_CLASS[d.tyreCompound]}">${d.tyreCompound}</span>
          <span class="t-gap">${d.pitState !== 'track' ? 'PIT' : gapSec}</span>
        </div>`;
      })
      .join('');

    const playerDrivers = this.sim.drivers.filter((d) => d.isPlayer);
    if (!playerDrivers.some((d) => d.id === this.selectedDriverId) && playerDrivers[0]) {
      this.selectedDriverId = playerDrivers[0].id;
    }
    this.teamCardsRoot.innerHTML = playerDrivers.map((d) => this.renderDriverCard(d)).join('');
  }

  public syncSpeedButtons(): void {
    document.querySelectorAll<HTMLButtonElement>('.speed-btn').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.speed) === this.sim.speedMultiplier);
    });
  }

  private renderDriverCard(d: DriverState): string {
    const pos = this.sim.getStandings().findIndex((x) => x.id === d.id) + 1;
    const tempStatus = d.tyreTemp > 104 ? 'HOT' : d.tyreTemp < 76 ? 'COLD' : 'IDEAL';
    const boxLabel =
      d.pitState !== 'track' ? 'IN PIT' : d.boxRequested ? 'CANCEL BOX' : `BOX (${d.nextTyre})`;

    return `<div class="driver-card ${d.id === this.selectedDriverId ? 'selected-card' : ''}">
      <div class="dc-head">
        <div>
          <div class="dc-name">#${d.carNumber} ${d.fullName}</div>
          <div class="dc-sub">${d.speedKmh} km/h · Lap ${Math.min(this.sim.totalLaps, d.lap)}</div>
        </div>
        <div class="dc-pos">P${pos}</div>
      </div>

      <div class="dc-metrics">
        <div class="metric">
          <span class="tyre-dot ${TYRE_BADGE_CLASS[d.tyreCompound]}">${d.tyreCompound}</span>
          <span>${Math.round(d.tyreLife)}%</span>
        </div>
        <div class="metric">${Math.round(d.tyreTemp)}°C <small>${tempStatus}</small></div>
        <div class="metric">${d.fuelKg.toFixed(1)} kg</div>
        <div class="metric">ERS ${Math.round(d.ersBattery)}%</div>
      </div>

      <div class="btn-row">
        ${(['save', 'balanced', 'push'] as PaceMode[])
          .map(
            (p) =>
              `<button class="hud-btn ${d.pace === p ? 'active' : ''}" data-action="pace" data-driver-id="${d.id}" data-val="${p}">${p}</button>`
          )
          .join('')}
      </div>

      <div class="btn-row">
        ${(['harvest', 'auto', 'overtake'] as ErsMode[])
          .map(
            (e) =>
              `<button class="hud-btn ${d.ersMode === e ? 'active-cyan' : ''}" data-action="ers" data-driver-id="${d.id}" data-val="${e}">${e}</button>`
          )
          .join('')}
      </div>

      <div class="btn-row">
        ${(['S', 'M', 'H', 'I', 'W'] as TyreCompound[])
          .map(
            (t) =>
              `<button class="hud-btn ${d.nextTyre === t ? 'active-amber' : ''}" data-action="tyre" data-driver-id="${d.id}" data-val="${t}">${t}</button>`
          )
          .join('')}
        <button class="hud-btn box-btn ${d.boxRequested ? 'boxing' : ''}" data-action="box" data-driver-id="${d.id}">${boxLabel}</button>
      </div>
    </div>`;
  }
}
