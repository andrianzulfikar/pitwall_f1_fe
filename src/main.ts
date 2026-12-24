import './style.css';
import { AudioManager } from './core/AudioManager';
import { CameraPreset, cleanPlayerName, DEFAULT_TOTAL_LAPS, F1_TEAMS, kAppVersionLabel, LAP_OPTIONS, parseTimeOfDay, QualityPreset, TIME_ORDER, TimeOfDay } from './core/config';
import { GamepadController } from './core/GamepadController';
import { installGlobalErrorHandlers, logger } from './core/logger';
import { CircuitId } from './engine/circuits';
import { DriverState, ErsMode, PaceMode, RaceSimulation, TyreCompound } from './engine/RaceSimulation';
import { autoGearFor } from './engine/CarPhysics';
import { SceneManager } from './engine/SceneManager';
import { RaceHud } from './features/hud/RaceHud';
import { TrackMinimap } from './features/hud/TrackMinimap';
import { TurnHint } from './features/hud/TurnHint';
import { OnlineLobby } from './features/lobby/OnlineLobby';
import { ConnectRoomOptions, MultiplayerService } from './services/MultiplayerService';
import { getLang, setLang, startDomTranslation, t } from './core/i18n';

const SAVE_STORAGE_KEY = 'pitwall_f1_save_v1';
const LAPS_STORAGE_KEY = 'pitwall_total_laps';
const TIME_STORAGE_KEY = 'pitwall_time_of_day';
const GUIDE_STORAGE_KEY = 'pitwall_drive_guide';
const CAMERA_ORDER: CameraPreset[] = ['line', 'wide', 'follow', 'onboard', 'cockpit', 'chase', 'pit', 'paddock', 'circuit'];
const TIME_LABEL: Record<TimeOfDay, string> = { day: 'Siang', afternoon: 'Sore', night: 'Malam' };
/** Manual dimatikan otomatis di jalan pit atau saat rusak berat; dinyalakan lagi setelah keluar pit. */
let autoPitManualOff = false;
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
const cameraSelect = document.getElementById('cameraSelect') as HTMLSelectElement;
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

const sim = new RaceSimulation(
  (radioMsg) => hud?.showRadio(radioMsg),
  (driverId, compound) => sceneManager?.updateCarTyre(driverId, compound),
  (driverId) => {
    sceneManager?.triggerCrashEffect(driverId);
    // Hanya mobil yang sedang dikemudikan/ditonton; tabrakan rekan setim di tempat lain tidak bersuara
    const ownCarId = sim.manualDriveEnabled ? sim.manualDriverId : hud?.selectedDriverId;
    if (driverId === ownCarId) {
      audio.playSfx('crash_impact', 0.65);
    }
  }
);

function setCameraByPreset(preset: CameraPreset): void {
  currentCamIndex = CAMERA_ORDER.indexOf(preset);
  cameraSelect.value = preset;
  if (hud) {
    hud.isOnboardCam = preset === 'onboard';
    hud.render();
  }
  sceneManager.setCameraPreset(preset);
}

function switchActiveDriver(dir: -1 | 1): void {
  if (sim.onlineDriverId !== null) {
    hud.showRadio({ speaker: 'Pit Wall', lap: 1, text: t('Tidak bisa ganti mobil selama balapan online.') });
    return;
  }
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

function toggleSelectedPit(): void {
  sim.toggleBoxRequest(hud.selectedDriverId);
  mp.sendCommand(hud.selectedDriverId, 'box');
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
        ? 'DualShock 4 terhubung! L1/R1 pilih mobil, D-Pad atur Pace/ERS, X untuk masuk pit.'
        : 'Controller PS4 terputus.',
    });
  },
  onSwitchDriver: switchActiveDriver,
  onStepPace: stepSelectedPace,
  onStepErs: stepSelectedErs,
  onToggleBox: () => toggleSelectedPit(),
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
  onGearShift: (delta) => {
    if (sim.gearboxMode !== 'manual') return false;
    sim.shiftGear(delta);
    return true;
  },
});

const trackMinimap = new TrackMinimap(
  document.getElementById('liveRankHeader')!,
  document.getElementById('roomRankList')!,
  document.getElementById('trackMinimapCanvas') as HTMLCanvasElement
);

function toDriverCode(name: string): string {
  return name.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'PLR';
}

function applyLocalPlayerName(name: string): void {
  const clean = cleanPlayerName(name);
  if (!clean) return;
  const drv = sim.drivers.find((d) => d.id === hud?.selectedDriverId) ?? sim.drivers[0];
  if (!drv) return;
  drv.fullName = clean;
  drv.code = toDriverCode(clean);
}

const turnHint = new TurnHint(sim);
const guideBtn = document.getElementById('guideBtn')!;
let guideOn = localStorage.getItem(GUIDE_STORAGE_KEY) !== 'off';
function syncGuideBtn(): void {
  guideBtn.textContent = guideOn ? 'Panduan: On' : 'Panduan: Off';
  guideBtn.classList.toggle('manual-on', guideOn);
}
guideBtn.addEventListener('click', () => {
  guideOn = !guideOn;
  localStorage.setItem(GUIDE_STORAGE_KEY, guideOn ? 'on' : 'off');
  syncGuideBtn();
});
syncGuideBtn();

const speedCircleVal = document.getElementById('speedCircleVal');
const gearCircleVal = document.getElementById('gearCircleVal');
const integrityCircle = document.getElementById('integrityCircle');
const integrityCircleVal = document.getElementById('integrityCircleVal');
const pitAlertBanner = document.getElementById('pitAlertBanner');
const pitAlertText = document.getElementById('pitAlertText');
const PIT_GUIDE_M = 1000;
const drsIndicator = document.getElementById('drsIndicator');
const ersIndicator = document.getElementById('ersIndicator');

/** DRS menyala/padam & baterai ERS; teks hanya ditulis saat berubah. */
function updateAssistHud(d: DriverState, drsOpen: boolean): void {
  drsIndicator?.classList.toggle('active', drsOpen);
  const ers = `ERS ${Math.round(d.ersBattery)}%`;
  if (ersIndicator && ersIndicator.textContent !== ers) ersIndicator.textContent = ers;
}

function updateDamageHud(): void {
  const d = sim.drivers.find((x) => x.id === hud?.selectedDriverId);
  if (!d) return;
  const healthPct = RaceSimulation.integrityPct(d);
  if (speedCircleVal) speedCircleVal.textContent = String(Math.round(d.speedKmh));
  if (integrityCircleVal) integrityCircleVal.textContent = `${healthPct}%`;
  if (integrityCircle) {
    const ringColor = healthPct > 65 ? '#10b981' : healthPct > 40 ? '#f59e0b' : '#ef4444';
    integrityCircle.style.setProperty('--pct', String(healthPct));
    integrityCircle.style.setProperty('--ring', ringColor);
  }
  // Pit biasa: pemain menyetir sendiri, jadi tampilkan jarak & sisi pintu pit saat sudah dekat
  const mustPit = RaceSimulation.mustPit(d);
  const meters = Math.round(sim.metersToPitEntry(d) / 50) * 50;
  const showPit = d.pitState === 'track' && d.boxRequested && (mustPit || (sim.manualDriveEnabled && meters <= PIT_GUIDE_M));
  pitAlertBanner?.classList.toggle('hidden', !showPit);
  if (pitAlertText && showPit) {
    const text = !mustPit
      ? t('Pintu pit {m} m lagi, ambil sisi kanan.', { m: meters })
      : d.detachedWheel !== 'none'
        ? t('Ban lepas! Mobil dibawa ke pit otomatis.')
        : t('Integritas {pct}%! Mobil dibawa ke pit otomatis.', { pct: healthPct });
    if (pitAlertText.textContent !== text) pitAlertText.textContent = text;
  }
}

const finishWaitBanner = document.getElementById('finishWaitBanner')!;

/** Room online: sudah ada yang finis, sebagian pemain masih balapan sampai batas tunggu habis. */
function updateFinishWait(): void {
  const me = sim.drivers.find((d) => d.id === sim.onlineDriverId);
  const waiting = sim.racePhase === 'racing' && !!me && me.lap > sim.totalLaps;
  const secondsLeft = sim.racePhase === 'racing' ? sim.onlineSecondsLeft() : null;
  finishWaitBanner.classList.toggle('hidden', !waiting && secondsLeft === null);
  if (!waiting && secondsLeft === null) return;
  const s = secondsLeft ?? 0;
  const text = waiting
    ? t('Kamu finis P{pos}. Menunggu {n} pemain lain, paling lama {s} detik.', {
        pos: sim.getStandings().findIndex((d) => d.id === me.id) + 1,
        n: sim.onlinePlayersStillRacing(),
        s,
      })
    : t('Balapan ditutup dalam {s} detik.', { s });
  // Hanya ditulis saat berubah, supaya pembaca layar tidak mengulang terus
  if (finishWaitBanner.textContent !== text) finishWaitBanner.textContent = text;
}

sceneManager = new SceneManager(
  canvas,
  sim,
  'balanced',
  ({ fps, drawCalls }) => {
    fpsBadge.textContent = `${fps} FPS`;
    drawCallBadge.textContent = `${drawCalls} DC`;
    hud.render();
    updateDamageHud();
    updateFinishWait();
    trackMinimap.render(sim.drivers, hud.selectedDriverId);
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
      if (sim.onlineDriverId !== null) onlineLobby.onRaceFinished();
    }
    lastPhase = sim.racePhase;

    const activeDriver = sim.drivers.find((d) => d.id === hud.selectedDriverId);
    if (activeDriver) {
      if (lastPitState === 'track' && activeDriver.pitState !== 'track') {
        audio.playSfx('pit_stop', 0.6);
      }
      lastPitState = activeDriver.pitState;

      // Pit biasa: pemain menyetir sendiri sampai pintu pit. Rusak berat: mobil dibawa ke pit sejak di trek.
      // Setelah servis (pit_out) kemudi kembali
      const rescued = activeDriver.pitState === 'track' && activeDriver.boxRequested && RaceSimulation.mustPit(activeDriver);
      const headingToPit = rescued || activeDriver.pitState === 'pit_in' || activeDriver.pitState === 'pit_box';
      if (headingToPit && sim.manualDriveEnabled && sim.manualDriverId === activeDriver.id) {
        autoPitManualOff = true;
        setManualDrive(false);
        hud.showRadio({ speaker: 'Pit Wall', lap: activeDriver.lap, text: rescued ? 'Mobil rusak berat dan dibawa ke pit otomatis. Kemudi kembali ke kamu setelah servis.' : 'Masuk jalan pit. Kemudi kembali ke kamu setelah servis.' });
      } else if (!headingToPit && autoPitManualOff) {
        autoPitManualOff = false;
        setManualDrive(true);
      }

      if (activeDriver.ersMode === 'overtake' && lastErsMode !== 'overtake') {
        audio.playSfx('ers_boost', 0.45);
      }
      lastErsMode = activeDriver.ersMode;

      const isDrivingThis = sim.manualDriveEnabled && sim.manualDriverId === activeDriver.id;
      audio.updateTyres(
        brake,
        activeDriver.speedKmh,
        isDrivingThis ? sim.manualGripUsage : 0,
        isDrivingThis && sim.manualSurface === 'kerb',
        isDrivingThis && sim.racePhase === 'racing' && sim.speedMultiplier > 0
      );

      // Data fisika hanya berlaku selama mobil ini benar-benar dihitung (bukan di pit, hitung mundur, atau mode server)
      const physicsLive =
        isDrivingThis && sim.car.id === activeDriver.id && activeDriver.pitState === 'track' && sim.racePhase === 'racing' && !sim.isRemoteControlled;
      const activeGear = audio.updateEngine(
        activeDriver.speedKmh,
        sim.racePhase === 'racing' && sim.speedMultiplier > 0,
        physicsLive ? sim.car.gear : sim.gearboxMode === 'manual' ? sim.manualGear : undefined,
        physicsLive ? sim.car.rpm : undefined
      );
      updateAssistHud(activeDriver, physicsLive && sim.car.drs);
      const showGuide = guideOn && isDrivingThis && activeDriver.pitState === 'track' && sim.racePhase === 'racing' && !sim.isRemoteControlled;
      sceneManager.showGuide = showGuide;
      turnHint.update(activeDriver, showGuide);
      const reversing = physicsLive && sim.car.reverse;
      if (gearBadge) {
        gearBadge.textContent = reversing ? 'R' : `G${activeGear}`;
      }
      if (gearCircleVal) {
        gearCircleVal.textContent = reversing ? 'R' : String(activeGear);
      }
    }
    audio.updateRain(sim.waterPct > 20 && sim.speedMultiplier > 0);
  }
);

hud = new RaceHud(sim);
hud.onCommand = (driverId, action, val) => mp.sendCommand(driverId, action, val);
trackMinimap.setOutline(sceneManager.getTrackOutline2D());
const savedPlayerName = localStorage.getItem('pitwall_player_name');
if (savedPlayerName) applyLocalPlayerName(savedPlayerName);

const onlineLobbyOverlay = document.getElementById('onlineLobbyOverlay')!;
const inviteToast = document.getElementById('inviteToast')!;

function savedTotalLaps(): number {
  const laps = Number(localStorage.getItem(LAPS_STORAGE_KEY));
  return LAP_OPTIONS.includes(laps as (typeof LAP_OPTIONS)[number]) ? laps : DEFAULT_TOTAL_LAPS;
}

function leaveLiveRace(): void {
  if (sim.onlineSpectating) setManualDrive(true);
  // Lap host hanya berlaku di room; dipulihkan dulu supaya mobil yang sudah melewati lap lokal langsung dianggap finis
  sim.setTotalLaps(savedTotalLaps());
  mp.stopHttpRaceSync(sim);
  mp.disconnect();
  sim.isRemoteControlled = false;
  sim.setPlayerTeam(0);
  hud.render();
  netBadge.textContent = 'Offline';
  netBadge.classList.remove('gamepad-on');
}

async function joinLiveRace(mode: 'player' | 'spectator', opts?: ConnectRoomOptions): Promise<string | null> {
  if (opts?.circuitId && opts.circuitId !== circuitSelect.value) {
    const cid = opts.circuitId as CircuitId;
    circuitSelect.value = cid;
    sceneManager.loadCircuit(cid);
    trackMinimap.setOutline(sceneManager.getTrackOutline2D());
    applyLocalPlayerName(localStorage.getItem('pitwall_player_name') || '');
  }

  netBadge.textContent = 'Connecting...';
  try {
    const roomId = await mp.connect(
      mode,
      sim,
      (status) => {
        if (status.role === 'player') {
          const teamName = F1_TEAMS[status.teamIndex]?.name ?? t('Tim {n}', { n: status.teamIndex + 1 });
          netBadge.textContent = `${teamName} (${status.activePlayers}/10)`;
          netBadge.classList.add('gamepad-on');
        } else if (status.role === 'spectator') {
          netBadge.textContent = `Spectator (${status.spectators})`;
          netBadge.classList.add('gamepad-on');
        } else {
          netBadge.textContent = 'Offline';
          netBadge.classList.remove('gamepad-on');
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

let onlineGridSlot = -1;
const onlineLobby = new OnlineLobby(onlineLobbyOverlay, inviteToast, mp, {
  onCreateOrJoin: ({ mode, roomId, circuitId, createNew, totalLaps }) =>
    joinLiveRace(mode, { roomId, circuitId, createNew, totalLaps }),
  onHttpRoomEnter: (roomCode, _circuitId, totalLaps, spectating) => {
    // Penonton tidak menyetir; mobil di layarnya dijalankan AI
    if (spectating || sim.onlineSpectating || autoPitManualOff) setManualDrive(!spectating);
    autoPitManualOff = false;
    const sid = mp.getLobbySessionId();
    let hash = 0;
    for (let i = 0; i < sid.length; i++) hash += sid.charCodeAt(i);
    sim.startIntroCountdown(10);
    // Jumlah lap mengikuti pilihan host room
    sim.setTotalLaps(totalLaps);
    applyLocalPlayerName(localStorage.getItem('pitwall_player_name') || '');
    // Slot sementara sampai daftar pemain room diterima; sesudahnya urut sessionId (pasti berbeda)
    onlineGridSlot = hash % 8;
    if (!spectating) sim.assignOnlineGridSlot(hud.selectedDriverId, onlineGridSlot);
    sceneManager.startCinematicIntro(10, () => setCameraByPreset('chase'));
    netBadge.textContent = `Room ${roomCode} (1 Online)`;
    netBadge.classList.add('gamepad-on');
    mp.startHttpRaceSync(
      roomCode,
      sim,
      () => hud.selectedDriverId,
      (count) => {
        netBadge.textContent = `Room ${roomCode} (${count} Online)`;
        netBadge.classList.add('gamepad-on');
      },
      () => {
        const me = sim.drivers.find((d) => d.id === hud.selectedDriverId);
        const col = me ? F1_TEAMS[me.teamIndex]?.color : undefined;
        return typeof col === 'number' ? `#${col.toString(16).padStart(6, '0')}` : '#10b981';
      },
      (driverId, hexColor) => sceneManager.updateCarColor(driverId, hexColor),
      (slotIndex) => {
        if (slotIndex === onlineGridSlot) return;
        onlineGridSlot = slotIndex;
        sim.assignOnlineGridSlot(hud.selectedDriverId, slotIndex);
      },
      spectating
    );
  },
  onLeaveRace: leaveLiveRace,
  onNameChange: (name) => applyLocalPlayerName(name),
  getCurrentCircuit: () => (circuitSelect.value as CircuitId) || 'monza',
  getDefaultLaps: () => sim.totalLaps,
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

// First-page Start Menu (Single Player / Multiplayer + live active room count)
const startMenuOverlay = document.getElementById('startMenuOverlay');
const menuCircuitSelect = document.getElementById('menuCircuitSelect') as HTMLSelectElement | null;
const singlePlayerBtn = document.getElementById('singlePlayerBtn');
const multiplayerBtn = document.getElementById('multiplayerBtn');
const multiplayerLiveStats = document.getElementById('multiplayerLiveStats');
const menuLapSelect = document.getElementById('menuLapSelect') as HTMLSelectElement | null;

// Jumlah lap Single Player (default 5, diingat di browser); balapan online memakai pilihan host
sim.setTotalLaps(savedTotalLaps());
if (menuLapSelect) {
  menuLapSelect.innerHTML = LAP_OPTIONS.map((n) => `<option value="${n}">${n}</option>`).join('');
  menuLapSelect.value = String(sim.totalLaps);
  menuLapSelect.addEventListener('change', () => {
    const laps = sim.setTotalLaps(Number(menuLapSelect.value));
    localStorage.setItem(LAPS_STORAGE_KEY, String(laps));
    hud.render();
  });
}
const hasUrlRoom = new URLSearchParams(window.location.search).has('room');

if (startMenuOverlay) {
  if (hasUrlRoom) {
    startMenuOverlay.classList.add('hidden');
  } else {
    sim.speedMultiplier = 0;
    hud.syncSpeedButtons();
  }
}

const lobbyApiUrl = import.meta.env.VITE_API_URL || 'https://ca9qxzuyli.execute-api.ap-southeast-3.amazonaws.com';
async function refreshMultiplayerBadge(): Promise<void> {
  if (!multiplayerLiveStats) return;
  try {
    const res = await fetch(`${lobbyApiUrl}/lobby/state?sessionId=preview`);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = (await res.json()) as { users?: unknown[]; rooms?: unknown[] };
    const roomCount = data.rooms?.length ?? 0;
    const userCount = data.users?.length ?? 0;
    multiplayerLiveStats.textContent = t('{rooms} Room Aktif · {users} Online', { rooms: roomCount, users: userCount });
  } catch {
    multiplayerLiveStats.textContent = 'Siap Online';
  }
}
void refreshMultiplayerBadge();

function applyMenuCircuit(): void {
  if (!menuCircuitSelect) return;
  const cid = menuCircuitSelect.value as CircuitId;
  if (cid !== circuitSelect.value) {
    circuitSelect.value = cid;
    sceneManager.loadCircuit(cid);
    trackMinimap.setOutline(sceneManager.getTrackOutline2D());
    applyLocalPlayerName(localStorage.getItem('pitwall_player_name') || '');
  }
}

singlePlayerBtn?.addEventListener('click', () => {
  audio.unlock();
  applyMenuCircuit();
  sim.startIntroCountdown(10);
  applyLocalPlayerName(localStorage.getItem('pitwall_player_name') || '');
  sceneManager.startCinematicIntro(10, () => setCameraByPreset('chase'));
  startMenuOverlay?.classList.add('hidden');
  sim.speedMultiplier = 1;
  hud.syncSpeedButtons();
  hud.render();
});

multiplayerBtn?.addEventListener('click', () => {
  audio.unlock();
  applyMenuCircuit();
  startMenuOverlay?.classList.add('hidden');
  sim.speedMultiplier = 1;
  hud.syncSpeedButtons();
  void onlineLobby.open();
});

cameraSelect.addEventListener('change', () => setCameraByPreset(cameraSelect.value as CameraPreset));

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
  if (mp.isInRace()) {
    hud.showRadio({
      speaker: 'System · Load',
      lap: sim.getLeaderLap(),
      text: 'Simpanan tidak bisa dimuat saat balapan online.',
    });
    return;
  }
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
  trackMinimap.setOutline(sceneManager.getTrackOutline2D());
  applyLocalPlayerName(localStorage.getItem('pitwall_player_name') || '');
  hud.render();
});

// Waktu balapan hanya tampilan di layar sendiri (tidak ikut protokol room); tombol di balapan & menu awal disamakan
const timeBtn = document.getElementById('timeBtn')!;
const menuTimeSelect = document.getElementById('menuTimeSelect') as HTMLSelectElement;
let timeOfDay = parseTimeOfDay(localStorage.getItem(TIME_STORAGE_KEY));
function applyTimeOfDay(tod: TimeOfDay): void {
  timeOfDay = tod;
  sceneManager.setTimeOfDay(tod);
  timeBtn.textContent = TIME_LABEL[tod];
  menuTimeSelect.value = tod;
}
function chooseTimeOfDay(tod: TimeOfDay): void {
  applyTimeOfDay(tod);
  localStorage.setItem(TIME_STORAGE_KEY, tod);
}
applyTimeOfDay(timeOfDay);
timeBtn.addEventListener('click', () => chooseTimeOfDay(TIME_ORDER[(TIME_ORDER.indexOf(timeOfDay) + 1) % TIME_ORDER.length]));
menuTimeSelect.addEventListener('change', () => chooseTimeOfDay(parseTimeOfDay(menuTimeSelect.value)));

const langBtns = document.querySelectorAll<HTMLButtonElement>('.lang-opt');
const renderLangBtns = () => langBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === getLang())));
langBtns.forEach((b) =>
  b.addEventListener('click', () => {
    setLang(b.dataset.lang === 'en' ? 'en' : 'id');
    renderLangBtns();
    hud.render();
  })
);
renderLangBtns();
startDomTranslation();

rainBtn.addEventListener('click', () => {
  const on = sim.toggleRain();
  rainBtn.classList.toggle('rain-on', on);
  hud.render();
});

scBtn.addEventListener('click', () => {
  const on = sim.toggleSafetyCar();
  scBtn.classList.toggle('warn-on', on);
  hud.showRadio({
    speaker: 'Race Control',
    lap: sim.getLeaderLap(),
    text: on
      ? 'Safety Car masuk trek. Semua mobil melambat sampai tombol Safety Car ditekan lagi.'
      : 'Safety Car keluar. Balapan kembali ke kecepatan penuh.',
  });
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

function setManualDrive(on: boolean): void {
  sim.manualDriveEnabled = on;
  manualBtn.textContent = on ? 'Manual: On' : 'Manual: Off';
  manualBtn.classList.toggle('manual-on', on);
}
manualBtn.addEventListener('click', () => {
  // Di jalan pit (atau rusak berat) mobil berjalan sendiri; kemudi kembali otomatis setelah servis
  if (autoPitManualOff) return;
  setManualDrive(!sim.manualDriveEnabled);
});

const restartRace = () => {
  mp.forgetRaceStart();
  // Slot grid online dipasang lagi di sinkron berikutnya
  onlineGridSlot = -1;
  sim.reset();
  applyLocalPlayerName(localStorage.getItem('pitwall_player_name') || '');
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
document.getElementById('touchBoxBtn')!.addEventListener('click', toggleSelectedPit);

// Keyboard & Hold-Button Manual Drive (W/S/A/D & Arrow Keys)
function bindHoldButton(id: string, key: 'touchLeft' | 'touchRight' | 'touchGas' | 'touchBrake'): void {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    // Tangkap pointer: jempol yang bergeser keluar tombol tetap menahan input sampai diangkat
    el.setPointerCapture(e.pointerId);
    driveInput[key] = true;
  });
  const release = () => {
    driveInput[key] = false;
  };
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
  el.addEventListener('lostpointercapture', release);
}

bindHoldButton('touchSteerLeftBtn', 'touchLeft');
bindHoldButton('touchSteerRightBtn', 'touchRight');
bindHoldButton('touchGasBtn', 'touchGas');
bindHoldButton('touchBrakeBtn', 'touchBrake');

const gearModeBtn = document.getElementById('gearModeBtn');
const gearBadge = document.getElementById('gearBadge');
const touchGearDownBtn = document.getElementById('touchGearDownBtn');
const touchGearUpBtn = document.getElementById('touchGearUpBtn');

function syncGearModeUi(): void {
  const isManual = sim.gearboxMode === 'manual';
  if (gearModeBtn) {
    gearModeBtn.textContent = isManual ? 'Gear: Manual' : 'Gear: Auto';
    gearModeBtn.classList.toggle('manual-on', isManual);
  }
  touchGearDownBtn?.classList.toggle('hidden', !isManual);
  touchGearUpBtn?.classList.toggle('hidden', !isManual);
}

const savedGearMode = localStorage.getItem('pitwall_gearbox_mode');
if (savedGearMode === 'manual') {
  sim.gearboxMode = 'manual';
}
syncGearModeUi();

gearModeBtn?.addEventListener('click', () => {
  sim.gearboxMode = sim.gearboxMode === 'auto' ? 'manual' : 'auto';
  if (sim.gearboxMode === 'manual') {
    // Lanjut dari gigi yang cocok dengan kecepatan mobil saat ini
    const active = sim.drivers.find((d) => d.id === hud.selectedDriverId);
    if (active) sim.manualGear = autoGearFor(active.speedKmh);
  }
  localStorage.setItem('pitwall_gearbox_mode', sim.gearboxMode);
  syncGearModeUi();
});

touchGearDownBtn?.addEventListener('click', () => sim.shiftGear(-1));
touchGearUpBtn?.addEventListener('click', () => sim.shiftGear(1));

window.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement)?.tagName;
  if (tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA') return;
  const k = e.key.toLowerCase();
  if (k === 'a' || e.key === 'ArrowLeft') driveInput.kbLeft = true;
  if (k === 'd' || e.key === 'ArrowRight') driveInput.kbRight = true;
  if (k === 'w' || e.key === 'ArrowUp') driveInput.kbGas = true;
  if (k === 's' || e.key === 'ArrowDown') driveInput.kbBrake = true;
  if (sim.gearboxMode === 'manual' && !e.repeat) {
    if (k === 'q') sim.shiftGear(-1);
    if (k === 'e') sim.shiftGear(1);
  }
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
