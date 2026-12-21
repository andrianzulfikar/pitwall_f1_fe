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

export interface LobbyUser {
  sessionId: string;
  name: string;
  status: 'idle' | 'in_room';
  roomCode: string;
  roomId: string;
  circuitId: string;
}

export interface LobbyRoomInfo {
  roomCode: string;
  roomId: string;
  hostSessionId: string;
  hostName: string;
  circuitId: string;
  players: number;
  maxPlayers: number;
}

export interface LobbyInvite {
  fromSessionId: string;
  fromName: string;
  roomCode: string;
  roomId: string;
  circuitId: string;
}

export interface ConnectRoomOptions {
  roomId?: string;
  circuitId?: string;
  createNew?: boolean;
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
  private lobbyRoom: Room | null = null;
  public role: OnlineRole = 'offline';
  public teamIndex = -1;
  public currentRoomId = '';
  public currentRoomCode = '';

  constructor() {
    this.wsUrl = import.meta.env.VITE_WS_URL || 'ws://localhost:2567';
    this.client = new Client(this.wsUrl);
  }

  public isConnected(): boolean {
    return this.room !== null;
  }

  public isLobbyConnected(): boolean {
    return this.lobbyRoom !== null;
  }

  public getLobbySessionId(): string {
    return this.lobbyRoom?.sessionId ?? '';
  }

  public async connectLobby(
    playerName: string,
    callbacks: {
      onState: (users: LobbyUser[], rooms: LobbyRoomInfo[]) => void;
      onInvite: (invite: LobbyInvite) => void;
      onError?: (message: string) => void;
      onDisconnect?: () => void;
    }
  ): Promise<void> {
    if (this.lobbyRoom) return;
    const lobby = await this.client.joinOrCreate('pitwall_lobby', { name: playerName });
    this.lobbyRoom = lobby;

    lobby.onMessage('lobby_state', (data: { users?: LobbyUser[]; rooms?: LobbyRoomInfo[] }) => {
      callbacks.onState(data.users ?? [], data.rooms ?? []);
    });
    lobby.onMessage('invite_received', (invite: LobbyInvite) => {
      callbacks.onInvite(invite);
    });
    lobby.onMessage('lobby_error', (err: { message?: string }) => {
      callbacks.onError?.(err?.message ?? 'Terjadi kesalahan di lobi.');
    });
    lobby.onLeave(() => {
      this.lobbyRoom = null;
      callbacks.onDisconnect?.();
    });
  }

  public updateLobbyName(name: string): void {
    this.lobbyRoom?.send('set_profile', { name });
  }

  public registerHostedRoom(roomCode: string, roomId: string, circuitId: string, players = 1): void {
    this.currentRoomCode = roomCode;
    this.currentRoomId = roomId;
    this.lobbyRoom?.send('register_room', { roomCode, roomId, circuitId, players });
  }

  public sendInvite(targetSessionId: string, roomCode: string, roomId: string, circuitId: string): void {
    this.lobbyRoom?.send('send_invite', { targetSessionId, roomCode, roomId, circuitId });
  }

  public disconnectLobby(): void {
    if (this.lobbyRoom) {
      this.lobbyRoom.leave();
      this.lobbyRoom = null;
    }
  }

  public async connect(
    mode: 'player' | 'spectator',
    sim: RaceSimulation,
    onStatus: (status: OnlineStatus) => void,
    onTyreChange: (driverId: number, compound: TyreCompound) => void,
    opts?: ConnectRoomOptions
  ): Promise<string> {
    this.disconnect();

    if (opts?.roomId) {
      this.room = await this.client.joinById(opts.roomId, { mode, circuitId: opts.circuitId });
    } else if (opts?.createNew) {
      this.room = await this.client.create('monza_race', { mode, circuitId: opts.circuitId });
    } else {
      this.room = await this.client.joinOrCreate('monza_race', { mode, circuitId: opts?.circuitId });
    }
    this.currentRoomId = this.room.roomId;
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
      this.currentRoomId = '';
      this.currentRoomCode = '';
      sim.isRemoteControlled = false;
      this.room = null;
      this.lobbyRoom?.send('leave_room');
      onStatus({ role: 'offline', teamIndex: -1, activePlayers: 0, spectators: 0 });
    });

    return this.room.roomId;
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
    this.currentRoomId = '';
    this.currentRoomCode = '';
    this.lobbyRoom?.send('leave_room');
    this.role = 'offline';
    this.teamIndex = -1;
  }
}
