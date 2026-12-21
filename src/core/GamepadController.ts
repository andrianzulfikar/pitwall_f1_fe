import { logger } from './logger';

export interface GamepadCallbacks {
  onConnectionChange: (connected: boolean, label: string) => void;
  onSwitchDriver: (dir: -1 | 1) => void;
  onStepPace: (dir: -1 | 1) => void;
  onStepErs: (dir: -1 | 1) => void;
  onToggleBox: () => void;
  onCycleTyre: () => void;
  onCycleCamera: () => void;
  onTogglePause: () => void;
  onCameraPan: (dx: number, dz: number) => void;
  onCameraZoom: (delta: number) => void;
  onManualDrive?: (steer: number, throttle: number, brake: number) => void;
  onGearShift?: (delta: 1 | -1) => boolean;
}

const DEADZONE = 0.18;

/**
 * Mengelola input DualShock 4 (PS4 Bluetooth/USB) via Web Gamepad API
 * tanpa dependensi tambahan dan tanpa alokasi objek di loop render.
 */
export class GamepadController {
  private readonly cb: GamepadCallbacks;
  private activeIndex: number | null = null;
  private prevPressed: boolean[] = new Array(18).fill(false);

  constructor(callbacks: GamepadCallbacks) {
    this.cb = callbacks;
    window.addEventListener('gamepadconnected', this.handleConnect);
    window.addEventListener('gamepaddisconnected', this.handleDisconnect);

    const existing = navigator.getGamepads?.() ?? [];
    for (const gp of existing) {
      if (gp) {
        this.activeIndex = gp.index;
        this.cb.onConnectionChange(true, gp.id);
        break;
      }
    }
  }

  private handleConnect = (e: GamepadEvent): void => {
    this.activeIndex = e.gamepad.index;
    logger.info('Gamepad connected', { id: e.gamepad.id, mapping: e.gamepad.mapping });
    this.cb.onConnectionChange(true, e.gamepad.id);
  };

  private handleDisconnect = (e: GamepadEvent): void => {
    if (this.activeIndex === e.gamepad.index) {
      this.activeIndex = null;
      this.prevPressed.fill(false);
      logger.info('Gamepad disconnected', { id: e.gamepad.id });
      this.cb.onConnectionChange(false, e.gamepad.id);
    }
  };

  private isJustPressed(gp: Gamepad, btnIndex: number): boolean {
    const pressed = Boolean(gp.buttons[btnIndex]?.pressed);
    const was = this.prevPressed[btnIndex];
    this.prevPressed[btnIndex] = pressed;
    return pressed && !was;
  }

  public poll(dt: number): void {
    if (this.activeIndex === null) return;
    const gp = navigator.getGamepads?.()[this.activeIndex];
    if (!gp) return;

    // Tombol aksi (edge-triggered agar tidak spam). Di mode Gear Manual, L1/R1 pindah gigi.
    if (this.isJustPressed(gp, 4)) {
      if (!this.cb.onGearShift?.(-1)) this.cb.onSwitchDriver(-1);
    }
    if (this.isJustPressed(gp, 5)) {
      if (!this.cb.onGearShift?.(1)) this.cb.onSwitchDriver(1);
    }

    if (this.isJustPressed(gp, 12)) this.cb.onStepPace(1); // D-Pad Up
    if (this.isJustPressed(gp, 13)) this.cb.onStepPace(-1); // D-Pad Down

    if (this.isJustPressed(gp, 14)) this.cb.onStepErs(-1); // D-Pad Left
    if (this.isJustPressed(gp, 15)) this.cb.onStepErs(1); // D-Pad Right

    if (this.isJustPressed(gp, 0)) this.cb.onToggleBox(); // Cross (X)
    if (this.isJustPressed(gp, 3)) this.cb.onCycleTyre(); // Triangle
    if (this.isJustPressed(gp, 2)) this.cb.onCycleCamera(); // Square
    if (this.isJustPressed(gp, 9)) this.cb.onTogglePause(); // Options

    // Left Stick X -> Setir mobil, R2 (btn 7) -> Throttle, L2 (btn 6) -> Brake
    const lx = gp.axes[0] ?? 0;
    const steer = Math.abs(lx) > 0.15 ? lx : 0;
    const throttle = gp.buttons[7]?.value ?? 0;
    const brake = gp.buttons[6]?.value ?? 0;
    this.cb.onManualDrive?.(steer, throttle > 0.08 ? throttle : 0, brake > 0.08 ? brake : 0);

    // Right Stick (Axes 2, 3) -> Pan / Zoom kamera halus
    const rx = gp.axes[2] ?? 0;
    if (Math.abs(rx) > DEADZONE) {
      this.cb.onCameraPan(rx * 42 * dt, 0);
    }

    // Right Stick Y (Axis 3) -> Zoom kamera halus
    const ry = gp.axes[3] ?? 0;
    if (Math.abs(ry) > DEADZONE) {
      this.cb.onCameraZoom(ry * 0.9 * dt);
    }
  }

  public dispose(): void {
    window.removeEventListener('gamepadconnected', this.handleConnect);
    window.removeEventListener('gamepaddisconnected', this.handleDisconnect);
  }
}
