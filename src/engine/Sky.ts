import * as THREE from 'three';
import { TimeOfDay } from '../core/config';
import { canvasTexture } from './geometry';
import { seededRandom } from './trackLayout';

export interface Atmosphere {
  /** Warna cakrawala = warna kabut. */
  horizon: number;
  zenith: number;
  cloud: number;
  cloudAmount: number;
  fogNear: number;
  fogFar: number;
  hemiSky: number;
  hemiGround: number;
  hemiI: number;
  sun: number;
  sunI: number;
  sunDir: [number, number, number];
  /** Pendar di cakrawala (cahaya kota/sirkuit) & bintang; hanya malam. */
  glow?: number;
  stars?: number;
}

const DAY: Atmosphere = {
  horizon: 0xb4cbe0, zenith: 0x3568b0, cloud: 0xf2f5fa, cloudAmount: 0.5, fogNear: 600, fogFar: 6500,
  hemiSky: 0xdbe8ff, hemiGround: 0x8a9478, hemiI: 1.9, sun: 0xfff1dc, sunI: 2.1, sunDir: [0.45, 0.82, 0.36],
};
const AFTERNOON: Atmosphere = {
  horizon: 0xf2b184, zenith: 0x55679f, cloud: 0xffd2a8, cloudAmount: 0.8, fogNear: 500, fogFar: 6000,
  hemiSky: 0xe6e4f2, hemiGround: 0x74705f, hemiI: 1.65, sun: 0xffd0a4, sunI: 2.3, sunDir: [0.85, 0.38, 0.24],
};
const NIGHT: Atmosphere = {
  horizon: 0x141c3a, zenith: 0x02040c, cloud: 0x1a2240, cloudAmount: 0.4, fogNear: 600, fogFar: 5500,
  // Lampu sorot sirkuit: putih dari atas; sekitar lintasan digelapkan peta cahaya (NightLights)
  hemiSky: 0xe2e8ff, hemiGround: 0x5a5e6c, hemiI: 1.65, sun: 0xfff6ea, sunI: 2.1, sunDir: [-0.3, 0.9, -0.3],
  glow: 0x46304a, stars: 1,
};

function overcast(base: Atmosphere, horizon: number, zenith: number, cloud: number): Atmosphere {
  return { ...base, horizon, zenith, cloud, cloudAmount: 1, stars: 0, fogNear: 250, fogFar: 4200, hemiI: base.hemiI * 0.95, sunI: base.sunI * 0.4 };
}

export const ATMOSPHERE: Record<TimeOfDay, { dry: Atmosphere; wet: Atmosphere }> = {
  day: { dry: DAY, wet: overcast(DAY, 0x8b98a8, 0x4b586b, 0x9aa5b4) },
  afternoon: { dry: AFTERNOON, wet: overcast(AFTERNOON, 0x8d7d80, 0x454457, 0x9a878a) },
  night: { dry: NIGHT, wet: overcast(NIGHT, 0x10162a, 0x05070f, 0x1c2338) },
};

function cloudTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 256;
  const tex = canvasTexture(w, h, (ctx) => {
    const rand = seededRandom(5);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 22; i++) {
      const cx = rand() * w;
      // Baris bawah kanvas = dekat cakrawala
      const cy = 80 + rand() * 150;
      const size = 18 + rand() * 32;
      for (let j = 0; j < 14; j++) {
        const x = cx + (rand() - 0.5) * size * 4;
        const y = cy + (rand() - 0.5) * size * 0.5;
        const r = size * (0.35 + rand() * 0.6);
        // Digambar juga bergeser selebar kanvas supaya menyambung
        for (const dx of [-w, 0, w]) {
          ctx.save();
          ctx.translate(x + dx, y);
          ctx.scale(1.8, 0.55);
          const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
          g.addColorStop(0, 'rgba(255,255,255,0.22)');
          g.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = g;
          ctx.fillRect(-r, -r, r * 2, r * 2);
          ctx.restore();
        }
      }
    }
  });
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  return tex;
}

/** Kubah langit gradasi + awan. Selalu berpusat di kamera yang sedang merender (termasuk kaca spion). */
export function createSky() {
  const uniforms = {
    horizon: { value: new THREE.Color() },
    zenith: { value: new THREE.Color() },
    cloud: { value: new THREE.Color() },
    cloudAmount: { value: 0 },
    clouds: { value: cloudTexture() },
    glow: { value: new THREE.Color() },
    stars: { value: 0 },
    sunDir: { value: new THREE.Vector3(0, 1, 0) },
    sunDisc: { value: new THREE.Color() },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: `
      uniform vec3 horizon;
      uniform vec3 zenith;
      uniform vec3 cloud;
      uniform float cloudAmount;
      uniform sampler2D clouds;
      uniform vec3 glow;
      uniform float stars;
      uniform vec3 sunDir;
      uniform vec3 sunDisc;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float up = max(d.y, 0.0);
        vec3 col = mix(horizon, zenith, pow(min(up * 1.6, 1.0), 0.7));
        float c = texture2D(clouds, vec2(atan(d.z, d.x) * 0.15915494 * 2.0, up * 1.7)).r;
        c *= smoothstep(0.02, 0.12, up) * (1.0 - smoothstep(0.4, 0.58, up));
        col = mix(col, cloud, clamp(c * cloudAmount * 1.3, 0.0, 1.0));
        col += glow * pow(1.0 - min(up, 1.0), 9.0);
        float toSun = max(dot(d, sunDir), 0.0);
        col += sunDisc * (smoothstep(0.9992, 0.9997, toSun) * 6.0 * (1.0 - c * 0.8) + pow(toSun, 220.0) * 0.7 + pow(toSun, 14.0) * 0.16);
        if (stars > 0.0) {
          vec3 cell = floor(d * 300.0);
          float h = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
          col += stars * step(0.9965, h) * smoothstep(0.04, 0.2, up) * (h - 0.9965) * 250.0 * (1.0 - c);
          float m = max(dot(d, normalize(vec3(-0.55, 0.3, -0.78))), 0.0);
          col = mix(col, vec3(0.9, 0.9, 0.82), stars * smoothstep(0.99972, 0.9998, m));
          col += stars * vec3(0.12, 0.13, 0.17) * pow(m, 600.0);
        }
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const geometry = new THREE.SphereGeometry(10, 24, 12);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return {
    mesh,
    apply(a: Atmosphere): void {
      uniforms.horizon.value.setHex(a.horizon);
      uniforms.zenith.value.setHex(a.zenith);
      uniforms.cloud.value.setHex(a.cloud);
      uniforms.cloudAmount.value = a.cloudAmount;
      uniforms.glow.value.setHex(a.glow ?? 0);
      uniforms.stars.value = a.stars ?? 0;
      uniforms.sunDir.value.set(...a.sunDir).normalize();
      // Malam dan mendung: matahari tidak terlihat
      uniforms.sunDisc.value.setHex(a.stars === undefined ? a.sun : 0);
    },
    dispose(): void {
      geometry.dispose();
      material.dispose();
      uniforms.clouds.value.dispose();
    },
  };
}
