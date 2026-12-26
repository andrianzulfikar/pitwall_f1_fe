import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { F1_TEAMS } from '../core/config';
import { CircuitConfig } from './circuits';
import { addMesh, Baker, canvasTexture, Disposables, Point, Quads, UvRect } from './geometry';
import { PIT_BAY_SPACING_M, PitLayout } from './PitBays';
import { FENCE_MIN_ELEVATION_M } from './RaceSimulation';
import { BARRIER_OFFSET_M, BARRIER_SPACING_M, GROUND_Y, inStand, isClear, PADDOCK_DEPTH_M, PointGrid, Sample, sampleCurve, Site, StandPlan, terrainY } from './trackLayout';

/** Panjang gedung & teluk tiap tim (m); sisanya celah antar tim untuk melipir masuk/keluar. */
const BAY_LENGTH_M = 12;
/** Setengah lebar teluk servis (mobil + kru) dan kedalaman garasi di belakangnya (m). */
const BAY_HALF_DEPTH_M = 4.2;
const GARAGE_DEPTH_M = 6;
const CANOPY_HEIGHT_M = 5;
/** Gedung pit panjang di belakang garasi (m). */
const BUILDING_HEIGHT_M = 11.5;
const BUILDING_DEPTH_M = 7;
/** Ruang bebas di bawah gantry dari permukaan trek (m). */
const GANTRY_CLEAR_M = 6;
/** Gantry sponsor hanya di jalan yang lurus (kelengkungan 1/m) sejauh ini (m) di depan dan di belakangnya. */
const GANTRY_STRAIGHT_M = 30;
const GANTRY_MAX_K = 1 / 350;

export function grandPrixName(data: CircuitConfig): string {
  return `${data.name.split(' 1:1')[0].toUpperCase()} GRAND PRIX`;
}

const SIGN_SIZE = 1024;
const signRect = (x: number, y: number, w: number, h: number): UvRect => [x / SIGN_SIZE, 1 - (y + h) / SIGN_SIZE, (x + w) / SIGN_SIZE, 1 - y / SIGN_SIZE];
const teamRect = (i: number): UvRect => signRect((i % 2) * 512, Math.floor(i / 2) * 64, 512, 64);
const GP_RECT = signRect(0, 320, 1024, 96);
const TV_RECT = signRect(0, 416, 512, 288);

/** Satu atlas untuk semua papan teks: nama tim, nama GP, dan layar TV. */
function signTexture(gpName: string): THREE.CanvasTexture {
  return canvasTexture(SIGN_SIZE, SIGN_SIZE, (ctx) => {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    F1_TEAMS.forEach((team, i) => {
      const x = (i % 2) * 512;
      const y = Math.floor(i / 2) * 64;
      ctx.fillStyle = '#0b1120';
      ctx.fillRect(x, y, 512, 64);
      ctx.fillStyle = `#${team.color.toString(16).padStart(6, '0')}`;
      ctx.fillRect(x, y + 54, 512, 10);
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 38px system-ui, sans-serif';
      ctx.fillText(team.name.toUpperCase(), x + 256, y + 28, 490);
    });
    ctx.fillStyle = '#10131b';
    ctx.fillRect(0, 320, 1024, 96);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'italic 900 64px system-ui, sans-serif';
    ctx.fillText(gpName, 512, 370, 980);
    const g = ctx.createLinearGradient(0, 416, 512, 704);
    g.addColorStop(0, '#0d3b8c');
    g.addColorStop(1, '#0ea5a0');
    ctx.fillStyle = g;
    ctx.fillRect(0, 416, 512, 288);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'italic 900 90px system-ui, sans-serif';
    ctx.fillText('LIVE', 256, 530);
    ctx.font = 'bold 36px system-ui, sans-serif';
    ctx.fillText(gpName, 256, 620, 480);
  });
}

/** Isi ruangan yang lampunya menyala: garasi (tiga perempat bawah) dan jendela hospitality (seperempat atas). */
function interiorTexture(): THREE.CanvasTexture {
  return canvasTexture(256, 256, (ctx) => {
    const warm = (y0: number, y1: number, top: string, bottom: string) => {
      const g = ctx.createLinearGradient(0, y0, 0, y1);
      g.addColorStop(0, top);
      g.addColorStop(1, bottom);
      ctx.fillStyle = g;
      ctx.fillRect(0, y0, 256, y1 - y0);
    };
    warm(0, 62, '#f3dfbb', '#b99a72');
    ctx.fillStyle = 'rgba(60,28,8,0.75)';
    for (const [x, h] of [[30, 26], [52, 30], [120, 24], [186, 31], [206, 27]]) ctx.fillRect(x, 62 - h, 11, h);
    for (const x of [0, 84, 168, 252]) ctx.fillRect(x, 0, 4, 62);
    warm(64, 256, '#f0dfc0', '#7d6a55');
    ctx.fillStyle = '#fff6dc';
    for (const x of [22, 100, 178]) ctx.fillRect(x, 74, 56, 7);
    // Rak ban, lemari alat, dan layar
    ctx.fillStyle = 'rgba(38,22,12,0.85)';
    for (const x of [8, 34, 60]) for (const y of [150, 184, 218]) ctx.fillRect(x, y, 22, 30);
    ctx.fillRect(176, 176, 70, 80);
    ctx.fillStyle = '#7fd0ff';
    for (const x of [104, 138]) ctx.fillRect(x, 118, 28, 18);
  });
}

/** Papan menghadap -z (ke jalan pit / trek dari sisi pit). */
function signFacingPit(quads: Quads, x: number, y: number, z: number, w: number, h: number, rect: UvRect): void {
  quads.rect([x + w / 2, y - h / 2, z], [x - w / 2, y - h / 2, z], [x - w / 2, y + h / 2, z], [x + w / 2, y + h / 2, z], rect);
}

/**
 * Gedung pit per tim di kanan jalan pit: teluk servis beratap (tanpa tiang di sisi jalan, supaya mobil bisa melipir
 * masuk & keluar), garasi di belakangnya, garis teluk warna tim, dan papan nama tim.
 */
function buildTeamPitBuildings(solid: Baker, signs: Quads, interiors: Quads, layout: PitLayout, pitWidth: number, pitY: number): void {
  const count = F1_TEAMS.length;
  const bayZ = layout.laneZ + layout.bayOffsetM;
  const frontZ = bayZ - BAY_HALF_DEPTH_M;
  const garageZ = bayZ + BAY_HALF_DEPTH_M + GARAGE_DEPTH_M / 2;
  const laneEdgeZ = layout.laneZ + pitWidth / 2;

  // Pelataran beton dari tepi jalan pit sampai garasi, sedikit di bawah aspal jalan pit
  const apronDepth = garageZ + GARAGE_DEPTH_M / 2 - laneEdgeZ + 0.5;
  solid.box(count * PIT_BAY_SPACING_M + 10, 0.9, apronDepth, 0x7b8494, layout.centerX, pitY - 0.45 - 0.01, laneEdgeZ - 0.5 + apronDepth / 2);

  // Pelataran teluk sisi pit wall, rata dengan jalan pit
  const wallBayZ = layout.laneZ + Math.min(...layout.bays.map((b) => b.offsetM));
  solid.box(count * PIT_BAY_SPACING_M + 10, 0.9, laneEdgeZ - pitWidth - wallBayZ + 3.4 + 0.5, 0x7b8494, layout.centerX, pitY - 0.45 - 0.01, (laneEdgeZ - pitWidth + 0.5 + wallBayZ - 3.4) / 2);

  F1_TEAMS.forEach((team, i) => {
    const x = layout.teamX[i];
    solid.box(BAY_LENGTH_M, CANOPY_HEIGHT_M, GARAGE_DEPTH_M, 0xe2e8f0, x, CANOPY_HEIGHT_M / 2, garageZ);
    solid.box(BAY_LENGTH_M - 3, 3.4, 0.2, 0x0f172a, x, 1.9, garageZ - GARAGE_DEPTH_M / 2);
    signFacingPit(interiors, x, 1.9, garageZ - GARAGE_DEPTH_M / 2 - 0.12, BAY_LENGTH_M - 3.4, 3.2, [0, 0, 1, 0.75]);
    solid.box(BAY_LENGTH_M, 0.4, BAY_HALF_DEPTH_M * 2 + GARAGE_DEPTH_M, team.roofColor, x, CANOPY_HEIGHT_M + 0.2, bayZ + GARAGE_DEPTH_M / 2);
    solid.box(BAY_LENGTH_M, 0.06, 0.35, team.color, x, pitY + 0.03, frontZ);
    solid.box(BAY_LENGTH_M, 0.06, 0.35, team.color, x, pitY + 0.03, wallBayZ + 3.4);
    signFacingPit(signs, x, CANOPY_HEIGHT_M + 0.55, frontZ - 0.05, BAY_LENGTH_M, 1.5, teamRect(i));
  });
}

/** Gedung pit panjang, menara race control, motorhome, truk, medical center, podium. */
function buildPaddock(solid: Baker, signs: Quads, interiors: Quads, layout: PitLayout, depthM: number): void {
  const lastBayX = layout.bays[layout.bays.length - 1].x;
  const towerX = lastBayX + 18;
  const length = F1_TEAMS.length * PIT_BAY_SPACING_M + 4;
  const frontZ = layout.laneZ + layout.bayOffsetM + BAY_HALF_DEPTH_M + GARAGE_DEPTH_M;
  const midZ = frontZ + BUILDING_DEPTH_M / 2;
  const cx = layout.centerX;
  solid.box(length, BUILDING_HEIGHT_M, BUILDING_DEPTH_M, 0xdde3ec, cx, BUILDING_HEIGHT_M / 2, midZ);
  // Pita kaca gelap + sirip pemisah, atap tipis menjorok
  solid.box(length - 2, 2.6, 0.3, 0x1d2a44, cx, 7.3, frontZ - 0.1);
  solid.box(length - 2, 2.6, 0.3, 0x1d2a44, cx, 7.3, frontZ + BUILDING_DEPTH_M + 0.1);
  for (let x = -length / 2 + 6; x < length / 2; x += 10) solid.box(0.25, 2.6, 0.2, 0x8c97a8, cx + x, 7.3, frontZ - 0.25);
  // Jendela hospitality yang menyala, satu ruang per 10 m
  for (let x = -length / 2 + 1; x + 5 < length / 2; x += 5) signFacingPit(interiors, cx + x + 2.5, 7.3, frontZ - 0.28, 4.6, 2.3, [0, 0.76, 1, 1]);
  solid.box(length + 4, 0.45, BUILDING_DEPTH_M + 4, 0x2a3140, cx, BUILDING_HEIGHT_M + 0.2, midZ - 1.2);
  solid.box(length, 2.5, 0.3, 0x10131b, cx, 10, frontZ - 0.15);
  for (const x of [-length / 3, 0, length / 3]) signFacingPit(signs, cx + x, 10, frontZ - 0.32, 26, 2.4, GP_RECT);

  const towerZ = frontZ - 7;
  solid.box(6.5, 13, 6.5, 0x1e2635, towerX, 6.5, towerZ);
  solid.box(8.2, 3.2, 8.2, 0x4cb6e8, towerX, 13.5, towerZ);
  solid.box(9, 0.4, 9, 0xf1f5f9, towerX, 15.4, towerZ);
  // Sirkuit sempit: hanya gedung pit & menara, tanpa motorhome/truk
  if (depthM < PADDOCK_DEPTH_M * 0.8) return;
  const backZ = frontZ + BUILDING_DEPTH_M;

  F1_TEAMS.forEach((team, i) => {
    const x = -48 + i * 9.8;
    solid.box(7.2, 5.2, 9, team.color, x, 2.6, backZ + 17);
    solid.box(7.4, 0.9, 9.2, 0x1d2a44, x, 3.6, backZ + 17);
    // Truk: trailer, kabin, sasis gelap
    solid.box(3, 2.9, 9.5, team.color, x, 2.55, backZ + 33.5);
    solid.box(2.9, 2.5, 2.4, 0xe2e8f0, x, 2.1, backZ + 27.2);
    solid.box(2.7, 0.9, 12.6, 0x14181f, x, 0.65, backZ + 32);
    solid.add(new THREE.ConeGeometry(2.8, 2.2, 6), [0xef4444, 0x3b82f6, 0xf8fafc, 0x10b981][i % 4], x + 4, 1.6, backZ + 9.5);
  });
  solid.box(150, 0.6, depthM - 4, 0x6b7280, cx, -0.2, backZ + depthM / 2 - 2);

  // Medical center + helipad, podium
  solid.box(12, 4.2, 9, 0xf1f5f9, towerX, 2.1, backZ + 2);
  solid.box(4.5, 0.3, 1.2, 0xef4444, towerX, 4.3, backZ + 2);
  solid.box(1.2, 0.3, 4.5, 0xef4444, towerX, 4.3, backZ + 2);
  solid.add(new THREE.CylinderGeometry(7, 7, 0.25, 16), 0x1e2635, towerX, 0.15, backZ + 16);
  solid.box(8, 2.2, 4, 0xeab308, towerX + 14, 1.1, towerZ);
}

/** Gantry start/finish: nama GP + 5 panel lampu menghadap mobil yang datang (-x). */
function buildStartGantry(
  group: THREE.Group,
  solid: Baker,
  signs: Quads,
  data: CircuitConfig,
  start: THREE.Vector3,
  disposables: Disposables
): void {
  // Ruas start sejajar sumbu x, arah +x
  const { x: startX, z } = start;
  const trackY = Math.max(0.2, start.y);
  // Tiang di belakang papan: di lintasan lurus tidak ada yang berdiri di antara trek & pagar
  const half = data.trackWidth / 2 + BARRIER_OFFSET_M + 0.6;
  const span = half * 2;
  const beamY = trackY + GANTRY_CLEAR_M + 0.9;
  for (const side of [-1, 1]) {
    solid.box(0.8, beamY + 3, 0.8, 0x1a1f2b, startX, (beamY + 3) / 2, z + side * half);
  }
  solid.box(1, 1.8, span + 1, 0x10131b, startX, beamY, z);
  const x = startX - 0.52;
  const w = 7.5;
  signs.rect([x, beamY - 0.7, z - w], [x, beamY - 0.7, z + w], [x, beamY + 0.7, z + w], [x, beamY + 0.7, z - w], GP_RECT);

  const lamps: THREE.BufferGeometry[] = [];
  const panelY = beamY + 2;
  solid.box(0.4, 0.2, 9, 0x2a3140, startX, panelY - 1, z);
  for (let i = -2; i <= 2; i++) {
    solid.box(0.6, 1.9, 1.35, 0x08090d, startX, panelY, z + i * 1.6);
    for (const dy of [-0.42, 0.42]) {
      const lamp = new THREE.CircleGeometry(0.34, 12);
      lamp.rotateY(-Math.PI / 2);
      lamp.translate(startX - 0.32, panelY + dy, z + i * 1.6);
      lamps.push(lamp);
    }
  }
  const lampGeo = mergeGeometries(lamps);
  for (const lamp of lamps) lamp.dispose();
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xff2a1f });
  addMesh(group, lampGeo, lampMat, disposables);
  group.userData.startLightMat = lampMat;
}

export interface Banner {
  corners: [Point, Point, Point, Point];
  sponsor: number;
}

/**
 * Tempat gantry sponsor: titik lurus terdekat dari posisi yang diinginkan. Di tikungan baloknya melintang miring dan
 * menyapu seluruh layar sebagai garis hitam.
 */
export function gantrySpots(samples: Sample[], fits: (p: Sample) => boolean): Sample[] {
  const n = samples.length;
  const at = (i: number) => samples[((i % n) + n) % n];
  const near = Math.ceil(GANTRY_STRAIGHT_M / BARRIER_SPACING_M);
  const straight = (i: number) => {
    for (let k = -near; k <= near; k++) if (Math.abs(at(i + k).k) > GANTRY_MAX_K) return false;
    return true;
  };
  const reach = Math.floor(n * 0.06);
  return [0.12, 0.25, 0.4, 0.55, 0.72, 0.88].flatMap((t) => {
    const from = Math.floor(t * n);
    for (let step = 0; step <= reach; step++) {
      for (const i of step === 0 ? [from] : [from + step, from - step]) if (straight(i) && fits(at(i))) return [at(i)];
    }
    return [];
  });
}

/** Gantry sponsor, pos marshal, dan layar TV — semuanya di belakang pagar. */
function buildTrackside(
  solid: Baker,
  gantries: Baker,
  signs: Quads,
  site: Site,
  stands: StandPlan[]
): Banner[] {
  const { samples, halfWidth: hw } = site;
  const n = samples.length;
  const banners: Banner[] = [];
  const beside = (p: Sample, off: number): [number, number] => [p.x + p.rx * off, p.z + p.rz * off];
  const yawOf = (p: Sample): number => Math.atan2(p.tx, p.tz);
  const free = (p: Sample, off: number, margin: number): boolean => {
    const [x, z] = beside(p, off);
    return p.h < FENCE_MIN_ELEVATION_M && isClear(site, x, z, margin) && !inStand(stands, x, z, 2);
  };

  const off = hw + BARRIER_OFFSET_M + 0.6;
  gantrySpots(samples, (p) => free(p, -off, 8.5) && free(p, off, 8.5)).forEach((p, i) => {
    const top = p.y + GANTRY_CLEAR_M + 1.8;
    for (const side of [-1, 1]) {
      const [x, z] = beside(p, side * off);
      gantries.box(0.6, top - GROUND_Y, 0.6, 0x1a1f2b, x, (top + GROUND_Y) / 2, z, yawOf(p));
    }
    gantries.box(off * 2, 1.8, 0.6, 0x475569, p.x, top - 0.9, p.z, yawOf(p));
    // Tiga panel iklan menghadap mobil yang datang
    const y0 = top - 1.75;
    for (let k = -1; k <= 1; k++) {
      const at = (o: number, y: number): Point => [p.x + p.rx * o - p.tx * 0.32, y, p.z + p.rz * o - p.tz * 0.32];
      banners.push({ corners: [at(k * 8 - 3.8, y0), at(k * 8 + 3.8, y0), at(k * 8 + 3.8, y0 + 1.6), at(k * 8 - 3.8, y0 + 1.6)], sponsor: i * 3 + k + 1 });
    }
  });

  for (let i = 0; i < 16; i++) {
    const p = samples[Math.floor(((i + 0.5) / 16) * n)];
    const off = -(hw + BARRIER_OFFSET_M + 2.5);
    if (!free(p, off, 10)) continue;
    const [x, z] = beside(p, off);
    const y = terrainY(hw, p.y, -off, p.h);
    solid.box(2.6, 2.4, 2.6, 0xf97316, x, y + 1.2, z, yawOf(p));
    solid.box(3, 0.25, 3, 0xf8fafc, x, y + 2.5, z, yawOf(p));
  }

  for (let i = 0; i < 6; i++) {
    const p = samples[Math.floor(((i + 0.1) / 6) * n)];
    const off = -(hw + BARRIER_OFFSET_M + 6);
    if (!free(p, off, 13)) continue;
    const [x, z] = beside(p, off);
    const y = terrainY(hw, p.y, -off, p.h);
    solid.box(0.8, 4.5, 0.8, 0x1a1f2b, x, y + 2.25, z);
    solid.box(0.6, 5.9, 10.4, 0x10131b, x, y + 7.2, z, yawOf(p));
    // Layar menghadap trek (ke kanan dari sisi kiri)
    const at = (along: number, dy: number): Point => [x + p.rx * 0.35 + p.tx * along, y + 7.2 + dy, z + p.rz * 0.35 + p.tz * along];
    signs.rect(at(-5, -2.75), at(5, -2.75), at(5, 2.75), at(-5, 2.75), TV_RECT);
  }
  return banners;
}

/**
 * Semua bangunan sirkuit: garasi tim, paddock, gantry, dan perlengkapan tepi lintasan.
 * Mengembalikan panel iklan gantry untuk digambar bersama papan pagar.
 */
export function buildBuildings(
  group: THREE.Group,
  data: CircuitConfig,
  site: Site,
  stands: StandPlan[],
  pitLayout: PitLayout,
  pitY: number,
  start: THREE.Vector3,
  disposables: Disposables
): Banner[] {
  const solid = new Baker();
  const signs = new Quads();
  const interiors = new Quads();
  buildTeamPitBuildings(solid, signs, interiors, pitLayout, data.pitWidth, pitY);
  buildPaddock(solid, signs, interiors, pitLayout, data.paddockDepthM ?? PADDOCK_DEPTH_M);
  // Pit wall di antara tepi trek & jalan pit
  const wallH = Math.max(0.2, start.y) + 1.1;
  solid.box(F1_TEAMS.length * PIT_BAY_SPACING_M, wallH, 0.8, 0x2b3446, pitLayout.centerX, wallH / 2, 20 + data.trackWidth * 0.5 + 0.4);
  buildStartGantry(group, solid, signs, data, start, disposables);
  const gantries = new Baker();
  const banners = buildTrackside(solid, gantries, signs, site, stands);
  solid.build(group, disposables);
  gantries.build(group, disposables, false);

  const map = signTexture(grandPrixName(data));
  disposables.push(map);
  addMesh(group, signs.build(), new THREE.MeshBasicMaterial({ map }), disposables);
  const glow = interiorTexture();
  disposables.push(glow);
  const glowMat = new THREE.MeshLambertMaterial({ color: 0x20180f, emissive: 0xffffff, emissiveMap: glow, emissiveIntensity: 0.95 });
  glowMat.userData.nightGlow = 2.2;
  addMesh(group, interiors.build(), glowMat, disposables);
  return banners;
}

/** Ruas setinggi ini (m) ditopang pilar; di atas ruas lain diberi gelagar beton. */
const PIER_MIN_M = 4.2;
const PIER_STEP_M = 12;
const DECK_DEPTH_M = 1;
const CONCRETE = 0x94a3b8;

/**
 * Membangun tiang penyangga beton, gelagar dek & pagar pengaman untuk segmen trek
 * yang melintas di atas jalur lain (jembatan / overpass, mis. Suzuka Figure-8).
 */
export function buildTrackBridges(
  group: THREE.Group,
  trackCurve: THREE.CatmullRomCurve3,
  data: CircuitConfig,
  disposables: Array<{ dispose: () => void }>
): void {
  // Sirkuit perbukitan: tanah yang menopang, bukan jembatan
  if (data.hills) return;
  const half = data.trackWidth * 0.5 + 1.4;
  // Pagar dibangun walau tidak ada ruas setinggi pilar
  const fenceGeo = buildBridgeFenceGeometry(trackCurve, half);
  const fenceMat = new THREE.MeshLambertMaterial({ color: 0xe2e8f0, flatShading: true, side: THREE.DoubleSide });
  group.add(new THREE.Mesh(fenceGeo, fenceMat));
  disposables.push(fenceGeo, fenceMat);

  const dense = sampleCurve(trackCurve, 4, true);
  const grid = new PointGrid(dense);
  /** Ada ruas lain jauh di bawah titik ini. */
  const over = (p: Sample, x: number, z: number, r: number) => grid.near(x, z, r, (o) => o.y < p.y - 3);
  const deck = new Quads();
  const piers = new Baker();
  const step = Math.round(PIER_STEP_M / 4);
  dense.forEach((a, i) => {
    if (a.y < PIER_MIN_M) return;
    const b = dense[(i + 1) % dense.length];
    if (over(a, a.x, a.z, data.trackWidth + 6)) {
      const at = (p: Sample, side: number, y: number): Point => [p.x + p.rx * half * side, p.y + y, p.z + p.rz * half * side];
      for (const side of [-1, 1]) deck.add(at(a, side, -DECK_DEPTH_M), at(b, side, -DECK_DEPTH_M), at(b, side, 0), at(a, side, 0), CONCRETE);
      deck.add(at(a, -1, -DECK_DEPTH_M), at(a, 1, -DECK_DEPTH_M), at(b, 1, -DECK_DEPTH_M), at(b, -1, -DECK_DEPTH_M), 0x6b7687);
    }
    if (i % step !== 0) return;
    for (const side of [-1, 1]) {
      const x = a.x + a.rx * half * side;
      const z = a.z + a.rz * half * side;
      // Pilar tidak boleh berdiri di ruas yang dilintasi
      const h = a.y - DECK_DEPTH_M * 0.5;
      if (!over(a, x, z, data.trackWidth * 0.65 + 2.8)) piers.box(2.2, h, 2.2, CONCRETE, x, h / 2, z);
    }
  });
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  addMesh(group, deck.build(), mat, disposables).castShadow = true;
  piers.build(group, disposables);
}

const FENCE_HEIGHT_M = 1.1;
/** Jarak sampel pagar (m): cukup rapat agar pagar menerus mengikuti tikungan jembatan. */
const FENCE_SAMPLE_M = 2;

/**
 * Pagar menerus di kedua sisi setiap ruas trek yang setinggi >= FENCE_MIN_ELEVATION_M
 * (ambang yang sama dipakai simulasi untuk menahan mobil). Dulu pagar berupa kotak 6 m tiap ~48 m, banyak celah.
 */
function buildBridgeFenceGeometry(trackCurve: THREE.CatmullRomCurve3, sideOffset: number): THREE.BufferGeometry {
  const up = new THREE.Vector3(0, 1, 0);
  const count = Math.max(60, Math.ceil(trackCurve.getLength() / FENCE_SAMPLE_M));
  const samples: Array<{ pt: THREE.Vector3; right: THREE.Vector3; fenced: boolean }> = [];
  for (let i = 0; i <= count; i++) {
    const t = (i % count) / count;
    const pt = trackCurve.getPointAt(t);
    const right = new THREE.Vector3().crossVectors(trackCurve.getTangentAt(t).normalize(), up).normalize();
    samples.push({ pt, right, fenced: Math.max(0.2, pt.y) >= FENCE_MIN_ELEVATION_M });
  }
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < count; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    if (!a.fenced || !b.fenced) continue;
    for (const sign of [-1, 1]) {
      const base = positions.length / 3;
      for (const s of [a, b]) {
        const x = s.pt.x + s.right.x * sideOffset * sign;
        const z = s.pt.z + s.right.z * sideOffset * sign;
        const deckY = Math.max(0.2, s.pt.y) - 0.02;
        positions.push(x, deckY, z, x, deckY + FENCE_HEIGHT_M, z);
      }
      indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
