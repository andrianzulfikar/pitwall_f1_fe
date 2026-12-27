import { t } from '../../core/i18n';
import { F1_TEAMS } from '../../core/config';
import { RaceSimulation } from '../../engine/RaceSimulation';

/** 83456 -> "1:23.456"; tanpa waktu "-". */
export function lapTimeText(ms: number | undefined): string {
  if (!ms) return '-';
  return `${Math.floor(ms / 60_000)}:${((ms % 60_000) / 1000).toFixed(3).padStart(6, '0')}`;
}

/** Hasil tampil sejak pembalap yang dilihat selesai kualifikasi (atau hasil ditutup) sampai lampu start padam. */
export function qualiBoardVisible(sim: RaceSimulation, driverId: number): boolean {
  if (sim.qualiLaps === 0) return false;
  if (sim.racePhase === 'countdown') return true;
  const d = sim.drivers.find((x) => x.id === driverId);
  return sim.racePhase === 'formation' && (sim.qualiClosed || (!!d && sim.qualiDone(d)));
}

/** Papan hasil kualifikasi di sisi kiri; menggantikan peta posisi selama tampil. */
export function createQualiBoard(el: HTMLElement): (sim: RaceSimulation, driverId: number) => void {
  let shown = '';
  return (sim, driverId) => {
    const on = qualiBoardVisible(sim, driverId);
    document.body.classList.toggle('quali-board-on', on);
    const html = on
      ? `<h2>${t('Hasil kualifikasi')}</h2><ol>${sim
          .qualiStandings()
          .map((d, i) => {
            const color = `#${F1_TEAMS[d.teamIndex].color.toString(16).padStart(6, '0')}`;
            // Kode pemain online sudah disaring ke huruf dan angka
            return `<li class="${d.id === driverId ? 'is-me' : d.isRemotePeer ? 'is-peer' : ''}" style="--team:${color}"><b>${i + 1}</b><span>${d.code}</span><time>${lapTimeText(d.qualiMs)}</time></li>`;
          })
          .join('')}</ol>`
      : '';
    if (html === shown) return;
    shown = html;
    el.innerHTML = html;
    el.classList.toggle('hidden', !on);
  };
}
