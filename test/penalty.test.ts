import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { setLang } from '../src/core/i18n';
import { CIRCUITS } from '../src/engine/circuits';
import { PIT_STOP_DURATION_SEC, RaceSimulation } from '../src/engine/RaceSimulation';
import { SunShadows } from '../src/engine/Shadows';
import { judgeContact } from '../src/engine/Stewards';
import { gantrySpots } from '../src/engine/TracksideBuildings';
import { BARRIER_SPACING_M, buildTrackCurves, sampleCurve } from '../src/engine/trackLayout';
import { chipContent } from '../src/features/hud/RaceChip';

const side = (towardMs: number, otherTowardMs: number) => judgeContact({ rearEnd: false, ahead: false, closingKmh: 0, towardMs, otherTowardMs });
const rear = (closingKmh: number, ahead = false) => judgeContact({ rearEnd: true, ahead, closingKmh, towardMs: 0, otherTowardMs: 0 });

/** Dua mobil di lintasan lurus, sisanya jauh; `gapM` = lawan di depan pemain. */
function duel(playerKmh: number, otherKmh: number, gapM = 5) {
  const sim = new RaceSimulation();
  sim.setTotalLaps(5);
  sim.racePhase = 'racing';
  const [p, o] = sim.drivers;
  sim.manualDriveEnabled = true;
  sim.manualDriverId = p.id;
  sim.drivers.forEach((d, i) => Object.assign(d, { lap: 2, trackT: 0.5 + i * 0.02, laneOffset: 0 }));
  Object.assign(p, { trackT: 0.2, totalProgress: 1.2, speedKmh: playerKmh });
  o.trackT = 0.2 + gapM / sim.circuitLengthMeters;
  Object.assign(o, { totalProgress: 1 + o.trackT, speedKmh: otherKmh });
  const collide = (dt = 0.016) => (sim as unknown as { checkCollisions(dt: number): void }).checkCollisions(dt);
  return { sim, p, o, collide };
}

test('Penalti: hanya yang bersalah, makin berat makin lama, paling banyak 5 detik', () => {
  assert.deepEqual([rear(20), rear(40), rear(80), rear(120), rear(120, true)], [null, 'light', 'careless', 'reckless', null]);
  assert.deepEqual([side(2, 0), side(3, 0), side(5, 0), side(8, 0)], [null, 'light', 'careless', 'reckless']);
  assert.deepEqual([side(3, 3), side(0, 4), side(-2, 5)], [null, null, null], 'saling mendekat atau lawan yang masuk');
  assert.equal(judgeContact({ rearEnd: true, ahead: false, closingKmh: 150, towardMs: 0, otherTowardMs: 2 }), null, 'lawan memotong lalu mengerem');
  assert.equal(judgeContact({ rearEnd: false, ahead: true, closingKmh: -40, towardMs: 8, otherTowardMs: 0 }), null, 'ditabrak dari belakang di sudut bodi');
  assert.equal(judgeContact({ rearEnd: false, ahead: true, closingKmh: -2, towardMs: 8, otherTowardMs: 0 }), 'reckless', 'bersisian, memepet lawan');
});

test('Penalti: dua pelanggaran pertama peringatan, berikutnya dihukum, totalnya dibatasi', () => {
  setLang('id');
  const { sim, p, o, collide } = duel(215, 180);
  collide();
  assert.deepEqual([p.offences, p.penaltySec ?? 0], [1, 0]);
  assert.equal(chipContent(sim, p, true).text, 'PERINGATAN: MENABRAK');
  const again = (kmh: number) => {
    for (let i = 0; i < 80; i++) collide(0.05 * Number(i < 79));
    Object.assign(p, { trackT: 0.2, laneOffset: 0, spinAngle: 0, airHeight: 0, speedKmh: 180 + kmh });
    Object.assign(o, { trackT: 0.2 + 5 / sim.circuitLengthMeters, laneOffset: 0, spinAngle: 0, airHeight: 0, speedKmh: 180 });
    collide();
  };
  // Dipisah dulu supaya jeda benturan habis
  p.trackT = 0.1;
  again(70);
  assert.deepEqual([p.offences, p.penaltySec ?? 0], [2, 0]);
  p.trackT = 0.1;
  again(35);
  assert.equal(p.penaltySec, 2);
  assert.equal(chipContent(sim, p, true).text, 'PENALTI 2 DETIK DI PIT');
  p.trackT = 0.1;
  again(150);
  assert.equal(p.penaltySec, 5);
});

test('Penalti: tidak ada saat ditabrak, saat kualifikasi, saat disetir otomatis, dan untuk AI', () => {
  const hit = duel(150, 260, -5);
  hit.collide();
  assert.deepEqual([hit.p.offences, hit.o.offences], [undefined, undefined]);
  const quali = duel(260, 150);
  quali.sim.racePhase = 'formation';
  quali.collide();
  assert.equal(quali.p.offences, undefined);
  const auto = duel(260, 150);
  auto.sim.manualDriveEnabled = false;
  auto.collide();
  assert.equal(auto.p.offences, undefined);
});

test('Penalti: yang ditabrak lalu terpental ke mobil lain tidak dihukum; tabrakan ringan di lap pertama juga tidak', () => {
  const { sim, p, o, collide } = duel(150, 280, -5);
  const third = sim.drivers[2];
  collide();
  // Pantulan benturan melempar pemain ke samping, kencang, ke mobil ketiga
  for (let i = 0; i < 20; i++) {
    p.laneOffset -= 0.4;
    collide(0.05);
  }
  Object.assign(third, { trackT: p.trackT, totalProgress: p.totalProgress, laneOffset: p.laneOffset - 1.8, speedKmh: p.speedKmh });
  p.laneOffset -= 0.2;
  o.trackT = 0.6;
  collide(0.02);
  assert.ok(Math.abs(third.lateralVelocity) > 1, 'benturan kedua terjadi');
  assert.deepEqual([p.offences, p.penaltySec], [undefined, undefined]);

  for (const [lap, offences] of [[1, undefined], [2, 1]] as const) {
    const d = duel(240, 180);
    d.p.lap = lap;
    d.collide();
    assert.equal(d.p.offences, offences, `lap ${lap}`);
  }
});

test('Penalti dijalani di pit: mobil diam dulu, baru kru bekerja, lalu lunas', () => {
  const stop = (penaltySec: number) => {
    const { sim, p } = duel(200, 180, 900);
    Object.assign(p, { penaltySec, boxRequested: true, pitState: 'pit_in', pitT: 0, bodyDamage: 0.4 });
    let boxed = 0;
    for (let i = 0; i < 6000 && p.pitState !== 'pit_out'; i++) {
      sim.step(0.02);
      if (p.pitState !== 'pit_box') continue;
      boxed += 0.02;
      if (p.pitTimer > PIT_STOP_DURATION_SEC + 0.03) assert.equal(p.bodyDamage, 0.4, 'kru belum bekerja');
    }
    assert.equal(p.penaltySec ?? 0, 0);
    return boxed;
  };
  const extra = stop(5) - stop(0);
  assert.ok(Math.abs(extra - 5) < 0.1, `${extra}`);
});

test('Penalti yang tidak sempat dijalani ditambahkan ke waktu finis', () => {
  const finish = (rivalBehindSec: number) => {
    const { sim, p, o } = duel(200, 200, 900);
    const cross = (sim as unknown as { crossFinishLine(d: typeof p): void }).crossFinishLine.bind(sim);
    Object.assign(p, { lap: 5, totalProgress: 5, penaltySec: 3 });
    Object.assign(o, { lap: 5, totalProgress: 4.9 });
    cross(p);
    assert.equal(sim.racePhase, 'racing', 'hasil belum sah');
    for (let t = 0; t < 4 && sim.racePhase === 'racing'; t += 0.05) {
      sim.step(0.05);
      if (t >= rivalBehindSec && o.lap === 5) {
        o.totalProgress = 5;
        cross(o);
      }
    }
    assert.equal(sim.racePhase, 'finished');
    return sim.getStandings()[0].id === p.id;
  };
  assert.equal(finish(1), false, 'lawan 1 detik di belakang menang');
  assert.equal(finish(10), true, 'selisihnya lebih besar dari penalti');
});

test('Penalti tetap berlaku saat lawan finis lebih dulu, dan saat balapan dijeda', () => {
  const { sim, p, o } = duel(200, 200, 900);
  const third = sim.drivers[2];
  const cross = (sim as unknown as { crossFinishLine(d: typeof p): void }).crossFinishLine.bind(sim);
  Object.assign(o, { lap: 5, totalProgress: 5 });
  Object.assign(p, { lap: 5, totalProgress: 4.99, penaltySec: 5 });
  Object.assign(third, { lap: 5, totalProgress: 4.985 });
  cross(o);
  assert.deepEqual(sim.getStandings().slice(0, 3).map((d) => d.id), [o.id, third.id, p.id]);

  const paused = duel(200, 200, 900);
  Object.assign(paused.p, { lap: 5, totalProgress: 5, penaltySec: 5 });
  (paused.sim as unknown as { crossFinishLine(d: typeof p): void }).crossFinishLine(paused.p);
  paused.p.finishedAt! -= 10_000; // jeda 10 detik: jam dinding maju, simulasi tidak
  paused.sim.step(0.05);
  assert.ok(paused.p.finishedAt! > Date.now() + 4000);
});

test('Gantry sponsor hanya di jalan lurus, supaya tidak menjadi garis hitam di tikungan', () => {
  for (const [id, data] of Object.entries(CIRCUITS)) {
    const spots = gantrySpots(sampleCurve(buildTrackCurves(data).trackCurve, BARRIER_SPACING_M, true, data.hills), () => true);
    assert.ok(spots.length >= 1, id);
    for (const p of spots) assert.ok(Math.abs(p.k) <= 1 / 350, `${id} ${p.k}`);
  }
});

test('Bayangan: dua tingkat jauh tidak pernah digambar di bingkai yang sama', () => {
  const sun = new SunShadows();
  sun.setCount(3);
  const at = new THREE.Vector3();
  sun.follow(at);
  const drawn = [0, 0, 0];
  for (let i = 0; i < 60; i++) {
    for (const l of sun.lights) l.shadow.needsUpdate = false;
    const heavy = sun.follow(at);
    const now = sun.lights.map((l) => l.shadow.needsUpdate);
    assert.ok(!(now[1] && now[2]));
    assert.equal(heavy, now[1] || now[2]);
    now.forEach((on, k) => (drawn[k] += Number(on)));
  }
  assert.deepEqual(drawn, [60, 30, 10]);
});
