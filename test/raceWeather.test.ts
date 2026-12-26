import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brokenParts, hitPart, partGrade, partsToReplace } from '../src/engine/CarDamage';
import { RaceSimulation } from '../src/engine/RaceSimulation';
import { planWeather, seededRandom } from '../src/engine/RaceWeather';
import { TYRE_ASK_SEC, TyreCallTimer } from '../src/features/hud/TyreCall';

function racing(laps = 5) {
  const sim = new RaceSimulation();
  sim.setTotalLaps(laps);
  sim.racePhase = 'racing';
  const d = sim.drivers[0];
  d.lap = 2;
  d.totalProgress = 1 + d.trackT;
  sim.manualDriverId = d.id;
  return { sim, d };
}

test('Cuaca: rencana acak selalu di tengah balapan dan menyisakan lap untuk ke pit', () => {
  assert.deepEqual(planWeather(2, false, Math.random), []);
  for (const laps of [3, 5, 10, 30]) {
    for (const wet of [false, true]) {
      for (let i = 0; i < 200; i++) {
        const plan = planWeather(laps, wet, seededRandom(`${laps}${wet}${i}`));
        assert.equal(plan.length, !wet && laps >= 5 ? 2 : 1);
        assert.equal(plan[0].rain, !wet);
        assert.ok(plan[0].atLap >= laps * 0.25 && plan.at(-1)!.atLap <= Math.max(laps * 0.6, 1.05), `${laps} ${JSON.stringify(plan)}`);
        assert.ok(plan.length === 1 || plan[1].atLap - plan[0].atLap >= laps * 0.2);
      }
    }
  }
  const times = new Set(Array.from({ length: 20 }, (_, i) => planWeather(5, false, seededRandom(String(i)))[0].atLap.toFixed(2)));
  assert.ok(times.size > 10, 'waktunya beda tiap balapan');
  assert.deepEqual(planWeather(10, false, seededRandom('ROOM1')), planWeather(10, false, seededRandom('ROOM1')), 'sama di semua layar room');
});

test('Cuaca: hujan turun lalu berhenti sendiri, dan balapan ulang kembali ke cuaca awal', () => {
  const sim = new RaceSimulation();
  sim.changeableWeather = true;
  sim.setWeather('dry');
  sim.startIntroCountdown(3.1);
  for (let i = 0; i < 80; i++) sim.step(0.05);
  assert.equal(sim.racePhase, 'racing');
  const seen: boolean[] = [];
  for (let lap = 0; lap <= 4; lap += 0.05) {
    sim.drivers[0].totalProgress = lap;
    sim.step(0.001);
    if (seen.at(-1) !== sim.rainActive) seen.push(sim.rainActive);
  }
  assert.deepEqual(seen, [false, true, false]);
  sim.waterPct = 40;
  sim.reset();
  assert.deepEqual([sim.rainActive, sim.waterPct], [false, 0]);
});

test('Cuaca online: tanpa seed room tidak berubah; dengan seed mengikuti jam room', () => {
  const run = (seed: string | null) => {
    const sim = new RaceSimulation();
    sim.changeableWeather = true;
    sim.startIntroCountdown(10, true);
    sim.onlineDriverId = 1;
    if (seed) sim.setWeatherSeed(seed);
    sim.applyGrid(sim.drivers.map((d) => d.id), 10 + 1e5);
    sim.step(0.05);
    sim.step(0.05);
    assert.equal(sim.racePhase, 'racing');
    return (sim as unknown as { weatherPlan: unknown[] }).weatherPlan.length;
  };
  assert.equal(run(null), 0);
  // Masuk lagi jauh setelah lampu padam: semua perubahan sudah lewat menurut jam room
  assert.equal(run('ABCD1'), 0);
  const sim = new RaceSimulation();
  sim.changeableWeather = true;
  sim.startIntroCountdown(10, true);
  sim.onlineDriverId = 1;
  sim.setWeatherSeed('ABCD1');
  sim.applyGrid(sim.drivers.map((d) => d.id), 10);
  sim.step(0.05);
  sim.step(0.05);
  assert.equal((sim as unknown as { weatherPlan: unknown[] }).weatherPlan.length, 2);
});

test('Ban: hujan mewajibkan pit dengan ban rekomendasi, dan tidak bisa dibatalkan', () => {
  const { sim, d } = racing();
  sim.step(0.01);
  assert.deepEqual([sim.weatherTyre(d), d.boxRequested], [null, false]);
  sim.toggleRain();
  sim.step(0.01);
  assert.deepEqual([sim.weatherTyre(d), d.nextTyre, d.boxRequested, d.tyreChosen], ['W', 'W', true, false], 'dipilih untuk puncak hujan, bukan genangan sekarang');
  assert.equal(sim.toggleBoxRequest(d.id), true);
  assert.equal(d.boxRequested, true);

  // Sebaliknya: ban basah di trek yang mengering
  d.tyreCompound = 'W';
  d.boxRequested = false;
  sim.toggleRain();
  sim.waterPct = 60;
  sim.step(0.01);
  assert.equal(sim.weatherTyre(d), null, 'masih terlalu basah untuk ban kering');
  sim.waterPct = 20;
  sim.step(0.01);
  assert.deepEqual([sim.weatherTyre(d), d.boxRequested], ['S', true]);
  d.lap = sim.totalLaps;
  assert.equal(sim.weatherTyre(d), null, 'lap terakhir tidak sempat ganti ban');
});

test('Tawaran ban: 5 detik di trek, tanpa jawaban pilihannya muncul di pit sampai ban dipasang', () => {
  const { sim, d } = racing();
  const timer = new TyreCallTimer();
  assert.equal(timer.update(sim, d, 0.1), null);
  sim.toggleRain();
  sim.step(0.01);
  assert.equal(timer.update(sim, d, 0.1), 'ask');
  let shown = 0;
  while (timer.update(sim, d, 0.1) === 'ask') shown += 0.1;
  assert.ok(Math.abs(shown - TYRE_ASK_SEC) < 0.3, `${shown}`);
  assert.equal(timer.update(sim, d, 10), null, 'tidak muncul lagi di trek');
  d.pitState = 'pit_in';
  assert.equal(timer.update(sim, d, 0.1), 'pick');
  d.pitState = 'pit_box';
  d.pitTimer = 2.5;
  assert.equal(timer.update(sim, d, 0.1), 'pick');
  d.pitTimer = 1;
  assert.equal(timer.update(sim, d, 0.1), null, 'ban sudah dipasang');
});

test('Tawaran ban: menjawab Ya memakai ban itu dan pilihan di pit tidak muncul', () => {
  const { sim, d } = racing();
  const timer = new TyreCallTimer();
  sim.toggleRain();
  sim.step(0.01);
  assert.equal(timer.update(sim, d, 0.1), 'ask');
  sim.setDriverNextTyre(d.id, 'W');
  assert.equal(timer.update(sim, d, 0.1), null);
  d.pitState = 'pit_box';
  d.pitTimer = 0.01;
  assert.equal(timer.update(sim, d, 0.1), null);
  sim.step(0.05);
  assert.deepEqual([d.tyreCompound, d.tyreChosen, sim.weatherTyre(d)], ['W', false, null]);
});

test('Kerusakan: warna naik bertahap, merah memanggil ke pit, pit stop mengganti semuanya', () => {
  const { sim, d } = racing();
  assert.equal(partGrade(d, 'frontWing'), 'ok');
  const grades = [0.05, 0.06, 0.08].map((hit) => (hitPart(d, 'frontWing', hit), partGrade(d, 'frontWing')));
  assert.deepEqual(grades, ['light', 'worn', 'broken']);
  hitPart(d, 'floor', 0.12);
  assert.deepEqual([brokenParts(d), partsToReplace(d)], [['frontWing'], ['frontWing', 'floor']]);
  sim.step(0.01);
  assert.equal(d.boxRequested, true);
  assert.equal(sim.toggleBoxRequest(d.id), false, 'panggilan komponen boleh dibatalkan pemain');
  sim.step(0.01);
  assert.equal(d.boxRequested, false, 'dan tidak dipanggil berulang');
  d.detachedWheel = 'rl';
  assert.equal(partGrade(d, 'rl'), 'broken');
  d.pitState = 'pit_box';
  d.pitTimer = 0.01;
  sim.step(0.05);
  assert.deepEqual(partsToReplace(d), []);
});

test('Kerusakan: menabrak dari belakang merusak sayap depan sendiri dan sayap belakang lawan', () => {
  const sim = new RaceSimulation();
  sim.racePhase = 'racing';
  sim.manualDriveEnabled = false;
  sim.drivers = sim.drivers.slice(0, 2);
  const [rear, front] = sim.drivers;
  sim.drivers.forEach((d, i) => Object.assign(d, { lap: 2, trackT: 0.5 + (i * 4) / sim.circuitLengthMeters, laneOffset: 0, speedKmh: i ? 120 : 180 }));
  sim.drivers.forEach((d) => (d.totalProgress = 1 + d.trackT));
  sim.step(1 / 60);
  assert.ok((rear.parts?.frontWing ?? 0) > 0.3, JSON.stringify(rear.parts));
  assert.ok((front.parts?.rearWing ?? 0) > 0.3, JSON.stringify(front.parts));
});

test('Cuaca berbalik sebelum sempat pit: panggilan dan bannya batal', () => {
  const { sim, d } = racing(10);
  d.tyreCompound = 'M';
  sim.rainActive = true;
  sim.waterPct = 60;
  sim.step(0.02);
  assert.deepEqual([d.boxRequested, ['I', 'W'].includes(d.nextTyre)], [true, true]);
  sim.rainActive = false;
  sim.waterPct = 0;
  sim.step(0.02);
  assert.deepEqual([d.boxRequested, ['S', 'M', 'H'].includes(d.nextTyre)], [false, true]);
});

test('Simpan dan muat membawa hujan dan sisa rencana cuaca', () => {
  const { sim } = racing(10);
  const plan = [{ atLap: 4, rain: false, heavy: true }];
  Object.assign(sim, { rainActive: true, rainPeakPct: 45, waterPct: 40, weatherPlan: plan });
  const other = racing(10).sim;
  assert.ok(other.deserialize(sim.serialize()));
  assert.deepEqual([other.rainActive, other.rainPeakPct, (other as unknown as { weatherPlan: unknown }).weatherPlan], [true, 45, plan]);
});
