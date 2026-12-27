import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { RaceSimulation } from '../src/engine/RaceSimulation';
import { MultiplayerService } from '../src/services/MultiplayerService';
import { allReady, OnlineLobby } from '../src/features/lobby/OnlineLobby';
import { freeDriver } from '../src/features/garage/Garage';

type Json = Record<string, unknown>;
const ROOM = 'ABC123';

/** Peramban tiruan: jam dan interval dijalankan tes, server menjawab lewat `server`. */
function fakeBrowser(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 1_800_000_000_000 });
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  const server = { peers: [] as Json[], rooms: [] as Json[], users: [] as Json[], offline: false, sent: [] as Json[], beats: [] as Json[], roomWrites: [] as Json[] };
  const location = { protocol: 'https:', href: `https://pitrace.test/?room=${ROOM}&circuit=spa`, search: `?room=${ROOM}&circuit=spa` };
  const history = { replaceState: (_s: unknown, _t: string, url: URL) => void Object.assign(location, { href: url.href, search: url.search }) };
  Object.assign(globalThis, {
    sessionStorage: storage,
    localStorage: storage,
    window: { setInterval, clearInterval, location, history },
    fetch: async (url: string, init?: { body?: string }) => {
      if (server.offline) throw new Error('offline');
      const body = init?.body ? (JSON.parse(init.body) as Json) : {};
      if (url.endsWith('/lobby/sync')) server.sent.push(body);
      if (url.endsWith('/lobby/heartbeat')) server.beats.push(body);
      if (url.endsWith('/lobby/room')) server.roomWrites.push(body);
      const reply = url.includes('/lobby/state') ? { users: server.users, rooms: server.rooms } : { peers: server.peers };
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
  return { server, wait, flush, location };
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
  sim.startIntroCountdown(10, true);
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
  sim.startIntroCountdown(10, true);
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
  const races: unknown[] = [];
  const garage = {
    driverId: 1,
    playerName: 'Kay',
    taken: new Map<number, string>(),
    moveTo() {},
    setTaken(taken: Map<number, string>, yieldSeat: boolean) {
      this.taken = taken;
      const moved = yieldSeat && taken.has(this.driverId);
      if (moved) this.driverId = freeDriver(this.driverId, taken);
      return moved;
    },
    weather: 'dry',
    setWeather(w: string) {
      this.weather = w;
    },
    render: () => undefined,
  };
  const classes = new Set(['hidden']);
  const el = { classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c), contains: (c: string) => classes.has(c), toggle: () => false }, querySelector: () => null };
  Object.assign(globalThis, { document: { getElementById: () => null } });
  let mp!: MultiplayerService;
  const ui = new OnlineLobby(el as unknown as HTMLElement, el as unknown as HTMLElement, (mp = new MultiplayerService()), {
    onCreateOrJoin: async () => null,
    onHttpRoomEnter: (race) => {
      entered.push(race.roomCode);
      races.push(race);
    },
    garage: garage as never,
    onLeaveRace: () => undefined,
    getCurrentCircuit: () => 'monza',
    getDefaultLaps: () => 5,
    getDefaultQualiLaps: () => 1,
  });
  Object.assign(ui, { mountShellOnce: () => undefined, patchDynamicSections: () => undefined });
  return { ui, mp, entered, races, garage, inner: ui as unknown as { feedbackMsg: string; isRoomHost: boolean } };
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

const guest = (over: Json): Json => ({ sessionId: 'sid_guest', name: 'Budi', status: 'in_room', roomCode: ROOM, roomId: ROOM, circuitId: 'spa', driverId: 5, ready: false, ...over });

test('Room: tamu yang masuk ke pembalap terpakai dipindah, dan pilihan host sampai ke balapan', async (t) => {
  const { server, wait, flush } = fakeBrowser(t);
  server.users = [guest({ driverId: 1 }), guest({ sessionId: 'zz', driverId: 2 })];
  server.rooms = [{ ...room(0), weather: 'heavy', timeOfDay: 'night' }];
  const { ui, garage, entered, races } = lobbyUi();
  ui.handleIncomingUrlInvite();
  await flush();
  assert.equal(garage.driverId, 3, 'kursi 1 dan 2 sudah dipakai');
  assert.deepEqual(entered, []);
  server.rooms = [{ ...room(Date.now()), qualiLaps: 3, weather: 'heavy', timeOfDay: 'night' }];
  await wait(2500);
  assert.deepEqual(races, [{ roomCode: ROOM, circuitId: 'spa', totalLaps: 5, qualiLaps: 3, weather: 'heavy', timeOfDay: 'night', spectating: false }]);
});

test('Room: kursi tamu dipastikan sebelum ia terlihat di room', async (t) => {
  const { server, flush } = fakeBrowser(t);
  server.users = [guest({ driverId: 1 })];
  server.rooms = [room(0)];
  const { ui } = lobbyUi();
  ui.handleIncomingUrlInvite();
  await flush();
  const inRoom = server.beats.filter((b) => b.roomCode === ROOM);
  assert.ok(inRoom.length > 0);
  assert.ok(inRoom.every((b) => b.driverId === 2), JSON.stringify(inRoom.map((b) => b.driverId)));
});

test('Room: host yang memuat ulang halaman tetap host, dengan pengaturan room-nya', async (t) => {
  const { server, flush } = fakeBrowser(t);
  const { ui, mp, inner } = lobbyUi();
  sessionStorage.setItem('pitwall_http_sid', 'sid_host');
  Object.assign(mp, { httpSessionId: 'sid_host' });
  for (const startedAt of [0, Date.now()]) {
    server.rooms = [{ ...room(startedAt), hostSessionId: 'sid_host', totalLaps: 12, weather: 'heavy' }];
    ui.handleIncomingUrlInvite();
    await flush();
    assert.equal(inner.isRoomHost, true, `startedAt ${startedAt}`);
    assert.deepEqual(server.roomWrites, [], 'room dan waktu start tidak ditimpa saat masuk ulang');
  }
  ui.onRaceFinished();
  await flush();
  const { totalLaps, weather, started } = server.roomWrites.at(-1)!;
  assert.deepEqual([totalLaps, weather, started], [12, 'heavy', false]);
});

test('Room: membuat room mencatatnya di alamat halaman, jadi muat ulang mengembalikan host', async (t) => {
  const { server, flush, location } = fakeBrowser(t);
  Object.assign(location, { href: 'https://pitrace.test/', search: '' });
  const { ui, inner } = lobbyUi();
  await ui.open();
  await (inner as unknown as { ensureHostedRoom(): Promise<boolean> }).ensureHostedRoom();
  await flush();
  const { roomCode, sessionId } = server.roomWrites.at(-1)!;
  assert.equal(new URLSearchParams(location.search).get('room'), roomCode);

  // Halaman dimuat ulang: objek baru, alamat & sessionStorage sama
  server.rooms = [{ ...room(0), roomCode, roomId: roomCode, hostSessionId: sessionId }];
  const again = lobbyUi();
  again.ui.handleIncomingUrlInvite();
  await flush();
  assert.equal(again.inner.isRoomHost, true);
});

test('Link undangan: room sudah bubar, alamat dibersihkan supaya muat ulang kembali ke menu awal', async (t) => {
  const { server, flush, location } = fakeBrowser(t);
  Object.assign(location, { href: 'https://pitrace.test/?room=HILANG&circuit=monza', search: '?room=HILANG&circuit=monza' });
  server.rooms = [];
  const { ui, inner } = lobbyUi();
  ui.handleIncomingUrlInvite();
  await flush();
  assert.match(inner.feedbackMsg, /HILANG/);
  assert.equal(location.search, '');
});

test('Room: penonton kembali sebagai pemain di kursi kosong setelah balapan', async (t) => {
  const { server, wait, flush } = fakeBrowser(t);
  server.rooms = [room(Date.now())];
  server.users = [guest({ driverId: 1 })];
  const { ui, mp, entered } = lobbyUi();
  ui.handleIncomingUrlInvite();
  await flush();
  mp.driverId = 0; // seperti enterHttpRoom(..., spectating)
  ui.onRaceFinished();
  assert.equal(mp.driverId, 2);
  server.rooms = [room(Date.now() + 1)];
  await wait(2500);
  assert.equal(entered.length, 2, 'ikut balapan berikutnya');
});

test('Online: laporan pemain lain yang berhenti datang ditandai', async (t) => {
  const { server, wait, flush } = fakeBrowser(t);
  const mp = await lobby();
  const sim = newSim();
  server.peers = [peer({ driverId: 8, speedKmh: 200 })];
  mp.startHttpRaceSync(ROOM, sim, () => 1);
  await flush();
  const car = sim.drivers[7];
  assert.equal(car.peerStale, false);
  await wait(3000);
  assert.equal(car.peerStale, true);
});

test('Room: host memulai otomatis hanya setelah semua siap; penonton tidak menahan', async (t) => {
  const { server, wait, flush } = fakeBrowser(t);
  server.rooms = [room(0)];
  const { ui, mp, entered, inner } = lobbyUi();
  ui.handleIncomingUrlInvite();
  await flush();
  inner.isRoomHost = true;
  mp.updateProfile({ ready: true });
  await wait(2500);
  assert.deepEqual(entered, [], 'sendirian belum mulai');
  server.users = [guest({}), guest({ sessionId: 'penonton', driverId: 0 })];
  await wait(2500);
  assert.deepEqual(entered, [], 'tamu belum siap');
  server.users = [guest({ ready: true }), guest({ sessionId: 'penonton', driverId: 0 })];
  await wait(2500);
  assert.deepEqual(entered, [ROOM]);
  assert.equal(server.roomWrites.at(-1)?.started, true);
  assert.equal(mp.ready, false, 'siap hanya berlaku satu balapan');
  assert.equal(allReady(true, [{ ready: true }, {}]), false, 'versi lama tanpa field = belum siap');
});

test('Online: tiap pemain memakai pembalap pilihannya, bentrok pindah ke mobil bebas, penonton tidak memesan mobil', async (t) => {
  const { server, wait, flush } = fakeBrowser(t);
  const mp = await lobby();
  const sim = newSim();
  sim.startIntroCountdown(10, true);
  server.peers = [peer({ driverId: 8 }), peer({ sessionId: 'b', name: 'B', driverId: 1 })];
  mp.startHttpRaceSync(ROOM, sim, () => 1);
  await flush();
  const remote = () => sim.drivers.filter((d) => d.isRemotePeer).map((d) => d.id);
  assert.equal(server.sent[0].driverId, 1);
  assert.equal(remote().length, 2);
  assert.ok(remote().includes(8) && !remote().includes(1), String(remote()));
  server.peers = [peer({ driverId: 12 })];
  await wait(500);
  assert.deepEqual(remote(), [12], 'pilihan baru menggantikan yang lama');

  mp.stopHttpRaceSync(sim);
  server.peers = [peer({ driverId: 1 })];
  mp.startHttpRaceSync(ROOM, sim, () => 1, undefined, undefined, undefined, true);
  await flush();
  assert.deepEqual(remote(), [1]);
  assert.equal(server.sent.at(-1)?.driverId, 0);
});

test('Online: kualifikasi pemain lain selesai menurut layarnya sendiri, bukan posisi proyeksi', async (t) => {
  const { server, wait, flush } = fakeBrowser(t);
  const mp = await lobby();
  const sim = newSim();
  sim.startIntroCountdown(10, true, 1);
  const me = sim.drivers[0];
  const almost = { driverId: 3, speedKmh: 300, trackT: 0.9999, totalProgress: 0.9999, updatedAt: Date.now() - 1000 };
  server.peers = [peer(almost)];
  Object.assign(me, { pitState: 'track', totalProgress: 0.99999, trackT: 0.99999, speedKmh: 300 });
  mp.startHttpRaceSync(ROOM, sim, () => me.id);
  await flush();
  const rival = sim.drivers.find((d) => d.isRemotePeer)!;
  assert.ok(rival.totalProgress >= 1, 'proyeksinya sudah lewat garis');
  assert.equal(sim.qualiDone(rival), false);
  assert.ok((server.sent[0].totalProgress as number) < 1, 'posisi sendiri tidak dikirim melewati garis sebelum waktunya ada');

  server.peers = [peer({ ...almost, trackT: 0.001, totalProgress: 1.001, qualiMs: 80_000 })];
  await wait(250);
  assert.equal(sim.qualiDone(rival), true);
  assert.equal(rival.qualiMs, 80_000);
});
