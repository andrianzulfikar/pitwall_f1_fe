import { IDLE_RPM, MAX_RPM } from '../../engine/CarPhysics';

export interface DashState {
  speedKmh: number;
  gear: string;
  rpm: number;
  drs: boolean;
  ersPct: number;
}

/** Panel instrumen bawah tengah: putaran mesin, gigi, dan laju. Dipanggil tiap frame; DOM hanya ditulis saat berubah. */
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
  const revs = text('dashRevs');
  const gear = text('dashGear');
  const speed = text('dashSpeed');
  const rpm = text('dashRpm');
  const ers = text('dashErs');
  const drs = root.querySelector('#dashDrs')!;
  return (s) => {
    const pct = Math.round(Math.max(0, Math.min(1, (s.rpm - IDLE_RPM) / (MAX_RPM - IDLE_RPM))) * 100);
    write('revs', `${pct}%`, revs);
    write('pct', String(pct), (v) => root.style.setProperty('--revs', v));
    write('gear', s.gear, gear);
    write('speed', String(Math.round(s.speedKmh)), speed);
    // Kelipatan 50: angka satuan hanya berkedip dan tidak terbaca
    write('rpm', String(Math.round(s.rpm / 50) * 50), rpm);
    write('ers', `ERS ${Math.round(s.ersPct)}%`, ers);
    write('drs', String(s.drs), (v) => drs.classList.toggle('active', v === 'true'));
  };
}
