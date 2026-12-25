import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanPlayerName, F1_TEAMS, gridIndexOf, shuffleNames } from '../src/core/config';
import { ONLINE_FINISH_TIMEOUT_MS, RaceSimulation } from '../src/engine/RaceSimulation';
import { buttonBrake, createCarState, discBite, downforceN, dragN, ellipseRemainder, G, maxLateralAccel, pacejkaLateral, stepCar, wheelLoads, type CarEnv, syncCar } from '../src/engine/CarPhysics';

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
  sim.drivers.splice(1); // hanya mobil ini, supaya tabrakan dengan mobil AI di grid tidak mengacaukan hasil
  const d = sim.drivers[0];
  d.speedKmh = speedKmh;
  d.laneOffset = 0;
  return { sim, d };
}

test('Handling: grip naik dengan downforce (lebih besar di kecepatan tinggi)', () => {
  assert.ok(maxLateralAccel(83, 1, 850) > maxLateralAccel(20, 1, 850) * 2);
});

test('Handling: tikungan terlalu cepat membuat mobil melebar (understeer) & kecepatan tergerus', () => {
  // Radius ~80 m (Îº = 2Ï€Â·10/5000) dilalui 300 km/h tanpa setir: jauh di atas grip
  const { sim, d } = manualSim(2 * Math.PI * 10, 300);
  // Setir penuh ke dalam: mobil tetap melebar, dan ban depan yang jenuh menggerus kecepatan dibanding di lurus
  const straight = manualSim(0, 300);
  for (const s of [sim, straight.sim]) s.trackHalfWidth = 100; // tanpa rumput: hanya efek ban
  sim.setManualInput(d.id, -1, 1, 0);
  straight.sim.setManualInput(straight.d.id, 0, 1, 0);
  for (let i = 0; i < 20; i++) {
    sim.step(0.05);
    straight.sim.step(0.05);
  }
  assert.ok(d.laneOffset > 2, `mobil harus melebar ke luar (${d.laneOffset})`);
  assert.ok(d.speedKmh < straight.d.speedKmh - 3, `scrub ban harus mengurangi kecepatan (${d.speedKmh} vs ${straight.d.speedKmh})`);
});

test('Handling: di dalam batas grip, setir ke dalam menahan jalur', () => {
  // Radius ~800 m di 200 km/h â‰ˆ 0.4 g: masih dalam grip
  const { sim, d } = manualSim(2 * Math.PI, 200);
  // Setir pas dengan gaya tikung (vÂ²Îº / grip â‰ˆ 0.123), tanpa bantuan otomatis
  const ayMax = maxLateralAccel(200 / 3.6, RaceSimulation.tyreGrip('M', 84, 1), 850);
  sim.setManualInput(d.id, -(((200 / 3.6) ** 2) * (2 * Math.PI / 5000)) / ayMax, 0.3, 0);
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

test('Setir: ketukan 0,2 detik di 300 km/h lebih halus dari di 100 km/h, tapi lock penuh tetap tercapai', () => {
  const steerAfter = (kmh: number, seconds: number) => {
    const { sim, d } = manualSim(0, kmh);
    sim.setManualInput(d.id, 1, 1, 0);
    for (let i = 0; i < Math.round(seconds * 60); i++) {
      d.speedKmh = kmh;
      d.laneOffset = 0;
      sim.step(1 / 60);
    }
    return sim.car.steer;
  };
  assert.ok(steerAfter(300, 0.2) < steerAfter(100, 0.2) * 0.5);
  assert.equal(steerAfter(300, 2), 1);
});

test('Setir progresif: ketuk singkat hanya membelokkan sedikit, tahan lama = lock penuh', () => {
  const { sim, d } = manualSim(0, 150);
  sim.setManualInput(d.id, 1, 0.5, 0);
  sim.step(0.1);
  const shortTapLat = d.lateralVelocity;
  for (let i = 0; i < 4; i++) sim.step(0.1);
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
  const grass = maxLateralAccel(55, RaceSimulation.surfaceGripFactor('grass'), 850);
  const asphalt = maxLateralAccel(55, RaceSimulation.surfaceGripFactor('asphalt'), 850);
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
  assert.ok(onGrass.d.speedKmh > 110, `tidak boleh ada tembok 95 km/h (${onGrass.d.speedKmh})`);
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
  assert.ok(d.speedKmh > 35, `mobil harus bisa melaju di rumput (${d.speedKmh} km/h)`);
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
  assert.ok(d.speedKmh > 35, `mobil harus melaju dari rumput di 60 fps (${d.speedKmh} km/h)`);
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

test('Grid: urut level pengalaman tim (bukan acak), tim juara di depan, 20 kotak berbeda', () => {
  const sim = new RaceSimulation();
  const grid = sim.drivers.slice().sort((a, b) => b.totalProgress - a.totalProgress);
  const levels = grid.map((d) => F1_TEAMS[d.teamIndex].level);
  assert.deepEqual(levels, levels.slice().sort((a, b) => b - a));
  assert.deepEqual(grid.slice(0, 2).map((d) => d.id), [1, 2]);
  assert.equal(new Set(grid.map((d) => gridIndexOf(d.id))).size, 20);
  sim.setPlayerTeam(7);
  sim.reset();
  assert.deepEqual(sim.drivers.filter((d) => d.isPlayer).map((d) => d.teamIndex), [7, 7], 'pilihan tim bertahan di balapan berikutnya');
});

test('Nama tim & pembalap: acak, sama untuk seed yang sama, kode 3 huruf unik', () => {
  const names = (seed: string) => {
    shuffleNames(seed);
    return F1_TEAMS.flatMap((t) => [t.name, ...t.driverNames, ...t.drivers]);
  };
  const a = names('ROOM22');
  assert.notDeepEqual(names('ROOM23'), a);
  assert.deepEqual(names('ROOM22'), a);
  for (let i = 0; i < 200; i++) {
    names(`s${i}`);
    assert.equal(new Set(F1_TEAMS.flatMap((t) => t.drivers)).size, 20);
    assert.equal(new Set(F1_TEAMS.map((t) => t.name)).size, 10);
  }
});

test('Lap formasi: satu lap tidak dihitung, lalu semua kembali ke grid dengan ban utuh dan lampu start', () => {
  const sim = new RaceSimulation();
  sim.worldTrackLengthMeters = 3000;
  sim.manualDriveEnabled = false;
  sim.startIntroCountdown(10, true);
  assert.equal(sim.racePhase, 'formation');
  const startT = sim.drivers.map((d) => d.trackT);
  let moved = false;
  for (let i = 0; i < 4000 && sim.racePhase === 'formation'; i++) {
    sim.step(0.05);
    moved ||= sim.drivers[0].speedKmh > 100;
  }
  assert.ok(moved);
  assert.equal(sim.racePhase, 'countdown');
  sim.drivers.forEach((d, i) => {
    assert.ok(Math.abs(d.trackT - startT[i]) < 1e-9 && d.speedKmh === 0 && d.lap === 1 && d.tyreLife === 100, `${d.code}`);
  });
  for (let i = 0; i < 220; i++) sim.step(0.05);
  assert.equal(sim.racePhase, 'racing');
});

test('Lap formasi online: pemain yang telat masuk langsung disamakan ke hitung mundur atau balapan', () => {
  for (const [elapsed, phase] of [[5, 'formation'], [80, 'countdown'], [200, 'racing']] as const) {
    const sim = new RaceSimulation();
    sim.worldTrackLengthMeters = 3000;
    sim.startIntroCountdown(10, true);
    sim.alignCountdown(elapsed);
    sim.step(0.05);
    sim.step(0.05);
    assert.equal(sim.racePhase, phase, `${elapsed} dtk`);
  }
});

test('Pit stop: setiap pembalap berhenti minimal sekali di balapan 5 lap', () => {
  const sim = new RaceSimulation();
  sim.racePhase = 'racing';
  sim.manualDriveEnabled = false;
  sim.circuitLengthMeters = 4000;
  sim.worldTrackLengthMeters = 2600;
  sim.pitEntryT = 0.9;
  sim.pitExitT = 0.97;
  sim.pitLaneLengthMeters = 200;
  sim.setTrackCurvature(new Array(200).fill(0));
  // Pemenang menutup balapan lokal: dihitung sampai pemenang finis
  for (let i = 0; i < 40000 && sim.racePhase === 'racing'; i++) sim.step(0.05);
  assert.equal(sim.racePhase, 'finished');
  assert.deepEqual(sim.drivers.filter((d) => !d.pitStops).map((d) => d.code), []);
});

test('Hujan: AI memakai ban basah, dan air mengikuti pilihan cuaca', () => {
  const sim = new RaceSimulation();
  sim.setWeather('heavy');
  sim.reset();
  assert.ok(sim.drivers.every((d) => d.tyreCompound === 'W'));
  sim.setWeather('light');
  sim.reset();
  assert.ok(sim.drivers.every((d) => d.tyreCompound === 'I'));
  sim.racePhase = 'racing';
  for (let i = 0; i < 1200; i++) sim.step(0.05);
  assert.ok(sim.waterPct > 40 && sim.waterPct < 50, `${sim.waterPct}`);
});

test('Hujan: pit otomatis pemain memasang ban basah, pilihan ban yang cocok dipertahankan', () => {
  const sim = new RaceSimulation();
  sim.setWeather('heavy');
  sim.reset();
  assert.ok(sim.drivers.every((d) => d.nextTyre === 'W'));
  sim.racePhase = 'racing';
  const [a, b] = sim.drivers.filter((d) => d.isPlayer);
  a.nextTyre = 'H';
  b.nextTyre = 'I';
  for (const d of [a, b]) d.bodyDamage = 100;
  sim.step(0.05);
  assert.deepEqual([a.boxRequested, a.nextTyre, b.boxRequested, b.nextTyre], [true, 'W', true, 'I']);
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

test('Pit: mobil pemain jalan sendiri sampai menyatu ke trek di lajur pit; rem menahannya', () => {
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
  sim.setManualInput(d.id, 0, 0, 1);
  for (let i = 0; i < 100; i++) sim.step(0.05);
  assert.equal(d.speedKmh, 0);
  assert.equal(d.pitState, 'pit_out');
  sim.setManualInput(d.id, 0, 0, 0);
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
  ok.bodyDamage = 0.9;
  assert.equal(RaceSimulation.mustPit(ok), false, 'lecet berat masih boleh lanjut');
  ok.bodyDamage = 1;
  assert.equal(RaceSimulation.integrityPct(ok), 30);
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
  // Ban kini menyerap dorongan samping, jadi mobil mulai dekat pagar supaya tetap membenturnya
  d.laneOffset = sim.trackHalfWidth - 1;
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
  assert.ok(Math.abs(d.bodyDamage - 1.3 * 0.08) < 1e-6, `kerusakan sebanding tinggi jatuh (${d.bodyDamage})`);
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

function onlineRace() {
  const sim = new RaceSimulation();
  sim.racePhase = 'racing';
  sim.manualDriveEnabled = false;
  sim.setTotalLaps(1);
  const [me, ai, peer] = [sim.drivers[0], sim.drivers[4], sim.drivers[8]];
  sim.drivers = [me, ai, peer];
  sim.onlineDriverId = me.id;
  peer.isRemotePeer = true;
  peer.speedKmh = 0;
  // Pisahkan posisi supaya tidak bersenggolan
  me.trackT = 0.9; me.totalProgress = 0.9;
  ai.trackT = 0.95; ai.totalProgress = 0.95;
  peer.trackT = peer.targetTrackT = 0.5; peer.totalProgress = 0.5;
  return { sim, me, ai, peer, run: (sec: number) => { for (let i = 0; i < sec * 20; i++) sim.step(0.05); } };
}

test('Online: balapan baru selesai setelah semua pemain di room finis', () => {
  const { sim, me, ai, peer, run } = onlineRace();
  run(30);
  assert.ok(ai.lap > 1 && me.lap > 1, 'AI dan pemain ini sudah finis');
  assert.equal(sim.racePhase, 'racing');
  assert.equal(sim.onlinePlayersStillRacing(), 1);
  const after = me.totalProgress;
  run(2);
  assert.ok(me.totalProgress > after, 'mobil yang finis tidak berhenti di garis');
  assert.equal(me.lap, 2, 'lap tidak bertambah lagi setelah finis');
  peer.lap = 2;
  peer.finishedAt = Date.now() + 1000;
  run(0.1);
  assert.equal(sim.racePhase, 'finished');
  // Urutan finis menang atas jarak tempuh
  me.finishedAt = 1000; ai.finishedAt = 2000; peer.finishedAt = 3000;
  peer.totalProgress = 99;
  assert.deepEqual(sim.getStandings().map((d) => d.id), [me.id, ai.id, peer.id]);
});

test('Online: pemain yang terputus atau keluar room tidak menahan balapan', () => {
  const a = onlineRace();
  a.run(30);
  a.peer.isRemotePeer = false;
  a.run(0.1);
  assert.equal(a.sim.racePhase, 'finished');
  const b = onlineRace();
  b.run(30);
  assert.equal(b.sim.racePhase, 'racing');
  b.sim.leaveOnlineRace();
  assert.equal(b.sim.racePhase, 'finished');
});

function carEnv(over: Partial<CarEnv> = {}): CarEnv {
  return {
    kappa: 0, grip: 1, massKg: 850, powerFactor: 1, capKmh: Infinity, dragPerS: 0,
    ers: 'auto', battery: 80, manualGear: null, drsAllowed: false, ...over,
  };
}

/** Jalankan fisika murni di lintasan lurus sampai `done`; mengembalikan waktu (s) & jarak (m). */
function runCar(speedKmh: number, throttle: number, brake: number, done: (kmh: number, t: number) => boolean, env = carEnv()) {
  const car = createCarState();
  car.id = 1;
  car.vx = speedKmh / 3.6;
  let t = 0;
  let dist = 0;
  while (!done(car.vx * 3.6, t) && t < 120) {
    stepCar(car, { steer: 0, throttle, brake }, env, 1 / 120);
    t += 1 / 120;
    dist += car.vx / 120;
  }
  return { car, t, dist, env };
}

test('Aero: downforce & drag empat kali lipat saat kecepatan dua kali, DRS mengurangi drag', () => {
  assert.ok(Math.abs(dragN(80, false) / dragN(40, false) - 4) < 1e-9);
  // Di atas 60 m/s ground effect sudah mentok, jadi downforce murni v²
  assert.ok(Math.abs(downforceN(120, false) / downforceN(60, false) - 4) < 1e-9);
  assert.ok(downforceN(30, false) > 0 && downforceN(30, false) < downforceN(60, false) / 4 + 1);
  assert.ok(dragN(80, true) < dragN(80, false) * 0.95);
  assert.ok(downforceN(80, true) < downforceN(80, false));
});

test('Ban: puncak Pacejka lateral di slip 3-6 derajat & elips gesek memangkas gaya samping saat mengerem', () => {
  let peakDeg = 0;
  for (let deg = 0.1; deg <= 15; deg += 0.1) {
    if (pacejkaLateral((deg * Math.PI) / 180) > pacejkaLateral((peakDeg * Math.PI) / 180)) peakDeg = deg;
  }
  assert.ok(peakDeg >= 3 && peakDeg <= 6, `puncak ${peakDeg.toFixed(1)} derajat`);
  assert.equal(ellipseRemainder(1000, 0), 1000);
  assert.ok(ellipseRemainder(1000, 800) < 601);

  const corner = (brake: number) => {
    const car = createCarState();
    car.id = 1;
    car.vx = 60;
    car.steer = 1;
    for (let i = 0; i < 36; i++) stepCar(car, { steer: 1, throttle: 0, brake }, carEnv(), 1 / 120);
    return Math.abs(car.ayG);
  };
  assert.ok(corner(1) < corner(0) * 0.92, `rem penuh harus mengurangi gaya tikung (${corner(1)} vs ${corner(0)})`);
});

test('Beban roda: jumlah = bobot + downforce, pindah ke depan saat mengerem & ke luar saat menikung', () => {
  const df = downforceN(70, false);
  const sum = (w: number[]) => w.reduce((a, b) => a + b, 0);
  const rest = wheelLoads(850, df, 0, 0);
  const braking = wheelLoads(850, df, -4 * G, 0);
  const left = wheelLoads(850, df, 0, 3 * G);
  for (const w of [rest, braking, left]) {
    assert.ok(Math.abs(sum(w) - (850 * G + df)) < 1e-6);
    assert.ok(w.every((x) => x >= 0));
  }
  assert.ok(braking[0] + braking[1] > rest[0] + rest[1] + 1000);
  assert.ok(left[1] > left[0] && left[3] > left[2], 'belok kiri membebani roda kanan');
});

test('Mesin & rem: 0-100, top speed (dengan/tanpa DRS), dan jarak rem 300-100 km/h masuk akal', () => {
  const launch = runCar(0, 1, 0, (v) => v >= 100, carEnv({ grip: RaceSimulation.tyreGrip('M', 95, 1) }));
  assert.ok(launch.t > 2.2 && launch.t < 2.8, `0-100 ${launch.t.toFixed(2)} s`);
  const top = (drs: boolean) => runCar(250, 1, 0, (_v, t) => t > 28, carEnv({ ers: 'overtake', battery: 100, drsAllowed: drs })).car.vx * 3.6;
  const closed = top(false);
  const open = top(true);
  assert.ok(closed >= 328 && closed <= 342, `tanpa DRS ${closed.toFixed(0)} km/h`);
  assert.ok(open >= 340 && open <= 352 && open > closed + 5, `DRS ${open.toFixed(0)} km/h`);
  const brake = runCar(300, 0, 1, (v) => v <= 100);
  assert.ok(brake.dist > 60 && brake.dist < 140, `jarak rem ${brake.dist.toFixed(0)} m`);
  const g = runCar(300, 0, 1, (_v, t) => t > 0.3).car.axG;
  assert.ok(g < -4 && g > -6, `perlambatan puncak ${g.toFixed(1)} g`);
});

test('ERS: baterai terkuras saat deploy, terisi saat mengerem & harvest, habis = tanpa tenaga tambahan', () => {
  const used = runCar(150, 1, 0, (_v, t) => t > 5, carEnv({ ers: 'overtake', battery: 80 })).env.battery;
  assert.ok(used < 70, `overtake ${used}`);
  assert.ok(runCar(300, 0, 1, (_v, t) => t > 2, carEnv({ battery: 20 })).env.battery > 25);
  assert.ok(runCar(150, 1, 0, (_v, t) => t > 3, carEnv({ ers: 'harvest', battery: 20 })).env.battery > 25);
  const speedAfter = (ers: 'harvest' | 'overtake', battery: number) =>
    runCar(200, 1, 0, (_v, t) => t > 3, carEnv({ ers, battery })).car.vx;
  assert.ok(speedAfter('overtake', 80) > speedAfter('overtake', 0) + 1);
  assert.ok(Math.abs(speedAfter('overtake', 0) - runCar(200, 1, 0, (_v, t) => t > 3, carEnv({ battery: 0 })).car.vx) < 1e-9);
});

test('Fisika manual: hasil di 30, 60, dan 120 fps hampir sama, percepat waktu 64x tetap stabil', () => {
  const run = (fps: number) => {
    const { sim, d } = manualSim(2, 180);
    sim.setManualInput(d.id, -0.3, 1, 0);
    for (let i = 0; i < 1.2 * fps; i++) sim.step(1 / fps);
    return d;
  };
  const [a, b, c] = [run(30), run(60), run(120)];
  for (const x of [a, c]) {
    assert.ok(Math.abs(x.speedKmh - b.speedKmh) < 1, `laju ${x.speedKmh} vs ${b.speedKmh}`);
    assert.ok(Math.abs(x.laneOffset - b.laneOffset) < 0.3, `lajur ${x.laneOffset} vs ${b.laneOffset}`);
    assert.ok(Math.abs(x.totalProgress - b.totalProgress) * 5000 < 2);
  }
  const { sim, d } = manualSim(2, 180);
  sim.speedMultiplier = 64;
  sim.setManualInput(d.id, 1, 1, 0);
  for (let i = 0; i < 30; i++) sim.step(0.25);
  assert.ok([d.speedKmh, d.laneOffset, d.headingOffset, d.trackT].every(Number.isFinite));
});

test('Fisika manual: benturan dari luar (lateralVelocity & kecepatan) tidak hilang', () => {
  const { sim, d } = manualSim(0, 200);
  sim.step(1 / 60);
  d.lateralVelocity += 8;
  d.speedKmh -= 40;
  const lane = d.laneOffset;
  sim.step(1 / 60);
  assert.ok(d.lateralVelocity > 6, `impuls samping terbawa (${d.lateralVelocity})`);
  assert.ok(d.laneOffset > lane + 0.1);
  assert.ok(d.speedKmh < 165, `kecepatan ikut turun (${d.speedKmh})`);
});

test('DRS: terbuka di lurus gas penuh, tertutup saat rem atau hujan; setelah dilepas di tikungan mobil tidak menikung sendiri', () => {
  const { sim, d } = manualSim(0, 250);
  sim.setManualInput(d.id, 0, 1, 0);
  sim.step(0.05);
  assert.equal(sim.car.drs, true);
  sim.setManualInput(d.id, 0, 0, 1);
  sim.step(0.05);
  assert.equal(sim.car.drs, false);
  sim.rainActive = true;
  sim.setManualInput(d.id, 0, 1, 0);
  sim.step(0.05);
  assert.equal(sim.car.drs, false);

  const bend = manualSim(20, 150);
  bend.sim.setManualInput(bend.d.id, 0, 0.3, 0);
  for (let i = 0; i < 20; i++) bend.sim.step(0.05);
  assert.ok(Math.abs(bend.sim.car.yawRate) < 0.02, `tanpa setir mobil tidak berputar sendiri (${bend.sim.car.yawRate})`);
  assert.ok(bend.d.laneOffset > 3, `melebar ke luar (${bend.d.laneOffset})`);
});

test('Rem sambil menikung: setir setengah tidak membelokkan mobil jauh melebihi yang diminta', () => {
  const v = 250 / 3.6;
  const env = {
    kappa: 0, grip: 1, massKg: 880, powerFactor: 1, capKmh: Infinity, dragPerS: 0,
    ers: 'auto' as const, battery: 80, manualGear: null, drsAllowed: false,
  };
  const car = createCarState();
  syncCar(car, { id: 1, speedKmh: 250, lateralVelocity: 0, headingOffset: 0 }, 0);
  car.steer = 0.5;
  for (let i = 0; i < 90; i++) {
    car.vx = v;
    stepCar(car, { steer: 0.5, throttle: 0, brake: 0.3 }, env, 1 / 120);
  }
  const share = Math.abs(car.vx * car.yawRate) / maxLateralAccel(v, 1, 880);
  assert.ok(share > 0.4 && share < 0.75, `setir 0,5 harus menghasilkan ~0,5 dari grip saat mengerem (${share.toFixed(2)})`);
});

test('Rem: brake balance 55-60% depan, bergeser ke belakang saat pedal dilepas', () => {
  const share = (brake: number) => {
    const car = createCarState();
    syncCar(car, { id: 1, speedKmh: 200, lateralVelocity: 0, headingOffset: 0 }, 0);
    for (let i = 0; i < 24; i++) stepCar(car, { steer: 0, throttle: 0, brake }, carEnv(), 1 / 120);
    return car.brakeFrontShare;
  };
  assert.ok(share(1) > share(0.3) + 0.02, `${share(1)} vs ${share(0.3)}`);
  assert.ok(share(0.3) >= 0.54 && share(1) <= 0.61, `${share(0.3)} .. ${share(1)}`);
});

test('Rem sambil belok: mobil tetap menikung selama tombol rem ditahan, tanpa melintir', () => {
  for (const kmh of [120, 180, 250]) {
    const turned = (braking: boolean) => {
      const car = createCarState();
      syncCar(car, { id: 1, speedKmh: kmh, lateralVelocity: 0, headingOffset: 0 }, 0);
      const env = carEnv();
      let locked = 0;
      for (let i = 0; i < 90; i++) {
        const v = Math.hypot(car.vx, car.vy);
        stepCar(car, { steer: 0.8, throttle: 0, brake: braking ? buttonBrake(0.8, v, env.grip) : 0 }, env, 1 / 120);
        locked = Math.max(locked, car.slideFront, car.slideRear);
      }
      return { yaw: Math.abs(car.psi), locked, slip: Math.abs(Math.atan2(car.vy, car.vx)), kmh: car.vx * 3.6 };
    };
    const brake = turned(true);
    const coast = turned(false);
    assert.ok(brake.locked < 0.5, `${kmh}: roda mengunci`);
    assert.ok(brake.yaw > coast.yaw * 0.6, `${kmh}: belok ${brake.yaw.toFixed(2)} rad saat rem vs ${coast.yaw.toFixed(2)} tanpa rem`);
    assert.ok(brake.slip < 0.2, `${kmh}: slip ${brake.slip.toFixed(2)}`);
    assert.ok(brake.kmh < coast.kmh - 25, `${kmh}: tetap mengerem (${brake.kmh.toFixed(0)} vs ${coast.kmh.toFixed(0)})`);
  }
});

test('Cakram rem: panas saat mengerem, dingin di lintasan lurus, fading di atas 1000 C', () => {
  assert.ok(discBite(50) < 0.7 && discBite(500) === 1 && discBite(900) === 1 && discBite(1150) < 0.85);
  const car = createCarState();
  syncCar(car, { id: 1, speedKmh: 330, lateralVelocity: 0, headingOffset: 0 }, 0);
  for (let i = 0; i < 300 && car.vx > 25; i++) stepCar(car, { steer: 0, throttle: 0, brake: 1 }, carEnv(), 1 / 120);
  const hot = car.discFrontC;
  assert.ok(hot > 650 && hot < 1100, `satu pengereman besar: ${hot.toFixed(0)} C`);
  assert.ok(car.discRearC < hot, 'belakang lebih dingin: sebagian energinya dipanen MGU-K');
  for (let i = 0; i < 1200; i++) stepCar(car, { steer: 0, throttle: 1, brake: 0 }, carEnv(), 1 / 120);
  assert.ok(car.discFrontC < hot * 0.75, `${car.discFrontC.toFixed(0)} C setelah 10 dtk gas`);
});

test('Fisika: input ekstrem 10 detik di segala kecepatan (termasuk melintir) tetap berhingga dan akhirnya terkendali', () => {
  for (const kmh of [0, 80, 150, 250, 320]) {
    for (const [throttle, brake] of [[1, 0], [0, 0], [0, 1], [1, 1]]) {
      const car = createCarState();
      car.id = 1;
      car.vx = kmh / 3.6;
      for (let i = 0; i < 1200; i++) {
        stepCar(car, { steer: 1, throttle, brake }, carEnv(), 1 / 120);
        assert.ok([car.vx, car.vy, car.yawRate, car.psi, car.rpm].every(Number.isFinite), `NaN di ${kmh}`);
        assert.ok(Math.abs(car.yawRate) < 8 && Math.hypot(car.vx, car.vy) < 100, `yaw ${car.yawRate.toFixed(1)} di ${kmh}`);
      }
      if (throttle === 0) assert.ok(Math.hypot(car.vx, car.vy) < 12, `harus melambat (${kmh})`);
    }
  }
});

test('Rumput basah: gas penuh di 30 km/h tetap bisa berbelok', () => {
  const car = createCarState();
  syncCar(car, { id: 1, speedKmh: 30, lateralVelocity: 0, headingOffset: 0 }, 0);
  const env = carEnv({ grip: 0.45 * 0.84 * 0.8, dragPerS: 0.11 });
  for (let i = 0; i < 60; i++) stepCar(car, { steer: 1, throttle: 1, brake: 0 }, env, 1 / 120);
  assert.ok(Math.abs(car.yawRate) > 0.1, `mobil harus berbelok (yaw ${car.yawRate.toFixed(3)} rad/s)`);
});

test('Jembatan: satu benturan pagar tidak berulang-ulang setelah setir dilepas', () => {
  const { sim, d } = manualSim(0, 290);
  sim.setTrackElevation(new Array(200).fill(5));
  d.laneOffset = sim.trackHalfWidth - 0.5;
  d.lateralVelocity = 8;
  d.headingOffset = -Math.atan2(8, 290 / 3.6);
  sim.setManualInput(d.id, 0, 1, 0);
  for (let i = 0; i < 20; i++) sim.step(1 / 60);
  const damage = d.bodyDamage;
  assert.ok(damage > 0, 'harus membentur pagar');
  for (let i = 0; i < 180; i++) sim.step(1 / 60);
  assert.equal(d.bodyDamage, damage, 'tidak boleh membentur lagi');
});

test('Online: pemain yang belum finis ditunggu paling lama 60 detik setelah pemain pertama', () => {
  const { sim, me, run } = onlineRace();
  run(30);
  assert.equal(sim.racePhase, 'racing');
  assert.ok(sim.onlineSecondsLeft()! > 50);
  me.finishedAt = Date.now() - ONLINE_FINISH_TIMEOUT_MS + 5000;
  run(0.1);
  assert.equal(sim.racePhase, 'racing', 'sebelum batas masih menunggu');
  me.finishedAt = Date.now() - ONLINE_FINISH_TIMEOUT_MS - 1;
  run(0.1);
  assert.equal(sim.racePhase, 'finished');
});

test('Online: penonton tidak ikut dihitung, dan balapan tidak selesai sebelum data pemain tiba', () => {
  const { sim, peer, run } = onlineRace();
  sim.onlineDriverId = null;
  sim.onlineSpectating = true;
  peer.isRemotePeer = false;
  run(30);
  assert.equal(sim.racePhase, 'racing', 'AI finis tidak menutup balapan yang ditonton');
  peer.isRemotePeer = true;
  assert.equal(sim.onlinePlayersStillRacing(), 1);
  peer.lap = 2;
  peer.finishedAt = Date.now();
  run(0.1);
  assert.equal(sim.racePhase, 'finished');
});

test('Keluar room: lap lokal lebih sedikit dari lap yang sudah ditempuh = balapan langsung selesai', () => {
  const { sim, me } = onlineRace();
  sim.setTotalLaps(10);
  me.lap = 7;
  sim.setTotalLaps(5);
  sim.leaveOnlineRace();
  assert.equal(sim.racePhase, 'finished');
});
