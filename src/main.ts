import './style.css';
import './features/hud/hud.css';
import './features/home/home.css';
import { AudioManager } from './core/AudioManager';
import { CameraPreset, DEFAULT_TOTAL_LAPS, F1_TEAMS, kAppVersionLabel, LAP_OPTIONS, parseQualiLaps, parseTimeOfDay, QUALI_LAP_OPTIONS, QualityPreset, shuffleNames, TIME_ORDER, TimeOfDay, TYRE_COLORS } from './core/config';
import { CIRCUIT_INFO, circuitOptionsHtml, flagHtml, parseCircuitId } from './core/circuitInfo';
import { GamepadController } from './core/GamepadController';
import { installGlobalErrorHandlers, logger } from './core/logger';
import { CircuitId } from './engine/circuits';
import { DriverState, ErsMode, PaceMode, RaceSimulation, TyreCompound, Weather } from './engine/RaceSimulation';
import { autoGearFor, buttonBrake, IDLE_RPM, rpmAt } from './engine/CarPhysics';
import { AutoQuality, parseGraphicsChoice } from './engine/AutoQuality';
import { SceneManager } from './engine/SceneManager';
import { createDamageMap } from './features/hud/DamageMap';
import { createDashCluster } from './features/hud/DashCluster';
import { bindSteerSlider } from './features/hud/steerSlider';
import { LapClock } from './features/hud/LapClock';
import { chipContent, createRaceChip } from './features/hud/RaceChip';
import { RaceHud } from './features/hud/RaceHud';
import { createRaceTower } from './features/hud/RaceTower';
import { createQualiBoard, lapTimeText } from './features/hud/QualiBoard';
import { TrackMinimap } from './features/hud/TrackMinimap';
import { parseAiLevel } from './engine/AiDriver';
import { TurnHint } from './features/hud/TurnHint';
import { TyreCall } from './features/hud/TyreCall';
import { RADIO_LINES, radioState, TeamRadio } from './features/radio/TeamRadio';
import { Garage, teamIndexOf } from './features/garage/Garage';
import { HomeMenu } from './features/home/HomeMenu';
import { OnlineLobby, TIME_LABEL } from './features/lobby/OnlineLobby';
import { ConnectRoomOptions, MultiplayerService } from './services/MultiplayerService';
import { getLang, setLang, startDomTranslation, t } from './core/i18n';

const SAVE_STORAGE_KEY = 'pitwall_f1_save_v1';
const LAPS_STORAGE_KEY = 'pitwall_total_laps';
const QUALI_STORAGE_KEY = 'pitwall_quali_laps';
const AI_STORAGE_KEY = 'pitwall_ai_level';
const TIME_STORAGE_KEY = 'pitwall_time_of_day';
const GUIDE_STORAGE_KEY = 'pitwall_drive_guide';
const STEER_STORAGE_KEY = 'pitwall_steering';
const GRAPHICS_STORAGE_KEY = 'pitwall_graphics';
const GRAPHICS_LEVEL_STORAGE_KEY = 'pitwall_graphics_level';
const GRAPHICS_LOW_MEMORY_KEY = 'pitwall_graphics_low_memory';
const CAMERA_ORDER: CameraPreset[] = ['line', 'wide', 'follow', 'helmet', 'onboard', 'cockpit', 'chase', 'pit', 'paddock', 'circuit'];
/** Manual dimatikan otomatis di jalan pit atau saat rusak berat; dinyalakan lagi setelah keluar pit. */
let autoPitManualOff = false;
const PACE_ORDER: PaceMode[] = ['save', 'balanced', 'push'];
const ERS_ORDER: ErsMode[] = ['harvest', 'auto', 'overtake'];
const TYRE_ORDER: TyreCompound[] = ['S', 'M', 'H', 'I', 'W'];

installGlobalErrorHandlers();
// Nama tim & pembalap baru tiap kali game dibuka; room online memakai kode room sebagai benih
shuffleNames(String(Math.random()));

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
  /** Setir geser, -1..1. */
  touchSteer: 0,
  touchGas: false,
  touchBrake: false,
  gpSteer: 0,
  gpGas: 0,
  gpBrake: 0,
};

let lastStartLights = 0;
let lastPhase = 'countdown';
const garage = new Garage();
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

sim.changeableWeather = true;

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
  focusDriver(teamDrivers[nextIdx]);
}

function focusDriver(d: DriverState): void {
  hud.selectedDriverId = d.id;
  touchDriverCode.textContent = `#${d.carNumber}`;
  sceneManager.setFocusDriver(d.id);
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
  onToggleBox: () => {
    if (!tyreCall.accept()) toggleSelectedPit();
  },
  onCycleTyre: () => {
    const d = sim.drivers.find((x) => x.id === hud.selectedDriverId);
    if (!d) return;
    const next = (TYRE_ORDER.indexOf(d.nextTyre) + 1) % TYRE_ORDER.length;
    sim.setDriverNextTyre(d.id, TYRE_ORDER[next], !tyreCall.picking);
    mp.sendCommand(d.id, 'tyre', TYRE_ORDER[next]);
    hud.render();
  },
  onCycleCamera: () => {
    const next = (currentCamIndex + 1) % CAMERA_ORDER.length;
    setCameraByPreset(CAMERA_ORDER[next]);
  },
  onTogglePause: () => {
    if (!home.isOpen) setPauseMenu(pauseOverlay.classList.contains('hidden'));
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
  document.getElementById('roomRankList')!,
  document.getElementById('trackMinimapCanvas') as HTMLCanvasElement
);

function toDriverCode(name: string): string {
  return name.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'PLR';
}

/** Pasang pilihan garasi ke mobil. `freshGrid` = simulasi baru membuat ulang 20 mobilnya, jadi ban start ikut dipasang. */
function prepareCar(freshGrid = true): void {
  const { driverId } = garage;
  sim.setPlayerTeam(teamIndexOf(driverId));
  hud.selectedDriverId = driverId;
  sceneManager.setFocusDriver(driverId);
  const me = sim.drivers.find((d) => d.id === driverId)!;
  me.fullName = garage.playerName;
  me.code = toDriverCode(me.fullName);
  if (freshGrid) me.tyreCompound = garage.tyre;
  touchDriverCode.textContent = `#${me.carNumber}`;
  for (const d of sim.drivers) sceneManager.updateCarTyre(d.id, d.tyreCompound);
  hud.render();
}

const teamRadio = new TeamRadio((key) => {
  const lang = getLang();
  audio.playRadio(`/audio/radio/${lang}/${key}.mp3`, () => hud.showRadio({ speaker: 'Race Engineer', lap: sim.getLeaderLap(), text: RADIO_LINES[key][lang] }));
}, () => audio.radioBusy);
/** Mobil yang disetir pemain sedang di rumput atau kerikil sekian dtk (menginjak sebentar tidak dihitung). */
const OFF_TRACK_RADIO_SEC = 1.5;
let offTrackSec = 0;

const turnHint = new TurnHint(sim);
const tyreCall = new TyreCall(document.getElementById('tyreCall')!, sim, (d, compound) => {
  sim.setDriverNextTyre(d.id, compound);
  mp.sendCommand(d.id, 'tyre', compound);
  hud.render();
});
const updateDamageMap = createDamageMap(document.getElementById('damageMap')!);
const fadeOverlay = document.getElementById('fadeOverlay')!;
const updateQualiBoard = createQualiBoard(document.getElementById('qualiBoard')!);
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

const dashHealth = document.getElementById('dashHealth')!;
const updateDash = createDashCluster(document.getElementById('dashCluster')!);
const updateTower = createRaceTower(document.getElementById('towerRows')!);
const lapClock = new LapClock();
const lapPos = document.getElementById('lapPos')!;
const lapTime = document.getElementById('lapTime')!;
const lapBest = document.getElementById('lapBest')!;
const lapSectors = [...document.querySelectorAll<HTMLElement>('#lapSectors li')];
const updateRaceChip = createRaceChip(document.getElementById('raceChip')!);
const touchBoxBtn = document.getElementById('touchBoxBtn')!;
const touchPaceVal = document.getElementById('touchPaceVal')!;
const touchErsVal = document.getElementById('touchErsVal')!;

/** Waktu lap dan sektor; tiap frame, jadi teks hanya ditulis saat berubah. */
function updateLapPanel(d: DriverState): void {
  const { lapMs, splits, sector, bestMs } = lapClock.update(sim, d);
  const write = (el: Element, text: string) => {
    if (el.textContent !== text) el.textContent = text;
  };
  write(lapTime, lapTimeText(lapMs && Math.round(lapMs)));
  write(lapBest, lapTimeText(bestMs && Math.round(bestMs)));
  lapSectors.forEach((li, i) => {
    write(li.lastElementChild!, splits[i] === undefined ? '' : (splits[i]! / 1000).toFixed(1));
    li.classList.toggle('done', splits[i] !== undefined);
    li.classList.toggle('now', i === sector);
  });
}

function updateDamageHud(): void {
  const d = sim.drivers.find((x) => x.id === hud?.selectedDriverId);
  if (!d) return;
  const healthPct = RaceSimulation.integrityPct(d);
  touchBoxBtn.setAttribute('aria-pressed', String(d.boxRequested));
  touchPaceVal.textContent = d.pace;
  touchErsVal.textContent = d.ersMode;
  dashHealth.textContent = `${healthPct}%`;
  dashHealth.setAttribute('aria-label', `${t('Kondisi mobil')} ${healthPct}%`);
  dashHealth.dataset.level = healthPct > 65 ? 'ok' : healthPct > 40 ? 'warn' : 'bad';
  const { pos, total } = updateTower(sim, d.id);
  lapPos.textContent = `P${pos ?? '-'} / ${total}`;
  updateRaceChip(chipContent(sim, d, sim.manualDriveEnabled));
  updateDamageMap(d);
  rainBtn.classList.toggle('rain-on', sim.rainActive);
  const online = mp.isInRace();
  quickRestartBtn.classList.toggle('hidden', online);
  // Kecepatan dipilih lagi lewat Pengaturan selama jeda
  if (!online && sim.speedMultiplier > 0) pauseOverlay.classList.add('hidden');
}

const graphicsChoice = parseGraphicsChoice(localStorage.getItem(GRAPHICS_STORAGE_KEY));
const learnedLevel = localStorage.getItem(GRAPHICS_LEVEL_STORAGE_KEY);
// HP mulai dari Sedang yang diringankan, komputer dari Sedang penuh; setelah balapan pertama memakai hasil terakhir
const autoQuality = new AutoQuality(
  graphicsChoice,
  learnedLevel === null ? null : Number(learnedLevel),
  window.matchMedia('(pointer: coarse)').matches,
  localStorage.getItem(GRAPHICS_LOW_MEMORY_KEY) !== null
);
sceneManager = new SceneManager(
  canvas,
  sim,
  autoQuality,
  ({ fps, drawCalls }) => {
    fpsBadge.textContent = `${fps} FPS`;
    drawCallBadge.textContent = `${drawCalls} DC`;
    hud.render();
    updateDamageHud();
    trackMinimap.render(sim, hud.selectedDriverId);
    updateQualiBoard(sim, hud.selectedDriverId);
  },
  (dt) => {
    gamepad.poll(dt);
    const kbSteer = (driveInput.kbRight || driveInput.touchRight ? 1 : 0) - (driveInput.kbLeft || driveInput.touchLeft ? 1 : 0);
    const steer = kbSteer || driveInput.touchSteer || driveInput.gpSteer;
    const speedMs = (sim.drivers.find((d) => d.id === hud.selectedDriverId)?.speedKmh ?? 0) / 3.6;
    const throttle = driveInput.kbGas || driveInput.touchGas ? sim.buttonThrottle(steer, speedMs) : driveInput.gpGas;
    // Tombol rem hanya 0/1: tekanan pedalnya diatur seperti kaki pembalap supaya ban depan masih bisa belok
    const brake = driveInput.kbBrake || driveInput.touchBrake ? buttonBrake(steer, speedMs, sim.manualGrip) : driveInput.gpBrake;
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
      pauseOverlay.classList.add('hidden');
      if (sim.onlineDriverId !== null || sim.onlineSpectating) onlineLobby.onRaceFinished();
    }
    lastPhase = sim.racePhase;
    fadeOverlay.style.opacity = String(sim.fade);

    const activeDriver = sim.drivers.find((d) => d.id === hud.selectedDriverId);
    if (activeDriver) {
      if (lastPitState === 'track' && activeDriver.pitState !== 'track' && sim.racePhase !== 'formation') {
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
        hud.showRadio({ speaker: 'Pit Wall', lap: activeDriver.lap, text: sim.racePhase === 'formation' ? 'Kualifikasi dimulai. Kemudi jadi milikmu begitu mobil keluar dari jalan pit.' : rescued ? 'Mobil dibawa ke pit otomatis. Kemudi kembali ke kamu setelah servis.' : 'Masuk jalan pit. Kemudi kembali ke kamu setelah servis.' });
      } else if (!headingToPit && autoPitManualOff) {
        autoPitManualOff = false;
        setManualDrive(true);
      }

      if (activeDriver.ersMode === 'overtake' && lastErsMode !== 'overtake') {
        audio.playSfx('ers_boost', 0.45);
      }
      lastErsMode = activeDriver.ersMode;

      const isDrivingThis = sim.manualDriveEnabled && sim.manualDriverId === activeDriver.id;
      const underWay = sim.racePhase === 'racing' || sim.racePhase === 'formation';
      audio.updateTyres(
        brake,
        activeDriver.speedKmh,
        isDrivingThis ? sim.manualGripUsage : 0,
        isDrivingThis && sim.manualSurface === 'kerb',
        isDrivingThis && underWay && !sim.paused
      );

      // Data fisika hanya berlaku selama mobil ini benar-benar dihitung (bukan di pit, hitung mundur, atau mode server)
      const physicsLive =
        isDrivingThis && sim.car.id === activeDriver.id && activeDriver.pitState === 'track' && underWay && !sim.isRemoteControlled;
      const activeGear = audio.updateEngine(
        activeDriver.speedKmh,
        underWay && !sim.paused,
        physicsLive ? sim.car.gear : sim.gearboxMode === 'manual' ? sim.manualGear : undefined,
        physicsLive ? sim.car.rpm : undefined
      );
      updateLapPanel(activeDriver);
      const loose = physicsLive && (sim.manualSurface === 'grass' || sim.manualSurface === 'gravel');
      offTrackSec = loose ? offTrackSec + dt : 0;
      if (!sim.paused) teamRadio.update(radioState(sim, activeDriver, offTrackSec > OFF_TRACK_RADIO_SEC), activeDriver.id, dt);
      const showGuide = guideOn && isDrivingThis && activeDriver.formationAt === undefined && activeDriver.pitState === 'track' && underWay && !sim.isRemoteControlled;
      sceneManager.showGuide = showGuide;
      turnHint.update(activeDriver, showGuide);
      if (!sim.paused) tyreCall.update(sim.onlineSpectating || sim.isRemoteControlled ? null : activeDriver, dt);
      const reversing = physicsLive && sim.car.reverse;
      const gearText = reversing ? 'R' : String(activeGear);
      if (gearBadge) gearBadge.textContent = `G${gearText}`;
      updateDash({
        speedKmh: activeDriver.speedKmh,
        gear: gearText,
        rpm: physicsLive ? sim.car.rpm : Math.max(IDLE_RPM, rpmAt(activeDriver.speedKmh, activeGear)),
        drs: physicsLive && sim.car.drs,
        ersPct: activeDriver.ersBattery,
      });
    }
    audio.updateRain(sim.waterPct > 20 && !sim.paused);
  }
);

hud = new RaceHud(sim);
hud.onCommand = (driverId, action, val) => mp.sendCommand(driverId, action, val);
circuitSelect.innerHTML = circuitOptionsHtml('monza');
showCircuit('monza');
prepareCar();

/** Bendera & nama sirkuit di bar balapan dan papan start, plus garis minimap. */
function showCircuit(id: CircuitId): void {
  trackMinimap.setOutline(sceneManager.getTrackOutline2D());
  document.getElementById('raceCircuit')!.innerHTML = `${flagHtml(id)}<span>${CIRCUIT_INFO[id].label}</span>`;
  document.getElementById('startCircuit')!.innerHTML = `${flagHtml(id)}<span>${CIRCUIT_INFO[id].label}</span><small>${CIRCUIT_INFO[id].country}</small>`;
}

/** Ganti sirkuit; `rebuild` membangun ulang sirkuit yang sama karena nama tim di papan berubah. */
function changeCircuit(id: CircuitId, rebuild = false): void {
  circuitSelect.value = id;
  sceneManager.loadCircuit(id, rebuild);
  showCircuit(id);
  prepareCar();
}

const glNotice = document.getElementById('glNotice')!;
const glReloadBtn = document.getElementById('glReloadBtn')!;
let glReloadTimer = 0;
sceneManager.onContextLost = (lost) => {
  window.clearTimeout(glReloadTimer);
  glNotice.classList.toggle('hidden', !lost);
  glReloadBtn.classList.add('hidden');
  // Biasanya kembali dalam 1-2 detik; kalau tidak, pemain diberi jalan keluar
  if (lost) glReloadTimer = window.setTimeout(() => glReloadBtn.classList.remove('hidden'), 5000);
};
glReloadBtn.addEventListener('click', () => {
  // Balapan online: masuk lagi ke room yang sama
  if (mp.currentRoomCode) window.location.search = `?room=${encodeURIComponent(mp.currentRoomId || mp.currentRoomCode)}&circuit=${circuitSelect.value}`;
  else window.location.reload();
});

const settingsDrawer = document.getElementById('settingsDrawer')!;
const pauseOverlay = document.getElementById('pauseOverlay')!;
const home = new HomeMenu(garage);
home.onChange = syncShowroom;

/** Mobil pajangan di menu awal mengikuti tim, pembalap, dan ban pilihan garasi. */
function syncShowroom(): void {
  const { driverId, tyre } = garage;
  sceneManager.setShowroom(home.isOpen, driverId, 9 + driverId, TYRE_COLORS[tyre], home.coveredFraction);
}

/** Menu jeda. Balapan online tidak bisa dijeda: menunya tampil, balapan tetap berjalan. */
function setPauseMenu(on: boolean): void {
  // Tertutup layar "putar HP": tombol jeda di gamepad tidak boleh menjalankan balapan di baliknya
  if (heldByRotation) return;
  const online = mp.isInRace();
  if (!online && on && sim.speedMultiplier > 0) {
    lastActiveSpeed = sim.speedMultiplier;
    sim.speedMultiplier = 0;
  } else if (!on && sim.speedMultiplier <= 0) {
    sim.speedMultiplier = lastActiveSpeed;
  }
  hud.syncSpeedButtons();
  document.getElementById('pauseTitle')!.textContent = online ? 'Balapan online' : 'Jeda';
  const wasOpen = !pauseOverlay.classList.contains('hidden');
  pauseOverlay.classList.toggle('hidden', !on);
  if (on) document.getElementById('resumeBtn')!.focus();
  else if (wasOpen) document.getElementById('pauseBtn')!.focus();
}

const portraitPhone = window.matchMedia('(pointer: coarse) and (orientation: portrait)');
let heldByRotation = false;
/** Selama layar "putar HP" menutupi balapan lokal, balapan ditahan; berjalan lagi begitu HP mendatar. */
function syncRotationHold(): void {
  const covered = portraitPhone.matches && !home.isOpen && !mp.isInRace();
  if (covered && sim.speedMultiplier > 0) {
    lastActiveSpeed = sim.speedMultiplier;
    sim.speedMultiplier = 0;
    heldByRotation = true;
  } else if (!covered && heldByRotation) {
    heldByRotation = false;
    if (!home.isOpen) sim.speedMultiplier = lastActiveSpeed;
  }
  hud.syncSpeedButtons();
}
portraitPhone.addEventListener('change', syncRotationHold);

const onlineLobbyOverlay = document.getElementById('onlineLobbyOverlay')!;
const inviteToast = document.getElementById('inviteToast')!;

function savedTotalLaps(): number {
  const laps = Number(localStorage.getItem(LAPS_STORAGE_KEY));
  return LAP_OPTIONS.includes(laps as (typeof LAP_OPTIONS)[number]) ? laps : DEFAULT_TOTAL_LAPS;
}

function savedQualiLaps(): number {
  return parseQualiLaps(localStorage.getItem(QUALI_STORAGE_KEY));
}

function leaveLiveRace(): void {
  if (sim.onlineSpectating) setManualDrive(true);
  // Lap host hanya berlaku di room; dipulihkan dulu supaya mobil yang sudah melewati lap lokal langsung dianggap finis
  sim.setTotalLaps(savedTotalLaps());
  mp.stopHttpRaceSync(sim);
  mp.disconnect();
  sim.isRemoteControlled = false;
  applyTimeOfDay(parseTimeOfDay(localStorage.getItem(TIME_STORAGE_KEY)));
  prepareCar(false);
  netBadge.textContent = 'Offline';
  netBadge.classList.remove('gamepad-on');
}

/** Masuk balapan online dari menu awal: menu ditutup dan simulasi berjalan. */
function enterRaceView(): void {
  home.close();
  heldByRotation = false;
  setPauseMenu(false);
  sim.speedMultiplier = 1;
  hud.syncSpeedButtons();
}

async function joinLiveRace(mode: 'player' | 'spectator', opts?: ConnectRoomOptions): Promise<string | null> {
  if (opts?.circuitId && opts.circuitId !== circuitSelect.value) {
    changeCircuit(parseCircuitId(opts.circuitId));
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
    if (roomId) enterRaceView();
    return roomId;
  } catch (err) {
    logger.error('Multiplayer connection failed', { err: String(err) });
    netBadge.textContent = 'Offline (Err)';
    sim.isRemoteControlled = false;
    return null;
  }
}

const onlineLobby = new OnlineLobby(onlineLobbyOverlay, inviteToast, mp, {
  onCreateOrJoin: ({ mode, roomId, circuitId, createNew, totalLaps }) =>
    joinLiveRace(mode, { roomId, circuitId, createNew, totalLaps }),
  onHttpRoomEnter: ({ roomCode, circuitId, totalLaps, qualiLaps, weather, timeOfDay: roomTime, spectating }) => {
    // Penonton tidak menyetir; mobil di layarnya dijalankan AI
    if (spectating || sim.onlineSpectating || autoPitManualOff) setManualDrive(!spectating);
    autoPitManualOff = false;
    enterRaceView();
    shuffleNames(roomCode);
    changeCircuit(circuitId, true);
    applyTimeOfDay(roomTime);
    sim.setWeather(weather);
    sim.startIntroCountdown(10, true, qualiLaps);
    // Jumlah lap mengikuti pilihan host room
    sim.setTotalLaps(totalLaps);
    prepareCar();
    setCameraByPreset('helmet');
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
      spectating
    );
  },
  onLeaveRace: leaveLiveRace,
  garage,
  getCurrentCircuit: () => parseCircuitId(circuitSelect.value),
  getDefaultLaps: () => sim.totalLaps,
  getDefaultQualiLaps: savedQualiLaps,
});

garage.onChange = () => {
  onlineLobby.onGarageChange();
  home.render();
  syncShowroom();
  if (sim.gearboxMode !== garage.gearbox) applyGearbox();
};

onlineBtn.addEventListener('click', () => {
  settingsDrawer.hidePopover();
  void onlineLobby.open();
});
spectateBtn.addEventListener('click', () => {
  if (mp.isConnected()) {
    leaveLiveRace();
  } else {
    void joinLiveRace('spectator');
  }
});

// Menu awal
const menuWeatherSelect = document.getElementById('menuWeatherSelect') as HTMLSelectElement;
menuWeatherSelect.addEventListener('change', () => {
  garage.setWeather(menuWeatherSelect.value as Weather);
  syncShowroom();
});
onlineLobby.handleIncomingUrlInvite();
const menuLapSelect = document.getElementById('menuLapSelect') as HTMLSelectElement;

// Jumlah lap Single Player (default 5, diingat di browser); balapan online memakai pilihan host
sim.setTotalLaps(savedTotalLaps());
menuLapSelect.innerHTML = LAP_OPTIONS.map((n) => `<option value="${n}">${n}</option>`).join('');
menuLapSelect.value = String(sim.totalLaps);
menuLapSelect.addEventListener('change', () => {
  const laps = sim.setTotalLaps(Number(menuLapSelect.value));
  localStorage.setItem(LAPS_STORAGE_KEY, String(laps));
  hud.render();
});
const menuQualiSelect = document.getElementById('menuQualiSelect') as HTMLSelectElement;
menuQualiSelect.innerHTML = QUALI_LAP_OPTIONS.map((n) => `<option value="${n}">${n}</option>`).join('');
menuQualiSelect.value = String(savedQualiLaps());
menuQualiSelect.addEventListener('change', () => localStorage.setItem(QUALI_STORAGE_KEY, menuQualiSelect.value));
const menuAiSelect = document.getElementById('menuAiSelect') as HTMLSelectElement;
menuAiSelect.value = sim.aiLevel = parseAiLevel(localStorage.getItem(AI_STORAGE_KEY));
menuAiSelect.addEventListener('change', () => {
  sim.aiLevel = parseAiLevel(menuAiSelect.value);
  localStorage.setItem(AI_STORAGE_KEY, sim.aiLevel);
});

// Juga saat dibuka dari link undangan: lobi tampil di atas menu, dan menutupnya kembali ke menu
sim.speedMultiplier = 0;
hud.syncSpeedButtons();
home.open();

const lobbyApiUrl = import.meta.env.VITE_API_URL || 'https://ca9qxzuyli.execute-api.ap-southeast-3.amazonaws.com';
async function refreshMultiplayerBadge(): Promise<void> {
  try {
    const res = await fetch(`${lobbyApiUrl}/lobby/state?sessionId=preview`);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = (await res.json()) as { users?: unknown[]; rooms?: unknown[] };
    home.setLive({ rooms: data.rooms?.length ?? 0, users: data.users?.length ?? 0 });
  } catch {
    home.setLive(null);
  }
}
void refreshMultiplayerBadge();

function applyMenuCircuit(): void {
  const cid = home.circuitId;
  if (cid !== circuitSelect.value) changeCircuit(cid);
}

/** Ganti tim atau sirkuit setelah balapan; di balapan online garasinya ada di room. */
function goHome(): void {
  settingsDrawer.hidePopover();
  if (home.isOpen) return home.showPanel(null);
  pauseOverlay.classList.add('hidden');
  if (mp.isInRace()) return void onlineLobby.open();
  sim.speedMultiplier = 0;
  hud.syncSpeedButtons();
  home.open(parseCircuitId(circuitSelect.value));
  void refreshMultiplayerBadge();
}
for (const id of ['homeBtn', 'pauseHomeBtn', 'finishHomeBtn']) document.getElementById(id)!.addEventListener('click', goHome);
document.getElementById('pauseBtn')!.addEventListener('click', () => setPauseMenu(true));
document.getElementById('resumeBtn')!.addEventListener('click', () => setPauseMenu(false));

/** Single player selalu diawali kualifikasi dan lap formasi, dengan kamera belakang helm seperti balapan online. */
function startSingleRace(): void {
  sim.startIntroCountdown(10, true, savedQualiLaps());
  prepareCar();
  setCameraByPreset('helmet');
}

/** Mulai dari menu awal dengan pilihan yang tampil di sana. */
function startFromMenu(): void {
  audio.unlock();
  applyMenuCircuit();
  garage.setWeather(menuWeatherSelect.value as Weather);
  sim.setWeather(menuWeatherSelect.value as Weather);
  (document.activeElement as HTMLElement | null)?.blur();
  if (portraitPhone.matches) void enterLandscapeFullscreen();
  startSingleRace();
  enterRaceView();
  syncRotationHold();
  hud.render();
}
for (const id of ['menuStartBtn', 'quickRaceBtn']) document.getElementById(id)!.addEventListener('click', startFromMenu);

document.getElementById('multiplayerBtn')!.addEventListener('click', () => {
  audio.unlock();
  applyMenuCircuit();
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
  if (!sim.canSave) {
    hud.showRadio({
      speaker: 'System · Save',
      lap: sim.getLeaderLap(),
      text: 'Balapan bisa disimpan setelah lap pemanasan selesai.',
    });
    return;
  }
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
  // Simpanan bisa berisi tim lain dari pilihan garasi sekarang
  const own = sim.drivers.filter((d) => d.isPlayer);
  const me = own.find((d) => d.id === hud.selectedDriverId) ?? own[0];
  if (me) focusDriver(me);
  logger.info('Race state loaded from localStorage');
});

const qualityBadge = document.getElementById('qualityBadge')!;
const QUALITY_LABEL: Record<QualityPreset, string> = { high: 'Tinggi', balanced: 'Sedang', 'ultra-light': 'Rendah' };
/** Memori grafis pernah habis: tampil sebagai Rendah, jadi memilih yang lain mencabut batasnya. */
const shownChoice = () => (autoQuality.lowMemory ? 'ultra-light' : parseGraphicsChoice(localStorage.getItem(GRAPHICS_STORAGE_KEY)));
qualitySelect.value = shownChoice();
qualityBadge.textContent = QUALITY_LABEL[sceneManager.activeQuality];
sceneManager.onQuality = (preset) => {
  qualitySelect.value = shownChoice();
  qualityBadge.textContent = QUALITY_LABEL[preset];
  localStorage.setItem(GRAPHICS_LEVEL_STORAGE_KEY, String(autoQuality.savedLevel));
  if (autoQuality.lowMemory) localStorage.setItem(GRAPHICS_LOW_MEMORY_KEY, '1');
  else localStorage.removeItem(GRAPHICS_LOW_MEMORY_KEY);
};
qualitySelect.addEventListener('change', () => {
  const choice = parseGraphicsChoice(qualitySelect.value);
  localStorage.setItem(GRAPHICS_STORAGE_KEY, choice);
  sceneManager.setGraphics(choice);
});

circuitSelect.addEventListener('change', () => {
  changeCircuit(parseCircuitId(circuitSelect.value));
});

// Pilihan sendiri untuk balapan lokal; di room memakai waktu pilihan host. Tombol di balapan & menu awal disamakan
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
    garage.render();
    hud.render();
    home.render();
  })
);
renderLangBtns();
startDomTranslation();
home.render();

/** Cuaca & Safety Car online hanya akan berubah di layar ini, jadi ditolak. */
function blockedOnline(): boolean {
  if (!mp.isInRace()) return false;
  hud.showRadio({ speaker: 'Race Control', lap: sim.getLeaderLap(), text: 'Cuaca dan Safety Car tidak bisa diubah selama balapan online.' });
  return true;
}

rainBtn.addEventListener('click', () => {
  if (blockedOnline()) return;
  sim.toggleRain();
  hud.render();
});

scBtn.addEventListener('click', () => {
  if (blockedOnline()) return;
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
  sim.reset();
  prepareCar();
};
restartBtn.addEventListener('click', restartRace);

/** Tombolnya bersebelahan dengan jeda, jadi mengulang balapan butuh dua ketukan. */
const RESTART_CONFIRM_MS = 3000;
const quickRestartBtn = document.getElementById('quickRestartBtn')!;
let restartTimer = 0;
function armRestart(on: boolean): void {
  window.clearTimeout(restartTimer);
  quickRestartBtn.classList.toggle('confirm', on);
  quickRestartBtn.setAttribute('aria-label', on ? 'Ketuk lagi untuk mengulang' : 'Mulai ulang balapan');
  if (on) restartTimer = window.setTimeout(() => armRestart(false), RESTART_CONFIRM_MS);
}
quickRestartBtn.addEventListener('click', () => {
  if (!quickRestartBtn.classList.contains('confirm')) return armRestart(true);
  armRestart(false);
  startSingleRace();
});
// Online: balapan berikutnya dimulai dari room, setelah semua siap lagi
document.getElementById('raceAgainBtn')!.addEventListener('click', () => (mp.isInRace() ? void onlineLobby.open() : startSingleRace()));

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

const toggleFullscreen = () => {
  if (!document.fullscreenElement) {
    void enterLandscapeFullscreen();
  } else {
    void document.exitFullscreen?.().catch(() => {});
  }
};
for (const id of ['fullscreenBtn', 'homeFullscreenBtn']) document.getElementById(id)!.addEventListener('click', toggleFullscreen);
document.getElementById('lockLandscapeBtn')!.addEventListener('click', () => {
  void enterLandscapeFullscreen();
});

document.getElementById('touchDriverBtn')!.addEventListener('click', () => switchActiveDriver(1));
document.getElementById('touchCamBtn')!.addEventListener('click', () => {
  setCameraByPreset(CAMERA_ORDER[(currentCamIndex + 1) % CAMERA_ORDER.length]);
});
document.getElementById('touchPaceBtn')!.addEventListener('click', () => {
  const d = sim.drivers.find((x) => x.id === hud.selectedDriverId);
  if (!d) return;
  const next = PACE_ORDER[(PACE_ORDER.indexOf(d.pace) + 1) % PACE_ORDER.length];
  sim.setDriverPace(d.id, next);
  mp.sendCommand(d.id, 'pace', next);
  hud.render();
});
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
bindSteerSlider(document.getElementById('steerSlider')!, (steer) => (driveInput.touchSteer = steer));
const steerModeBtn = document.getElementById('steerModeBtn')!;
let steerBySlider = localStorage.getItem(STEER_STORAGE_KEY) === 'slider';
function syncSteerMode(): void {
  document.body.classList.toggle('steer-by-slider', steerBySlider);
  steerModeBtn.textContent = steerBySlider ? 'Setir: Geser' : 'Setir: Tombol';
}
steerModeBtn.addEventListener('click', () => {
  steerBySlider = !steerBySlider;
  localStorage.setItem(STEER_STORAGE_KEY, steerBySlider ? 'slider' : 'buttons');
  syncSteerMode();
});
syncSteerMode();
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
  document.body.classList.toggle('manual-gears', isManual);
  touchGearDownBtn?.classList.toggle('hidden', !isManual);
  touchGearUpBtn?.classList.toggle('hidden', !isManual);
}

sim.gearboxMode = garage.gearbox;
syncGearModeUi();

/** Girboks pilihan garasi atau drawer dipakai saat itu juga. */
function applyGearbox(): void {
  sim.gearboxMode = garage.gearbox;
  if (sim.gearboxMode === 'manual') {
    // Lanjut dari gigi yang cocok dengan kecepatan mobil saat ini
    const active = sim.drivers.find((d) => d.id === hud.selectedDriverId);
    if (active) sim.manualGear = autoGearFor(active.speedKmh);
  }
  syncGearModeUi();
}
gearModeBtn?.addEventListener('click', () => garage.setGearbox(garage.gearbox === 'auto' ? 'manual' : 'auto'));

/** Saat disentuh, bukan `click`: browser HP tidak mengirim click selama jari lain menahan gas. */
function bindShiftButton(el: HTMLElement | null, delta: 1 | -1): void {
  el?.addEventListener('pointerdown', () => sim.shiftGear(delta));
  // Keyboard & pembaca layar mengirim click tanpa pointer
  el?.addEventListener('click', (e) => {
    if (e.detail === 0) sim.shiftGear(delta);
  });
}
bindShiftButton(touchGearDownBtn, -1);
bindShiftButton(touchGearUpBtn, 1);

window.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement)?.tagName;
  if (tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA') return;
  const k = e.key.toLowerCase();
  if (k === 'a' || e.key === 'ArrowLeft') driveInput.kbLeft = true;
  if (k === 'd' || e.key === 'ArrowRight') driveInput.kbRight = true;
  if (k === 'w' || e.key === 'ArrowUp') driveInput.kbGas = true;
  if (k === 's' || e.key === 'ArrowDown') driveInput.kbBrake = true;
  if (k === 'y') tyreCall.accept();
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

logger.info('PitRace ready');
