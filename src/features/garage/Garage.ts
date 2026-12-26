import { cleanPlayerName, F1_TEAMS, TYRE_COLORS } from '../../core/config';
import { t } from '../../core/i18n';
import type { TyreCompound, Weather } from '../../engine/RaceSimulation';

const NAME_KEY = 'pitwall_player_name';
const DRIVER_KEY = 'pitwall_driver_id';
export const GEARBOX_KEY = 'pitwall_gearbox_mode';

const TYRES: Array<{ id: TyreCompound; label: string; use: string }> = [
  { id: 'S', label: 'Soft', use: 'Kering, cepat' },
  { id: 'M', label: 'Medium', use: 'Kering, seimbang' },
  { id: 'H', label: 'Hard', use: 'Kering, awet' },
  { id: 'I', label: 'Inter', use: 'Hujan ringan' },
  { id: 'W', label: 'Wet', use: 'Hujan deras' },
];
const TYRE_FOR: Record<Weather, TyreCompound> = { dry: 'M', light: 'I', heavy: 'W' };

export const teamIndexOf = (driverId: number): number => Math.floor((driverId - 1) / 2);
const hex = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;
const teamStats = (team: (typeof F1_TEAMS)[number]): string => `Level ${team.level} · ${team.topSpeedKmh} km/h`;

/** Pembalap bebas berikutnya setelah `driverId` (1..20); dirinya sendiri bila belum dipakai. */
export function freeDriver(driverId: number, taken: ReadonlyMap<number, string>): number {
  for (let i = 0; i < 20; i++) {
    const id = ((driverId - 1 + i) % 20) + 1;
    if (!taken.has(id)) return id;
  }
  return driverId;
}

/** Pilihan tim, pembalap, ban start, dan girboks. Satu elemen yang dipindah antara menu awal dan lobi. */
export class Garage {
  public readonly root = document.createElement('fieldset');
  public driverId: number;
  public gearbox: 'auto' | 'manual' = localStorage.getItem(GEARBOX_KEY) === 'manual' ? 'manual' : 'auto';
  /** null = mengikuti cuaca. */
  private pickedTyre: TyreCompound | null = null;
  private weather: Weather = 'dry';
  private taken: ReadonlyMap<number, string> = new Map();
  /** HTML terakhir per bagian; innerHTML peramban tidak pernah sama persis dengan templatnya. */
  private readonly shown = new Map<string, string>();
  private customName = cleanPlayerName(localStorage.getItem(NAME_KEY));
  public onChange?: () => void;

  constructor() {
    const saved = Number(localStorage.getItem(DRIVER_KEY));
    this.driverId = Number.isInteger(saved) && saved >= 1 && saved <= 20 ? saved : 1;
    this.root.className = 'garage';
    this.root.innerHTML = `
      <legend>Garasi</legend>
      <label class="garage-name"><span>Nama pembalap</span><input id="garageNameInput" type="text" maxlength="24" autocomplete="off" enterkeyhint="done" /></label>
      <div class="garage-teams" role="group" aria-label="Pilih tim"></div>
      <div class="garage-car"></div>
      <div class="garage-drivers" role="group" aria-label="Pilih pembalap"></div>
      <div class="garage-setup">
        <div class="garage-tyres" role="group" aria-label="Ban start"></div>
        <div class="garage-gears" role="group" aria-label="Girboks"></div>
      </div>`;
    this.root.addEventListener('click', (e) => this.handleClick(e));
    const input = this.nameInput();
    input.value = this.customName;
    // Disimpan sambil diketik; lobi baru dikabari saat selesai (blur/Enter)
    input.addEventListener('input', () => {
      this.customName = cleanPlayerName(input.value);
      localStorage.setItem(NAME_KEY, this.customName);
      this.render();
    });
    input.addEventListener('change', () => {
      input.value = this.customName;
      this.changed();
    });
    this.render();
    // Saat garasi baru tampil, pilihan yang tersimpan harus terlihat di daftarnya
    const seen = new ResizeObserver(() => this.revealPicked());
    for (const list of this.lists()) seen.observe(list);
  }

  /** Pindah ke menu awal atau lobi; memindah elemen mengembalikan guliran daftarnya ke atas. */
  public moveTo(slot: Element): void {
    slot.append(this.root);
    this.revealPicked();
  }

  private lists(): HTMLElement[] {
    return [...this.root.querySelectorAll<HTMLElement>('.garage-teams, .garage-tyres')];
  }

  /** Menggulir daftarnya saja (scrollIntoView ikut menggulir halaman). Tidak dari render(): lobi memanggilnya berkala. */
  private revealPicked(): void {
    for (const list of this.lists()) {
      const row = list.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (!row) continue;
      const bottom = row.offsetTop + row.offsetHeight;
      if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
      else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
    }
  }

  public get tyre(): TyreCompound {
    return this.pickedTyre ?? TYRE_FOR[this.weather];
  }

  /** Nama ketikan pemain, atau nama acak pembalap yang dipilih. */
  public get playerName(): string {
    return this.customName || F1_TEAMS[teamIndexOf(this.driverId)].driverNames[(this.driverId - 1) % 2];
  }

  /** Cuaca berganti: ban kembali mengikuti cuaca. */
  public setWeather(weather: Weather): void {
    if (weather === this.weather) return;
    this.weather = weather;
    this.pickedTyre = null;
    this.render();
    this.revealPicked();
  }

  public setGearbox(mode: 'auto' | 'manual'): void {
    this.gearbox = mode;
    localStorage.setItem(GEARBOX_KEY, mode);
    this.changed();
  }

  /** Pembalap yang dipakai pemain lain di room. `yieldSeat` = pindah bila kursi sendiri ikut terpakai; true bila pindah. */
  public setTaken(taken: ReadonlyMap<number, string>, yieldSeat: boolean): boolean {
    this.taken = taken;
    const moved = yieldSeat && taken.has(this.driverId);
    if (moved) {
      this.driverId = freeDriver(this.driverId, taken);
      this.changed();
    } else {
      this.render();
    }
    return moved;
  }

  private nameInput(): HTMLInputElement {
    return this.root.querySelector('#garageNameInput') as HTMLInputElement;
  }

  private changed(): void {
    this.render();
    this.revealPicked();
    this.onChange?.();
  }

  private handleClick(e: Event): void {
    const btn = (e.target as HTMLElement).closest('button');
    if (!btn) return;
    const { team, driver, tyre, gear } = btn.dataset;
    if (team) this.driverId = freeDriver(Number(team) * 2 + 1, this.taken);
    else if (driver) this.driverId = Number(driver);
    else if (tyre) this.pickedTyre = tyre as TyreCompound;
    else if (gear) return this.setGearbox(gear === 'manual' ? 'manual' : 'auto');
    if (team || driver) localStorage.setItem(DRIVER_KEY, String(this.driverId));
    this.changed();
  }

  public render(): void {
    const teamIndex = teamIndexOf(this.driverId);
    const team = F1_TEAMS[teamIndex];
    const fill = (selector: string, html: string) => {
      if (this.shown.get(selector) === html) return;
      this.shown.set(selector, html);
      const el = this.root.querySelector(selector)!;
      const focused = el.contains(document.activeElement) ? [...el.children].indexOf(document.activeElement!) : -1;
      el.innerHTML = html;
      if (focused >= 0) (el.children[focused] as HTMLElement | undefined)?.focus();
    };

    fill('.garage-teams', F1_TEAMS.map((tm, i) => {
      const full = this.taken.has(i * 2 + 1) && this.taken.has(i * 2 + 2);
      return `<button type="button" data-team="${i}" aria-pressed="${i === teamIndex}" ${full ? 'disabled' : ''} style="--team:${hex(tm.color)};--accent:${hex(tm.roofColor)}"><strong>${tm.name}</strong><small>${teamStats(tm)}</small></button>`;
    }).join(''));

    fill('.garage-car', carSvg(hex(team.color), hex(team.roofColor), hex(TYRE_COLORS[this.tyre])));

    fill('.garage-drivers', [0, 1].map((slot) => {
      const id = teamIndex * 2 + slot + 1;
      const by = this.taken.get(id);
      const name = id === this.driverId ? this.playerName : by ?? team.driverNames[slot];
      return `<button type="button" data-driver="${id}" aria-pressed="${id === this.driverId}" ${by ? 'disabled' : ''}><b>#${9 + id}</b> ${cleanPlayerName(name)}<small>${teamStats(team)}</small></button>`;
    }).join(''));

    fill('.garage-tyres', TYRES.map((ty) =>
      `<button type="button" data-tyre="${ty.id}" aria-pressed="${ty.id === this.tyre}" style="--tyre:${hex(TYRE_COLORS[ty.id])}"><i aria-hidden="true">${ty.id}</i><strong>${ty.label}</strong><small>${t(ty.use)}</small></button>`
    ).join(''));

    fill('.garage-gears', (['auto', 'manual'] as const).map((g) =>
      `<button type="button" data-gear="${g}" aria-pressed="${g === this.gearbox}"><strong>${g === 'auto' ? t('Gigi otomatis') : t('Gigi manual')}</strong></button>`
    ).join(''));

    this.nameInput().placeholder = team.driverNames[(this.driverId - 1) % 2];
  }
}

/** Mobil tampak atas; ring ban mengikuti kompon yang dipilih. */
function carSvg(body: string, accent: string, tyre: string): string {
  const wheel = (x: number, y: number, w: number) =>
    `<rect x="${x}" y="${y}" width="${w}" height="13" rx="3" fill="#05080f" stroke="${tyre}" stroke-width="3"/>`;
  return `<svg viewBox="0 0 220 84" aria-hidden="true">
    <path d="M32 42L60 30H128L196 37V47L128 54H60Z" fill="${body}"/>
    <path d="M66 16Q100 10 124 22L128 62Q100 74 66 68Z" fill="${body}"/>
    <path d="M70 30H112L122 42L112 54H70Z" fill="${accent}" opacity=".9"/>
    <rect x="12" y="14" width="13" height="56" rx="2" fill="${accent}"/><rect x="25" y="38" width="14" height="8" fill="${body}"/>
    <path d="M190 12H204Q210 42 204 72H190L196 42Z" fill="${accent}"/>
    <ellipse cx="118" cy="42" rx="13" ry="8" fill="#0b0f19"/><circle cx="116" cy="42" r="5" fill="#f8fafc"/>
    ${wheel(36, 6, 30)}${wheel(36, 65, 30)}${wheel(158, 8, 27)}${wheel(158, 63, 27)}
  </svg>`;
}
