import * as THREE from 'three';
import { DriverState } from './RaceSimulation';
import { puddleAt, surfaceUniforms } from './Surface';

/** Uap, asap ban, debu kerikil, dan semburan air dari satu kumpulan titik (satu draw call). Tiap gumpalan adalah bola asap
 * bervolume: sinar pandang ditelusuri menembus derau 3D, dan cahaya matahari meredup di dalamnya. */

const COUNT = 420;
/** Mobil lebih jauh dari ini (m) dari kamera tidak mengeluarkan uap. */
const RANGE_M = 110;
/** Perlambatan (km/j per detik) yang membuat ban depan berasap. */
const SMOKE_DECEL = 95;
const SPRAY_KMH = 70;

/** Genangan sedalam ini (0..1) menyembur saat diterjang secepat ini (km/j). */
const SPLASH_DEPTH = 0.35;
const SPLASH_KMH = 45;

export type Puff = 'steam' | 'smoke' | 'dust' | 'spray' | 'splash';
const LOOK: Record<Puff, { color: number; alpha: number; size: number; grow: number; life: number; rise: number; perSec: number }> = {
  steam: { color: 0xf4f7fb, alpha: 0.34, size: 0.5, grow: 1.5, life: 1.9, rise: 1.5, perSec: 5 },
  smoke: { color: 0xe6e8ec, alpha: 0.4, size: 0.6, grow: 2.2, life: 0.9, rise: 0.7, perSec: 24 },
  dust: { color: 0xc7ad82, alpha: 0.42, size: 0.8, grow: 2.6, life: 1.1, rise: 0.9, perSec: 26 },
  spray: { color: 0xc9d4df, alpha: 0.34, size: 0.7, grow: 3, life: 0.7, rise: 1.6, perSec: 26 },
  splash: { color: 0xdfe9f2, alpha: 0.5, size: 0.45, grow: 2.4, life: 0.75, rise: 5.2, perSec: 80 },
};
/** Air terlempar ke samping dari roda (m/dtk) dan jatuh lagi. */
const SPLASH_SIDE = 5.5;
const SPLASH_FALL = 11;

/** Jenis gumpalan mobil saat ini; null = tidak ada. `decel` dalam km/j per detik, `puddle` = dalamnya genangan di bawah roda. */
export function puffFor(d: DriverState, decel: number, wet: boolean, looseFromM: number, puddle = 0): Puff | null {
  if (d.fallDrop > 0) return null;
  if (d.pitState === 'pit_box') return 'steam';
  if (d.pitState !== 'track') return null;
  if (d.speedKmh > 25 && Math.abs(d.laneOffset) > looseFromM) return wet ? 'spray' : 'dust';
  if (wet && puddle > SPLASH_DEPTH && d.speedKmh > SPLASH_KMH) return 'splash';
  if (wet && d.speedKmh > SPRAY_KMH) return 'spray';
  if (!wet && decel > SMOKE_DECEL && d.speedKmh > 60) return 'smoke';
  // Knalpot panas di grid
  return d.speedKmh < 2 ? 'steam' : null;
}

export function createSteam() {
  const pos = new Float32Array(COUNT * 3).fill(-1000);
  const col = new Float32Array(COUNT * 4);
  const size = new Float32Array(COUNT);
  const vel = new Float32Array(COUNT * 3);
  const age = new Float32Array(COUNT);
  const kinds: Array<Puff | null> = new Array(COUNT).fill(null);
  const due = new Map<number, number>();
  const lastKmh = new Map<number, number>();
  const color = new THREE.Color();
  let next = 0;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('tint', new THREE.BufferAttribute(col, 4).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('size', new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage));
  const uniforms = {
    uViewH: { value: 720 }, uLight: { value: 1 }, uNoise: surfaceUniforms.uNoise, uTime: surfaceUniforms.uTime,
    uSunView: { value: new THREE.Vector3(0, 1, 0) },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: `
      attribute float size;
      attribute vec4 tint;
      uniform float uViewH;
      varying vec4 vTint;
      varying float vSeed;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = min(size * uViewH * 0.5 * projectionMatrix[1][1] / max(-mv.z, 0.1), uViewH * 0.45);
        vTint = tint;
        // Yang dekat lensa memudar: pandangan pengemudi tidak pernah tertutup
        vTint.a *= smoothstep(4.0, 13.0, -mv.z);
        vSeed = fract(float(gl_VertexID) * 0.618);
      }`,
    fragmentShader: `
      uniform sampler2D uNoise;
      uniform float uLight;
      uniform float uTime;
      uniform vec3 uSunView;
      varying vec4 vTint;
      varying float vSeed;
      const float STEPS = 6.0;
      // Derau 3D dari dua irisan tekstur
      float smoke(vec3 p) {
        vec3 q = p * 0.13 + vSeed * 7.0;
        q.y += uTime * 0.03;
        float n = texture2D(uNoise, q.xy + q.z * 0.31).a * 0.55 + texture2D(uNoise, q.zy * 1.7 + 0.37).a * 0.45;
        return clamp((1.0 - length(p)) * 1.9 - (1.0 - n) * 1.25, 0.0, 1.0);
      }
      void main() {
        if (vTint.a < 0.004) discard;
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(p, p);
        if (r2 > 1.0) discard;
        float reach = sqrt(1.0 - r2);
        float seen = 1.0;
        float glow = 0.0;
        for (float i = 0.0; i < STEPS; i++) {
          vec3 at = vec3(p.x, -p.y, reach * (1.0 - 2.0 * (i + 0.5) / STEPS));
          float d = smoke(at);
          if (d > 0.01) {
            float lost = 1.0 - exp(-d * reach * 5.0 / STEPS);
            // Asap di antara titik ini dan matahari menggelapkannya
            glow += seen * lost * (0.42 + 0.58 * exp(-smoke(at + uSunView * 0.45) * 2.4));
            seen *= 1.0 - lost;
          }
        }
        float body = 1.0 - seen;
        gl_FragColor = vec4(vTint.rgb * (glow / max(body, 0.001)) * 1.12 * uLight, min(vTint.a * 1.9, 1.0) * body);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Points(geometry, material);
  mesh.frustumCulled = false;
  const viewport = new THREE.Vector4();
  const sunDir = new THREE.Vector3(0, 1, 0);
  mesh.onBeforeRender = (renderer, _scene, camera) => {
    uniforms.uViewH.value = renderer.getCurrentViewport(viewport).w;
    uniforms.uSunView.value.copy(sunDir).transformDirection(camera.matrixWorldInverse);
    material.uniformsNeedUpdate = true;
  };

  const emit = (kind: Puff, car: THREE.Object3D, kmh: number): void => {
    const i = next;
    next = (next + 1) % COUNT;
    const look = LOOK[kind];
    const yaw: number = car.userData.heading ?? 0;
    const side = Math.random() < 0.5 ? -1 : 1;
    // Asap rem dari ban depan, lainnya dari belakang mobil
    const along = kind === 'smoke' ? 1.6 : kind === 'splash' ? (Math.random() < 0.5 ? 1.5 : -1.6) : -1.9;
    const jitter = () => (Math.random() - 0.5) * 0.5;
    const dx = Math.sin(yaw);
    const dz = Math.cos(yaw);
    const wide = kind === 'steam' ? 0.3 : 1;
    pos[i * 3] = car.position.x + dx * along + dz * side * wide + jitter();
    pos[i * 3 + 1] = car.position.y + 0.35;
    pos[i * 3 + 2] = car.position.z + dz * along - dx * side * wide + jitter();
    const drag = (kmh / 3.6) * (kind === 'spray' ? 0.35 : 0.2);
    vel[i * 3] = dx * drag + jitter();
    vel[i * 3 + 1] = look.rise * (0.7 + Math.random() * 0.6);
    vel[i * 3 + 2] = dz * drag + jitter();
    if (kind === 'splash') {
      const push = side * SPLASH_SIDE * (0.5 + Math.random() * 0.7) * Math.min(1.4, kmh / 140);
      vel[i * 3] += dz * push;
      vel[i * 3 + 2] -= dx * push;
    }
    age[i] = 0;
    kinds[i] = kind;
    color.setHex(look.color).toArray(col, i * 4);
  };

  return {
    mesh,
    /** Arah matahari di dunia. */
    sunDir,
    /** `dt` 0 = beku (jeda). */
    update(dt: number, cars: Array<{ id: number; mesh: THREE.Object3D }>, drivers: DriverState[], camera: THREE.Camera, wet: boolean, looseFromM: number, light: number): void {
      uniforms.uLight.value = light;
      if (dt <= 0) return;
      cars.forEach((car, i) => {
        const d = drivers[i];
        if (!d) return;
        const decel = ((lastKmh.get(d.id) ?? d.speedKmh) - d.speedKmh) / dt;
        lastKmh.set(d.id, d.speedKmh);
        const kind = car.mesh.position.distanceTo(camera.position) < RANGE_M ? puffFor(d, decel, wet, looseFromM, wet ? puddleAt(car.mesh.position.x, car.mesh.position.z) : 0) : null;
        if (!kind) return void due.set(d.id, 0);
        let owed = (due.get(d.id) ?? 0) + LOOK[kind].perSec * dt;
        for (; owed >= 1; owed--) emit(kind, car.mesh, d.speedKmh);
        due.set(d.id, owed);
      });
      for (let i = 0; i < COUNT; i++) {
        const kind = kinds[i];
        if (!kind) continue;
        const look = LOOK[kind];
        age[i] += dt;
        const t = age[i] / look.life;
        if (t >= 1) {
          kinds[i] = null;
          col[i * 4 + 3] = 0;
          size[i] = 0;
          continue;
        }
        if (kind === 'splash') vel[i * 3 + 1] -= SPLASH_FALL * dt;
        for (let k = 0; k < 3; k++) {
          pos[i * 3 + k] += vel[i * 3 + k] * dt;
          vel[i * 3 + k] *= 1 - Math.min(1, dt * 1.6);
        }
        size[i] = (look.size + look.grow * Math.sqrt(t)) * 1.6;
        col[i * 4 + 3] = look.alpha * Math.min(1, t * 8) * (1 - t);
      }
      for (const name of ['position', 'tint', 'size']) geometry.getAttribute(name).needsUpdate = true;
    },
    dispose(): void {
      geometry.dispose();
      material.dispose();
    },
  };
}
