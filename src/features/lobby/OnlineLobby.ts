import { CircuitId } from '../../engine/circuits';
import { LobbyInvite, LobbyRoomInfo, LobbyUser, MultiplayerService } from '../../services/MultiplayerService';
import { t } from '../../core/i18n';
import { DEFAULT_TOTAL_LAPS, LAP_OPTIONS } from '../../core/config';

export interface OnlineLobbyCallbacks {
  onCreateOrJoin: (opts: {
    mode: 'player' | 'spectator';
    roomId?: string;
    roomCode?: string;
    circuitId: CircuitId;
    createNew?: boolean;
    totalLaps?: number;
  }) => Promise<string | null>;
  onHttpRoomEnter?: (roomCode: string, circuitId: CircuitId, totalLaps: number, spectating: boolean) => void;
  onNameChange?: (name: string) => void;
  onLeaveRace: () => void;
  getCurrentCircuit: () => CircuitId;
  /** Lap default untuk room baru (pilihan Single Player terakhir). */
  getDefaultLaps: () => number;
}

const NAME_STORAGE_KEY = 'pitwall_player_name';
const CIRCUITS: Array<{ id: CircuitId; label: string }> = [
  { id: 'monza', label: 'Monza' },
  { id: 'monaco', label: 'Monaco' },
  { id: 'silverstone', label: 'Silverstone' },
  { id: 'spa', label: 'Spa' },
  { id: 'suzuka', label: 'Suzuka' },
  { id: 'redbullring', label: 'Red Bull Ring' },
];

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
  private feedbackMsg = '';
  /** Kode room dari link undangan yang menunggu daftar room pertama dari server. */
  private linkRoomId = '';
  private roomsReceived = false;
  private pendingInvite: LobbyInvite | null = null;
  private playerName: string;

  constructor(overlay: HTMLElement, toast: HTMLElement, mp: MultiplayerService, cb: OnlineLobbyCallbacks) {
    this.overlay = overlay;
    this.toast = toast;
    this.mp = mp;
    this.cb = cb;
    this.playerName = localStorage.getItem(NAME_STORAGE_KEY) || `Driver-${Math.floor(100 + Math.random() * 899)}`;
    this.activeCircuit = cb.getCurrentCircuit();
  }

  public isOpen(): boolean {
    return !this.overlay.classList.contains('hidden');
  }

  public async open(): Promise<void> {
    this.overlay.classList.remove('hidden');
    this.activeCircuit = this.cb.getCurrentCircuit();
    this.mountShellOnce();
    const sel = this.overlay.querySelector('#lobbyCircuitSelect') as HTMLSelectElement | null;
    if (sel) sel.value = this.activeCircuit;
    if (!this.activeRoomCode) this.activeLaps = this.cb.getDefaultLaps();
    const lapSel = this.overlay.querySelector('#lobbyLapSelect') as HTMLSelectElement | null;
    if (lapSel) lapSel.value = String(this.activeLaps);
    this.patchDynamicSections();
    await this.ensureLobbyConnected();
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
      await this.mp.connectLobby(this.playerName, {
        onState: (users, rooms) => {
          this.users = users;
          this.rooms = rooms;
          this.roomsReceived = true;
          this.lobbyStatus = 'connected';
          if (this.linkRoomId) this.joinLinkRoom();
          // Auto-start guest ketika host menekan 'Mulai Balapan'
          if (this.mp.isHttpLobbyMode() && this.activeRoomCode && !this.raceLaunched && !this.isRoomHost) {
            const myRoom = rooms.find((r) => r.roomCode === this.activeRoomCode);
            if (myRoom?.started && myRoom.startedAt !== this.launchedAt) {
              this.raceLaunched = true;
              this.enterHttpRoom(myRoom.roomCode, myRoom.roomId, (myRoom.circuitId as CircuitId) || this.activeCircuit, myRoom.players, true, this.lapsOf(myRoom.roomCode));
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
    const linkCircuit = CIRCUITS.find((c) => c.id === circuit)?.id;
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
      this.feedbackMsg = t('Kode room "{code}" tidak ditemukan.', { code: roomId });
      this.patchDynamicSections();
      return;
    }
    // Sama seperti Join: menunggu host, atau langsung masuk bila balapan sudah dimulai
    this.waitInHttpRoom(room.roomCode, room.roomId, room.circuitId as CircuitId, room.players, false);
  }

  private enterHttpRoom(roomCode: string, roomId: string, circuitId: CircuitId, players: number, started: boolean, totalLaps: number, spectating = false): void {
    this.isRoomHost = this.isRoomHost && this.activeRoomCode === roomCode;
    this.activeRoomCode = roomCode;
    this.activeRoomId = roomId;
    this.activeCircuit = circuitId;
    this.activeLaps = totalLaps;
    this.launchedAt = this.rooms.find((r) => r.roomCode === roomCode)?.startedAt ?? 0;
    // Tamu tidak menulis data room: room dan waktu start milik host
    if (this.isRoomHost) this.mp.registerHostedRoom(roomCode, roomId, circuitId, players, started, totalLaps);
    else this.mp.markJoinedRoom(roomCode, roomId, circuitId);
    const select = document.getElementById('circuitSelect') as HTMLSelectElement | null;
    if (select && select.value !== circuitId) {
      select.value = circuitId;
      select.dispatchEvent(new Event('change'));
    }
    this.cb.onHttpRoomEnter?.(roomCode, circuitId, totalLaps, spectating);
    this.close();
  }

  /** Balapan online selesai: room kembali menunggu host menekan Mulai Balapan. */
  public onRaceFinished(): void {
    if (!this.mp.isHttpLobbyMode() || !this.activeRoomCode) return;
    this.raceLaunched = false;
    if (!this.isRoomHost) return;
    const players = this.rooms.find((r) => r.roomCode === this.activeRoomCode)?.players ?? 1;
    this.mp.registerHostedRoom(this.activeRoomCode, this.activeRoomId, this.activeCircuit, players, false, this.activeLaps);
  }

  private waitInHttpRoom(roomCode: string, roomId: string, circuitId: CircuitId, players: number, asHost: boolean): void {
    this.activeRoomCode = roomCode;
    this.activeRoomId = roomId;
    this.activeCircuit = circuitId;
    this.isRoomHost = asHost;
    this.raceLaunched = false;
    this.linkRoomId = '';

    const existing = this.rooms.find((r) => r.roomCode === roomCode);
    if (!asHost) this.activeLaps = this.lapsOf(roomCode);
    if (!asHost && existing?.started) {
      this.raceLaunched = true;
      this.enterHttpRoom(roomCode, roomId, circuitId, players, true, this.activeLaps);
      return;
    }

    if (asHost) {
      this.mp.registerHostedRoom(roomCode, roomId, circuitId, players, false, this.activeLaps);
      this.feedbackMsg = t('Room {code} dibuat. Tunggu pemain lain masuk, lalu tekan Mulai Balapan.', { code: roomCode });
    } else {
      this.mp.markJoinedRoom(roomCode, roomId, circuitId);
      this.feedbackMsg = t('Bergabung di Room {code}. Menunggu host memulai balapan...', { code: roomCode });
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
    const cLabel = CIRCUITS.find((c) => c.id === inv.circuitId)?.label ?? inv.circuitId;
    this.toast.classList.remove('hidden');
    this.toast.innerHTML = `
      <div class="invite-toast-text">
        <strong>${this.escapeHtml(inv.fromName)}</strong> mengundang Anda balapan di <strong>${this.escapeHtml(cLabel)}</strong>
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
      const cid = (target.circuitId as CircuitId) || 'monza';
      if (this.mp.isHttpLobbyMode()) {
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

    const circuitOpts = CIRCUITS.map(
      (c) => `<option value="${c.id}" ${c.id === this.activeCircuit ? 'selected' : ''}>${c.label}</option>`
    ).join('');

    this.overlay.innerHTML = `
      <div class="lobby-card">
        <div class="lobby-header">
          <div>
            <h2>Online Paddock Lobby</h2>
            <span id="lobbyStatusBadge" class="lobby-status">Offline Server</span>
            <div id="lobbyJoinedBadge" class="lobby-joined hidden"></div>
          </div>
          <div class="lobby-header-actions">
            <button id="lobbyLeaveRaceBtn" class="hidden">Leave Race</button>
            <button id="lobbyCloseBtn">Tutup</button>
          </div>
        </div>

        <div id="lobbyFeedbackSlot" class="lobby-feedback hidden"></div>

        <div class="lobby-profile-bar">
          <label for="lobbyNameInput">Nama Pembalap</label>
          <input id="lobbyNameInput" type="text" maxlength="24" value="${this.escapeHtml(this.playerName)}" />
          <button id="lobbySaveNameBtn">Simpan</button>
          <button id="lobbyReconnectBtn">Refresh</button>
        </div>

        <div class="lobby-grid">
          <div class="lobby-section">
            <h3>Buat / Gabung Room</h3>
            <div class="lobby-create-row">
              <select id="lobbyCircuitSelect" aria-label="Pilih Sirkuit">${circuitOpts}</select>
              <label class="lobby-lap-label" for="lobbyLapSelect">Jumlah Lap</label>
              <select id="lobbyLapSelect">${LAP_OPTIONS.map((n) => `<option value="${n}" ${n === this.activeLaps ? 'selected' : ''}>${n}</option>`).join('')}</select>
              <button id="lobbyCreateBtn" class="btn-primary">Buat Room</button>
            </div>
            <div id="lobbyHostSlot" class="lobby-host-box hidden"></div>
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
      this.isRoomHost = false;
      this.raceLaunched = false;
      this.feedbackMsg = 'Keluar dari room.';
      this.patchDynamicSections();
    });
    this.overlay.querySelector('#lobbyReconnectBtn')?.addEventListener('click', () => {
      void this.ensureLobbyConnected();
    });
    this.overlay.querySelector('#lobbySaveNameBtn')?.addEventListener('click', () => {
      const input = this.overlay.querySelector('#lobbyNameInput') as HTMLInputElement | null;
      const val = input?.value.trim().slice(0, 24) || this.playerName;
      this.playerName = val;
      localStorage.setItem(NAME_STORAGE_KEY, val);
      this.mp.updateLobbyName(val);
      this.cb.onNameChange?.(val);
      this.feedbackMsg = t('Nama disimpan: {name}', { name: val });
      this.patchDynamicSections();
    });
    this.overlay.querySelector('#lobbyCircuitSelect')?.addEventListener('change', (e) => {
      this.activeCircuit = (e.target as HTMLSelectElement).value as CircuitId;
    });
    this.overlay.querySelector('#lobbyLapSelect')?.addEventListener('change', (e) => {
      // Hanya host yang mengatur lap; room yang sudah dibuat ikut diperbarui sebelum balapan dimulai
      if (this.activeRoomCode && !this.isRoomHost) return;
      this.activeLaps = Number((e.target as HTMLSelectElement).value) || DEFAULT_TOTAL_LAPS;
      if (this.isRoomHost && this.activeRoomCode && !this.raceLaunched) {
        const players = Math.max(1, this.rooms.find((r) => r.roomCode === this.activeRoomCode)?.players ?? 1);
        this.mp.registerHostedRoom(this.activeRoomCode, this.activeRoomId, this.activeCircuit, players, false, this.activeLaps);
      }
    });
    this.overlay.querySelector('#lobbyCreateBtn')?.addEventListener('click', async () => {
      const ok = await this.ensureHostedRoom();
      if (ok) {
        this.feedbackMsg = t('Room {code} dibuat. Tunggu pemain lain masuk atau tekan Mulai Balapan.', { code: this.activeRoomCode });
        this.patchDynamicSections();
      }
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
      const cid = (target.circuitId as CircuitId) || 'monza';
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
      if (btn.dataset.startRace) {
        this.startRace();
        return;
      }
      if (btn.dataset.joinRoom) {
        const roomId = btn.dataset.joinRoom;
        const roomCode = btn.dataset.joinCode || '';
        const circuitId = (btn.dataset.joinCircuit as CircuitId) || 'monza';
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
        const circuitId = (btn.dataset.specCircuit as CircuitId) || 'monza';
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
      const playersCount = Math.max(1 + this.joinedGuests().length, this.rooms.find((r) => r.roomCode === this.activeRoomCode)?.players ?? 1);
      this.enterHttpRoom(this.activeRoomCode, this.activeRoomId, this.activeCircuit, playersCount, true, this.activeLaps);
    } else {
      this.close();
    }
  }

  /** Lap room dari data lobi (room baru dari BE lama tanpa field = default). */
  private lapsOf(roomCode: string, fallback = DEFAULT_TOTAL_LAPS): number {
    return this.rooms.find((r) => r.roomCode === roomCode)?.totalLaps ?? fallback;
  }

  /** Tombol baris room: host = Mulai Balapan setelah ada yang bergabung, tamu = sudah bergabung, lainnya = Join. */
  private roomActionButton(r: LobbyRoomInfo, guestCount: number): string {
    const isMine = !!this.activeRoomCode && r.roomCode === this.activeRoomCode;
    if (isMine && this.isRoomHost) {
      return guestCount > 0 || r.players > 1
        ? `<button class="btn-primary" data-start-race="1">${t('Mulai Balapan')}</button>`
        : `<button disabled>${t('Menunggu pemain...')}</button>`;
    }
    if (isMine) return `<button disabled>${t('Sudah bergabung')}</button>`;
    return `<button class="btn-primary" data-join-room="${this.escapeHtml(r.roomId)}" data-join-code="${this.escapeHtml(r.roomCode)}" data-join-circuit="${this.escapeHtml(r.circuitId)}">Join</button>`;
  }

  /** Pemain lain yang heartbeat-nya menandai berada di room aktif kita. */
  private joinedGuests(): LobbyUser[] {
    if (!this.activeRoomCode) return [];
    const myId = this.mp.getLobbySessionId();
    return this.users.filter((u) => u.status === 'in_room' && u.roomCode === this.activeRoomCode && u.sessionId !== myId);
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

    const lapSel = this.overlay.querySelector('#lobbyLapSelect') as HTMLSelectElement | null;
    if (lapSel) {
      const isGuest = !!this.activeRoomCode && !this.isRoomHost;
      if (isGuest) this.activeLaps = this.lapsOf(this.activeRoomCode, this.activeLaps);
      lapSel.disabled = isGuest || this.raceLaunched;
      lapSel.title = isGuest ? t('Jumlah lap diatur host') : '';
      if (lapSel.value !== String(this.activeLaps)) lapSel.value = String(this.activeLaps);
    }

    const guests = this.joinedGuests();
    const joinedBadge = this.overlay.querySelector('#lobbyJoinedBadge');
    if (joinedBadge) {
      const show = this.isRoomHost && guests.length > 0;
      joinedBadge.textContent = show
        ? t('{names} telah bergabung ke room ini', { names: guests.map((g) => g.name).join(', ') })
        : '';
      joinedBadge.classList.toggle('hidden', !show);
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
      if (this.activeRoomId) {
        hostSlot.classList.remove('hidden');
        if (this.isRoomHost || !this.mp.isHttpLobbyMode()) {
          hostSlot.innerHTML = `<span>Room aktif: <strong>${this.escapeHtml(this.activeRoomCode)}</strong></span><button id="lobbyCopyLinkBtn">Copy Invite Link</button><button id="lobbyStartRaceBtn" class="btn-primary">Mulai Balapan</button>`;
        } else {
          hostSlot.innerHTML = `<span>Room: <strong>${this.escapeHtml(this.activeRoomCode)}</strong> · Menunggu host memulai balapan...</span>`;
        }
      } else {
        hostSlot.classList.add('hidden');
        hostSlot.innerHTML = '';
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
                <div class="lobby-row-title">${this.escapeHtml(r.hostName)} <span class="invite-code">${this.escapeHtml(r.roomCode)}</span></div>
                <div class="lobby-row-sub">${this.escapeHtml(r.circuitId.toUpperCase())} · ${this.escapeHtml(t('{n} lap', { n: Number(r.totalLaps) || DEFAULT_TOTAL_LAPS }))} · ${this.escapeHtml(t('{players}/{max} tim', { players: r.players, max: r.maxPlayers }))}</div>
              </div>
              <div class="lobby-row-actions">
                ${this.roomActionButton(r, guests.length)}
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
