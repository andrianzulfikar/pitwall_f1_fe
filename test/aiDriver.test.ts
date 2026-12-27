import test from 'node:test';
import assert from 'node:assert/strict';
import { AiTrack, aiSteer, parseAiLevel } from '../src/engine/AiDriver';
import { F1_TEAMS } from '../src/core/teams';
import { RaceSimulation } from '../src/engine/RaceSimulation';

const LEN = 3000;
const N = 600;
/** Lurus dengan satu tikungan kiri radius 40 m di 1500–1600 m (rad per lap). */
const corner = Array.from({ length: N }, (_, i) => (i >= 300 && i < 320 ? LEN / 40 : 0));

/** Sim di trek lurus: mobil AI (dipilih lewat indeks) + mobil "pemain lain" yang melaju tetap. */
function straight(halfWidth: number, cars: { at: number; lane: number; kmh: number }[]) {
  const hits: number[] = [];
  const sim = new RaceSimulation(undefined, undefined, (id) => hits.push(id));
  sim.racePhase = 'racing';
  sim.manualDriveEnabled = false;
  sim.circuitLengthMeters = 5000;
  sim.trackHalfWidth = halfWidth;
  sim.drivers = sim.drivers.slice(2, 2 + cars.length);
  sim.drivers.forEach((d, i) => {
    const { at, lane, kmh } = cars[i];
    d.trackT = d.targetTrackT = at / 5000;
    d.totalProgress = 1 + d.trackT;
    d.lap = 2;
    d.laneOffset = d.targetLaneOffset = lane;
    d.speedKmh = kmh;
    d.isRemotePeer = i > 0;
  });
  return { sim, hits, ai: sim.drivers[0] };
}

test('AI: backward pass membuat rem cukup awal dan tetap benar saat grip turun', () => {
  const track = new AiTrack();
  track.ensure(corner, LEN, 9, 1.5);
  for (const grip of [0.8, 1]) {
    for (let i = 0; i < N; i++) {
      const v = track.speedAt(i / N, grip);
      const next = track.speedAt((i + 1) / N, grip);
      assert.ok(v * v - next * next <= 2 * 20 * grip * (LEN / N) + 1e-6, `rem berlebihan di sampel ${i} (${v} -> ${next})`);
    }
  }
  const apex = track.speedAt(310 / N, 1);
  assert.ok(apex < 30, `tikungan radius 40 m harus lambat (${apex})`);
  assert.ok(track.speedAt(290 / N, 1) < 60, 'harus sudah mengerem 50 m sebelum tikungan');
  assert.ok(track.speedAt(50 / N, 1) > 90, 'jauh dari tikungan tetap kencang');
  assert.ok(track.speedAt(290 / N, 0.8) < track.speedAt(290 / N, 1));
});

test('AI: racing line dalam batas trek, kontinu, dan luar-dalam-luar', () => {
  const track = new AiTrack();
  track.ensure(corner, LEN, 9, 1.5);
  let prev = track.lineAt(0);
  for (let i = 1; i <= N * 4; i++) {
    const x = track.lineAt(i / (N * 4));
    assert.ok(Math.abs(x) <= 7.5 + 1e-9, `keluar batas (${x})`);
    assert.ok(Math.abs(x - prev) < 0.5, `lompatan ${Math.abs(x - prev)} m di ${i}`);
    prev = x;
  }
  assert.ok(track.lineAt(310 / N) < -3, 'apex tikungan kiri di sisi kiri');
  assert.ok(track.lineAt(275 / N) > 1 && track.lineAt(345 / N) > 1, 'masuk & keluar dari sisi kanan');
});

test('AI: menyalip mobil lambat tanpa senggolan lalu kembali ke jalur', () => {
  const { sim, hits, ai } = straight(8, [{ at: 100, lane: 0, kmh: 250 }, { at: 220, lane: 0, kmh: 80 }]);
  const slow = sim.drivers[1];
  for (let i = 0; i < 400; i++) sim.step(1 / 60);
  assert.ok(ai.totalProgress > slow.totalProgress + 20 / 5000, 'harus sudah di depan');
  assert.equal(hits.length, 0);
  assert.ok(Math.abs(ai.laneOffset) < 1, `kembali ke racing line (${ai.laneOffset})`);
});

test('AI: dua lajur tertutup = mengikuti, tidak menabrak', () => {
  const { sim, hits, ai } = straight(4, [
    { at: 100, lane: 0, kmh: 280 }, { at: 220, lane: -1.6, kmh: 60 }, { at: 220, lane: 1.6, kmh: 60 },
  ]);
  for (let i = 0; i < 600; i++) sim.step(1 / 60);
  assert.equal(hits.length, 0);
  assert.ok(ai.totalProgress < sim.drivers[1].totalProgress, 'tetap di belakang');
  assert.ok(ai.speedKmh > 40 && ai.speedKmh < 80, `menyamakan laju (${ai.speedKmh})`);
});

test('AI: laju samping dibatasi dan balapan penuh deterministik', () => {
  assert.equal(aiSteer(3, -3, 0, false, 0.1), 3, 'mobil diam tidak bergeser');
  const run = () => {
    const sim = new RaceSimulation();
    sim.racePhase = 'racing';
    sim.manualDriveEnabled = false;
    sim.setTrackCurvature(Array.from({ length: N }, (_, i) => (i % 150 < 20 ? 250 : 0)));
    let maxLat = 0;
    for (let i = 0; i < 1800; i++) {
      const before = sim.drivers.map((d) => d.laneOffset);
      sim.step(1 / 60);
      sim.drivers.forEach((d, j) => {
        if (d.lateralVelocity === 0) maxLat = Math.max(maxLat, Math.abs(d.laneOffset - before[j]) * 60);
      });
    }
    return { maxLat, state: sim.drivers.map((d) => [d.trackT, d.laneOffset, d.speedKmh]) };
  };
  const a = run();
  assert.ok(a.maxLat <= 4.5 + 1e-6, `laju samping ${a.maxLat} m/s`);
  assert.deepEqual(run().state, a.state);
});

test('AI: langkah waktu 0 (dua frame berwaktu sama) tidak menghasilkan NaN', () => {
  const { sim, ai } = straight(9, [{ at: 100, lane: 2, kmh: 200 }]);
  sim.step(0);
  assert.ok(Number.isFinite(ai.headingOffset) && Number.isFinite(ai.laneOffset) && Number.isFinite(ai.speedKmh));
});

test('Laju puncak tim: yang ditampilkan sama dengan yang dicapai mobil pemain, dan AI tim kuat lebih cepat tapi rapat', () => {
  const byLevel = F1_TEAMS.map((_, i) => i).sort((a, b) => F1_TEAMS[b].level - F1_TEAMS[a].level);
  const [best, worst] = [byLevel[0], byLevel[9]];
  assert.ok(F1_TEAMS[best].topSpeedKmh > F1_TEAMS[worst].topSpeedKmh + 10);
  const single = (team: number) => {
    const sim = new RaceSimulation();
    sim.racePhase = 'racing';
    sim.setTotalLaps(30);
    const d = sim.drivers[team * 2];
    sim.drivers = [d];
    d.laneOffset = 0;
    return { sim, d };
  };
  for (const team of [best, worst]) {
    const { sim, d } = single(team);
    sim.worldTrackLengthMeters = 50_000;
    // DRS menambah laju di atas angka yang ditampilkan
    sim.safetyCarActive = false;
    (sim as unknown as { drsAllowed: () => boolean }).drsAllowed = () => false;
    sim.setManualInput(d.id, 0, 1, 0);
    d.speedKmh = 200;
    for (let i = 0; i < 1000; i++) sim.step(0.05);
    assert.ok(Math.abs(d.speedKmh - F1_TEAMS[team].topSpeedKmh) < 3, `${d.speedKmh.toFixed(0)} vs ${F1_TEAMS[team].topSpeedKmh}`);
  }
  const lapSec = (team: number) => {
    const { sim, d } = single(team);
    sim.manualDriveEnabled = false;
    d.isPlayer = false;
    sim.worldTrackLengthMeters = LEN;
    sim.setTrackCurvature(corner);
    let sec = 0;
    for (; d.totalProgress < 2; sec += 0.05) {
      d.boxRequested = false;
      sim.step(0.05);
    }
    return sec / 2;
  };
  const [fast, slow] = [lapSec(best), lapSec(worst)];
  console.log(`lap AI: terbaik ${fast.toFixed(1)} dtk, terlemah ${slow.toFixed(1)} dtk`);
  // Tim kuat tetap lebih cepat, tapi yang terlemah tidak boleh tertinggal jauh
  assert.ok(fast < slow * 0.99 && fast > slow * 0.93, `${fast} vs ${slow}`);
});

test('AI: menyerang dengan ERS saat memburu mobil di depan, berhenti di cadangan, dan mengisi lagi saat sendirian', () => {
  const { sim, ai } = straight(9, [{ at: 100, lane: 0, kmh: 250 }, { at: 140, lane: 5, kmh: 250 }]);
  sim.step(1 / 60);
  assert.equal(ai.ersMode, 'overtake');
  ai.ersBattery = 15;
  sim.step(1 / 60);
  assert.equal(ai.ersMode, 'auto');
  sim.drivers[1].trackT = sim.drivers[1].targetTrackT = 0.6;
  sim.step(1 / 60);
  const before = ai.ersBattery;
  for (let i = 0; i < 120; i++) sim.step(1 / 60);
  assert.equal(ai.ersMode, 'auto');
  assert.ok(ai.ersBattery > before + 1.5, `${before} -> ${ai.ersBattery}`);
});

test('Tingkat AI: makin mudah makin lambat, online selalu tingkat yang sama, nilai asing jadi sulit', () => {
  const kmh = (level: 'easy' | 'normal' | 'hard', online = false) => {
    const { sim, ai } = straight(9, [{ at: 100, lane: 0, kmh: 250 }]);
    sim.aiLevel = level;
    if (online) sim.onlineSpectating = true;
    for (let i = 0; i < 1200; i++) sim.step(1 / 60);
    return ai.speedKmh;
  };
  const [easy, normal, hard] = [kmh('easy'), kmh('normal'), kmh('hard')];
  assert.ok(easy < normal * 0.9 && normal < hard * 0.93, `${easy} ${normal} ${hard}`);
  assert.equal(kmh('easy', true), kmh('hard', true));
  assert.deepEqual(['easy', 'x', null].map(parseAiLevel), ['easy', 'hard', 'hard']);
});
