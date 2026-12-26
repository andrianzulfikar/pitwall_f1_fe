import * as THREE from 'three';
import { surfaceUniforms } from './Surface';

/** Simulasi riak air (persamaan gelombang di GPU) di kotak sekitar mobil fokus: tetes hujan dan roda yang lewat. */
const PX = 256;
export const RIPPLE_SIZE_M = 44;
const TEXEL_M = RIPPLE_SIZE_M / PX;
const MAX_DROPS = 16;
const STEP_SEC = 1 / 60;
const RAIN_DROPS = 7;

/** Pusat kotak dibulatkan ke texel; `shift` = pergeseran isi (UV) dari pusat lama. */
export function snapRipple(x: number, z: number, fromX: number, fromZ: number): { x: number; z: number; shift: [number, number] } {
  const sx = Math.round(x / TEXEL_M) * TEXEL_M;
  const sz = Math.round(z / TEXEL_M) * TEXEL_M;
  return { x: sx, z: sz, shift: [(sx - fromX) / RIPPLE_SIZE_M, (sz - fromZ) / RIPPLE_SIZE_M] };
}

export class Ripples {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly targets: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private readonly drops = Array.from({ length: MAX_DROPS }, () => new THREE.Vector4());
  private readonly material: THREE.ShaderMaterial;
  private readonly quad: THREE.Mesh;
  private now = 0;
  private owed = 0;
  private x = 0;
  private z = 0;
  private side = 1;

  constructor() {
    const target = () => new THREE.WebGLRenderTarget(PX, PX, { type: THREE.HalfFloatType, depthBuffer: false });
    this.targets = [target(), target()];
    this.material = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: { tPrev: { value: null }, uShift: { value: new THREE.Vector2() }, uDrops: { value: this.drops } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `
        varying vec2 vUv;
        uniform sampler2D tPrev;
        uniform vec2 uShift;
        uniform vec4 uDrops[${MAX_DROPS}];
        const float T = 1.0 / ${PX}.0;
        void main() {
          vec2 uv = vUv + uShift;
          vec2 c = texture2D(tPrev, uv).rg;
          float around = texture2D(tPrev, uv + vec2(T, 0.0)).r + texture2D(tPrev, uv - vec2(T, 0.0)).r
            + texture2D(tPrev, uv + vec2(0.0, T)).r + texture2D(tPrev, uv - vec2(0.0, T)).r;
          float h = (c.r * 2.0 - c.g + (around - 4.0 * c.r) * 0.3) * 0.982;
          for (int i = 0; i < ${MAX_DROPS}; i++) {
            h += uDrops[i].w * exp(-dot(vUv - uDrops[i].xy, vUv - uDrops[i].xy) * uDrops[i].z);
          }
          vec2 edge = min(uv, 1.0 - uv);
          h *= smoothstep(0.0, 0.03, min(edge.x, edge.y));
          gl_FragColor = vec4(clamp(h, -2.0, 2.0), c.r, 0.0, 1.0);
        }`,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  private drop(i: number, x: number, z: number, radiusM: number, strength: number): void {
    const k = RIPPLE_SIZE_M / radiusM;
    this.drops[i].set((x - this.x) / RIPPLE_SIZE_M + 0.5, (z - this.z) / RIPPLE_SIZE_M + 0.5, k * k, strength);
  }

  public update(renderer: THREE.WebGLRenderer, dt: number, focus: THREE.Vector3, cars: Array<{ mesh: THREE.Object3D }>, rain: number): void {
    // Paling banyak satu langkah per bingkai: di FPS rendah riak melambat, bukan membebani HP
    this.owed = Math.min(this.owed + dt, STEP_SEC * 2);
    if (this.owed < STEP_SEC * 0.9) return;
    this.owed = Math.max(0, this.owed - STEP_SEC);
    const next = snapRipple(focus.x, focus.z, this.x, this.z);
    this.x = next.x;
    this.z = next.z;
    (this.material.uniforms.uShift.value as THREE.Vector2).set(...next.shift);
    for (const d of this.drops) d.set(0, 0, 1, 0);
    let used = 0;
    for (; used < RAIN_DROPS * rain; used++) {
      this.drop(used, this.x + (Math.random() - 0.5) * RIPPLE_SIZE_M, this.z + (Math.random() - 0.5) * RIPPLE_SIZE_M, 0.16, 0.5);
    }
    this.side = -this.side;
    for (const { mesh: car } of cars) {
      if (used >= MAX_DROPS) break;
      if (Math.max(Math.abs(car.position.x - this.x), Math.abs(car.position.z - this.z)) > RIPPLE_SIZE_M / 2) continue;
      const yaw: number = car.userData.heading ?? 0;
      const [sx, cz] = [Math.sin(yaw), Math.cos(yaw)];
      this.drop(used++, car.position.x - sx * 1.6 + cz * this.side, car.position.z - cz * 1.6 - sx * this.side, 0.35, 0.35);
    }
    this.material.uniforms.tPrev.value = this.targets[this.now].texture;
    this.now = 1 - this.now;
    renderer.setRenderTarget(this.targets[this.now]);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(null);
    surfaceUniforms.uRipple.value = this.targets[this.now].texture;
    surfaceUniforms.uRippleRect.value.set(this.x, this.z, 1 / RIPPLE_SIZE_M);
  }

  public dispose(): void {
    surfaceUniforms.uRipple.value = null;
    surfaceUniforms.uRippleRect.value.set(0, 0, 0);
    for (const t of this.targets) t.dispose();
    this.material.dispose();
    this.quad.geometry.dispose();
  }
}
