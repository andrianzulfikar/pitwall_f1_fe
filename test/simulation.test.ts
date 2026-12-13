import test from 'node:test';
import assert from 'node:assert/strict';
import { RaceSimulation } from '../src/engine/RaceSimulation';

test('RaceSimulation menginisialisasi 20 pembalap dan 2 pemain tim', () => {
  const sim = new RaceSimulation();
  assert.equal(sim.drivers.length, 20);
  const players = sim.drivers.filter((d) => d.isPlayer);
  assert.equal(players.length, 2);
});

test('Skala 1:1 membedakan progres lap Monza (5793m) vs Monaco (3337m)', () => {
  const monza = new RaceSimulation();
  monza.circuitLengthMeters = 5793;
  const monaco = new RaceSimulation();
  monaco.circuitLengthMeters = 3337;

  const t0Monza = monza.drivers[0].totalProgress;
  const t0Monaco = monaco.drivers[0].totalProgress;
  monza.step(0.05);
  monaco.step(0.05);

  const deltaMonza = monza.drivers[0].totalProgress - t0Monza;
  const deltaMonaco = monaco.drivers[0].totalProgress - t0Monaco;
  assert.ok(deltaMonaco > deltaMonza, 'Monaco (lebih pendek) harus punya progress lap lebih besar');
});

test('Hujan memperlambat ban slick dan Safety Car menurunkan kecepatan', () => {
  const sim = new RaceSimulation();
  sim.waterPct = 50;
  sim.step(0.05);
  const wetSlickSpeed = sim.drivers[0].speedKmh;
  assert.ok(wetSlickSpeed < 260, `Kecepatan ban slick di trek basah harus turun (${wetSlickSpeed})`);

  sim.waterPct = 0;
  sim.toggleSafetyCar();
  sim.step(0.05);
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
