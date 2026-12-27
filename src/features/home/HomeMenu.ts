import { circuitOptionsHtml, CIRCUIT_INFO, flagHtml, parseCircuitId } from '../../core/circuitInfo';
import { cleanPlayerName, F1_TEAMS } from '../../core/config';
import { t } from '../../core/i18n';
import { CIRCUITS, type CircuitId } from '../../engine/circuits';
import type { Weather } from '../../engine/RaceSimulation';
import { type Garage, teamIndexOf } from '../garage/Garage';

const el = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;

/** Panel kiri: pengaturan balapan + garasi, garasi saja, atau tertutup. */
export type HomePanel = 'race' | 'garage' | null;

/** Garis sirkuit [x, z] sebagai path SVG di dalam kotak w x h, proporsinya tetap. */
export function circuitPath(points: number[][], w: number, h: number, pad: number): string {
  const xs = points.map((p) => p[0]);
  const zs = points.map((p) => p[2]);
  const minX = Math.min(...xs);
  const minZ = Math.min(...zs);
  const spanX = Math.max(...xs) - minX;
  const spanZ = Math.max(...zs) - minZ;
  const scale = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanZ);
  const dx = (w - spanX * scale) / 2;
  const dz = (h - spanZ * scale) / 2;
  return `M${points.map((p) => `${(dx + (p[0] - minX) * scale).toFixed(1)} ${(dz + (p[2] - minZ) * scale).toFixed(1)}`).join('L')}Z`;
}

/** Halaman awal: teks & panel di atas garasi 3D. Aturan balapan tetap di main.ts. */
export class HomeMenu {
  private readonly root = el('startMenuOverlay');
  private readonly panel = el('setupPanel');
  private readonly circuitSelect = el<HTMLSelectElement>('menuCircuitSelect');
  private panelMode: HomePanel = null;
  private opener: HTMLElement | null = null;
  /** Mobil pajangan harus digambar ulang: menu dibuka/ditutup, panel bergeser, atau pilihan garasi berganti. */
  public onChange?: () => void;

  constructor(private readonly garage: Garage) {
    this.circuitSelect.innerHTML = circuitOptionsHtml('monza');
    this.circuitSelect.addEventListener('change', () => this.render());
    for (const id of ['menuLapSelect', 'menuWeatherSelect', 'menuTimeSelect', 'menuAiSelect']) el(id).addEventListener('change', () => this.render());
    el('singlePlayerBtn').addEventListener('click', () => this.showPanel('race'));
    el('trackCardBtn').addEventListener('click', () => this.showPanel('race'));
    for (const id of ['garageBtn', 'driverChipBtn']) el(id).addEventListener('click', () => this.showPanel('garage'));
    el('menuBackBtn').addEventListener('click', () => this.showPanel(null));
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isOpen && this.panelMode) this.showPanel(null);
    });
    window.addEventListener('resize', () => this.onChange?.());
  }

  public get isOpen(): boolean {
    return !this.root.classList.contains('hidden');
  }

  public get circuitId(): CircuitId {
    return parseCircuitId(this.circuitSelect.value);
  }

  public open(circuit?: CircuitId): void {
    if (circuit) this.circuitSelect.value = circuit;
    this.root.classList.remove('hidden');
    document.body.classList.add('menu-open');
    this.showPanel(null);
  }

  public close(): void {
    this.root.classList.add('hidden');
    document.body.classList.remove('menu-open');
    this.onChange?.();
  }

  /** Bagian layar (0..1) yang tertutup panel; mobil pajangan bergeser ke sisanya. */
  public get coveredFraction(): number {
    if (!this.panelMode) return 0;
    const frac = this.panel.offsetWidth / window.innerWidth;
    return frac > 0.8 ? 0 : frac;
  }

  public showPanel(mode: HomePanel): void {
    if (mode && !this.panelMode) this.opener = document.activeElement as HTMLElement | null;
    this.panelMode = mode;
    this.root.classList.toggle('panel-open', mode !== null);
    this.panel.classList.toggle('hidden', mode === null);
    el('menuRace').classList.toggle('hidden', mode !== 'race');
    el('menuStartBtn').classList.toggle('hidden', mode !== 'race');
    el('setupTitle').textContent = mode === 'garage' ? 'Garasi' : 'Single Player';
    if (mode) {
      // Lobi bisa sudah membawa elemen garasi pergi, jadi dipasang lagi tiap kali
      this.garage.moveTo(el('menuGarageSlot'));
      // Lobi memakai cuaca room; tanpa ini ban yang dipilih di sini hilang saat balapan dimulai
      this.garage.setWeather(el<HTMLSelectElement>('menuWeatherSelect').value as Weather);
      this.panel.scrollTop = 0;
      el('menuBackBtn').focus();
    } else if (this.opener) {
      this.opener.focus();
      this.opener = null;
    }
    this.render();
    this.onChange?.();
  }

  public render(): void {
    const id = this.circuitId;
    const info = CIRCUIT_INFO[id];
    el('menuFlag').innerHTML = flagHtml(id);
    el('trackCardFlag').innerHTML = flagHtml(id);
    el('trackCardName').textContent = info.label;
    el('trackCardCountry').textContent = info.country;
    el('trackCardLength').textContent = `${(CIRCUITS[id].lengthMeters / 1000).toFixed(3)} km`;
    el('trackCardPath').setAttribute('d', circuitPath(CIRCUITS[id].mainSpline, 120, 84, 8));

    // Teks pilihan diambil dari <option>, jadi sudah dalam bahasa yang dipilih
    const picked = (select: string) => el<HTMLSelectElement>(select).selectedOptions[0]?.textContent ?? '';
    el('quickLaps').textContent = t('{n} lap', { n: picked('menuLapSelect') });
    el('quickWeather').textContent = picked('menuWeatherSelect');
    el('quickTime').textContent = picked('menuTimeSelect');
    el('quickAi').textContent = `AI ${picked('menuAiSelect')}`;

    const team = F1_TEAMS[teamIndexOf(this.garage.driverId)];
    el('driverChipBtn').style.setProperty('--team', `#${team.color.toString(16).padStart(6, '0')}`);
    el('driverChipNumber').textContent = String(9 + this.garage.driverId);
    el('driverChipName').textContent = cleanPlayerName(this.garage.playerName);
    el('driverChipTeam').textContent = team.name;
  }

  /** null = server lobi tidak terjangkau. */
  public setLive(stats: { rooms: number; users: number } | null): void {
    el('liveStats').classList.toggle('hidden', !stats);
    el('liveUsers').textContent = String(stats?.users ?? 0);
    el('liveRooms').textContent = String(stats?.rooms ?? 0);
  }
}
