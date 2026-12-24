import * as THREE from 'three';
import { F1_TEAMS, TYRE_COLORS } from '../core/config';
import { CIRCUITS, CircuitBounds, CircuitId } from './circuits';
import { buildPitAndPaddockDetails, buildTrackBridges, buildTracksideStructures } from './TracksideBuildings';

export interface CarUnit {
  id: number;
  teamIndex: number;
  driverCode: string;
  mesh: THREE.Group;
  t: number;
  speed: number;
  laneOffset: number;
}

export interface BuiltCircuit {
  group: THREE.Group;
  trackCurve: THREE.CatmullRomCurve3;
  pitCurve: THREE.CatmullRomCurve3;
  cars: CarUnit[];
  safetyCar: THREE.Group;
  asphaltMat: THREE.MeshLambertMaterial;
  bounds: CircuitBounds;
  setCarTyreColor: (carId: number, tyreColor: number) => void;
  disposables: Array<{ dispose: () => void }>;
}

/**
 * Membangun ribbon mesh jalan mengikuti kurva spline tanpa file model 3D eksternal.
 */
function createRibbonGeometry(
  curve: THREE.CatmullRomCurve3,
  segments: number,
  width: number,
  yOffset: number
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const halfW = width * 0.5;
  const up = new THREE.Vector3(0, 1, 0);

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const pt = curve.getPointAt(t);
    const tangent = curve.getTangentAt(t).normalize();
    const right = new THREE.Vector3().crossVectors(tangent, up).normalize();

    const leftPt = pt.clone().addScaledVector(right, -halfW);
    const rightPt = pt.clone().addScaledVector(right, halfW);
    const py = Math.max(0.2, pt.y);
    positions.push(leftPt.x, py + yOffset, leftPt.z, rightPt.x, py + yOffset, rightPt.z);
    uvs.push(0, t, 1, t);

    if (i < segments) {
      const base = i * 2;
      indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createRoadSpeedTexture(repeatY: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#252b36';
    ctx.fillRect(0, 0, 256, 256);
    // Asphalt speckle noise for strong high-speed optical flow
    for (let i = 0; i < 600; i++) {
      const x = (i * 73) % 256;
      const y = (i * 139) % 256;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.16)';
      ctx.fillRect(x, y, 3, 6);
    }
    // Crisp white edge lines
    ctx.fillStyle = 'rgba(248, 250, 252, 0.8)';
    ctx.fillRect(6, 0, 6, 256);
    ctx.fillRect(244, 0, 6, 256);
    // Dashed center stripes
    ctx.fillStyle = 'rgba(226, 232, 240, 0.45)';
    ctx.fillRect(125, 24, 6, 92);
    ctx.fillRect(125, 152, 6, 92);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, repeatY);
  return tex;
}

function createKerbStripeTexture(kerbHex: number, repeatY: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = `#${kerbHex.toString(16).padStart(6, '0')}`;
    ctx.fillRect(0, 0, 64, 32);
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 32, 64, 32);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, repeatY);
  return tex;
}

export type LiveryPattern = 'stripe' | 'chevron' | 'split' | 'pinstripe' | 'arrow';
const LIVERY_PATTERNS: LiveryPattern[] = ['stripe', 'chevron', 'split', 'pinstripe', 'arrow'];
const LIVERY_ACCENTS = [0xffffff, 0x0f172a, 0xfacc15, 0xf43f5e, 0x22d3ee];
const LIVERY_SIZE = 256;

const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

/** Menggambar livery (pola + aksen + nomor) ke kanvas; dipakai ulang saat warna mobil diganti. */
export function drawLivery(
  canvas: HTMLCanvasElement,
  primary: number,
  secondary: number,
  accent: number,
  pattern: LiveryPattern,
  carNumber: number
): void {
  const ctx = canvas.getContext('2d')!;
  const S = LIVERY_SIZE;
  ctx.fillStyle = hex(primary);
  ctx.fillRect(0, 0, S, S);
  ctx.fillStyle = hex(secondary);
  ctx.strokeStyle = hex(accent);
  switch (pattern) {
    case 'stripe':
      ctx.fillRect(S * 0.4, 0, S * 0.2, S);
      ctx.fillStyle = hex(accent);
      ctx.fillRect(S * 0.37, 0, S * 0.03, S);
      ctx.fillRect(S * 0.6, 0, S * 0.03, S);
      break;
    case 'chevron':
      for (let y = -S; y < S * 2; y += S * 0.32) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(S / 2, y + S * 0.18);
        ctx.lineTo(S, y);
        ctx.lineTo(S, y + S * 0.1);
        ctx.lineTo(S / 2, y + S * 0.28);
        ctx.lineTo(0, y + S * 0.1);
        ctx.fill();
      }
      break;
    case 'split':
      ctx.beginPath();
      ctx.moveTo(0, S);
      ctx.lineTo(S, S * 0.35);
      ctx.lineTo(S, S);
      ctx.fill();
      ctx.lineWidth = S * 0.035;
      ctx.beginPath();
      ctx.moveTo(0, S * 0.94);
      ctx.lineTo(S, S * 0.29);
      ctx.stroke();
      break;
    case 'pinstripe':
      ctx.lineWidth = S * 0.02;
      for (let x = S * 0.08; x < S; x += S * 0.16) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, S);
        ctx.stroke();
      }
      ctx.fillRect(0, S * 0.7, S, S * 0.3);
      break;
    case 'arrow':
      ctx.beginPath();
      ctx.moveTo(S * 0.5, S * 0.05);
      ctx.lineTo(S * 0.95, S * 0.55);
      ctx.lineTo(S * 0.7, S * 0.55);
      ctx.lineTo(S * 0.7, S);
      ctx.lineTo(S * 0.3, S);
      ctx.lineTo(S * 0.3, S * 0.55);
      ctx.lineTo(S * 0.05, S * 0.55);
      ctx.fill();
      break;
  }
  // Bundaran nomor balap
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(S * 0.5, S * 0.5, S * 0.17, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#0f172a';
  ctx.font = `900 ${Math.round(S * 0.2)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(carNumber), S * 0.5, S * 0.51);
}

/** Livery deterministik per mobil: dua mobil satu tim berbagi pola, beda aksen. */
export function liveryFor(carIndex: number, teamColor: number, roofColor: number) {
  const teamIdx = Math.floor(carIndex / 2);
  return {
    primary: teamColor,
    secondary: roofColor,
    accent: LIVERY_ACCENTS[(teamIdx + (carIndex % 2) * 2) % LIVERY_ACCENTS.length],
    pattern: LIVERY_PATTERNS[teamIdx % LIVERY_PATTERNS.length],
  };
}

/**
 * Kotak bersegmen di sumbu z yang lebar/tingginya diskalakan per irisan.
 * t=0 di depan (-z), t=1 di belakang. UV bawaan BoxGeometry tidak diubah.
 */
function taperBox(
  w: number,
  h: number,
  d: number,
  segments: number,
  profile: (t: number) => { w: number; h: number; dy: number }
): THREE.BoxGeometry {
  const geo = new THREE.BoxGeometry(w, h, d, 1, 1, segments);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    // Clamp: pembulatan float bisa memberi t=-1e-17 -> sqrt negatif = NaN (GPU Mali HP layar putih)
    const p = profile(Math.min(1, Math.max(0, (pos.getZ(i) + d / 2) / d)));
    pos.setX(i, pos.getX(i) * p.w);
    pos.setY(i, pos.getY(i) * p.h + p.dy);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Merakit 1 mobil F1 low-poly prosedural (~300 segitiga) + blob shadow.
 */
function createLowPolyF1Car(
  livery: ReturnType<typeof liveryFor>,
  carNumber: number,
  tyreColor: number,
  disposables: Array<{ dispose: () => void }>
): THREE.Group {
  const car = new THREE.Group();

  const liveryCanvas = document.createElement('canvas');
  liveryCanvas.width = liveryCanvas.height = LIVERY_SIZE;
  drawLivery(liveryCanvas, livery.primary, livery.secondary, livery.accent, livery.pattern, carNumber);
  const liveryTex = new THREE.CanvasTexture(liveryCanvas);
  liveryTex.colorSpace = THREE.SRGBColorSpace;
  // Warna material = putih (tidak mengubah livery); kerusakan menggelapkannya lewat lerp di SceneManager
  const bodyMat = new THREE.MeshLambertMaterial({ color: 0xffffff, map: liveryTex, flatShading: true });
  car.userData.bodyMat = bodyMat;
  car.userData.baseColor = new THREE.Color(0xffffff);
  car.userData.livery = { ...livery, carNumber, canvas: liveryCanvas, texture: liveryTex };
  disposables.push(liveryTex);
  const darkMat = new THREE.MeshLambertMaterial({ color: 0x1e293b, flatShading: true });
  const tyreMat = new THREE.MeshLambertMaterial({ color: tyreColor, flatShading: true });
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x090d16,
    transparent: true,
    opacity: 0.45,
  });
  disposables.push(bodyMat, darkMat, tyreMat, shadowMat);

  // Blob shadow 1:1 FIA (2.4m x 5.8m)
  const shadowGeo = new THREE.PlaneGeometry(2.4, 5.8);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadow = new THREE.Mesh(shadowGeo, shadowMat);
  shadow.position.y = 0.05;
  car.add(shadow);

  // Chassis + nose (5.6m x 2.0m FIA 1:1): kotak bersegmen yang diruncingkan, UV kotak tetap jadi livery utuh
  const chassisGeo = taperBox(1.3, 0.5, 4.8, 10, (t) => {
    // t=0 ujung hidung (depan, -z), t=1 ekor
    if (t < 0.4) {
      const k = t / 0.4;
      return { w: 0.22 + 0.78 * Math.sqrt(k), h: 0.45 + 0.55 * k, dy: -0.12 * (1 - k) };
    }
    if (t > 0.72) {
      const k = (t - 0.72) / 0.28;
      return { w: 1 - 0.45 * k, h: 1 - 0.3 * k, dy: -0.05 * k };
    }
    return { w: 1, h: 1, dy: 0 };
  });
  const chassis = new THREE.Mesh(chassisGeo, bodyMat);
  chassis.position.set(0, 0.42, 0);
  car.add(chassis);

  // Sidepods: inlet membulat di depan, menyempit ke belakang (coke-bottle)
  const podGeo = taperBox(1.95, 0.4, 2.0, 6, (t) => {
    const front = Math.min(1, 0.82 + t * 1.2);
    const rear = t > 0.45 ? 1 - 0.42 * ((t - 0.45) / 0.55) : 1;
    return { w: front * rear, h: t > 0.45 ? 1 - 0.35 * ((t - 0.45) / 0.55) : 1, dy: 0 };
  });
  const pods = new THREE.Mesh(podGeo, bodyMat);
  pods.position.set(0, 0.38, 0.2);
  car.add(pods);

  // Engine cover + sirip hiu dari airbox ke sayap belakang
  const finGeo = taperBox(0.06, 0.42, 1.7, 4, (t) => ({ w: 1, h: 0.35 + 0.65 * t, dy: -0.21 * (1 - t) }));
  const fin = new THREE.Mesh(finGeo, bodyMat);
  fin.position.set(0, 0.86, 1.35);
  const airboxGeo = taperBox(0.36, 0.3, 1.0, 4, (t) => ({ w: 1 - 0.5 * t, h: 1 - 0.6 * t, dy: -0.06 * t }));
  const airbox = new THREE.Mesh(airboxGeo, bodyMat);
  airbox.position.set(0, 0.78, 0.55);
  car.add(fin, airbox);

  // Front & Rear Wings: bilah tipis + endplate
  const fWingGeo = new THREE.BoxGeometry(2.0, 0.06, 0.58);
  const fWing = new THREE.Mesh(fWingGeo, darkMat);
  fWing.position.set(0, 0.2, -2.55);
  const fFlapGeo = new THREE.BoxGeometry(1.7, 0.05, 0.26);
  fFlapGeo.rotateX(-0.35);
  const fFlap = new THREE.Mesh(fFlapGeo, bodyMat);
  fFlap.position.set(0, 0.29, -2.42);
  car.add(fWing, fFlap);

  const rWingGeo = new THREE.BoxGeometry(1.6, 0.07, 0.52);
  const rWing = new THREE.Mesh(rWingGeo, darkMat);
  rWing.position.set(0, 0.96, 2.35);
  const rFlapGeo = new THREE.BoxGeometry(1.6, 0.05, 0.3);
  rFlapGeo.rotateX(-0.4);
  const rFlap = new THREE.Mesh(rFlapGeo, bodyMat);
  rFlap.position.set(0, 1.07, 2.5);
  car.add(rWing, rFlap);

  const fPlateGeo = new THREE.BoxGeometry(0.04, 0.2, 0.62);
  const rPlateGeo = new THREE.BoxGeometry(0.04, 0.5, 0.66);
  for (const sx of [-1, 1]) {
    const fp = new THREE.Mesh(fPlateGeo, darkMat);
    fp.position.set(sx * 1.0, 0.26, -2.55);
    const rp = new THREE.Mesh(rPlateGeo, darkMat);
    rp.position.set(sx * 0.8, 0.86, 2.4);
    car.add(fp, rp);
  }
  disposables.push(finGeo, airboxGeo, fFlapGeo, rFlapGeo, fPlateGeo, rPlateGeo);

  // Halo 3-sisi + Helm Pembalap + Visor + Spion + T-Cam Pod (terlihat real di mode Onboard)
  const helmetMat = new THREE.MeshLambertMaterial({ color: 0xfacc15, flatShading: true });
  const helmetGeo = new THREE.SphereGeometry(0.26, 12, 10);
  const helmet = new THREE.Mesh(helmetGeo, helmetMat);
  helmet.position.set(0, 0.82, -0.05);
  car.add(helmet);

  const visorGeo = new THREE.BoxGeometry(0.32, 0.12, 0.18);
  const visor = new THREE.Mesh(visorGeo, darkMat);
  visor.position.set(0, 0.84, -0.22);
  car.add(visor);

  const haloTopGeo = new THREE.BoxGeometry(0.72, 0.08, 0.82);
  const haloTop = new THREE.Mesh(haloTopGeo, darkMat);
  haloTop.position.set(0, 0.94, -0.32);
  const haloPillarGeo = new THREE.BoxGeometry(0.08, 0.34, 0.12);
  const haloPillar = new THREE.Mesh(haloPillarGeo, darkMat);
  haloPillar.position.set(0, 0.76, -0.72);
  car.add(haloTop, haloPillar);

  const mirrorGeo = new THREE.BoxGeometry(0.28, 0.14, 0.16);
  const mirrorGlassGeo = new THREE.PlaneGeometry(0.22, 0.1);
  const mirrorGlassMat = new THREE.MeshBasicMaterial({ color: 0xbae6fd });
  const mLeft = new THREE.Mesh(mirrorGeo, bodyMat);
  mLeft.position.set(-0.7, 0.68, -0.82);
  const mRight = new THREE.Mesh(mirrorGeo, bodyMat);
  mRight.position.set(0.7, 0.68, -0.82);
  const gLeft = new THREE.Mesh(mirrorGlassGeo, mirrorGlassMat);
  gLeft.position.set(-0.7, 0.68, -0.73);
  const gRight = new THREE.Mesh(mirrorGlassGeo, mirrorGlassMat);
  gRight.position.set(0.7, 0.68, -0.73);
  car.add(mLeft, mRight, gLeft, gRight);

  const tCamGeo = new THREE.BoxGeometry(0.56, 0.08, 0.14);
  const tCam = new THREE.Mesh(tCamGeo, darkMat);
  tCam.position.set(0, 1.18, 0.35);
  car.add(tCam);
  disposables.push(helmetMat, helmetGeo, visorGeo, haloTopGeo, haloPillarGeo, mirrorGeo, mirrorGlassGeo, mirrorGlassMat, tCamGeo);

  // 4 Wheels (dengan steering pivot depan & velg spoke agar putaran terlihat)
  const wheelGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.38, 10);
  wheelGeo.rotateZ(Math.PI / 2);
  const spokeGeo = new THREE.BoxGeometry(0.4, 0.56, 0.1);
  const frontPivots: THREE.Group[] = [];
  const wheelSpinners: THREE.Group[] = [];
  const wheelsByKey: Record<'fl' | 'fr' | 'rl' | 'rr', THREE.Group> = {} as Record<'fl' | 'fr' | 'rl' | 'rr', THREE.Group>;
  const wheelOffsets: Array<[number, number, number, boolean, 'fl' | 'fr' | 'rl' | 'rr']> = [
    [-0.98, 0.38, -1.65, true, 'fl'],
    [0.98, 0.38, -1.65, true, 'fr'],
    [-1.02, 0.38, 1.62, false, 'rl'],
    [1.02, 0.38, 1.62, false, 'rr'],
  ];
  for (const [wx, wy, wz, isFront, key] of wheelOffsets) {
    const pivot = new THREE.Group();
    pivot.position.set(wx, wy, wz);
    const spinner = new THREE.Group();
    const wheel = new THREE.Mesh(wheelGeo, tyreMat);
    const spoke = new THREE.Mesh(spokeGeo, darkMat);
    spinner.add(wheel, spoke);
    pivot.add(spinner);
    car.add(pivot);
    wheelSpinners.push(spinner);
    wheelsByKey[key] = pivot;
    if (isFront) frontPivots.push(pivot);
  }

  // Lampu belakang F1 merah berkedip saat mobil rusak / butuh masuk pit
  const warnGeo = new THREE.BoxGeometry(0.24, 0.28, 0.16);
  const warnMat = new THREE.MeshBasicMaterial({ color: 0xff2222 });
  const rearWarnLight = new THREE.Mesh(warnGeo, warnMat);
  rearWarnLight.position.set(0, 0.56, 2.58);
  rearWarnLight.visible = false;
  car.add(rearWarnLight);

  disposables.push(shadowGeo, chassisGeo, podGeo, fWingGeo, rWingGeo, wheelGeo, spokeGeo, warnGeo, warnMat);
  car.userData.tyreMat = tyreMat;
  car.userData.frontPivots = frontPivots;
  car.userData.wheelSpinners = wheelSpinners;
  car.userData.wheelsByKey = wheelsByKey;
  car.userData.rearWarnLight = rearWarnLight;
  return car;
}

/**
 * Merakit Safety Car low-poly dengan lightbar oranye.
 */
function createSafetyCar(disposables: Array<{ dispose: () => void }>): THREE.Group {
  const sc = new THREE.Group();
  const bodyMat = new THREE.MeshLambertMaterial({ color: 0xe2e8f0, flatShading: true });
  const barMat = new THREE.MeshBasicMaterial({ color: 0xf97316 });
  const bodyGeo = new THREE.BoxGeometry(1.75, 0.72, 4.1);
  const barGeo = new THREE.BoxGeometry(1.1, 0.18, 0.32);
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  body.position.y = 0.45;
  const bar = new THREE.Mesh(barGeo, barMat);
  bar.position.y = 0.9;
  sc.add(body, bar);
  sc.visible = false;
  disposables.push(bodyMat, barMat, bodyGeo, barGeo);
  return sc;
}

/**
 * Membangun seluruh diorama sirkuit (Monza/Monaco/Silverstone/Spa): lintasan,
 * pit lane, 10 garasi, paddock, grandstand, instanced trees, Safety Car, dan 20 mobil F1.
 */
/**
 * Menyembunyikan bangunan (Mesh / instance) yang menimpa aspal: dicek jarak XZ ke titik trek
 * plus tumpang-tindih tinggi, jadi gantry di atas trek & jalan di bawah jembatan tetap aman.
 */
export function removeStructuresOnTrack(objects: THREE.Object3D[], trackCurve: THREE.CatmullRomCurve3, clearance: number): void {
  const pts = trackCurve.getSpacedPoints(Math.ceil(trackCurve.getLength() / 3));
  const r2 = clearance * clearance;
  const box = new THREE.Box3();
  const blocksTrack = (b: THREE.Box3): boolean => {
    for (const p of pts) {
      // Bangunan setinggi ≥4 m di atas aspal (gantry) atau jauh di bawah (kolong jembatan) tidak menghalangi
      if (b.min.y > p.y + 4 || b.max.y < p.y - 1) continue;
      const dx = Math.max(b.min.x - p.x, 0, p.x - b.max.x);
      const dz = Math.max(b.min.z - p.z, 0, p.z - b.max.z);
      if (dx * dx + dz * dz < r2) return true;
    }
    return false;
  };
  const m = new THREE.Matrix4();
  const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  for (const obj of objects) {
    if (obj instanceof THREE.InstancedMesh) {
      obj.geometry.computeBoundingBox();
      const geoBox = obj.geometry.boundingBox!;
      let changed = false;
      for (let i = 0; i < obj.count; i++) {
        obj.getMatrixAt(i, m);
        if (blocksTrack(box.copy(geoBox).applyMatrix4(m))) {
          obj.setMatrixAt(i, hidden);
          changed = true;
        }
      }
      if (changed) {
        obj.instanceMatrix.needsUpdate = true;
        obj.computeBoundingSphere();
      }
    } else if (obj instanceof THREE.Mesh) {
      obj.updateMatrixWorld(true);
      if (blocksTrack(box.setFromObject(obj))) obj.visible = false;
    }
  }
}

export function buildCircuit(circuitId: CircuitId, treeCount: number): BuiltCircuit {
  const data = CIRCUITS[circuitId];
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  // Hitung faktor skala 1:1 (1 unit Three.js = 1 meter resmi FIA)
  const rawPts = data.mainSpline.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const rawCurve = new THREE.CatmullRomCurve3(rawPts, true, 'catmullrom', 0.45);
  const scale = data.lengthMeters / rawCurve.getLength();

  const mainPts = data.mainSpline.map(
    ([x, y, z]) => new THREE.Vector3(x * scale, y * 2.5, (z - 20) * scale + 20)
  );
  const trackCurve = new THREE.CatmullRomCurve3(mainPts, true, 'catmullrom', 0.45);

  // Hitung bounding box 1:1 untuk kamera overview, harbor water, dan sebaran pohon
  const samplePts = trackCurve.getPoints(360);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const pt of samplePts) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.z < minZ) minZ = pt.z;
    if (pt.z > maxZ) maxZ = pt.z;
  }
  const bounds: CircuitBounds = {
    centerX: (minX + maxX) * 0.5,
    centerZ: (minZ + maxZ) * 0.5,
    span: Math.max(maxX - minX, maxZ - minZ),
    maxX,
  };

  // 1. Ground terrain 1:1 (7km x 7km) + harbor water untuk Monaco
  const groundGeo = new THREE.PlaneGeometry(7000, 7000);
  groundGeo.rotateX(-Math.PI / 2);
  const groundMat = new THREE.MeshLambertMaterial({
    color: data.groundColor ?? 0x3f7d4d,
    flatShading: true,
  });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.position.set(bounds.centerX, -0.6, bounds.centerZ);
  group.add(ground);
  disposables.push(groundGeo, groundMat);

  if (data.harborWater) {
    const waterGeo = new THREE.PlaneGeometry(1800, 2600);
    waterGeo.rotateX(-Math.PI / 2);
    const waterMat = new THREE.MeshLambertMaterial({ color: 0x0284c7, flatShading: true });
    const water = new THREE.Mesh(waterGeo, waterMat);
    water.position.set(bounds.maxX + 980, -0.8, bounds.centerZ);
    group.add(water);
    disposables.push(waterGeo, waterMat);
  }

  // 2. Main Track & Pit Spline (600 segmen + offset vertikal & polygonOffset anti z-fighting/kelap-kelip)
  const repeatY = Math.max(80, Math.round(trackCurve.getLength() / 18));
  const kerbTex = createKerbStripeTexture(data.kerbColor ?? 0xd93829, repeatY * 2);
  kerbTex.anisotropy = 4;
  const kerbGeo = createRibbonGeometry(trackCurve, 600, data.trackWidth + 2.6, 0.01);
  const kerbMat = new THREE.MeshLambertMaterial({
    map: kerbTex,
    flatShading: true,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 2,
  });
  group.add(new THREE.Mesh(kerbGeo, kerbMat));
  disposables.push(kerbGeo, kerbMat, kerbTex);

  const roadTex = createRoadSpeedTexture(repeatY);
  roadTex.anisotropy = 4;
  const asphaltGeo = createRibbonGeometry(trackCurve, 600, data.trackWidth, 0.09);
  const asphaltMat = new THREE.MeshLambertMaterial({
    map: roadTex,
    flatShading: true,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  group.add(new THREE.Mesh(asphaltGeo, asphaltMat));
  disposables.push(asphaltGeo, asphaltMat, roadTex);

  const racingLineGeo = createRibbonGeometry(trackCurve, 600, 0.45, 0.14);
  const racingLineMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.32,
    side: THREE.DoubleSide,
  });
  group.add(new THREE.Mesh(racingLineGeo, racingLineMat));
  disposables.push(racingLineGeo, racingLineMat);

  // Pit lane (~320m panjang realistis di sisi garis start)
  const pitScale = Math.min(scale, 3.2);
  const pitPts = data.pitSpline.map(
    ([x, y, z]) => new THREE.Vector3(x * pitScale, y * 2.5, (z - 20) * 1.3 + 20)
  );
  // Ujung masuk & keluar menyatu di lajur sisi pit, sejajar trek (arah mobil tidak berubah saat pindah jalur)
  const pitLaneZ = 20 + data.trackWidth * 0.5 - 3;
  const pitStart = pitPts[0].setZ(pitLaneZ);
  const pitEnd = pitPts[pitPts.length - 1].setZ(pitLaneZ);
  pitPts.unshift(pitStart.clone().setX(pitStart.x - 40));
  pitPts.push(pitEnd.clone().setX(pitEnd.x + 40));
  const pitCurve = new THREE.CatmullRomCurve3(pitPts, false);
  const pitGeo = createRibbonGeometry(pitCurve, 60, data.pitWidth, 0.085);
  const pitMesh = new THREE.Mesh(pitGeo, asphaltMat);
  group.add(pitMesh);
  disposables.push(pitGeo);

  // 3. Start/Finish Gantry + 5 FIA Lights
  const gantryMat = new THREE.MeshLambertMaterial({ color: 0x0f172a, flatShading: true });
  const pillarGeo = new THREE.BoxGeometry(0.9, 7.5, 0.9);
  const beamGeo = new THREE.BoxGeometry(1.2, 1.4, data.trackWidth + 4);
  const gantry = new THREE.Group();
  const pLeft = new THREE.Mesh(pillarGeo, gantryMat);
  pLeft.position.set(0, 3.75, -data.trackWidth * 0.5 - 1.4);
  const pRight = new THREE.Mesh(pillarGeo, gantryMat);
  pRight.position.set(0, 3.75, data.trackWidth * 0.5 + 1.4);
  const beam = new THREE.Mesh(beamGeo, gantryMat);
  beam.position.set(0, 7.2, 0);
  gantry.add(pLeft, pRight, beam);

  const lightGeo = new THREE.SphereGeometry(0.32, 8, 8);
  const lightMat = new THREE.MeshBasicMaterial({ color: 0x10b981 });
  for (let i = -2; i <= 2; i++) {
    const light = new THREE.Mesh(lightGeo, lightMat);
    light.position.set(-0.65, 7.2, i * 1.15);
    gantry.add(light);
  }
  gantry.position.set(8, 0, 20);
  group.add(gantry);
  disposables.push(gantryMat, pillarGeo, beamGeo, lightGeo, lightMat);

  // Garis Start/Finish kotak-kotak putih-hitam
  const sfMatW = new THREE.MeshBasicMaterial({ color: 0xf8fafc, side: THREE.DoubleSide });
  const sfMatB = new THREE.MeshBasicMaterial({ color: 0x0f172a, side: THREE.DoubleSide });
  const sqGeo = new THREE.PlaneGeometry(1.1, data.trackWidth / 8);
  sqGeo.rotateX(-Math.PI / 2);
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 8; col++) {
      const sq = new THREE.Mesh(sqGeo, (row + col) % 2 === 0 ? sfMatW : sfMatB);
      sq.position.set(7.4 + row * 1.1, 0.26, 20 - data.trackWidth * 0.5 + (col + 0.5) * (data.trackWidth / 8));
      group.add(sq);
    }
  }
  disposables.push(sfMatW, sfMatB, sqGeo);

  // 20 Kotak Grid Start F1 (bentuk U putih, sejajar 1:1 dengan posisi start mobil)
  const gridUp = new THREE.Vector3(0, 1, 0);
  const gridSpacingT = 16 / data.lengthMeters;
  const gridFrontGeo = new THREE.PlaneGeometry(2.4, 0.28);
  gridFrontGeo.rotateX(-Math.PI / 2);
  const gridSideGeo = new THREE.PlaneGeometry(0.22, 2.8);
  gridSideGeo.rotateX(-Math.PI / 2);
  const gridMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc, side: THREE.DoubleSide });
  const gridFronts = new THREE.InstancedMesh(gridFrontGeo, gridMat, 20);
  const gridSides = new THREE.InstancedMesh(gridSideGeo, gridMat, 40);
  const gDummy = new THREE.Object3D();

  for (let gi = 0; gi < 20; gi++) {
    const gt = (0.996 - gi * gridSpacingT + 1) % 1;
    const pt = trackCurve.getPointAt(gt);
    const tangent = trackCurve.getTangentAt(gt).normalize();
    const right = new THREE.Vector3().crossVectors(tangent, gridUp).normalize();
    const lane = (gi % 2 === 0 ? -1 : 1) * 4.2;
    const py = Math.max(0.2, pt.y) + 0.045;
    const cx = pt.x + right.x * lane;
    const cz = pt.z + right.z * lane;

    // Garis depan kotak grid (tepat di depan hidung mobil)
    gDummy.position.set(cx + tangent.x * 2.75, py, cz + tangent.z * 2.75);
    gDummy.lookAt(cx + tangent.x * 10, py, cz + tangent.z * 10);
    gDummy.updateMatrix();
    gridFronts.setMatrixAt(gi, gDummy.matrix);

    // 2 garis samping kotak grid
    for (let s = 0; s < 2; s++) {
      const sideSign = s === 0 ? -1 : 1;
      const sx = cx + tangent.x * 1.4 + right.x * sideSign * 1.15;
      const sz = cz + tangent.z * 1.4 + right.z * sideSign * 1.15;
      gDummy.position.set(sx, py, sz);
      gDummy.lookAt(sx + tangent.x * 10, py, sz + tangent.z * 10);
      gDummy.updateMatrix();
      gridSides.setMatrixAt(gi * 2 + s, gDummy.matrix);
    }
  }
  gridFronts.instanceMatrix.needsUpdate = true;
  gridSides.instanceMatrix.needsUpdate = true;
  group.add(gridFronts, gridSides);
  disposables.push(gridFrontGeo, gridSideGeo, gridMat);

  const firstStructureIdx = group.children.length;
  // 4. 10 Team Garages (atap berwarna per tim) + Pit Wall
  const garageBodyGeo = new THREE.BoxGeometry(8.5, 3.8, 7.2);
  const garageRoofGeo = new THREE.BoxGeometry(9.0, 0.5, 7.6);
  const garageWallMat = new THREE.MeshLambertMaterial({ color: 0xe2e8f0, flatShading: true });
  disposables.push(garageBodyGeo, garageRoofGeo, garageWallMat);

  F1_TEAMS.forEach((team, idx) => {
    const xPos = -48 + idx * 9.8;
    const body = new THREE.Mesh(garageBodyGeo, garageWallMat);
    body.position.set(xPos, 1.9, 43.5);
    const roofMat = new THREE.MeshLambertMaterial({ color: team.roofColor, flatShading: true });
    const roof = new THREE.Mesh(garageRoofGeo, roofMat);
    roof.position.set(xPos, 4.05, 43.5);
    group.add(body, roof);
    disposables.push(roofMat);
  });

  // Pit wall
  const pitWallGeo = new THREE.BoxGeometry(96, 1.1, 0.8);
  const pitWallMat = new THREE.MeshLambertMaterial({ color: 0x1e293b, flatShading: true });
  const pitWall = new THREE.Mesh(pitWallGeo, pitWallMat);
  // Di antara tepi trek & pit lane (dulu di atas aspal trek)
  pitWall.position.set(-4, 0.55, 20 + data.trackWidth * 0.5 + 0.4);
  group.add(pitWall);
  disposables.push(pitWallGeo, pitWallMat);

  // 5. Paddock Hospitality (Motorhomes, Tents, Umbrellas)
  const tentGeo = new THREE.ConeGeometry(2.8, 2.2, 6);
  const tentColors = [0xef4444, 0x3b82f6, 0xf8fafc, 0x10b981];
  for (let i = 0; i < 8; i++) {
    const tMat = new THREE.MeshLambertMaterial({
      color: tentColors[i % tentColors.length],
      flatShading: true,
    });
    const tent = new THREE.Mesh(tentGeo, tMat);
    tent.position.set(-42 + i * 11, 1.6, 52 + (i % 2) * 6);
    group.add(tent);
    disposables.push(tMat);
  }
  disposables.push(tentGeo);

  // 6. Main Grandstand (seberang pit lane)
  const standGeo = new THREE.BoxGeometry(78, 6.5, 11);
  const standMat = new THREE.MeshLambertMaterial({ color: 0x334155, flatShading: true });
  const stand = new THREE.Mesh(standGeo, standMat);
  stand.position.set(-12, 3.25, 4.5);
  group.add(stand);
  disposables.push(standGeo, standMat);

  // 6a. Detail Bangunan Pit, Paddock, Bangunan Lintasan, & Jembatan Overpass
  buildPitAndPaddockDetails(group, disposables);
  buildTracksideStructures(group, trackCurve, data, bounds, disposables);
  // Sirkuit bersilang (Suzuka angka 8) membuat bangunan yang aman dari satu segmen jatuh di segmen lain
  // Pit wall sengaja menempel di tepi trek, jangan ikut disembunyikan
  removeStructuresOnTrack(group.children.slice(firstStructureIdx).filter((o) => o !== pitWall), trackCurve, data.trackWidth * 0.5 + 1);
  buildTrackBridges(group, trackCurve, data, disposables);

  // 7. Instanced Trees (1 draw call, sebaran 1:1 di sekitar sirkuit bebas overlap)
  const treeSamplePts = [...samplePts, ...pitCurve.getPoints(40)];
  const minClearanceSq = 24 * 24;
  const isClearOfTrack = (px: number, pz: number): boolean => {
    if (px > -90 && px < 90 && pz > -5 && pz < 80) return false;
    for (const pt of treeSamplePts) {
      const dx = px - pt.x;
      const dz = pz - pt.z;
      if (dx * dx + dz * dz < minClearanceSq) return false;
    }
    return true;
  };

  const treeGeo = new THREE.ConeGeometry(4.2, 13.0, 5);
  const treeMat = new THREE.MeshLambertMaterial({ color: 0x1f5c35, flatShading: true });
  const trees = new THREE.InstancedMesh(treeGeo, treeMat, treeCount);
  const dummy = new THREE.Object3D();
  const baseRadius = bounds.span * 0.56;
  for (let i = 0; i < treeCount; i++) {
    const angle = (i / treeCount) * Math.PI * 2;
    let radius = baseRadius + (i % 7) * 55;
    let tx = bounds.centerX + Math.cos(angle) * radius;
    let tz = bounds.centerZ + Math.sin(angle) * (radius * 0.8);
    while (!isClearOfTrack(tx, tz) && radius < baseRadius + 900) {
      radius += 35;
      tx = bounds.centerX + Math.cos(angle) * radius;
      tz = bounds.centerZ + Math.sin(angle) * (radius * 0.8);
    }
    dummy.position.set(tx, 6.2, tz);
    dummy.scale.setScalar(0.8 + (i % 4) * 0.25);
    dummy.updateMatrix();
    trees.setMatrixAt(i, dummy.matrix);
  }
  trees.instanceMatrix.needsUpdate = true;
  group.add(trees);
  disposables.push(treeGeo, treeMat);

  // 8. 20 Mobil F1
  const wheelMats: THREE.MeshLambertMaterial[] = [];
  const cars: CarUnit[] = [];
  const tyreKeys = Object.keys(TYRE_COLORS) as Array<keyof typeof TYRE_COLORS>;
  for (let i = 0; i < 20; i++) {
    const teamIdx = Math.floor(i / 2);
    const driverSlot = i % 2;
    const team = F1_TEAMS[teamIdx];
    const tyreColor = TYRE_COLORS[tyreKeys[i % 3]];
    const carMesh = createLowPolyF1Car(liveryFor(i, team.color, team.roofColor), i + 1, tyreColor, disposables);
    wheelMats.push(carMesh.userData.tyreMat as THREE.MeshLambertMaterial);
    group.add(carMesh);

    cars.push({
      id: i + 1,
      teamIndex: teamIdx,
      driverCode: team.drivers[driverSlot],
      mesh: carMesh,
      t: (0.98 - i * 0.012 + 1) % 1,
      speed: 0.022 + (i % 5) * 0.0008,
      laneOffset: (i % 2 === 0 ? -1 : 1) * 2.1,
    });
  }

  const safetyCar = createSafetyCar(disposables);
  group.add(safetyCar);

  const setCarTyreColor = (carId: number, tyreColor: number) => {
    const mat = wheelMats[carId - 1];
    if (mat) mat.color.setHex(tyreColor);
  };

  return { group, trackCurve, pitCurve, cars, safetyCar, asphaltMat, bounds, setCarTyreColor, disposables };
}
