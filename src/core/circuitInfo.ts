import type { CircuitId } from '../engine/circuits';

type Country = 'IT' | 'MC' | 'GB' | 'BE' | 'JP' | 'AT' | 'BR' | 'HU' | 'ES' | 'CN' | 'SG' | 'BH';

/** Nama sirkuit di UI dan negaranya (nama negara diterjemahkan lewat kamus i18n). */
export const CIRCUIT_INFO: Record<CircuitId, { label: string; country: string; flag: Country }> = {
  monza: { label: 'Monza', country: 'Italia', flag: 'IT' },
  monaco: { label: 'Monaco', country: 'Monako', flag: 'MC' },
  silverstone: { label: 'Silverstone', country: 'Britania Raya', flag: 'GB' },
  spa: { label: 'Spa-Francorchamps', country: 'Belgia', flag: 'BE' },
  suzuka: { label: 'Suzuka', country: 'Jepang', flag: 'JP' },
  redbullring: { label: 'Red Bull Ring', country: 'Austria', flag: 'AT' },
  interlagos: { label: 'Interlagos', country: 'Brasil', flag: 'BR' },
  hungaroring: { label: 'Hungaroring', country: 'Hungaria', flag: 'HU' },
  barcelona: { label: 'Barcelona-Catalunya', country: 'Spanyol', flag: 'ES' },
  shanghai: { label: 'Shanghai', country: 'Tiongkok', flag: 'CN' },
  singapore: { label: 'Marina Bay', country: 'Singapura', flag: 'SG' },
  bahrain: { label: 'Sakhir', country: 'Bahrain', flag: 'BH' },
};
export const CIRCUIT_IDS = Object.keys(CIRCUIT_INFO) as CircuitId[];

export function parseCircuitId(raw: unknown): CircuitId {
  return CIRCUIT_IDS.find((id) => id === raw) ?? 'monza';
}

const rect = (x: number, y: number, w: number, h: number, fill: string) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;
const vertical = (...c: string[]) => c.map((fill, i) => rect(i * 20, 0, 20, 40, fill)).join('');
const horizontal = (...c: string[]) => c.map((fill, i) => rect(0, (i * 40) / c.length, 60, 40 / c.length, fill)).join('');
function star(cx: number, cy: number, r: number, fill: string, turnDeg = 0): string {
  const pts = Array.from({ length: 10 }, (_, i) => {
    const a = ((i * 36 - 90 + turnDeg) * Math.PI) / 180;
    const d = i % 2 ? r * 0.382 : r;
    return `${(cx + d * Math.cos(a)).toFixed(2)},${(cy + d * Math.sin(a)).toFixed(2)}`;
  });
  return `<polygon points="${pts.join(' ')}" fill="${fill}"/>`;
}

/** Bendera digambar sendiri: Windows tidak punya emoji bendera. Bidang 60 x 40. */
const FLAGS: Record<Country, string> = {
  IT: vertical('#009246', '#fff', '#ce2b37'),
  MC: horizontal('#ce1126', '#fff'),
  GB:
    rect(0, 0, 60, 40, '#012169') +
    '<path d="M0 0L60 40M60 0L0 40" stroke="#fff" stroke-width="8"/><path d="M0 0L60 40M60 0L0 40" stroke="#c8102e" stroke-width="3"/>' +
    '<path d="M30 0V40M0 20H60" stroke="#fff" stroke-width="13"/><path d="M30 0V40M0 20H60" stroke="#c8102e" stroke-width="8"/>',
  BE: vertical('#000', '#fdda24', '#ef3340'),
  JP: rect(0, 0, 60, 40, '#fff') + '<circle cx="30" cy="20" r="12" fill="#bc002d"/>',
  AT: horizontal('#c8102e', '#fff', '#c8102e'),
  BR:
    rect(0, 0, 60, 40, '#009c3b') +
    '<path d="M30 4L55 20L30 36L5 20Z" fill="#ffdf00"/><circle cx="30" cy="20" r="9" fill="#002776"/><path d="M21.6 17.5Q31 16 38.3 23.5" stroke="#fff" stroke-width="2" fill="none"/>',
  HU: horizontal('#cd2a3e', '#fff', '#436f4d'),
  ES: rect(0, 0, 60, 40, '#aa151b') + rect(0, 10, 60, 20, '#f1bf00'),
  CN:
    rect(0, 0, 60, 40, '#de2910') +
    star(10, 10, 6, '#ffde00') + star(20, 4, 2, '#ffde00', 23) + star(24, 8, 2, '#ffde00', 46) + star(24, 14, 2, '#ffde00', 70) + star(20, 18, 2, '#ffde00', 21),
  SG:
    horizontal('#ef3340', '#fff') +
    '<circle cx="12" cy="10" r="7" fill="#fff"/><circle cx="15" cy="10" r="7" fill="#ef3340"/>' +
    [0, 1, 2, 3, 4].map((i) => star(18 + 4 * Math.sin((i * 72 * Math.PI) / 180), 10 - 4 * Math.cos((i * 72 * Math.PI) / 180), 1.6, '#fff')).join(''),
  BH: rect(0, 0, 60, 40, '#ce1126') + '<path d="M0 0H15L25 4L15 8L25 12L15 16L25 20L15 24L25 28L15 32L25 36L15 40H0Z" fill="#fff"/>',
};

export function flagHtml(id: CircuitId): string {
  const { country, flag } = CIRCUIT_INFO[id];
  return `<span class="flag" role="img" aria-label="${country}"><svg viewBox="0 0 60 40" aria-hidden="true">${FLAGS[flag]}</svg></span>`;
}

export function circuitOptionsHtml(selected: CircuitId): string {
  return CIRCUIT_IDS.map((id) => `<option value="${id}" ${id === selected ? 'selected' : ''}>${CIRCUIT_INFO[id].label}</option>`).join('');
}
