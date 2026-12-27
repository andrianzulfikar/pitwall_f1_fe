import * as THREE from 'three';
import { CircuitBounds } from './circuits';
import { addMesh, Baker, canvasTexture, Disposables, Point, Quads } from './geometry';
import { PitLayout } from './PitBays';
import { photoUniforms, SURFACE_PARS, surfaceGlossChunk, SurfaceKind, surfaceNormalChunk, surfaceUniforms } from './Surface';
import { BARRIER_OFFSET_M, barrierPoint, barrierSegments, inStand, isClear, Sample, Site, StandPlan, terrainY } from './trackLayout';

/** Jarak antar tiang di satu sisi (m): lurus & tikungan. Dua sisi berselang-seling. */
const STRAIGHT_SPACING_M = 36;
const CORNER_SPACING_M = 24;
const CORNER_CURVATURE = 1 / 250;
/** Jarak tiang di belakang pagar (m); dicoba berurutan bila terhalang tribun atau ruas lain. */
const MAST_SETBACKS_M = [1.8, 1.2, 3.5, 6];
const MAST_MIN_GAP_M = 9;
const MAST_HEIGHT_M = 12;
const RACK_W_M = 3.2;
const RACK_H_M = 0.9;
const RACK_TILT = 0.4;
const RACK_REACH_M = 0.6;
const LAMPS_PER_RACK = 4;

export interface Mast {
  x: number;
  z: number;
  baseY: number;
  topY: number;
  /** Arah horizontal dari tiang ke jalan. */
  dx: number;
  dz: number;
  /** Jarak lap sampel tempat tiang berdiri (m). */
  s: number;
}

export function planMasts(site: Site, stands: StandPlan[]): Mast[] {
  const out: Mast[] = [];
  const hw = site.halfWidth;
  const tryPlace = (p: Sample, side: number): boolean => {
    for (const setback of MAST_SETBACKS_M) {
      const off = hw + BARRIER_OFFSET_M + setback;
      const x = p.x + p.rx * off * side;
      const z = p.z + p.rz * off * side;
      // Margin isClear = jarak dari tepi trek mana pun (termasuk ruas di bawah jembatan) & jalan pit
      if (!isClear(site, x, z, BARRIER_OFFSET_M + setback - 0.5) || inStand(stands, x, z, 0.5)) continue;
      if (out.some((m) => (m.x - x) ** 2 + (m.z - z) ** 2 < MAST_MIN_GAP_M ** 2)) continue;
      out.push({ x, z, baseY: terrainY(hw, p.y, off), topY: p.y + MAST_HEIGHT_M, dx: -p.rx * side, dz: -p.rz * side, s: p.s });
      return true;
    }
    return false;
  };
  for (const side of [-1, 1]) {
    let next = side < 0 ? 0 : STRAIGHT_SPACING_M / 2;
    for (const p of site.samples) {
      // Di dalam terowongan tidak ada tiang
      if (p.s < next || site.tunnel.near(p.x, p.z, 1) || !tryPlace(p, side)) continue;
      next = p.s + (Math.abs(p.k) > CORNER_CURVATURE ? CORNER_SPACING_M : STRAIGHT_SPACING_M);
    }
  }
  return out;
}

/* ---------- Peta cahaya (dipakai shader material lingkungan) ---------- */

const MAP_PX = 1024;
const MAP_MARGIN_M = 100;
const POOL_RADIUS_M = 19;
/** Lantai gelap di luar koridor & penguat kanal merah peta. */
const DARK_LEVEL = 0.13;
const LIGHT_GAIN = 1.35;
/** Pelataran pit & paddock: dari tepi jalan pit ke belakang (m). */
const PADDOCK_DEPTH_M = 60;

/** Kanal R = terang lampu (koridor trek + bintik per tiang), G = pantulan memanjang saat basah. */
function lightMap(site: Site, masts: Mast[], pit: THREE.Curve<THREE.Vector3>, layout: PitLayout, minX: number, minZ: number, extent: number): THREE.CanvasTexture {
  const tex = canvasTexture(MAP_PX, MAP_PX, (ctx) => {
    const k = MAP_PX / extent;
    const px = (x: number) => (x - minX) * k;
    const pz = (z: number) => (z - minZ) * k;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, MAP_PX, MAP_PX);
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const stroke = (pts: Array<{ x: number; z: number }>, closed: boolean, widthM: number, red: number) => {
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(px(p.x), pz(p.z)) : ctx.moveTo(px(p.x), pz(p.z))));
      if (closed) ctx.closePath();
      ctx.lineWidth = widthM * k;
      ctx.strokeStyle = `rgb(${red},0,0)`;
      ctx.stroke();
    };
    // Tiga lebar bertumpuk = tepi koridor yang melandai
    const hw = site.halfWidth;
    for (const [extra, red] of [
      [20, 22],
      [13, 36],
      [8, 62],
    ]) stroke(site.samples, true, (hw + extra) * 2, red);
    stroke(pit.getPoints(120), false, 16, 70);
    // Terowongan tidak bertiang: lampu langit-langitnya menerangi jalan
    const tunnel = site.samples.filter((p) => site.tunnel.near(p.x, p.z, 1));
    if (tunnel.length > 1) stroke(tunnel, false, hw * 2 + 3, 75);
    ctx.fillStyle = 'rgb(120,0,0)';
    const x0 = layout.bays[0].x - 15;
    const x1 = layout.bays[layout.bays.length - 1].x + 30;
    ctx.fillRect(px(x0), pz(layout.laneZ), (x1 - x0) * k, PADDOCK_DEPTH_M * k);

    const pool = (x: number, z: number, rx: number, rz: number, angle: number, color: string) => {
      ctx.save();
      ctx.translate(px(x), pz(z));
      ctx.rotate(angle);
      ctx.scale(rx * k, rz * k);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      g.addColorStop(0, `rgba(${color},1)`);
      g.addColorStop(0.45, `rgba(${color},0.55)`);
      g.addColorStop(1, `rgba(${color},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(-1, -1, 2, 2);
      ctx.restore();
    };
    const toRoad = BARRIER_OFFSET_M + hw * 0.6;
    for (const m of masts) {
      const x = m.x + m.dx * toRoad;
      const z = m.z + m.dz * toRoad;
      pool(x, z, POOL_RADIUS_M, POOL_RADIUS_M, 0, '100,0,0');
      // Pantulan basah memanjang searah jalan (ke arah pengemudi)
      pool(x, z, 1.4, 16, Math.atan2(m.dz, m.dx), '0,190,0');
    }
  });
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

type Uniforms = Record<'uLightMap' | 'uLightRect' | 'uNight' | 'uWet', THREE.IUniform>;

/** Siang: tidak berubah (uNight 0). Malam: gelap di luar peta cahaya; emisif (papan, jendela) tidak ikut gelap. */
function patchMaterial(mat: THREE.MeshLambertMaterial, uniforms: Uniforms): void {
  const kind: SurfaceKind = mat.userData.surface ?? 'solid';
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, surfaceUniforms, photoUniforms(kind));
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorldPos;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec4 nightPos = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          nightPos = instanceMatrix * nightPos;
        #endif
        vWorldPos = (modelMatrix * nightPos).xyz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>${SURFACE_PARS}\nuniform sampler2D uLightMap;\nuniform vec3 uLightRect;\nuniform float uNight;\nuniform float uWet;`
      )
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>${surfaceNormalChunk(kind, !!mat.map)}`)
      .replace(
        '#include <opaque_fragment>',
        `${surfaceGlossChunk(kind)}
        vec2 nightUv = (vWorldPos.xz - uLightRect.xy) * uLightRect.z;
        vec2 lamp = texture2D(uLightMap, vec2(nightUv.x, 1.0 - nightUv.y)).rg;
        vec3 lit = (outgoingLight - totalEmissiveRadiance) * (${DARK_LEVEL} + ${LIGHT_GAIN} * lamp.r)
          + totalEmissiveRadiance + uWet * lamp.g * vec3(0.5, 0.46, 0.38);
        outgoingLight = mix(outgoingLight, lit, uNight);
        #include <opaque_fragment>`
      );
  };
  mat.customProgramCacheKey = () => `night-lightmap-${kind}`;
}

/* ---------- Titik cahaya: halo lampu, untaian LED, lampu tribun & pit ---------- */

const WARM = 0xffedc4;
const LED_COLORS = [WARM, 0x35d8ff, WARM, 0xff3d6e, WARM, 0xffc02e];
const LED_RUN = 14;
const LED_Y_M = 1.3;
const GLOW_SIZE_M = 6.5;
const GLOW_MAX_PX = 56;

function glowPoints(site: Site, masts: Mast[], stands: StandPlan[], layout: PitLayout, start: THREE.Vector3, disposables: Disposables): THREE.Points {
  const pos: number[] = [];
  const col: number[] = [];
  const size: number[] = [];
  const color = new THREE.Color();
  const add = (x: number, y: number, z: number, metres: number, hex: number) => {
    pos.push(x, y, z);
    color.setHex(hex);
    col.push(color.r, color.g, color.b);
    size.push(metres);
  };

  // Halo sedikit di depan muka lampu supaya tidak tertutup rak
  for (const m of masts) add(m.x + m.dx * (RACK_REACH_M + 0.5), m.topY, m.z + m.dz * (RACK_REACH_M + 0.5), GLOW_SIZE_M, WARM);

  barrierSegments(site).forEach(({ side, a, b, index }) => {
    const pa = barrierPoint(site, a, side);
    const pb = barrierPoint(site, b, side);
    const hex = LED_COLORS[Math.floor(index / LED_RUN) % LED_COLORS.length];
    for (const f of [0.25, 0.75]) add(pa.x + (pb.x - pa.x) * f, a.y + (b.y - a.y) * f + LED_Y_M, pa.z + (pb.z - pa.z) * f, 0.55, hex);
  });

  // Tepi depan atap tribun
  for (const s of stands) {
    for (let along = -s.length / 2; along <= s.length / 2; along += 3.5) {
      add(s.x + s.ax * along + s.ox * 2.7, s.y + 12.1, s.z + s.az * along + s.oz * 2.7, 1.1, 0xeaf2ff);
    }
  }

  // Garasi (bawah kanopi) & garis atap gedung pit; ukuran mengikuti gedung di TracksideBuildings
  const bayZ = layout.laneZ + layout.bayOffsetM;
  for (const x of layout.teamX) {
    for (let dx = -4.5; dx <= 4.5; dx += 3) {
      add(x + dx, 4.7, bayZ - 3.6, 1.2, 0xdff3ff);
      add(x + dx, 11.9, bayZ + 8.5, 1.1, WARM);
    }
  }

  // Deret lampu di bawah balok gantry start
  const half = site.halfWidth + BARRIER_OFFSET_M;
  for (let off = -half; off <= half; off += 1.6) add(start.x - 0.7, Math.max(0.2, start.y) + 5.9, start.z + off, 0.9, 0xffffff);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('size', new THREE.Float32BufferAttribute(size, 1));
  const uniforms = { uViewH: { value: 720 }, uMaxPx: { value: GLOW_MAX_PX } };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      attribute float size;
      uniform float uViewH;
      uniform float uMaxPx;
      varying vec3 vColor;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        float px = size * uViewH * 0.5 * projectionMatrix[1][1] / -mv.z;
        // Dari jauh lampu sorot tetap terlihat sebagai cincin di sekeliling lintasan
        float low = clamp(size * 0.6, 1.5, 4.0);
        gl_PointSize = clamp(px, low, uMaxPx);
        vColor = color * clamp(px / low, 0.6, 1.0);
      }`,
    fragmentShader: `
      varying vec3 vColor;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float halo = max(1.0 - d, 0.0);
        gl_FragColor = vec4(vColor * (halo * halo * 0.55 + smoothstep(0.36, 0.16, d)), 1.0);
        #include <colorspace_fragment>
      }`,
  });
  disposables.push(geo, mat);
  const points = new THREE.Points(geo, mat);
  const viewport = new THREE.Vector4();
  // Ukuran titik mengikuti viewport yang sedang digambar (layar utama atau kaca spion)
  points.onBeforeRender = (renderer) => {
    uniforms.uViewH.value = renderer.getCurrentViewport(viewport).w;
    uniforms.uMaxPx.value = GLOW_MAX_PX * renderer.getPixelRatio();
    mat.uniformsNeedUpdate = true;
  };
  return points;
}

/* ---------- Tiang ---------- */

const LAMP_OFF = 0x7e8798;
const LAMP_ON = 0xfffaf0;

/** Tiang & rak (satu mesh) plus muka lampu (satu mesh, warnanya yang berubah siang/malam). */
function buildMasts(group: THREE.Group, masts: Mast[], disposables: Disposables): THREE.MeshBasicMaterial {
  const metal = new Baker();
  const faces = new Quads();
  const cos = Math.cos(RACK_TILT);
  const sin = Math.sin(RACK_TILT);
  for (const m of masts) {
    const h = m.topY - m.baseY;
    metal.add(new THREE.CylinderGeometry(0.14, 0.26, h, 4, 1, true), 0x9aa4b4, m.x, m.baseY + h / 2, m.z);
    const cx = m.x + m.dx * RACK_REACH_M;
    const cz = m.z + m.dz * RACK_REACH_M;
    const rack = new THREE.BoxGeometry(RACK_W_M, RACK_H_M, 0.3);
    rack.rotateX(RACK_TILT);
    metal.add(rack, 0x2a3140, cx, m.topY, cz, Math.atan2(m.dx, m.dz));
    /** Titik di muka rak yang menunduk: `u` ke samping, `v` ke atas. */
    const at = (u: number, v: number): Point => {
      const fwd = 0.17 * cos + v * sin;
      return [cx + m.dz * u + m.dx * fwd, m.topY + v * cos - 0.17 * sin, cz - m.dx * u + m.dz * fwd];
    };
    const w = RACK_W_M / LAMPS_PER_RACK;
    for (let i = 0; i < LAMPS_PER_RACK; i++) {
      const u = -RACK_W_M / 2 + w * i;
      faces.add(at(u + 0.08, -0.3), at(u + w - 0.08, -0.3), at(u + w - 0.08, 0.3), at(u + 0.08, 0.3));
    }
  }
  metal.build(group, disposables);
  const mat = new THREE.MeshBasicMaterial({ color: LAMP_OFF, toneMapped: false });
  addMesh(group, faces.build(), mat, disposables);
  return mat;
}

/** Penguatan emisif papan sponsor & kerumunan saat malam (material dengan emissiveMap). */
const SELF_LIT_BOOST = 4;

export interface NightRig {
  set(night: boolean, wet: boolean): void;
}

/**
 * Pasang tiang sorot dan semua efek malam. Dipanggil setelah sirkuit selesai dirakit (sebelum mobil ditambahkan):
 * material lingkungan yang sudah ada di `group` ikut memakai peta cahaya.
 */
export function buildNightLights(
  group: THREE.Group,
  site: Site,
  stands: StandPlan[],
  bounds: CircuitBounds,
  pitCurve: THREE.Curve<THREE.Vector3>,
  layout: PitLayout,
  start: THREE.Vector3,
  disposables: Disposables
): NightRig {
  const masts = planMasts(site, stands);
  const lampMat = buildMasts(group, masts, disposables);

  const extent = bounds.span + MAP_MARGIN_M * 2;
  const minX = bounds.centerX - extent / 2;
  const minZ = bounds.centerZ - extent / 2;
  const map = lightMap(site, masts, pitCurve, layout, minX, minZ, extent);
  disposables.push(map);
  const uniforms: Uniforms = {
    uLightMap: { value: map },
    uLightRect: { value: new THREE.Vector3(minX, minZ, 1 / extent) },
    uNight: { value: 0 },
    uWet: { value: 0 },
  };

  const materials = new Set<THREE.MeshLambertMaterial>();
  group.traverse((o) => {
    const m = (o as THREE.Mesh).material;
    if (m instanceof THREE.MeshLambertMaterial) materials.add(m);
  });
  const selfLit: Array<[THREE.MeshLambertMaterial, number, number]> = [];
  for (const mat of materials) {
    patchMaterial(mat, uniforms);
    const night = mat.userData.nightGlow ?? (mat.emissiveMap ? mat.emissiveIntensity * SELF_LIT_BOOST : null);
    if (night !== null) selfLit.push([mat, mat.emissiveIntensity, night]);
  }

  const points = glowPoints(site, masts, stands, layout, start, disposables);
  points.visible = false;
  group.add(points);

  return {
    set(night, wet) {
      uniforms.uNight.value = night ? 1 : 0;
      uniforms.uWet.value = night && wet ? 1 : 0;
      points.visible = night;
      lampMat.color.setHex(night ? LAMP_ON : LAMP_OFF);
      for (const [mat, day, lit] of selfLit) mat.emissiveIntensity = night ? lit : day;
    },
  };
}
