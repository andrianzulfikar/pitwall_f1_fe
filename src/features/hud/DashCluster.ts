import { IDLE_RPM, MAX_RPM } from '../../engine/CarPhysics';

export interface DashState {
  speedKmh: number;
  gear: string;
  rpm: number;
  drs: boolean;
  ersPct: number;
}

/** Panel instrumen atas tengah: gigi, putaran mesin (lampu), laju, dan ERS. Dipanggil tiap frame; DOM hanya ditulis saat berubah. */
export function createDashCluster(root: HTMLElement): (s: DashState) => void {
  const shown = new Map<string, string>();
  const write = (key: string, value: string, apply: (v: string) => void) => {
    if (shown.get(key) === value) return;
    shown.set(key, value);
    apply(value);
  };
  const text = (id: string) => {
    const el = root.querySelector(`#${id}`)!;
    return (v: string) => void (el.textContent = v);
  };
  const gear = text('dashGear');
  const speed = text('dashSpeed');
  const ers = text('dashErs');
  const drs = root.querySelector('#dashDrs')!;
  return (s) => {
    const pct = Math.round(Math.max(0, Math.min(1, (s.rpm - IDLE_RPM) / (MAX_RPM - IDLE_RPM))) * 100);
    write('pct', String(pct), (v) => root.style.setProperty('--revs', v));
    write('gear', s.gear, gear);
    write('speed', String(Math.round(s.speedKmh)), speed);
    write('ers', `${Math.round(s.ersPct)}%`, ers);
    write('ersPct', `${Math.round(s.ersPct)}%`, (v) => root.style.setProperty('--ers', v));
    write('drs', String(s.drs), (v) => drs.classList.toggle('active', v === 'true'));
  };
}
