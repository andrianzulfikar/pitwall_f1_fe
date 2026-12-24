import * as THREE from 'three';
import { F1_TEAMS } from '../core/config';
import { CircuitBounds, CircuitConfig } from './circuits';
import { PIT_BAY_SPACING_M, PitLayout } from './PitBays';
import { FENCE_MIN_ELEVATION_M } from './RaceSimulation';

/** Panjang gedung & teluk tiap tim (m); sisanya celah antar tim untuk melipir masuk/keluar. */
const BAY_LENGTH_M = 12;
/** Setengah lebar teluk servis (mobil + kru) dan kedalaman garasi di belakangnya (m). */
const BAY_HALF_DEPTH_M = 4.2;
const GARAGE_DEPTH_M = 6;
const CANOPY_HEIGHT_M = 5;

/**
 * Gedung pit per tim di kanan jalan pit: teluk servis beratap (tanpa tiang di sisi jalan, supaya mobil bisa melipir
 * masuk & keluar), garasi di belakangnya, garis teluk warna tim, dan papan nama tim.
 */
export function buildTeamPitBuildings(
  group: THREE.Group,
  layout: PitLayout,
  pitWidth: number,
  disposables: Array<{ dispose: () => void }>
): void {
  const count = F1_TEAMS.length;
  const bayZ = layout.laneZ + layout.bayOffsetM;
  const frontZ = bayZ - BAY_HALF_DEPTH_M;
  const garageZ = bayZ + BAY_HALF_DEPTH_M + GARAGE_DEPTH_M / 2;
  const laneEdgeZ = layout.laneZ + pitWidth / 2;

  // Pelataran beton dari tepi jalan pit sampai garasi, sedikit di bawah aspal jalan pit
  const apronDepth = bayZ + BAY_HALF_DEPTH_M - laneEdgeZ + 0.5;
  const apronGeo = new THREE.PlaneGeometry(count * PIT_BAY_SPACING_M + 10, apronDepth);
  apronGeo.rotateX(-Math.PI / 2);
  const apronMat = new THREE.MeshLambertMaterial({ color: 0x64748b, flatShading: true });
  const apron = new THREE.Mesh(apronGeo, apronMat);
  apron.position.set(layout.centerX, 0.22, laneEdgeZ - 0.5 + apronDepth / 2);
  group.add(apron);
  disposables.push(apronGeo, apronMat);

  const garageGeo = new THREE.BoxGeometry(BAY_LENGTH_M, CANOPY_HEIGHT_M, GARAGE_DEPTH_M);
  const doorGeo = new THREE.BoxGeometry(BAY_LENGTH_M - 3, 3.4, 0.2);
  const roofGeo = new THREE.BoxGeometry(BAY_LENGTH_M, 0.4, BAY_HALF_DEPTH_M * 2 + GARAGE_DEPTH_M);
  const lineGeo = new THREE.BoxGeometry(BAY_LENGTH_M, 0.06, 0.35);
  const wallMat = new THREE.MeshLambertMaterial({ color: 0xe2e8f0, flatShading: true });
  const doorMat = new THREE.MeshLambertMaterial({ color: 0x0f172a, flatShading: true });
  const teamMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
  disposables.push(garageGeo, doorGeo, roofGeo, lineGeo, wallMat, doorMat, teamMat);

  const garages = new THREE.InstancedMesh(garageGeo, wallMat, count);
  const doors = new THREE.InstancedMesh(doorGeo, doorMat, count);
  const roofs = new THREE.InstancedMesh(roofGeo, teamMat, count);
  const lines = new THREE.InstancedMesh(lineGeo, teamMat, count);
  const m = new THREE.Matrix4();
  const color = new THREE.Color();
  const signGeo = new THREE.PlaneGeometry(BAY_LENGTH_M, 1.5);
  // Menghadap jalan pit (-z)
  signGeo.rotateY(Math.PI);
  disposables.push(signGeo);

  F1_TEAMS.forEach((team, i) => {
    const { x } = layout.bays[i];
    garages.setMatrixAt(i, m.makeTranslation(x, CANOPY_HEIGHT_M / 2, garageZ));
    doors.setMatrixAt(i, m.makeTranslation(x, 1.9, garageZ - GARAGE_DEPTH_M / 2));
    roofs.setMatrixAt(i, m.makeTranslation(x, CANOPY_HEIGHT_M + 0.2, bayZ + GARAGE_DEPTH_M / 2));
    roofs.setColorAt(i, color.setHex(team.roofColor));
    lines.setMatrixAt(i, m.makeTranslation(x, 0.24, frontZ));
    lines.setColorAt(i, color.setHex(team.color));

    const signTex = createTeamSignTexture(team.name, team.color);
    const signMat = new THREE.MeshBasicMaterial({ map: signTex });
    const sign = new THREE.Mesh(signGeo, signMat);
    sign.position.set(x, CANOPY_HEIGHT_M + 0.55, frontZ - 0.05);
    group.add(sign);
    disposables.push(signTex, signMat);
  });
  group.add(garages, doors, roofs, lines);
}

function createTeamSignTexture(name: string, teamColor: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0b1120';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = `#${teamColor.toString(16).padStart(6, '0')}`;
  ctx.fillRect(0, 54, c.width, 10);
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 38px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(name.toUpperCase(), c.width / 2, 28);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Menambahkan detail bangunan kompleks Pit & Paddock, di belakang & setelah deretan gedung pit (`lastBayX`):
 * Race Control Tower, Paddock Club VIP, 10 Team Motorhomes, 10 Logistics Trucks,
 * Medical Center + Helipad, dan Podium.
 */
export function buildPitAndPaddockDetails(
  group: THREE.Group,
  lastBayX: number,
  disposables: Array<{ dispose: () => void }>
): void {
  const towerX = lastBayX + 18;
  const glassMat = new THREE.MeshLambertMaterial({ color: 0x38bdf8, flatShading: true });
  const darkMat = new THREE.MeshLambertMaterial({ color: 0x0f172a, flatShading: true });
  const whiteMat = new THREE.MeshLambertMaterial({ color: 0xf1f5f9, flatShading: true });
  const redMat = new THREE.MeshLambertMaterial({ color: 0xef4444, flatShading: true });
  const goldMat = new THREE.MeshLambertMaterial({ color: 0xeab308, flatShading: true });
  disposables.push(glassMat, darkMat, whiteMat, redMat, goldMat);

  // 1. Race Control Tower (dekat garis start & pit wall)
  const towerBaseGeo = new THREE.BoxGeometry(6.5, 13, 6.5);
  const towerDeckGeo = new THREE.BoxGeometry(8.2, 3.2, 8.2);
  const towerBase = new THREE.Mesh(towerBaseGeo, darkMat);
  towerBase.position.set(towerX, 6.5, 48);
  const towerDeck = new THREE.Mesh(towerDeckGeo, glassMat);
  towerDeck.position.set(towerX, 13.5, 48);
  group.add(towerBase, towerDeck);
  disposables.push(towerBaseGeo, towerDeckGeo);

  // 2. Paddock Club VIP Building (2 lantai di belakang garasi)
  const vipBodyGeo = new THREE.BoxGeometry(58, 7.5, 11);
  const vipRoofGeo = new THREE.BoxGeometry(62, 0.8, 13);
  const vipBody = new THREE.Mesh(vipBodyGeo, darkMat);
  vipBody.position.set(-4, 3.75, 62.5);
  const vipRoof = new THREE.Mesh(vipRoofGeo, whiteMat);
  vipRoof.position.set(-4, 7.9, 62.5);
  group.add(vipBody, vipRoof);
  disposables.push(vipBodyGeo, vipRoofGeo);

  // 3. 10 Team Motorhomes & 10 Logistics Trucks (InstancedMesh untuk efisiensi draw call)
  const mhGeo = new THREE.BoxGeometry(7.2, 5.2, 9.0);
  const mhMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
  const motorhomes = new THREE.InstancedMesh(mhGeo, mhMat, F1_TEAMS.length);

  const truckGeo = new THREE.BoxGeometry(3.0, 3.8, 12.5);
  const truckMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
  const trucks = new THREE.InstancedMesh(truckGeo, truckMat, F1_TEAMS.length);

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  F1_TEAMS.forEach((team, idx) => {
    const xPos = -48 + idx * 9.8;
    dummy.position.set(xPos, 2.6, 79);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    motorhomes.setMatrixAt(idx, dummy.matrix);
    color.setHex(team.color);
    motorhomes.setColorAt(idx, color);

    dummy.position.set(xPos, 1.9, 94);
    dummy.updateMatrix();
    trucks.setMatrixAt(idx, dummy.matrix);
    trucks.setColorAt(idx, color);
  });
  motorhomes.instanceMatrix.needsUpdate = true;
  if (motorhomes.instanceColor) motorhomes.instanceColor.needsUpdate = true;
  trucks.instanceMatrix.needsUpdate = true;
  if (trucks.instanceColor) trucks.instanceColor.needsUpdate = true;
  group.add(motorhomes, trucks);
  disposables.push(mhGeo, mhMat, truckGeo, truckMat);

  // 4. Medical Center + Helipad (H)
  const medGeo = new THREE.BoxGeometry(12, 4.2, 9);
  const med = new THREE.Mesh(medGeo, whiteMat);
  med.position.set(towerX, 2.1, 62);
  const padGeo = new THREE.CylinderGeometry(7, 7, 0.25, 16);
  const pad = new THREE.Mesh(padGeo, darkMat);
  pad.position.set(towerX, 0.15, 78);
  const crossGeo = new THREE.BoxGeometry(4.5, 0.3, 1.2);
  const cross1 = new THREE.Mesh(crossGeo, redMat);
  cross1.position.set(towerX, 4.3, 62);
  const cross2 = new THREE.Mesh(crossGeo, redMat);
  cross2.rotation.y = Math.PI / 2;
  cross2.position.set(towerX, 4.3, 62);
  group.add(med, pad, cross1, cross2);
  disposables.push(medGeo, padGeo, crossGeo);

  // 5. Podium Structure (P1, P2, P3 di dekat pit exit)
  const podBaseGeo = new THREE.BoxGeometry(8, 2.2, 4);
  const podBase = new THREE.Mesh(podBaseGeo, goldMat);
  podBase.position.set(towerX + 14, 1.1, 48);
  group.add(podBase);
  disposables.push(podBaseGeo);
}

/**
 * Menambahkan bangunan sepanjang lintasan: Corner Grandstands + Instanced Crowd,
 * Sponsor Gantries, Marshal Posts + LED, Light Poles, dan Monte Carlo City (Monaco).
 */
export function buildTracksideStructures(
  group: THREE.Group,
  trackCurve: THREE.CatmullRomCurve3,
  data: CircuitConfig,
  bounds: CircuitBounds,
  disposables: Array<{ dispose: () => void }>
): void {
  const up = new THREE.Vector3(0, 1, 0);
  const dummy = new THREE.Object3D();

  // 1. 4 Corner Grandstands + Instanced Crowd
  const standGeo = new THREE.BoxGeometry(36, 6.5, 11);
  const standMat = new THREE.MeshLambertMaterial({ color: 0x334155, flatShading: true });
  const roofGeo = new THREE.BoxGeometry(38, 0.6, 12);
  const roofMat = new THREE.MeshLambertMaterial({ color: 0xe2e8f0, flatShading: true });
  const crowdGeo = new THREE.BoxGeometry(1.1, 1.3, 1.1);
  const crowdMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });

  const standTs = [0.08, 0.16, 0.26, 0.36, 0.46, 0.56, 0.66, 0.76, 0.85, 0.93];
  const stands = new THREE.InstancedMesh(standGeo, standMat, standTs.length);
  const roofs = new THREE.InstancedMesh(roofGeo, roofMat, standTs.length);
  const crowdPerStand = 24;
  const crowd = new THREE.InstancedMesh(crowdGeo, crowdMat, standTs.length * crowdPerStand);
  const crowdPalette = [0xef4444, 0x3b82f6, 0xeab308, 0x10b981, 0xf8fafc];
  const cColor = new THREE.Color();

  standTs.forEach((t, idx) => {
    const pt = trackCurve.getPointAt(t);
    const tangent = trackCurve.getTangentAt(t).normalize();
    const right = new THREE.Vector3().crossVectors(tangent, up).normalize();
    const offset = data.trackWidth * 0.5 + 22;
    const pos = pt.clone().addScaledVector(right, offset);

    dummy.position.set(pos.x, pos.y + 3.25, pos.z);
    dummy.lookAt(pt.x, pos.y + 3.25, pt.z);
    dummy.updateMatrix();
    stands.setMatrixAt(idx, dummy.matrix);

    dummy.position.set(pos.x, pos.y + 7.2, pos.z);
    dummy.updateMatrix();
    roofs.setMatrixAt(idx, dummy.matrix);

    for (let c = 0; c < crowdPerStand; c++) {
      const along = ((c % 12) - 5.5) * 2.7;
      const tier = Math.floor(c / 12);
      const cPos = pos
        .clone()
        .addScaledVector(tangent, along)
        .addScaledVector(right, tier * 2.4 - 2.5);
      dummy.position.set(cPos.x, pos.y + 4.8 + tier * 1.4, cPos.z);
      dummy.updateMatrix();
      const ci = idx * crowdPerStand + c;
      crowd.setMatrixAt(ci, dummy.matrix);
      cColor.setHex(crowdPalette[ci % crowdPalette.length]);
      crowd.setColorAt(ci, cColor);
    }
  });
  stands.instanceMatrix.needsUpdate = true;
  roofs.instanceMatrix.needsUpdate = true;
  crowd.instanceMatrix.needsUpdate = true;
  if (crowd.instanceColor) crowd.instanceColor.needsUpdate = true;
  group.add(stands, roofs, crowd);
  disposables.push(standGeo, standMat, roofGeo, roofMat, crowdGeo, crowdMat);

  // 2. 6 Sponsor Gantries melintang di atas lintasan
  const gantrySpan = data.trackWidth + 5;
  const gBeamGeo = new THREE.BoxGeometry(gantrySpan, 1.8, 1.4);
  const gMat = new THREE.MeshLambertMaterial({ color: 0x0f172a, flatShading: true });
  const gantryTs = [0.12, 0.25, 0.4, 0.55, 0.72, 0.88];
  const gantries = new THREE.InstancedMesh(gBeamGeo, gMat, gantryTs.length);
  gantryTs.forEach((t, idx) => {
    const pt = trackCurve.getPointAt(t);
    const tangent = trackCurve.getTangentAt(t).normalize();
    dummy.position.set(pt.x, pt.y + 6.8, pt.z);
    dummy.lookAt(pt.x + tangent.x, pt.y + 6.8, pt.z + tangent.z);
    dummy.updateMatrix();
    gantries.setMatrixAt(idx, dummy.matrix);
  });
  gantries.instanceMatrix.needsUpdate = true;
  group.add(gantries);
  disposables.push(gBeamGeo, gMat);

  // 3. 16 Marshal Posts + 80 Trackside Light Poles (InstancedMesh)
  const hutGeo = new THREE.BoxGeometry(2.6, 2.4, 2.6);
  const hutMat = new THREE.MeshLambertMaterial({ color: 0xf97316, flatShading: true });
  const marshalCount = 16;
  const huts = new THREE.InstancedMesh(hutGeo, hutMat, marshalCount);
  for (let i = 0; i < marshalCount; i++) {
    const t = (i + 0.5) / marshalCount;
    const pt = trackCurve.getPointAt(t);
    const tangent = trackCurve.getTangentAt(t).normalize();
    const right = new THREE.Vector3().crossVectors(tangent, up).normalize();
    const pos = pt.clone().addScaledVector(right, -(data.trackWidth * 0.5 + 6.5));
    dummy.position.set(pos.x, pos.y + 1.2, pos.z);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    huts.setMatrixAt(i, dummy.matrix);
  }
  huts.instanceMatrix.needsUpdate = true;
  group.add(huts);
  disposables.push(hutGeo, hutMat);

  const poleGeo = new THREE.CylinderGeometry(0.18, 0.25, 9.5, 6);
  const poleMat = new THREE.MeshLambertMaterial({ color: 0x94a3b8, flatShading: true });
  const poleCount = 80;
  const poles = new THREE.InstancedMesh(poleGeo, poleMat, poleCount);
  for (let i = 0; i < poleCount; i++) {
    const t = i / poleCount;
    const pt = trackCurve.getPointAt(t);
    const tangent = trackCurve.getTangentAt(t).normalize();
    const right = new THREE.Vector3().crossVectors(tangent, up).normalize();
    const pos = pt.clone().addScaledVector(right, data.trackWidth * 0.5 + 4.5);
    dummy.position.set(pos.x, pos.y + 4.75, pos.z);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    poles.setMatrixAt(i, dummy.matrix);
  }
  poles.instanceMatrix.needsUpdate = true;
  group.add(poles);
  disposables.push(poleGeo, poleMat);

  // 3b. 32 Bangunan Trackside (Chalets, Media Villas, Fan Zone) + 6 Giant TV Screens
  const villaGeo = new THREE.BoxGeometry(16, 1, 14);
  const villaMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
  const villaCount = 32;
  const villas = new THREE.InstancedMesh(villaGeo, villaMat, villaCount);
  const villaPalette = [0xf8fafc, 0xcbd5e1, 0x94a3b8, 0xe2e8f0, 0xfde68a];
  for (let i = 0; i < villaCount; i++) {
    const t = (i + 0.25) / villaCount;
    const pt = trackCurve.getPointAt(t);
    const tangent = trackCurve.getTangentAt(t).normalize();
    const right = new THREE.Vector3().crossVectors(tangent, up).normalize();
    const side = i % 2 === 0 ? 1 : -1;
    const dist = data.trackWidth * 0.5 + 32 + (i % 3) * 10;
    const h = 7 + (i % 4) * 4.5;
    const pos = pt.clone().addScaledVector(right, side * dist);
    dummy.position.set(pos.x, Math.max(0, pt.y) + h * 0.5, pos.z);
    dummy.scale.set(1, h, 1);
    dummy.lookAt(pt.x, Math.max(0, pt.y) + h * 0.5, pt.z);
    dummy.updateMatrix();
    villas.setMatrixAt(i, dummy.matrix);
    cColor.setHex(villaPalette[i % villaPalette.length]);
    villas.setColorAt(i, cColor);
  }
  villas.instanceMatrix.needsUpdate = true;
  if (villas.instanceColor) villas.instanceColor.needsUpdate = true;

  const tvGeo = new THREE.BoxGeometry(10, 5.5, 0.8);
  const tvMat = new THREE.MeshBasicMaterial({ color: 0x0ea5e9 });
  const tvCount = 6;
  const tvs = new THREE.InstancedMesh(tvGeo, tvMat, tvCount);
  for (let i = 0; i < tvCount; i++) {
    const t = (i + 0.1) / tvCount;
    const pt = trackCurve.getPointAt(t);
    const tangent = trackCurve.getTangentAt(t).normalize();
    const right = new THREE.Vector3().crossVectors(tangent, up).normalize();
    const pos = pt.clone().addScaledVector(right, -(data.trackWidth * 0.5 + 14));
    dummy.position.set(pos.x, Math.max(0, pt.y) + 6.5, pos.z);
    dummy.scale.set(1, 1, 1);
    dummy.lookAt(pt.x, Math.max(0, pt.y) + 6.5, pt.z);
    dummy.updateMatrix();
    tvs.setMatrixAt(i, dummy.matrix);
  }
  tvs.instanceMatrix.needsUpdate = true;
  group.add(villas, tvs);
  disposables.push(villaGeo, villaMat, tvGeo, tvMat);

  // 4. Khusus Monaco: Monte Carlo City Buildings (InstancedMesh)
  if (data.harborWater) {
    const cityGeo = new THREE.BoxGeometry(26, 1, 26);
    const cityMat = new THREE.MeshLambertMaterial({ color: 0xe2e8f0, flatShading: true });
    const cityCount = 40;
    const city = new THREE.InstancedMesh(cityGeo, cityMat, cityCount);
    const cityPalette = [0xe2e8f0, 0xfde68a, 0xfecaca, 0xcbd5e1];
    for (let i = 0; i < cityCount; i++) {
      const h = 18 + (i % 5) * 14;
      const cx = bounds.centerX - 420 + (i % 10) * 85;
      const cz = bounds.centerZ - 480 - Math.floor(i / 10) * 65;
      dummy.position.set(cx, h * 0.5, cz);
      dummy.scale.set(1, h, 1);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      city.setMatrixAt(i, dummy.matrix);
      cColor.setHex(cityPalette[i % cityPalette.length]);
      city.setColorAt(i, cColor);
    }
    city.instanceMatrix.needsUpdate = true;
    if (city.instanceColor) city.instanceColor.needsUpdate = true;
    group.add(city);
    disposables.push(cityGeo, cityMat);
  }
}

/**
 * Membangun tiang penyangga beton & pagar pengaman otomatis untuk segmen trek
 * yang melintas di atas jalur lain (jembatan / overpass, mis. Suzuka Figure-8).
 */
export function buildTrackBridges(
  group: THREE.Group,
  trackCurve: THREE.CatmullRomCurve3,
  data: CircuitConfig,
  disposables: Array<{ dispose: () => void }>
): void {
  const up = new THREE.Vector3(0, 1, 0);
  const bridgePts: Array<{ pt: THREE.Vector3; tangent: THREE.Vector3 }> = [];
  const samples = 120;
  for (let i = 0; i < samples; i++) {
    const t = i / samples;
    const pt = trackCurve.getPointAt(t);
    if (pt.y >= 4.2) {
      bridgePts.push({ pt, tangent: trackCurve.getTangentAt(t).normalize() });
    }
  }
  // Pagar dibangun walau tidak ada ruas setinggi pilar (>= 4,2 m)
  const fenceGeo = buildBridgeFenceGeometry(trackCurve, data.trackWidth * 0.5 + 1.4);
  const fenceMat = new THREE.MeshLambertMaterial({ color: 0xe2e8f0, flatShading: true, side: THREE.DoubleSide });
  group.add(new THREE.Mesh(fenceGeo, fenceMat));
  disposables.push(fenceGeo, fenceMat);
  if (bridgePts.length === 0) return;

  // Sampel seluruh lintasan untuk mencegah fondasi jembatan muncul di tengah track lain
  const denseTrack = trackCurve.getPoints(360);
  const clearDistSq = Math.pow(data.trackWidth * 0.65 + 2.8, 2);
  const isPierClearOfTrack = (px: number, pz: number, bridgeY: number): boolean => {
    for (let k = 0; k < denseTrack.length; k++) {
      const tp = denseTrack[k];
      if (tp.y >= bridgeY - 1.2) continue;
      const dx = px - tp.x;
      const dz = pz - tp.z;
      if (dx * dx + dz * dz < clearDistSq) {
        return false;
      }
    }
    return true;
  };

  const pierGeo = new THREE.BoxGeometry(2.2, 1, 2.2);
  const pierMat = new THREE.MeshLambertMaterial({ color: 0x94a3b8, flatShading: true });
  const pierMatrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  bridgePts.forEach(({ pt, tangent }) => {
    const right = new THREE.Vector3().crossVectors(tangent, up).normalize();
    const sideOffset = data.trackWidth * 0.5 + 1.4;

    for (let side = 0; side < 2; side++) {
      const sign = side === 0 ? -1 : 1;
      const sx = pt.x + right.x * sideOffset * sign;
      const sz = pt.z + right.z * sideOffset * sign;

      if (isPierClearOfTrack(sx, sz, pt.y)) {
        dummy.position.set(sx, pt.y * 0.5, sz);
        dummy.scale.set(1, Math.max(1, pt.y), 1);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        pierMatrices.push(dummy.matrix.clone());
      }
    }
  });

  if (pierMatrices.length > 0) {
    const piers = new THREE.InstancedMesh(pierGeo, pierMat, pierMatrices.length);
    pierMatrices.forEach((m, i) => piers.setMatrixAt(i, m));
    piers.instanceMatrix.needsUpdate = true;
    group.add(piers);
  }
  disposables.push(pierGeo, pierMat);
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
        const deckY = Math.max(0.2, s.pt.y) + 0.09;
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
