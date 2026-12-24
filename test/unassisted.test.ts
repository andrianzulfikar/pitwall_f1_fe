import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createCarState, stepCar, type CarEnv } from '../src/engine/CarPhysics';
import { CIRCUITS } from '../src/engine/circuits';
import { RaceSimulation, WORLD_SCALE } from '../src/engine/RaceSimulation';
import { buildTrackCurves, trackHeadings } from '../src/engine/trackLayout';

const env = (): CarEnv => ({
  grip: 1, massKg: 850, powerFactor: 1, capKmh: Infinity, dragPerS: 0, ers: 'auto', battery: 80, manualGear: null, drsAllowed: false,
});

/** Mobil pemain sendirian di sirkuit lingkaran beradius `radiusM` (m dunia, positif = belok kiri, 0 = lurus). */
function circle(radiusM: number, speedKmh: number) {
  const sim = new RaceSimulation();
  sim.racePhase = 'racing';
  sim.manualDriveEnabled = true;
  sim.drivers.splice(1);
  const d = sim.drivers[0];
  sim.manualDriverId = d.id;
  const worldM = radiusM === 0 ? 5000 : 2 * Math.PI * Math.abs(radiusM);
  sim.circuitLengthMeters = worldM;
  sim.worldTrackLengthMeters = worldM * WORLD_SCALE;
  sim.setTrackCurvature(new Array(100).fill(radiusM === 0 ? 0 : Math.sign(radiusM) * 2 * Math.PI));
  d.trackT = 0.1;
  d.totalProgress = 0.1;
  d.laneOffset = 0;
  d.speedKmh = speedKmh;
  return { sim, d };
}

test('Tanpa bantuan: setir lurus di tikungan = garis lurus di dunia, jalan tidak ikut membelokkan mobil', () => {
  for (const r of [300, -300]) {
    const { sim, d } = circle(r, 150);
    const pos = () => {
      const a = (d.trackT - 0.1) * 2 * Math.PI;
      const rr = Math.abs(r) + Math.sign(r) * d.laneOffset;
      return { along: rr * Math.sin(a), side: rr * Math.cos(a) - Math.abs(r) };
    };
    sim.setManualInput(d.id, 0, 0.3, 0);
    while (Math.abs(d.laneOffset) < sim.trackHalfWidth + 3) sim.step(1 / 60);
    const p = pos();
    assert.ok(p.along > 60, `sudah melaju ${p.along.toFixed(0)} m`);
    assert.ok(Math.abs(p.side) < 0.4, `menyimpang ${p.side.toFixed(2)} m dari garis lurus`);
  }
});

test('Tanpa bantuan: lupa belok = menabrak pembatas dan kehilangan kecepatan, bukan menyusuri tikungan', () => {
  const { sim, d } = circle(60, 200);
  sim.setManualInput(d.id, 0, 1, 0);
  for (let i = 0; i < 240; i++) sim.step(1 / 60);
  assert.ok(d.bodyDamage > 0.1, `kerusakan ${d.bodyDamage}`);
  assert.ok(d.speedKmh < 100, `laju ${d.speedKmh}`);
});

test('Tanpa bantuan: setir dilepas tidak meluruskan mobil ke arah jalan', () => {
  const { sim, d } = circle(0, 150);
  sim.setManualInput(d.id, 0.4, 0.3, 0);
  for (let i = 0; i < 12; i++) sim.step(1 / 60);
  sim.setManualInput(d.id, 0, 0.3, 0);
  for (let i = 0; i < 20; i++) sim.step(1 / 60);
  const heading = d.headingOffset;
  assert.ok(heading < -0.01, `hidung ke kanan (${heading})`);
  for (let i = 0; i < 20; i++) sim.step(1 / 60);
  assert.ok(Math.abs(d.headingOffset - heading) < Math.abs(heading) * 0.1, `${heading} -> ${d.headingOffset}`);
});

test('Kamera: arah mobil di dunia tetap saat setir lurus melewati hairpin Monaco (tidak bergoyang)', () => {
  const data = CIRCUITS.monaco;
  const { trackCurve } = buildTrackCurves(data);
  const headings = trackHeadings(trackCurve);
  const { sim, d } = circle(0, 60);
  sim.circuitLengthMeters = data.lengthMeters;
  sim.worldTrackLengthMeters = trackCurve.getLength() * WORLD_SCALE;
  sim.setTrackHeading(headings);
  const tangent = new THREE.Vector3();
  const worldYaw = () => {
    trackCurve.getTangentAt(d.trackT, tangent);
    return Math.atan2(tangent.x, tangent.z) + d.headingOffset;
  };
  // Tikungan tertajam: bagian dengan perubahan arah terbesar
  let at = 0;
  const turn = (i: number) => Math.abs(Math.sin(headings[(i + 8) % headings.length] - headings[i]));
  for (let i = 1; i < headings.length; i++) if (turn(i) > turn(at)) at = i;
  d.trackT = at / headings.length - 0.004;
  d.totalProgress = d.trackT;
  sim.setManualInput(d.id, 0, 0.2, 0);
  sim.step(1 / 60);
  const start = worldYaw();
  for (let i = 0; i < 60 && Math.abs(d.laneOffset) < sim.trackHalfWidth + 4; i++) {
    sim.step(1 / 60);
    const off = worldYaw() - start;
    assert.ok(Math.abs(Math.sin(off)) < 0.01, `bergoyang ${off.toFixed(3)} rad di langkah ${i}`);
  }
  assert.ok(Math.abs(d.headingOffset) > 0.2, 'mobil harus sudah melewati tikungan');
});

test('Tanpa bantuan: rem penuh di kecepatan rendah mengunci roda, rem sebagian tidak', () => {
  const slide = (brake: number) => {
    const car = Object.assign(createCarState(), { id: 1, vx: 110 / 3.6 });
    for (let i = 0; i < 60; i++) stepCar(car, { steer: 0.5, throttle: 0, brake }, env(), 1 / 120);
    return { locked: car.slideFront, yaw: Math.abs(car.yawRate) };
  };
  const full = slide(1);
  const light = slide(0.3);
  assert.equal(full.locked, 1);
  assert.equal(light.locked, 0);
  assert.ok(full.yaw < light.yaw * 0.3, 'roda depan terkunci tidak bisa membelok');
});

test('Keseimbangan: gas penuh atau rem sebagian sambil menikung tidak melintir di aspal kering, tapi di trek licin ekor keluar', () => {
  const maxSlip = (kmh: number, throttle: number, brake: number, grip = 1) => {
    const car = Object.assign(createCarState(), { id: 1, vx: kmh / 3.6 });
    let max = 0;
    for (let i = 0; i < 240; i++) {
      stepCar(car, { steer: 0.6, throttle, brake }, { ...env(), grip }, 1 / 120);
      if (Math.hypot(car.vx, car.vy) > 9) max = Math.max(max, Math.abs(Math.atan2(car.vy, car.vx)));
    }
    return max;
  };
  assert.ok(maxSlip(80, 1, 0) < 0.15, `gas penuh ${maxSlip(80, 1, 0)}`);
  assert.ok(maxSlip(150, 0, 0.3) < 0.2, `rem sambil belok ${maxSlip(150, 0, 0.3)}`);
  assert.ok(maxSlip(80, 1, 0, 0.55) > 0.5, `trek licin ${maxSlip(80, 1, 0, 0.55)}`);
});

test('Ekor keluar: ban menangkapnya lagi, dengan setir tenang maupun dibalas penuh', () => {
  const slipAfter = (steer: number) => {
    const car = Object.assign(createCarState(), { id: 1, vx: 40, vy: 15, yawRate: -1.2 });
    for (let i = 0; i < 100; i++) stepCar(car, { steer, throttle: 0.2, brake: 0 }, env(), 1 / 120);
    return Math.atan2(car.vy, car.vx);
  };
  assert.ok(Math.abs(slipAfter(0)) < 0.05, `setir tenang ${slipAfter(0)}`);
  assert.ok(Math.abs(slipAfter(-1)) < 0.2, `balas penuh ${slipAfter(-1)}`);
});

test('Mundur: hanya setelah rem dilepas lalu ditekan lagi, gas mengembalikan ke maju', () => {
  const { sim, d } = circle(0, 40);
  const hold = (throttle: number, brake: number, sec: number) => {
    sim.setManualInput(d.id, 0, throttle, brake);
    for (let i = 0; i < sec * 60; i++) sim.step(1 / 60);
  };
  hold(0, 1, 3);
  const stopped = d.totalProgress;
  assert.equal(d.speedKmh, 0);
  assert.equal(sim.car.reverse, false, 'menahan rem hanya berhenti');
  hold(0, 0, 0.2);
  hold(0, 1, 2);
  assert.ok(d.totalProgress < stopped && d.speedKmh > 10 && d.speedKmh < 30, `mundur ${d.speedKmh}`);
  hold(1, 0, 3);
  assert.equal(sim.car.reverse, false);
  assert.ok(d.totalProgress > stopped);
});

test('Lap: mundur melewati garis lalu maju lagi tidak menambah lap', () => {
  const { sim, d } = circle(0, 0);
  d.trackT = 0.001;
  d.totalProgress = 1.001;
  d.lap = 2;
  const hold = (throttle: number, brake: number, sec: number) => {
    sim.setManualInput(d.id, 0, throttle, brake);
    for (let i = 0; i < sec * 60; i++) sim.step(1 / 60);
  };
  hold(0, 0, 0.1);
  hold(0, 1, 3);
  assert.ok(d.trackT > 0.99, `mundur melewati garis (${d.trackT})`);
  hold(1, 0, 4);
  assert.ok(d.trackT < 0.5);
  assert.equal(d.lap, 2);
});

test('Rusak berat: mobil yang terbalik arah di dekat pembatas tetap sampai ke pit saat kemudi diserahkan ke AI', () => {
  const { sim, d } = circle(0, 0);
  d.trackT = sim.pitEntryT - 0.1;
  d.laneOffset = -sim.trackHalfWidth - 5;
  d.headingOffset = 2.8;
  d.bodyDamage = 0.7;
  sim.step(1 / 60);
  assert.equal(d.boxRequested, true);
  sim.manualDriveEnabled = false;
  for (let i = 0; i < 60 * 60 && d.pitState === 'track'; i++) sim.step(1 / 60);
  assert.equal(d.pitState, 'pit_in');
  assert.ok(Math.abs(d.headingOffset) < 0.2);
});

test('Pit: pemain harus berada di sisi kanan untuk masuk pintu pit', () => {
  for (const [lane, state] of [[3, 'pit_in'], [-3, 'track']] as const) {
    const { sim, d } = circle(0, 80);
    d.trackT = sim.pitEntryT - 0.002;
    d.laneOffset = lane;
    d.boxRequested = true;
    sim.setManualInput(d.id, 0, 0.3, 0);
    for (let i = 0; i < 60; i++) sim.step(1 / 60);
    assert.equal(d.pitState, state);
    assert.equal(d.boxRequested, state === 'track', 'yang terlewat tetap meminta pit di lap berikutnya');
  }
});
