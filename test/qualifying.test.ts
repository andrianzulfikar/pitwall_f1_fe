import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseQualiLaps } from '../src/core/config';
import { CIRCUITS } from '../src/engine/circuits';
import { DriverState, QUALI_FADE_SEC, RaceSimulation, WORLD_SCALE } from '../src/engine/RaceSimulation';
import { buildTrackCurves, trackHeadings } from '../src/engine/trackLayout';
import { lapTimeText, qualiBoardVisible } from '../src/features/hud/QualiBoard';

function quali(laps = 1, id: 'monza' | 'monaco' = 'monza'): RaceSimulation {
  const sim = new RaceSimulation();
  sim.circuitLengthMeters = CIRCUITS[id].lengthMeters;
  sim.worldTrackLengthMeters = CIRCUITS[id].lengthMeters * 0.65;
  sim.manualDriveEnabled = false;
  sim.startIntroCountdown(10, true, laps);
  return sim;
}
const run = (sim: RaceSimulation, until: () => boolean, maxSec = 900) => {
  for (let t = 0; t < maxSec && !until(); t += 0.05) sim.step(0.05);
};

test('Kualifikasi: tiap mobil punya waktu, grid = urutan waktu, dan mobil parkir di kotaknya sendiri', () => {
  for (const id of ['monza', 'monaco'] as const) {
    const sim = quali(1, id);
    run(sim, () => sim.racePhase !== 'formation');
    const times = sim.drivers.map((d) => d.qualiMs!);
    assert.ok(times.every((ms) => ms > 15_000 && ms < 240_000), `${id} ${times}`);
    const byTime = [...sim.drivers].sort((a, b) => a.qualiMs! - b.qualiMs! || a.id - b.id).map((d) => d.id);
    assert.deepEqual(sim.gridOrder, byTime);
    assert.deepEqual([...sim.drivers].sort((a, b) => b.trackT - a.trackT).map((d) => d.id), byTime);
    assert.ok(sim.drivers.every((d) => d.gridParked), `${id}: parkir sendiri, bukan karena batas waktu`);
    console.log(`${id}: ${lapTimeText(Math.min(...times))} sampai ${lapTimeText(Math.max(...times))}`);
  }
});

test('Kualifikasi: posisi awal tidak menguntungkan; waktu terbaik yang dipakai; mundur lewat garis tidak dihitung', () => {
  const sim = quali(2);
  const time = (d: DriverState, before: number, at: number, clock: number) => {
    Object.assign(sim, { qualiClock: clock });
    d.totalProgress = at;
    (sim as unknown as { timeQualiLap(d: DriverState, before: number, dt: number): void }).timeQualiLap(d, before, 0.1);
  };
  const [a] = sim.drivers;
  time(a, -0.01, 0.01, 10.05);
  assert.equal(a.qualiMs, undefined);
  // Mundur melewati garis lalu maju lagi
  time(a, -0.01, 0.01, 20);
  time(a, 0.99, 1.01, 100.05);
  assert.equal(a.qualiMs, 90_000);
  time(a, 1.99, 2.01, 200.05);
  assert.equal(a.qualiMs, 90_000, 'lap kedua lebih lambat');
  time(a, 2.99, 3.01, 201);
  assert.equal(a.qualiMs, 90_000, 'lap setelahnya tidak dihitung');
});

test('Kualifikasi: pemain diam ada di urutan terakhir tanpa waktu', () => {
  const sim = quali(1);
  sim.manualDriveEnabled = true;
  sim.manualDriverId = 1;
  run(sim, () => sim.racePhase !== 'formation');
  assert.equal(sim.racePhase, 'countdown');
  assert.equal(sim.gridOrder![19], 1);
  assert.equal(sim.qualiStandings()[19].qualiMs, undefined);
});

test('Papan hasil: tampil setelah kualifikasi sendiri selesai sampai lampu start padam', () => {
  const sim = quali(1);
  const [me, other] = sim.drivers;
  assert.equal(qualiBoardVisible(sim, me.id), false);
  me.pitState = 'track';
  me.totalProgress = 1.01;
  assert.deepEqual([qualiBoardVisible(sim, me.id), qualiBoardVisible(sim, other.id)], [true, false]);
  sim.racePhase = 'countdown';
  assert.equal(qualiBoardVisible(sim, other.id), true);
  sim.racePhase = 'racing';
  assert.equal(qualiBoardVisible(sim, me.id), false);
  assert.deepEqual([lapTimeText(83_456), lapTimeText(60_005), lapTimeText(undefined)], ['1:23.456', '1:00.005', '-']);
  assert.deepEqual([3, '5', 4, 99, null].map(parseQualiLaps), [3, 5, 1, 1, 1]);
});

test('Hasil kualifikasi dari host menggantikan hasil layar ini', () => {
  const sim = quali(1);
  assert.equal(sim.qualiResult(), null);
  const times = sim.drivers.map((d) => 100_000 - d.id * 1000);
  times[4] = 0;
  sim.applyQuali(times);
  assert.deepEqual(sim.qualiResult(), times);
  const order = sim.formationOrder();
  assert.deepEqual([order[0], order[19]], [20, 5]);
  sim.applyQuali([1, 2]);
  assert.deepEqual(sim.formationOrder(), order);
});

test('Kualifikasi mulai dari pit: semua keluar satu per satu tanpa tercatat pit stop', () => {
  const sim = quali(1);
  assert.ok(sim.drivers.every((d) => d.pitState === 'pit_box' && d.totalProgress < 0));
  const out = new Map<number, number>();
  let sec = 0;
  run(sim, () => {
    sec += 0.05;
    for (const d of sim.drivers) if (d.pitState === 'track' && !out.has(d.id)) out.set(d.id, sec);
    return out.size === 20;
  });
  assert.equal(out.size, 20);
  assert.ok(new Set(out.values()).size > 15, 'tidak keluar bersamaan');
  assert.ok(sim.drivers.every((d) => !d.pitStops && d.totalProgress < 0 && d.qualiMs === undefined));
  assert.equal(Math.min(...out.values()), out.get(sim.manualDriverId!), 'mobil pemain keluar lebih dulu');
});

test('Setelah kualifikasi: layar meredup mulus, mobil dipindah saat gelap, ban dingin lalu panas, grid tidak berubah', () => {
  const sim = quali(1);
  run(sim, () => sim.qualiClosed);
  const order = sim.qualiStandings().map((d) => d.id);
  let last = sim.fade;
  let peak = 0;
  let moved = -1;
  for (let t = 0; t < 2 * QUALI_FADE_SEC + 0.2; t += 1 / 60) {
    const before = sim.warmupStage(sim.drivers[0]);
    sim.step(1 / 60);
    assert.ok(Math.abs(sim.fade - last) < 0.06, `lompat ${last} ke ${sim.fade}`);
    last = sim.fade;
    peak = Math.max(peak, last);
    if (before === 'quali' && sim.warmupStage(sim.drivers[0]) !== 'quali') moved = sim.fade;
  }
  assert.deepEqual([peak, moved, last], [1, 1, 0]);
  assert.ok(sim.drivers.every((d) => d.tyreTemp < 80 && d.pitState === 'track' && d.totalProgress < 0.1), 'mulai lagi dari grid dengan ban dingin');
  // Mobil tercepat sengaja tertinggal di lap pemanasan
  const pole = sim.drivers.find((d) => d.id === order[0])!;
  const arrived: number[] = [];
  let hot = 0;
  run(sim, () => {
    if (pole.totalProgress > 0.1 && pole.totalProgress < 0.5) pole.speedKmh = Math.min(pole.speedKmh, 60);
    for (const d of sim.drivers) if (d.formationAt !== undefined && !arrived.includes(d.id)) arrived.push(d.id);
    if (sim.racePhase === 'formation') hot = Math.min(...sim.drivers.map((d) => d.tyreTemp));
    return sim.racePhase !== 'formation';
  });
  assert.ok(hot >= 90, `ban panas di grid (${hot.toFixed(0)})`);
  assert.notDeepEqual(arrived, order);
  assert.deepEqual(sim.gridOrder, order);
});

/** Jalankan sampai lampu start; catat mobil yang bertumpuk dan yang lewat tengah selama menuju grid. */
function enterGrid(sim: RaceSimulation): { overlaps: number; middle: Set<number>; sec: number } {
  const middle = new Set<number>();
  let overlaps = 0;
  let sec = 0;
  run(sim, () => {
    sec += 0.05;
    const inZone = sim.racePhase === 'formation' ? sim.drivers.filter((d) => d.formationAt !== undefined) : [];
    for (const a of inZone) {
      if (!a.gridParked && a.totalProgress > 0.98 && Math.abs(a.laneOffset) < 1) middle.add(a.id);
      for (const b of inZone) {
        if (a.id < b.id && Math.abs(a.totalProgress - b.totalProgress) * sim.circuitLengthMeters < 8 && Math.abs(a.laneOffset - b.laneOffset) < 2) overlaps++;
      }
    }
    return sim.racePhase !== 'formation';
  });
  return { overlaps, middle, sec };
}

test('Masuk grid: tiap mobil lewat sisi kotaknya sendiri, tidak berbaris di tengah dan tidak saling tembus', () => {
  for (const id of ['monza', 'monaco'] as const) {
    for (const scramble of [false, true]) {
      const sim = quali(1, id);
      run(sim, () => sim.qualiClosed);
      run(sim, () => sim.warmupStage(sim.drivers[0]) === 'formation' && sim.fade === 0);
      // Urutan di lintasan dibalik total: kotak depan harus melewati yang sudah parkir
      if (scramble) for (const d of sim.drivers) {
        const at = 0.5 + (sim.qualiStandings().indexOf(d) * 30) / sim.circuitLengthMeters;
        Object.assign(d, { trackT: at, targetTrackT: at, totalProgress: at, speedKmh: 150, laneOffset: 0 });
      }
      const order = sim.qualiStandings().map((d) => d.id);
      const { overlaps, middle, sec } = enterGrid(sim);
      console.log(`${id} ${scramble ? 'acak' : 'urut'}: tumpuk ${overlaps}, lewat tengah ${middle.size}, ${sec.toFixed(0)} dtk`);
      assert.equal(overlaps, 0, `${id} ${scramble}`);
      assert.ok(sim.drivers.every((d) => d.gridParked), `${id} ${scramble}: semua sampai`);
      assert.deepEqual(sim.gridOrder, order);
      if (!scramble) assert.ok(middle.size <= 4, `${id}: ${middle.size} mobil lewat tengah`);
    }
  }
});

test('Batas waktu kualifikasi mengikuti sirkuit: di trek berkelok AI termudah pun sempat mencatat waktu', () => {
  const sim = new RaceSimulation();
  const data = CIRCUITS.monaco;
  const { trackCurve } = buildTrackCurves(data);
  const heading = trackHeadings(trackCurve);
  sim.circuitLengthMeters = data.lengthMeters;
  sim.worldTrackLengthMeters = trackCurve.getLength() * WORLD_SCALE;
  sim.trackHalfWidth = data.trackWidth / 2;
  const n = 800;
  const at = (i: number) => heading[Math.round((((i + n) % n) / n) * heading.length) % heading.length];
  // rad per lap, positif = kiri
  sim.setTrackCurvature(Array.from({ length: n }, (_, i) => (Math.atan2(Math.sin(at(i + 1) - at(i - 1)), Math.cos(at(i + 1) - at(i - 1))) * n) / 2));
  sim.manualDriveEnabled = false;
  sim.aiLevel = 'easy';
  sim.startIntroCountdown(10, true, 1);
  run(sim, () => sim.qualiClosed);
  assert.equal(sim.drivers.filter((d) => !d.qualiMs).length, 0);
});
