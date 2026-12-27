import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { RaceSimulation } from '../src/engine/RaceSimulation';
import { rainIntensity } from '../src/engine/Rain';
import { chipContent } from '../src/features/hud/RaceChip';
import { MultiplayerService } from '../src/services/MultiplayerService';

type Json = Record<string, unknown>;
const ROOM = 'ABC123';
/** Trek pendek: lap formasi = 30 dtk, batasnya 90 dtk. */
const TRACK_M = 1200;

function newSim(formation = true): RaceSimulation {
  const sim = new RaceSimulation();
  sim.worldTrackLengthMeters = TRACK_M;
  sim.manualDriveEnabled = false;
  if (formation) sim.startIntroCountdown(10, true);
  return sim;
}
const timer = (sim: RaceSimulation) => (sim as unknown as { countdownTimer: number }).countdownTimer;
const run = (sim: RaceSimulation, until: () => boolean, max = 6000) => {
  for (let i = 0; i < max && !until(); i++) sim.step(0.05);
};
/** Urutan id menurut saat mereka tiba di grid. */
function arrivals(sim: RaceSimulation): number[] {
  const seen: number[] = [];
  run(sim, () => {
    for (const d of sim.drivers) if (d.formationAt !== undefined && !seen.includes(d.id)) seen.push(d.id);
    return sim.racePhase !== 'formation';
  });
  return seen;
}
const gridSlots = (sim: RaceSimulation) => [...sim.drivers].sort((a, b) => b.trackT - a.trackT).map((d) => d.id);

test('Lap formasi: grid = urutan tiba, lalu lampu start dari nol', () => {
  const sim = newSim();
  // Mobil terakhir diberi jarak lebih: urutan tibanya pasti bukan urutan grid tim
  sim.drivers[19].totalProgress += 0.5;
  sim.drivers[19].trackT = (sim.drivers[19].trackT + 0.5) % 1;
  const seen = arrivals(sim);
  assert.equal(sim.racePhase, 'countdown');
  assert.deepEqual(sim.gridOrder, seen);
  assert.notDeepEqual(seen, gridSlots(newSim()), 'bukan sekadar grid tim');
  assert.deepEqual(gridSlots(sim), sim.gridOrder);
  assert.equal(timer(sim), 0);
  assert.ok(sim.drivers.every((d) => d.speedKmh === 0 && d.tyreLife === 100));
  run(sim, () => sim.racePhase === 'racing', 220);
  assert.equal(sim.racePhase, 'racing');
});

test('Lap formasi: urutan tiba tetap terjaga saat simulasi 64x (waktu tiba sama)', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  const sim = newSim();
  sim.speedMultiplier = 64;
  run(sim, () => sim.racePhase !== 'formation');
  const at = new Map(sim.drivers.map((d) => [d.id, d.formationAt]));
  assert.equal(new Set(at.values()).size, 1);
  assert.deepEqual(gridSlots(sim), sim.gridOrder);
});

test('Lap formasi: menunggu mobil paling lambat; pemain diam ditaruh terakhir setelah batas waktu', () => {
  const sim = newSim(false);
  sim.manualDriveEnabled = true;
  sim.startIntroCountdown(10, true);
  // Jeda tidak memajukan batas waktu
  sim.speedMultiplier = 0;
  run(sim, () => false, 100);
  sim.speedMultiplier = 1;
  run(sim, () => sim.racePhase !== 'formation', 80 * 20);
  assert.equal(sim.racePhase, 'formation', 'masih menunggu pemain');
  assert.equal(sim.drivers.filter((d) => d.formationAt !== undefined).length, 19);
  run(sim, () => sim.racePhase !== 'formation', 11 * 20);
  assert.equal(sim.racePhase, 'countdown');
  assert.equal(sim.gridOrder![19], 1);
});

test('Lap formasi: restart tidak memakai grid lama; grid rusak ditolak', () => {
  const sim = newSim();
  run(sim, () => sim.racePhase !== 'formation');
  assert.ok(sim.gridOrder);
  sim.startIntroCountdown(10, true);
  assert.equal(sim.gridOrder, null);
  assert.ok(sim.drivers.every((d) => d.formationAt === undefined));
  const ids = sim.drivers.map((d) => d.id);
  for (const bad of [ids.slice(1), [...ids.slice(1), 2], [...ids.slice(1), 99]]) assert.equal(sim.applyGrid(bad), false);
  assert.equal(sim.racePhase, 'formation');
});

test('Online tanpa grid dari room: tidak menetapkan sendiri sebelum batas cadangan', () => {
  const sim = newSim();
  sim.onlineDriverId = 1;
  run(sim, () => sim.drivers.every((d) => d.formationAt !== undefined));
  run(sim, () => false, 20);
  assert.equal(sim.racePhase, 'formation');
  sim.alignFormation(96);
  sim.step(0.05);
  assert.equal(sim.racePhase, 'countdown');
});

test('Chip status: isi dan prioritas', () => {
  const sim = newSim();
  const me = sim.drivers[0];
  const chip = () => chipContent(sim, me, true).text;
  assert.equal(chip(), 'WARM-UP LAP');
  me.formationAt = 1;
  me.gridSlot = 1;
  assert.equal(chip(), 'GRID P2');
  me.boxRequested = true;
  me.trackT = (sim.pitEntryT - 500 / sim.circuitLengthMeters + 1) % 1;
  assert.equal(chip(), 'GRID P2', 'pit ditutup selama lap formasi');
  sim.onlineDriverId = 1;
  assert.equal(chip(), 'GRID', 'online: nomor menunggu grid room');
  sim.onlineDriverId = null;
  sim.racePhase = 'racing';
  assert.equal(chip(), 'PIT 500 m');
  assert.equal(chipContent(sim, me, false).text, 'RACE', 'tanpa manual tidak perlu mengarahkan ke pit');
  me.bodyDamage = 100;
  assert.equal(chip(), 'AUTO PIT');
  me.bodyDamage = 0;
  me.boxRequested = false;
  sim.racePhase = 'countdown';
  assert.equal(chip(), 'GRID');
  sim.racePhase = 'racing';
  assert.equal(chip(), 'RACE');
  sim.onlineDriverId = 1;
  const other = sim.drivers[1];
  other.isRemotePeer = true;
  other.lap = sim.totalLaps + 1;
  other.finishedAt = Date.now() - 15_000;
  sim.step(0.05);
  assert.deepEqual([chip(), chipContent(sim, me, true).icon], ['45s', 'flag']);
  me.lap = sim.totalLaps + 1;
  me.finishedAt = Date.now();
  me.boxRequested = true;
  assert.equal(chip(), 'P2', 'permintaan pit lama tidak menutupi chip finis');
});

test('Muat simpanan saat lap formasi: langsung balapan, posisi simpanan tidak diganti grid', () => {
  const saved = newSim(false);
  saved.setTotalLaps(10);
  saved.racePhase = 'racing';
  saved.drivers[4].lap = 6;
  const sim = newSim();
  sim.drivers[0].formationAt = 1;
  assert.ok(sim.deserialize(saved.serialize()));
  assert.equal(sim.racePhase, 'racing');
  sim.step(0.05);
  assert.equal(sim.drivers[4].lap, 6);
  assert.ok(sim.drivers.every((d) => d.formationAt === undefined));
});

test('Hujan: kelebatan mengikuti pilihan cuaca', () => {
  const sim = newSim(false);
  const level = (w: 'dry' | 'light' | 'heavy') => {
    sim.setWeather(w);
    return rainIntensity(sim.rainPct);
  };
  assert.equal(level('dry'), 0);
  assert.equal(level('heavy'), 1);
  assert.ok(level('light') > 0.2 && level('light') < 0.6);
  sim.toggleRain();
  assert.equal(rainIntensity(sim.rainPct), 0);
});

/** Server tiruan yang meneruskan baris sync antar beberapa klien, seperti LobbyFn. */
function relay(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 1_800_000_000_000 });
  const rows = new Map<string, Json>();
  const rooms: Json[] = [{ roomCode: ROOM, hostSessionId: 'host', startedAt: Date.now() }];
  const storage = { getItem: () => null, setItem: () => undefined };
  Object.assign(globalThis, {
    sessionStorage: storage,
    localStorage: storage,
    window: { setInterval, clearInterval, location: { protocol: 'https:', search: '' } },
    fetch: async (url: string, init?: { body?: string }) => {
      const body = init?.body ? (JSON.parse(init.body) as Json) : {};
      if (url.endsWith('/lobby/sync')) rows.set(String(body.sessionId), { ...body, updatedAt: Date.now() });
      const reply = url.includes('/lobby/state') ? { users: [], rooms } : { peers: [...rows.values()] };
      return { ok: true, json: async () => JSON.parse(JSON.stringify({ ...reply, serverNow: Date.now() })) as Json };
    },
  });
  const flush = async () => {
    for (let i = 0; i < 30; i++) await Promise.resolve();
  };
  const join = async (sid: string, driverId: number, sim = newSim()) => {
    const mp = new MultiplayerService();
    Object.assign(mp, { httpSessionId: sid });
    await mp.connectLobby(sid, { onState: () => undefined, onInvite: () => undefined });
    await flush();
    mp.startHttpRaceSync(ROOM, sim, () => driverId);
    await flush();
    return { mp, sim };
  };
  /** Waktu jalan 250 ms per putaran; tiap layar menghitung simulasinya sendiri. */
  const play = async (sims: RaceSimulation[], until: () => boolean, maxSec = 120) => {
    for (let i = 0; i < maxSec * 4 && !until(); i++) {
      for (const s of sims) for (let j = 0; j < 5; j++) s.step(0.05);
      t.mock.timers.tick(250);
      await flush();
    }
  };
  return { rows, rooms, join, play };
}

test('Online: urutan AI beda di tiap layar, tapi grid dan hitung mundurnya sama', async (t) => {
  const { join, play } = relay(t);
  const a = await join('host', 1);
  const other = newSim();
  other.drivers[19].totalProgress += 0.6;
  other.drivers[19].trackT = (other.drivers[19].trackT + 0.6) % 1;
  const b = await join('zz', 3, other);
  await play([a.sim, b.sim], () => a.sim.racePhase !== 'formation' && b.sim.racePhase !== 'formation');
  assert.ok(a.sim.gridOrder);
  assert.deepEqual(b.sim.gridOrder, a.sim.gridOrder);
  assert.deepEqual(gridSlots(b.sim), gridSlots(a.sim));
  await play([a.sim, b.sim], () => false, 2);
  assert.ok(Math.abs(timer(a.sim) - timer(b.sim)) < 0.4, `${timer(a.sim)} vs ${timer(b.sim)}`);
});

test('Online: waktu kualifikasi AI beda di tiap layar, tapi hasil dan gridnya sama dengan milik host', async (t) => {
  const { rows, join, play } = relay(t);
  const make = (factor: number) => {
    const sim = newSim(false);
    sim.worldTrackLengthMeters = 2400;
    sim.startIntroCountdown(10, true, 1);
    sim.drivers.forEach((d) => (d.ersBattery = 5 * factor * (d.id % 7)));
    return sim;
  };
  const a = await join('host', 1, make(1));
  const b = await join('zz', 3, make(2));
  await play([a.sim, b.sim], () => a.sim.qualiClosed && b.sim.qualiClosed);
  await play([a.sim, b.sim], () => false, 1);
  assert.deepEqual(b.sim.qualiResult(), a.sim.qualiResult());
  assert.equal(a.sim.drivers[2].qualiMs, rows.get('zz')!.qualiMs, 'waktu pemain lain dari layarnya sendiri');
  await play([a.sim, b.sim], () => a.sim.racePhase === 'countdown' && b.sim.racePhase === 'countdown');
  assert.deepEqual(b.sim.gridOrder, a.sim.gridOrder);
  assert.deepEqual(a.sim.qualiStandings().map((d) => d.id), a.sim.gridOrder);
});

test('Online: menunggu pemain lain menyelesaikan lap formasinya', async (t) => {
  const { join, play } = relay(t);
  const a = await join('host', 1);
  const idle = newSim(false);
  idle.manualDriveEnabled = true;
  idle.manualDriverId = 3;
  idle.startIntroCountdown(10, true);
  const b = await join('zz', 3, idle);
  await play([a.sim, b.sim], () => a.sim.racePhase !== 'formation', 80);
  assert.equal(a.sim.racePhase, 'formation');
  await play([a.sim, b.sim], () => a.sim.racePhase !== 'formation' && b.sim.racePhase !== 'formation', 30);
  assert.equal(a.sim.gridOrder![19], 3);
  assert.deepEqual(b.sim.gridOrder, a.sim.gridOrder);
});

test('Online: host keluar, sessionId terkecil yang menetapkan grid', async (t) => {
  const { join, play } = relay(t);
  const b = await join('bbb', 3);
  const c = await join('ccc', 5);
  await play([b.sim, c.sim], () => c.sim.racePhase !== 'formation' && b.sim.racePhase !== 'formation');
  assert.deepEqual(c.sim.gridOrder, b.sim.gridOrder);
  assert.ok(timer(b.sim) < 10 && b.sim.drivers.every((d) => d.formationAt !== undefined), 'bukan dari batas cadangan');
});

const reversed = Array.from({ length: 20 }, (_, i) => 20 - i);
const hostRow = (over: Json): Json => ({ sessionId: 'host', name: 'Host', trackT: 0.5, laneOffset: 0, speedKmh: 0, lap: 1, totalProgress: -0.01, tyreCompound: 'M', driverId: 1, updatedAt: Date.now(), grid: reversed, ...over });

for (const [agoSec, phase] of [[3, 'countdown'], [40, 'racing']] as const) {
  test(`Online: pemain yang telat masuk langsung ${phase} dengan grid room`, async (t) => {
    const { rows, rooms, join } = relay(t);
    rooms[0].startedAt = Date.now() - 100_000;
    rows.set('host', hostRow({ gridAt: Date.now() - agoSec * 1000 }));
    const { sim } = await join('zz', 3);
    assert.deepEqual(sim.gridOrder, reversed);
    sim.step(0.05);
    sim.step(0.05);
    assert.equal(sim.racePhase, phase);
  });
}

test('Online: grid room yang datang setelah urutan cadangan tetap dipakai', async (t) => {
  const { rows, join, play } = relay(t);
  const { sim } = await join('zz', 3);
  await play([sim], () => sim.racePhase === 'countdown');
  assert.notDeepEqual(sim.gridOrder, reversed);
  rows.set('host', hostRow({ gridAt: Date.now() - 1000 }));
  await play([sim], () => false, 1);
  assert.equal(sim.racePhase, 'countdown');
  assert.deepEqual(sim.gridOrder, reversed);
});

test('Online: grid dari penonton diabaikan', async (t) => {
  const { rows, join, play } = relay(t);
  rows.set('aaa', hostRow({ sessionId: 'aaa', lap: 200, driverId: 0, gridAt: Date.now() }));
  const { sim } = await join('zz', 3);
  await play([sim], () => false, 1);
  assert.equal(sim.racePhase, 'formation');
});

test('Online: grid balapan sebelumnya diabaikan', async (t) => {
  const { rows, join, play } = relay(t);
  rows.set('host', hostRow({ gridAt: Date.now() - 60_000, formationAt: Date.now() - 70_000 }));
  const { sim } = await join('zz', 3);
  await play([sim], () => false, 2);
  assert.equal(sim.racePhase, 'formation');
  assert.equal(sim.drivers[0].formationAt, undefined);
  assert.equal(rows.get('zz')!.grid, undefined);
});
