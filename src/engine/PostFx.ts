import * as THREE from 'three';
import { surfaceUniforms } from './Surface';

/**
 * Tahap akhir gambar: bloom, kedalaman fokus, gradasi warna, berkas matahari, hawa panas, dan buram gerak per benda. Gambar buram dibuat di seperempat ukuran layar,
 * jadi biayanya kecil; seluruhnya dilewati di Ultra-Light atau saat HP tidak mendukung.
 */

const BLOOM_THRESHOLD = 1.25;
/** Bagian gerak satu bingkai (1/60 dtk) yang terekam, dan panjang jejak terjauh (bagian layar). */
const SHUTTER = 0.4;
const MAX_SMEAR = 0.013;
/** Lebih dekat dari ini (m) dari lensa = bodi atau kokpit sendiri, tidak diburamkan. */
const SELF_NEAR_M = 3;
/** Mesh mobil ada di lapisan ini supaya geraknya bisa digambar sendiri. */
export const CAR_LAYER = 1;
const HAZE_POINTS = 60;
const VERTEX = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/** Ketajaman: `dofFocus` = jarak fokus (m) untuk kamera penonton, 0 = kamera mengemudi (hanya latar jauh yang melunak). */
const METERS = `
uniform sampler2D tDepth;
uniform vec2 uClip;
float meters(float raw) {
  return 2.0 * uClip.x * uClip.y / (uClip.y + uClip.x - (raw * 2.0 - 1.0) * (uClip.y - uClip.x));
}`;
const COC = `${METERS}
uniform float uFocus;
float coc(vec2 uv) {
  float d = meters(texture2D(tDepth, uv).r);
  return uFocus > 0.0
    ? smoothstep(0.7, 5.0, abs(d - uFocus) / max(uFocus, 14.0)) * 0.85
    : smoothstep(260.0, 1100.0, d) * 0.55;
}`;

function pass(fragmentShader: string, uniforms: Record<string, THREE.IUniform>, toneMapped = false): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped });
}

/** Keadaan adegan yang dibutuhkan pascaproses, diisi SceneManager tiap bingkai. */
export interface PostInput {
  /** Jarak fokus (m); 0 = kamera mengemudi. */
  focusM: number;
  dt: number;
  sunDir: THREE.Vector3;
  sunColor: THREE.Color;
  /** Kuat berkas matahari (0 = mendung atau malam). */
  rays: number;
  /** Kuat hawa panas aspal (0 = basah atau malam). */
  heat: number;
  cars: Array<{ id: number; mesh: THREE.Object3D }>;
}

export class PostFx {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly full: THREE.WebGLRenderTarget;
  private readonly soft: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private readonly glow: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private readonly rays: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  /** RG = gerak mobil di layar, B = hawa panas knalpot, A = 1 di piksel mobil. Setengah ukuran layar. */
  private readonly motion: THREE.WebGLRenderTarget;
  private readonly motionMat: THREE.ShaderMaterial;
  private readonly hazeScene = new THREE.Scene();
  private readonly hazeAt = new Float32Array(HAZE_POINTS * 3);
  private readonly haze: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly rayMaskMat: THREE.ShaderMaterial;
  private readonly rayBlurMat: THREE.ShaderMaterial;
  /** Matriks tiap mobil dan kamera di bingkai sebelumnya, dan perpindahan mobil sejak itu. */
  private readonly moving = new Map<THREE.Object3D, { last: THREE.Matrix4; delta: THREE.Matrix4; known: boolean }>();
  private readonly lastView = new THREE.Matrix4();
  private readonly view = new THREE.Matrix4();
  private readonly inverse = new THREE.Matrix4();
  private readonly sun = new THREE.Vector3();
  private hasLast = false;
  private readonly size = new THREE.Vector2();
  private readonly shared = {
    tDepth: { value: null as THREE.Texture | null },
    uClip: { value: new THREE.Vector2(0.5, 6000) },
    uFocus: { value: 0 },
  };
  private readonly time = { value: 0 };
  private readonly softMat: THREE.ShaderMaterial;
  private readonly brightMat: THREE.ShaderMaterial;
  private readonly blurMat: THREE.ShaderMaterial;
  private readonly finalMat: THREE.ShaderMaterial;

  /** Butuh gambar berpresisi setengah; tanpa itu efek dilewati. */
  public static supported(renderer: THREE.WebGLRenderer): boolean {
    return renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
  }

  constructor() {
    const target = (depth: boolean) =>
      new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.HalfFloatType,
        depthBuffer: depth,
        samples: depth ? 4 : 0,
        ...(depth && { depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) }),
      });
    this.full = target(true);
    this.soft = [target(false), target(false)];
    this.glow = [target(false), target(false)];
    this.shared.tDepth.value = this.full.depthTexture;
    this.rays = [target(false), target(false)];
    this.motion = target(false);

    const occluded = `${METERS}
      uniform vec2 uPx;
      bool hidden() { return meters(gl_FragCoord.z) > meters(texture2D(tDepth, gl_FragCoord.xy * uPx).r) * 1.02 + 0.25; }`;
    const px = { value: new THREE.Vector2() };
    this.motionMat = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      uniforms: { uPx: px, uDelta: { value: new THREE.Matrix4() }, uLast: { value: this.lastView }, ...this.shared },
      vertexShader: `uniform mat4 uDelta; uniform mat4 uLast; varying vec4 vNow; varying vec4 vWas;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          vNow = projectionMatrix * viewMatrix * world;
          vWas = uLast * uDelta * world;
          gl_Position = vNow;
        }`,
      fragmentShader: `varying vec4 vNow; varying vec4 vWas; ${occluded}
        void main() {
          if (hidden()) discard;
          gl_FragColor = vec4((vNow.xy / vNow.w - vWas.xy / max(vWas.w, 0.01)) * 0.5, 0.0, 1.0);
        }`,
    });
    // Hawa panas di belakang knalpot: titik lembut yang hanya menulis kanal B
    const hazeGeo = new THREE.BufferGeometry();
    hazeGeo.setAttribute('position', new THREE.BufferAttribute(this.hazeAt, 3).setUsage(THREE.DynamicDrawUsage));
    this.haze = new THREE.Points(hazeGeo, new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      transparent: true,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      uniforms: { uPx: px, uViewH: { value: 360 }, ...this.shared },
      vertexShader: `uniform float uViewH; varying float vFade;
        void main() {
          vec4 mv = viewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = min(1.7 * uViewH * 0.5 * projectionMatrix[1][1] / max(-mv.z, 0.1), uViewH * 0.4);
          vFade = smoothstep(2.0, 5.0, -mv.z) * (1.0 - smoothstep(45.0, 80.0, -mv.z));
        }`,
      fragmentShader: `varying float vFade; ${occluded}
        void main() {
          if (hidden()) discard;
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          gl_FragColor = vec4(0.0, 0.0, vFade * 0.5 * smoothstep(1.0, 0.1, length(p)), 0.0);
        }`,
    }));
    this.haze.frustumCulled = false;
    this.hazeScene.add(this.haze);

    // Berkas matahari: langit di sekitar matahari diburamkan menjauhi matahari, terhalang pohon dan gedung
    this.rayMaskMat = pass(`varying vec2 vUv; uniform sampler2D tDepth; uniform vec2 uSun; uniform float uAspect;
      void main() {
        float sky = step(0.99999, texture2D(tDepth, vUv).r);
        float near = 1.0 - smoothstep(0.0, 0.85, length((vUv - uSun) * vec2(uAspect, 1.0)));
        gl_FragColor = vec4(vec3(sky * near * near), 1.0);
      }`, { tDepth: this.shared.tDepth, uSun: { value: new THREE.Vector2() }, uAspect: { value: 1 } });
    this.rayBlurMat = pass(`varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uSun; uniform float uReach;
      void main() {
        vec2 d = (uSun - vUv) * uReach / 12.0;
        float sum = 0.0;
        for (int i = 0; i < 12; i++) sum += texture2D(tMap, vUv + d * float(i)).r * (1.0 - float(i) / 16.0);
        gl_FragColor = vec4(vec3(sum / 8.0), 1.0);
      }`, { tMap: { value: null }, uSun: this.rayMaskMat.uniforms.uSun, uReach: { value: 0.3 } });

    // Hanya piksel di luar fokus yang ikut diburamkan, supaya mobil yang tajam tidak punya bayangan warna
    this.softMat = pass(`varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uStep; ${COC}
      void main() {
        vec4 sum = vec4(0.0);
        for (int i = 0; i < 4; i++) {
          vec2 uv = vUv + uStep * vec2(i < 2 ? -1.0 : 1.0, i == 0 || i == 2 ? -1.0 : 1.0);
          float c = coc(uv) + 0.001;
          sum += vec4(min(texture2D(tMap, uv).rgb, vec3(4.0)) * c, c);
        }
        gl_FragColor = sum * 0.25;
      }`, { tMap: { value: this.full.texture }, uStep: { value: new THREE.Vector2() }, ...this.shared });
    this.brightMat = pass(`varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uStep;
      void main() {
        vec3 sum = vec3(0.0);
        for (int i = 0; i < 4; i++) {
          vec3 c = min(texture2D(tMap, vUv + uStep * vec2(i < 2 ? -1.0 : 1.0, i == 0 || i == 2 ? -1.0 : 1.0)).rgb, vec3(6.0));
          float peak = max(c.r, max(c.g, c.b));
          sum += c * smoothstep(${BLOOM_THRESHOLD.toFixed(2)}, ${(BLOOM_THRESHOLD + 0.7).toFixed(2)}, peak);
        }
        gl_FragColor = vec4(sum * 0.25, 1.0);
      }`, { tMap: { value: this.full.texture }, uStep: { value: new THREE.Vector2() } });
    this.blurMat = pass(`varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uStep;
      void main() {
        vec4 c = texture2D(tMap, vUv) * 0.2270270;
        c += (texture2D(tMap, vUv + uStep * 1.3846154) + texture2D(tMap, vUv - uStep * 1.3846154)) * 0.3162162;
        c += (texture2D(tMap, vUv + uStep * 3.2307692) + texture2D(tMap, vUv - uStep * 3.2307692)) * 0.0702703;
        gl_FragColor = c;
      }`, { tMap: { value: null }, uStep: { value: new THREE.Vector2() } });
    this.finalMat = pass(`varying vec2 vUv; uniform sampler2D tMap; uniform sampler2D tSoft; uniform sampler2D tGlow; uniform float uAspect; ${COC}
      uniform sampler2D tMotion; uniform sampler2D tRays; uniform sampler2D uNoise;
      uniform mat4 uReproject; uniform float uTime; uniform float uHeat; uniform float uSmear; uniform vec3 uRayTint;
      void main() {
        vec4 move = texture2D(tMotion, vUv);
        float raw = texture2D(tDepth, vUv).r;
        float dist = meters(raw);
        // Hawa panas: udara di atas aspal jauh dan di belakang knalpot membengkokkan gambar
        float heat = min(move.b, 1.0) * 1.3 + uHeat * smoothstep(45.0, 220.0, dist) * (1.0 - step(0.99999, raw)) * 0.35;
        vec2 wave = texture2D(uNoise, vUv * vec2(uAspect, 1.0) * 1.1 + vec2(uTime * 0.05, -uTime * 0.32)).gb - 0.5;
        vec2 at = vUv + wave * heat * 0.016;
        // Buram gerak: mobil memakai geraknya sendiri, dunia memakai gerak kamera
        vec4 was = uReproject * vec4(vUv * 2.0 - 1.0, raw * 2.0 - 1.0, 1.0);
        vec2 smear = (move.a > 0.5 ? move.rg : vUv - (was.xy / max(was.w, 0.0001) * 0.5 + 0.5)) * uSmear;
        smear *= smoothstep(${SELF_NEAR_M.toFixed(1)}, ${(SELF_NEAR_M * 2).toFixed(1)}, dist);
        float reach = length(smear);
        smear *= min(1.0, ${MAX_SMEAR} / max(reach, 0.00001));
        vec3 col = texture2D(tMap, at).rgb;
        if (reach > 0.0008) {
          float jitter = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
          float total = 1.0;
          for (int i = 0; i < 6; i++) {
            vec2 uv = at + smear * ((float(i) + 0.5 + jitter) / 6.0 - 0.5);
            // Mobil yang tajam tidak ikut tercoreng ke jalan, dan sebaliknya
            float same = 1.0 - step(0.5, abs(texture2D(tMotion, uv).a - move.a));
            col += texture2D(tMap, uv).rgb * same;
            total += same;
          }
          col /= total;
        }
        vec4 soft = texture2D(tSoft, at);
        col = mix(col, soft.rgb / max(soft.a, 0.0005), coc(vUv) * smoothstep(0.02, 0.2, soft.a));
        col += texture2D(tGlow, at).rgb * 0.7;
        col += uRayTint * texture2D(tRays, vUv).r;
        // Bayangan sedikit kehijauan, bagian terang hangat, kontras lembut
        float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col = mix(vec3(luma), col, 0.98);
        col *= mix(vec3(0.94, 1.0, 1.03), vec3(1.05, 1.0, 0.94), smoothstep(0.05, 0.75, luma));
        col = max(col, 0.0);
        col = mix(col, col * col * (3.0 - 2.0 * min(col, 1.0)), 0.16 * (1.0 - step(1.0, luma)));
        vec2 edge = (vUv - 0.5) * vec2(min(uAspect, 1.6), 1.0);
        col *= 1.0 - 0.28 * smoothstep(0.35, 1.0, length(edge));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`, {
      tMap: { value: this.full.texture }, tSoft: { value: this.soft[0].texture }, tGlow: { value: this.glow[0].texture }, uAspect: { value: 1 },
      tMotion: { value: this.motion.texture }, tRays: { value: this.rays[0].texture }, uNoise: surfaceUniforms.uNoise, uTime: this.time,
      uReproject: { value: new THREE.Matrix4() }, uHeat: { value: 0 }, uSmear: { value: 0 }, uRayTint: { value: new THREE.Color() }, ...this.shared,
    }, true);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.finalMat);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  private resize(renderer: THREE.WebGLRenderer): void {
    renderer.getDrawingBufferSize(this.size);
    const { x: w, y: h } = this.size;
    if (this.full.width === w && this.full.height === h) return;
    const at = (k: number) => [Math.max(1, Math.round(w / k)), Math.max(1, Math.round(h / k))] as const;
    this.full.setSize(w, h);
    for (const t of this.soft) t.setSize(...at(4));
    for (const t of this.glow) t.setSize(...at(6));
    for (const t of this.rays) t.setSize(...at(4));
    this.motion.setSize(...at(2));
    (this.motionMat.uniforms.uPx.value as THREE.Vector2).set(1 / this.motion.width, 1 / this.motion.height);
    this.haze.material.uniforms.uViewH.value = this.motion.height;
    this.rayMaskMat.uniforms.uAspect.value = w / h;
    (this.softMat.uniforms.uStep.value as THREE.Vector2).set(1 / w, 1 / h);
    (this.brightMat.uniforms.uStep.value as THREE.Vector2).set(1.5 / w, 1.5 / h);
    this.finalMat.uniforms.uAspect.value = w / h;
  }

  private draw(renderer: THREE.WebGLRenderer, mat: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null): void {
    this.quad.material = mat;
    renderer.setRenderTarget(to);
    renderer.render(this.scene, this.camera);
  }

  /** Dua arah buram; hasil akhirnya di target pertama. */
  private blur(renderer: THREE.WebGLRenderer, pair: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget], spread: number): void {
    const { tMap, uStep } = this.blurMat.uniforms;
    for (let i = 0; i < 2; i++) {
      tMap.value = pair[i].texture;
      (uStep.value as THREE.Vector2).set(i === 0 ? spread / pair[0].width : 0, i === 1 ? spread / pair[0].height : 0);
      this.draw(renderer, this.blurMat, pair[1 - i]);
    }
  }

  /** Gerak tiap mobil di layar terhadap bingkai sebelumnya, dan gumpalan hawa panas di belakangnya. */
  private drawMotion(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, input: PostInput): void {
    let n = 0;
    for (const { mesh } of input.cars) {
      const m = this.moving.get(mesh);
      if (!m) continue;
      if (!m.known) m.last.copy(mesh.matrixWorld);
      m.delta.copy(mesh.matrixWorld).invert().premultiply(m.last);
      m.last.copy(mesh.matrixWorld);
      m.known = true;
      const yaw: number = mesh.userData.heading ?? 0;
      for (let k = 0; k < 3; k++, n++) {
        if (n >= HAZE_POINTS) break;
        const back = 2.9 + k * 0.8;
        this.hazeAt.set([mesh.position.x - Math.sin(yaw) * back, mesh.position.y + 0.55 + k * 0.12, mesh.position.z - Math.cos(yaw) * back], n * 3);
      }
    }
    this.haze.geometry.setDrawRange(0, n);
    this.haze.geometry.getAttribute('position').needsUpdate = true;

    renderer.setRenderTarget(this.motion);
    renderer.getClearColor(this.clearColor);
    const alpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    const layers = camera.layers.mask;
    camera.layers.set(CAR_LAYER);
    scene.overrideMaterial = this.motionMat;
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(scene, camera);
    scene.overrideMaterial = null;
    camera.layers.mask = layers;
    renderer.render(this.hazeScene, camera);
    renderer.autoClear = auto;
    renderer.setClearColor(this.clearColor, alpha);
  }

  private readonly clearColor = new THREE.Color();

  /** Dipasang sekali per mobil: tiap bagiannya masuk lapisan mobil dan membawa gerak mobilnya. */
  private tagCar(car: THREE.Object3D): void {
    const m = { last: new THREE.Matrix4(), delta: new THREE.Matrix4(), known: false };
    this.moving.set(car, m);
    car.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || (mesh.material as THREE.Material).transparent) return;
      mesh.layers.enable(CAR_LAYER);
      mesh.onBeforeRender = (_r, _s, _c, _g, material) => {
        if (material !== this.motionMat) return;
        (this.motionMat.uniforms.uDelta.value as THREE.Matrix4).copy(m.delta);
        this.motionMat.uniformsNeedUpdate = true;
      };
    });
  }

  /** Kamera melompat: jangan memburamkan lompatannya. */
  public cut(): void {
    this.hasLast = false;
    for (const m of this.moving.values()) m.known = false;
  }

  /** Sirkuit diganti: mobil lama tidak dipakai lagi. */
  public setCars(cars: Array<{ mesh: THREE.Object3D }>): void {
    this.moving.clear();
    for (const { mesh } of cars) this.tagCar(mesh);
    this.cut();
  }

  private drawRays(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, input: PostInput): number {
    if (input.rays <= 0) return 0;
    this.sun.copy(input.sunDir).transformDirection(camera.matrixWorldInverse);
    const ahead = -this.sun.z;
    if (ahead < 0.15) return 0;
    this.sun.copy(input.sunDir).multiplyScalar(1000).add(camera.position).project(camera);
    const at = this.rayMaskMat.uniforms.uSun.value as THREE.Vector2;
    // Matahari di luar layar: berkas tetap masuk dari tepi terdekat, makin jauh makin lemah
    const off = Math.max(1, Math.abs(this.sun.x), Math.abs(this.sun.y));
    at.set(this.sun.x, this.sun.y).multiplyScalar(Math.min(off, 1.15) / off).multiplyScalar(0.5).addScalar(0.5);
    this.draw(renderer, this.rayMaskMat, this.rays[0]);
    for (const [i, reach] of [0.65, 0.18].entries()) {
      this.rayBlurMat.uniforms.tMap.value = this.rays[i].texture;
      this.rayBlurMat.uniforms.uReach.value = reach;
      this.draw(renderer, this.rayBlurMat, this.rays[1 - i]);
    }
    return input.rays * THREE.MathUtils.clamp(1.6 - off * 0.3, 0.25, 1) * Math.min(1, (ahead - 0.15) * 3);
  }

  public render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, input: PostInput): void {
    this.resize(renderer);
    this.shared.uClip.value.set(camera.near, camera.far);
    this.shared.uFocus.value = input.focusM;
    this.time.value += input.dt;
    renderer.setRenderTarget(this.full);
    renderer.render(scene, camera);
    const u = this.finalMat.uniforms;
    this.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (!this.hasLast) this.lastView.copy(this.view);
    this.drawMotion(renderer, scene, camera, input);
    (u.uReproject.value as THREE.Matrix4).multiplyMatrices(this.lastView, this.inverse.copy(this.view).invert());
    // Panjang jejak sama di setiap FPS; jeda = tanpa jejak
    u.uSmear.value = this.hasLast && input.dt > 0 ? SHUTTER * Math.min(1.5, 1 / 60 / input.dt) : 0;
    this.lastView.copy(this.view);
    this.hasLast = true;
    u.uHeat.value = input.heat;
    (u.uRayTint.value as THREE.Color).copy(input.sunColor).multiplyScalar(this.drawRays(renderer, camera, input));
    this.draw(renderer, this.softMat, this.soft[0]);
    this.blur(renderer, this.soft, 1);
    this.draw(renderer, this.brightMat, this.glow[0]);
    this.blur(renderer, this.glow, 1);
    this.blur(renderer, this.glow, 2.4);
    this.draw(renderer, this.finalMat, null);
  }

  public dispose(): void {
    this.full.depthTexture?.dispose();
    for (const t of [this.full, this.motion, ...this.soft, ...this.glow, ...this.rays]) t.dispose();
    for (const m of [this.softMat, this.brightMat, this.blurMat, this.finalMat, this.motionMat, this.rayMaskMat, this.rayBlurMat, this.haze.material]) m.dispose();
    this.haze.geometry.dispose();
    this.quad.geometry.dispose();
  }
}
