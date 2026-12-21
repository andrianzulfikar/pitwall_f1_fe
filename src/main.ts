import './style.css';
import { AudioManager } from './core/AudioManager';
import { CameraPreset, F1_TEAMS, kAppVersionLabel, QualityPreset } from './core/config';
import { GamepadController } from './core/GamepadController';
import { installGlobalErrorHandlers, logger } from './core/logger';
import { CircuitId } from './engine/circuits';
import { ErsMode, PaceMode, RaceSimulation, TyreCompound } from './engine/RaceSimulation';
import { SceneManager } from './engine/SceneManager';
import { RaceHud } from './features/hud/RaceHud';
import { OnlineLobby } from './features/lobby/OnlineLobby';
import { ConnectRoomOptions, MultiplayerService } from './services/MultiplayerService';

const SAVE_STORAGE_KEY = 'pitwall_f1_save_v1';
const CAMERA_ORDER: CameraPreset[] = ['line', 'wide', 'follow', 'onboard', 'pit', 'paddock', 'circuit'];
const PACE_ORDER: PaceMode[] = ['save', 'balanced', 'push'];
const ERS_ORDER: ErsMode[] = ['harvest', 'auto', 'overtake'];
const TYRE_ORDER: TyreCompound[] = ['S', 'M', 'H', 'I', 'W'];

installGlobalErrorHandlers();

const canvas = document.getElementById('race-canvas') as HTMLCanvasElement;
const fpsBadge = document.getElementById('fpsBadge')!;
const drawCallBadge = document.getElementById('drawCallBadge')!;
const netBadge = document.getElementById('netBadge')!;
const onlineBtn = document.getElementById('onlineBtn')!;
const spectateBtn = document.getElementById('spectateBtn')!;
const gamepadBadge = document.getElementById('gamepadBadge')!;
const zoomLabel = document.getElementById('zoomLabel')!;
const versionBadge = document.getElementById('versionBadge')!;
const qualitySelect = document.getElementById('qualitySelect') as HTMLSelectElement;
const circuitSelect = document.getElementById('circuitSelect') as HTMLSelectElement;
const rainBtn = document.getElementById('rainBtn')!;
const scBtn = document.getElementById('scBtn')!;
const manualBtn = document.getElementById('manualBtn')!;
const soundBtn = document.getElementById('soundBtn')!;
const restartBtn = document.getElementById('restartBtn')!;
const audio = new AudioManager();
const touchDriverCode = document.getElementById('touchDriverCode')!;
const leftPanel = document.querySelector('.left-panel')!;
const rightPanel = document.querySelector('.right-panel')!;

versionBadge.textContent = kAppVersionLabel;

let hud: RaceHud;
let sceneManager: SceneManager;
let currentCamIndex = 1;
let lastActiveSpeed = 1;
const mp = new MultiplayerService();
const driveInput = {
  kbLeft: false,
  kbRight: false,
  kbGas: false,
  kbBrake: false,
  touchLeft: false,
  touchRight: false,
  touchGas: false,
  touchBrake: false,
  gpSteer: 0,
  gpGas: 0,
  gpBrake: 0,
};

let lastStartLights = 0;
let lastPhase = 'countdown';
let lastPitState = 'track';
let lastErsMode = 'auto';
let brakeSfxCooldown = 0;

const sim = new RaceSimulation(
  (radioMsg) => hud?.showRadio(radioMsg),
  (driverId, compound) => sceneManager?.updateCarTyre(driverId, compound),
  (driverId) => {
    sceneManager?.triggerCrashEffect(driverId);
    if (driverId === hud?.selectedDriverId || sim.drivers.find((d) => d.id === driverId)?.isPlayer) {
      audio.playSfx('crash_impact', 0.65);
    }
  }
);

function setCameraByPreset(preset: CameraPreset): void {
  currentCamIndex = CAMERA_ORDER.indexOf(preset);
  document.querySelectorAll('.cam-btn').forEach((b) => {
    b.classList.toggle('active', (b as HTMLButtonElement).dataset.cam === preset);
  });
  if (hud) {
    hud.isOnboardCam = preset === 'onboard';
    hud.render();
  }
  sceneManager.setCameraPreset(preset);
}

function switchActiveDriver(dir: -1 | 1): void {
  const teamDrivers = sim.drivers.filter((d) => d.isPlayer);
  const idx = teamDrivers.findIndex((d) => d.id === hud.selectedDriverId);
  const nextIdx = (idx + dir + teamDrivers.length) % teamDrivers.length;
  hud.selectedDriverId = teamDrivers[nextIdx].id;
  touchDriverCode.textContent = `#${teamDrivers[nextIdx].carNumber}`;
  sceneManager.setFocusDriver(hud.selectedDriverId);
  hud.render();
}

function stepSelectedPace(dir: -1 | 1): void {
  const d = sim.drivers.find((x) => x.id === hud.selectedDriverId);
  if (!d) return;
  const next = Math.max(0, Math.min(PACE_ORDER.length - 1, PACE_ORDER.indexOf(d.pace) + dir));
  sim.setDriverPace(d.id, PACE_ORDER[next]);
  mp.sendCommand(d.id, 'pace', PACE_ORDER[next]);
  hud.render();
}

function stepSelectedErs(dir: -1 | 1): void {
  const d = sim.drivers.find((x) => x.id === hud.selectedDriverId);
  if (!d) return;
  const next = Math.max(0, Math.min(ERS_ORDER.length - 1, ERS_ORDER.indexOf(d.ersMode) + dir));
  sim.setDriverErs(d.id, ERS_ORDER[next]);
  mp.sendCommand(d.id, 'ers', ERS_ORDER[next]);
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
    mp.sendCommand(hud.selectedDriverId, 'box');
    hud.render();
  },
  onCycleTyre: () => {
    const d = sim.drivers.find((x) => x.id === hud.selectedDriverId);
    if (!d) return;
    const next = (TYRE_ORDER.indexOf(d.nextTyre) + 1) % TYRE_ORDER.length;
    sim.setDriverNextTyre(d.id, TYRE_ORDER[next]);
    mp.sendCommand(d.id, 'tyre', TYRE_ORDER[next]);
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
  onManualDrive: (steer, throttle, brake) => {
    driveInput.gpSteer = steer;
    driveInput.gpGas = throttle;
    driveInput.gpBrake = brake;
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
  (dt) => {
    gamepad.poll(dt);
    const kbSteer = (driveInput.kbRight || driveInput.touchRight ? 1 : 0) - (driveInput.kbLeft || driveInput.touchLeft ? 1 : 0);
    const steer = kbSteer !== 0 ? kbSteer : driveInput.gpSteer;
    const throttle = driveInput.kbGas || driveInput.touchGas ? 1 : driveInput.gpGas;
    const brake = driveInput.kbBrake || driveInput.touchBrake ? 1 : driveInput.gpBrake;
    sim.setManualInput(hud.selectedDriverId, steer, throttle, brake);

    // Sinkronisasi Audio SFX & Pitch Mesin dengan state balap
    if (sim.racePhase === 'countdown' && sim.startLights > lastStartLights) {
      audio.playSfx('start_beep', 0.45);
    }
    lastStartLights = sim.startLights;
    if (lastPhase === 'countdown' && sim.racePhase === 'racing') {
      audio.playSfx('lights_out', 0.65);
    } else if (lastPhase === 'racing' && sim.racePhase === 'finished') {
      audio.playSfx('checkered_flag', 0.7);
    }
    lastPhase = sim.racePhase;

    brakeSfxCooldown = Math.max(0, brakeSfxCooldown - dt);
    const activeDriver = sim.drivers.find((d) => d.id === hud.selectedDriverId);
    if (activeDriver) {
      if (lastPitState === 'track' && activeDriver.pitState !== 'track') {
        audio.playSfx('pit_stop', 0.6);
      }
      lastPitState = activeDriver.pitState;

      if (activeDriver.ersMode === 'overtake' && lastErsMode !== 'overtake') {
        audio.playSfx('ers_boost', 0.45);
      }
      lastErsMode = activeDriver.ersMode;

      if (brake > 0.5 && activeDriver.speedKmh > 90 && brakeSfxCooldown <= 0 && sim.speedMultiplier > 0) {
        audio.playSfx('brake_screech', 0.35);
        brakeSfxCooldown = 1.2;
      }

      audio.updateEngine(activeDriver.speedKmh, sim.racePhase === 'racing' && sim.speedMultiplier > 0);
    }
    audio.updateRain(sim.waterPct > 20 && sim.speedMultiplier > 0);
  }
);

hud = new RaceHud(sim);
hud.onCommand = (driverId, action, val) => mp.sendCommand(driverId, action, val);

const onlineLobbyOverlay = document.getElementById('onlineLobbyOverlay')!;
const inviteToast = document.getElementById('inviteToast')!;

function leaveLiveRace(): void {
  mp.disconnect();
  sim.isRemoteControlled = false;
  sim.setPlayerTeam(0);
  netBadge.textContent = 'Offline';
  netBadge.classList.remove('gamepad-on');
  onlineBtn.textContent = 'Online';
}

async function joinLiveRace(mode: 'player' | 'spectator', opts?: ConnectRoomOptions): Promise<string | null> {
  if (opts?.circuitId && opts.circuitId !== circuitSelect.value) {
    const cid = opts.circuitId as CircuitId;
    circuitSelect.value = cid;
    sceneManager.loadCircuit(cid);
  }

  netBadge.textContent = 'Connecting...';
  try {
    const roomId = await mp.connect(
      mode,
      sim,
      (status) => {
        if (status.role === 'player') {
          const teamName = F1_TEAMS[status.teamIndex]?.name ?? `Tim ${status.teamIndex + 1}`;
          netBadge.textContent = `${teamName} (${status.activePlayers}/10)`;
          netBadge.classList.add('gamepad-on');
          onlineBtn.textContent = 'Lobby';
        } else if (status.role === 'spectator') {
          netBadge.textContent = `Spectator (${status.spectators})`;
          netBadge.classList.add('gamepad-on');
          onlineBtn.textContent = 'Lobby';
        } else {
          netBadge.textContent = 'Offline';
          netBadge.classList.remove('gamepad-on');
          onlineBtn.textContent = 'Online';
        }
      },
      (driverId, compound) => sceneManager.updateCarTyre(driverId, compound),
      opts
    );
    return roomId;
  } catch (err) {
    logger.error('Multiplayer connection failed', { err: String(err) });
    netBadge.textContent = 'Offline (Err)';
    sim.isRemoteControlled = false;
    return null;
  }
}

const onlineLobby = new OnlineLobby(onlineLobbyOverlay, inviteToast, mp, {
  onCreateOrJoin: ({ mode, roomId, circuitId, createNew }) =>
    joinLiveRace(mode, { roomId, circuitId, createNew }),
  onLeaveRace: leaveLiveRace,
  getCurrentCircuit: () => (circuitSelect.value as CircuitId) || 'monza',
});

onlineBtn.addEventListener('click', () => {
  void onlineLobby.open();
});
spectateBtn.addEventListener('click', () => {
  if (mp.isConnected()) {
    leaveLiveRace();
  } else {
    void joinLiveRace('spectator');
  }
});
onlineLobby.handleIncomingUrlInvite();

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

circuitSelect.addEventListener('change', () => {
  const id = circuitSelect.value as CircuitId;
  sceneManager.loadCircuit(id);
  hud.render();
});

rainBtn.addEventListener('click', () => {
  const on = sim.toggleRain();
  rainBtn.classList.toggle('rain-on', on);
  hud.render();
});

scBtn.addEventListener('click', () => {
  const on = sim.toggleSafetyCar();
  scBtn.classList.toggle('warn-on', on);
  hud.render();
});

soundBtn.addEventListener('click', () => {
  audio.unlock();
  audio.setEnabled(!audio.enabled);
  soundBtn.textContent = audio.enabled ? 'Sound: On' : 'Sound: Off';
  soundBtn.classList.toggle('manual-on', audio.enabled);
});

const unlockAudioGesture = () => audio.unlock();
document.addEventListener('touchstart', unlockAudioGesture, { passive: true });
document.addEventListener('pointerdown', unlockAudioGesture, { passive: true });
document.addEventListener('click', unlockAudioGesture, { passive: true });
document.addEventListener('keydown', unlockAudioGesture);

manualBtn.addEventListener('click', () => {
  sim.manualDriveEnabled = !sim.manualDriveEnabled;
  manualBtn.textContent = sim.manualDriveEnabled ? 'Manual: On' : 'Manual: Off';
  manualBtn.classList.toggle('manual-on', sim.manualDriveEnabled);
});

const restartRace = () => {
  sim.reset();
  hud.render();
};
restartBtn.addEventListener('click', restartRace);
document.getElementById('raceAgainBtn')!.addEventListener('click', restartRace);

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
async function enterLandscapeFullscreen(): Promise<void> {
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen?.();
    }
    const orientation = screen.orientation as unknown as { lock?: (mode: string) => Promise<void> };
    await orientation?.lock?.('landscape');
  } catch {
    // Abaikan jika browser desktop/iOS tidak mendukung orientation.lock
  }
}

document.getElementById('fullscreenBtn')!.addEventListener('click', () => {
  if (!document.fullscreenElement) {
    void enterLandscapeFullscreen();
  } else {
    void document.exitFullscreen?.().catch(() => {});
  }
});
document.getElementById('lockLandscapeBtn')!.addEventListener('click', () => {
  void enterLandscapeFullscreen();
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

// Keyboard & Hold-Button Manual Drive (W/S/A/D & Arrow Keys)
function bindHoldButton(id: string, key: 'touchLeft' | 'touchRight' | 'touchGas' | 'touchBrake'): void {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    driveInput[key] = true;
  });
  const release = () => {
    driveInput[key] = false;
  };
  el.addEventListener('pointerup', release);
  el.addEventListener('pointerleave', release);
  el.addEventListener('pointercancel', release);
}

bindHoldButton('touchSteerLeftBtn', 'touchLeft');
bindHoldButton('touchSteerRightBtn', 'touchRight');
bindHoldButton('touchGasBtn', 'touchGas');
bindHoldButton('touchBrakeBtn', 'touchBrake');

window.addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement)?.tagName === 'SELECT') return;
  const k = e.key.toLowerCase();
  if (k === 'a' || e.key === 'ArrowLeft') driveInput.kbLeft = true;
  if (k === 'd' || e.key === 'ArrowRight') driveInput.kbRight = true;
  if (k === 'w' || e.key === 'ArrowUp') driveInput.kbGas = true;
  if (k === 's' || e.key === 'ArrowDown') driveInput.kbBrake = true;
});

window.addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase();
  if (k === 'a' || e.key === 'ArrowLeft') driveInput.kbLeft = false;
  if (k === 'd' || e.key === 'ArrowRight') driveInput.kbRight = false;
  if (k === 'w' || e.key === 'ArrowUp') driveInput.kbGas = false;
  if (k === 's' || e.key === 'ArrowDown') driveInput.kbBrake = false;
});

const topBar = document.querySelector('.top-bar') as HTMLElement;
topBar.addEventListener(
  'wheel',
  (e) => {
    if (e.deltaY !== 0) {
      e.preventDefault();
      topBar.scrollLeft += e.deltaY;
    }
  },
  { passive: false }
);

logger.info('Pitwall F1 Mobile Touch HUD ready');
