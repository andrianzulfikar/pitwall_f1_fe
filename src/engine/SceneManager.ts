import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CameraPreset, F1_TEAMS, QUALITY_PRESETS, QualityPreset, TimeOfDay, TYRE_COLORS } from '../core/config';

/** Kamera third person: jarak di belakang & tinggi di atas mobil (m). */
const CHASE_BACK_M = 7.5;
const CHASE_UP_M = 2.6;
const CHASE_LOOK_AHEAD_M = 8;
/** Layar HP: pandangan sedikit lebih ke bawah supaya mobil naik dan tidak tertutup panel instrumen. */
const SHORT_SCREEN_PX = 480;
const CHASE_LOOK_UP_SHORT_M = 0;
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
const HELMET_FOV = 66;
/** Kamera yang menempel di mobil. */
const isInCarPreset = (p: CameraPreset): p is 'helmet' | 'onboard' | 'cockpit' => p === 'helmet' || p === 'onboard' || p === 'cockpit';
/** Getaran benturan diperkecil di kokpit: interior hanya berjarak setengah meter dari mata. */
const COCKPIT_SHAKE = 0.12;
/** Kamera spion di samping sayap belakang (luar ban) supaya bodi sendiri tidak menutupi pandangan. */
const MIRROR_SIDE_M = 1.45;
const MIRROR_BACK_M = 2.3;
const MIRROR_FAR_M = 450;
/** Konteks yang hilang sesingkat ini setelah halaman tampil lagi dianggap dibuang di latar belakang. */
const BACKGROUND_LOSS_MS = 5000;
/** Kaca spion helm hanya puluhan piksel: benda yang lebih jauh tidak terbaca, tetapi tetap membebani HP. */
const HELMET_MIRROR_FAR_M = 200;
/** Bukaan flap DRS (rad) & laju animasinya (~0,15 s). */
const DRS_OPEN_RAD = 0.65;
const DRS_RATE = 20;
/** Setengah lebar (sampai sisi luar roda) & setengah panjang mobil (m): saat mobil terguling/terjungkal,
 * mobil diangkat sebesar proyeksi ini supaya ujung bodi tidak menembus tanah. */
const CAR_HALF_WIDTH_M = 1.2;
const CAR_HALF_LENGTH_M = 2.85;
/** Tinggi mobil sampai sayap belakang (m): saat terbalik, atap/sayap ada di bawah titik putar. */
const CAR_HEIGHT_M = 1.2;
/** Detail kecil mobil hanya digambar sedekat ini (m). */
const FINE_DETAIL_M = 32;
import { logger } from '../core/logger';
import { drawLivery, FRONT_TYRE_WIDTH_M, liveryFor, tyreRingGeometry, wheelGeometry } from './CarModel';
import { Showroom } from './Showroom';
import { buildCircuit, BuiltCircuit } from './CircuitBuilder';
import { CIRCUITS, CircuitId } from './circuits';
import { autoGearFor, wrapAngle } from './CarPhysics';
import { Cockpit, COCKPIT_EYE, COCKPIT_MIRROR, COCKPIT_PITCH_RAD, HELMET_EYE, HELMET_MIRROR, HELMET_PITCH_RAD } from './Cockpit';
import { GuideArrows } from './GuideArrows';
import { createRain, rainIntensity } from './Rain';
import { PostFx } from './PostFx';
import { Reflections } from './Reflections';
import { Ripples } from './Ripples';
import { SunShadows } from './Shadows';
import { createSteam } from './Steam';
import { surfaceUniforms } from './Surface';
import { pitCarPosition } from './PitBays';
import { PitCrew } from './PitCrew';
import { ATMOSPHERE, createSky } from './Sky';
import { AutoQuality, GraphicsChoice } from './AutoQuality';
import { DriverState, KERB_WIDTH_M, RaceSimulation, TyreCompound, WORLD_SCALE } from './RaceSimulation';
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
  private shadowsHeavy = false;
  private timeOfDay: TimeOfDay = 'day';
  private hemiLight!: THREE.HemisphereLight;
  private readonly sun = new SunShadows();
  private readonly sky = createSky();
  private readonly rain = createRain();
  private readonly steam = createSteam();
  /** Bloom, fokus, dan warna; null = belum dipakai atau tidak didukung HP. */
  private post: PostFx | null = null;
  /** Diatur tingkat grafik (AutoQuality). */
  private postAllowed = true;
  /** Bayangan dan pantulan dunia; diatur tingkat grafik. */
  private worldFxAllowed = true;
  private reflections: Reflections | null = null;
  private ripples: Ripples | null = null;
  /** Langkah waktu adegan bingkai ini; 0 = jeda. */
  private sceneDt = 0;
  private readonly sunDir = new THREE.Vector3(0, 1, 0);
  private readonly sunColor = new THREE.Color();
  private shownWet: boolean | null = null;
  private focusDriverId = 1;
  private isTransitioning = false;
  private shakeTimer = 0;
  private chaseYaw = 0;
  private chaseId = -1;
  /** Offset lateral pintu masuk pit terhadap garis tengah trek (m). */
  private pitEntryLaneOffset = 0;
  private readonly cockpit = new Cockpit();
  private readonly helmetPitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), HELMET_PITCH_RAD);
  private readonly cockpitPitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), COCKPIT_PITCH_RAD);
  /** Mobil yang bodinya sedang diganti interior kokpit. */
  private cockpitCar: THREE.Group | null = null;
  /** Kamera belakang helm: memakai roda kemudi kokpit, bodi mobil tetap terlihat. */
  private helmetView = false;
  private readonly guideArrows = new GuideArrows();
  /** Panah gas/rem di racing line untuk mobil yang difokus; diatur main.ts tiap frame. */
  public showGuide = false;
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
  private visibleSince = performance.now();
  private reportedLevel = -1;
  private rafId = 0;
  private lastTime = performance.now();
  private frameCounter = 0;
  private fpsAccum = 0;
  /** Garasi menu utama; selama ada, sirkuit tidak digambar. */
  private showroom: Showroom | null = null;
  /** Bingkai pertama tetap menggambar sirkuit supaya shadernya terpasang. */
  private circuitDrawn = false;
  private onStats?: (stats: PerfStats) => void;
  /** GPU mencabut gambar (`true`) atau sudah mengembalikannya (`false`). */
  public onContextLost?: (lost: boolean) => void;
  private onFrame?: (dt: number) => void;
  /** Tingkat grafik berganti, oleh pemain atau otomatis. */
  public onQuality?: (preset: QualityPreset) => void;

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
    private readonly autoQuality: AutoQuality,
    onStats?: (stats: PerfStats) => void,
    onFrame?: (dt: number) => void
  ) {
    this.canvas = canvas;
    this.simulation = simulation;
    const { step } = autoQuality;
    // shortcut: jumlah pohon dan ban pembatas mengikuti tingkat saat sirkuit dibangun; bangun ulang bila perbedaannya terlihat pemain
    const initialQuality = step.preset;
    this.quality = initialQuality;
    this.worldFxAllowed = step.worldFx;
    this.postAllowed = step.post;
    this.onStats = onStats;
    this.onFrame = onFrame;

    this.scene.fog = new THREE.Fog(0xffffff, 600, 6500);
    this.scene.add(this.sky.mesh, this.guideArrows.mesh, this.rain.mesh, this.steam.mesh);

    this.camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.5, 6000);
    this.rearCamera = new THREE.PerspectiveCamera(58, 240 / 72, 0.5, MIRROR_FAR_M);
    this.renderer = this.createRenderer();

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
    this.applyDetail();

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

  private createRenderer(): THREE.WebGLRenderer {
    const { preset, maxPixelRatio, worldFx } = this.autoQuality.step;
    const renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      // Tidak bisa diubah lagi setelah dibuat, padahal kualitas bisa naik dari Rendah
      antialias: !this.autoQuality.lowMemory,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxPixelRatio));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    // Beberapa tahap per bingkai: hitungan draw call dijumlahkan, bukan hanya tahap terakhir
    renderer.info.autoReset = false;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.shadowMap.enabled = worldFx && QUALITY_PRESETS[preset].cascades > 0;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    return renderer;
  }

  private setupLights(): void {
    this.hemiLight = new THREE.HemisphereLight();
    this.scene.add(this.hemiLight);
    this.sun.addTo(this.scene);
    this.sun.setCount(this.worldFxAllowed ? QUALITY_PRESETS[this.quality].cascades : 0);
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
    this.sunColor.setHex(a.sun);
    this.sunDir.set(...a.sunDir).normalize();
    this.sun.setSun(a.sun, a.sunI, this.sunDir);
    this.steam.sunDir.copy(this.sunDir);
    surfaceUniforms.uSky.value.setHex(a.horizon);
    surfaceUniforms.uKey.value = this.timeOfDay === 'night' ? 0.8 : wet ? 0.3 : 0.5;
    surfaceUniforms.uPuddle.value = wet ? 1 : 0;
    this.applyNight();
  }

  private applyNight(): void {
    this.circuit?.night.set(this.timeOfDay === 'night', this.shownWet === true);
  }

  private applyWetRoad(): void {
    this.circuit?.asphaltMat.color.setHex(this.shownWet ? 0xe4ddd4 : 0xffffff);
  }

  /** Pusat bayangan, pantulan, dan riak. Kamera penonton jauh dari mobil: ikuti titik yang dilihat. */
  private fxCenter(): THREE.Vector3 {
    const preset = this.currentPreset;
    const follows = preset === 'chase' || preset === 'follow' || isInCarPreset(preset);
    return follows ? this.focusCar().mesh.position : this.controls.target;
  }

  private focusCar(): BuiltCircuit['cars'][number] {
    return this.circuit.cars.find((c) => c.id === this.focusDriverId) ?? this.circuit.cars[0];
  }

  /** Pantulan dunia dan riak air untuk bingkai berikutnya. Sesudah adegan utama: peta bayangan harus memuat mobil fokus. */
  private updateWorldFx(): void {
    const cfg = QUALITY_PRESETS[this.quality];
    // Pantulan menunggu bingkai tanpa bayangan jauh, supaya bebannya rata
    if (cfg.reflectionPx > 0 && !this.shadowsHeavy && this.worldFxAllowed && PostFx.supported(this.renderer)) {
      this.reflections ??= new Reflections(cfg.reflectionPx, cfg.reflectionEvery);
      this.reflections.update(this.renderer, this.scene, this.focusCar().mesh, [this.focusCar().mesh, this.rain.mesh, this.steam.mesh, this.guideArrows.mesh]);
    }
    const watery = this.shownWet === true || CIRCUITS[this.currentCircuitId].harborWater === true;
    if (watery && this.quality !== 'ultra-light' && PostFx.supported(this.renderer)) {
      this.ripples ??= new Ripples();
      this.ripples.update(this.renderer, this.sceneDt, this.fxCenter(), this.circuit.cars, rainIntensity(this.simulation.rainPct));
    }
  }

  /** Bayangan dan pantulan sesuai kualitas; daftar lampu yang berubah membuat three.js memasang ulang shader. */
  private applyWorldFx(): void {
    const cascades = this.worldFxAllowed ? QUALITY_PRESETS[this.quality].cascades : 0;
    this.sun.setCount(cascades);
    this.reflections?.dispose();
    this.reflections = null;
    if (this.renderer.shadowMap.enabled === cascades > 0) return;
    this.renderer.shadowMap.enabled = cascades > 0;
    this.scene.traverse((o) => {
      const mat = (o as THREE.Mesh).material;
      for (const m of Array.isArray(mat) ? mat : mat ? [mat] : []) m.needsUpdate = true;
    });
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
    this.pitCrews = pitLayout.bays.map(({ boxT, offsetM }, i) => {
      const pos = pitCarPosition(pitCurve, pitLayout, i + 1, boxT, new THREE.Vector3());
      const tangent = pitCurve.getTangentAt(boxT).normalize();
      const crew = new PitCrew(i + 1, boxT, offsetM > 0 ? 1 : -1, pos, tangent, F1_TEAMS[Math.floor(i / 2)].color, disposables);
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
    this.simulation.pitBayOffsets = this.circuit.pitLayout.bays.map((b) => b.offsetM);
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
    this.post?.setCars(this.circuit.cars);
    this.sun.refresh();
    this.applyDetail();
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
    this.post?.cut();
    this.sun.refresh();
    const targetFov = preset === 'onboard' ? 65 : preset === 'cockpit' ? COCKPIT_FOV : preset === 'helmet' ? HELMET_FOV : 48;
    if (this.camera.fov !== targetFov) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
    }
    const isInCar = isInCarPreset(preset);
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
      // Dari sisi pit wall, setinggi di bawah atap teluk: melihat teluk mobil yang difokus
      const { pitLayout } = this.circuit;
      const { x, offsetM } = pitLayout.bays[(this.focusDriverId ?? 1) - 1];
      this._camTargetPos.set(x - 11, 4.4, pitLayout.laneZ + (offsetM > 0 ? -3 : 3));
      this._camTargetLook.set(x, 1, pitLayout.laneZ + offsetM);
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

  public get activeQuality(): QualityPreset {
    return this.quality;
  }

  /** Pilihan grafik pemain; saat balapan tingkatnya tetap disesuaikan dengan kemampuan perangkat. */
  public setGraphics(choice: GraphicsChoice): void {
    this.autoQuality.choose(choice);
    this.applyQuality();
  }

  private applyQuality(): void {
    const { preset, maxPixelRatio, worldFx, post } = this.autoQuality.step;
    const fxChanged = this.quality !== preset || this.worldFxAllowed !== worldFx;
    this.quality = preset;
    this.worldFxAllowed = worldFx;
    this.postAllowed = post;
    this.applyDetail();
    if (fxChanged) this.applyWorldFx();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxPixelRatio));
    this.reportQuality();
    logger.info('Graphics level changed', { quality: preset, level: this.autoQuality.level });
  }

  private reportQuality(): void {
    this.reportedLevel = this.autoQuality.savedLevel;
    this.onQuality?.(this.autoQuality.step.preset);
  }

  /** Ultra-Light: tanpa detail permukaan, rumput, dan pascaproses. */
  private applyDetail(): void {
    const on = this.quality !== 'ultra-light';
    surfaceUniforms.uDetail.value = on ? 1 : 0;
    for (const mesh of this.circuit.scatter) mesh.visible = on;
    if (!this.postAllowed) {
      this.post?.dispose();
      this.post = null;
    }
    if (!on) {
      this.ripples?.dispose();
      this.ripples = null;
    }
  }

  /** Jarak fokus (m) untuk kamera penonton; 0 untuk kamera mengemudi, supaya tikungan di depan tetap tajam. */
  private focusDistance(): number {
    const preset = this.currentPreset;
    if (preset === 'chase' || isInCarPreset(preset)) return 0;
    return this.camera.position.distanceTo(this.controls.target);
  }

  private renderScene(): void {
    this.renderer.info.reset();
    if (this.quality !== 'ultra-light' && this.postAllowed && PostFx.supported(this.renderer)) {
      if (!this.post) {
        this.post = new PostFx();
        this.post.setCars(this.circuit.cars);
      }
      const clear = this.shownWet !== true && this.timeOfDay !== 'night';
      this.post.render(this.renderer, this.scene, this.camera, {
        focusM: this.focusDistance(),
        dt: this.sceneDt,
        sunDir: this.sunDir,
        sunColor: this.sunColor,
        rays: clear ? (this.timeOfDay === 'afternoon' ? 0.5 : 0.28) : 0,
        heat: clear ? 1 : 0,
        cars: this.circuit.cars,
      });
    } else {
      this.renderer.render(this.scene, this.camera);
    }
    this.updateWorldFx();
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
    // Beban GPU diturunkan supaya tidak langsung terulang; dicatat sekarang karena konteksnya belum tentu kembali.
    // Browser juga membuang konteks halaman yang tidak dilihat: itu bukan tanda memori HP ini kurang
    this.autoQuality.outOfMemory(!document.hidden && performance.now() - this.visibleSince > BACKGROUND_LOSS_MS);
    this.reportQuality();
    this.onContextLost?.(true);
  };

  private handleContextRestored = (): void => {
    logger.warn('WebGL context restored');
    this.applyQuality();
    this.onContextLost?.(false);
  };

  /** Tampilkan garasi menu utama menggantikan sirkuit; `panel` = porsi kiri layar yang tertutup UI. */
  public setShowroom(on: boolean, driverId = 1, carNumber = driverId, tyreColor: number = TYRE_COLORS.S, panel = 0): void {
    if (on !== (this.showroom !== null)) {
      this.showroom?.dispose();
      this.showroom = on ? new Showroom() : null;
      this.showroom?.resize(window.innerWidth, window.innerHeight);
      this.controls.enabled = !on;
      this.frameCounter = 0;
      this.fpsAccum = 0;
      this.autoQuality.restart();
    }
    this.showroom?.setCar(driverId, carNumber, tyreColor);
    this.showroom?.setPanel(panel);
  }

  private handleResize = (): void => {
    this.showroom?.resize(window.innerWidth, window.innerHeight);
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
  };

  private handleVisibility = (): void => {
    this.isPaused = document.hidden;
    if (!this.isPaused) {
      this.lastTime = this.visibleSince = performance.now();
    }
  };

  private drawCircuit(dt: number): void {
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
    this.shadowsHeavy = this.sun.follow(this.fxCenter());
    this.updateRain(dt);
    this.updateSteam(dt);
    this.renderScene();
    if (this.currentPreset === 'onboard' || this.cockpitCar) {
      this.renderRearMirror3D();
    }
  }

  private startLoop(): void {
    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick);
      if (this.isPaused) return;

      const elapsed = (now - this.lastTime) / 1000;
      const dt = Math.min(elapsed, 0.05);
      this.lastTime = now;

      this.onFrame?.(dt);
      if (!this.showroom || !this.circuitDrawn) {
        this.drawCircuit(dt);
        this.circuitDrawn = true;
      }
      if (this.showroom) {
        this.showroom.update(dt);
        this.renderer.info.reset();
        this.showroom.render(this.renderer);
      }

      this.frameCounter++;
      // Satu bingkai macet (memuat, memasang shader) tidak boleh langsung menurunkan kualitas
      this.fpsAccum += Math.min(elapsed, 0.25);
      if (this.fpsAccum >= 0.5) {
        const fps = Math.round(this.frameCounter / this.fpsAccum);
        const drawCalls = this.renderer.info.render.calls;
        this.onStats?.({ fps, drawCalls });

        if (!this.showroom && this.autoQuality.sample(fps, this.fpsAccum)) {
          this.applyQuality();
          // Mengubah ukuran mengosongkan kanvas: gambar lagi supaya tidak ada kedipan hitam
          this.renderScene();
        } else if (this.reportedLevel !== this.autoQuality.savedLevel) {
          this.reportQuality();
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
      const crewFrame = crewFrames[driver.id - 1] ?? null;
      const crewServing = crewFrame !== null && this.pitCrews[driver.id - 1].servedId === driver.id;

      if (driver.pitState !== 'track') {
        // Hidung mengikuti jalur melipir ke/dari teluknya (selisih dua titik di jalur)
        const { pitLayout } = this.circuit;
        const eps = 0.5 / pitLayout.lengthM;
        pitCarPosition(pitCurve, pitLayout, driver.id, driver.pitT - eps, this._pos);
        pitCarPosition(pitCurve, pitLayout, driver.id, driver.pitT + eps, this._tangent).sub(this._pos).normalize();
        pitCarPosition(pitCurve, pitLayout, driver.id, driver.pitT, this._pos);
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

      (car.mesh.userData.fine as THREE.Mesh).visible = this.quality !== 'ultra-light' && car.mesh.position.distanceTo(this.camera.position) < FINE_DETAIL_M;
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
      this.rearCamera.far = this.cockpitCar && this.helmetView ? HELMET_MIRROR_FAR_M : MIRROR_FAR_M;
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
    // Kotak hujan mengikuti kamera utama, jadi tidak digambar di spion
    this.rain.mesh.visible = false;
    renderSlot(inCockpit ? this.cockpitMirrorRect(car.mesh, -1, canvasBox) : hudRect('rearMirrorLeft'), -1);
    renderSlot(inCockpit ? this.cockpitMirrorRect(car.mesh, 1, canvasBox) : hudRect('rearMirrorRight'), 1);

    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, w, h);
  }

  /** Letak kaca spion kokpit di layar (px); kamera menempel di mobil, jadi kacanya selalu tegak lurus layar. */
  private cockpitMirrorRect(car: THREE.Group, side: -1 | 1, canvas: DOMRect): MirrorRect {
    const { x0, x1, y0, y1, z } = this.helmetView ? HELMET_MIRROR : COCKPIT_MIRROR;
    this._pos.set(side * (side > 0 ? x0 : x1), y1, z).applyMatrix4(car.matrixWorld).project(this.camera);
    this._delta.set(side * (side > 0 ? x1 : x0), y0, z).applyMatrix4(car.matrixWorld).project(this.camera);
    const left = ((this._pos.x + 1) / 2) * canvas.width;
    const top = ((1 - this._pos.y) / 2) * canvas.height;
    const bottom = ((1 - this._delta.y) / 2) * canvas.height;
    return { left, bottom, width: ((this._delta.x + 1) / 2) * canvas.width - left, height: bottom - top };
  }

  /** Hujan mengikuti simulasi: beku saat jeda, tidak turun di dalam terowongan untuk kamera yang menempel mobil. */
  private updateRain(dt: number): void {
    const sim = this.simulation;
    const online = sim.onlineDriverId !== null || sim.onlineSpectating;
    const preset = this.currentPreset;
    let covered = false;
    if (preset === 'follow' || preset === 'chase' || isInCarPreset(preset)) {
      for (const d of sim.drivers) if (d.id === this.focusDriverId) covered = sim.isInTunnel(d.trackT);
    }
    this.rain.update(!online && sim.speedMultiplier <= 0 ? 0 : dt, this.camera, rainIntensity(sim.rainPct), this.quality);
    if (covered) this.rain.mesh.visible = false;
  }

  /** Riak air dan uap; beku saat jeda seperti hujan. */
  private updateSteam(dt: number): void {
    const sim = this.simulation;
    const online = sim.onlineDriverId !== null || sim.onlineSpectating;
    const step = !online && sim.speedMultiplier <= 0 ? 0 : dt;
    this.sceneDt = step;
    surfaceUniforms.uTime.value += step;
    const light = this.timeOfDay === 'night' ? 0.5 : this.shownWet ? 0.75 : 0.95;
    this.steam.update(step, this.circuit.cars, sim.drivers, this.camera, this.shownWet === true, sim.trackHalfWidth + KERB_WIDTH_M, light);
  }

  private updateGuide(): void {
    const d = this.simulation.drivers.find((x) => x.id === this.focusDriverId);
    this.guideArrows.mesh.visible = this.showGuide && d !== undefined;
    if (d && this.guideArrows.mesh.visible) {
      this.guideArrows.update(d.trackT, d.speedKmh / 3.6, (t) => this.simulation.guideSpeed(d, t));
    }
  }

  /** Pasang interior ke mobil fokus saat kamera kokpit aktif, kembalikan bodinya saat tidak. */
  private updateCockpit(): void {
    const helmet = this.currentPreset === 'helmet';
    const active = helmet || this.currentPreset === 'cockpit';
    const car = active ? (this.circuit.cars.find((c) => c.id === this.focusDriverId) ?? this.circuit.cars[0]) : null;
    if ((car?.mesh ?? null) !== this.cockpitCar || helmet !== this.helmetView) {
      this.helmetView = helmet;
      const setShell = (mesh: THREE.Group | null, visible: boolean) => {
        for (const part of (mesh?.userData.shell ?? []) as THREE.Mesh[]) part.visible = visible;
      };
      const setHands = (mesh: THREE.Group | null, visible: boolean) => {
        if (mesh) (mesh.userData.hands as THREE.Mesh).visible = visible;
      };
      setShell(this.cockpitCar, true);
      setHands(this.cockpitCar, true);
      this.cockpit.group.removeFromParent();
      this.cockpitCar = car?.mesh ?? null;
      if (!helmet) setShell(this.cockpitCar, false);
      setHands(this.cockpitCar, false);
      if (this.cockpitCar) this.cockpit.attach(this.cockpitCar, helmet);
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
        car.mesh.position.y + (window.innerHeight <= SHORT_SCREEN_PX ? CHASE_LOOK_UP_SHORT_M : 0.8),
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
      this.camera.position.set(...(this.helmetView ? HELMET_EYE : COCKPIT_EYE)).applyMatrix4(mesh.matrixWorld);
      this.camera.position.x += sx * COCKPIT_SHAKE;
      this.camera.position.y += sy * COCKPIT_SHAKE;
      this.camera.quaternion.copy(mesh.quaternion).multiply(this.helmetView ? this.helmetPitch : this.cockpitPitch);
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
    this.showroom?.dispose();
    this.sky.dispose();
    this.rain.dispose();
    this.steam.dispose();
    this.post?.dispose();
    this.reflections?.dispose();
    this.ripples?.dispose();
    this.sun.dispose();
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
