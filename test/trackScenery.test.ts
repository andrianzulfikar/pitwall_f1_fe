import test from 'node:test';
import assert from 'node:assert/strict';
import { CIRCUITS } from '../src/engine/circuits';
import { FENCE_MIN_ELEVATION_M } from '../src/engine/RaceSimulation';
import { TYRE_RADIUS_M, tyreStacks } from '../src/engine/Scenery';
import {
  barrierPoint,
  barrierSegments,
  buildSite,
  buildTrackCurves,
  KERB_SPACING_M,
  kerbMask,
  planRunoff,
  planStands,
  sampleCurve,
  scatterSpots,
  sharpCorners,
} from '../src/engine/trackLayout';

for (const data of Object.values(CIRCUITS)) {
  const curves = buildTrackCurves(data);
  const site = buildSite(data, curves.trackCurve, curves.pitCurve, curves.pitLayout);
  const hw = data.trackWidth / 2;
  const dense = sampleCurve(curves.trackCurve, 1, true);
  const pit = sampleCurve(curves.pitCurve, 1, false);
  const nearest = (pts: typeof dense, x: number, z: number) => Math.min(...pts.map((p) => Math.hypot(p.x - x, p.z - z)));

  test(`${data.id}: pagar tidak memotong trek mana pun atau jalan pit`, () => {
    const segments = barrierSegments(site);
    // Sebagian besar kedua sisi tetap berpagar (terowongan memang tanpa pagar)
    const open = data.tunnel ? 1 - (data.tunnel.to - data.tunnel.from) : 1;
    assert.ok(segments.length > site.samples.length * open * 1.2, `hanya ${segments.length} ruas`);
    for (const seg of segments) {
      assert.ok(seg.a.h < FENCE_MIN_ELEVATION_M);
      for (const p of [barrierPoint(site, seg.a, seg.side), barrierPoint(site, seg.b, seg.side)]) {
        assert.ok(Number.isFinite(p.x) && Number.isFinite(p.z));
        assert.ok(nearest(dense, p.x, p.z) >= hw + 7, `pagar terlalu dekat trek di ${p.x.toFixed(0)},${p.z.toFixed(0)}`);
        assert.ok(nearest(pit, p.x, p.z) >= data.pitWidth / 2 + 1, `pagar di jalan pit ${p.x.toFixed(0)},${p.z.toFixed(0)}`);
      }
    }
  });

  test(`${data.id}: kerb hanya di tikungan`, () => {
    const samples = sampleCurve(curves.trackCurve, KERB_SPACING_M, true);
    const mask = kerbMask(samples);
    const n = samples.length;
    assert.ok(mask.some(Boolean) && !mask.every(Boolean));
    mask.forEach((on, i) => {
      if (!on) return;
      const corner = Array.from({ length: 11 }, (_, j) => samples[(i + j - 5 + n) % n]).some((p) => Math.abs(p.k) > 1 / 230);
      assert.ok(corner, `kerb di ruas lurus, sampel ${i}`);
    });
  });

  test(`${data.id}: tribun & pohon di luar lintasan, semua koordinat berhingga`, () => {
    const stands = planStands(site);
    assert.ok(stands.length > 0);
    const spots = scatterSpots(site, stands, 400, 15, 55, 14, 3);
    for (const s of stands) assert.ok(nearest(dense, s.x, s.z) >= hw + 9);
    for (const s of spots) {
      assert.ok([s.x, s.y, s.z].every(Number.isFinite));
      assert.ok(nearest(dense, s.x, s.z) >= hw + 13);
    }
    for (const p of [...site.samples, ...dense]) assert.ok([p.x, p.y, p.z, p.rx, p.rz, p.k].every(Number.isFinite));
  });
}

for (const data of Object.values(CIRCUITS)) {
  const curves = buildTrackCurves(data);
  const site = buildSite(data, curves.trackCurve, curves.pitCurve, curves.pitLayout);
  const hw = data.trackWidth / 2;
  const runoff = planRunoff(site, !data.harborWater);
  const n = site.samples.length;

  test(`${data.id}: kerikil hanya di luar tikungan, tidak di pit/jembatan`, () => {
    const corners = sharpCorners(site.samples);
    assert.ok(corners.length >= (data.id === 'spa' ? 2 : 4) && corners.length <= 16, `${corners.length} tikungan`);
    const pit = sampleCurve(curves.pitCurve, 1, false);
    runoff.gravel.forEach((width, s) => {
      const side = s === 0 ? -1 : 1;
      if (data.harborWater) assert.ok(width.every((w) => w === 0));
      width.forEach((w, i) => {
        if (w === 0) return;
        const p = site.samples[i];
        assert.ok(w > 0 && w <= 1 && p.h < 1);
        // Ada tikungan yang sisi luarnya `side` di sekitar sampel ini (trail 45 m + celah gabung)
        assert.ok(
          corners.some((c) => c.side === side && [-n, 0, n].some((k) => i + k >= c.start - 9 && i + k <= c.end + 22)),
          `kerikil jauh dari tikungan, sampel ${i} sisi ${side}`
        );
        const off = (hw + 9) * side;
        assert.ok(Math.min(...pit.map((q) => Math.hypot(q.x - p.x - p.rx * off, q.z - p.z - p.rz * off))) >= data.pitWidth / 2);
      });
    });
    const covered = runoff.gravel.reduce((sum, width) => sum + width.filter((w) => w > 0).length, 0);
    assert.ok(covered < n * 0.6, 'kerikil tidak boleh di mana-mana');
  });

  test(`${data.id}: dinding ban di luar jangkauan mobil dan tidak melewati papan`, () => {
    const stacks = tyreStacks(site, runoff.walls, 2);
    assert.ok(stacks.length > 0 && stacks.length * 30 <= 40000, `${stacks.length} tumpukan`);
    const dense = sampleCurve(curves.trackCurve, 0.5, true);
    for (const s of stacks) {
      const d = Math.min(...dense.map((p) => Math.hypot(p.x - s.x, p.z - s.z)));
      assert.ok(d - TYRE_RADIUS_M > hw + 7.7, `ban terlalu dekat: ${(d - hw).toFixed(2)}`);
      assert.ok(d + TYRE_RADIUS_M < hw + 9.15, `ban menembus papan: ${(d - hw).toFixed(2)}`);
    }
  });
}
