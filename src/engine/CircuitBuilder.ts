import * as THREE from 'three';
import { F1_TEAMS, TYRE_COLORS } from '../core/config';
import { createF1Car, liveryFor } from './CarModel';
import { CIRCUITS, CircuitBounds, CircuitId } from './circuits';
import { Disposables } from './geometry';
import { buildNightLights, NightRig } from './NightLights';
import { PitLayout } from './PitBays';
import { buildBarriers, buildMonaco, buildMountains, buildScatter, buildStands, buildTrees, buildTyreWalls } from './Scenery';
import { buildBuildings, buildTrackBridges } from './TracksideBuildings';
import { barrierSegments, buildSite, buildTrackCurves, FINISH_T, planRunoff, planStands } from './trackLayout';
import { buildTunnel } from './Tunnel';
import { buildGravel, buildGround, buildKerbs, buildPaint, buildRoad, PIT_Y } from './TrackSurface';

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
  pitLayout: PitLayout;
  cars: CarUnit[];
  safetyCar: THREE.Group;
  asphaltMat: THREE.MeshLambertMaterial;
  /** Lampu sorot & efek balapan malam. */
  night: NightRig;
  /** Rumpun rumput & batu di tepi trek; disembunyikan di Ultra-Light. */
  scatter: THREE.InstancedMesh[];
  /** Bit RUNOFF_* per sampel lap (kerikil & dinding ban) untuk simulasi. */
  runoff: Uint8Array;
  bounds: CircuitBounds;
  setCarTyreColor: (carId: number, tyreColor: number) => void;
  disposables: Array<{ dispose: () => void }>;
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
 * Membangun seluruh diorama sirkuit: lintasan, pit, tribun, pagar sponsor, alam, Safety Car, dan 20 mobil F1.
 */
export function buildCircuit(circuitId: CircuitId, treeCount: number, tyreRows: number): BuiltCircuit {
  const data = CIRCUITS[circuitId];
  const group = new THREE.Group();
  const disposables: Disposables = [];
  const { trackCurve, pitCurve, pitLayout, bounds } = buildTrackCurves(data);
  const site = buildSite(data, trackCurve, pitCurve, pitLayout);
  const stands = planStands(site);
  const runoff = planRunoff(site, !data.harborWater);

  buildGround(group, data, site, bounds.centerX, bounds.centerZ, disposables);
  const asphaltMat = buildRoad(group, data, site, pitCurve, disposables);
  buildPaint(group, data, trackCurve, site, disposables);
  buildKerbs(group, data, trackCurve, disposables);
  buildGravel(group, site, runoff, disposables);
  buildTyreWalls(group, site, runoff.walls, tyreRows, disposables);

  const pitY = Math.max(0.2, pitCurve.getPointAt(0.5).y) + PIT_Y;
  const banners = buildBuildings(group, data, site, stands, pitLayout, pitY, trackCurve.getPointAt(FINISH_T), disposables);
  buildBarriers(group, site, barrierSegments(site), banners, disposables);
  buildStands(group, stands, disposables);
  buildTrackBridges(group, trackCurve, data, disposables);
  buildTunnel(group, data, trackCurve, disposables);
  if (data.harborWater) buildMonaco(group, data, site, stands, disposables);
  else if (!data.desert) buildTrees(group, site, stands, treeCount * (data.alpine ? 5 : 3), disposables);
  const scatter = buildScatter(group, data, site, runoff, disposables);
  buildMountains(group, data, bounds, disposables);

  // Sebelum mobil: hanya material lingkungan yang ikut peta cahaya malam
  const night = buildNightLights(group, site, stands, bounds, pitCurve, pitLayout, trackCurve.getPointAt(FINISH_T), disposables);

  // 8. 20 Mobil F1
  const wheelMats: THREE.MeshLambertMaterial[] = [];
  const cars: CarUnit[] = [];
  const tyreKeys = Object.keys(TYRE_COLORS) as Array<keyof typeof TYRE_COLORS>;
  for (let i = 0; i < 20; i++) {
    const teamIdx = Math.floor(i / 2);
    const driverSlot = i % 2;
    const team = F1_TEAMS[teamIdx];
    const tyreColor = TYRE_COLORS[tyreKeys[i % 3]];
    const carMesh = createF1Car(liveryFor(i, team.color, team.roofColor), i + 1, tyreColor, disposables);
    wheelMats.push(carMesh.userData.tyreMat as THREE.MeshLambertMaterial);
    carMesh.traverse((o) => (o.castShadow = (o as THREE.Mesh).isMesh === true && o !== carMesh.userData.fine && o !== carMesh.userData.hands));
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

  return { group, trackCurve, pitCurve, pitLayout, cars, safetyCar, asphaltMat, night, scatter, runoff: runoff.bits, bounds, setCarTyreColor, disposables };
}
