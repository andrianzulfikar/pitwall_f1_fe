import { Client, Room } from 'colyseus.js';
import { logger } from '../core/logger';
import { ErsMode, PaceMode, PitState, RaceSimulation, TyreCompound } from '../engine/RaceSimulation';

export type OnlineRole = 'offline' | 'player' | 'spectator';

export interface OnlineStatus {
  role: OnlineRole;
  teamIndex: number;
  activePlayers: number;
  spectators: number;
}

interface RemoteCarData {
  id: number;
  teamIndex: number;
  lap: number;
  trackT: number;
  totalProgress: number;
  speedKmh: number;
  tyreCompound: string;
  tyreLife: number;
  tyreTemp: number;
  fuelKg: number;
  ersBattery: number;
  pace: string;
  ersMode: string;
  pitState: string;
  pitT: number;
  boxRequested: boolean;
  nextTyre: string;
}

/**
 * Mengelola koneksi real-time ke server Colyseus (EC2 t3.micro Free Tier / lokal).
 */
export class MultiplayerService {
  private readonly wsUrl: string;
  private client: Client;
  private room: Room | null = null;
  public role: OnlineRole = 'offline';
  public teamIndex = -1;

  constructor() {
    this.wsUrl = import.meta.env.VITE_WS_URL || 'ws://localhost:2567';
    this.client = new Client(this.wsUrl);
  }

  public isConnected(): boolean {
    return this.room !== null;
  }

  public async connect(
    mode: 'player' | 'spectator',
    sim: RaceSimulation,
    onStatus: (status: OnlineStatus) => void,
    onTyreChange: (driverId: number, compound: TyreCompound) => void
  ): Promise<void> {
    this.disconnect();

    this.room = await this.client.joinOrCreate('monza_race', { mode });
    sim.isRemoteControlled = true;

    this.room.onMessage('assigned', (msg: { role: 'player' | 'spectator'; teamIndex: number }) => {
      this.role = msg.role;
      this.teamIndex = msg.teamIndex;
      sim.setPlayerTeam(msg.teamIndex);
      logger.info('Assigned multiplayer role', { role: msg.role, teamIndex: msg.teamIndex });
    });

    let isFirstSync = true;
    this.room.onStateChange((state: { cars?: Iterable<RemoteCarData>; activePlayers?: number; spectators?: number }) => {
      if (!state.cars) return;
      for (const rc of state.cars) {
        const local = sim.drivers.find((d) => d.id === rc.id);
        if (!local) continue;
        const prevTyre = local.tyreCompound;
        const prevPitState = local.pitState;
        local.lap = rc.lap;
        local.targetTrackT = rc.trackT;
        local.targetPitT = rc.pitT;
        if (isFirstSync || prevPitState !== rc.pitState) {
          local.trackT = rc.trackT;
          local.pitT = rc.pitT;
        }
        local.totalProgress = rc.totalProgress;
        local.speedKmh = rc.speedKmh;
        local.tyreCompound = rc.tyreCompound as TyreCompound;
        local.tyreLife = rc.tyreLife;
        local.tyreTemp = rc.tyreTemp;
        local.fuelKg = rc.fuelKg;
        local.ersBattery = rc.ersBattery;
        local.pace = rc.pace as PaceMode;
        local.ersMode = rc.ersMode as ErsMode;
        local.pitState = rc.pitState as PitState;
        local.boxRequested = rc.boxRequested;
        local.nextTyre = rc.nextTyre as TyreCompound;
        if (prevTyre !== local.tyreCompound) {
          onTyreChange(local.id, local.tyreCompound);
        }
      }
      isFirstSync = false;

      onStatus({
        role: this.role,
        teamIndex: this.teamIndex,
        activePlayers: state.activePlayers ?? 0,
        spectators: state.spectators ?? 0,
      });
    });

    this.room.onLeave(() => {
      this.role = 'offline';
      this.teamIndex = -1;
      sim.isRemoteControlled = false;
      this.room = null;
      onStatus({ role: 'offline', teamIndex: -1, activePlayers: 0, spectators: 0 });
    });
  }

  public sendCommand(driverId: number, action: 'pace' | 'ers' | 'tyre' | 'box', val?: string): void {
    if (!this.room || this.role !== 'player') return;
    this.room.send('command', { driverId, action, val });
  }

  public disconnect(): void {
    if (this.room) {
      this.room.leave();
      this.room = null;
    }
    this.role = 'offline';
    this.teamIndex = -1;
  }
}
