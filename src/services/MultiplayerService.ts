import { Client, Room } from 'colyseus.js';
import { cleanPlayerName, DEFAULT_QUALI_LAPS, TimeOfDay } from '../core/config';
import { logger } from '../core/logger';
import { ErsMode, PaceMode, PitState, RaceSimulation, TyreCompound, Weather } from '../engine/RaceSimulation';

/**
 * Penanda penonton di `/lobby/sync`: batas lap LobbyFn, jauh di atas lap balapan terbanyak (30).
 * shortcut: penonton masih menulis satu baris ke server; ganti dengan field peran saat LobbyFn diubah lagi.
 */
const SPECTATOR_LAP = 200;
/** Laporan pemain lain yang lebih tua dari ini tidak diproyeksikan lebih jauh. */
const PEER_STALE_SEC = 1.5;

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
  /** Pembalap pilihan (1..20); 0 = belum memilih, penonton, atau versi lama. */
  driverId?: number;
  ready?: boolean;
}

export interface LobbyRoomInfo {
  roomCode: string;
  roomId: string;
  hostSessionId: string;
  hostName: string;
  circuitId: string;
  players: number;
  maxPlayers: number;
  started?: boolean;
  /** Waktu server (ms) saat host menekan Mulai Balapan. */
  startedAt?: number;
  /** Jumlah lap pilihan host (LobbyFn BE 0.0.6+; kosong dari BE lama). */
  totalLaps?: number;
  /** Lap kualifikasi pilihan host (LobbyFn BE 0.0.11+; kosong dari BE lama). */
  qualiLaps?: number;
  weather?: Weather;
  timeOfDay?: TimeOfDay;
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
  totalLaps?: number;
}

/** Bagian baris sync yang menetapkan hasil kualifikasi dan grid bersama. */
interface SharedRow {
  sessionId: string;
  grid?: number[];
  gridAt?: number;
  quali?: number[];
  qualiAt?: number;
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
  private readonly apiUrl: string;
  private client: Client;
  private room: Room | null = null;
  private lobbyRoom: Room | null = null;
  private httpLobbyActive = false;
  private httpSessionId: string;
  public httpPlayerName = 'Driver';
  private httpCircuitId = 'monza';
  private httpPollTimer: number | null = null;
  private httpSyncTimer: number | null = null;
  private httpPeerSlots = new Map<string, number>();
  /** Grid bersama balapan ini (`at` = waktu server ditetapkan); dikirim ulang tiap sync supaya bertahan saat host keluar. */
  private grid: { order: number[]; at: number } | null = null;
  /** Hasil kualifikasi bersama (ms, indeks = id - 1), dibagikan dengan cara yang sama. */
  private quali: { times: number[]; at: number } | null = null;
  /** Selisih jam server − jam lokal (ms), dari sampel dengan RTT terkecil. */
  private serverOffsetMs = 0;
  private bestRttMs = Infinity;
  private lastRooms: LobbyRoomInfo[] = [];

  /** Perkiraan waktu server sekarang (ms). */
  /** Jam server baru bisa dipakai setelah ada minimal satu sampel serverNow. */
  private clockSynced(): boolean {
    return Number.isFinite(this.bestRttMs);
  }

  public serverNow(): number {
    return Date.now() + this.serverOffsetMs;
  }

  private noteServerTime(serverNow: unknown, sentAt: number): void {
    const now = Date.now();
    const rtt = now - sentAt;
    if (typeof serverNow !== 'number' || !Number.isFinite(serverNow)) return;
    // Sampel lama makin kurang dipercaya agar jam yang bergeser tetap terkoreksi
    this.bestRttMs += 5;
    if (rtt <= this.bestRttMs) {
      this.bestRttMs = rtt;
      this.serverOffsetMs = serverNow + rtt / 2 - now;
    }
  }

  /** `startedAt` room yang sudah dipakai balapan di layar ini, dan yang milik balapan sebelumnya. */
  private usedStartedAt = 0;
  private pastStartedAt = 0;

  /** Waktu server (ms) host memulai balapan; 0 = belum dimulai, atau data lobi masih milik balapan sebelumnya. */
  public getRoomStartedAt(roomCode: string): number {
    const startedAt = this.lastRooms.find((r) => r.roomCode === roomCode)?.startedAt ?? 0;
    return startedAt === this.pastStartedAt ? 0 : startedAt;
  }

  /** Race Again: hitung mundur baru tidak boleh disamakan ke waktu start balapan yang baru selesai. */
  public forgetRaceStart(): void {
    this.pastStartedAt = this.usedStartedAt;
  }
  private seenInviteIds = new Set<string>();
  private httpCallbacks: {
    onState: (users: LobbyUser[], rooms: LobbyRoomInfo[]) => void;
    onInvite: (invite: LobbyInvite) => void;
    onError?: (message: string) => void;
    onDisconnect?: () => void;
  } | null = null;
  public role: OnlineRole = 'offline';
  public teamIndex = -1;
  public currentRoomId = '';
  public currentRoomCode = '';
  /** Pembalap pilihan pemain ini (0 = penonton) dan tanda siapnya; ikut di setiap heartbeat. */
  public driverId = 0;
  public ready = false;

  constructor() {
    this.wsUrl = import.meta.env.VITE_WS_URL || 'ws://localhost:2567';
    this.apiUrl = import.meta.env.VITE_API_URL || 'https://ca9qxzuyli.execute-api.ap-southeast-3.amazonaws.com';
    this.client = new Client(this.wsUrl);
    const saved = sessionStorage.getItem('pitwall_http_sid');
    if (saved) {
      this.httpSessionId = saved;
    } else {
      this.httpSessionId = `sid_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      sessionStorage.setItem('pitwall_http_sid', this.httpSessionId);
    }
  }

  public isConnected(): boolean {
    return this.room !== null;
  }

  /** Sedang di balapan online, lewat Colyseus atau lobi HTTP. */
  public isInRace(): boolean {
    return this.isConnected() || this.httpSyncTimer !== null;
  }

  public isLobbyConnected(): boolean {
    return this.lobbyRoom !== null || this.httpLobbyActive;
  }

  public isHttpLobbyMode(): boolean {
    return this.httpLobbyActive;
  }

  public getLobbySessionId(): string {
    return this.httpLobbyActive ? this.httpSessionId : (this.lobbyRoom?.sessionId ?? '');
  }

  private async postLobby(path: string, body: Record<string, unknown>): Promise<void> {
    await fetch(`${this.apiUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  private async pollHttpLobby(): Promise<void> {
    if (!this.httpLobbyActive || !this.httpCallbacks) return;
    try {
      await this.postLobby('/lobby/heartbeat', {
        sessionId: this.httpSessionId,
        name: this.httpPlayerName,
        status: this.currentRoomCode ? 'in_room' : 'idle',
        roomCode: this.currentRoomCode,
        roomId: this.currentRoomId,
        circuitId: this.httpCircuitId,
        driverId: this.driverId,
        ready: this.ready,
      });
      const sentAt = Date.now();
      const res = await fetch(`${this.apiUrl}/lobby/state?sessionId=${encodeURIComponent(this.httpSessionId)}`);
      if (!res.ok) return;
      const data = (await res.json()) as {
        users?: LobbyUser[];
        rooms?: LobbyRoomInfo[];
        invites?: Array<LobbyInvite & { id?: string }>;
        serverNow?: number;
      };
      this.noteServerTime(data.serverNow, sentAt);
      this.lastRooms = data.rooms ?? [];
      this.httpCallbacks.onState(data.users ?? [], data.rooms ?? []);
      for (const inv of data.invites ?? []) {
        const key = inv.id || `${inv.fromSessionId}_${inv.roomCode}`;
        if (!this.seenInviteIds.has(key)) {
          this.seenInviteIds.add(key);
          this.httpCallbacks.onInvite(inv);
        }
      }
    } catch (err) {
      logger.warn('HTTP lobby poll failed', { err: String(err) });
    }
  }

  private async connectHttpLobby(
    playerName: string,
    callbacks: {
      onState: (users: LobbyUser[], rooms: LobbyRoomInfo[]) => void;
      onInvite: (invite: LobbyInvite) => void;
      onError?: (message: string) => void;
      onDisconnect?: () => void;
    }
  ): Promise<void> {
    this.httpPlayerName = playerName;
    this.httpCallbacks = callbacks;
    this.httpLobbyActive = true;
    await this.pollHttpLobby();
    if (this.httpPollTimer !== null) window.clearInterval(this.httpPollTimer);
    this.httpPollTimer = window.setInterval(() => void this.pollHttpLobby(), 2500);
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
    if (this.isLobbyConnected()) return;

    // On HTTPS (CloudFront stg/prod), use serverless AWS Lambda + DynamoDB Lobby ($0 Free Tier)
    if (window.location.protocol === 'https:' && !import.meta.env.VITE_WS_URL) {
      await this.connectHttpLobby(playerName, callbacks);
      return;
    }

    try {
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
    } catch {
      await this.connectHttpLobby(playerName, callbacks);
    }
  }

  /** Nama, pembalap, atau tanda siap berubah: kirim sekarang, jangan menunggu polling berikutnya. */
  public updateProfile(profile: { name?: string; driverId?: number; ready?: boolean }): void {
    this.httpPlayerName = profile.name ?? this.httpPlayerName;
    this.driverId = profile.driverId ?? this.driverId;
    this.ready = profile.ready ?? this.ready;
    if (this.httpLobbyActive) {
      void this.pollHttpLobby();
      return;
    }
    if (profile.name) this.lobbyRoom?.send('set_profile', { name: profile.name });
  }

  /** Simpan/perbarui room di LobbyFn. Hanya untuk host: LobbyFn menolak tulisan dari pemain lain. */
  public registerHostedRoom(roomCode: string, roomId: string, circuitId: string, players: number, started: boolean, totalLaps: number, weather: Weather = 'dry', timeOfDay: TimeOfDay = 'day', qualiLaps = DEFAULT_QUALI_LAPS): void {
    this.currentRoomCode = roomCode;
    this.currentRoomId = roomId;
    this.httpCircuitId = circuitId;
    if (this.httpLobbyActive) {
      // Daftar room di sini masih memuat start balapan lama sampai polling berikutnya
      if (started) this.pastStartedAt = this.lastRooms.find((r) => r.roomCode === roomCode)?.startedAt ?? 0;
      void this.postLobby('/lobby/room', {
        sessionId: this.httpSessionId,
        hostName: this.httpPlayerName,
        roomCode,
        roomId,
        circuitId,
        players,
        started,
        totalLaps,
        qualiLaps,
        weather,
        timeOfDay,
        driverId: this.driverId,
        ready: this.ready,
      }).then(() => this.pollHttpLobby());
      return;
    }
    this.lobbyRoom?.send('register_room', { roomCode, roomId, circuitId, players });
  }

  /** Tamu menandai dirinya di room host lewat heartbeat (tanpa menimpa data room milik host). */
  public markJoinedRoom(roomCode: string, roomId: string, circuitId: string): void {
    this.currentRoomCode = roomCode;
    this.currentRoomId = roomId;
    this.httpCircuitId = circuitId;
    this.pastStartedAt = 0;
    if (this.httpLobbyActive) void this.pollHttpLobby();
  }

  public sendInvite(targetSessionId: string, roomCode: string, roomId: string, circuitId: string): void {
    if (this.httpLobbyActive) {
      void this.postLobby('/lobby/invite', {
        fromSessionId: this.httpSessionId,
        fromName: this.httpPlayerName,
        targetSessionId,
        roomCode,
        roomId,
        circuitId,
      });
      return;
    }
    this.lobbyRoom?.send('send_invite', { targetSessionId, roomCode, roomId, circuitId });
  }

  public disconnectLobby(): void {
    this.stopHttpRaceSync();
    if (this.httpPollTimer !== null) {
      window.clearInterval(this.httpPollTimer);
      this.httpPollTimer = null;
    }
    if (this.httpLobbyActive) {
      void this.postLobby('/lobby/leave', {
        sessionId: this.httpSessionId,
        roomCode: this.currentRoomCode,
      });
      this.httpLobbyActive = false;
      this.httpCallbacks = null;
    }
    if (this.lobbyRoom) {
      this.lobbyRoom.leave();
      this.lobbyRoom = null;
    }
  }

  public startHttpRaceSync(
    roomCode: string,
    sim: RaceSimulation,
    getMyDriverId: () => number,
    onPeersCount?: (count: number) => void,
    getMyCarColor?: () => string,
    onPeerColor?: (driverId: number, hexColor: string) => void,
    spectating = false
  ): void {
    this.stopHttpRaceSync();
    if (!this.httpLobbyActive || !roomCode) return;
    this.currentRoomCode = roomCode;
    // Mobil online dikunci sejak awal: mengikuti pilihan HUD membuat mobil lain dikirim sebagai pemain ini
    const myDriverId = getMyDriverId();
    sim.onlineDriverId = spectating ? null : myDriverId;
    sim.onlineSpectating = spectating;

    // Satu request sekaligus: Lambda lambat (>250 ms) dulu menumpuk & balasan lama menimpa yang baru
    let inFlight = false;
    const tick = async () => {
      if (inFlight || !this.httpLobbyActive || this.currentRoomCode !== roomCode) return;
      const myDriver = sim.drivers.find((d) => d.id === myDriverId) || sim.drivers[0];
      if (!myDriver) return;
      inFlight = true;
      try {
        const sentAt = Date.now();
        // Server mencap waktu saat paket tiba; majukan posisi sebesar waktu kirim satu arah agar cap itu tepat
        // Mundur dikirim sebagai laju 0: layar lain memproyeksikan laju selalu ke depan
        const speedKmh = sim.isReversing(myDriver.id) ? 0 : myDriver.speedKmh;
        const lead = myDriver.pitState === 'track' ? sim.progressPerSec(speedKmh) * (Number.isFinite(this.bestRttMs) ? this.bestRttMs / 2000 : 0) : 0;
        // Lap terakhir kualifikasi baru dianggap selesai setelah garisnya benar-benar dilewati, supaya waktunya ikut terkirim
        const ahead = myDriver.totalProgress + lead;
        const totalProgress = sim.racePhase === 'formation' && sim.qualiLaps > 0 && !sim.qualiDone(myDriver) ? Math.min(ahead, sim.qualiLaps - 1e-6) : ahead;
        // Balapan ditutup sebelum mobil ini finis: posisi lamanya tidak boleh terbaca sebagai peserta balapan berikutnya
        const missedFinish = sim.racePhase === 'finished' && !myDriver.finishedAt;
        // Milik balapan sebelumnya (mis. sebelum restart) tidak dikirim lagi
        const held = this.grid && this.gridInThisRace(this.grid.at, sim) ? this.grid : null;
        const quali = this.quali && this.gridInThisRace(this.quali.at, sim) ? this.quali : null;
        const res = await fetch(`${this.apiUrl}/lobby/sync`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          // Request macet tidak boleh menahan sinkron selamanya (guard inFlight)
          signal: AbortSignal.timeout(4000),
          body: JSON.stringify({
            roomCode,
            sessionId: this.httpSessionId,
            name: this.httpPlayerName,
            trackT: (myDriver.trackT + lead) % 1,
            laneOffset: myDriver.laneOffset,
            speedKmh,
            lap: spectating || missedFinish ? SPECTATOR_LAP : myDriver.lap,
            totalProgress,
            tyreCompound: myDriver.tyreCompound,
            carColor: getMyCarColor?.() || '#10b981',
            driverId: spectating ? 0 : myDriverId,
            pitState: myDriver.pitState,
            pitT: sim.toSharedPitT(myDriver),
            finishedAt: myDriver.finishedAt ? Math.round(myDriver.finishedAt + this.serverOffsetMs) : 0,
            formationAt: myDriver.formationAt ? Math.round(myDriver.formationAt + this.serverOffsetMs) : 0,
            qualiMs: myDriver.qualiMs ?? 0,
            ...(held && { grid: held.order, gridAt: held.at }),
            ...(quali && { quali: quali.times, qualiAt: quali.at }),
          }),
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          peers?: Array<{
            sessionId: string;
            name: string;
            trackT: number;
            laneOffset: number;
            speedKmh: number;
            lap: number;
            totalProgress: number;
            tyreCompound: string;
            carColor?: string;
            pitState?: string;
            pitT?: number;
            updatedAt?: number;
            finishedAt?: number;
            driverId?: number;
            formationAt?: number;
            grid?: number[];
            gridAt?: number;
            qualiMs?: number;
            quali?: number[];
            qualiAt?: number;
          }>;
          serverNow?: number;
        };
        // Keluar atau pindah room saat request berjalan: balasan lama tidak boleh dipakai
        if (this.httpSyncTimer !== timer) return;
        this.noteServerTime(data.serverNow, sentAt);
        const peers = (data.peers ?? []).filter((p) => p.lap !== SPECTATOR_LAP);

        if (sim.racePhase === 'formation') {
          // Lap formasi disamakan ke waktu server saat host menekan Mulai Balapan
          const startedAt = this.getRoomStartedAt(roomCode);
          if (startedAt > 0 && this.clockSynced()) {
            this.usedStartedAt = startedAt;
            sim.alignFormation((this.serverNow() - startedAt) / 1000);
            sim.setWeatherSeed(`${roomCode}${startedAt}`);
          }
        }
        // Pemain yang masih di layar finis balapan sebelumnya belum ikut balapan ini
        const inThisRace = (finishedAt = 0) => !finishedAt || finishedAt - this.serverOffsetMs >= sim.raceStartedAt;
        const remotePeers = peers.filter((p) => p.sessionId !== this.httpSessionId && inThisRace(p.finishedAt));
        const activeIds = new Set(remotePeers.map((p) => p.sessionId));

        for (const [sid, driverId] of this.httpPeerSlots) {
          if (!activeIds.has(sid)) {
            const drv = sim.drivers.find((d) => d.id === driverId);
            if (drv) drv.isRemotePeer = false;
            this.httpPeerSlots.delete(sid);
          }
        }

        const usedDriverIds = new Set<number>([...(spectating ? [] : [myDriver.id]), ...this.httpPeerSlots.values()]);
        const teamOf = (id: number) => sim.drivers.find((d) => d.id === id)?.teamIndex;
        for (const peer of remotePeers) {
          let slotDriverId = this.httpPeerSlots.get(peer.sessionId);
          // Pakai pembalap yang ia pilih di room, supaya tim & teluk pitnya sama di semua layar
          const chosen = sim.drivers.find((d) => d.id === peer.driverId)?.id;
          if (chosen && chosen !== slotDriverId && !usedDriverIds.has(chosen)) {
            const old = sim.drivers.find((d) => d.id === slotDriverId);
            if (old) {
              old.isRemotePeer = false;
              usedDriverIds.delete(old.id);
            }
            slotDriverId = chosen;
            this.httpPeerSlots.set(peer.sessionId, slotDriverId);
            usedDriverIds.add(slotDriverId);
          }
          if (!slotDriverId) {
            // Tidak memilih atau bentrok: utamakan tim yang belum dipakai pemain lain, supaya tiap pemain punya gedung pit sendiri
            const usedTeams = new Set(Array.from(usedDriverIds, teamOf));
            const free = sim.drivers.filter((d) => !usedDriverIds.has(d.id) && !d.isPlayer);
            const candidate = free.find((d) => !usedTeams.has(d.teamIndex)) ?? free[0];
            if (!candidate) continue;
            slotDriverId = candidate.id;
            this.httpPeerSlots.set(peer.sessionId, slotDriverId);
            usedDriverIds.add(slotDriverId);
          }
          const drv = sim.drivers.find((d) => d.id === slotDriverId);
          if (!drv) continue;
          if (!drv.isRemotePeer) {
            drv.trackT = peer.trackT;
            drv.laneOffset = peer.laneOffset;
            // Mobil AI yang diambil alih mungkin sedang jatuh dari jalan layang
            drv.fallDrop = 0;
            drv.fallVelocity = 0;
            drv.fallTimer = 0;
            drv.finishedAt = undefined;
          }
          drv.isRemotePeer = true;
          // Dead reckoning: data peer sudah berumur (interval kirim + jaringan); proyeksikan ke posisi sekarang
          const ageSec = peer.updatedAt && this.clockSynced() ? Math.max(0, Math.min(PEER_STALE_SEC, (this.serverNow() - peer.updatedAt) / 1000)) : 0;
          drv.peerStale = ageSec >= PEER_STALE_SEC;
          const ahead = peer.pitState && peer.pitState !== 'track' ? 0 : sim.progressPerSec(peer.speedKmh) * ageSec;
          drv.targetTrackT = (peer.trackT + ahead) % 1;
          drv.targetLaneOffset = peer.laneOffset;
          drv.speedKmh = peer.speedKmh;
          drv.lap = peer.lap;
          if (sim.racePhase === 'formation' || sim.racePhase === 'countdown') {
            const doneAt = peer.formationAt ? peer.formationAt - this.serverOffsetMs : 0;
            drv.formationAt = doneAt && doneAt >= sim.raceStartedAt ? doneAt : undefined;
            drv.peerQualiDone = peer.totalProgress >= sim.qualiLaps;
            if (!sim.qualiClosed) drv.qualiMs = peer.qualiMs || undefined;
          }
          // Waktu finis dari server supaya urutan sama di semua layar; tanpa itu pakai saat finisnya terlihat di sini
          if (peer.lap <= sim.totalLaps) drv.finishedAt = undefined;
          else drv.finishedAt = peer.finishedAt ? peer.finishedAt - this.serverOffsetMs : (drv.finishedAt ?? Date.now());
          drv.totalProgress = peer.totalProgress + ahead;
          const pitState = (['track', 'pit_in', 'pit_box', 'pit_out'].includes(peer.pitState ?? '') ? peer.pitState : 'track') as PitState;
          // Baru keluar pit: langsung di posisi trek peer (bukan meluncur dari posisi masuk pit)
          if (pitState === 'track' && drv.pitState !== 'track') {
            drv.trackT = drv.targetTrackT;
            drv.laneOffset = peer.laneOffset;
          }
          sim.syncPeerPit(drv, pitState, peer.pitT ?? 0);
          drv.tyreCompound = (['S', 'M', 'H', 'I', 'W'].includes(peer.tyreCompound) ? peer.tyreCompound : 'M') as TyreCompound;
          drv.fullName = cleanPlayerName(peer.name) || 'Driver';
          drv.code = peer.name.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'PLR';
          if (peer.carColor) {
            onPeerColor?.(drv.id, peer.carColor);
          }
        }
        this.syncGrid(sim, roomCode, data.peers ?? [], remotePeers.map((p) => p.sessionId), spectating);
        onPeersCount?.(peers.length);
      } catch {
        // Ignore transient network errors during sync
      } finally {
        inFlight = false;
      }
    };

    void tick();
    const timer = window.setInterval(() => void tick(), 250);
    this.httpSyncTimer = timer;
  }

  private gridInThisRace(at: number, sim: RaceSimulation): boolean {
    return at - this.serverOffsetMs >= sim.raceStartedAt;
  }

  /**
   * AI disimulasikan sendiri di tiap layar, jadi waktu kualifikasi dan urutannya beda: satu hasil dan satu grid dipakai
   * bersama. Diambil dari baris host, lalu sessionId terkecil; kalau belum ada, pemimpin (host yang ikut balapan, atau
   * sessionId pemain terkecil) menetapkannya.
   */
  private syncGrid(sim: RaceSimulation, roomCode: string, rows: SharedRow[], peerIds: string[], spectating: boolean): void {
    if (sim.racePhase !== 'formation' && sim.racePhase !== 'countdown') return;
    const hostId = this.lastRooms.find((r) => r.roomCode === roomCode)?.hostSessionId ?? '';
    const rank = (id: string) => (id === hostId ? '' : id);
    // Hanya baris host dan peserta balapan ini; penonton tidak ikut menentukan grid
    const trusted = new Set([hostId, this.httpSessionId, ...peerIds]);
    const shared = (list: 'grid' | 'quali', time: 'gridAt' | 'qualiAt') =>
      rows
        .filter((r) => trusted.has(r.sessionId) && Array.isArray(r[list]) && r[time] && this.gridInThisRace(r[time], sim))
        .sort((a, b) => (rank(a.sessionId) < rank(b.sessionId) ? -1 : 1))[0];
    const players = [this.httpSessionId, ...peerIds].sort();
    const leading = !spectating && (players.includes(hostId) ? hostId : players[0]) === this.httpSessionId;

    const result = shared('quali', 'qualiAt');
    const times = result ? result.quali! : leading ? sim.qualiResult() : null;
    if (times && (!this.quali || !this.gridInThisRace(this.quali.at, sim) || times.some((ms, i) => ms !== this.quali!.times[i]))) {
      this.quali = { times, at: result ? result.qualiAt! : Math.round(this.serverNow()) };
      sim.applyQuali(times, (this.serverNow() - this.quali.at) / 1000);
    }

    const row = shared('grid', 'gridAt');
    let next = row ? { order: row.grid!, at: row.gridAt! } : this.grid && this.gridInThisRace(this.grid.at, sim) ? this.grid : null;
    if (!next && leading) {
      const order = sim.formationResult();
      if (order) next = { order, at: Math.round(this.serverNow()) };
    }
    if (!next) return;
    const elapsed = (this.serverNow() - next.at) / 1000;
    const sameGrid = !sim.gridOrder || sim.gridOrder.every((id, i) => id === next.order[i]);
    if (sim.racePhase === 'countdown' && sameGrid) sim.alignCountdown(elapsed);
    else if (!sim.applyGrid(next.order, elapsed)) return;
    this.grid = next;
  }

  public stopHttpRaceSync(sim?: RaceSimulation): void {
    if (this.httpSyncTimer !== null) {
      window.clearInterval(this.httpSyncTimer);
      this.httpSyncTimer = null;
    }
    if (sim) {
      for (const driverId of this.httpPeerSlots.values()) {
        const drv = sim.drivers.find((d) => d.id === driverId);
        if (drv) drv.isRemotePeer = false;
      }
      sim.leaveOnlineRace();
    }
    this.httpPeerSlots.clear();
    this.grid = null;
    this.quali = null;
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
      this.room = await this.client.create('monza_race', { mode, circuitId: opts.circuitId, totalLaps: opts.totalLaps });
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
    this.room.onStateChange((state: { cars?: Iterable<RemoteCarData>; totalLaps?: number; activePlayers?: number; spectators?: number }) => {
      if (!state.cars) return;
      if (state.totalLaps) sim.setTotalLaps(state.totalLaps);
      for (const rc of state.cars) {
        const local = sim.drivers.find((d) => d.id === rc.id);
        if (!local) continue;
        const prevTyre = local.tyreCompound;
        const prevPitState = local.pitState;
        local.lap = rc.lap;
        local.targetTrackT = rc.trackT;
        local.targetPitT = sim.fromSharedPitT(local, rc.pitT);
        if (isFirstSync || prevPitState !== rc.pitState) {
          local.trackT = rc.trackT;
          local.pitT = local.targetPitT;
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
    const oldCode = this.currentRoomCode;
    this.currentRoomId = '';
    this.currentRoomCode = '';
    if (this.httpLobbyActive && oldCode) {
      void this.postLobby('/lobby/leave', { sessionId: this.httpSessionId, roomCode: oldCode });
    } else {
      this.lobbyRoom?.send('leave_room');
    }
    this.role = 'offline';
    this.teamIndex = -1;
  }
}
