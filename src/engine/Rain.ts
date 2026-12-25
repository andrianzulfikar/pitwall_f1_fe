import * as THREE from 'three';
import { QualityPreset } from '../core/config';

/** Hujan jatuh: garis-garis di kotak sekitar kamera, digerakkan shader. Satu draw call, tanpa kerja CPU per tetes. */

export const RAIN_DROPS: Record<QualityPreset, number> = { 'ultra-light': 700, balanced: 1800, high: 2800 };
const BOX = new THREE.Vector3(34, 20, 34);
const FALL_MS = 24;
/** Panjang garis = sekian detik gerak tetes relatif terhadap kamera (seperti rana kamera). */
const SHUTTER_SEC = 0.028;
/** Pusat kotak di depan kamera, supaya tetesnya ada di bidang pandang. */
const AHEAD_M = 14;
const MAX_CAM_MS = 90;
const FADE_PER_S = 0.8;

/** Lebatnya hujan 0..1 dari air puncak pilihan cuaca (0 = kering, 45 = ringan, 85 = deras). */
export function rainIntensity(peakPct: number): number {
  return Math.max(0, Math.min(1, (peakPct - 20) / 65));
}

export function createRain() {
  const max = RAIN_DROPS.high;
  const seeds = new Float32Array(max * 6);
  const ends = new Float32Array(max * 2);
  for (let i = 0; i < max; i++) {
    const x = Math.random();
    const y = Math.random();
    const z = Math.random();
    seeds.set([x, y, z, x, y, z], i * 6);
    ends[i * 2 + 1] = 1;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(seeds, 3));
  geometry.setAttribute('end', new THREE.BufferAttribute(ends, 1));
  const uniforms = {
    time: { value: 0 },
    center: { value: new THREE.Vector3() },
    streak: { value: new THREE.Vector3(0, -FALL_MS * SHUTTER_SEC, 0) },
    opacity: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: `
      attribute float end;
      uniform float time;
      uniform vec3 center;
      uniform vec3 streak;
      varying float vAlpha;
      const vec3 box = vec3(${BOX.x.toFixed(1)}, ${BOX.y.toFixed(1)}, ${BOX.z.toFixed(1)});
      void main() {
        // Tetes terpaku di dunia lalu dibungkus ke kotak di sekitar pusat
        vec3 p = position * box - vec3(0.0, time * ${FALL_MS.toFixed(1)}, 0.0);
        p = center + mod(p - center, box) - box * 0.5;
        // Yang menempel lensa dipudarkan supaya tidak menutupi garis balap
        vAlpha = smoothstep(1.5, 7.0, distance(p, cameraPosition)) * (1.0 - end * 0.7);
        gl_Position = projectionMatrix * viewMatrix * vec4(p - streak * end, 1.0);
      }`,
    fragmentShader: `
      uniform float opacity;
      varying float vAlpha;
      void main() {
        gl_FragColor = vec4(0.78, 0.84, 0.92, opacity * vAlpha);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.LineSegments(geometry, material);
  mesh.frustumCulled = false;
  mesh.visible = false;

  const forward = new THREE.Vector3();
  const velocity = new THREE.Vector3();
  const lastCam = new THREE.Vector3();
  const delta = new THREE.Vector3();
  let level = 0;
  let hasLast = false;

  return {
    mesh,
    /** `intensity` 0..1 tujuan; `dt` 0 = beku (jeda). */
    update(dt: number, camera: THREE.Camera, intensity: number, quality: QualityPreset): void {
      level += Math.max(-dt * FADE_PER_S, Math.min(dt * FADE_PER_S, intensity - level));
      mesh.visible = level > 0.01;
      if (!mesh.visible) {
        hasLast = false;
        return;
      }
      // Juga saat jeda: kamera masih bisa dipindah
      camera.getWorldDirection(forward);
      uniforms.center.value.copy(camera.position).addScaledVector(forward, AHEAD_M);
      if (dt <= 0) return;
      delta.copy(camera.position).sub(lastCam);
      lastCam.copy(camera.position);
      // Lompatan kamera (ganti preset atau mobil) bukan laju
      if (hasLast && delta.length() < MAX_CAM_MS * dt * 2) velocity.lerp(delta.divideScalar(dt).clampLength(0, MAX_CAM_MS), Math.min(1, dt * 6));
      else velocity.set(0, 0, 0);
      hasLast = true;
      uniforms.time.value = (uniforms.time.value + dt) % (BOX.y / FALL_MS);
      uniforms.streak.value.set(-velocity.x, -FALL_MS - velocity.y, -velocity.z).multiplyScalar(SHUTTER_SEC);
      uniforms.opacity.value = 0.22 + 0.22 * level;
      geometry.setDrawRange(0, Math.round((RAIN_DROPS[quality] * level)) * 2);
    },
    dispose(): void {
      geometry.dispose();
      material.dispose();
    },
  };
}
