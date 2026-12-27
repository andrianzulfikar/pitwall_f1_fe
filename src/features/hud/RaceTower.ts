import { F1_TEAMS } from '../../core/config';
import { t } from '../../core/i18n';
import type { DriverState, RaceSimulation } from '../../engine/RaceSimulation';
import { lapTimeText } from './QualiBoard';

const ROWS = 3;
/** Detik per putaran penuh, sama dengan Live Timing di RaceHud. */
const GAP_SEC_PER_LAP = 82;

export interface TowerRow {
  /** null = kualifikasi, belum punya waktu. */
  pos: number | null;
  d: DriverState;
  isMe: boolean;
  /** Jarak ke mobil sendiri: minus = di depan. Selama kualifikasi = waktu lap terbaiknya. */
  gap: string;
}

/** Mobil sendiri dan yang terdekat dengannya; di ujung klasemen jendelanya tetap berisi tiga baris. */
export function towerRows(sim: RaceSimulation, driverId: number): { total: number; pos: number | null; rows: TowerRow[] } {
  const quali = sim.racePhase === 'formation' && sim.qualiLaps > 0;
  const order = sim.liveStandings();
  const mine = order.findIndex((d) => d.id === driverId);
  const me = order[mine];
  // Mobil yang sudah finis terus melaju, jaraknya tidak ikut bertambah
  const raced = (d: DriverState) => (d.finishedAt ? Math.min(d.totalProgress, sim.totalLaps) : d.totalProgress);
  const from = Math.max(0, Math.min(order.length - ROWS, mine - 1));
  const rows = order.slice(from, from + ROWS).map((d) => {
    let gap = '';
    if (quali) gap = lapTimeText(d.qualiMs);
    else if (me && d !== me) {
      if (d.pitState !== 'track') gap = 'PIT';
      else {
        const sec = d.finishedAt && me.finishedAt ? (d.finishedAt - me.finishedAt) / 1000 : (raced(me) - raced(d)) * GAP_SEC_PER_LAP;
        gap = `${sec < 0 ? '-' : '+'}${Math.abs(sec).toFixed(1)}`;
      }
    }
    return { pos: sim.livePosition(d), d, isMe: d.id === driverId, gap };
  });
  return { total: order.length, pos: me ? sim.livePosition(me) : null, rows };
}

/** Papan posisi kiri atas. Kode pembalap sudah disaring ke huruf dan angka, nama lengkap lewat cleanPlayerName. */
export function createRaceTower(body: HTMLElement): (sim: RaceSimulation, driverId: number) => { total: number; pos: number | null } {
  let shown = '';
  return (sim, driverId) => {
    const { total, pos, rows } = towerRows(sim, driverId);
    const html = rows
      .map(({ pos: p, d, isMe, gap }) => {
        const color = `#${F1_TEAMS[d.teamIndex].color.toString(16).padStart(6, '0')}`;
        const surname = d.fullName.split(' ').pop() || d.code;
        return `<li class="${isMe ? 'is-me' : d.isRemotePeer ? 'is-peer' : ''}" style="--team:${color}"><b>${p ?? '-'}</b><span>${surname}</span><em>${isMe && !gap ? t('ANDA') : gap}</em></li>`;
      })
      .join('');
    if (html !== shown) body.innerHTML = shown = html;
    return { total, pos };
  };
}
