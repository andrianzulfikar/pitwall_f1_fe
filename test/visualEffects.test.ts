import test from 'node:test';
import assert from 'node:assert/strict';
import { CIRCUITS } from '../src/engine/circuits';
import { RaceSimulation } from '../src/engine/RaceSimulation';
import { planScatter } from '../src/engine/Scenery';
import { puffFor } from '../src/engine/Steam';
import { puddleAt, tileNoise } from '../src/engine/Surface';
import { RIPPLE_SIZE_M, snapRipple } from '../src/engine/Ripples';
import { smoothSections } from '../src/engine/CarModel';
import * as THREE from 'three';
import '../src/engine/Shadows';
import { buildTrackCurves, buildSite, planRunoff } from '../src/engine/trackLayout';

test('Derau: nilainya 0..1, bervariasi, dan menyambung di tepi ubin', () => {
  const n = 256;
  const h = tileNoise(n);
  let min = 1;
  let max = 0;
  let inner = 0;
  let seam = 0;
  for (let i = 0; i < h.length; i++) {
    min = Math.min(min, h[i]);
    max = Math.max(max, h[i]);
  }
  for (let y = 0; y < n; y++) {
    seam = Math.max(seam, Math.abs(h[y * n] - h[y * n + n - 1]));
    for (let x = 1; x < n; x++) inner = Math.max(inner, Math.abs(h[y * n + x] - h[y * n + x - 1]));
  }
  assert.ok(min >= 0 && max <= 1 && max - min > 0.4, `${min}..${max}`);
  assert.ok(seam <= inner, `lompatan di tepi ${seam} > ${inner}`);
});

test('Uap: jenis gumpalan mengikuti keadaan mobil', () => {
  const d = new RaceSimulation().drivers[0];
  const puff = (over: Partial<typeof d>, decel = 0, wet = false, puddle = 0) =>
    puffFor({ ...d, fallDrop: 0, pitState: 'track', laneOffset: 0, speedKmh: 200, ...over }, decel, wet, 7, puddle);
  assert.equal(puff({}), null, 'melaju biasa di trek kering');
  assert.equal(puff({ pitState: 'pit_box', speedKmh: 0 }), 'steam');
  assert.equal(puff({ pitState: 'pit_in', speedKmh: 80 }), null);
  assert.equal(puff({ speedKmh: 0 }), 'steam', 'diam di grid');
  assert.equal(puff({}, 150), 'smoke');
  assert.equal(puff({}, 150, true), 'spray', 'trek basah: air, bukan asap');
  assert.equal(puff({}, 0, true, 0.9), 'splash', 'menerjang genangan');
  assert.equal(puff({ speedKmh: 20 }, 0, true, 0.9), null, 'pelan: air tidak terlempar');
  assert.equal(puff({}, 0, false, 0.9), null, 'kering: tidak ada genangan');
  assert.equal(puff({ laneOffset: -9 }), 'dust');
  assert.equal(puff({ laneOffset: 9, fallDrop: 2 }), null, 'jatuh dari jembatan');
});

test('Sebaran rumput & batu: di luar trek, tidak di kerikil, sama setiap kali', () => {
  for (const data of Object.values(CIRCUITS)) {
    if (data.harborWater) continue;
    const c = buildTrackCurves(data);
    const site = buildSite(data, c.trackCurve, c.pitCurve, c.pitLayout);
    const runoff = planRunoff(site, true);
    const spots = planScatter(site, runoff, 300, 61);
    assert.ok(spots.length > 200, `${data.id}: hanya ${spots.length}`);
    assert.deepEqual(planScatter(site, runoff, 300, 61), spots);
    for (const s of spots) {
      let best = Infinity;
      let at = 0;
      site.samples.forEach((p, i) => {
        const m = Math.hypot(p.x - s.x, p.z - s.z);
        if (m < best && Math.abs(p.y - s.y) < 2) [best, at] = [m, i];
      });
      assert.ok(best > site.halfWidth, `${data.id}: ${best.toFixed(1)} m dari as trek`);
      const p = site.samples[at];
      const side = (s.x - p.x) * p.rx + (s.z - p.z) * p.rz < 0 ? 0 : 1;
      assert.equal(runoff.gravel[side][at], 0, `${data.id}: di kerikil`);
    }
  }
});

test('Genangan: tersebar di trek, tidak menutupi seluruh jalan', () => {
  let wet = 0;
  for (let i = 0; i < 4000; i++) wet += puddleAt((i % 80) * 3.7 - 150, Math.floor(i / 80) * 4.1 - 100) > 0.35 ? 1 : 0;
  assert.ok(wet > 400 && wet < 2400, `${wet} dari 4000 titik`);
});

test('Riak: isi kotak bergeser tepat sejauh pusatnya pindah', () => {
  const a = snapRipple(100.03, -50.2, 0, 0);
  const b = snapRipple(101.4, -49.1, a.x, a.z);
  assert.ok(Math.abs(b.x - 101.4) < 0.1 && Math.abs(b.z + 49.1) < 0.1);
  assert.ok(Math.abs(b.shift[0] * RIPPLE_SIZE_M - (b.x - a.x)) < 1e-9);
  const texels = b.shift[0] * 256;
  assert.ok(Math.abs(texels - Math.round(texels)) < 1e-6, 'kelipatan texel, jadi riak tidak mengabur');
});

test('Bayangan bertingkat: potongan shader three.js terpasang', () => {
  // Bila three.js diperbarui dan teksnya berubah, tiap piksel akan diterangi beberapa matahari
  const chunk = THREE.ShaderChunk.lights_fragment_begin;
  assert.ok(chunk.includes('bool cascadeDone = false;') && chunk.includes('! cascadeHere ? 0.0'));
});

test('Bodi mobil halus: irisan tambahan tidak keluar dari irisan aslinya', () => {
  const src = [[0, 1], [1, 4], [2, 4], [3, 0]];
  const out = smoothSections(src);
  assert.equal(out.length, 10);
  assert.deepEqual([out[0], out[3], out[9]], [src[0], src[1], src[3]]);
  assert.ok(out.every(([z, v], i) => v >= 0 && v <= 4 && (i === 0 || z > out[i - 1][0])));
});
