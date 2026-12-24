import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CameraPreset, F1_TEAMS, QUALITY_PRESETS, QualityPreset, TimeOfDay, TYRE_COLORS } from '../core/config';

/** Langit & cahaya per waktu (kering); hujan menggelapkan langit. */
const TIME_OF_DAY: Record<TimeOfDay, { sky: number; wetSky: number; hemi: number; hemiI: number; sun: number; sunI: number; sunPos: [number, number, number] }> = {
  day: { sky: 0x8ec5e8, wetSky: 0x475569, hemi: 0xffffff, hemiI: 0.95, sun: 0xfff7ed, sunI: 0.85, sunPos: [60, 110, 50] },
  afternoon: { sky: 0xf4a261, wetSky: 0x5b4a52, hemi: 0xffd6a5, hemiI: 0.75, sun: 0xff9f5a, sunI: 0.95, sunPos: [140, 35, 20] },
  night: { sky: 0x0b1020, wetSky: 0x080b14, hemi: 0x8fa8d8, hemiI: 0.42, sun: 0xc7d2fe, sunI: 0.35, sunPos: [-40, 90, -60] },
};
/** Kamera third person: jarak di belakang & tinggi di atas mobil (m). */
const CHASE_BACK_M = 7.5;
const CHASE_UP_M = 2.6;
const CHASE_LOOK_AHEAD_M = 8;
/** Setengah lebar (sampai sisi luar roda) & setengah panjang mobil (m): saat mobil terguling/terjungkal,
 * mobil diangkat sebesar proyeksi ini supaya ujung bodi tidak menembus tanah. */
const CAR_HALF_WIDTH_M = 1.2;
const CAR_HALF_LENGTH_M = 2.85;
/** Tinggi mobil sampai sayap belakang (m): saat terbalik, atap/sayap ada di bawah titik putar. */
const CAR_HEIGHT_M = 1.2;
import { logger } from '../core/logger';
import { buildCircuit, BuiltCircuit, drawLivery, liveryFor } from './CircuitBuilder';
import { CIRCUITS, CircuitId } from './circuits';
import { pitCarPosition, PIT_QUEUE_M } from './PitBays';
import { PitCrew } from './PitCrew';
import { DriverState, RaceSimulation, TyreCompound } from './RaceSimulation';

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
  private focusDriverId = 1;
  private isTransitioning = false;
  private shakeTimer = 0;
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

    this.scene.background = new THREE.Color(0x8ec5e8);
    this.scene.fog = new THREE.Fog(0x8ec5e8, 1500, 5500);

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
    this.circuit = buildCircuit(this.currentCircuitId, QUALITY_PRESETS[initialQuality].treeCount);
    this.syncLiveryNumbers();
    this.simulation.trackHalfWidth = CIRCUITS[this.currentCircuitId].trackWidth * 0.5;
    this.simulation.worldTrackLengthMeters = Math.max(350, this.circuit.trackCurve.getLength() * 0.65);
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

    const looseWheelGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.38, 10);
    looseWheelGeo.rotateZ(Math.PI / 2);
    const looseWheelMat = new THREE.MeshLambertMaterial({ color: 0x111827, flatShading: true });
    this.looseWheelMesh = new THREE.Mesh(looseWheelGeo, looseWheelMat);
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
    return renderer;
  }

  private setupLights(): void {
    const hemi = new THREE.HemisphereLight(0xffffff, 0x3f7d4d, 0.95);
    const dir = new THREE.DirectionalLight(0xfff7ed, 0.85);
    dir.position.set(60, 110, 50);
    this.scene.add(hemi, dir);
    this.hemiLight = hemi;
    this.sunLight = dir;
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
    return out;
  }

  /** Kirim kelengkungan & elevasi trek + posisi pintu masuk/keluar pit lane (dari geometri asli) ke simulasi. */
  private applyTrackGeometryToSim(): void {
    this.simulation.setTrackCurvature(this.computeTrackCurvature());
    this.simulation.setTrackElevation(this.computeTrackElevation());
    const pit = this.circuit.pitCurve;
    this.simulation.pitEntryT = this.closestTrackT(pit.getPointAt(0));
    this.simulation.pitExitT = this.closestTrackT(pit.getPointAt(1));
    // Offset lateral ujung pit lane: mobil masuk trek tepat di posisi itu, bukan di tengah jalan
    const exitPt = pit.getPointAt(1);
    this.circuit.trackCurve.getPointAt(this.simulation.pitExitT, this._pos);
    this.circuit.trackCurve.getTangentAt(this.simulation.pitExitT, this._tangent).normalize();
    this._right.crossVectors(this._tangent, this._up).normalize();
    this.simulation.pitExitLaneOffset = exitPt.sub(this._pos).dot(this._right);
    // Skala jarak sama dengan worldTrackLengthMeters (0.65 × panjang dunia)
    this.simulation.pitLaneLengthMeters = pit.getLength() * 0.65;
    this.simulation.pitBoxTs = this.circuit.pitLayout.bays.map((b) => b.boxT);
    this.simulation.pitQueueT = PIT_QUEUE_M / this.circuit.pitLayout.lengthM;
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

  public loadCircuit(circuitId: CircuitId): void {
    if (this.currentCircuitId === circuitId) return;
    this.scene.remove(this.circuit.group);
    for (const item of this.circuit.disposables) {
      item.dispose();
    }
    this.currentCircuitId = circuitId;
    this.circuit = buildCircuit(circuitId, QUALITY_PRESETS[this.quality].treeCount);
    this.syncLiveryNumbers();
    this.scene.add(this.circuit.group);
    this.buildPitCrew();
    this.simulation.circuitLengthMeters = CIRCUITS[circuitId].lengthMeters;
    this.simulation.trackHalfWidth = CIRCUITS[circuitId].trackWidth * 0.5;
    this.simulation.worldTrackLengthMeters = Math.max(350, this.circuit.trackCurve.getLength() * 0.65);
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
    const cfg = TIME_OF_DAY[tod];
    this.hemiLight.color.setHex(cfg.hemi);
    this.hemiLight.intensity = cfg.hemiI;
    this.sunLight.color.setHex(cfg.sun);
    this.sunLight.intensity = cfg.sunI;
    this.sunLight.position.set(...cfg.sunPos);
  }

  public setCameraPreset(preset: CameraPreset): void {
    this.currentPreset = preset;
    this.hasFollowPos = false;
    const targetFov = preset === 'onboard' ? 65 : 48;
    if (this.camera.fov !== targetFov) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
    }
    if (preset === 'onboard' || preset === 'chase') {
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
      this._camTargetPos.set(centerX, span * 0.82, centerZ + span * 0.65);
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
    logger.info('Quality preset changed', { quality: preset });
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    document.addEventListener('visibilitychange', this.handleVisibility);
  }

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
      this.updateCamera(dt);
      this.renderer.render(this.scene, this.camera);
      if (this.currentPreset === 'onboard') {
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
    const tod = TIME_OF_DAY[this.timeOfDay];
    const skyHex = isWet ? tod.wetSky : tod.sky;
    (this.scene.background as THREE.Color).setHex(skyHex);
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.color.setHex(skyHex);
    }
    this.circuit.asphaltMat.color.setHex(isWet ? 0x161b24 : 0x2b3240);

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
      const totalYaw = driver.headingOffset + driver.spinAngle;
      if (Math.abs(totalYaw) > 0.001) {
        car.mesh.rotateY(totalYaw);
      }
      if (Math.abs(driver.pitchAngle) > 0.001) {
        car.mesh.rotateX(driver.pitchAngle);
      }
      if (Math.abs(driver.rollAngle) > 0.001) {
        car.mesh.rotateZ(driver.rollAngle);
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
        const isManual = this.simulation.manualDriveEnabled && driver.id === this.simulation.manualDriverId;
        const targetSteer = isManual && driver.pitState === 'track' ? -this.simulation.manualSteer * 0.42 : 0;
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
    const driver = this.simulation.drivers.find((d) => d.id === car.id);
    const t = driver?.trackT ?? 0;
    this.circuit.trackCurve.getTangentAt(t, this._tangent).normalize();
    this._right.crossVectors(this._tangent, this._up).normalize();

    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setScissorTest(true);

    const renderSlot = (elId: string, sideSign: -1 | 1): void => {
      const el = document.getElementById(elId);
      if (!el) return;
      const box = el.getBoundingClientRect();
      const canvasBox = this.canvas.getBoundingClientRect();
      // Gambar hanya di dalam bingkai (tanpa border), relatif ke kanvas, supaya tidak menimpa garis bingkai
      const rect = {
        left: box.left - canvasBox.left + el.clientLeft,
        bottom: box.top - canvasBox.top + el.clientTop + el.clientHeight,
        width: el.clientWidth,
        height: el.clientHeight,
      };
      if (rect.width <= 0 || rect.height <= 0) return;

      this.rearCamera.aspect = rect.width / rect.height;
      this.rearCamera.updateProjectionMatrix();
      this.rearCamera.position.set(
        car.mesh.position.x + this._right.x * sideSign * 1.15 - this._tangent.x * 0.6,
        car.mesh.position.y + 1.15,
        car.mesh.position.z + this._right.z * sideSign * 1.15 - this._tangent.z * 0.6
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

    renderSlot('rearMirrorLeft', -1);
    renderSlot('rearMirrorRight', 1);

    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, w, h);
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

      const onboardX = car.mesh.position.x - this._tangent.x * 0.85;
      const onboardY = car.mesh.position.y + 1.48;
      const onboardZ = car.mesh.position.z - this._tangent.z * 0.85;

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
        car.mesh.position.x + this._tangent.x * (18 * ease),
        car.mesh.position.y + 0.35 * ease,
        car.mesh.position.z + this._tangent.z * (18 * ease)
      );
      this.controls.update();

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
      const driver = this.simulation.drivers.find((d) => d.id === car.id);
      this.circuit.trackCurve.getTangentAt(driver?.trackT ?? 0, this._tangent).normalize();
      // Ikuti arah hidung mobil (heading), dihaluskan supaya tidak goyang
      const yaw = (driver?.headingOffset ?? 0) * 0.7;
      const dirX = this._tangent.x * Math.cos(yaw) + this._tangent.z * Math.sin(yaw);
      const dirZ = -this._tangent.x * Math.sin(yaw) + this._tangent.z * Math.cos(yaw);
      const k = Math.min(1, dt * 8);
      this.camera.position.x += (car.mesh.position.x - dirX * CHASE_BACK_M - this.camera.position.x) * k + sx;
      this.camera.position.y += (car.mesh.position.y + CHASE_UP_M - this.camera.position.y) * k + sy;
      this.camera.position.z += (car.mesh.position.z - dirZ * CHASE_BACK_M - this.camera.position.z) * k;
      this.controls.target.set(
        car.mesh.position.x + dirX * CHASE_LOOK_AHEAD_M,
        car.mesh.position.y + 0.8,
        car.mesh.position.z + dirZ * CHASE_LOOK_AHEAD_M
      );
      this.controls.update();
      return;
    }

    if (this.currentPreset === 'onboard') {
      const car = this.circuit.cars.find((c) => c.id === this.focusDriverId) ?? this.circuit.cars[0];
      const driver = this.simulation.drivers.find((d) => d.id === car.id);
      const t = driver?.trackT ?? 0;
      const spd = driver?.speedKmh ?? 0;
      const targetFov = 65 + (Math.min(330, spd) / 330) * 17;
      if (Math.abs(this.camera.fov - targetFov) > 0.15) {
        this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 6);
        this.camera.updateProjectionMatrix();
      }
      this.circuit.trackCurve.getTangentAt(t, this._tangent).normalize();
      const headYaw = (driver?.headingOffset ?? 0) * 0.5;
      const cosY = Math.cos(headYaw);
      const sinY = Math.sin(headYaw);
      const lookDirX = this._tangent.x * cosY + this._tangent.z * sinY;
      const lookDirZ = -this._tangent.x * sinY + this._tangent.z * cosY;
      this.camera.position.set(
        car.mesh.position.x - lookDirX * 0.85 + sx,
        car.mesh.position.y + 1.48 + sy,
        car.mesh.position.z - lookDirZ * 0.85
      );
      this.controls.target.set(
        car.mesh.position.x + lookDirX * 18,
        car.mesh.position.y + 0.35,
        car.mesh.position.z + lookDirZ * 18
      );
      this.controls.update();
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

  public getTrackOutline2D(segments = 80): Array<{ x: number; z: number }> {
    const pts = this.circuit.trackCurve.getPoints(segments);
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
    this.sparkMesh.geometry.dispose();
    (this.sparkMesh.material as THREE.Material).dispose();
    for (const item of this.circuit.disposables) {
      item.dispose();
    }
    this.renderer.dispose();
    logger.info('SceneManager disposed');
  }
}
