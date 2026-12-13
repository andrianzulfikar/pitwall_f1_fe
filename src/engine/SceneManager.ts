import * as THREE from 'three';
import { CameraPreset, QUALITY_PRESETS, QualityPreset, TYRE_COLORS } from '../core/config';
import { logger } from '../core/logger';
import { buildMonzaCircuit, BuiltCircuit } from './CircuitBuilder';
import { RaceSimulation, TyreCompound } from './RaceSimulation';
import monzaData from './circuits/monza.json';

export interface PerfStats {
  fps: number;
  drawCalls: number;
}

/**
 * Mengelola WebGLRenderer, kamera 6 preset, zero-allocation render loop,
 * auto-pause saat tab tersembunyi, dan disposal GPU.
 */
export class SceneManager {
  private readonly canvas: HTMLCanvasElement;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private circuit: BuiltCircuit;
  private simulation: RaceSimulation;
  private quality: QualityPreset;
  private currentPreset: CameraPreset = 'wide';
  private zoomFactor = 1.0;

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

  private isDragging = false;
  private dragOffsetX = 0;
  private dragOffsetZ = 0;
  private lastPointerX = 0;
  private lastPointerY = 0;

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
    this.scene.fog = new THREE.Fog(0x8ec5e8, 180, 420);

    this.camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.5, 650);
    this.renderer = this.createRenderer(initialQuality);

    this.setupLights();
    this.circuit = buildMonzaCircuit(QUALITY_PRESETS[initialQuality].treeCount);
    this.scene.add(this.circuit.group);

    this.setCameraPreset('wide');
    this.bindEvents();
    this.startLoop();

    logger.info('SceneManager initialized', { quality: initialQuality });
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

  public setCameraPreset(preset: CameraPreset): void {
    this.currentPreset = preset;
    this.dragOffsetX = 0;
    this.dragOffsetZ = 0;
    if (preset === 'follow') return;

    const camCfg = monzaData.cameras[preset];
    this._camTargetPos.set(camCfg.pos[0], camCfg.pos[1], camCfg.pos[2]);
    this._camTargetLook.set(camCfg.target[0], camCfg.target[1], camCfg.target[2]);
  }

  public adjustZoom(delta: number): number {
    this.zoomFactor = Math.max(0.55, Math.min(1.8, this.zoomFactor + delta));
    return Math.round(this.zoomFactor * 100);
  }

  public panBy(dx: number, dz: number): void {
    this.dragOffsetX += dx;
    this.dragOffsetZ += dz;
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

    this.canvas.addEventListener('pointerdown', (e) => {
      this.isDragging = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    });
    window.addEventListener('pointerup', () => {
      this.isDragging = false;
    });
    window.addEventListener('pointermove', (e) => {
      if (!this.isDragging) return;
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      this.dragOffsetX -= dx * 0.14;
      this.dragOffsetZ -= dy * 0.14;
    });
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.adjustZoom(e.deltaY > 0 ? 0.08 : -0.08);
      },
      { passive: false }
    );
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

        // Dynamic Resolution Scaling (Aturan Anti-Lag #1)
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
      const leadCar = this.circuit.cars[0];
      this._camTargetLook.copy(leadCar.mesh.position);
      this._camTargetPos.set(
        leadCar.mesh.position.x - 16 * this.zoomFactor,
        14 * this.zoomFactor,
        leadCar.mesh.position.z + 20 * this.zoomFactor
      );
    } else {
      const camCfg = monzaData.cameras[this.currentPreset];
      this._camTargetLook.set(
        camCfg.target[0] + this.dragOffsetX,
        camCfg.target[1],
        camCfg.target[2] + this.dragOffsetZ
      );
      this._camTargetPos.set(
        camCfg.target[0] + this.dragOffsetX + (camCfg.pos[0] - camCfg.target[0]) * this.zoomFactor,
        camCfg.pos[1] * this.zoomFactor,
        camCfg.target[2] + this.dragOffsetZ + (camCfg.pos[2] - camCfg.target[2]) * this.zoomFactor
      );
    }

    const lerpAlpha = Math.min(1, dt * 6);
    this.camera.position.lerp(this._camTargetPos, lerpAlpha);
    this.camera.lookAt(this._camTargetLook);
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    document.removeEventListener('visibilitychange', this.handleVisibility);
    for (const item of this.circuit.disposables) {
      item.dispose();
    }
    this.renderer.dispose();
    logger.info('SceneManager disposed');
  }
}
