import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanPlayerName } from '../src/core/config';
import { RaceSimulation } from '../src/engine/RaceSimulation';

test('RaceSimulation menginisialisasi 20 pembalap dan 2 pemain tim', () => {
  const sim = new RaceSimulation();
  assert.equal(sim.drivers.length, 20);
  assert.equal(sim.racePhase, 'countdown');
  const players = sim.drivers.filter((d) => d.isPlayer);
  assert.equal(players.length, 2);
});

test('Skala 1:1 membedakan progres lap Monza (5793m) vs Monaco (3337m)', () => {
  const monza = new RaceSimulation();
  monza.racePhase = 'racing';
  monza.manualDriveEnabled = false;
  monza.circuitLengthMeters = 5793;
  monza.drivers[0].speedKmh = 290;

  const monaco = new RaceSimulation();
  monaco.racePhase = 'racing';
  monaco.manualDriveEnabled = false;
  monaco.circuitLengthMeters = 3337;
  monaco.drivers[0].speedKmh = 290;

  const t0Monza = monza.drivers[0].totalProgress;
  const t0Monaco = monaco.drivers[0].totalProgress;
  monza.step(0.05);
  monaco.step(0.05);

  assert.ok(
    monaco.drivers[0].totalProgress - t0Monaco > monza.drivers[0].totalProgress - t0Monza,
    'Monaco (lebih pendek) harus punya progress lap lebih besar'
  );
});

test('Tanpa throttle mobil manual mengalami perlambatan natural dan Safety Car membatasi laju', () => {
  const sim = new RaceSimulation();
  sim.racePhase = 'racing';
  sim.manualDriveEnabled = true;
  sim.manualDriverId = sim.drivers[0].id;
  sim.drivers[0].speedKmh = 250;
  sim.setManualInput(sim.drivers[0].id, 0, 0, 0);
  sim.step(0.5);
  assert.ok(sim.drivers[0].speedKmh < 250, `Tanpa throttle kecepatan harus turun (${sim.drivers[0].speedKmh})`);

  sim.manualDriveEnabled = false;
  sim.drivers[0].speedKmh = 290;
  sim.toggleSafetyCar();
  for (let i = 0; i < 20; i++) sim.step(0.05);
  assert.ok(sim.drivers[0].speedKmh < 190, `Safety Car harus menurunkan kecepatan (${sim.drivers[0].speedKmh})`);
});

test('deserialize melakukan clamp nilai rusak/NaN agar aman dari tampering', () => {
  const sim = new RaceSimulation();
  const snap = JSON.parse(sim.serialize());
  snap.drivers[0].tyreLife = 9999;
  snap.drivers[0].fuelKg = -50;
  snap.drivers[0].tyreCompound = 'INVALID';
  const ok = sim.deserialize(JSON.stringify(snap));
  assert.equal(ok, true);
  assert.equal(sim.drivers[0].tyreLife, 100);
  assert.equal(sim.drivers[0].fuelKg, 0.5);
  assert.equal(sim.drivers[0].tyreCompound, 'M');
});

function manualSim(curvaturePerLap: number, speedKmh: number) {
  const sim = new RaceSimulation();
  sim.racePhase = 'racing';
  sim.manualDriveEnabled = true;
  sim.manualDriverId = sim.drivers[0].id;
  sim.circuitLengthMeters = 5000;
  sim.setTrackCurvature(new Array(200).fill(curvaturePerLap));
  const d = sim.drivers[0];
  d.speedKmh = speedKmh;
  d.laneOffset = 0;
  return { sim, d };
}

test('Handling: grip naik dengan downforce (lebih besar di kecepatan tinggi)', () => {
  assert.ok(RaceSimulation.gripAccel(83, 1) > RaceSimulation.gripAccel(20, 1) * 2);
});

test('Handling: tikungan terlalu cepat membuat mobil melebar (understeer) & kecepatan tergerus', () => {
  // Radius ~80 m (Îº = 2Ï€Â·10/5000) dilalui 300 km/h tanpa setir: jauh di atas grip
  const { sim, d } = manualSim(2 * Math.PI * 10, 300);
  sim.setManualInput(d.id, 0, 1, 0);
  for (let i = 0; i < 10; i++) sim.step(0.05);
  assert.ok(d.laneOffset > 2, `mobil harus melebar ke luar (${d.laneOffset})`);
  assert.ok(d.speedKmh < 300, `scrub ban harus mengurangi kecepatan (${d.speedKmh})`);
});

test('Handling: di dalam batas grip, setir ke dalam menahan jalur', () => {
  // Radius ~800 m di 200 km/h â‰ˆ 0.4 g: masih dalam grip
  const { sim, d } = manualSim(2 * Math.PI, 200);
  // Setir pas dengan gaya tikung (vÂ²Îº / grip â‰ˆ 0.123), tanpa bantuan otomatis
  sim.setManualInput(d.id, -(((200 / 3.6) ** 2) * (2 * Math.PI / 5000)) / RaceSimulation.gripAccel(200 / 3.6, 1), 0.3, 0);
  d.speedKmh = 200;
  for (let i = 0; i < 40; i++) sim.step(0.05);
  assert.ok(Math.abs(d.laneOffset) < 2.5, `mobil harus bertahan dekat jalur (${d.laneOffset})`);
});

test('AI mengerem untuk tikungan tajam di depan', () => {
  const sim = new RaceSimulation();
  sim.racePhase = 'racing';
  sim.manualDriveEnabled = false;
  sim.circuitLengthMeters = 5000;
  sim.setTrackCurvature(new Array(200).fill(2 * Math.PI * 25)); // radius ~32 m
  const ai = sim.drivers[5];
  ai.speedKmh = 290;
  for (let i = 0; i < 40; i++) sim.step(0.05);
  assert.ok(ai.speedKmh < 150, `AI harus melambat di tikungan tajam (${ai.speedKmh})`);
});

test('Handling: setelah setir dilepas di trek lurus, mobil tidak diluruskan otomatis', () => {
  const { sim, d } = manualSim(0, 200);
  sim.setManualInput(d.id, 1, 0.5, 0);
  for (let i = 0; i < 4; i++) sim.step(0.05);
  sim.setManualInput(d.id, 0, 0.5, 0);
  for (let i = 0; i < 6; i++) sim.step(0.05);
  const lat = d.lateralVelocity;
  for (let i = 0; i < 10; i++) sim.step(0.05);
  assert.ok(lat > 0.5, `mobil harus masih bergerak menyamping (${lat})`);
  assert.ok(d.lateralVelocity >= lat * 0.95, `arah tidak boleh kembali lurus sendiri (${lat} -> ${d.lateralVelocity})`);
});

test('Setir progresif: ketuk singkat hanya membelokkan sedikit, tahan lama = lock penuh', () => {
  const { sim, d } = manualSim(0, 150);
  sim.setManualInput(d.id, 1, 0.5, 0);
  sim.step(0.1);
  const shortTapLat = d.lateralVelocity;
  for (let i = 0; i < 10; i++) sim.step(0.1);
  assert.ok(shortTapLat < d.lateralVelocity / 5, `ketuk singkat harus jauh lebih halus (${shortTapLat} vs ${d.lateralVelocity})`);
});

test('Grip ban: kompon soft & suhu ideal lebih mencengkeram dari hard dingin; kerb di antara aspal & rumput', () => {
  assert.ok(RaceSimulation.tyreGrip('S', 95, 1) > RaceSimulation.tyreGrip('H', 70, 1));
  const sim = new RaceSimulation();
  sim.trackHalfWidth = 6;
  assert.equal(sim.surfaceAt(0), 'asphalt');
  assert.equal(sim.surfaceAt(6.2), 'kerb');
  assert.equal(sim.surfaceAt(-9), 'grass');
});

test('Rumput: grip di bawah aspal tapi masih bisa dikendalikan, rem lebih panjang, tanpa tembok kecepatan', () => {
  const grass = RaceSimulation.surfaceGripAccel('grass', 55, 1);
  const asphalt = RaceSimulation.surfaceGripAccel('asphalt', 55, 1);
  assert.ok(grass < asphalt * 0.6, 'rumput harus jelas lebih licin');
  assert.ok(grass > asphalt * 0.3, 'rumput tidak boleh licin total');

  const onAsphalt = manualSim(0, 200);
  const onGrass = manualSim(0, 200);
  onGrass.d.laneOffset = onGrass.sim.trackHalfWidth + 3;
  for (const { sim, d } of [onAsphalt, onGrass]) {
    sim.setManualInput(d.id, 0, 0, 1);
    for (let i = 0; i < 20; i++) sim.step(0.05);
  }
  assert.ok(onGrass.d.speedKmh > onAsphalt.d.speedKmh + 15, `rem di rumput harus lebih panjang (${onGrass.d.speedKmh} vs ${onAsphalt.d.speedKmh})`);
  assert.ok(onGrass.d.speedKmh > 120, `tidak boleh ada tembok 95 km/h (${onGrass.d.speedKmh})`);
});

test('i18n: placeholder {var} sama di teks Indonesia & Inggris, dan t() mengisinya', async () => {
  const { EN_KEYS, t, setLang } = await import('../src/core/i18n');
  for (const key of EN_KEYS) {
    const idVars = (key.match(/\{\w+\}/g) ?? []).sort().join();
    setLang('en');
    const enText = t(key);
    const enVars = (enText.match(/\{\w+\}/g) ?? []).sort().join();
    assert.equal(enVars, idVars, `placeholder beda untuk "${key}"`);
    assert.ok(!enText.includes('â€”'), `tanpa em dash: "${enText}"`);
  }
  assert.equal(t('Kode: {code}', { code: 'AB12' }), 'Code: AB12');
  setLang('id');
  assert.equal(t('Kode: {code}', { code: 'AB12' }), 'Kode: AB12');
});

test('Rumput: dari diam, gas penuh tetap bisa jalan meski ban dingin & aus', () => {
  const { sim, d } = manualSim(0, 0);
  d.laneOffset = sim.trackHalfWidth + 3;
  d.tyreCompound = 'H';
  d.tyreTemp = 40;
  d.tyreLife = 20;
  sim.setManualInput(d.id, 0, 1, 0);
  for (let i = 0; i < 60; i++) sim.step(0.05);
  assert.ok(d.speedKmh > 40, `mobil harus bisa melaju di rumput (${d.speedKmh} km/h)`);
});

test('Pit: dua mobil diservis di box bersamaan tetap sama-sama keluar (tidak saling menahan)', () => {
  const sim = new RaceSimulation();
  sim.racePhase = 'racing';
  sim.manualDriveEnabled = false;
  const [a, b] = sim.drivers;
  for (const d of [a, b]) {
    d.pitState = 'pit_box';
    d.pitT = 0.52;
    d.pitTimer = 0.1;
  }
  for (let i = 0; i < 200; i++) sim.step(0.05);
  assert.notEqual(a.pitState, 'pit_box');
  assert.notEqual(b.pitState, 'pit_box');
});

test('Rumput: di 60 fps mobil diam tetap bisa jalan (kecepatan tidak dibulatkan per frame)', () => {
  const { sim, d } = manualSim(0, 0);
  d.laneOffset = sim.trackHalfWidth + 3;
  sim.setManualInput(d.id, 0, 1, 0);
  for (let i = 0; i < 180; i++) sim.step(1 / 60);
  assert.ok(d.speedKmh > 40, `mobil harus melaju dari rumput di 60 fps (${d.speedKmh} km/h)`);
});

test('Pit: setelah servis mobil keluar di ujung pit lane, bukan di dekat pintu masuk', () => {
  const sim = new RaceSimulation();
  sim.racePhase = 'racing';
  sim.manualDriveEnabled = false;
  sim.circuitLengthMeters = 5000;
  sim.pitEntryT = 0.1;
  sim.pitExitT = 0.17;
  sim.pitLaneLengthMeters = 260;
  const d = sim.drivers[0];
  d.trackT = 0.095;
  d.speedKmh = 200;
  d.boxRequested = true;
  let enteredPit = false;
  for (let i = 0; i < 2000 && !(enteredPit && d.pitState === 'track'); i++) {
    sim.step(0.05);
    if (d.pitState !== 'track') enteredPit = true;
  }
  assert.ok(enteredPit, 'mobil harus masuk pit');
  assert.equal(d.pitState, 'track');
  assert.ok(Math.abs(d.trackT - 0.17) < 0.01, `harus keluar di pit exit 0.17 (trackT ${d.trackT})`);
});

test('Tikungan: setir lurus di tikungan = ban tidak menarik ke dalam, mobil melebar ~½·v²κ·t²', () => {
  const { sim, d } = manualSim(60, 230);
  const v = 230 / 3.6;
  const k = Math.abs(sim.curvatureAt(d.trackT));
  sim.setManualInput(d.id, 0, 0, 0);
  const steps = 12;
  for (let i = 0; i < steps; i++) sim.step(0.05);
  const t = steps * 0.05;
  const expected = 0.5 * v * v * k * t * t;
  assert.ok(Math.abs(d.laneOffset) > expected * 0.7, `melebar ${Math.abs(d.laneOffset).toFixed(2)} m, harapan ~${expected.toFixed(2)} m`);
});

test('Online: slot grid berbeda untuk tiap pemain & mobil AI di kotak itu pindah (tidak bertumpuk)', () => {
  const sim = new RaceSimulation();
  const me = sim.drivers.find((d) => d.isPlayer)!;
  sim.assignOnlineGridSlot(me.id, 0);
  const slot0 = me.trackT;
  sim.assignOnlineGridSlot(me.id, 1);
  assert.notEqual(me.trackT, slot0, 'slot 0 dan 1 harus beda posisi');
  const overlapping = sim.drivers.filter((d) => d.id !== me.id && Math.abs(d.trackT - me.trackT) < 1e-6 && d.laneOffset === me.laneOffset);
  assert.equal(overlapping.length, 0, 'tidak boleh ada mobil lain di kotak grid pemain');
});

test('Online: hitung mundur disamakan ke waktu sejak host mulai', () => {
  const sim = new RaceSimulation();
  sim.startIntroCountdown(10);
  sim.alignCountdown(9.99);
  sim.step(0.05);
  sim.step(0.05);
  assert.equal(sim.racePhase, 'racing', 'pemain yang telat masuk harus start bersamaan dengan host');
});

test('Online: mobil pemain lain terus maju sesuai kecepatannya di antara paket sync', () => {
  const sim = new RaceSimulation();
  sim.racePhase = 'racing';
  sim.circuitLengthMeters = 5000;
  const peer = sim.drivers[5];
  peer.isRemotePeer = true;
  peer.trackT = 0.2;
  peer.targetTrackT = 0.2;
  peer.speedKmh = 288;
  for (let i = 0; i < 10; i++) sim.step(0.05);
  const meters = (peer.trackT - 0.2) * 5000;
  assert.ok(meters > 35 && meters < 45, `0.5 s di 288 km/h ≈ 40 m (dapat ${meters.toFixed(1)} m)`);
});

test('Pit: mobil pemain menunggu di pintu keluar pit tanpa gas, lalu masuk trek di lajur pit (bukan tengah jalan)', () => {
  const sim = new RaceSimulation();
  sim.racePhase = 'racing';
  sim.pitEntryT = 0.1;
  sim.pitExitT = 0.17;
  sim.pitLaneLengthMeters = 260;
  sim.pitExitLaneOffset = 8;
  const d = sim.drivers.find((x) => x.id === sim.manualDriverId)!;
  d.pitState = 'pit_out';
  d.pitT = 0.52;
  d.speedKmh = 0;
  sim.setManualInput(d.id, 0, 0, 0);
  for (let i = 0; i < 600; i++) sim.step(0.05);
  assert.equal(d.pitState, 'pit_out', 'tanpa gas tetap di pit lane');
  assert.ok(d.pitT > 0.75 && d.pitT < 1, `berhenti di pintu keluar (pitT ${d.pitT})`);
  assert.equal(d.speedKmh, 0);
  sim.setManualInput(d.id, 0, 1, 0);
  for (let i = 0; i < 200 && d.pitState !== 'track'; i++) sim.step(0.05);
  assert.equal(d.pitState, 'track');
  assert.ok(Math.abs(d.laneOffset - 8) < 0.5, `masuk trek di lajur pit (laneOffset ${d.laneOffset})`);
  assert.ok(d.speedKmh > 20, 'kecepatan tetap terbawa, tidak mulai dari nol');
});

test('Online: tabrakan lokal tidak mengubah mobil pemain lain & tombol percepat waktu diabaikan', () => {
  const sim = new RaceSimulation();
  sim.racePhase = 'racing';
  sim.manualDriveEnabled = false;
  const [a, b] = sim.drivers;
  b.isRemotePeer = true;
  a.trackT = b.trackT = b.targetTrackT = 0.3;
  a.laneOffset = b.laneOffset = 0;
  b.targetLaneOffset = 0;
  a.speedKmh = 250;
  b.speedKmh = 150;
  sim.speedMultiplier = 4;
  const before = b.speedKmh;
  sim.step(0.02);
  assert.equal(b.speedKmh, before, 'kecepatan peer hanya dari jaringan');
  assert.equal(b.bodyDamage, 0);
  const t0 = b.trackT;
  sim.step(0.05);
  const moved = (b.trackT - t0) * sim.circuitLengthMeters;
  assert.ok(moved < (150 / 3.6) * 0.05 * 2, `waktu tidak dipercepat (${moved} m)`);
});

test('Pit wajib: mobil pemain rusak berat otomatis diarahkan masuk pit & tidak bisa dibatalkan', () => {
  const { sim, d } = manualSim(0, 150);
  d.detachedWheel = 'fl';
  sim.step(0.05);
  assert.equal(d.boxRequested, true, 'roda lepas harus memicu pit otomatis tanpa klik');
  sim.toggleBoxRequest(d.id);
  assert.equal(d.boxRequested, true, 'pit wajib tidak bisa dibatalkan');
  const ok = manualSim(0, 150).d;
  ok.bodyDamage = 0.2;
  assert.equal(RaceSimulation.mustPit(ok), false);
  ok.bodyDamage = 0.65;
  assert.equal(RaceSimulation.integrityPct(ok), 55);
  assert.equal(RaceSimulation.mustPit(ok), true);
});

test('Jumlah lap: default 5 dan dibatasi 1..30', () => {
  const sim = new RaceSimulation();
  assert.equal(sim.totalLaps, 5);
  assert.equal(sim.setTotalLaps(10), 10);
  assert.equal(sim.setTotalLaps(0), 1);
  assert.equal(sim.setTotalLaps(999), 30);
  assert.equal(sim.setTotalLaps(Number.NaN), 5);
});

test('Jembatan: pagar menahan mobil di atas jembatan (tidak keluar trek)', () => {
  const { sim, d } = manualSim(0, 200);
  sim.setTrackElevation(new Array(200).fill(8));
  d.lateralVelocity = 15;
  for (let i = 0; i < 60; i++) sim.step(0.05);
  assert.ok(d.laneOffset <= sim.trackHalfWidth + 0.21, `harus tertahan pagar (laneOffset ${d.laneOffset})`);
  assert.equal(d.fallDrop, 0, 'tidak boleh jatuh dari jembatan berpagar');
  assert.ok(d.bodyDamage > 0, 'benturan pagar menggores bodi');
});

test('Tanjakan tanpa pagar: mobil yang keluar tepi jatuh ke tanah lalu dievakuasi ke tepi trek', () => {
  const { sim, d } = manualSim(0, 120);
  sim.setTrackElevation(new Array(200).fill(1.5));
  d.laneOffset = sim.trackHalfWidth + 2;
  sim.step(0.05);
  assert.ok(d.fallDrop > 0, 'harus mulai jatuh');
  let maxDrop = 0;
  for (let i = 0; i < 80; i++) {
    sim.step(0.05);
    maxDrop = Math.max(maxDrop, d.fallDrop);
  }
  assert.ok(Math.abs(maxDrop - 1.3) < 0.01, `turun sampai tanah (drop ${maxDrop})`);
  assert.equal(d.fallDrop, 0, 'setelah evakuasi kembali di permukaan trek');
  assert.ok(Math.abs(d.laneOffset) <= sim.trackHalfWidth, `kembali di aspal (laneOffset ${d.laneOffset})`);
  assert.ok(Math.abs(d.bodyDamage - 1.3 * 0.15) < 1e-6, `kerusakan sebanding tinggi jatuh (${d.bodyDamage})`);
});

test('Kru pit: urutan F1 jack naik → ban lama keluar → ban baru masuk → gunner selesai → jack turun', async () => {
  const { pitCrewFrame, pitStopPhase } = await import('../src/engine/PitCrew');
  const { PIT_STOP_DURATION_SEC } = await import('../src/engine/RaceSimulation');
  assert.equal(pitStopPhase(PIT_STOP_DURATION_SEC), 0);
  assert.equal(pitStopPhase(-1), 1, 'mobil ditahan = fase tetap di akhir');
  const at = (p: number) => pitCrewFrame(p);
  assert.equal(at(0.1).lift, 1, 'mobil terangkat sebelum ban dilepas');
  assert.equal(at(0.1).wheelOnCar, true);
  assert.equal(at(0.3).wheelOnCar, false, 'ban lepas di tengah servis');
  assert.ok(at(0.3).oldTyreOut > 0 && at(0.3).newTyreIn === 0, 'ban lama keluar dulu, ban baru belum masuk');
  assert.equal(at(0.6).wheelOnCar, true, 'ban baru terpasang');
  assert.equal(at(0.6).cornerDone, false, 'mur masih dikencangkan');
  assert.equal(at(0.8).cornerDone, true);
  assert.equal(at(0.8).lift, 1, 'jack baru turun setelah semua roda selesai');
  assert.equal(at(0.95).lift, 0);
  assert.ok(at(1).frontJackClear === 1, 'jack depan menyingkir agar mobil bisa keluar');
});

test('i18n audit: teks Indonesia di index.html & setiap t() punya terjemahan Inggris (tanpa "GAS")', async () => {
  const { readFileSync, readdirSync, statSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { EN_KEYS, setLang, t } = await import('../src/core/i18n');
  const keys = new Set(EN_KEYS);
  const indonesian =
    /\b(dan|untuk|yang|di|ke|belum|tidak|sudah|masuk|ganti|pilih|simpan|muat|menunggu|gabung|kode|pemain|balapan|sirkuit|mobil|tim|aktif|keluar|tutup|nama|buat|tolak|terima|lepas|ban|rusak|otomatis|layar|putar|gigi|naik|turun|kiri|kanan|tengah|siang|sore|malam|hujan|kecepatan|jumlah|lainnya|kemudi|tampilan|kondisi|trek|anda|rem|gas)\b/i;
  const decode = (s: string) => s.replace(/&amp;/g, '&').trim();
  const html = readFileSync('index.html', 'utf8').replace(/<head>[\s\S]*?<\/head>/, '').replace(/<script[\s\S]*?<\/script>/g, '');
  const visible = [
    ...[...html.matchAll(/>([^<>]+)</g)].map((m) => decode(m[1])),
    ...[...html.matchAll(/(?:title|aria-label|placeholder)="([^"]+)"/g)].map((m) => decode(m[1])),
  ].filter(Boolean);
  const missing = visible.filter((s) => !keys.has(s) && indonesian.test(s));
  assert.deepEqual(missing, [], 'teks Indonesia di index.html tanpa terjemahan');

  const files: string[] = [];
  const walk = (dir: string) =>
    readdirSync(dir).forEach((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : f.endsWith('.ts') && files.push(join(dir, f))));
  walk('src');
  const tKeys = files.flatMap((f) => [...readFileSync(f, 'utf8').replace(/^\s*(\*|\/\/).*$/gm, '').matchAll(/\bt\(\s*'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]));
  assert.ok(tKeys.length > 20, 'harus menemukan pemanggilan t()');
  assert.deepEqual(tKeys.filter((k) => !keys.has(k)), [], 't() memakai kunci yang tidak ada di kamus EN');

  setLang('en');
  assert.equal(t('GAS'), 'THROTTLE');
  for (const k of EN_KEYS) assert.ok(!/\bGAS\b/.test(t(k)), `teks Inggris tidak boleh memakai "GAS": ${t(k)}`);
  setLang('id');
});

test('Lap: melewati garis setelah start = masih lap 1; satu putaran penuh = lap 2; finis setelah totalLaps putaran', () => {
  const sim = new RaceSimulation();
  sim.racePhase = 'racing';
  sim.setTotalLaps(2);
  const d = sim.drivers[0];
  sim.drivers = [d];
  sim.manualDriveEnabled = false;
  const run = (until: number) => {
    for (let i = 0; i < 20000 && d.totalProgress < until && sim.racePhase === 'racing'; i++) sim.step(0.05);
  };
  run(0.3);
  assert.equal(d.lap, 1, 'garis start pertama bukan akhir lap');
  run(1.05);
  assert.equal(d.lap, 2);
  assert.equal(sim.racePhase, 'racing');
  run(2.05);
  assert.equal(sim.racePhase, 'finished');
  assert.ok(d.totalProgress >= 1.99, `finis setelah 2 putaran penuh (${d.totalProgress})`);
});

test('Pit dari diam: tanpa kemudi manual mobil jalan sendiri dari rumput ke pit, lap hanya naik 1', () => {
  const sim = new RaceSimulation();
  sim.racePhase = 'racing';
  const d = sim.drivers[0];
  sim.drivers = [d];
  sim.manualDriveEnabled = false;
  d.trackT = 0.4;
  d.totalProgress = 0.4;
  d.laneOffset = sim.trackHalfWidth + 5;
  d.headingOffset = 0.3;
  sim.toggleBoxRequest(d.id);
  for (let i = 0; i < 100; i++) sim.step(0.05);
  assert.ok(d.speedKmh > 50, 'mobil berjalan tanpa gas');
  assert.ok(Math.abs(d.laneOffset) < sim.trackHalfWidth, `kembali ke aspal (${d.laneOffset})`);
  assert.ok(Math.abs(d.headingOffset) < 0.01, 'hidung lurus');
  for (let i = 0; i < 4000 && d.pitState === 'track'; i++) sim.step(0.05);
  assert.equal(d.pitState, 'pit_in');
  assert.equal(d.lap, 1);
  for (let i = 0; i < 4000 && d.pitState !== 'track'; i++) sim.step(0.05);
  assert.equal(d.pitState, 'track');
  assert.equal(d.lap, 2);
});

test('Pit per tim: di semua sirkuit tiap tim punya teluk sendiri di luar jalan pit, jalur masuk/keluar tidak menembus gedung tetangga', async () => {
  const THREE = await import('three');
  const { buildPitCurve, buildPitLayout, pitCarPosition } = await import('../src/engine/PitBays');
  const { CIRCUITS } = await import('../src/engine/circuits');
  for (const data of Object.values(CIRCUITS)) {
    // Skala pit maks 3,2 (sama dengan CircuitBuilder; semua sirkuit mencapai batas ini)
    const { curve, straightStart, straightEnd } = buildPitCurve(data, 3.2);
    const layout = buildPitLayout(curve, straightStart, straightEnd, data.pitWidth, 10);
    const p = new THREE.Vector3();
    layout.bays.forEach((bay, team) => {
      assert.ok(Math.abs(curve.getPointAt(bay.boxT).z - layout.laneZ) < 0.3, `${data.id} jalan pit lurus di depan gedung ${team}`);
      pitCarPosition(curve, layout, team, bay.boxT, p);
      assert.ok(Math.abs(p.x - bay.x) < 1, `${data.id} tim ${team} berhenti di teluknya`);
      assert.ok(p.z - 1.2 > layout.laneZ + data.pitWidth / 2 + 3, `${data.id} tim ${team} di luar jalan pit`);
      assert.ok(bay.boxT + 16 / layout.lengthM < 0.8, `${data.id} tim ${team} sudah kembali ke jalan pit sebelum pintu keluar`);
      // Kru tetangga di sisi jalan: paling luar 3,35 m dari tengah teluk, pada x ±3,3 m dari teluknya (jarak antar teluk 20 m)
      for (let dx = -20; dx <= 20; dx += 0.5) {
        pitCarPosition(curve, layout, team, bay.boxT + dx / layout.lengthM, p);
        const nearNeighbour = Math.abs(dx) + 2.85 > 20 - 3.3;
        if (nearNeighbour) assert.ok(p.z + 1.2 < layout.laneZ + layout.bayOffsetM - 3.35, `${data.id} tim ${team} dx ${dx} z ${p.z}`);
      }
    });
  }
});

function pitSim(): RaceSimulation {
  const sim = new RaceSimulation();
  sim.racePhase = 'racing';
  sim.manualDriveEnabled = false;
  sim.pitEntryT = 0.1;
  sim.pitExitT = 0.17;
  sim.pitLaneLengthMeters = 340;
  sim.pitBoxTs = Array.from({ length: 10 }, (_, i) => 0.3 + i * 0.04);
  sim.pitQueueT = 0.021;
  return sim;
}

test('Pit per tim: dua tim diservis bersamaan di teluk masing-masing', () => {
  const sim = pitSim();
  const a = sim.drivers.find((d) => d.teamIndex === 0)!;
  const b = sim.drivers.find((d) => d.teamIndex === 6)!;
  sim.drivers = [a, b];
  // Berjarak sama dari teluk masing-masing, jadi tiba bersamaan
  a.pitState = b.pitState = 'pit_in';
  a.pitT = 0;
  b.pitT = sim.pitBoxTs[6] - sim.pitBoxTs[0];
  let together = false;
  for (let i = 0; i < 1200; i++) {
    sim.step(0.05);
    if (a.pitState === 'pit_box') assert.equal(a.pitT, sim.pitBoxTs[0]);
    if (b.pitState === 'pit_box') assert.equal(b.pitT, sim.pitBoxTs[6]);
    together ||= a.pitState === 'pit_box' && b.pitState === 'pit_box';
  }
  assert.ok(together, 'servis berjalan bersamaan, tidak saling menunggu');
  assert.equal(a.pitState, 'track');
  assert.equal(b.pitState, 'track');
});

test('Pit per tim: rekan setim antre di belakang teluk, lalu ikut diservis', () => {
  const sim = pitSim();
  const [a, b] = sim.drivers.filter((d) => d.teamIndex === 0);
  sim.drivers = [a, b];
  a.pitState = b.pitState = 'pit_in';
  a.pitT = 0.1;
  b.pitT = 0.05;
  let served = false;
  for (let i = 0; i < 1200; i++) {
    sim.step(0.05);
    assert.ok(!(a.pitState === 'pit_box' && b.pitState === 'pit_box'), 'satu teluk hanya untuk satu mobil');
    if (a.pitState === 'pit_box') assert.ok(b.pitT <= sim.pitBoxTs[0] - sim.pitQueueT + 1e-9, 'menunggu di belakang');
    served ||= b.pitState === 'pit_box';
  }
  assert.ok(served, 'mobil kedua ikut diservis');
  assert.equal(b.pitState, 'track');
});

test('Online: pitT dikirim baku, titik servis pemain lain jatuh tepat di teluk tim di layar ini', () => {
  const sim = pitSim();
  const me = sim.drivers.find((d) => d.teamIndex === 0)!;
  const peer = sim.drivers.find((d) => d.teamIndex === 4)!;
  me.pitT = sim.pitBoxTs[0];
  assert.ok(Math.abs(sim.toSharedPitT(me) - 0.52) < 1e-9);
  assert.ok(Math.abs(sim.fromSharedPitT(peer, sim.toSharedPitT(me)) - sim.pitBoxTs[4]) < 1e-9);
  for (const t of [0, 0.2, 0.9, 1]) {
    me.pitT = t;
    assert.ok(Math.abs(sim.fromSharedPitT(me, sim.toSharedPitT(me)) - t) < 1e-9);
  }
});

test('Monaco: lintasan dasar 0,75 m tidak dianggap jalan tinggi (mobil keluar kerb tidak jatuh)', () => {
  const { sim, d } = manualSim(0, 120);
  sim.setTrackElevation(new Array(200).fill(0.75));
  d.laneOffset = sim.trackHalfWidth + 3;
  for (let i = 0; i < 20; i++) sim.step(0.05);
  assert.equal(d.fallDrop, 0);
  assert.equal(d.bodyDamage, 0);
  assert.ok(d.speedKmh > 0);
});

test('Muat simpanan: jumlah lap ikut dipulihkan, mobil tetap bisa jalan', () => {
  const saved = new RaceSimulation();
  saved.setTotalLaps(10);
  for (const d of saved.drivers) d.lap = 8;
  const sim = new RaceSimulation();
  assert.ok(sim.deserialize(saved.serialize()));
  assert.equal(sim.totalLaps, 10);
  sim.racePhase = 'racing';
  sim.manualDriveEnabled = false;
  const before = sim.drivers[5].totalProgress;
  for (let i = 0; i < 40; i++) sim.step(0.05);
  assert.ok(sim.drivers[5].totalProgress > before);
  // Simpanan lama 53 lap: dibatasi 30, tidak macet
  const old = new RaceSimulation();
  old.totalLaps = 53;
  old.drivers[5].lap = 45;
  assert.ok(sim.deserialize(old.serialize()));
  assert.ok(sim.drivers[5].lap <= sim.totalLaps);
  // Mobil yang sudah finis tidak boleh balapan lagi setelah dimuat
  const done = new RaceSimulation();
  done.setTotalLaps(5);
  done.drivers[2].lap = 6;
  assert.ok(sim.deserialize(done.serialize()));
  assert.equal(sim.drivers[2].lap, 6);
});

test('Nama pemain online tidak bisa membawa HTML ke HUD', () => {
  assert.equal(cleanPlayerName('<img src=x onerror="a()">'), 'img src=x onerror=a()');
  assert.equal(cleanPlayerName('  Kay Racer-1 '), 'Kay Racer-1');
  assert.equal(cleanPlayerName(undefined), '');
  assert.equal(cleanPlayerName('A'.repeat(40)).length, 24);
});
