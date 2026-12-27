import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CIRCUITS } from '../src/engine/circuits';
import { RaceSimulation } from '../src/engine/RaceSimulation';
import { circuitPath, HomeMenu } from '../src/features/home/HomeMenu';
import { LapClock } from '../src/features/hud/LapClock';
import { towerRows } from '../src/features/hud/RaceTower';

/** Simulasi palsu secukupnya untuk jam lap: hanya bidang yang dibacanya. */
function fakeRace() {
  const sim = { clockSec: 0, racePhase: 'racing', totalLaps: 2, qualiLaps: 1, qualiClosed: false, warmupStage: () => null as string | null };
  const d = { id: 1, lap: 1, trackT: 0.98, totalProgress: -0.02, qualiLine: undefined as number | undefined, qualiLineSec: undefined as number | undefined };
  const clock = new LapClock();
  const at = (sec: number, trackT: number, lap = d.lap) => {
    Object.assign(sim, { clockSec: sec });
    Object.assign(d, { trackT, lap, totalProgress: lap - 1 + trackT });
    return clock.update(sim as unknown as RaceSimulation, d as never);
  };
  return { sim, d, clock, at };
}
const near = (a: number | undefined, b: number) => assert.ok(a !== undefined && Math.abs(a - b) < 1, `${a} != ${b}`);

test('Waktu lap: tiga sektor, lap selesai ditahan sebentar, lalu lap baru dan lap terbaik', () => {
  const { clock, d, sim, at } = fakeRace();
  // Di grid mobil masih di belakang garis: belum ada sektor yang selesai
  assert.deepEqual(clock.update(sim as never, d as never).splits, []);
  at(1, 0.01);
  near(at(30, 0.34).splits[0], 30_000);
  near(at(55, 0.67).splits[1], 25_000);
  const done = at(80, 0.001, 2);
  near(done.lapMs, 80_000);
  assert.equal(done.splits.length, 3);
  near(done.splits[2], 25_000);
  const next = at(90, 0.1);
  near(next.lapMs, 10_000);
  near(next.bestMs, 80_000);
  assert.deepEqual(next.splits, []);
  // Finis: jam berhenti di lap terakhir
  at(100, 0.34); at(120, 0.67); at(150, 0.001, 3);
  near(at(200, 0.2).lapMs, 70_000);
  near(at(200, 0.2).bestMs, 70_000);
});

test('Waktu lap: lap yang diikuti dari tengah tidak menjadi lap terbaik', () => {
  const { at } = fakeRace();
  at(50, 0.5, 1);
  at(60, 0.67); at(70, 0.001, 2);
  assert.equal(at(71, 0.01).bestMs, undefined);
});

test('Papan posisi: tiga baris berisi mobil sendiri, juga di ujung klasemen; di depan = minus', () => {
  const sim = new RaceSimulation();
  sim.racePhase = 'racing';
  sim.drivers.forEach((d, i) => (d.totalProgress = 1 - i * 0.01));
  const ids = sim.getStandings().map((d) => d.id);
  for (const [i, from] of [[0, 1], [10, 10], [19, 18]]) {
    const { rows, pos, total } = towerRows(sim, ids[i]);
    assert.equal(pos, i + 1);
    assert.equal(total, 20);
    assert.deepEqual(rows.map((r) => r.pos), [from, from + 1, from + 2]);
    assert.equal(rows.filter((r) => r.isMe).length, 1);
  }
  assert.deepEqual(towerRows(sim, ids[10]).rows.map((r) => r.gap), ['-0.8', '', '+0.8']);
});

test('Kartu sirkuit: garis semua sirkuit muat di kotaknya dan proporsinya tetap', () => {
  for (const [id, c] of Object.entries(CIRCUITS)) {
    const pts = [...circuitPath(c.mainSpline, 120, 84, 8).matchAll(/([\d.-]+) ([\d.-]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
    assert.equal(pts.length, c.mainSpline.length, id);
    for (const [x, y] of pts) assert.ok(x >= 7.9 && x <= 112.1 && y >= 7.9 && y <= 76.1, `${id}: ${x},${y}`);
  }
});

test('Posisi saat kualifikasi: tanpa waktu lap belum punya posisi, bukan P1 karena nomor mobil atau jarak tempuh', () => {
  const sim = new RaceSimulation();
  sim.startIntroCountdown(10, true, 1);
  const [me, rival] = sim.drivers;
  me.totalProgress = 0.9;
  assert.equal(towerRows(sim, me.id).pos, null);
  assert.ok(towerRows(sim, me.id).rows.every((r) => r.pos === null));
  rival.qualiMs = 80_000;
  assert.equal(sim.liveStandings()[0], rival);
  assert.deepEqual([sim.livePosition(rival), sim.livePosition(me)], [1, null]);
  me.qualiMs = 90_000;
  assert.equal(towerRows(sim, me.id).pos, 2);
  // Ditutup: yang tanpa waktu mendapat posisi grid di belakang
  sim.applyQuali(sim.drivers.map((d) => (d === me ? 0 : 80_000 + d.id)));
  assert.equal(sim.livePosition(me), 20);
  // Balapan: menurut jarak tempuh lagi
  sim.racePhase = 'racing';
  me.totalProgress = 3;
  assert.equal(sim.livePosition(me), 1);
});

test('Waktu lap: balapan ditutup di langkah yang sama dengan garis finis, lap terakhir tetap tercatat', () => {
  const { sim, at } = fakeRace();
  at(1, 0.01); at(30, 0.34); at(55, 0.67); at(80, 0.001, 2);
  at(100, 0.34); at(120, 0.67);
  sim.racePhase = 'finished';
  const done = at(145, 0.001, 3);
  near(done.lapMs, 65_000);
  near(done.bestMs, 65_000);
  assert.equal(done.splits.length, 3);
});

test('Papan posisi: jarak ke mobil yang sudah finis tidak bertambah saat ia terus melaju', () => {
  const sim = new RaceSimulation();
  sim.racePhase = 'racing';
  sim.drivers.forEach((d, i) => (d.totalProgress = sim.totalLaps - 0.1 - i * 0.01));
  const [winner, me] = sim.drivers;
  winner.finishedAt = 1;
  const gap = (progress: number) => {
    winner.totalProgress = progress;
    return towerRows(sim, me.id).rows[0].gap;
  };
  assert.equal(gap(sim.totalLaps + 0.5), gap(sim.totalLaps));
});

test('Simpanan: tidak bisa dibuat saat kualifikasi, dan memuat simpanan mengakhiri kualifikasi', () => {
  const saved = new RaceSimulation();
  saved.racePhase = 'racing';
  assert.ok(saved.canSave);
  const sim = new RaceSimulation();
  sim.startIntroCountdown(10, true, 1);
  assert.equal(sim.canSave, false);
  assert.ok(sim.deserialize(saved.serialize()));
  assert.deepEqual([sim.racePhase, sim.qualiLaps, sim.canSave], ['racing', 0, true]);
});

test('Garasi menu awal: cuaca lobi diganti cuaca menu sebelum ban dipilih', () => {
  const stub: unknown = new Proxy(() => undefined, { get: (_t, k) => (k === 'value' ? 'light' : stub), set: () => true, apply: () => stub });
  const before = globalThis.document;
  Object.assign(globalThis, { document: { getElementById: () => stub, activeElement: null } });
  try {
    const calls: string[] = [];
    const menu = Object.assign(Object.create(HomeMenu.prototype), {
      root: stub, panel: stub, panelMode: null, opener: null, render: () => undefined,
      garage: { moveTo: () => undefined, setWeather: (w: string) => calls.push(w) },
    }) as HomeMenu;
    menu.showPanel('garage');
    assert.deepEqual(calls, ['light']);
  } finally {
    Object.assign(globalThis, { document: before });
  }
});
