import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { maxLateralAccel } from '../src/engine/CarPhysics';
import { CIRCUITS } from '../src/engine/circuits';
import { buildCockpitGeometries } from '../src/engine/Cockpit';
import { adviceFor, findTurns, nextTurn, REACTION_SEC } from '../src/engine/DriveGuide';
import { RaceSimulation, WORLD_SCALE } from '../src/engine/RaceSimulation';
import { buildTrackCurves, trackHeadings } from '../src/engine/trackLayout';

/** Sama dengan SceneManager.computeTrackCurvature (rad per lap, positif = kiri). */
function curvatures(curve: THREE.Curve<THREE.Vector3>, n = 800): number[] {
  const at = (i: number) => curve.getTangentAt(((i + n) % n) / n).setY(0).normalize();
  return Array.from({ length: n }, (_, i) => {
    const a = at(i - 1);
    const b = at(i + 1);
    return Math.atan2(a.z * b.x - a.x * b.z, a.dot(b)) / (2 / n);
  });
}

/** Trek lurus dengan satu tikungan: `rad` total (positif = kiri) sepanjang `lengthM`, mulai di 500 m dari 2000 m. */
function oneTurn(rad: number, lengthM: number) {
  const k = Array.from({ length: 1000 }, (_, i) => (i * 2 >= 500 && i * 2 < 500 + lengthM ? (rad / lengthM) * 2000 : 0));
  return findTurns(k, 2000);
}

test('Tikungan: arah kiri/kanan dan tajam/tumpul/hairpin dikenali', () => {
  const shapes = [oneTurn(1.5, 40), oneTurn(-1.5, 40), oneTurn(0.8, 120), oneTurn(-Math.PI, 50)].map((t) => {
    assert.equal(t.length, 1);
    return `${t[0].dir} ${t[0].shape}`;
  });
  assert.deepEqual(shapes, ['left sharp', 'right sharp', 'left wide', 'right hairpin']);
  assert.equal(oneTurn(0.1, 100).length, 0, 'belokan sangat halus bukan tikungan');
});

test('Tikungan berikutnya: jarak dihitung melewati garis start, 0 selama di dalam tikungan', () => {
  const turns = oneTurn(1.5, 40);
  assert.ok(Math.abs(nextTurn(turns, 0.2)!.distance - 0.05) < 0.002);
  assert.equal(nextTurn(turns, 0.26)!.distance, 0);
  assert.ok(Math.abs(nextTurn(turns, 0.9)!.distance - 0.35) < 0.002);
  assert.equal(nextTurn([], 0.5), null);
});

test('Tikungan sungguhan: belokan pertama Monza kanan tajam, La Source di Spa hairpin kanan', () => {
  const first = (id: 'monza' | 'spa') => {
    const { trackCurve } = buildTrackCurves(CIRCUITS[id]);
    const { turn } = nextTurn(findTurns(curvatures(trackCurve), trackCurve.getLength() * WORLD_SCALE), 0)!;
    return `${turn.dir} ${turn.shape}`;
  };
  assert.equal(first('monza'), 'right sharp');
  assert.equal(first('spa'), 'right hairpin');
});

test('Anjuran: gas di bawah kecepatan aman, lepas gas sedikit di atasnya, rem bila jauh di atas', () => {
  assert.deepEqual([40, 51, 60].map((v) => adviceFor(v, 50)), ['gas', 'lift', 'brake']);
});

for (const data of Object.values(CIRCUITS)) {
  test(`Panduan ${data.id}: menuruti warna panah (telat 0,2 dtk) menghasilkan satu lap bersih`, () => {
    const { trackCurve } = buildTrackCurves(data);
    const len = trackCurve.getLength() * WORLD_SCALE;
    const sim = new RaceSimulation();
    sim.racePhase = 'racing';
    sim.manualDriveEnabled = true;
    sim.drivers.splice(1);
    const d = sim.drivers[0];
    sim.manualDriverId = d.id;
    sim.circuitLengthMeters = data.lengthMeters;
    sim.worldTrackLengthMeters = len;
    sim.trackHalfWidth = data.trackWidth / 2;
    sim.setTrackCurvature(curvatures(trackCurve));
    sim.setTrackHeading(trackHeadings(trackCurve));
    Object.assign(d, { trackT: 0.002, totalProgress: 0.002, laneOffset: 0, speedKmh: 60 });

    const dt = 1 / 60;
    const seen: string[] = [];
    let time = 0;
    let widest = 0;
    for (; d.totalProgress < 1.002 && time < 200; time += dt) {
      const v = d.speedKmh / 3.6;
      seen.push(adviceFor(v, sim.guideSpeed(d, d.trackT + (v * REACTION_SEC) / len)));
      const act = seen[Math.max(0, seen.length - 13)];
      // Setir menuju racing line; pedal hanya dari warna panah
      const ahead = Math.max(12, v * 0.6);
      const aim = Math.atan(((d.laneOffset - sim.guideLane(d.trackT + ahead / len)) * WORLD_SCALE) / ahead);
      const bend = sim.curvatureAt(d.trackT + (v * 0.12) / len) + ((aim - d.headingOffset) * 2.2) / Math.max(10, v * 0.5);
      const steer = Math.max(-1, Math.min(1, (-bend * v * v) / maxLateralAccel(v, 1, 850)));
      sim.setManualInput(d.id, steer, act === 'gas' ? 1 : 0, act === 'brake' ? 0.75 : 0);
      sim.step(dt);
      widest = Math.max(widest, Math.abs(d.laneOffset));
    }
    assert.ok(d.totalProgress >= 1.002, `tidak selesai (${time.toFixed(0)} dtk)`);
    assert.equal(d.bodyDamage, 0);
    assert.ok(widest < sim.trackHalfWidth + 1.2, `keluar trek ${widest.toFixed(1)} m`);
    assert.ok(seen.includes('brake') && seen.filter((a) => a === 'gas').length > seen.length / 2, 'gas dominan, rem tetap muncul');
  });
}

test('Geometri kokpit: tanpa NaN dan hemat segitiga', () => {
  let tris = 0;
  for (const [name, geo] of Object.entries(buildCockpitGeometries())) {
    for (const attr of Object.values(geo.attributes)) assert.ok(Array.from(attr.array).every(Number.isFinite), name);
    tris += geo.attributes.position.count / 3;
  }
  assert.ok(tris < 9000, `segitiga ${tris}`);
});
