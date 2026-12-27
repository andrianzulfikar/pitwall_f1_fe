import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCarGeometries } from '../src/engine/CarModel';

test('Geometri mobil: tanpa NaN, normal valid, hemat segitiga, dalam batas ukuran', () => {
  const g = buildCarGeometries();
  for (const [name, geo] of Object.entries(g)) {
    for (const [attrName, attr] of Object.entries(geo.attributes)) {
      assert.ok(Array.from(attr.array).every(Number.isFinite), `${name}.${attrName} ada NaN`);
    }
    const n = geo.attributes.normal;
    for (let i = 0; i < n.count; i++) {
      assert.ok(Math.hypot(n.getX(i), n.getY(i), n.getZ(i)) > 0.9, `${name} normal nol di vertex ${i}`);
    }
  }
  const tris = (k: keyof typeof g) => (g[k].index?.count ?? g[k].attributes.position.count) / 3;
  const total =
    tris('body') + tris('detail') + tris('drs') + tris('fine') + tris('hands') +
    2 * (tris('frontWheel') + tris('rearWheel') + tris('frontRing') + tris('rearRing'));
  console.log('segitiga per mobil:', total);
  assert.ok(total <= 9000, `segitiga ${total}`);
  for (const key of ['body', 'detail', 'fine'] as const) {
    g[key].computeBoundingBox();
    const { min, max } = g[key].boundingBox!;
    assert.ok(Math.max(-min.x, max.x) <= 1.2 && Math.max(-min.z, max.z) <= 2.85, `${key} terlalu lebar/panjang`);
    assert.ok(min.y >= 0 && max.y <= 1.2, `${key} tinggi ${min.y}..${max.y}`);
  }
  // Kamera helm mengganti setir ini; sisa di `fine` akan tampil dobel
  const p = g.fine.attributes.position;
  for (let i = 0; i < p.count; i++) {
    assert.ok(!(Math.abs(p.getX(i)) < 0.18 && p.getY(i) > 0.6 && Math.abs(p.getZ(i) + 0.36) < 0.05), 'setir masih ada di fine');
  }
});
