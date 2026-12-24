import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { RaceSimulation } from '../src/engine/RaceSimulation';
import { MultiplayerService } from '../src/services/MultiplayerService';
import { OnlineLobby } from '../src/features/lobby/OnlineLobby';

type Json = Record<string, unknown>;
const ROOM = 'ABC123';

/** Peramban tiruan: jam dan interval dijalankan tes, server menjawab lewat `server`. */
function fakeBrowser(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 1_800_000_000_000 });
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  const server = { peers: [] as Json[], rooms: [] as Json[], offline: false, sent: [] as Json[], roomWrites: [] as Json[] };
  Object.assign(globalThis, {
    sessionStorage: storage,
    localStorage: storage,
    window: { setInterval, clearInterval, location: { protocol: 'https:', search: `?room=${ROOM}&circuit=spa` } },
    fetch: async (url: string, init?: { body?: string }) => {
      if (server.offline) throw new Error('offline');
      const body = init?.body ? (JSON.parse(init.body) as Json) : {};
      if (url.endsWith('/lobby/sync')) server.sent.push(body);
      if (url.endsWith('/lobby/room')) server.roomWrites.push(body);
      const reply = url.includes('/lobby/state') ? { users: [], rooms: server.rooms } : { peers: server.peers };
      return { ok: true, json: async () => ({ ...reply, serverNow: Date.now() }) };
    },
  });
  const flush = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  const wait = async (ms: number) => {
    for (let left = ms; left > 0; left -= 250) {
      t.mock.timers.tick(Math.min(250, left));
      await flush();
    }
  };
  return { server, wait, flush };
}

const newSim = () => new RaceSimulation(() => undefined, () => undefined);
const countdown = (sim: RaceSimulation) => (sim as unknown as { countdownTimer: number }).countdownTimer;
const room = (startedAt: number): Json => ({ roomCode: ROOM, roomId: ROOM, circuitId: 'spa', players: 2, started: startedAt > 0, startedAt, totalLaps: 5 });
const peer = (over: Json): Json => ({ sessionId: 'sid_guest', name: 'Guest', trackT: 0.5, laneOffset: 0, speedKmh: 0, lap: 1, totalProgress: 0, tyreCompound: 'M', updatedAt: Date.now(), ...over });

async function lobby() {
  const mp = new MultiplayerService();
  await mp.connectLobby('Kay', { onState: () => undefined, onInvite: () => undefined });
  return mp;
}

test('Online rematch: finis balapan lama milik tamu tidak ikut balapan baru', async (t) => {
  const { server, wait, flush } = fakeBrowser(t);
  const mp = await lobby();
  const sim = newSim();
  sim.startIntroCountdown(10);
  // Balapan lama 5 lap, balapan baru 10 lap: lap 6 milik tamu juga tidak boleh terbaca sebagai lap 6 balapan baru
  sim.setTotalLaps(10);
  server.peers = [peer({ lap: 6, finishedAt: Date.now() - 90_000 })];
  mp.startHttpRaceSync(ROOM, sim, () => 1);
  await flush();
  assert.equal(sim.drivers.filter((d) => d.isRemotePeer).length, 0);

  await wait(1000);
  server.peers = [peer({ lap: 1, finishedAt: 0 })];
  await wait(500);
  assert.equal(sim.drivers.filter((d) => d.isRemotePeer).length, 1, 'tamu yang ikut lagi masuk ke balapan');

  sim.setTotalLaps(5);
  server.peers = [peer({ lap: 6, finishedAt: Date.now() })];
  await wait(500);
  assert.ok(sim.drivers.find((d) => d.isRemotePeer)?.finishedAt, 'finis di balapan ini tetap diterima');
});

test('Online rematch: hitung mundur host tidak disamakan ke start balapan lama', async (t) => {
  const { server, wait, flush } = fakeBrowser(t);
  server.rooms = [room(Date.now() - 300_000)];
  const mp = await lobby();
  const sim = newSim();
  sim.startIntroCountdown(10);
  mp.registerHostedRoom(ROOM, ROOM, 'spa', 2, true, 5);
  mp.startHttpRaceSync(ROOM, sim, () => 1);
  await flush();
  assert.ok(countdown(sim) < 1, `lampu start dilewati (${countdown(sim)} dtk)`);

  server.rooms = [room(Date.now())];
  await wait(3000);
  assert.ok(Math.abs(countdown(sim) - 3) < 0.5, `ikut start yang baru (${countdown(sim)} dtk)`);

  // Race Again: start yang sama sudah terpakai
  await wait(60_000);
  mp.forgetRaceStart();
  sim.reset();
  await wait(500);
  assert.ok(countdown(sim) < 1, `Race Again melewati lampu start (${countdown(sim)} dtk)`);
});

test('Online: mobil yang mundur tidak diproyeksikan maju di layar lain', async (t) => {
  const { server, flush } = fakeBrowser(t);
  const mp = await lobby();
  const sim = newSim();
  const me = sim.drivers[0];
  me.speedKmh = 25;
  sim.car.id = me.id;
  sim.car.reverse = true;
  mp.startHttpRaceSync(ROOM, sim, () => me.id);
  await flush();
  assert.equal(server.sent[0].speedKmh, 0);
  assert.equal(server.sent[0].trackT, me.trackT);
});

/** Lobi tanpa tampilan: hanya alur masuk room yang dites. */
function lobbyUi() {
  const entered: string[] = [];
  const classes = new Set(['hidden']);
  const el = { classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c), contains: (c: string) => classes.has(c), toggle: () => false }, querySelector: () => null };
  Object.assign(globalThis, { document: { getElementById: () => null } });
  const ui = new OnlineLobby(el as unknown as HTMLElement, el as unknown as HTMLElement, new MultiplayerService(), {
    onCreateOrJoin: async () => null,
    onHttpRoomEnter: (code) => entered.push(code),
    onLeaveRace: () => undefined,
    getCurrentCircuit: () => 'monza',
    getDefaultLaps: () => 5,
  });
  Object.assign(ui, { mountShellOnce: () => undefined, patchDynamicSections: () => undefined });
  return { ui, entered, inner: ui as unknown as { feedbackMsg: string; isRoomHost: boolean } };
}

test('Link undangan: polling lobi pertama gagal, room tetap dimasuki saat daftar room tiba', async (t) => {
  const { server, wait, flush } = fakeBrowser(t);
  server.offline = true;
  server.rooms = [room(Date.now())];
  const { ui, entered, inner } = lobbyUi();
  ui.handleIncomingUrlInvite();
  await flush();
  assert.equal(inner.feedbackMsg, '', 'belum boleh bilang room tidak ada');
  server.offline = false;
  await wait(2500);
  assert.deepEqual(entered, [ROOM]);
});

test('Link undangan: menutup lobi saat masih menghubungkan membatalkan undangan', async (t) => {
  const { server, wait } = fakeBrowser(t);
  server.offline = true;
  server.rooms = [room(Date.now())];
  const { ui, entered } = lobbyUi();
  ui.handleIncomingUrlInvite();
  ui.close();
  server.offline = false;
  await wait(5000);
  assert.deepEqual(entered, []);
});

test('Balapan selesai: tamu ikut saat host memulai lagi, bukan masuk ulang ke balapan lama', async (t) => {
  const { server, wait, flush } = fakeBrowser(t);
  server.rooms = [room(Date.now())];
  const { ui, entered } = lobbyUi();
  ui.handleIncomingUrlInvite();
  await flush();
  assert.equal(entered.length, 1);
  ui.onRaceFinished();
  await wait(5000);
  assert.equal(entered.length, 1, 'balapan lama tidak dimasuki lagi');
  server.rooms = [room(Date.now())];
  await wait(2500);
  assert.equal(entered.length, 2);
});

test('Balapan selesai: host membuka lagi room untuk pemain baru', async (t) => {
  const { server, flush } = fakeBrowser(t);
  server.rooms = [room(Date.now())];
  const { ui, inner } = lobbyUi();
  ui.handleIncomingUrlInvite();
  await flush();
  inner.isRoomHost = true;
  ui.onRaceFinished();
  await flush();
  assert.equal(server.roomWrites.at(-1)?.started, false);
});

test('Balapan ditutup sebelum finis: posisi lama tidak dikirim sebagai peserta', async (t) => {
  const { server, flush } = fakeBrowser(t);
  const mp = await lobby();
  const sim = newSim();
  sim.drivers[0].lap = 4;
  sim.racePhase = 'finished';
  mp.startHttpRaceSync(ROOM, sim, () => sim.drivers[0].id);
  await flush();
  assert.equal(server.sent[0].lap, 200, 'baris penonton, dilewati semua layar');
});
