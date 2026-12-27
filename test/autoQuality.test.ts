import test from 'node:test';
import assert from 'node:assert/strict';
import { AutoQuality, parseGraphicsChoice, QUALITY_STEPS } from '../src/engine/AutoQuality';

/** Simulasi HP: FPS per tingkat; mengembalikan banyaknya pergantian. */
function run(q: AutoQuality, fpsAt: (level: number) => number, seconds: number): number {
  let changes = 0;
  for (let s = 0; s < seconds; s += 0.5) if (q.sample(fpsAt(q.level), 0.5)) changes++;
  return changes;
}

test('Grafik otomatis: HP kencang naik ke Tinggi, HP lemah turun sampai lancar', () => {
  const fast = new AutoQuality('auto', null, true);
  run(fast, () => 60, 60);
  assert.equal(fast.step.preset, 'high');

  const slow = new AutoQuality('auto', null, true);
  run(slow, (level) => (level >= 5 ? 50 : 25), 60);
  assert.equal(slow.level, 5);
  assert.equal(slow.step.preset, 'ultra-light');
});

test('Grafik otomatis: tingkat yang terlalu berat tidak dicoba terus-menerus', () => {
  const q = new AutoQuality('auto', 3, false);
  const fps = (level: number) => (level >= 3 ? 60 : 30);
  run(q, fps, 60);
  assert.equal(q.level, 3);
  assert.equal(run(q, fps, 600), 0);
});

test('Grafik: pilihan pemain jadi batas tertinggi, tetap turun saat berat dan naik lagi saat longgar', () => {
  const q = new AutoQuality('balanced', 0, false);
  assert.equal(q.step.preset, 'balanced');
  run(q, () => 60, 60);
  assert.equal(q.level, 1);
  run(q, () => 25, 4);
  assert.equal(q.level, 2);
  run(q, () => 60, 20);
  assert.equal(q.level, 1);
  q.choose('ultra-light');
  run(q, () => 60, 60);
  assert.equal(q.step.preset, 'ultra-light');
});

test('Grafik: memori habis menahan di Rendah sampai pemain memilih ulang', () => {
  const q = new AutoQuality('auto', 0, false);
  q.outOfMemory();
  run(q, () => 60, 120);
  assert.equal(q.step.preset, 'ultra-light');
  q.choose('high');
  assert.equal(q.level, 0);
});

test('Grafik: satu bingkai macet diabaikan dan nilai simpanan yang rusak aman', () => {
  const q = new AutoQuality('auto', 1, false);
  run(q, () => 48, 5);
  assert.equal(q.sample(5, 0.5), false);
  run(q, () => 48, 30);
  assert.equal(q.level, 1);
  assert.equal(parseGraphicsChoice('<x>'), 'auto');
  for (const bad of [NaN, -1, 99, 1.5]) assert.ok(QUALITY_STEPS[new AutoQuality('auto', bad, false).level]);
});

test('Grafik: memori yang pernah habis tetap menahan di sesi berikutnya', () => {
  const first = new AutoQuality('auto', 0, false);
  assert.equal(first.lowMemory, false);
  first.outOfMemory();
  const next = new AutoQuality('auto', first.level, false, first.lowMemory);
  run(next, () => 60, 120);
  assert.equal(next.step.preset, 'ultra-light');
  next.choose('auto');
  assert.equal(next.lowMemory, false);
  run(next, () => 60, 120);
  assert.equal(next.step.preset, 'high');
});

test('Grafik: FPS dibatasi perangkat (hemat baterai) tidak menurunkan gambar, beban nyata tetap menurunkan', () => {
  const q = new AutoQuality('auto', 1, false);
  run(q, () => 30, 60);
  assert.equal(q.level, 1);
  assert.equal(run(q, () => 30, 300), 0);
  run(q, (level) => (level >= 3 ? 30 : 15), 30);
  assert.equal(q.level, 3);
  run(q, () => 60, 60);
  assert.equal(q.step.preset, 'high');
});

test('Grafik: tingkat yang disimpan mengikuti hasil akhir, bukan penurunan yang belum terbukti', () => {
  const capped = new AutoQuality('auto', 1, false);
  run(capped, () => 30, 8);
  assert.ok(capped.level > 1);
  assert.equal(capped.savedLevel, 1);

  const weak = new AutoQuality('auto', 1, false);
  run(weak, (level) => (level >= 4 ? 50 : 25), 60);
  assert.equal(weak.savedLevel, 4);
});

test('Grafik: konteks yang dibuang di latar belakang tidak membatasi sesi berikutnya', () => {
  const q = new AutoQuality('auto', 0, false);
  q.outOfMemory(false);
  run(q, () => 60, 60);
  assert.equal(q.step.preset, 'ultra-light');
  assert.equal(q.lowMemory, false);
});
