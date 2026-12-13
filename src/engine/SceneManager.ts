import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CameraPreset, QUALITY_PRESETS, QualityPreset, TYRE_COLORS } from '../core/config';
import { logger } from '../core/logger';
import { buildCircuit, BuiltCircuit } from './CircuitBuilder';
import { CIRCUITS, CircuitId } from './circuits';
import { RaceSimulation, TyreCompound } from './RaceSimulation';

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
  private readonly controls: OrbitControls;
  private renderer: THREE.WebGLRenderer;
  private circuit: BuiltCircuit;
  private simulation: RaceSimulation;
  private quality: QualityPreset;
  private currentCircuitId: CircuitId = 'monza';
  private currentPreset: CameraPreset = 'wide';
  private isTransitioning = false;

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
    this.scene.add(this.circuit.group);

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
  }

  public loadCircuit(circuitId: CircuitId): void {
    if (this.currentCircuitId === circuitId) return;
    this.scene.remove(this.circuit.group);
    for (const item of this.circuit.disposables) {
      item.dispose();
    }
    this.currentCircuitId = circuitId;
    this.circuit = buildCircuit(circuitId, QUALITY_PRESETS[this.quality].treeCount);
    this.scene.add(this.circuit.group);
    this.simulation.totalLaps = CIRCUITS[circuitId].totalLaps ?? 53;
    this.simulation.circuitLengthMeters = CIRCUITS[circuitId].lengthMeters;
    this.setCameraPreset(this.currentPreset);
    logger.info('Switched circuit', { circuitId, lengthMeters: CIRCUITS[circuitId].lengthMeters });
  }

  public setCameraPreset(preset: CameraPreset): void {
    this.currentPreset = preset;
    this.hasFollowPos = false;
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
      this.updateCamera(dt);
      this.renderer.render(this.scene, this.camera);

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
    (this.scene.background as THREE.Color).setHex(isWet ? 0x475569 : 0x8ec5e8);
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.color.setHex(isWet ? 0x475569 : 0x8ec5e8);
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

    for (let i = 0; i < this.circuit.cars.length; i++) {
      const car = this.circuit.cars[i];
      const driver = this.simulation.drivers[i];
      if (!driver) continue;

      if (driver.pitState !== 'track') {
        pitCurve.getPointAt(Math.min(1, Math.max(0, driver.pitT)), this._pos);
        pitCurve.getTangentAt(Math.min(1, Math.max(0, driver.pitT)), this._tangent).normalize();
        car.mesh.position.copy(this._pos);
      } else {
        trackCurve.getPointAt(driver.trackT, this._pos);
        trackCurve.getTangentAt(driver.trackT, this._tangent).normalize();
        this._right.crossVectors(this._tangent, this._up).normalize();
        car.mesh.position.copy(this._pos).addScaledVector(this._right, driver.laneOffset);
      }

      this._lookTarget.copy(car.mesh.position).sub(this._tangent);
      car.mesh.lookAt(this._lookTarget);
    }
  }

  private updateCamera(dt: number): void {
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

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    document.removeEventListener('visibilitychange', this.handleVisibility);
    this.controls.dispose();
    for (const item of this.circuit.disposables) {
      item.dispose();
    }
    this.renderer.dispose();
    logger.info('SceneManager disposed');
  }
}
