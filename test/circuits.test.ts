import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CIRCUITS } from '../src/engine/circuits';
import { PIT_BAY_SPACING_M } from '../src/engine/PitBays';
import { RaceSimulation, RUNOFF_TUNNEL, TUNNEL_WALL_GAP_M } from '../src/engine/RaceSimulation';
import { inPolygon } from '../src/engine/Scenery';
import { tunnelSamples } from '../src/engine/Tunnel';
import { buildSite, buildTrackCurves, planRunoff, Sample, sampleCurve } from '../src/engine/trackLayout';

/** Simpangan halus yang diizinkan dari garis asli (setelah warp); sisanya di luar ini = ruas yang sengaja digeser. */
const FIT_M = 12;
const FIT_SHARE = 0.9;
const FIT_MAX_M = 40;
const STEP = 4;

const loaded = Object.values(CIRCUITS).map((data) => {
  const curves = buildTrackCurves(data);
  return { data, ...curves, dense: sampleCurve(curves.trackCurve, STEP, true) };
});

/** Pasangan sampel tidak bertetangga (jarak busur cukup jauh) yang lebih dekat dari `limit`. */
function closePairs(dense: Sample[], width: number, limit: number): Array<[Sample, Sample]> {
  const n = dense.length;
  const adjacent = Math.ceil(((width + 20) * 2.2) / STEP);
  const out: Array<[Sample, Sample]> = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + adjacent; j < n; j++) {
      if (n - (j - i) < adjacent) continue;
      if (Math.hypot(dense[i].x - dense[j].x, dense[i].z - dense[j].z) < limit) out.push([dense[i], dense[j]]);
    }
  }
  return out;
}

for (const { data, trackCurve, pitCurve, pitLayout, dense } of loaded) {
  const hw = data.trackWidth / 2;

  test(`${data.id}: panjang lap sesuai & semua koordinat berhingga`, () => {
    assert.ok(Math.abs(trackCurve.getLength() / data.lengthMeters - 1) < 0.01, `${trackCurve.getLength()}`);
    for (const p of dense) assert.ok([p.x, p.y, p.z, p.k].every(Number.isFinite));
  });

  test(`${data.id}: tidak menimpa dirinya sendiri (kecuali jembatan dengan ruang bebas)`, () => {
    const pairs = closePairs(dense, data.trackWidth, data.trackWidth + 12);
    if (data.id !== 'suzuka') return assert.equal(pairs.length, 0, `${pairs.length} pasangan`);
    assert.ok(pairs.length > 0, 'angka-8 harus bersilangan');
    for (const [a, b] of pairs) {
      // Di tumpang tindih aspalnya: ruang bebas minimal 5,5 m + tebal dek 1 m
      if (Math.hypot(a.x - b.x, a.z - b.z) < data.trackWidth) assert.ok(Math.abs(a.y - b.y) >= 6.5, `bersilangan hanya beda ${a.y - b.y} m`);
    }
  });

  test(`${data.id}: radius minimum, pita jalan tidak terlipat`, () => {
    const n = dense.length;
    for (let i = 0; i < n; i++) {
      const [a, b, c] = [dense[(i - 2 + n) % n], dense[i], dense[(i + 2) % n]];
      const cross = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x));
      const r = (Math.hypot(b.x - a.x, b.z - a.z) * Math.hypot(c.x - b.x, c.z - b.z) * Math.hypot(c.x - a.x, c.z - a.z)) / (2 * cross || 1e-9);
      assert.ok(r >= hw + 5, `radius ${r.toFixed(1)} m di t=${(i / n).toFixed(3)}`);
    }
  });

  test(`${data.id}: lintasan start lurus di sepanjang pit, grid & garis lap`, () => {
    for (let s = -330; s <= 10; s += 5) {
      const p = trackCurve.getPointAt((s / data.lengthMeters + 1) % 1);
      assert.ok(Math.abs(p.z - 20) < 0.5 && Math.abs(p.y - trackCurve.getPointAt(0).y) < 0.1, `s=${s}: z=${p.z.toFixed(2)} y=${p.y}`);
    }
    // Grid mundur dari t=0,996 berada di samping pit: pit keluar sebelum garis lap, semua teluk di rentang grid
    const bays = pitLayout.teamX.map((x) => ({ x }));
    assert.ok(bays[0].x > trackCurve.getPointAt(1 - 420 / data.lengthMeters).x);
    assert.ok(pitCurve.getPointAt(1).x < trackCurve.getPointAt(0).x);
    assert.ok(bays[bays.length - 1].x - bays[0].x >= PIT_BAY_SPACING_M * (bays.length - 1) - 1);
  });

  test(`${data.id}: jalan pit & gedung pit bebas dari semua ruas trek`, () => {
    for (const q of sampleCurve(pitCurve, 2, false)) {
      // Ujung pit menyatu ke lintasan start; selain itu jaraknya dari ruas lain harus aman
      const near = dense.filter((p) => Math.abs(p.z - 20) > 1 && Math.hypot(p.x - q.x, p.z - q.z) < hw + data.pitWidth / 2 + 2);
      assert.equal(near.length, 0, `jalan pit menyentuh ruas lain di x=${q.x.toFixed(0)}`);
    }
    const back = pitLayout.laneZ + pitLayout.bayOffsetM + 4.2 + 6 + 7;
    for (const p of dense) {
      if (Math.abs(p.z - 20) < 1 || p.x < pitLayout.bays[0].x - 8 || p.x > pitLayout.teamX[9] + 22) continue;
      assert.ok(p.z - hw > back || p.z + hw < 20, `ruas di z=${p.z.toFixed(0)} menabrak gedung pit (belakang ${back.toFixed(0)})`);
    }
  });

  if (data.water) {
    test(`${data.id}: air di luar trek & jalan pit`, () => {
      const wet = [...dense, ...sampleCurve(pitCurve, 4, false)].filter((p) => inPolygon(data.water!, p.x, p.z));
      assert.equal(wet.length, 0, `${wet.length} sampel di dalam air`);
    });
  }

  test(`${data.id}: bentuk mengikuti sirkuit asli`, () => {
    const ref = data.ref!;
    const d = ref.map(([x, z]) => Math.min(...dense.map((p) => Math.hypot(p.x - x, p.z - z))));
    // Skala panjang akhir menggeser ref paling banyak beberapa meter
    const close = d.filter((v) => v <= FIT_M).length / d.length;
    assert.ok(close >= FIT_SHARE, `hanya ${(close * 100).toFixed(0)}% dalam ${FIT_M} m`);
    assert.ok(Math.max(...d) <= FIT_MAX_M, `simpangan terbesar ${Math.max(...d).toFixed(0)} m`);
  });
}

test('terowongan hanya di Monaco, mengikuti lintasan, dan menahan mobil di dalam dinding', () => {
  for (const { data, trackCurve, pitCurve, pitLayout, dense } of loaded) {
    assert.equal(!!data.tunnel, data.id === 'monaco');
    if (!data.tunnel) continue;
    const inside = tunnelSamples(data, trackCurve);
    assert.ok(inside.length * 4 > 300, 'terowongan terlalu pendek');
    // Tidak ada ruas lain di dalam massa bangunannya
    for (const p of inside) {
      const other = dense.some((q) => Math.min(Math.abs(q.s - p.s), data.lengthMeters - Math.abs(q.s - p.s)) > 90 && Math.hypot(q.x - p.x, q.z - p.z) < data.trackWidth + 8);
      assert.ok(!other);
    }
    const site = buildSite(data, trackCurve, pitCurve, pitLayout);
    const bits = planRunoff(site, false).bits;
    const mid = (data.tunnel.from + data.tunnel.to) / 2;
    assert.ok(bits[Math.floor(mid * bits.length)] & RUNOFF_TUNNEL);

    const sim = new RaceSimulation();
    sim.racePhase = 'racing';
    sim.manualDriveEnabled = true;
    sim.manualDriverId = sim.drivers[0].id;
    sim.trackHalfWidth = data.trackWidth / 2;
    sim.circuitLengthMeters = data.lengthMeters;
    sim.setTrackCurvature(new Array(200).fill(0));
    sim.setRunoff(new Uint8Array(200).fill(RUNOFF_TUNNEL));
    sim.drivers.splice(1);
    const d = sim.drivers[0];
    d.speedKmh = 150;
    for (const steer of [1, -1]) {
      sim.setManualInput(d.id, steer, 1, 0);
      for (let i = 0; i < 240; i++) {
        sim.step(1 / 60);
        // Setengah lebar mobil ~1 m: bodi tidak menembus dinding
        assert.ok(Math.abs(d.laneOffset) + 1 < sim.trackHalfWidth + TUNNEL_WALL_GAP_M, `${d.laneOffset}`);
      }
    }
  }
});

test('lap dihitung tepat sekali, lewat lintasan maupun lewat pit', () => {
  for (const { data, trackCurve, pitCurve } of loaded) {
    const tOf = (p: THREE.Vector3) => {
      let best = 0;
      let bestD = Infinity;
      for (let i = 0; i < 4000; i++) {
        const d = trackCurve.getPointAt(i / 4000).distanceToSquared(p);
        if (d < bestD) [bestD, best] = [d, i / 4000];
      }
      return best;
    };
    const entry = tOf(pitCurve.getPointAt(0));
    const exit = tOf(pitCurve.getPointAt(1));
    assert.ok(entry > 0.8 && exit > entry && exit < 1, `${data.id}: pit ${entry} -> ${exit}`);
    for (const pit of [false, true]) {
      const sim = new RaceSimulation();
      sim.racePhase = 'racing';
      sim.manualDriveEnabled = false;
      sim.totalLaps = 5;
      sim.circuitLengthMeters = data.lengthMeters;
      sim.pitEntryT = entry;
      sim.pitExitT = exit;
      sim.pitLaneLengthMeters = pitCurve.getLength() * 0.65;
      sim.setTrackCurvature(new Array(200).fill(0));
      sim.drivers.splice(1);
      const d = sim.drivers[0];
      d.trackT = entry - 0.02;
      d.totalProgress = 1 + d.trackT;
      d.lap = 2;
      d.boxRequested = pit;
      let pitted = false;
      const target = d.totalProgress + 0.2;
      for (let i = 0; i < 6000 && d.totalProgress < target; i++) {
        sim.step(1 / 30);
        pitted ||= d.pitState !== 'track';
      }
      assert.equal(pitted, pit, data.id);
      assert.equal(d.lap, 3, `${data.id} pit=${pit} lap ${d.lap} t=${d.trackT} v=${d.speedKmh} p=${d.totalProgress} ${d.pitState} ${entry}/${exit}`);
      assert.ok(Math.abs(d.totalProgress - (2 + d.trackT)) < 0.01, `${data.id}: progres ${d.totalProgress} t=${d.trackT}`);
    }
  }
});
