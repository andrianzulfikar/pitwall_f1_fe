import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTimeOfDay, TIME_ORDER } from '../src/core/config';
import { CIRCUITS } from '../src/engine/circuits';
import { planMasts } from '../src/engine/NightLights';
import { BARRIER_OFFSET_M, buildSite, buildTrackCurves, inStand, planStands, sampleCurve } from '../src/engine/trackLayout';

for (const data of Object.values(CIRCUITS)) {
  const curves = buildTrackCurves(data);
  const site = buildSite(data, curves.trackCurve, curves.pitCurve, curves.pitLayout);
  const stands = planStands(site);
  const masts = planMasts(site, stands);
  const hw = data.trackWidth / 2;
  const dense = sampleCurve(curves.trackCurve, 1, true);
  const pit = sampleCurve(curves.pitCurve, 1, false);
  const nearest = (pts: typeof dense, x: number, z: number) => Math.min(...pts.map((p) => Math.hypot(p.x - x, p.z - z)));
  const length = curves.trackCurve.getLength();

  test(`${data.id}: tiang sorot di belakang pagar, di luar semua ruas trek, pit & tribun`, () => {
    assert.ok(masts.length > 0);
    for (const m of masts) {
      assert.ok([m.x, m.z, m.baseY, m.topY, m.dx, m.dz].every(Number.isFinite));
      assert.ok(m.topY - m.baseY >= 11);
      assert.ok(nearest(dense, m.x, m.z) >= hw + BARRIER_OFFSET_M + 0.4, `tiang terlalu dekat trek di ${m.x.toFixed(0)},${m.z.toFixed(0)}`);
      assert.ok(nearest(pit, m.x, m.z) >= data.pitWidth / 2 + 1);
      assert.ok(!inStand(stands, m.x, m.z, 0.4));
    }
  });

  test(`${data.id}: tidak ada celah gelap panjang dan tidak ada tiang di terowongan`, () => {
    const at = masts.map((m) => m.s / length).sort((a, b) => a - b);
    const inTunnel = (f: number) => !!data.tunnel && (data.tunnel.from <= data.tunnel.to ? f >= data.tunnel.from && f <= data.tunnel.to : f >= data.tunnel.from || f <= data.tunnel.to);
    at.forEach((f) => assert.ok(!inTunnel(f - 1e-4) || !inTunnel(f + 1e-4)));
    at.forEach((f, i) => {
      const next = i + 1 < at.length ? at[i + 1] : at[0] + 1;
      const mid = ((f + next) / 2) % 1;
      // Terowongan & area paddock (tanpa pagar maupun tiang) dikecualikan
      const p = curves.trackCurve.getPointAt(mid);
      const k = site.keepOut;
      if (inTunnel(mid) || (p.x > k.minX - 20 && p.x < k.maxX + 20 && p.z > k.minZ - 20 && p.z < k.maxZ)) return;
      assert.ok((next - f) * length <= 90, `celah ${((next - f) * length).toFixed(0)} m di lap ${f.toFixed(2)}`);
    });
  });
}

test('waktu balapan tersimpan: hanya day/afternoon/night, selain itu siang', () => {
  for (const tod of TIME_ORDER) assert.equal(parseTimeOfDay(tod), tod);
  for (const raw of [null, undefined, '', 'NIGHT', 'toString', 7]) assert.equal(parseTimeOfDay(raw), 'day');
});
