import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Showroom } from '../src/engine/Showroom';
import { surfaceUniforms } from '../src/engine/Surface';

// Kanvas palsu: semua perintah gambar diabaikan, gradasi punya addColorStop
const ctx: CanvasRenderingContext2D = new Proxy({}, { get: () => () => ({ addColorStop() {} }), set: () => true }) as never;
Object.assign(globalThis, { document: { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) } });

/** Material bodi mobil yang dipajang (satu-satunya Phong bertekstur). */
function bodyMats(room: Showroom): Set<THREE.Material> {
  const mats = new Set<THREE.Material>();
  room.scene.traverse((o) => {
    const mat = (o as THREE.Mesh).material;
    if (mat instanceof THREE.MeshPhongMaterial && mat.map) mats.add(mat);
  });
  return mats;
}

test('Showroom: argumen sama tidak membangun ulang, ganti tim membuang mobil lama', () => {
  const room = new Showroom();
  room.setCar(3, 3, 0xff0000);
  const [first] = bodyMats(room);
  const objects = room.scene.children.length;
  let disposed = 0;
  first.addEventListener('dispose', () => disposed++);

  room.setCar(3, 3, 0xff0000);
  assert.equal(disposed, 0);
  assert.ok(bodyMats(room).has(first));

  room.setCar(15, 15, 0xff0000);
  assert.equal(disposed, 1);
  assert.equal(bodyMats(room).size, 1);
  assert.ok(!bodyMats(room).has(first));
  assert.equal(room.scene.children.length, objects);
  room.dispose();
});

test('Showroom: uniform permukaan milik balapan dikembalikan setelah digambar', () => {
  const room = new Showroom();
  const before = [surfaceUniforms.uKey.value, surfaceUniforms.uDetail.value, surfaceUniforms.uSky.value.getHex()];
  room.render({ render() {} } as unknown as THREE.WebGLRenderer);
  assert.deepEqual([surfaceUniforms.uKey.value, surfaceUniforms.uDetail.value, surfaceUniforms.uSky.value.getHex()], before);
  room.dispose();
});
