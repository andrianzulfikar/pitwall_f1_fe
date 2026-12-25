import { t } from '../../core/i18n';
import { DriverState, RaceSimulation } from '../../engine/RaceSimulation';

/** Jarak (m) sebelum pintu pit saat chip mulai mengingatkan. */
export const PIT_GUIDE_M = 1000;

export interface ChipContent {
  kind: 'mustpit' | 'pit' | 'wait' | 'formation';
  text: string;
  icon?: 'flag' | 'arrow';
  /** Penjelasan ikon untuk pembaca layar. */
  label?: string;
}

/** Isi chip status di bar atas untuk mobil yang dipilih; null = chip disembunyikan. Urutan = prioritas. */
export function chipContent(sim: RaceSimulation, d: DriverState, manualOn: boolean): ChipContent | null {
  const finished = d.lap > sim.totalLaps;
  // Pit ditutup selama lap formasi
  if (!finished && d.pitState === 'track' && d.boxRequested && sim.racePhase !== 'formation') {
    if (RaceSimulation.mustPit(d)) return { kind: 'mustpit', text: 'AUTO PIT' };
    // Pit biasa: pemain menyetir sendiri, jadi jarak & sisi pintu pit (kanan) ditampilkan saat sudah dekat
    const meters = Math.round(sim.metersToPitEntry(d) / 50) * 50;
    if (manualOn && meters <= PIT_GUIDE_M) return { kind: 'pit', text: `PIT ${meters} m`, icon: 'arrow', label: t('Kanan') };
  }
  if (sim.racePhase === 'racing') {
    if (d.id === sim.onlineDriverId && finished) {
      const pos = sim.getStandings().findIndex((x) => x.id === d.id) + 1;
      return { kind: 'wait', text: `P${pos}`, icon: 'flag', label: t('Finis, menunggu pemain lain') };
    }
    const left = sim.onlineSecondsLeft();
    if (left !== null) return { kind: 'wait', text: `${left}s`, icon: 'flag', label: t('Balapan segera ditutup') };
  }
  if (sim.racePhase !== 'formation') return null;
  if (d.formationAt === undefined) return { kind: 'formation', text: 'FORMATION LAP' };
  // Online: urutan di layar ini bisa beda dari grid room, jadi nomornya belum ditampilkan
  return { kind: 'formation', text: sim.isOnlineRace() ? 'GRID ...' : `GRID P${sim.formationOrder().indexOf(d.id) + 1}` };
}

const ICONS = {
  flag: '<path d="M4 3h16v11H4zM4 3v18" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4 3h4v3.7H4zM12 3h4v3.7h-4zM8 6.7h4v3.6H8zM16 6.7h4v3.6h-4zM4 10.3h4V14H4zM12 10.3h4V14h-4z" fill="currentColor"/>',
  arrow: '<path d="M4 12h15M13 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>',
};

/** Penulis DOM chip: hanya menulis saat isinya berubah, supaya pembaca layar tidak mengulang terus. */
export function createRaceChip(el: HTMLElement): (content: ChipContent | null) => void {
  let shown = '';
  return (content) => {
    const key = content ? `${content.kind}|${content.text}|${content.label ?? ''}` : '';
    if (key === shown) return;
    shown = key;
    el.className = `race-chip${content ? ` ${content.kind}` : ' hidden'}`;
    if (!content) return void (el.innerHTML = '');
    const icon = content.icon ? `<svg viewBox="0 0 24 24" role="img" aria-label="${content.label}">${ICONS[content.icon]}</svg>` : '';
    el.innerHTML = content.icon === 'arrow' ? `<span>${content.text}</span>${icon}` : `${icon}<span>${content.text}</span>`;
  };
}
