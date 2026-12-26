import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CIRCUITS } from '../src/engine/circuits';
import { PRACTICE_LAPS, RaceSimulation } from '../src/engine/RaceSimulation';

const TRACK_M = 1200;
const run = (sim: RaceSimulation, until: () => boolean, maxSec = 600) => {
  for (let t = 0; t < maxSec && !until(); t += 0.05) sim.step(0.05);
};
function warmup(manual = false): RaceSimulation {
  const sim = new RaceSimulation();
  sim.worldTrackLengthMeters = TRACK_M;
  sim.manualDriveEnabled = manual;
  sim.startIntroCountdown(10, true, PRACTICE_LAPS);
  return sim;
}

test('Pemanasan: 3 lap latihan lalu lap formasi tanpa berhenti, dan balapan tetap mulai dari lap 1', () => {
  const sim = warmup();
  const d = sim.drivers[0];
  const stages: string[] = [];
  let slowest = Infinity;
  run(sim, () => {
    const label = sim.warmupStage(d) === 'practice' ? `practice ${sim.practiceLap(d)}` : `${sim.warmupStage(d)}`;
    if (stages.at(-1) !== label) stages.push(label);
    if (d.totalProgress > PRACTICE_LAPS - 0.1 && d.totalProgress < PRACTICE_LAPS + 0.1) slowest = Math.min(slowest, d.speedKmh);
    return sim.racePhase !== 'formation';
  });
  assert.deepEqual(stages, ['practice 1', 'practice 2', 'practice 3', 'formation', 'grid', 'null']);
  assert.ok(slowest > 60, `tidak berhenti di antara latihan dan formasi (${slowest.toFixed(0)} km/h)`);
  assert.equal(sim.racePhase, 'countdown');
  assert.ok(sim.drivers.every((x) => x.lap === 1 && x.totalProgress < 0 && x.tyreLife === 100));
});

test('Pemanasan: menabrak mobil AI tetap terasa tapi integritas tidak berkurang; saat balapan berkurang', () => {
  const hit = (phase: 'practice' | 'formation' | 'racing') => {
    const sim = warmup(true);
    if (phase === 'racing') sim.racePhase = 'racing';
    sim.worldTrackLengthMeters = sim.circuitLengthMeters;
    const [me, ai] = [sim.drivers[0], sim.drivers[4]];
    sim.drivers = [me, ai];
    const at = phase === 'formation' ? PRACTICE_LAPS + 0.3 : 0.3;
    Object.assign(me, { trackT: 0.3, totalProgress: at, laneOffset: 0, speedKmh: 260 });
    Object.assign(ai, { trackT: 0.3 + 4 / sim.circuitLengthMeters, totalProgress: at + 4 / sim.circuitLengthMeters, laneOffset: 0.3, speedKmh: 90 });
    sim.setManualInput(me.id, 0, 1, 0);
    sim.step(1 / 60);
    return { me, ai };
  };
  for (const phase of ['practice', 'formation'] as const) {
    const { me, ai } = hit(phase);
    assert.ok(me.speedKmh < 200 && ai.speedKmh > 100, `${phase}: benturan terjadi (${me.speedKmh.toFixed(0)}, ${ai.speedKmh.toFixed(0)})`);
    assert.deepEqual([me, ai].map((d) => RaceSimulation.integrityPct(d)), [100, 100], phase);
  }
  assert.ok(RaceSimulation.integrityPct(hit('racing').me) < 95);
});

test('Akhir lap formasi: mobil pemain diarahkan sendiri ke kotaknya, mulus, tanpa input', () => {
  const sim = warmup(true);
  const me = sim.drivers[0];
  // 5 mobil sudah parkir; pemain datang kencang di tepi trek
  sim.drivers.slice(1, 6).forEach((d, i) => Object.assign(d, { formationAt: Date.now(), gridSlot: i, gridParked: true, speedKmh: 0 }));
  sim.drivers = sim.drivers.slice(0, 6);
  Object.assign(me, { trackT: 0.8, totalProgress: PRACTICE_LAPS + 0.8, laneOffset: 5, speedKmh: 250 });
  let jump = 0;
  let sideways = 0;
  while (me.formationAt === undefined) {
    sim.setManualInput(me.id, 0, 1, 0);
    sim.step(0.05);
  }
  assert.equal(me.gridSlot, 5);
  for (let i = 0; i < 1200 && !me.gridParked; i++) {
    const before = { p: me.totalProgress, lane: me.laneOffset };
    // Setir ngawur: kemudi sudah diambil alih
    sim.setManualInput(me.id, 1, 0, 1);
    sim.step(0.05);
    if (sim.racePhase !== 'formation') break;
    jump = Math.max(jump, (me.totalProgress - before.p) * TRACK_M);
    sideways = Math.max(sideways, Math.abs(me.laneOffset - before.lane));
    assert.ok(me.totalProgress >= before.p, `tidak mundur (${before.p} -> ${me.totalProgress}, ${sim.racePhase})`);
  }
  assert.ok(me.gridParked, 'sampai di kotaknya');
  assert.ok(jump < 5 && sideways < 0.3, `tidak melompat (maju ${jump.toFixed(1)} m, samping ${sideways.toFixed(2)} m per langkah)`);
  assert.equal(me.speedKmh, 0);
  assert.equal(me.laneOffset, 4.2);
});

test('Pemanasan di sirkuit asli: semua mobil tiba di grid sebelum batas waktu', () => {
  for (const id of ['monza', 'monaco'] as const) {
    const sim = warmup();
    sim.circuitLengthMeters = CIRCUITS[id].lengthMeters;
    sim.worldTrackLengthMeters = CIRCUITS[id].lengthMeters * 0.65;
    const cap = (sim as unknown as { formationCapSec: number });
    sim.startIntroCountdown(10, true, PRACTICE_LAPS);
    let sec = 0;
    for (; sim.racePhase === 'formation'; sec += 0.05) sim.step(0.05);
    console.log(`${id}: pemanasan AI ${sec.toFixed(0)} dtk`);
    assert.ok(sec < cap.formationCapSec || sim.gridOrder, id);
    assert.ok(sim.drivers.every((d) => d.gridParked), `${id}: tidak ada yang tertinggal`);
  }
});
