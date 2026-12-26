import * as THREE from 'three';
import { logger } from '../core/logger';

/**
 * Detail permukaan di shader: derau prosedural, bump, variasi kekasaran, pembiasan air, dan pantulan softbox di bodi mobil,
 * tekstur foto pindaian dengan parallax, daun tembus cahaya, dan pantulan dunia. Tanpa draw call tambahan: semuanya menempel di material yang sudah ada.
 */

export type SurfaceKind = 'asphalt' | 'grass' | 'gravel' | 'concrete' | 'leaf' | 'water' | 'solid';

/** Ukuran pola (per meter), kuat bump, variasi warna, dan kilap. */
const LOOK: Record<SurfaceKind, { scale: number; bump: number; tint: number; gloss: number }> = {
  asphalt: { scale: 0.5, bump: 0.32, tint: 0.3, gloss: 0.3 },
  grass: { scale: 0.22, bump: 0.75, tint: 0.55, gloss: 0 },
  gravel: { scale: 0.4, bump: 0.9, tint: 0.35, gloss: 0 },
  concrete: { scale: 0.16, bump: 0.1, tint: 0.2, gloss: 0.1 },
  leaf: { scale: 0.7, bump: 0.6, tint: 0.5, gloss: 0 },
  water: { scale: 0.06, bump: 0.5, tint: 0.2, gloss: 1.4 },
  solid: { scale: 0.16, bump: 0.12, tint: 0.2, gloss: 0.1 },
};

/**
 * Tekstur foto pindaian (Poly Haven, CC0): ubin (m), kedalaman relief (m), kuat warna & normal, dan rata-rata warna linear
 * fotonya. Foto dibagi rata-ratanya, jadi warna khas sirkuit tetap. `_nh` = normal XY + tinggi.
 */
const PHOTO: Partial<Record<SurfaceKind, { tileM: number; depthM: number; tint: number; bump: number; mean: [number, number, number] }>> = {
  asphalt: { tileM: 2.2, depthM: 0.012, tint: 0.55, bump: 0.55, mean: [0.017, 0.014, 0.013] },
  gravel: { tileM: 1.6, depthM: 0.07, tint: 0.95, bump: 0.9, mean: [0.418, 0.397, 0.342] },
  grass: { tileM: 2.6, depthM: 0.09, tint: 0.9, bump: 0.7, mean: [0.254, 0.235, 0.196] },
  concrete: { tileM: 5, depthM: 0, tint: 0.8, bump: 0.5, mean: [0.266, 0.237, 0.162] },
};
/** Relief parallax hanya sedekat ini (m). */
const PARALLAX_NEAR_M = 9;
const PARALLAX_FAR_M = 26;

type PhotoUniforms = Record<'uPhoto' | 'uPhotoNh' | 'uPhotoOn', THREE.IUniform>;
const photoCache = new Map<SurfaceKind, PhotoUniforms>();

/** Dimuat sekali untuk semua sirkuit; selama belum datang (atau gagal) permukaan memakai derau saja. */
export function photoUniforms(kind: SurfaceKind): PhotoUniforms | null {
  if (!PHOTO[kind]) return null;
  const cached = photoCache.get(kind);
  if (cached) return cached;
  const u: PhotoUniforms = { uPhoto: { value: null }, uPhotoNh: { value: null }, uPhotoOn: { value: 0 } };
  photoCache.set(kind, u);
  const loader = new THREE.TextureLoader();
  Promise.all([loader.loadAsync(`/textures/${kind}.webp`), loader.loadAsync(`/textures/${kind}_nh.webp`)])
    .then(([photo, nh]) => {
      photo.colorSpace = THREE.SRGBColorSpace;
      for (const t of [photo, nh]) {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = 4;
      }
      u.uPhoto.value = photo;
      u.uPhotoNh.value = nh;
      u.uPhotoOn.value = 1;
    })
    .catch(() => logger.warn('Surface photo failed to load', { kind }));
  return u;
}

const NOISE_PX = 256;

/** Derau nilai yang menyambung di tepi ubin, 0..1. */
export function tileNoise(size = NOISE_PX): Float32Array {
  const out = new Float32Array(size * size);
  let seed = 11;
  const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  let total = 0;
  for (let cells = 4, amp = 1; cells <= 128; cells *= 2, amp *= 0.62) {
    const grid = Float32Array.from({ length: cells * cells }, rand);
    total += amp;
    for (let y = 0; y < size; y++) {
      const gy = (y / size) * cells;
      const y0 = Math.floor(gy);
      const fy = (gy - y0) ** 2 * (3 - 2 * (gy - y0));
      for (let x = 0; x < size; x++) {
        const gx = (x / size) * cells;
        const x0 = Math.floor(gx);
        const fx = (gx - x0) ** 2 * (3 - 2 * (gx - x0));
        const at = (i: number, j: number) => grid[((y0 + j) % cells) * cells + ((x0 + i) % cells)];
        out[y * size + x] += amp * ((at(0, 0) * (1 - fx) + at(1, 0) * fx) * (1 - fy) + (at(0, 1) * (1 - fx) + at(1, 1) * fx) * fy);
      }
    }
  }
  return out.map((v) => v / total);
}

let heights: Float32Array | null = null;
const heightMap = () => (heights ??= tileNoise());
const PUDDLE_SCALE = LOOK.asphalt.scale * 0.09;
const PUDDLE_FROM = 0.5;
const PUDDLE_FULL = 0.66;

/** Dalamnya genangan di titik dunia ini saat jalan basah (0..1), sama dengan yang digambar shader aspal. */
export function puddleAt(x: number, z: number): number {
  const n = NOISE_PX;
  const cell = (v: number) => ((Math.floor(v * PUDDLE_SCALE * n) % n) + n) % n;
  return THREE.MathUtils.smoothstep((heightMap()[cell(z) * n + cell(x)] - 0.5) * 4 + 0.5, PUDDLE_FROM, PUDDLE_FULL);
}

/** R = tinggi, G/B = kemiringan (untuk bump), A = tinggi yang dipertajam. */
function noiseTexture(): THREE.DataTexture {
  const n = NOISE_PX;
  const h = heightMap();
  const data = new Uint8Array(n * n * 4);
  const at = (x: number, y: number) => h[((y + n) % n) * n + ((x + n) % n)];
  const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const v = at(x, y);
      data.set([byte((v - 0.5) * 1.8 + 0.5), byte((at(x + 1, y) - at(x - 1, y)) * 5 + 0.5), byte((at(x, y + 1) - at(x, y - 1)) * 5 + 0.5), byte((v - 0.5) * 4 + 0.5)], (y * n + x) * 4);
    }
  }
  const tex = new THREE.DataTexture(data, n, n);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Dipakai bersama semua material; hanya SceneManager yang mengubah nilainya. */
export const surfaceUniforms = {
  uNoise: { value: noiseTexture() },
  /** 0 = mati (Ultra-Light). */
  uDetail: { value: 1 },
  uTime: { value: 0 },
  uPuddle: { value: 0 },
  uSky: { value: new THREE.Color(0xb4cbe0) },
  /** Terang softbox di bodi mobil. */
  uKey: { value: 0.5 },
  /** Pantulan dunia di sekitar mobil fokus (Reflections.ts); 0 = memakai warna langit saja. */
  uEnv: { value: null as THREE.CubeTexture | null },
  uEnvPos: { value: new THREE.Vector3() },
  uEnvOn: { value: 0 },
  /** Riak air (Ripples.ts): pusat xz dan 1/ukuran kotak; ukuran 0 = mati. */
  uRipple: { value: null as THREE.Texture | null },
  uRippleRect: { value: new THREE.Vector3() },
};

const f = (v: number) => v.toFixed(3);

/** Deklarasi fragmen; material harus menyediakan `vWorldPos`. */
export const SURFACE_PARS = `
uniform sampler2D uNoise;
uniform float uDetail;
uniform float uTime;
uniform float uPuddle;
uniform vec3 uSky;
uniform samplerCube uEnv;
uniform vec3 uEnvPos;
uniform float uEnvOn;
uniform sampler2D uRipple;
uniform vec3 uRippleRect;
uniform sampler2D uPhoto;
uniform sampler2D uPhotoNh;
uniform float uPhotoOn;
varying vec3 vWorldPos;`;

const v3 = (v: number[]) => `vec3(${v.map(f).join(', ')})`;

/** Foto pindaian + parallax occlusion mapping: sinar pandang ditelusuri menembus peta tinggi. */
function photoChunk(kind: SurfaceKind): string {
  const p = PHOTO[kind];
  if (!p) return '';
  return `
  if (uPhotoOn * uDetail > 0.0) {
    float photoDist = length(vViewPosition);
    vec2 photoUv = surfUv / ${f(p.tileM)};
    vec2 gx = dFdx(photoUv);
    vec2 gy = dFdy(photoUv);
    ${p.depthM > 0 ? `
    float relief = 1.0 - smoothstep(${f(PARALLAX_NEAR_M)}, ${f(PARALLAX_FAR_M)}, photoDist);
    if (surfFlat && relief > 0.0) {
      vec3 ray = normalize(vWorldPos - cameraPosition);
      vec2 dig = ray.xz / max(-ray.y, 0.16) * ${f(p.depthM / p.tileM)} * relief / 12.0;
      float level = 1.0;
      float height = textureGrad(uPhotoNh, photoUv, gx, gy).b;
      float before = height;
      for (int i = 0; i < 12; i++) {
        if (height >= level) break;
        before = height;
        level -= 1.0 / 12.0;
        photoUv += dig;
        height = textureGrad(uPhotoNh, photoUv, gx, gy).b;
      }
      // Titik potong di antara dua langkah terakhir
      float over = height - level;
      float under = level + 1.0 / 12.0 - before;
      photoUv -= dig * clamp(over / max(over + under, 0.001), 0.0, 1.0);
    }` : ''}
    vec3 nh = textureGrad(uPhotoNh, photoUv, gx, gy).rgb;
    vec3 photo = textureGrad(uPhoto, photoUv, gx, gy).rgb / ${v3(p.mean)};
    // Ubin kedua yang lebih besar menyamarkan pengulangan
    vec3 broad = texture2D(uPhoto, surfUv.yx / ${f(p.tileM * 7.3)}).rgb / ${v3(p.mean)};
    float photoNear = 1.0 - smoothstep(20.0, 160.0, photoDist);
    diffuseColor.rgb *= mix(vec3(1.0), clamp(photo * mix(0.72, 1.12, nh.b), 0.0, 2.6), ${f(p.tint)} * (0.25 + 0.75 * photoNear)) * mix(vec3(1.0), clamp(broad, 0.0, 2.0), 0.3);
    surfSlope = surfSlope * 0.4 + (0.5 - nh.rg) * ${f(p.bump * 2)} * photoNear;
  }`;
}

/** Setelah normal dihitung, sebelum cahaya. */
export function surfaceNormalChunk(kind: SurfaceKind, hasMap: boolean): string {
  const { scale, bump, tint } = LOOK[kind];
  const wet = kind === 'water' || kind === 'asphalt';
  return `
  // Bidang tegak memakai sumbu tingginya supaya pola tidak tertarik
  vec3 surfUp = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
  bool surfFlat = abs(dot(normal, surfUp)) > 0.5;
  vec2 surfUv = surfFlat ? vWorldPos.xz : vec2(vWorldPos.x + vWorldPos.z, vWorldPos.y);
  vec4 surfBig = texture2D(uNoise, surfUv * ${f(scale * 0.09)});
  vec4 surfFine = texture2D(uNoise, surfUv * ${f(scale)});
  float surfNear = uDetail * (1.0 - smoothstep(30.0, 130.0, length(vViewPosition)));
  float surfWater = 0.0;
  vec2 surfSlope = (surfFine.gb - 0.5) * ${f(bump * 2)} * surfNear;
  diffuseColor.rgb *= 1.0 + uDetail * ((surfBig.r - 0.5) * ${f(tint)} + (surfFine.r - 0.5) * ${f(tint * 0.8)} * surfNear);
  ${wet ? `
  vec2 ripple = (texture2D(uNoise, vWorldPos.xz * 0.11 + vec2(uTime * 0.021, uTime * 0.013)).gb
    + texture2D(uNoise, vWorldPos.xz * 0.17 - vec2(uTime * 0.017, uTime * 0.024)).gb - 1.0);
  vec2 waveUv = (vWorldPos.xz - uRippleRect.xy) * uRippleRect.z + 0.5;
  if (uRippleRect.z > 0.0 && min(min(waveUv.x, waveUv.y), min(1.0 - waveUv.x, 1.0 - waveUv.y)) > 0.0) {
    ripple += vec2(texture2D(uRipple, waveUv + vec2(0.004, 0.0)).r - texture2D(uRipple, waveUv - vec2(0.004, 0.0)).r,
      texture2D(uRipple, waveUv + vec2(0.0, 0.004)).r - texture2D(uRipple, waveUv - vec2(0.0, 0.004)).r) * 1.6;
  }` : ''}
  ${photoChunk(kind)}
  ${kind === 'asphalt' && hasMap ? `
  // Genangan: aspal di dasarnya terlihat bergeser mengikuti riak
  surfWater = uDetail * uPuddle * smoothstep(${f(PUDDLE_FROM)}, ${f(PUDDLE_FULL)}, surfBig.a);
  vec3 bed = texture2D(map, vMapUv + ripple * 0.09).rgb;
  diffuseColor.rgb = mix(diffuseColor.rgb, bed * vec3(0.42, 0.47, 0.5), surfWater);
  surfSlope = mix(surfSlope, ripple * 0.22, surfWater);` : ''}
  ${kind === 'water' ? `
  // Dasar laut dibiaskan riak: batu dan pasir di air dangkal, makin biru di air dalam
  surfWater = uDetail;
  vec2 bedUv = vWorldPos.xz * 0.05 + ripple * 0.12;
  float bedStone = texture2D(uNoise, bedUv).a;
  float bedDeep = smoothstep(0.3, 0.7, texture2D(uNoise, vWorldPos.xz * 0.004).r);
  float caustic = pow(1.0 - abs(texture2D(uNoise, bedUv * 2.3 + ripple * 0.2).r - 0.5) * 2.0, 9.0);
  vec3 seabed = mix(vec3(0.10, 0.34, 0.32), vec3(0.30, 0.52, 0.42), bedStone) + caustic * 0.16;
  diffuseColor.rgb = mix(diffuseColor.rgb, mix(seabed, vec3(0.01, 0.20, 0.32), bedDeep * 0.8), uDetail);
  surfSlope = ripple * 0.5 * uDetail;` : ''}
  normal = normalize(normal - (viewMatrix * vec4(surfFlat ? vec3(surfSlope.x, 0.0, surfSlope.y) : vec3(surfSlope.x, surfSlope.y, surfSlope.x), 0.0)).xyz);`;
}

/** Sesudah cahaya: kilap matahari yang tidak rata karena kekasaran bervariasi, dan pantulan langit di air. */
export function surfaceGlossChunk(kind: SurfaceKind): string {
  const { gloss } = LOOK[kind];
  if (kind === 'leaf') {
    // Daun tipis: matahari di belakangnya menembus dan membuatnya menyala kekuningan
    return `
  #if NUM_DIR_LIGHTS > 0
  {
    vec3 leafView = normalize(vViewPosition);
    float through = pow(max(dot(leafView, -normalize(directionalLights[0].direction + normal * 0.35)), 0.0), 2.0);
    float thin = 0.35 + surfFine.r * 0.9;
    outgoingLight += diffuseColor.rgb * vec3(1.15, 1.25, 0.45) * directionalLights[0].color * (through * 0.9 + 0.1) * thin * 0.3 * uDetail;
  }
  #endif`;
  }
  if (gloss === 0) return '';
  return `
  {
    vec3 surfView = normalize(vViewPosition);
    float surfRough = clamp(0.25 + surfBig.r * 0.45 + surfFine.r * 0.4, 0.0, 1.0);
    #if NUM_DIR_LIGHTS > 0
      float surfHalf = max(dot(normal, normalize(directionalLights[0].direction + surfView)), 0.0);
      float surfSpec = pow(surfHalf, mix(140.0, 10.0, surfRough)) * (1.0 - surfRough) * ${f(gloss)} + pow(surfHalf, 260.0) * surfWater * 0.8;
      outgoingLight += directionalLights[0].color * surfSpec * uDetail;
    #endif
    float surfFresnel = pow(1.0 - max(dot(normal, surfView), 0.0), 4.0);
    vec3 surfSeen = inverseTransformDirection(reflect(-surfView, normal), viewMatrix);
    float surfEnv = uEnvOn * (1.0 - smoothstep(25.0, 90.0, distance(vWorldPos, uEnvPos)));
    vec3 surfMirror = mix(uSky, textureCube(uEnv, vec3(surfSeen.x, abs(surfSeen.y), surfSeen.z)).rgb, surfEnv);
    outgoingLight = mix(outgoingLight, surfMirror, surfWater * clamp(0.08 + surfFresnel * 0.75, 0.0, 0.85));
  }`;
}

/** Cat mobil: lapisan bening di atas serpih logam, memantulkan dunia sekitar dan lampu studio persegi (dihitung). */
export function patchCarPaint(mat: THREE.MeshPhongMaterial, strength: number): void {
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, surfaceUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPaintPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPaintPos = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vPaintPos;\nuniform sampler2D uNoise;\nuniform float uDetail;\nuniform vec3 uSky;\nuniform float uKey;\nuniform samplerCube uEnv;\nuniform float uEnvOn;'
      )
      .replace(
        '#include <opaque_fragment>',
        `{
          vec3 paintView = normalize(vViewPosition);
          vec3 r = inverseTransformDirection(reflect(-paintView, normal), viewMatrix);
          // Cat dan karbon tidak sama halusnya di setiap bagian
          float rough = texture2D(uNoise, vPaintPos.xz * 0.35 + vPaintPos.y * 0.2).r;
          float soft = 0.12 + rough * 0.4;
          vec2 p = r.xz / max(r.y, 0.05);
          float box = step(0.05, r.y) * (1.0 - smoothstep(0.9 - soft, 0.9 + soft, abs(p.x))) * (1.0 - smoothstep(0.38 - soft * 0.6, 0.38 + soft * 0.6, abs(p.y - 0.25)));
          // Serpih logam: tiap butir punya arah sendiri dan berkilat saat menghadap matahari atau lampu studio
          float flakeNear = 1.0 - smoothstep(3.0, 11.0, length(vViewPosition));
          vec3 cell = floor(vPaintPos * 420.0);
          vec3 grain = fract(sin(vec3(dot(cell, vec3(12.99, 78.23, 37.72)), dot(cell, vec3(39.35, 11.14, 83.16)), dot(cell, vec3(73.16, 52.24, 9.15)))) * 43758.55) - 0.5;
          vec3 flakeN = normalize(normal + grain * 0.75);
          vec3 flakeR = inverseTransformDirection(reflect(-paintView, flakeN), viewMatrix);
          float flake = pow(max(dot(flakeR, normalize(vec3(0.3, 0.9, 0.2))), 0.0), 26.0) * step(0.12, grain.x) * flakeNear;
          #if NUM_DIR_LIGHTS > 0
            flake += pow(max(dot(flakeN, normalize(directionalLights[0].direction + paintView)), 0.0), 90.0) * flakeNear;
          #endif
          outgoingLight += uDetail * ${f(strength * 0.55)} * (diffuseColor.rgb * 0.9 + 0.05) * flake;
          // Lapisan bening: licin, jadi memantulkan dunia dengan tajam di sudut serong
          float coat = 0.05 + 0.95 * pow(1.0 - max(dot(normal, paintView), 0.0), 5.0);
          vec3 world = textureCube(uEnv, r, rough * 2.0).rgb;
          outgoingLight = mix(outgoingLight, world, uDetail * uEnvOn * ${f(strength)} * clamp(coat + 0.07, 0.0, 0.75));
          float fres = 0.1 + 0.9 * pow(1.0 - max(dot(normal, paintView), 0.0), 4.0);
          outgoingLight += uDetail * ${f(strength)} * (vec3(1.0, 0.96, 0.9) * box * uKey * (1.0 - rough * 0.6) + uSky * fres * smoothstep(-0.05, 0.3, r.y) * 0.45 * (1.0 - uEnvOn * 0.8));
        }
        #include <opaque_fragment>`
      );
  };
  mat.customProgramCacheKey = () => `car-paint-${strength}`;
}
