import { t } from '../../core/i18n';
import { partsToReplace } from '../../engine/CarDamage';
import { DriverState, PIT_STOP_DURATION_SEC, RaceSimulation } from '../../engine/RaceSimulation';

/** Jarak (m) sebelum pintu pit saat chip mulai mengingatkan. */
export const PIT_GUIDE_M = 1000;

export interface ChipContent {
  kind: 'mustpit' | 'pit' | 'wait' | 'formation' | 'ok' | 'race';
  text: string;
  icon?: 'flag' | 'arrow';
  /** Penjelasan ikon untuk pembaca layar. */
  label?: string;
}

/** Isi chip status di bar atas untuk mobil yang dipilih. Urutan = prioritas. */
export function chipContent(sim: RaceSimulation, d: DriverState, manualOn: boolean): ChipContent {
  const finished = d.lap > sim.totalLaps;
  // Keputusan baru didahulukan sebentar; setelah itu sisa penalti menggantikan tulisan RACE
  if (d.rulingSec && !finished && sim.racePhase === 'racing') {
    return d.penaltySec ? { kind: 'mustpit', text: t('PENALTI {n} DETIK DI PIT', { n: d.penaltySec }) } : { kind: 'pit', text: t('PERINGATAN: MENABRAK') };
  }
  // Pit ditutup selama lap formasi
  if (!finished && d.pitState === 'track' && d.boxRequested && sim.racePhase !== 'formation' && sim.racePhase !== 'finished') {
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
  if (sim.racePhase === 'racing' && finished && d.penaltySec) return { kind: 'mustpit', text: t('WAKTU FINIS +{n} DETIK', { n: d.penaltySec }) };
  if (sim.racePhase === 'finished') return { kind: 'wait', text: 'FINISH', icon: 'flag', label: t('Finis') };
  const stage = sim.warmupStage(d);
  if (stage === 'quali') {
    if (sim.qualiClosed) return { kind: 'formation', text: t('KUALIFIKASI SELESAI') };
    if (sim.qualiDone(d)) return { kind: 'wait', text: t('MENUNGGU {n} PEMBALAP', { n: sim.drivers.filter((o) => !sim.qualiDone(o)).length }) };
    if (d.pitState !== 'track') return { kind: 'pit', text: 'PIT EXIT' };
    const lap = sim.qualiLap(d);
    return { kind: 'formation', text: lap === 0 ? 'OUT LAP' : `QUALIFYING LAP ${lap}/${sim.qualiLaps}` };
  }
  if (stage === 'formation') return { kind: 'formation', text: 'WARM-UP LAP' };
  if (stage === 'grid') {
    // Online: kotaknya belum final (grid room bisa berbeda), jadi nomornya tidak ditampilkan
    const slot = sim.isOnlineRace() ? undefined : d.gridSlot;
    return { kind: 'formation', text: slot === undefined ? 'GRID' : `GRID P${slot + 1}` };
  }
  if (sim.racePhase === 'countdown') {
    return { kind: 'formation', text: sim.gridOrder ? `GRID P${sim.gridOrder.indexOf(d.id) + 1}` : 'GRID' };
  }
  const waitSec = Math.ceil(d.pitTimer - PIT_STOP_DURATION_SEC);
  if (d.pitState === 'pit_box' && d.penaltySec && waitSec > 0) return { kind: 'mustpit', text: t('PENALTI {n}', { n: waitSec }) };
  if (d.pitState === 'pit_box') return { kind: 'pit', text: 'PIT STOP' };
  if (d.pitState === 'pit_out') return { kind: 'pit', text: 'PIT EXIT' };
  if (d.pitState === 'pit_in') {
    if (RaceSimulation.mustPit(d)) return { kind: 'mustpit', text: 'AUTO PIT' };
    const parts = partsToReplace(d).length;
    if (parts > 0) return { kind: 'pit', text: t('GANTI {n} KOMPONEN', { n: parts }) };
    return { kind: 'ok', text: t('INTEGRITAS {n}%, MASIH AMAN', { n: RaceSimulation.integrityPct(d) }) };
  }
  if (d.penaltySec && !sim.safetyCarActive) return { kind: 'pit', text: t('PENALTI {n} DETIK', { n: d.penaltySec }) };
  return sim.safetyCarActive ? { kind: 'pit', text: 'SAFETY CAR' } : { kind: 'race', text: 'RACE' };
}

const ICONS = {
  flag: '<path d="M4 3h16v11H4zM4 3v18" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4 3h4v3.7H4zM12 3h4v3.7h-4zM8 6.7h4v3.6H8zM16 6.7h4v3.6h-4zM4 10.3h4V14H4zM12 10.3h4V14h-4z" fill="currentColor"/>',
  arrow: '<path d="M4 12h15M13 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>',
};

/** Penulis DOM chip: hanya menulis saat isinya berubah, supaya pembaca layar tidak mengulang terus. */
export function createRaceChip(el: HTMLElement): (content: ChipContent | null) => void {
  let shown = '';
  // Teks yang lebih lebar dari ruang di samping DRV berjalan; diukur ulang saat isi atau lebarnya berubah
  const fit = new ResizeObserver(() => {
    const view = el.querySelector<HTMLElement>('.chip-view');
    if (!view) return;
    const over = (view.firstElementChild as HTMLElement).offsetWidth - view.clientWidth;
    view.style.setProperty('--shift', `${-over}px`);
    view.style.setProperty('--run', `${Math.max(4, over / 12)}s`);
    view.classList.toggle('scroll', over > 0);
  });
  return (content) => {
    const key = content ? `${content.kind}|${content.text}|${content.label ?? ''}` : '';
    if (key === shown) return;
    shown = key;
    fit.disconnect();
    el.className = `race-chip${content ? ` ${content.kind}` : ' hidden'}`;
    if (!content) return void (el.innerHTML = '');
    const icon = content.icon ? `<svg viewBox="0 0 24 24" role="img" aria-label="${content.label}">${ICONS[content.icon]}</svg>` : '';
    const text = `<span class="chip-view"><span class="chip-text">${content.text}</span></span>`;
    el.innerHTML = content.icon === 'arrow' ? `${text}${icon}` : `${icon}${text}`;
    for (const node of el.querySelectorAll('.chip-view, .chip-text')) fit.observe(node);
  };
}
