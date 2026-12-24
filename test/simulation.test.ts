import test from 'node:test';
import assert from 'node:assert/strict';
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
