import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { buttonBrake, buttonThrottle, createCarState, stepCar, type CarEnv } from '../src/engine/CarPhysics';
import { CIRCUITS } from '../src/engine/circuits';
import { RaceSimulation, WORLD_SCALE } from '../src/engine/RaceSimulation';
import { buildTrackCurves, trackHeadings } from '../src/engine/trackLayout';

const env = (): CarEnv => ({
  grip: 1, massKg: 850, powerFactor: 1, capKmh: Infinity, dragPerS: 0, ers: 'auto', battery: 80, manualGear: null, drsAllowed: false, looseGroundPush: 0,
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
  d.bodyDamage = 1;
  sim.step(1 / 60);
  assert.equal(d.boxRequested, true);
  sim.manualDriveEnabled = false;
  for (let i = 0; i < 60 * 60 && d.pitState === 'track'; i++) sim.step(1 / 60);
  assert.equal(d.pitState, 'pit_in');
  assert.ok(Math.abs(d.headingOffset) < 0.2);
});

test('Keluar trek dan spin menggerus ban sampai wajib pit', () => {
  const wear = (setup: (d: ReturnType<typeof circle>['d'], sim: RaceSimulation) => void) => {
    const { sim, d } = circle(0, 100);
    setup(d, sim);
    sim.setManualInput(d.id, 0, 0.6, 0);
    for (let i = 0; i < 180; i++) {
      setup(d, sim);
      sim.step(1 / 60);
    }
    return 100 - d.tyreLife;
  };
  const clean = wear(() => undefined);
  const grass = wear((d, sim) => (d.laneOffset = sim.trackHalfWidth + 3));
  assert.ok(grass > clean + 3, `rumput ${grass.toFixed(1)} vs aspal ${clean.toFixed(1)}`);

  const { sim, d } = circle(0, 140);
  d.headingOffset = 1.7;
  d.tyreLife = 20;
  sim.step(1 / 60);
  assert.ok(d.tyreLife < 12, `satu spin memakan ban (${d.tyreLife.toFixed(1)})`);
  sim.step(1 / 60);
  assert.equal(RaceSimulation.mustPit(d), true);
  assert.equal(d.boxRequested, true);
  assert.ok(RaceSimulation.integrityPct(d) > 90, 'bodinya sendiri masih utuh');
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

test('Hujan: ban kering, Intermediate, lalu Wet bergantian paling menggigit saat air bertambah', () => {
  const best = (water: number) => (['M', 'I', 'W'] as const).reduce((a, b) => (RaceSimulation.compoundGrip(b, water) > RaceSimulation.compoundGrip(a, water) ? b : a));
  assert.deepEqual([0, 15, 45, 85].map(best), ['M', 'M', 'I', 'W']);
  for (const c of ['S', 'M', 'H'] as const) assert.ok(RaceSimulation.compoundGrip(c, 85) < RaceSimulation.compoundGrip('W', 85) * 0.7, c);
});

test('Hujan deras: tombol gas, lepas gas, atau rem sambil menikung tidak melintir dengan ban Wet, tapi ban kering melintir', () => {
  const maxSlip = (compound: 'M' | 'W', kmh: number, steer: number, gas: boolean, brake: boolean) => {
    const grip = RaceSimulation.tyreGrip(compound, 84, 1, 85);
    const car = Object.assign(createCarState(), { id: 1, vx: kmh / 3.6 });
    let max = 0;
    for (let i = 0; i < 480; i++) {
      const v = Math.hypot(car.vx, car.vy);
      const throttle = gas ? buttonThrottle(Math.max(steer, Math.abs(car.steer)), v, grip, 850) : 0;
      stepCar(car, { steer, throttle, brake: brake ? buttonBrake(steer, v, grip) : 0 }, { ...env(), grip }, 1 / 120);
      if (v > 8) max = Math.max(max, Math.abs(Math.atan2(car.vy, car.vx)));
    }
    return max;
  };
  for (const kmh of [40, 60, 90, 130, 180, 240]) {
    for (const steer of [0.5, 1]) {
      for (const [gas, brake] of [[true, false], [false, false], [false, true]]) {
        const slip = maxSlip('W', kmh, steer, gas, brake);
        assert.ok(slip < 0.25, `W ${kmh} km/h setir ${steer} gas ${gas} rem ${brake}: ${slip}`);
      }
    }
  }
  assert.ok(maxSlip('M', 90, 0.5, true, false) > 0.8, 'ban kering di genangan harus melintir');
});

test('Tombol gas: penuh di aspal kering, tertahan di jalan licin dan lebih tertahan saat berbelok', () => {
  assert.equal(buttonThrottle(1, 20, 0.93, 850), 1);
  const straight = buttonThrottle(0, 20, 0.65, 850);
  assert.ok(straight < 1 && buttonThrottle(1, 20, 0.65, 850) < straight * 0.8, `${straight}`);
  assert.equal(buttonThrottle(0, 70, 0.65, 850), 1, 'di kecepatan tinggi downforce menahan tenaga penuh');
});
