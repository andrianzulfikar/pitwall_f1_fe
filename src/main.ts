import './style.css';
import { CameraPreset, kAppVersionLabel, QualityPreset } from './core/config';
import { GamepadController } from './core/GamepadController';
import { installGlobalErrorHandlers, logger } from './core/logger';
import { ErsMode, PaceMode, RaceSimulation, TyreCompound } from './engine/RaceSimulation';
import { SceneManager } from './engine/SceneManager';
import { RaceHud } from './features/hud/RaceHud';

const SAVE_STORAGE_KEY = 'pitwall_f1_save_v1';
const CAMERA_ORDER: CameraPreset[] = ['line', 'wide', 'follow', 'pit', 'paddock', 'circuit'];
const PACE_ORDER: PaceMode[] = ['save', 'balanced', 'push'];
const ERS_ORDER: ErsMode[] = ['harvest', 'auto', 'overtake'];
const TYRE_ORDER: TyreCompound[] = ['S', 'M', 'H'];

installGlobalErrorHandlers();

const canvas = document.getElementById('race-canvas') as HTMLCanvasElement;
const fpsBadge = document.getElementById('fpsBadge')!;
const drawCallBadge = document.getElementById('drawCallBadge')!;
const gamepadBadge = document.getElementById('gamepadBadge')!;
const zoomLabel = document.getElementById('zoomLabel')!;
const versionBadge = document.getElementById('versionBadge')!;
const qualitySelect = document.getElementById('qualitySelect') as HTMLSelectElement;
const touchDriverCode = document.getElementById('touchDriverCode')!;
const leftPanel = document.querySelector('.left-panel')!;
const rightPanel = document.querySelector('.right-panel')!;

versionBadge.textContent = kAppVersionLabel;

let hud: RaceHud;
let sceneManager: SceneManager;
let currentCamIndex = 1;
let lastActiveSpeed = 1;

const sim = new RaceSimulation(
  (radioMsg) => hud?.showRadio(radioMsg),
  (driverId, compound) => sceneManager?.updateCarTyre(driverId, compound)
);

function setCameraByPreset(preset: CameraPreset): void {
  currentCamIndex = CAMERA_ORDER.indexOf(preset);
  document.querySelectorAll('.cam-btn').forEach((b) => {
    b.classList.toggle('active', (b as HTMLButtonElement).dataset.cam === preset);
  });
  sceneManager.setCameraPreset(preset);
}

function switchActiveDriver(dir: -1 | 1): void {
  const teamDrivers = sim.drivers.filter((d) => d.isPlayer);
  const idx = teamDrivers.findIndex((d) => d.id === hud.selectedDriverId);
  const nextIdx = (idx + dir + teamDrivers.length) % teamDrivers.length;
  hud.selectedDriverId = teamDrivers[nextIdx].id;
  touchDriverCode.textContent = `#${teamDrivers[nextIdx].carNumber}`;
  hud.render();
}

function stepSelectedPace(dir: -1 | 1): void {
  const d = sim.drivers.find((x) => x.id === hud.selectedDriverId);
  if (!d) return;
  const next = Math.max(0, Math.min(PACE_ORDER.length - 1, PACE_ORDER.indexOf(d.pace) + dir));
  sim.setDriverPace(d.id, PACE_ORDER[next]);
  hud.render();
}

function stepSelectedErs(dir: -1 | 1): void {
  const d = sim.drivers.find((x) => x.id === hud.selectedDriverId);
  if (!d) return;
  const next = Math.max(0, Math.min(ERS_ORDER.length - 1, ERS_ORDER.indexOf(d.ersMode) + dir));
  sim.setDriverErs(d.id, ERS_ORDER[next]);
  hud.render();
}

const gamepad = new GamepadController({
  onConnectionChange: (connected) => {
    gamepadBadge.textContent = connected ? 'PS4: Ready' : 'PS4: Off';
    gamepadBadge.classList.toggle('gamepad-on', connected);
    hud?.showRadio({
      speaker: 'System · Controller',
      lap: sim.getLeaderLap(),
      text: connected
        ? 'DualShock 4 terhubung! L1/R1 pilih mobil, D-Pad atur Pace/ERS, X untuk Box.'
        : 'Controller PS4 terputus.',
    });
  },
  onSwitchDriver: switchActiveDriver,
  onStepPace: stepSelectedPace,
  onStepErs: stepSelectedErs,
  onToggleBox: () => {
    sim.toggleBoxRequest(hud.selectedDriverId);
    hud.render();
  },
  onCycleTyre: () => {
    const d = sim.drivers.find((x) => x.id === hud.selectedDriverId);
    if (!d) return;
    const next = (TYRE_ORDER.indexOf(d.nextTyre) + 1) % TYRE_ORDER.length;
    sim.setDriverNextTyre(d.id, TYRE_ORDER[next]);
    hud.render();
  },
  onCycleCamera: () => {
    const next = (currentCamIndex + 1) % CAMERA_ORDER.length;
    setCameraByPreset(CAMERA_ORDER[next]);
  },
  onTogglePause: () => {
    if (sim.speedMultiplier > 0) {
      lastActiveSpeed = sim.speedMultiplier;
      sim.speedMultiplier = 0;
    } else {
      sim.speedMultiplier = lastActiveSpeed;
    }
    hud.syncSpeedButtons();
  },
  onCameraPan: (dx, dz) => sceneManager.panBy(dx, dz),
  onCameraZoom: (delta) => {
    zoomLabel.textContent = `${sceneManager.adjustZoom(delta)}%`;
  },
});

sceneManager = new SceneManager(
  canvas,
  sim,
  'balanced',
  ({ fps, drawCalls }) => {
    fpsBadge.textContent = `${fps} FPS`;
    drawCallBadge.textContent = `${drawCalls} DC`;
    hud.render();
  },
  (dt) => gamepad.poll(dt)
);

hud = new RaceHud(sim);

document.querySelectorAll<HTMLButtonElement>('.cam-btn').forEach((btn) => {
  btn.addEventListener('click', () => setCameraByPreset(btn.dataset.cam as CameraPreset));
});

document.getElementById('zoomInBtn')!.addEventListener('click', () => {
  zoomLabel.textContent = `${sceneManager.adjustZoom(-0.12)}%`;
});

document.getElementById('zoomOutBtn')!.addEventListener('click', () => {
  zoomLabel.textContent = `${sceneManager.adjustZoom(0.12)}%`;
});

document.getElementById('saveBtn')!.addEventListener('click', () => {
  localStorage.setItem(SAVE_STORAGE_KEY, sim.serialize());
  hud.showRadio({
    speaker: 'System · Save',
    lap: sim.getLeaderLap(),
    text: 'Progres balapan tersimpan di browser.',
  });
  logger.info('Race state saved to localStorage');
});

document.getElementById('loadBtn')!.addEventListener('click', () => {
  const raw = localStorage.getItem(SAVE_STORAGE_KEY);
  if (!raw || !sim.deserialize(raw)) {
    hud.showRadio({
      speaker: 'System · Load',
      lap: sim.getLeaderLap(),
      text: 'Belum ada data simpanan yang valid.',
    });
    return;
  }
  hud.render();
  logger.info('Race state loaded from localStorage');
});

qualitySelect.addEventListener('change', () => {
  sceneManager.setQuality(qualitySelect.value as QualityPreset);
});

// Mobile Touch Controls & Drawers
document.getElementById('toggleTimingBtn')!.addEventListener('click', () => {
  leftPanel.classList.toggle('drawer-open');
});
document.getElementById('toggleTeamBtn')!.addEventListener('click', () => {
  rightPanel.classList.toggle('drawer-open');
});
document.getElementById('toggleTouchBtn')!.addEventListener('click', () => {
  document.body.classList.toggle('force-touch');
});
document.getElementById('fullscreenBtn')!.addEventListener('click', () => {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.().catch(() => {});
  }
});

document.getElementById('touchDriverBtn')!.addEventListener('click', () => switchActiveDriver(1));
document.getElementById('touchCamBtn')!.addEventListener('click', () => {
  setCameraByPreset(CAMERA_ORDER[(currentCamIndex + 1) % CAMERA_ORDER.length]);
});
document.getElementById('touchPaceDownBtn')!.addEventListener('click', () => stepSelectedPace(-1));
document.getElementById('touchPaceUpBtn')!.addEventListener('click', () => stepSelectedPace(1));
document.getElementById('touchErsBtn')!.addEventListener('click', () => {
  const d = sim.drivers.find((x) => x.id === hud.selectedDriverId);
  if (!d) return;
  const next = (ERS_ORDER.indexOf(d.ersMode) + 1) % ERS_ORDER.length;
  sim.setDriverErs(d.id, ERS_ORDER[next]);
  hud.render();
});
document.getElementById('touchBoxBtn')!.addEventListener('click', () => {
  sim.toggleBoxRequest(hud.selectedDriverId);
  hud.render();
});

logger.info('Pitwall F1 Mobile Touch HUD ready');
