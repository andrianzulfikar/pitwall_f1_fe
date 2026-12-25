import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CameraPreset, F1_TEAMS, QUALITY_PRESETS, QualityPreset, TimeOfDay, TYRE_COLORS } from '../core/config';

/** Setengah lebar area bayangan di sekitar mobil fokus (m) & jarak lampu matahari. */
const SHADOW_HALF_M = 35;
const SHADOW_MAP_PX = 2048;
const SUN_DISTANCE_M = 120;
/** Kamera third person: jarak di belakang & tinggi di atas mobil (m). */
const CHASE_BACK_M = 7.5;
const CHASE_UP_M = 2.6;
const CHASE_LOOK_AHEAD_M = 8;
/** Jarak (m) perpindahan dari lajur trek ke jalan pit. */
const PIT_ENTRY_BLEND_M = 45;
/** Mundur sedikit saat cepat, dan laju putar kamera mengikuti hidung mobil (per detik). */
const CHASE_BACK_PER_KMH = 0.012;
const CHASE_YAW_PER_S = 9;
/** Kamera onboard: di depan helm & halo, di atas hidung, supaya roda depan terlihat dan tidak ada yang menghalangi. */
const ONBOARD_FORWARD_M = 0.45;
const ONBOARD_UP_M = 1.05;
const ONBOARD_LOOK_AHEAD_M = 18;
const ONBOARD_LOOK_UP_M = 0.35;
/** Bodi dekat lensa hanya saat onboard; preset lain butuh near lebih jauh demi presisi depth. */
const ONBOARD_NEAR_M = 0.2;
const DEFAULT_NEAR_M = 0.5;
const COCKPIT_FOV = 62;
/** Getaran benturan diperkecil di kokpit: interior hanya berjarak setengah meter dari mata. */
const COCKPIT_SHAKE = 0.12;
/** Kamera spion di samping sayap belakang (luar ban) supaya bodi sendiri tidak menutupi pandangan. */
const MIRROR_SIDE_M = 1.45;
const MIRROR_BACK_M = 2.3;
/** Bukaan flap DRS (rad) & laju animasinya (~0,15 s). */
const DRS_OPEN_RAD = 0.65;
const DRS_RATE = 20;
/** Setengah lebar (sampai sisi luar roda) & setengah panjang mobil (m): saat mobil terguling/terjungkal,
 * mobil diangkat sebesar proyeksi ini supaya ujung bodi tidak menembus tanah. */
const CAR_HALF_WIDTH_M = 1.2;
const CAR_HALF_LENGTH_M = 2.85;
/** Tinggi mobil sampai sayap belakang (m): saat terbalik, atap/sayap ada di bawah titik putar. */
const CAR_HEIGHT_M = 1.2;
import { logger } from '../core/logger';
import { drawLivery, FRONT_TYRE_WIDTH_M, liveryFor, tyreRingGeometry, wheelGeometry } from './CarModel';
import { buildCircuit, BuiltCircuit } from './CircuitBuilder';
import { CIRCUITS, CircuitId } from './circuits';
import { autoGearFor, wrapAngle } from './CarPhysics';
import { Cockpit, COCKPIT_EYE, COCKPIT_MIRROR, COCKPIT_PITCH_RAD } from './Cockpit';
import { GuideArrows } from './GuideArrows';
import { pitCarPosition, PIT_QUEUE_M } from './PitBays';
import { PitCrew } from './PitCrew';
import { ATMOSPHERE, createSky } from './Sky';
import { DriverState, RaceSimulation, TyreCompound, WORLD_SCALE } from './RaceSimulation';
import { trackHeadings } from './trackLayout';

/** Petak spion di layar (px CSS relatif ke kanvas). */
interface MirrorRect {
  left: number;
  bottom: number;
  width: number;
  height: number;
}

export interface PerfStats {
  fps: number;
  drawCalls: number;
}

/**
 * Mengelola WebGLRenderer, OrbitControls (mouse + touch), kamera 6 preset,
 * zero-allocation render loop, auto-pause tab, dan disposal GPU.
 */
export class SceneManager {
  private readonly canvas: HTMLCanvasElement;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly rearCamera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private renderer: THREE.WebGLRenderer;
  private circuit: BuiltCircuit;
  private pitCrews: PitCrew[] = [];
  private simulation: RaceSimulation;
  private quality: QualityPreset;
  private currentCircuitId: CircuitId = 'monza';
  private currentPreset: CameraPreset = 'wide';
  private timeOfDay: TimeOfDay = 'day';
  private hemiLight!: THREE.HemisphereLight;
  private sunLight!: THREE.DirectionalLight;
  private readonly sky = createSky();
  private readonly sunDir = new THREE.Vector3(0, 1, 0);
  private readonly shadowRight = new THREE.Vector3();
  private readonly shadowUp = new THREE.Vector3();
  private readonly _shadowPos = new THREE.Vector3();
  private shownWet: boolean | null = null;
  private focusDriverId = 1;
  private isTransitioning = false;
  private shakeTimer = 0;
  private chaseYaw = 0;
  private chaseId = -1;
  /** Offset lateral pintu masuk pit terhadap garis tengah trek (m). */
  private pitEntryLaneOffset = 0;
  private readonly cockpit = new Cockpit();
  private readonly cockpitPitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), COCKPIT_PITCH_RAD);
  /** Mobil yang bodinya sedang diganti interior kokpit. */
  private cockpitCar: THREE.Group | null = null;
  private readonly guideArrows = new GuideArrows();
  /** Panah gas/rem di racing line untuk mobil yang difokus; diatur main.ts tiap frame. */
  public showGuide = false;
  private introActive = false;
  private introElapsed = 0;
  private introDuration = 10;
  private onIntroComplete?: () => void;

  public startCinematicIntro(durationSec = 10, onComplete?: () => void): void {
    this.introActive = true;
    this.introElapsed = 0;
    this.introDuration = Math.max(1, durationSec);
    this.onIntroComplete = onComplete;
    this.isTransitioning = false;
  }

  // Pooled spark particles untuk efek tabrakan (zero-allocation)
  private readonly sparkCount = 32;
  private readonly sparkMesh: THREE.InstancedMesh;
  private readonly sparkPos: THREE.Vector3[] = [];
  private readonly sparkVel: THREE.Vector3[] = [];
  private readonly sparkLife = new Float32Array(32);
  private readonly _sparkDummy = new THREE.Object3D();
  private readonly _scuffColor = new THREE.Color(0x27272a);
  private readonly looseWheelMesh: THREE.Mesh;
  private readonly looseWheelRing: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
  private readonly looseWheelPos = new THREE.Vector3(0, -100, 0);
  private readonly looseWheelVel = new THREE.Vector3();
  private looseWheelLife = 0;
  private readonly prevDetachedState = new Map<number, string>();

  private isPaused = false;
  private rafId = 0;
  private lastTime = performance.now();
  private frameCounter = 0;
  private fpsAccum = 0;
  private lowFpsSeconds = 0;
  private onStats?: (stats: PerfStats) => void;
  /** GPU mencabut gambar (`true`) atau sudah mengembalikannya (`false`). */
  public onContextLost?: (lost: boolean) => void;
  private onFrame?: (dt: number) => void;

  // Variabel scratch pre-allocated (Aturan Anti-Lag #5: Zero-Allocation Loop)
  private readonly _pos = new THREE.Vector3();
  private readonly _tangent = new THREE.Vector3();
  private readonly _right = new THREE.Vector3();
  private readonly _up = new THREE.Vector3(0, 1, 0);
  private readonly _lookTarget = new THREE.Vector3();
  private readonly _camTargetPos = new THREE.Vector3();
  private readonly _camTargetLook = new THREE.Vector3();
  private readonly _delta = new THREE.Vector3();
  private readonly _prevFollowPos = new THREE.Vector3();
  private hasFollowPos = false;

  constructor(
    canvas: HTMLCanvasElement,
    simulation: RaceSimulation,
    initialQuality: QualityPreset = 'balanced',
    onStats?: (stats: PerfStats) => void,
    onFrame?: (dt: number) => void
  ) {
    this.canvas = canvas;
    this.simulation = simulation;
    this.quality = initialQuality;
    this.onStats = onStats;
    this.onFrame = onFrame;

    this.scene.fog = new THREE.Fog(0xffffff, 600, 6500);
    this.scene.add(this.sky.mesh, this.guideArrows.mesh);

    this.camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.5, 6000);
    this.rearCamera = new THREE.PerspectiveCamera(58, 240 / 72, 0.5, 450);
    this.renderer = this.createRenderer(initialQuality);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.46;
    this.controls.minDistance = 14;
    this.controls.maxDistance = 3200;
    this.controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };
    this.controls.addEventListener('start', () => {
      this.isTransitioning = false;
    });

    this.setupLights();
    this.circuit = buildCircuit(this.currentCircuitId, QUALITY_PRESETS[initialQuality].treeCount, QUALITY_PRESETS[initialQuality].tyreRows);
    this.syncLiveryNumbers();
    this.simulation.trackHalfWidth = CIRCUITS[this.currentCircuitId].trackWidth * 0.5;
    this.simulation.worldTrackLengthMeters = Math.max(350, this.circuit.trackCurve.getLength() * WORLD_SCALE);
    this.scene.add(this.circuit.group);
    this.buildPitCrew();

    // Setup pooled crash sparks
    const sparkGeo = new THREE.BoxGeometry(0.45, 0.45, 0.45);
    const sparkMat = new THREE.MeshBasicMaterial({ color: 0xf97316 });
    this.sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, this.sparkCount);
    for (let i = 0; i < this.sparkCount; i++) {
      this.sparkPos.push(new THREE.Vector3(0, -100, 0));
      this.sparkVel.push(new THREE.Vector3());
      this._sparkDummy.position.set(0, -100, 0);
      this._sparkDummy.scale.setScalar(0.001);
      this._sparkDummy.updateMatrix();
      this.sparkMesh.setMatrixAt(i, this._sparkDummy.matrix);
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.sparkMesh);

    this.looseWheelMesh = new THREE.Mesh(wheelGeometry(FRONT_TYRE_WIDTH_M), new THREE.MeshLambertMaterial({ vertexColors: true }));
    this.looseWheelRing = new THREE.Mesh(tyreRingGeometry(FRONT_TYRE_WIDTH_M), new THREE.MeshLambertMaterial());
    this.looseWheelMesh.add(this.looseWheelRing);
    this.looseWheelMesh.visible = false;
    this.scene.add(this.looseWheelMesh);

    this.applyTrackGeometryToSim();
    this.setCameraPreset('wide');
    this.camera.position.copy(this._camTargetPos);
    this.controls.target.copy(this._camTargetLook);
    this.controls.update();

    this.bindEvents();
    this.startLoop();

    logger.info('SceneManager initialized with OrbitControls', { quality: initialQuality });
  }

  private createRenderer(preset: QualityPreset): THREE.WebGLRenderer {
    const cfg = QUALITY_PRESETS[preset];
    const renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: cfg.antialias,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cfg.maxPixelRatio));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.shadowMap.enabled = cfg.shadows;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    return renderer;
  }

  private setupLights(): void {
    this.hemiLight = new THREE.HemisphereLight();
    this.sunLight = new THREE.DirectionalLight();
    const shadow = this.sunLight.shadow;
    shadow.mapSize.set(SHADOW_MAP_PX, SHADOW_MAP_PX);
    const cam = shadow.camera;
    cam.left = cam.bottom = -SHADOW_HALF_M;
    cam.right = cam.top = SHADOW_HALF_M;
    cam.near = 10;
    cam.far = SUN_DISTANCE_M * 2;
    shadow.bias = -0.0004;
    shadow.normalBias = 0.05;
    this.sunLight.castShadow = true;
    this.scene.add(this.hemiLight, this.sunLight, this.sunLight.target);
    this.applyAtmosphere(false);
  }

  /** Langit, kabut, cahaya, dan aspal basah mengikuti waktu & cuaca. */
  private applyAtmosphere(wet: boolean): void {
    this.shownWet = wet;
    const a = ATMOSPHERE[this.timeOfDay][wet ? 'wet' : 'dry'];
    this.sky.apply(a);
    const fog = this.scene.fog as THREE.Fog;
    fog.color.setHex(a.horizon);
    fog.near = a.fogNear;
    fog.far = a.fogFar;
    this.hemiLight.color.setHex(a.hemiSky);
    this.hemiLight.groundColor.setHex(a.hemiGround);
    this.hemiLight.intensity = a.hemiI;
    this.sunLight.color.setHex(a.sun);
    this.sunLight.intensity = a.sunI;
    this.sunDir.set(...a.sunDir).normalize();
    this.shadowRight.crossVectors(this._up, this.sunDir).normalize();
    this.shadowUp.crossVectors(this.sunDir, this.shadowRight);
    this.sunLight.position.copy(this.sunDir).multiplyScalar(SUN_DISTANCE_M).add(this.sunLight.target.position);
    this.applyNight();
  }

  private applyNight(): void {
    this.circuit?.night.set(this.timeOfDay === 'night', this.shownWet === true);
  }

  private applyWetRoad(): void {
    this.circuit?.asphaltMat.color.setHex(this.shownWet ? 0xe4ddd4 : 0xffffff);
  }

  /** Area bayangan mengikuti mobil fokus, digeser per texel supaya tepinya tidak berkedip. */
  private followShadow(): void {
    if (!this.renderer.shadowMap.enabled) return;
    const car = this.circuit.cars.find((c) => c.id === this.focusDriverId) ?? this.circuit.cars[0];
    const texel = (SHADOW_HALF_M * 2) / SHADOW_MAP_PX;
    const p = this._shadowPos.copy(car.mesh.position);
    const r = p.dot(this.shadowRight);
    const u = p.dot(this.shadowUp);
    p.addScaledVector(this.shadowRight, Math.round(r / texel) * texel - r);
    p.addScaledVector(this.shadowUp, Math.round(u / texel) * texel - u);
    this.sunLight.target.position.copy(p);
    this.sunLight.position.copy(this.sunDir).multiplyScalar(SUN_DISTANCE_M).add(p);
  }

  /** Nomor di livery mengikuti nomor pembalap di simulasi. */
  private syncLiveryNumbers(): void {
    for (const car of this.circuit.cars) {
      const livery = car.mesh.userData.livery as
        | (ReturnType<typeof liveryFor> & { carNumber: number; canvas: HTMLCanvasElement; texture: THREE.CanvasTexture })
        | undefined;
      const num = this.simulation.drivers.find((d) => d.id === car.id)?.carNumber;
      if (!livery || num === undefined || num === livery.carNumber) continue;
      livery.carNumber = num;
      drawLivery(livery.canvas, livery.primary, livery.secondary, livery.accent, livery.pattern, num);
      livery.texture.needsUpdate = true;
    }
  }

  public updateCarColor(driverId: number, hexColor: string): void {
    const car = this.circuit.cars.find((c) => c.id === driverId);
    const livery = car?.mesh.userData.livery as
      | (ReturnType<typeof liveryFor> & { carNumber: number; canvas: HTMLCanvasElement; texture: THREE.CanvasTexture })
      | undefined;
    if (livery && /^#[0-9a-fA-F]{6}$/.test(hexColor) && livery.primary !== parseInt(hexColor.slice(1), 16)) {
      // Warna pilihan pemain jadi warna utama livery; pola & nomor tetap
      livery.primary = parseInt(hexColor.slice(1), 16);
      drawLivery(livery.canvas, livery.primary, livery.secondary, livery.accent, livery.pattern, livery.carNumber);
      livery.texture.needsUpdate = true;
    }
  }

  /** Kru pit ikut grup sirkuit, jadi ikut dibuang saat sirkuit diganti. */
  private buildPitCrew(): void {
    const { pitCurve, pitLayout, disposables, group } = this.circuit;
    this.pitCrews = pitLayout.bays.map(({ boxT }, team) => {
      const pos = pitCarPosition(pitCurve, pitLayout, team, boxT, new THREE.Vector3());
      const tangent = pitCurve.getTangentAt(boxT).normalize();
      const crew = new PitCrew(team, boxT, pos, tangent, F1_TEAMS[team].color, disposables);
      group.add(crew.root);
      return crew;
    });
  }

  /** Tinggi permukaan trek per sampel lap (sama dengan pita aspal: min 0,2 m) untuk pagar & jatuh di simulasi. */
  private computeTrackElevation(count = 800): number[] {
    const out: number[] = new Array(count);
    for (let i = 0; i < count; i++) {
      out[i] = Math.max(0.2, this.circuit.trackCurve.getPointAt(i / count, this._pos).y);
    }
    // Sirkuit perbukitan: tanah ikut naik, jadi bukan jembatan (tanpa pagar & tanpa jatuh)
    if (CIRCUITS[this.currentCircuitId].hills) out.fill(0.2);
    return out;
  }

  /** Kirim kelengkungan & elevasi trek + posisi pintu masuk/keluar pit lane (dari geometri asli) ke simulasi. */
  private applyTrackGeometryToSim(): void {
    this.simulation.setTrackCurvature(this.computeTrackCurvature());
    this.simulation.setTrackHeading(trackHeadings(this.circuit.trackCurve));
    this.simulation.setTrackElevation(this.computeTrackElevation());
    this.simulation.setRunoff(this.circuit.runoff);
    this.guideArrows.setTrack(this.circuit.trackCurve, (t) => this.simulation.guideLane(t));
    const pit = this.circuit.pitCurve;
    this.simulation.pitEntryT = this.closestTrackT(pit.getPointAt(0));
    this.simulation.pitExitT = this.closestTrackT(pit.getPointAt(1));
    // Offset lateral ujung pit lane: mobil masuk & keluar trek tepat di posisi itu, bukan di tengah jalan
    this.simulation.pitExitLaneOffset = this.laneOffsetOf(pit.getPointAt(1), this.simulation.pitExitT);
    this.pitEntryLaneOffset = this.laneOffsetOf(pit.getPointAt(0), this.simulation.pitEntryT);
    // Skala jarak sama dengan worldTrackLengthMeters (WORLD_SCALE × panjang dunia)
    this.simulation.pitLaneLengthMeters = pit.getLength() * WORLD_SCALE;
    this.simulation.pitBoxTs = this.circuit.pitLayout.bays.map((b) => b.boxT);
    this.simulation.pitQueueT = PIT_QUEUE_M / this.circuit.pitLayout.lengthM;
  }

  private laneOffsetOf(point: THREE.Vector3, trackT: number): number {
    this.circuit.trackCurve.getPointAt(trackT, this._pos);
    this.circuit.trackCurve.getTangentAt(trackT, this._tangent).normalize();
    this._right.crossVectors(this._tangent, this._up).normalize();
    return point.sub(this._pos).dot(this._right);
  }

  private closestTrackT(p: THREE.Vector3): number {
    const samples = 2000;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < samples; i++) {
      this.circuit.trackCurve.getPointAt(i / samples, this._pos);
      const d = (this._pos.x - p.x) ** 2 + (this._pos.z - p.z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i / samples;
      }
    }
    return best;
  }

  private computeTrackCurvature(): number[] {
    // 800 sampel: hairpin tidak lagi "dihaluskan" jadi tikungan landai
    const count = 800;
    const out: number[] = new Array(count);
    const tPrev = new THREE.Vector3();
    const tNext = new THREE.Vector3();
    const cross = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      const tp = ((i - 1) / count + 1) % 1;
      const tn = (i + 1) / count % 1;
      this.circuit.trackCurve.getTangentAt(tp, tPrev).normalize();
      this.circuit.trackCurve.getTangentAt(tn, tNext).normalize();
      cross.crossVectors(tPrev, tNext);
      // Radian belok per 1 putaran penuh (dθ/dT); positif = belok kiri. Sim membaginya dengan panjang trek.
      out[i] = Math.atan2(cross.y, tPrev.dot(tNext)) / (2 / count);
    }
    return out;
  }

  /** `rebuild` = bangun ulang sirkuit yang sama, mis. papan nama tim berganti. */
  public loadCircuit(circuitId: CircuitId, rebuild = false): void {
    if (this.currentCircuitId === circuitId && !rebuild) return;
    this.scene.remove(this.circuit.group);
    for (const item of this.circuit.disposables) {
      item.dispose();
    }
    this.currentCircuitId = circuitId;
    this.circuit = buildCircuit(circuitId, QUALITY_PRESETS[this.quality].treeCount, QUALITY_PRESETS[this.quality].tyreRows);
    this.syncLiveryNumbers();
    this.scene.add(this.circuit.group);
    this.applyWetRoad();
    this.applyNight();
    this.buildPitCrew();
    this.simulation.circuitLengthMeters = CIRCUITS[circuitId].lengthMeters;
    this.simulation.trackHalfWidth = CIRCUITS[circuitId].trackWidth * 0.5;
    this.simulation.worldTrackLengthMeters = Math.max(350, this.circuit.trackCurve.getLength() * WORLD_SCALE);
    this.applyTrackGeometryToSim();
    this.simulation.reset();
    this.setCameraPreset(this.currentPreset);
    logger.info('Switched circuit', { circuitId, lengthMeters: CIRCUITS[circuitId].lengthMeters });
  }

  public setFocusDriver(driverId: number): void {
    this.focusDriverId = driverId;
  }

  public triggerCrashEffect(driverId: number): void {
    const car = this.circuit.cars.find((c) => c.id === driverId);
    if (!car) return;
    const drv = this.simulation.drivers.find((d) => d.id === driverId);
    const isHeavy = (drv?.airVelocity ?? 0) > 2;
    if (driverId === this.focusDriverId || drv?.isPlayer) {
      this.shakeTimer = isHeavy ? 0.55 : 0.28;
    }
    const maxSparks = isHeavy ? 24 : 12;
    let spawned = 0;
    for (let i = 0; i < this.sparkCount && spawned < maxSparks; i++) {
      if (this.sparkLife[i] <= 0) {
        this.sparkPos[i].copy(car.mesh.position).setY(car.mesh.position.y + 0.7);
        this.sparkVel[i].set(
          (Math.random() - 0.5) * 24,
          6 + Math.random() * 12,
          (Math.random() - 0.5) * 24
        );
        this.sparkLife[i] = 0.9;
        spawned++;
      }
    }
  }

  public setTimeOfDay(tod: TimeOfDay): void {
    this.timeOfDay = tod;
    this.applyAtmosphere(this.shownWet === true);
  }

  public setCameraPreset(preset: CameraPreset): void {
    this.currentPreset = preset;
    this.hasFollowPos = false;
    const targetFov = preset === 'onboard' ? 65 : preset === 'cockpit' ? COCKPIT_FOV : 48;
    if (this.camera.fov !== targetFov) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
    }
    const isInCar = preset === 'onboard' || preset === 'cockpit';
    this.setNear(isInCar ? ONBOARD_NEAR_M : DEFAULT_NEAR_M);
    if (isInCar || preset === 'chase') {
      this.isTransitioning = false;
      return;
    }
    if (preset === 'follow') {
      const leadCar = this.circuit.cars[0];
      this._camTargetLook.copy(leadCar.mesh.position);
      this._camTargetPos.set(
        leadCar.mesh.position.x - 16,
        14,
        leadCar.mesh.position.z + 20
      );
      this.isTransitioning = true;
      return;
    }

    if (preset === 'circuit') {
      const { centerX, centerZ, span } = this.circuit.bounds;
      this._camTargetLook.set(centerX, 0, centerZ);
      this._camTargetPos.set(centerX, span * 1.0, centerZ + span * 0.75);
      this.isTransitioning = true;
      return;
    }

    if (preset === 'pit') {
      // Dari sisi pit wall, setinggi di bawah atap teluk: melihat teluk tim mobil yang difokus
      const { pitLayout } = this.circuit;
      const team = this.simulation.drivers.find((d) => d.id === this.focusDriverId)?.teamIndex ?? 0;
      const x = pitLayout.bays[team].x;
      this._camTargetPos.set(x - 11, 4.4, pitLayout.laneZ - 3);
      this._camTargetLook.set(x, 1, pitLayout.laneZ + pitLayout.bayOffsetM);
      this.isTransitioning = true;
      return;
    }

    const camCfg = CIRCUITS[this.currentCircuitId].cameras[preset];
    this._camTargetPos.set(camCfg.pos[0], camCfg.pos[1], camCfg.pos[2]);
    this._camTargetLook.set(camCfg.target[0], camCfg.target[1], camCfg.target[2]);
    this.isTransitioning = true;
  }

  private setNear(near: number): void {
    if (this.camera.near === near) return;
    this.camera.near = near;
    this.camera.updateProjectionMatrix();
  }

  public adjustZoom(delta: number): number {
    this.isTransitioning = false;
    this._delta.copy(this.camera.position).sub(this.controls.target);
    const currentDist = this._delta.length();
    const scale = Math.max(0.5, 1 + delta);
    const nextDist = Math.max(
      this.controls.minDistance,
      Math.min(this.controls.maxDistance, currentDist * scale)
    );
    this._delta.setLength(nextDist);
    this.camera.position.copy(this.controls.target).add(this._delta);
    this.controls.update();
    return Math.round((80 / nextDist) * 100);
  }

  public panBy(dx: number, dz: number): void {
    this.isTransitioning = false;
    this._delta.set(dx, 0, dz);
    this.camera.position.add(this._delta);
    this.controls.target.add(this._delta);
  }

  public setQuality(preset: QualityPreset): void {
    if (this.quality === preset) return;
    this.quality = preset;
    const cfg = QUALITY_PRESETS[preset];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cfg.maxPixelRatio));
    if (this.renderer.shadowMap.enabled !== cfg.shadows) {
      this.renderer.shadowMap.enabled = cfg.shadows;
      // Shader perlu dikompilasi ulang saat bayangan dinyalakan/dimatikan
      this.scene.traverse((o) => {
        const mat = (o as THREE.Mesh).material;
        for (const m of Array.isArray(mat) ? mat : mat ? [mat] : []) m.needsUpdate = true;
      });
    }
    logger.info('Quality preset changed', { quality: preset });
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    document.addEventListener('visibilitychange', this.handleVisibility);
    this.canvas.addEventListener('webglcontextlost', this.handleContextLost);
    this.canvas.addEventListener('webglcontextrestored', this.handleContextRestored);
  }

  /** HP kehabisan memori GPU: simulasi & HUD tetap jalan, three.js memasang ulang semuanya saat konteks kembali. */
  private handleContextLost = (e: Event): void => {
    e.preventDefault();
    const { geometries, textures } = this.renderer.info.memory;
    logger.error('WebGL context lost', { circuitId: this.currentCircuitId, quality: this.quality, geometries, textures });
    this.onContextLost?.(true);
  };

  private handleContextRestored = (): void => {
    logger.warn('WebGL context restored');
    // Beban GPU diturunkan supaya tidak langsung terulang
    this.setQuality('ultra-light');
    this.onContextLost?.(false);
  };

  private handleResize = (): void => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
  };

  private handleVisibility = (): void => {
    this.isPaused = document.hidden;
    if (!this.isPaused) {
      this.lastTime = performance.now();
    }
  };

  private startLoop(): void {
    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick);
      if (this.isPaused) return;

      const dt = Math.min((now - this.lastTime) / 1000, 0.05);
      this.lastTime = now;

      this.onFrame?.(dt);
      this.updateCars(dt);
      this.updateCrashSparks(dt);
      if (this.looseWheelLife > 0) {
        this.looseWheelLife -= dt;
        this.looseWheelVel.y -= 18 * dt;
        this.looseWheelPos.addScaledVector(this.looseWheelVel, dt);
        if (this.looseWheelPos.y < 0.38) {
          this.looseWheelPos.y = 0.38;
          this.looseWheelVel.y = Math.abs(this.looseWheelVel.y) * 0.48;
          this.looseWheelVel.x *= 0.85;
          this.looseWheelVel.z *= 0.85;
        }
        this.looseWheelMesh.position.copy(this.looseWheelPos);
        this.looseWheelMesh.rotation.x += 12 * dt;
        this.looseWheelMesh.rotation.z += 7 * dt;
        if (this.looseWheelLife <= 0) this.looseWheelMesh.visible = false;
      }
      this.updateGuide();
      this.updateCockpit();
      this.updateCamera(dt);
      this.followShadow();
      this.renderer.render(this.scene, this.camera);
      if (this.currentPreset === 'onboard' || this.cockpitCar) {
        this.renderRearMirror3D();
      }

      this.frameCounter++;
      this.fpsAccum += dt;
      if (this.fpsAccum >= 0.5) {
        const fps = Math.round(this.frameCounter / this.fpsAccum);
        const drawCalls = this.renderer.info.render.calls;
        this.onStats?.({ fps, drawCalls });

        if (fps < 40 && this.quality !== 'ultra-light') {
          this.lowFpsSeconds += this.fpsAccum;
          if (this.lowFpsSeconds >= 2.0) {
            this.renderer.setPixelRatio(1.0);
            logger.warn('FPS below 40, pixelRatio capped to 1.0', { fps });
            this.lowFpsSeconds = 0;
          }
        } else {
          this.lowFpsSeconds = 0;
        }

        this.frameCounter = 0;
        this.fpsAccum = 0;
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public updateCarTyre(driverId: number, compound: TyreCompound): void {
    this.circuit.setCarTyreColor(driverId, TYRE_COLORS[compound]);
  }

  private updateCars(dt: number): void {
    this.simulation.step(dt);
    const trackCurve = this.circuit.trackCurve;
    const pitCurve = this.circuit.pitCurve;

    // Sinkronisasi visual cuaca basah & langit mendung
    const isWet = this.simulation.waterPct > 20;
    if (isWet !== this.shownWet) {
      this.applyAtmosphere(isWet);
      this.applyWetRoad();
    }
    const startLights = this.circuit.group.userData.startLightMat as THREE.MeshBasicMaterial | undefined;
    startLights?.color.setHex(this.simulation.racePhase === 'countdown' ? 0xff2a1f : 0x10d981);

    // Safety Car
    this.circuit.safetyCar.visible = this.simulation.safetyCarActive;
    if (this.simulation.safetyCarActive) {
      trackCurve.getPointAt(this.simulation.safetyCarT, this._pos);
      trackCurve.getTangentAt(this.simulation.safetyCarT, this._tangent).normalize();
      this.circuit.safetyCar.position.copy(this._pos);
      this._lookTarget.copy(this._pos).sub(this._tangent);
      this.circuit.safetyCar.lookAt(this._lookTarget);
    }

    const crewFrames = this.pitCrews.map((c) => c.update(this.simulation.drivers));

    for (let i = 0; i < this.circuit.cars.length; i++) {
      const car = this.circuit.cars[i];
      const driver = this.simulation.drivers[i];
      if (!driver) continue;
      const crewFrame = crewFrames[driver.teamIndex] ?? null;
      const crewServing = crewFrame !== null && this.pitCrews[driver.teamIndex].servedId === driver.id;

      if (driver.pitState !== 'track') {
        // Hidung mengikuti jalur melipir ke/dari teluk tim (selisih dua titik di jalur)
        const { pitLayout } = this.circuit;
        const eps = 0.5 / pitLayout.lengthM;
        pitCarPosition(pitCurve, pitLayout, driver.teamIndex, driver.pitT - eps, this._pos);
        pitCarPosition(pitCurve, pitLayout, driver.teamIndex, driver.pitT + eps, this._tangent).sub(this._pos).normalize();
        pitCarPosition(pitCurve, pitLayout, driver.teamIndex, driver.pitT, this._pos);
        // Dari lajur terakhir di trek bergeser halus ke jalan pit, bukan melompat
        if (driver.pitState === 'pit_in') {
          const fade = Math.max(0, 1 - (driver.pitT * pitLayout.lengthM) / PIT_ENTRY_BLEND_M);
          this._right.crossVectors(this._tangent, this._up).normalize();
          this._pos.addScaledVector(this._right, (driver.laneOffset - this.pitEntryLaneOffset) * fade * fade * (3 - 2 * fade));
        }
        // Diangkat jack kru pit saat diservis di box
        const jackLift = crewServing && driver.pitState === 'pit_box' ? PitCrew.liftMeters(crewFrame) : 0;
        car.mesh.position.set(this._pos.x, Math.max(0.2, this._pos.y) + jackLift, this._pos.z);
        if (crewServing) {
          // Pilihan ban berikutnya hanya berlaku selama servis; pemain lain tidak mengirim pilihan bannya
          const fittingNew = driver.pitState === 'pit_box' && crewFrame.newCompoundShown && !driver.isRemotePeer;
          this.circuit.setCarTyreColor(driver.id, TYRE_COLORS[fittingNew ? driver.nextTyre : driver.tyreCompound]);
        }
      } else {
        trackCurve.getPointAt(driver.trackT, this._pos);
        trackCurve.getTangentAt(driver.trackT, this._tangent).normalize();
        this._right.crossVectors(this._tangent, this._up).normalize();
        car.mesh.position.copy(this._pos).addScaledVector(this._right, driver.laneOffset);
        car.mesh.position.y =
          Math.max(0.2, car.mesh.position.y) + driver.airHeight - driver.fallDrop + SceneManager.tiltLift(driver);
      }

      this._lookTarget.copy(car.mesh.position).sub(this._tangent);
      car.mesh.lookAt(this._lookTarget);
      // Arah hidung di dunia untuk kamera (tanpa getaran benturan)
      car.mesh.userData.heading = Math.atan2(this._tangent.x, this._tangent.z) + (driver.pitState === 'track' ? driver.headingOffset : 0);
      const totalYaw = driver.headingOffset + driver.spinAngle;
      if (Math.abs(totalYaw) > 0.001) {
        car.mesh.rotateY(totalYaw);
      }
      // Dive/squat & roll bodi dari gaya g (mobil manual), ditambahkan ke efek tabrakan
      const sim = this.simulation;
      const isManual = sim.manualDriveEnabled && driver.id === sim.manualDriverId && sim.car.id === driver.id && driver.pitState === 'track';
      const pitch = driver.pitchAngle + (isManual ? sim.car.pitch : 0);
      const roll = driver.rollAngle + (isManual ? sim.car.roll : 0);
      if (Math.abs(pitch) > 0.001) {
        car.mesh.rotateX(pitch);
      }
      if (Math.abs(roll) > 0.001) {
        car.mesh.rotateZ(roll);
      }

      const drsFlap = car.mesh.userData.drsFlap as THREE.Object3D | undefined;
      if (drsFlap) {
        const target = isManual && sim.car.drs ? DRS_OPEN_RAD : 0;
        drsFlap.rotation.x += (target - drsFlap.rotation.x) * Math.min(1, dt * DRS_RATE);
      }

      // Visual kerusakan: bodi lecet menggelap, roda yang lepas hilang & terlempar, sasis miring
      const bodyMat = car.mesh.userData.bodyMat as THREE.MeshLambertMaterial | undefined;
      const baseColor = car.mesh.userData.baseColor as THREE.Color | undefined;
      if (bodyMat && baseColor) {
        bodyMat.color.copy(baseColor).lerp(this._scuffColor, driver.bodyDamage * 0.48);
      }
      const wheelsByKey = car.mesh.userData.wheelsByKey as Record<'fl' | 'fr' | 'rl' | 'rr', THREE.Group> | undefined;
      if (wheelsByKey) {
        // Selama kru melepas & memasang ban, roda di mobil disembunyikan (ban dibawa kru)
        const wheelsOff = crewServing && driver.pitState === 'pit_box' && !crewFrame.wheelOnCar;
        wheelsByKey.fl.visible = !wheelsOff && driver.detachedWheel !== 'fl';
        wheelsByKey.fr.visible = !wheelsOff && driver.detachedWheel !== 'fr';
        wheelsByKey.rl.visible = !wheelsOff && driver.detachedWheel !== 'rl';
        wheelsByKey.rr.visible = !wheelsOff && driver.detachedWheel !== 'rr';
      }
      const prevDet = this.prevDetachedState.get(driver.id) ?? 'none';
      if (prevDet === 'none' && driver.detachedWheel !== 'none') {
        this.looseWheelPos.copy(car.mesh.position).setY(car.mesh.position.y + 0.6);
        this.looseWheelVel.set(
          (Math.random() - 0.5) * 14 + driver.damagePullDir * 9,
          8 + Math.random() * 4,
          (Math.random() - 0.5) * 14
        );
        this.looseWheelLife = 2.6;
        this.looseWheelRing.material.color.setHex(TYRE_COLORS[driver.tyreCompound]);
        this.looseWheelMesh.visible = true;
      }
      this.prevDetachedState.set(driver.id, driver.detachedWheel);
      if (driver.detachedWheel !== 'none') {
        car.mesh.rotateZ(driver.damagePullDir * 0.14);
      }

      // Lampu merah belakang berkedip saat rusak / integrity mewajibkan masuk pit
      const rearWarnLight = car.mesh.userData.rearWarnLight as THREE.Mesh | undefined;
      if (rearWarnLight) {
        rearWarnLight.visible = RaceSimulation.mustPit(driver) && Math.floor(performance.now() / 160) % 2 === 0;
      }

      // Label nama 3 huruf di belakang mobil khusus USER ONLINE lain (membedakan dari AI)
      let peerTag = car.mesh.userData.peerTag as THREE.Sprite | undefined;
      if (driver.isRemotePeer) {
        const label = driver.code.slice(0, 3).toUpperCase() || 'PLR';
        if (!peerTag || car.mesh.userData.peerTagText !== label) {
          if (peerTag) {
            (peerTag.material as THREE.SpriteMaterial).map?.dispose();
            peerTag.material.dispose();
            car.mesh.remove(peerTag);
          }
          const c = document.createElement('canvas');
          c.width = 128;
          c.height = 48;
          const ctx = c.getContext('2d');
          if (ctx) {
            ctx.fillStyle = '#d97706';
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.roundRect(6, 6, 116, 36, 10);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 26px system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, 64, 25);
          }
          const tex = new THREE.CanvasTexture(c);
          const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
          peerTag = new THREE.Sprite(mat);
          peerTag.position.set(0, 1.58, 2.2);
          peerTag.scale.set(2.4, 0.9, 1);
          car.mesh.add(peerTag);
          car.mesh.userData.peerTag = peerTag;
          car.mesh.userData.peerTagText = label;
        }
        peerTag.visible = true;
      } else if (peerTag) {
        peerTag.visible = false;
      }

      // Efek roda berputar (spin) & roda depan belok kanan/kiri (diam di pit box)
      const spinners = car.mesh.userData.wheelSpinners as THREE.Group[] | undefined;
      if (spinners) {
        const spinDelta = (driver.speedKmh / 3.6 / 0.38) * dt;
        for (const sp of spinners) sp.rotation.x -= spinDelta;
      }
      const pivots = car.mesh.userData.frontPivots as THREE.Group[] | undefined;
      if (pivots) {
        // Sudut setir asli, dilebihkan supaya terlihat
        const targetSteer = isManual ? Math.max(-0.42, Math.min(0.42, sim.car.delta * 2.5)) : 0;
        for (const pv of pivots) {
          pv.rotation.y += (targetSteer - pv.rotation.y) * Math.min(1, dt * 14);
        }
      }
    }
  }


  /** Angkat mobil yang terguling/terjungkal agar ujung bodi tetap di atas permukaan (dulu menembus tanah). */
  private static tiltLift(driver: DriverState): number {
    // Titik terendah bodi yang diputar θ: setengah lebar·|sin θ| + tinggi·max(0, -cos θ) (mobil terbalik)
    const r = driver.rollAngle;
    const p = driver.pitchAngle;
    return (
      CAR_HALF_WIDTH_M * Math.abs(Math.sin(r)) +
      CAR_HALF_LENGTH_M * Math.abs(Math.sin(p)) +
      CAR_HEIGHT_M * Math.max(0, -Math.cos(r), -Math.cos(p))
    );
  }

  private updateCrashSparks(dt: number): void {
    let dirty = false;
    for (let i = 0; i < this.sparkCount; i++) {
      if (this.sparkLife[i] <= 0) continue;
      this.sparkLife[i] -= dt;
      this.sparkVel[i].y -= 24 * dt;
      this.sparkPos[i].addScaledVector(this.sparkVel[i], dt);
      const scale = Math.max(0.001, this.sparkLife[i] * 1.4);
      this._sparkDummy.position.copy(this.sparkPos[i]);
      this._sparkDummy.scale.setScalar(this.sparkLife[i] > 0 ? scale : 0.001);
      this._sparkDummy.updateMatrix();
      this.sparkMesh.setMatrixAt(i, this._sparkDummy.matrix);
      dirty = true;
    }
    if (dirty) this.sparkMesh.instanceMatrix.needsUpdate = true;
  }

  private renderRearMirror3D(): void {
    const car = this.circuit.cars.find((c) => c.id === this.focusDriverId) ?? this.circuit.cars[0];
    const heading: number = car.mesh.userData.heading ?? 0;
    this._tangent.set(Math.sin(heading), 0, Math.cos(heading));
    this._right.crossVectors(this._tangent, this._up).normalize();

    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setScissorTest(true);

    const canvasBox = this.canvas.getBoundingClientRect();
    /** Bingkai spion di HUD; gambar hanya di dalamnya (tanpa border) supaya tidak menimpa garis bingkai. */
    const hudRect = (elId: string): MirrorRect | null => {
      const el = document.getElementById(elId);
      if (!el) return null;
      const box = el.getBoundingClientRect();
      return {
        left: box.left - canvasBox.left + el.clientLeft,
        bottom: box.top - canvasBox.top + el.clientTop + el.clientHeight,
        width: el.clientWidth,
        height: el.clientHeight,
      };
    };

    const renderSlot = (rect: MirrorRect | null, sideSign: -1 | 1): void => {
      if (!rect || rect.width <= 0 || rect.height <= 0) return;

      this.rearCamera.aspect = rect.width / rect.height;
      this.rearCamera.updateProjectionMatrix();
      this.rearCamera.position.set(
        car.mesh.position.x + this._right.x * sideSign * MIRROR_SIDE_M - this._tangent.x * MIRROR_BACK_M,
        car.mesh.position.y + 1.15,
        car.mesh.position.z + this._right.z * sideSign * MIRROR_SIDE_M - this._tangent.z * MIRROR_BACK_M
      );
      this.rearCamera.lookAt(
        car.mesh.position.x - this._tangent.x * 34 + this._right.x * sideSign * 5.5,
        car.mesh.position.y + 0.85,
        car.mesh.position.z - this._tangent.z * 34 + this._right.z * sideSign * 5.5
      );

      const x = Math.round(rect.left);
      const y = Math.max(0, Math.round(canvasBox.height - rect.bottom));
      const mw = Math.round(rect.width);
      const mh = Math.round(rect.height);

      this.renderer.setScissor(x, y, mw, mh);
      this.renderer.setViewport(x, y, mw, mh);
      this.renderer.clearDepth();
      this.renderer.render(this.scene, this.rearCamera);
    };

    const inCockpit = this.cockpitCar !== null;
    renderSlot(inCockpit ? this.cockpitMirrorRect(car.mesh, -1, canvasBox) : hudRect('rearMirrorLeft'), -1);
    renderSlot(inCockpit ? this.cockpitMirrorRect(car.mesh, 1, canvasBox) : hudRect('rearMirrorRight'), 1);

    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, w, h);
  }

  /** Letak kaca spion kokpit di layar (px); kamera menempel di mobil, jadi kacanya selalu tegak lurus layar. */
  private cockpitMirrorRect(car: THREE.Group, side: -1 | 1, canvas: DOMRect): MirrorRect {
    const { x0, x1, y0, y1, z } = COCKPIT_MIRROR;
    this._pos.set(side * (side > 0 ? x0 : x1), y1, z).applyMatrix4(car.matrixWorld).project(this.camera);
    this._delta.set(side * (side > 0 ? x1 : x0), y0, z).applyMatrix4(car.matrixWorld).project(this.camera);
    const left = ((this._pos.x + 1) / 2) * canvas.width;
    const top = ((1 - this._pos.y) / 2) * canvas.height;
    const bottom = ((1 - this._delta.y) / 2) * canvas.height;
    return { left, bottom, width: ((this._delta.x + 1) / 2) * canvas.width - left, height: bottom - top };
  }

  private updateGuide(): void {
    const d = this.simulation.drivers.find((x) => x.id === this.focusDriverId);
    this.guideArrows.mesh.visible = this.showGuide && !this.introActive && d !== undefined;
    if (d && this.guideArrows.mesh.visible) {
      this.guideArrows.update(d.trackT, d.speedKmh / 3.6, (t) => this.simulation.guideSpeed(d, t));
    }
  }

  /** Pasang interior ke mobil fokus saat kamera kokpit aktif, kembalikan bodinya saat tidak. */
  private updateCockpit(): void {
    const active = this.currentPreset === 'cockpit' && !this.introActive;
    const car = active ? (this.circuit.cars.find((c) => c.id === this.focusDriverId) ?? this.circuit.cars[0]) : null;
    if ((car?.mesh ?? null) !== this.cockpitCar) {
      const setShell = (mesh: THREE.Group | null, visible: boolean) => {
        for (const part of (mesh?.userData.shell ?? []) as THREE.Mesh[]) part.visible = visible;
      };
      setShell(this.cockpitCar, true);
      this.cockpit.group.removeFromParent();
      this.cockpitCar = car?.mesh ?? null;
      setShell(this.cockpitCar, false);
      if (this.cockpitCar) this.cockpit.attach(this.cockpitCar);
    }
    const d = car && this.simulation.drivers.find((x) => x.id === car.id);
    if (!d) return;
    const phys = this.simulation.car;
    const live = phys.id === d.id && d.pitState === 'track';
    this.cockpit.update(live ? phys.steer : 0, {
      speedKmh: d.speedKmh,
      gear: live && phys.reverse ? 'R' : String(live ? phys.gear : autoGearFor(d.speedKmh)),
      rpm: live ? phys.rpm : 0,
      ersPct: d.ersBattery,
    });
  }

  private updateCamera(dt: number): void {
    if (this.introActive) {
      this.introElapsed += dt;
      const p = Math.min(1, this.introElapsed / this.introDuration);
      const ease = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;

      const car = this.circuit.cars.find((c) => c.id === this.focusDriverId) ?? this.circuit.cars[0];
      const driver = this.simulation.drivers.find((d) => d.id === car.id);
      const t = driver?.trackT ?? 0;
      this.circuit.trackCurve.getTangentAt(t, this._tangent).normalize();

      const onboardX = car.mesh.position.x + this._tangent.x * ONBOARD_FORWARD_M;
      const onboardY = car.mesh.position.y + ONBOARD_UP_M;
      const onboardZ = car.mesh.position.z + this._tangent.z * ONBOARD_FORWARD_M;

      const birdX = car.mesh.position.x + Math.sin(p * Math.PI) * 38;
      const birdY = car.mesh.position.y + 145;
      const birdZ = car.mesh.position.z + Math.cos(p * Math.PI) * 38;

      this.camera.position.set(
        birdX + (onboardX - birdX) * ease,
        birdY + (onboardY - birdY) * ease,
        birdZ + (onboardZ - birdZ) * ease
      );
      const targetFov = 48 + (65 - 48) * ease;
      if (Math.abs(this.camera.fov - targetFov) > 0.1) {
        this.camera.fov = targetFov;
        this.camera.updateProjectionMatrix();
      }
      this.controls.target.set(
        car.mesh.position.x + this._tangent.x * (ONBOARD_LOOK_AHEAD_M * ease),
        car.mesh.position.y + ONBOARD_LOOK_UP_M * ease,
        car.mesh.position.z + this._tangent.z * (ONBOARD_LOOK_AHEAD_M * ease)
      );
      // lookAt, bukan controls.update(): batas maxPolarAngle akan mengangkat kamera onboard
      this.camera.lookAt(this.controls.target);

      if (p >= 1) {
        this.introActive = false;
        this.setCameraPreset('onboard');
        this.onIntroComplete?.();
      }
      return;
    }

    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - dt);
    }
    const shakeAmt = this.shakeTimer > 0 ? this.shakeTimer * 1.4 : 0;
    const sx = shakeAmt > 0 ? (Math.random() - 0.5) * shakeAmt : 0;
    const sy = shakeAmt > 0 ? (Math.random() - 0.5) * shakeAmt : 0;

    if (this.currentPreset === 'chase') {
      const car = this.circuit.cars.find((c) => c.id === this.focusDriverId) ?? this.circuit.cars[0];
      const heading: number = car.mesh.userData.heading ?? 0;
      // Satu putaran halus mengikuti hidung mobil; jarak tetap, jadi kamera tidak mengayun ke luar lalu kembali
      this.chaseYaw = this.chaseId === car.id
        ? this.chaseYaw + wrapAngle(heading - this.chaseYaw) * (1 - Math.exp(-CHASE_YAW_PER_S * dt))
        : heading;
      this.chaseId = car.id;
      const dirX = Math.sin(this.chaseYaw);
      const dirZ = Math.cos(this.chaseYaw);
      const back = CHASE_BACK_M + CHASE_BACK_PER_KMH * (this.simulation.drivers.find((d) => d.id === car.id)?.speedKmh ?? 0);
      this.camera.position.set(
        car.mesh.position.x - dirX * back + sx,
        car.mesh.position.y + CHASE_UP_M + sy,
        car.mesh.position.z - dirZ * back
      );
      this.controls.target.set(
        car.mesh.position.x + dirX * CHASE_LOOK_AHEAD_M,
        car.mesh.position.y + 0.8,
        car.mesh.position.z + dirZ * CHASE_LOOK_AHEAD_M
      );
      this.camera.lookAt(this.controls.target);
      return;
    }

    if (this.currentPreset === 'onboard') {
      const car = this.circuit.cars.find((c) => c.id === this.focusDriverId) ?? this.circuit.cars[0];
      const driver = this.simulation.drivers.find((d) => d.id === car.id);
      const spd = driver?.speedKmh ?? 0;
      const targetFov = 65 + (Math.min(330, spd) / 330) * 17;
      if (Math.abs(this.camera.fov - targetFov) > 0.15) {
        this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 6);
        this.camera.updateProjectionMatrix();
      }
      // Kamera menempel di mobil: posisi & pandangan memakai arah hidung yang sama
      const heading: number = car.mesh.userData.heading ?? 0;
      const dirX = Math.sin(heading);
      const dirZ = Math.cos(heading);
      this.camera.position.set(
        car.mesh.position.x + dirX * ONBOARD_FORWARD_M + sx,
        car.mesh.position.y + ONBOARD_UP_M + sy,
        car.mesh.position.z + dirZ * ONBOARD_FORWARD_M
      );
      this.controls.target.set(
        car.mesh.position.x + dirX * ONBOARD_LOOK_AHEAD_M,
        car.mesh.position.y + ONBOARD_LOOK_UP_M,
        car.mesh.position.z + dirZ * ONBOARD_LOOK_AHEAD_M
      );
      this.camera.lookAt(this.controls.target);
      return;
    }

    if (this.cockpitCar) {
      // Kaku di dalam mobil, jadi ikut angguk dan miring bodi
      const mesh = this.cockpitCar;
      mesh.updateMatrixWorld();
      this.camera.position.set(...COCKPIT_EYE).applyMatrix4(mesh.matrixWorld);
      this.camera.position.x += sx * COCKPIT_SHAKE;
      this.camera.position.y += sy * COCKPIT_SHAKE;
      this.camera.quaternion.copy(mesh.quaternion).multiply(this.cockpitPitch);
      this.camera.updateMatrixWorld();
      return;
    }

    if (this.currentPreset === 'follow') {
      const leadPos = this.circuit.cars[0].mesh.position;
      if (this.hasFollowPos) {
        this._delta.copy(leadPos).sub(this._prevFollowPos);
        this.camera.position.add(this._delta);
        this.controls.target.add(this._delta);
      }
      this._prevFollowPos.copy(leadPos);
      this.hasFollowPos = true;
    }

    if (this.isTransitioning) {
      const lerpAlpha = Math.min(1, dt * 6);
      this.camera.position.lerp(this._camTargetPos, lerpAlpha);
      this.controls.target.lerp(this._camTargetLook, lerpAlpha);
      if (
        this.camera.position.distanceToSquared(this._camTargetPos) < 0.05 &&
        this.controls.target.distanceToSquared(this._camTargetLook) < 0.05
      ) {
        this.isTransitioning = false;
      }
    }

    this.controls.update();
  }

  public getTrackOutline2D(segments = 240): Array<{ x: number; z: number }> {
    const pts = this.circuit.trackCurve.getSpacedPoints(segments);
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    const span = Math.max(1, maxX - minX, maxZ - minZ);
    const padX = (span - (maxX - minX)) * 0.5;
    const padZ = (span - (maxZ - minZ)) * 0.5;
    return pts.map((p) => ({
      x: (p.x - minX + padX) / span,
      z: (p.z - minZ + padZ) / span,
    }));
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    document.removeEventListener('visibilitychange', this.handleVisibility);
    this.controls.dispose();
    this.sky.dispose();
    this.cockpit.dispose();
    this.guideArrows.dispose();
    this.sparkMesh.geometry.dispose();
    (this.sparkMesh.material as THREE.Material).dispose();
    for (const item of this.circuit.disposables) {
      item.dispose();
    }
    for (const mesh of [this.looseWheelMesh, this.looseWheelRing]) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
    this.renderer.dispose();
    logger.info('SceneManager disposed');
  }
}
