import { CircuitId } from '../../engine/circuits';
import { LobbyInvite, LobbyRoomInfo, LobbyUser, MultiplayerService } from '../../services/MultiplayerService';
import { t } from '../../core/i18n';
import { DEFAULT_QUALI_LAPS, DEFAULT_TOTAL_LAPS, F1_TEAMS, LAP_OPTIONS, parseQualiLaps, parseTimeOfDay, QUALI_LAP_OPTIONS, shuffleNames, TimeOfDay } from '../../core/config';
import { CIRCUIT_IDS, CIRCUIT_INFO, circuitOptionsHtml, flagHtml, parseCircuitId } from '../../core/circuitInfo';
import { Weather, WEATHERS } from '../../engine/RaceSimulation';
import { Garage, teamIndexOf } from '../garage/Garage';

export interface HttpRace {
  roomCode: string;
  circuitId: CircuitId;
  totalLaps: number;
  qualiLaps: number;
  weather: Weather;
  timeOfDay: TimeOfDay;
  spectating: boolean;
}

export interface OnlineLobbyCallbacks {
  onCreateOrJoin: (opts: {
    mode: 'player' | 'spectator';
    roomId?: string;
    roomCode?: string;
    circuitId: CircuitId;
    createNew?: boolean;
    totalLaps?: number;
  }) => Promise<string | null>;
  onHttpRoomEnter?: (race: HttpRace) => void;
  onLeaveRace: () => void;
  getCurrentCircuit: () => CircuitId;
  /** Lap default untuk room baru (pilihan Single Player terakhir). */
  getDefaultLaps: () => number;
  getDefaultQualiLaps: () => number;
  garage: Pick<Garage, 'moveTo' | 'driverId' | 'playerName' | 'setTaken' | 'setWeather' | 'render'>;
}

const parseWeather = (raw: unknown): Weather => WEATHERS.find((w) => w === raw) ?? 'dry';
export const WEATHER_LABEL: Record<Weather, string> = { dry: 'Kering', light: 'Hujan ringan', heavy: 'Hujan deras' };
export const TIME_LABEL: Record<TimeOfDay, string> = { day: 'Siang', afternoon: 'Sore', night: 'Malam' };

/** Balapan mulai sendiri bila ada lawan dan semua pemain di room sudah siap. */
export function allReady(meReady: boolean, others: Array<Pick<LobbyUser, 'ready'>>): boolean {
  return meReady && others.length > 0 && others.every((u) => u.ready === true);
}

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

/**
 * Halaman overlay Online Lobby: menampilkan daftar pemain online,
 * room balapan aktif, pembuatan room dengan kode/link undangan, dan toast invite masuk.
 * Shell dirender sekali agar keyboard HP & posisi scroll tidak ter-reset saat polling.
 */
export class OnlineLobby {
  private readonly overlay: HTMLElement;
  private readonly toast: HTMLElement;
  private readonly mp: MultiplayerService;
  private readonly cb: OnlineLobbyCallbacks;

  private shellMounted = false;
  private users: LobbyUser[] = [];
  private rooms: LobbyRoomInfo[] = [];
  private lobbyStatus: 'offline' | 'connecting' | 'connected' | 'error' = 'offline';
  private activeRoomCode = '';
  private activeRoomId = '';
  private isRoomHost = false;
  private raceLaunched = false;
  /** `startedAt` balapan terakhir yang dimasuki, supaya balapan yang sudah selesai tidak dimasuki lagi. */
  private launchedAt = 0;
  private activeCircuit: CircuitId = 'monza';
  /** Lap room aktif: pilihan host, atau lap room yang kita masuki sebagai tamu. */
  private activeLaps = DEFAULT_TOTAL_LAPS;
  private activeQuali = DEFAULT_QUALI_LAPS;
  private activeWeather: Weather = 'dry';
  private activeTime: TimeOfDay = 'day';
  /** Baru masuk room: pembalap yang sudah dipakai orang lain harus dilepas. */
  private justJoined = false;
  private feedbackMsg = '';
  private shownRoomHtml = '';
  /** Kode room dari link undangan yang menunggu daftar room pertama dari server. */
  private linkRoomId = '';
  private roomsReceived = false;
  private pendingInvite: LobbyInvite | null = null;

  constructor(overlay: HTMLElement, toast: HTMLElement, mp: MultiplayerService, cb: OnlineLobbyCallbacks) {
    this.overlay = overlay;
    this.toast = toast;
    this.mp = mp;
    this.cb = cb;
    this.activeCircuit = cb.getCurrentCircuit();
  }

  public isOpen(): boolean {
    return !this.overlay.classList.contains('hidden');
  }

  public async open(): Promise<void> {
    this.overlay.classList.remove('hidden');
    if (!this.activeRoomCode) {
      this.activeCircuit = this.cb.getCurrentCircuit();
      this.activeLaps = this.cb.getDefaultLaps();
      this.activeQuali = this.cb.getDefaultQualiLaps();
    }
    this.mountShellOnce();
    this.cb.garage.moveTo(this.overlay.querySelector('#lobbyGarageSlot')!);
    this.patchDynamicSections();
    await this.ensureLobbyConnected();
  }

  /** Pilihan di garasi berubah: kabari pemain lain di room. */
  public onGarageChange(): void {
    this.mp.updateProfile({ name: this.cb.garage.playerName, driverId: this.cb.garage.driverId });
    // Nama host di daftar room hanya diperbarui lewat data room
    this.pushRoomSettings();
    if (this.isOpen()) this.patchDynamicSections();
  }

  public close(): void {
    this.linkRoomId = '';
    this.overlay.classList.add('hidden');
  }

  public async ensureLobbyConnected(): Promise<void> {
    if (this.mp.isLobbyConnected()) {
      this.lobbyStatus = 'connected';
      this.patchDynamicSections();
      return;
    }
    this.lobbyStatus = 'connecting';
    this.patchDynamicSections();
    try {
      await this.mp.connectLobby(this.cb.garage.playerName, {
        onState: (users, rooms) => {
          this.users = users;
          this.rooms = rooms;
          this.roomsReceived = true;
          this.lobbyStatus = 'connected';
          if (this.linkRoomId) this.joinLinkRoom();
          this.syncRoom();
          if (this.mp.isHttpLobbyMode() && this.isRoomHost && !this.raceLaunched && allReady(this.mp.ready, this.roomPlayers())) {
            this.startRace();
            return;
          }
          // Auto-start guest ketika host menekan 'Mulai Balapan'
          if (this.mp.isHttpLobbyMode() && this.activeRoomCode && !this.raceLaunched && !this.isRoomHost) {
            const myRoom = rooms.find((r) => r.roomCode === this.activeRoomCode);
            if (myRoom?.started && myRoom.startedAt !== this.launchedAt) {
              this.raceLaunched = true;
              this.enterHttpRoom(myRoom.roomCode, myRoom.roomId, parseCircuitId(myRoom.circuitId), myRoom.players, true, this.lapsOf(myRoom.roomCode));
              return;
            }
          }
          if (this.isOpen()) this.patchDynamicSections();
        },
        onInvite: (invite) => {
          this.pendingInvite = invite;
          this.renderToast();
        },
        onError: (msg) => {
          this.feedbackMsg = msg;
          if (this.isOpen()) this.patchDynamicSections();
        },
        onDisconnect: () => {
          this.lobbyStatus = 'offline';
          this.users = [];
          this.rooms = [];
          if (this.isOpen()) this.patchDynamicSections();
        },
      });
      this.lobbyStatus = 'connected';
      this.feedbackMsg = '';
    } catch {
      this.lobbyStatus = 'error';
      this.feedbackMsg = 'Server lobi belum aktif. Jalankan game-server (port 2567) atau coba lagi.';
    }
    this.patchDynamicSections();
  }

  public handleIncomingUrlInvite(): void {
    const params = new URLSearchParams(window.location.search);
    const roomId = params.get('room');
    const circuit = params.get('circuit') as CircuitId | null;
    if (!roomId) return;
    // Disimpan lokal: open() mengembalikan activeCircuit ke default
    const linkCircuit = CIRCUIT_IDS.find((id) => id === circuit);
    void this.open().then(async () => {
      // Lobi ditutup saat masih menghubungkan: undangan batal
      if (!this.isOpen()) return;
      if (linkCircuit) this.activeCircuit = linkCircuit;
      if (this.mp.isHttpLobbyMode()) {
        this.linkRoomId = roomId;
        // Polling pertama gagal (sinyal lemah): onState melanjutkan begitu daftar room tiba
        if (this.roomsReceived) this.joinLinkRoom();
        return;
      }
      const joined = await this.cb.onCreateOrJoin({
        mode: 'player',
        roomId,
        circuitId: this.activeCircuit,
      });
      if (joined) {
        this.activeRoomId = joined;
        this.close();
      }
    });
  }

  private joinLinkRoom(): void {
    const roomId = this.linkRoomId;
    this.linkRoomId = '';
    const room = this.rooms.find((r) => r.roomId === roomId);
    if (!room) {
      // Room sudah bubar: muat ulang berikutnya kembali ke menu awal
      this.rememberRoom('');
      this.feedbackMsg = t('Kode room "{code}" tidak ditemukan.', { code: roomId });
      this.patchDynamicSections();
      return;
    }
    // Sama seperti Join: menunggu host, atau langsung masuk bila balapan sudah dimulai
    this.waitInHttpRoom(room.roomCode, room.roomId, parseCircuitId(room.circuitId), room.players, false);
  }

  private enterHttpRoom(roomCode: string, roomId: string, circuitId: CircuitId, players: number, started: boolean, totalLaps: number, spectating = false): void {
    this.isRoomHost = this.isRoomHost && this.activeRoomCode === roomCode;
    this.activeRoomCode = roomCode;
    this.activeRoomId = roomId;
    this.activeCircuit = circuitId;
    this.activeLaps = totalLaps;
    const room = this.rooms.find((r) => r.roomCode === roomCode);
    this.launchedAt = room?.startedAt ?? 0;
    if (!this.isRoomHost && room) {
      this.activeQuali = parseQualiLaps(room.qualiLaps);
      this.activeWeather = parseWeather(room.weather);
      this.activeTime = parseTimeOfDay(room.timeOfDay);
    }
    // Tanda siap hanya berlaku untuk satu balapan
    this.mp.ready = false;
    this.mp.driverId = spectating ? 0 : this.cb.garage.driverId;
    // Tamu tidak menulis data room: room dan waktu start milik host
    if (this.isRoomHost) this.mp.registerHostedRoom(roomCode, roomId, circuitId, players, started, totalLaps, this.activeWeather, this.activeTime, this.activeQuali);
    else this.mp.markJoinedRoom(roomCode, roomId, circuitId);
    this.cb.garage.setWeather(this.activeWeather);
    this.cb.onHttpRoomEnter?.({ roomCode, circuitId, totalLaps, qualiLaps: this.activeQuali, weather: this.activeWeather, timeOfDay: this.activeTime, spectating });
    this.close();
  }

  /** Balapan online selesai: room kembali menunggu host menekan Mulai Balapan. */
  public onRaceFinished(): void {
    if (!this.mp.isHttpLobbyMode() || !this.activeRoomCode) return;
    this.raceLaunched = false;
    // Penonton kembali ke room sebagai pemain, di kursi yang masih kosong
    if (!this.mp.driverId) {
      this.justJoined = true;
      this.syncRoom();
      this.mp.driverId = this.cb.garage.driverId;
    }
    this.pushRoomSettings();
  }

  /** Host mengirim ulang pengaturan room yang menunggu balapan. */
  private pushRoomSettings(): void {
    if (!this.isRoomHost || !this.activeRoomCode || this.raceLaunched) return;
    const players = Math.max(1 + this.roomPlayers().length, 1);
    this.mp.registerHostedRoom(this.activeRoomCode, this.activeRoomId, this.activeCircuit, players, false, this.activeLaps, this.activeWeather, this.activeTime, this.activeQuali);
  }

  /** Data room & kursi pembalap setelah tiap polling: pengaturan milik host, satu pembalap untuk satu pemain. */
  private syncRoom(): void {
    if (!this.activeRoomCode || this.raceLaunched || !this.mp.isHttpLobbyMode()) return;
    const room = this.rooms.find((r) => r.roomCode === this.activeRoomCode);
    if (!this.isRoomHost && room) {
      this.activeCircuit = parseCircuitId(room.circuitId);
      this.activeLaps = this.lapsOf(room.roomCode);
      this.activeQuali = parseQualiLaps(room.qualiLaps);
      this.activeWeather = parseWeather(room.weather);
      this.activeTime = parseTimeOfDay(room.timeOfDay);
      this.cb.garage.setWeather(this.activeWeather);
    }
    const others = this.roomPlayers();
    const taken = new Map(others.map((u) => [u.driverId ?? 0, u.name]));
    const rival = others.find((u) => u.driverId === this.cb.garage.driverId);
    // Dua orang memilih bersamaan: sessionId terkecil yang tetap, supaya hanya satu yang pindah
    const mustYield = !!rival && (this.justJoined || rival.sessionId < this.mp.getLobbySessionId());
    if (this.cb.garage.setTaken(taken, mustYield)) {
      this.feedbackMsg = t('Pembalap itu sudah dipakai {name}. Kamu dipindah ke pembalap kosong.', { name: rival?.name ?? '' });
    }
    this.justJoined = false;
  }

  /** Room aktif dicatat di alamat halaman, supaya muat ulang masuk lagi ke room yang sama. Kosong = hapus. */
  private rememberRoom(roomId: string, circuitId = ''): void {
    const url = new URL(window.location.href);
    for (const [key, value] of [['room', roomId], ['circuit', circuitId]]) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    window.history.replaceState(null, '', url);
  }

  private waitInHttpRoom(roomCode: string, roomId: string, circuitId: CircuitId, players: number, asHost: boolean): void {
    this.activeRoomCode = roomCode;
    this.activeRoomId = roomId;
    this.rememberRoom(roomId, circuitId);
    this.activeCircuit = circuitId;
    this.isRoomHost = asHost;
    this.raceLaunched = false;
    this.linkRoomId = '';
    this.justJoined = !asHost;
    this.mp.ready = false;
    this.mp.driverId = this.cb.garage.driverId;
    // Kode room = benih nama, jadi semua layar melihat nama tim & pembalap yang sama
    shuffleNames(roomCode);
    this.cb.garage.render();
    this.mp.httpPlayerName = this.cb.garage.playerName;

    const existing = this.rooms.find((r) => r.roomCode === roomCode);
    // Host yang memuat ulang halaman masuk lewat jalur tamu supaya pengaturan room terbaca, lalu tetap menjadi host
    const isHost = asHost || existing?.hostSessionId === this.mp.getLobbySessionId();
    if (!asHost) this.activeLaps = this.lapsOf(roomCode);
    if (!asHost && existing?.started) {
      this.raceLaunched = true;
      this.enterHttpRoom(roomCode, roomId, circuitId, players, true, this.activeLaps);
      this.isRoomHost = isHost;
      return;
    }

    if (asHost) {
      this.cb.garage.setWeather(this.activeWeather);
      this.mp.registerHostedRoom(roomCode, roomId, circuitId, players, false, this.activeLaps, this.activeWeather, this.activeTime, this.activeQuali);
      this.feedbackMsg = t('Room {code} dibuat. Balapan mulai sendiri setelah semua pemain siap.', { code: roomCode });
    } else {
      this.feedbackMsg = t('Kamu masuk Room {code}. Atur mobilmu, lalu tekan Siap.', { code: roomCode });
      // Kursi dipastikan dulu: heartbeat dengan kursi terpakai bisa mengusir pemiliknya
      this.syncRoom();
      this.mp.driverId = this.cb.garage.driverId;
      this.mp.markJoinedRoom(roomCode, roomId, circuitId);
      this.isRoomHost = isHost;
    }
    this.patchDynamicSections();
  }

  private async ensureHostedRoom(): Promise<boolean> {
    if (this.activeRoomId && (this.mp.isConnected() || this.mp.isHttpLobbyMode())) return true;
    const roomCode = this.activeRoomCode || generateRoomCode();
    if (this.mp.isHttpLobbyMode()) {
      this.waitInHttpRoom(roomCode, roomCode, this.activeCircuit, 1, true);
      return true;
    }
    const roomId = await this.cb.onCreateOrJoin({
      mode: 'player',
      roomCode,
      circuitId: this.activeCircuit,
      createNew: true,
      totalLaps: this.activeLaps,
    });
    if (!roomId) {
      this.feedbackMsg = 'Gagal membuat room. Pastikan server game online aktif.';
      this.patchDynamicSections();
      return false;
    }
    this.activeRoomCode = roomCode;
    this.activeRoomId = roomId;
    this.mp.registerHostedRoom(roomCode, roomId, this.activeCircuit, 1, false, this.activeLaps);
    return true;
  }

  private buildInviteLink(): string {
    const url = new URL(window.location.href);
    url.searchParams.set('room', this.activeRoomId);
    url.searchParams.set('circuit', this.activeCircuit);
    return url.toString();
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  private renderToast(): void {
    if (!this.pendingInvite) {
      this.toast.classList.add('hidden');
      this.toast.innerHTML = '';
      return;
    }
    const inv = this.pendingInvite;
    const circuitId = parseCircuitId(inv.circuitId);
    this.toast.classList.remove('hidden');
    this.toast.innerHTML = `
      <div class="invite-toast-text">
        <strong>${this.escapeHtml(inv.fromName)}</strong> mengundang Anda balapan di ${flagHtml(circuitId)} <strong>${CIRCUIT_INFO[circuitId].label}</strong>
        <span class="invite-code">${this.escapeHtml(t('Kode: {code}', { code: inv.roomCode }))}</span>
      </div>
      <div class="invite-toast-actions">
        <button id="acceptInviteBtn" class="btn-primary">Terima &amp; Gabung</button>
        <button id="declineInviteBtn">Tolak</button>
      </div>
    `;
    this.toast.querySelector('#acceptInviteBtn')?.addEventListener('click', async () => {
      const target = this.pendingInvite;
      this.pendingInvite = null;
      this.renderToast();
      if (!target) return;
      const cid = parseCircuitId(target.circuitId);
      if (this.mp.isHttpLobbyMode()) {
        void this.open();
        this.waitInHttpRoom(target.roomCode, target.roomId || target.roomCode, cid, 2, false);
        return;
      }
      const joined = await this.cb.onCreateOrJoin({
        mode: 'player',
        roomId: target.roomId,
        roomCode: target.roomCode,
        circuitId: cid,
      });
      if (joined) {
        this.activeRoomId = joined;
        this.activeRoomCode = target.roomCode;
        this.mp.registerHostedRoom(target.roomCode, joined, cid, 2, false, this.lapsOf(target.roomCode));
        this.close();
      }
    });
    this.toast.querySelector('#declineInviteBtn')?.addEventListener('click', () => {
      this.pendingInvite = null;
      this.renderToast();
    });
  }

  private mountShellOnce(): void {
    if (this.shellMounted) return;
    this.shellMounted = true;

    this.overlay.innerHTML = `
      <div class="lobby-card">
        <div class="lobby-header">
          <div>
            <h2>Online Paddock Lobby</h2>
            <span id="lobbyStatusBadge" class="lobby-status">Offline Server</span>
          </div>
          <div class="lobby-header-actions">
            <button id="lobbyLeaveRaceBtn" class="hidden">Leave Race</button>
            <button id="lobbyReconnectBtn">Refresh</button>
            <button id="lobbyCloseBtn">Tutup</button>
          </div>
        </div>

        <div id="lobbyFeedbackSlot" class="lobby-feedback hidden"></div>

        <div id="lobbyHostSlot" class="lobby-room hidden"></div>

        <div class="lobby-section">
          <h3>Balapan</h3>
          <div class="lobby-settings">
            <label><span>Sirkuit <span id="lobbyFlag"></span></span><select id="lobbyCircuitSelect">${circuitOptionsHtml(this.activeCircuit)}</select></label>
            <label><span>Cuaca</span><select id="lobbyWeatherSelect">${WEATHERS.map((w) => `<option value="${w}">${WEATHER_LABEL[w]}</option>`).join('')}</select></label>
            <label><span>Waktu balapan</span><select id="lobbyTimeSelect">${Object.entries(TIME_LABEL).map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}</select></label>
            <label><span>Lap kualifikasi</span><select id="lobbyQualiSelect">${QUALI_LAP_OPTIONS.map((n) => `<option value="${n}">${n}</option>`).join('')}</select></label>
            <label><span>Jumlah Lap</span><select id="lobbyLapSelect">${LAP_OPTIONS.map((n) => `<option value="${n}">${n}</option>`).join('')}</select></label>
            <button id="lobbyCreateBtn" class="btn-primary">Buat Room</button>
          </div>
        </div>

        <div id="lobbyGarageSlot"></div>

        <div class="lobby-grid">
          <div class="lobby-section lobby-join">
            <h3>Gabung Room</h3>
            <div class="lobby-code-row">
              <input id="lobbyCodeInput" type="text" maxlength="8" placeholder="Masukkan kode room..." />
              <button id="lobbyJoinCodeBtn">Join Kode</button>
            </div>

            <h3 id="lobbyRoomsHeading">Room Aktif (0)</h3>
            <div id="lobbyRoomsList" class="lobby-list"></div>
          </div>

          <div class="lobby-section">
            <h3 id="lobbyUsersHeading">Pemain Online (0)</h3>
            <div id="lobbyUsersList" class="lobby-list"></div>
          </div>
        </div>
      </div>
    `;

    this.overlay.querySelector('#lobbyCloseBtn')?.addEventListener('click', () => this.close());
    this.overlay.querySelector('#lobbyLeaveRaceBtn')?.addEventListener('click', () => {
      this.cb.onLeaveRace();
      this.activeRoomCode = '';
      this.activeRoomId = '';
      this.rememberRoom('');
      this.isRoomHost = false;
      this.raceLaunched = false;
      this.mp.ready = false;
      this.cb.garage.setTaken(new Map(), false);
      this.feedbackMsg = 'Keluar dari room.';
      this.patchDynamicSections();
    });
    this.overlay.querySelector('#lobbyReconnectBtn')?.addEventListener('click', () => {
      void this.ensureLobbyConnected();
    });
    // Hanya host yang mengatur balapan (pilihan tamu dikunci); room yang sudah dibuat ikut diperbarui
    this.overlay.querySelector('.lobby-settings')?.addEventListener('change', () => {
      const value = (id: string) => (this.overlay.querySelector(id) as HTMLSelectElement).value;
      this.activeCircuit = parseCircuitId(value('#lobbyCircuitSelect'));
      this.activeWeather = parseWeather(value('#lobbyWeatherSelect'));
      this.activeTime = parseTimeOfDay(value('#lobbyTimeSelect'));
      this.activeLaps = Number(value('#lobbyLapSelect')) || DEFAULT_TOTAL_LAPS;
      this.activeQuali = parseQualiLaps(value('#lobbyQualiSelect'));
      this.cb.garage.setWeather(this.activeWeather);
      this.pushRoomSettings();
      this.patchDynamicSections();
    });
    this.overlay.querySelector('#lobbyCreateBtn')?.addEventListener('click', async () => {
      if (await this.ensureHostedRoom()) this.patchDynamicSections();
    });
    this.overlay.querySelector('#lobbyJoinCodeBtn')?.addEventListener('click', async () => {
      const input = this.overlay.querySelector('#lobbyCodeInput') as HTMLInputElement | null;
      const code = (input?.value ?? '').trim().toUpperCase();
      const target = this.rooms.find((r) => r.roomCode === code);
      if (!target) {
        this.feedbackMsg = t('Kode room "{code}" tidak ditemukan.', { code });
        this.patchDynamicSections();
        return;
      }
      const cid = parseCircuitId(target.circuitId);
      if (this.mp.isHttpLobbyMode()) {
        this.waitInHttpRoom(target.roomCode, target.roomId, cid, target.players + 1, false);
        return;
      }
      const joined = await this.cb.onCreateOrJoin({
        mode: 'player',
        roomId: target.roomId,
        roomCode: target.roomCode,
        circuitId: cid,
      });
      if (joined) {
        this.activeRoomId = joined;
        this.activeRoomCode = target.roomCode;
        this.mp.registerHostedRoom(target.roomCode, joined, cid, target.players + 1, false, this.lapsOf(target.roomCode));
        this.close();
      }
    });

    // Event delegation on dynamic lists so we never re-bind listeners on the shell
    this.overlay.querySelector('#lobbyRoomsList')?.addEventListener('click', async (ev) => {
      const btn = (ev.target as HTMLElement).closest('button');
      if (!btn || btn.disabled) return;
      if (btn.dataset.joinRoom) {
        const roomId = btn.dataset.joinRoom;
        const roomCode = btn.dataset.joinCode || '';
        const circuitId = parseCircuitId(btn.dataset.joinCircuit);
        if (this.mp.isHttpLobbyMode()) {
          this.waitInHttpRoom(roomCode, roomId, circuitId, 2, false);
          return;
        }
        const joined = await this.cb.onCreateOrJoin({ mode: 'player', roomId, roomCode, circuitId });
        if (joined) {
          this.activeRoomId = joined;
          this.activeRoomCode = roomCode;
          this.mp.registerHostedRoom(roomCode, joined, circuitId, 2, false, this.lapsOf(roomCode));
          this.close();
        }
      } else if (btn.dataset.specRoom) {
        const roomId = btn.dataset.specRoom;
        const circuitId = parseCircuitId(btn.dataset.specCircuit);
        if (this.mp.isHttpLobbyMode()) {
          // Sudah masuk sebagai penonton: polling lobi tidak boleh memasukkannya lagi sebagai pemain
          this.raceLaunched = true;
          this.enterHttpRoom(roomId, roomId, circuitId, 2, true, this.lapsOf(roomId), true);
          return;
        }
        const joined = await this.cb.onCreateOrJoin({ mode: 'spectator', roomId, circuitId });
        if (joined) this.close();
      }
    });

    this.overlay.querySelector('#lobbyUsersList')?.addEventListener('click', async (ev) => {
      const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('[data-invite-id]');
      if (!btn) return;
      const targetId = btn.dataset.inviteId || '';
      const targetName = btn.dataset.inviteName || t('Pemain');
      const ready = await this.ensureHostedRoom();
      if (!ready) return;
      this.mp.sendInvite(targetId, this.activeRoomCode, this.activeRoomId, this.activeCircuit);
      this.feedbackMsg = t('Undangan dikirim ke {name} (Room {code}).', { name: targetName, code: this.activeRoomCode });
      this.patchDynamicSections();
    });

    this.overlay.querySelector('#lobbyHostSlot')?.addEventListener('click', async (ev) => {
      const target = ev.target as HTMLElement;
      if (target.closest('#lobbyStartRaceBtn')) {
        this.startRace();
        return;
      }
      if (target.closest('#lobbyReadyBtn')) {
        this.mp.updateProfile({ ready: !this.mp.ready });
        this.feedbackMsg = '';
        this.patchDynamicSections();
        return;
      }
      if (!target.closest('#lobbyCopyLinkBtn')) return;
      const link = this.buildInviteLink();
      try {
        await navigator.clipboard.writeText(link);
        this.feedbackMsg = t('Link undangan disalin: {code}', { code: this.activeRoomCode });
      } catch {
        this.feedbackMsg = t('Salin manual: {link}', { link });
      }
      this.patchDynamicSections();
    });
  }

  private startRace(): void {
    if (this.mp.isHttpLobbyMode() && this.activeRoomCode) {
      this.raceLaunched = true;
      const playersCount = 1 + this.roomPlayers().length;
      this.enterHttpRoom(this.activeRoomCode, this.activeRoomId, this.activeCircuit, playersCount, true, this.activeLaps);
    } else {
      this.close();
    }
  }

  /** Lap room dari data lobi (room baru dari BE lama tanpa field = default). */
  private lapsOf(roomCode: string, fallback = DEFAULT_TOTAL_LAPS): number {
    return this.rooms.find((r) => r.roomCode === roomCode)?.totalLaps ?? fallback;
  }

  /** Pemain lain di room aktif kita. Penonton (driverId 0) tidak dihitung. */
  private roomPlayers(): LobbyUser[] {
    if (!this.activeRoomCode) return [];
    const myId = this.mp.getLobbySessionId();
    return this.users.filter((u) => u.status === 'in_room' && u.roomCode === this.activeRoomCode && u.sessionId !== myId && !!u.driverId);
  }

  private playerRow(name: string, driverId: number, ready: boolean, isMe: boolean): string {
    const team = F1_TEAMS[teamIndexOf(driverId)];
    return `<li style="--team:#${team.color.toString(16).padStart(6, '0')}"><b>#${9 + driverId}</b> <span>${this.escapeHtml(name)}${isMe ? ` <span class="lobby-you">${t('Anda')}</span>` : ''}<small>${team.name}</small></span><em class="${ready ? 'is-ready' : ''}">${ready ? t('Siap') : t('Belum siap')}</em></li>`;
  }

  private patchDynamicSections(): void {
    if (!this.shellMounted) return;

    const statusBadge = this.overlay.querySelector('#lobbyStatusBadge');
    if (statusBadge) {
      statusBadge.textContent =
        this.lobbyStatus === 'connected'
          ? t('Terhubung ({users} online · {rooms} room aktif)', { users: this.users.length, rooms: this.rooms.length })
          : this.lobbyStatus === 'connecting'
            ? 'Connecting...'
            : 'Offline Server';
      statusBadge.classList.toggle('is-online', this.lobbyStatus === 'connected');
    }

    const inRoom = !!this.activeRoomCode;
    const isGuest = inRoom && !this.isRoomHost;
    this.overlay.querySelector('.lobby-card')?.classList.toggle('in-room', inRoom);
    for (const [id, value] of [
      ['#lobbyCircuitSelect', this.activeCircuit],
      ['#lobbyWeatherSelect', this.activeWeather],
      ['#lobbyTimeSelect', this.activeTime],
      ['#lobbyLapSelect', String(this.activeLaps)],
      ['#lobbyQualiSelect', String(this.activeQuali)],
    ]) {
      const sel = this.overlay.querySelector(id) as HTMLSelectElement | null;
      if (!sel) continue;
      sel.disabled = isGuest || this.raceLaunched;
      sel.title = isGuest ? t('Diatur host') : '';
      if (sel.value !== value) sel.value = value;
    }
    const flag = this.overlay.querySelector('#lobbyFlag');
    if (flag && flag.getAttribute('data-circuit') !== this.activeCircuit) {
      flag.setAttribute('data-circuit', this.activeCircuit);
      flag.innerHTML = flagHtml(this.activeCircuit);
    }

    const leaveBtn = this.overlay.querySelector('#lobbyLeaveRaceBtn');
    if (leaveBtn) {
      leaveBtn.classList.toggle('hidden', !(this.mp.isConnected() || this.activeRoomCode));
    }

    const feedbackSlot = this.overlay.querySelector('#lobbyFeedbackSlot');
    if (feedbackSlot) {
      feedbackSlot.textContent = this.feedbackMsg;
      feedbackSlot.classList.toggle('hidden', !this.feedbackMsg);
    }

    const hostSlot = this.overlay.querySelector('#lobbyHostSlot');
    if (hostSlot) {
      hostSlot.classList.toggle('hidden', !this.activeRoomId);
      const http = this.mp.isHttpLobbyMode();
      const canStart = this.isRoomHost || !http;
      const readyBtn = `<button id="lobbyReadyBtn" class="btn-ready" aria-pressed="${this.mp.ready}">${this.mp.ready ? t('Batal siap') : t('Siap')}</button>`;
      const nextHtml = !this.activeRoomId
        ? ''
        : `<div class="lobby-room-head"><span>Room <strong class="invite-code">${this.escapeHtml(this.activeRoomCode)}</strong></span><button id="lobbyCopyLinkBtn">${t('Salin link undangan')}</button>${canStart ? `<button id="lobbyStartRaceBtn">${t('Mulai Balapan')}</button>` : ''}${http ? readyBtn : ''}</div>
          ${http ? `<ul class="lobby-players">${this.playerRow(this.cb.garage.playerName, this.cb.garage.driverId, this.mp.ready, true)}${this.roomPlayers().map((u) => this.playerRow(u.name, u.driverId ?? 1, u.ready === true, false)).join('')}</ul>` : ''}
          ${http ? `<p>${t('Balapan mulai sendiri setelah semua pemain siap. Sebelumnya ada kualifikasi {n} lap untuk menentukan posisi start, lalu satu lap pemanasan.', { n: this.activeQuali })}</p>` : ''}`;
      // Ditulis hanya saat berubah: polling tidak boleh mengganti tombol yang sedang ditekan
      if (this.shownRoomHtml !== nextHtml) {
        this.shownRoomHtml = nextHtml;
        hostSlot.innerHTML = nextHtml;
      }
    }

    const roomsHeading = this.overlay.querySelector('#lobbyRoomsHeading');
    if (roomsHeading) roomsHeading.textContent = t('Room Aktif ({n})', { n: this.rooms.length });

    const roomsList = this.overlay.querySelector('#lobbyRoomsList');
    if (roomsList) {
      const nextHtml =
        this.rooms.length === 0
          ? '<div class="lobby-empty">Belum ada room aktif. Buat room baru untuk mulai balapan.</div>'
          : this.rooms
              .map(
                (r) => `
            <div class="lobby-row">
              <div>
                <div class="lobby-row-title">${flagHtml(parseCircuitId(r.circuitId))} ${this.escapeHtml(r.hostName)} <span class="invite-code">${this.escapeHtml(r.roomCode)}</span></div>
                <div class="lobby-row-sub">${CIRCUIT_INFO[parseCircuitId(r.circuitId)].label} · ${t(WEATHER_LABEL[parseWeather(r.weather)])} · ${this.escapeHtml(t('{n} lap', { n: Number(r.totalLaps) || DEFAULT_TOTAL_LAPS }))} · ${this.escapeHtml(t('{players}/{max} tim', { players: r.players, max: r.maxPlayers }))}</div>
              </div>
              <div class="lobby-row-actions">
                <button class="btn-primary" data-join-room="${this.escapeHtml(r.roomId)}" data-join-code="${this.escapeHtml(r.roomCode)}" data-join-circuit="${this.escapeHtml(r.circuitId)}">Join</button>
                <button data-spec-room="${this.escapeHtml(r.roomId)}" data-spec-circuit="${this.escapeHtml(r.circuitId)}">Spectate</button>
              </div>
            </div>`
              )
              .join('');
      if (roomsList.innerHTML !== nextHtml) roomsList.innerHTML = nextHtml;
    }

    const usersHeading = this.overlay.querySelector('#lobbyUsersHeading');
    if (usersHeading) usersHeading.textContent = t('Pemain Online ({n})', { n: this.users.length });

    const usersList = this.overlay.querySelector('#lobbyUsersList');
    if (usersList) {
      const myId = this.mp.getLobbySessionId();
      const nextHtml =
        this.users.length === 0
          ? '<div class="lobby-empty">Belum ada pemain online.</div>'
          : this.users
              .map((u) => {
                const isMe = u.sessionId === myId;
                const badge = u.status === 'in_room' ? `In Race (${this.escapeHtml(u.roomCode)})` : 'Online';
                return `
            <div class="lobby-row">
              <div>
                <div class="lobby-row-title">${this.escapeHtml(u.name)} ${isMe ? '<span class="lobby-you">Anda</span>' : ''}</div>
                <div class="lobby-row-sub">${badge}</div>
              </div>
              ${
                isMe
                  ? ''
                  : `<button class="btn-invite" data-invite-id="${this.escapeHtml(u.sessionId)}" data-invite-name="${this.escapeHtml(u.name)}">Invite</button>`
              }
            </div>`;
              })
              .join('');
      if (usersList.innerHTML !== nextHtml) usersList.innerHTML = nextHtml;
    }
  }
}
