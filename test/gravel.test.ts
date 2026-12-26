import test from 'node:test';
import assert from 'node:assert/strict';
import { RaceSimulation, RUNOFF_GRAVEL_RIGHT, RUNOFF_TYRES_RIGHT } from '../src/engine/RaceSimulation';

/** Satu mobil manual di trek lurus, di lajur `lane`; `bits` mengisi seluruh lap. */
function setup(bits: number, lane: number, speedKmh: number, waterPct = 0) {
  const sim = new RaceSimulation();
  sim.racePhase = 'racing';
  sim.manualDriveEnabled = true;
  sim.manualDriverId = sim.drivers[0].id;
  sim.circuitLengthMeters = 5000;
  sim.setTrackCurvature(new Array(200).fill(0));
  if (bits) sim.setRunoff(new Uint8Array(200).fill(bits));
  sim.waterPct = waterPct;
  sim.drivers.splice(1);
  const d = sim.drivers[0];
  d.speedKmh = speedKmh;
  d.laneOffset = lane;
  return { sim, d };
}

const OFF = 9;

test('Kerikil: hanya di sisi & posisi yang berzona, tanpa data tetap rumput', () => {
  const { sim } = setup(RUNOFF_GRAVEL_RIGHT, 0, 0);
  assert.equal(sim.surfaceAt(OFF, 0.5), 'gravel');
  assert.equal(sim.surfaceAt(-OFF, 0.5), 'grass');
  assert.equal(sim.surfaceAt(6.2, 0.5), 'kerb');
  assert.equal(sim.surfaceAt(OFF), 'grass');
  assert.equal(setup(0, 0, 0).sim.surfaceAt(OFF, 0.5), 'grass');
});

test('Kerikil: menghentikan mobil jauh lebih cepat dari rumput', () => {
  const coast = (bits: number, brake: number) => {
    const { sim, d } = setup(bits, OFF, 200);
    sim.setManualInput(d.id, 0, 0, brake);
    let m = 0;
    for (let i = 0; i < 3600 && d.speedKmh > 20; i++) {
      sim.step(1 / 60);
      m += d.speedKmh / 3.6 / 60;
    }
    return m;
  };
  for (const brake of [0, 1]) {
    const grass = coast(0, brake);
    const gravel = coast(RUNOFF_GRAVEL_RIGHT, brake);
    console.log(`200->20 km/h ${brake ? 'rem penuh' : 'meluncur'}: rumput ${grass.toFixed(0)} m, kerikil ${gravel.toFixed(0)} m`);
    assert.ok(gravel < grass * 0.85, `${gravel} vs ${grass}`);
  }
});

test('Kerikil: dari diam selalu bisa keluar, kering & hujan, 30/60 fps, dan tetap bisa dibelokkan', () => {
  for (const water of [0, 100]) {
    for (const fps of [30, 60]) {
      for (const steer of [0, -1]) {
        const { sim, d } = setup(RUNOFF_GRAVEL_RIGHT, OFF, 0, water);
        d.tyreCompound = 'S';
        d.tyreTemp = 68;
        d.tyreLife = 20;
        sim.setManualInput(d.id, steer, 1, 0);
        for (let i = 0; i < fps * 4; i++) sim.step(1 / fps);
        const label = `air ${water}% ${fps} fps setir ${steer}`;
        assert.ok(Number.isFinite(d.speedKmh) && Number.isFinite(d.laneOffset), label);
        if (steer === 0) assert.ok(d.speedKmh > 30, `${label}: ${d.speedKmh} km/h`);
        else assert.ok(d.laneOffset < sim.trackHalfWidth, `${label}: harus kembali ke aspal (${d.laneOffset})`);
      }
    }
  }
});

test('Terjebak di kerikil atau rumput: maju dan mundur cepat, cukup menahan pedal', () => {
  for (const bits of [RUNOFF_GRAVEL_RIGHT, 0]) {
    for (const water of [0, 100]) {
      const go = setup(bits, OFF, 0, water);
      go.sim.setManualInput(go.d.id, 0, 1, 0);
      for (let i = 0; i < 120; i++) go.sim.step(1 / 60);
      assert.ok(go.d.speedKmh > 28, `maju 2 dtk: ${go.d.speedKmh.toFixed(0)} km/h`);

      // Masih melaju pelan, rem ditahan terus: berhenti lalu langsung mundur tanpa perlu dilepas dulu
      const back = setup(bits, OFF, 20, water);
      const from = back.d.totalProgress;
      back.sim.setManualInput(back.d.id, 0, 0, 0.6);
      for (let i = 0; i < 180; i++) back.sim.step(1 / 60);
      assert.ok(back.sim.car.reverse && back.d.speedKmh > 18, `mundur 3 dtk: ${back.d.speedKmh.toFixed(0)} km/h`);
      assert.ok(back.d.totalProgress < from, 'benar-benar mundur');
    }
  }
});

test('Dinding ban: menahan mobil, kecepatan berkurang, rusak ringan, tidak menabrak tiap frame', () => {
  const { sim, d } = setup(RUNOFF_TYRES_RIGHT, 11, 150);
  const limit = sim.trackHalfWidth + 6.5;
  sim.setManualInput(d.id, 1, 0, 0);
  let hits = 0;
  let damage = d.bodyDamage;
  for (let i = 0; i < 120; i++) {
    sim.step(1 / 60);
    assert.ok(d.laneOffset <= limit + 1e-9, `menembus dinding (${d.laneOffset})`);
    if (d.bodyDamage > damage + 1e-3) hits++;
    damage = d.bodyDamage;
  }
  assert.ok(hits >= 1 && hits <= 3, `benturan ${hits}`);
  assert.ok(damage > 0 && damage < 0.2, `kerusakan ${damage}`);
  assert.ok(d.speedKmh < 110, `kecepatan harus berkurang (${d.speedKmh})`);
});
