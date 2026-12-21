import { CircuitId } from '../../engine/circuits';
import { LobbyInvite, LobbyRoomInfo, LobbyUser, MultiplayerService } from '../../services/MultiplayerService';

export interface OnlineLobbyCallbacks {
  onCreateOrJoin: (opts: {
    mode: 'player' | 'spectator';
    roomId?: string;
    roomCode?: string;
    circuitId: CircuitId;
    createNew?: boolean;
  }) => Promise<string | null>;
  onLeaveRace: () => void;
  getCurrentCircuit: () => CircuitId;
}

const NAME_STORAGE_KEY = 'pitwall_player_name';
const CIRCUITS: Array<{ id: CircuitId; label: string }> = [
  { id: 'monza', label: 'Monza' },
  { id: 'monaco', label: 'Monaco' },
  { id: 'silverstone', label: 'Silverstone' },
  { id: 'spa', label: 'Spa' },
  { id: 'suzuka', label: 'Suzuka' },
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
 * Halaman overlay Online Lobby: menampilkan daftar pemain yang sedang online,
 * room balapan aktif, pembuatan room dengan kode/link undangan, dan toast invite masuk.
 */
export class OnlineLobby {
  private readonly overlay: HTMLElement;
  private readonly toast: HTMLElement;
  private readonly mp: MultiplayerService;
  private readonly cb: OnlineLobbyCallbacks;

  private users: LobbyUser[] = [];
  private rooms: LobbyRoomInfo[] = [];
  private lobbyStatus: 'offline' | 'connecting' | 'connected' | 'error' = 'offline';
  private activeRoomCode = '';
  private activeRoomId = '';
  private activeCircuit: CircuitId = 'monza';
  private feedbackMsg = '';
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
    this.render();
    await this.ensureLobbyConnected();
  }

  public close(): void {
    this.overlay.classList.add('hidden');
  }

  public async ensureLobbyConnected(): Promise<void> {
    if (this.mp.isLobbyConnected()) {
      this.lobbyStatus = 'connected';
      this.render();
      return;
    }
    this.lobbyStatus = 'connecting';
    this.render();
    try {
      await this.mp.connectLobby(this.playerName, {
        onState: (users, rooms) => {
          this.users = users;
          this.rooms = rooms;
          this.lobbyStatus = 'connected';
          if (this.isOpen()) this.render();
        },
        onInvite: (invite) => {
          this.pendingInvite = invite;
          this.renderToast();
        },
        onError: (msg) => {
          this.feedbackMsg = msg;
          if (this.isOpen()) this.render();
        },
        onDisconnect: () => {
          this.lobbyStatus = 'offline';
          this.users = [];
          this.rooms = [];
          if (this.isOpen()) this.render();
        },
      });
      this.lobbyStatus = 'connected';
      this.feedbackMsg = '';
    } catch {
      this.lobbyStatus = 'error';
      this.feedbackMsg = 'Server lobi belum aktif. Jalankan game-server (port 2567) atau coba lagi.';
    }
    this.render();
  }

  public handleIncomingUrlInvite(): void {
    const params = new URLSearchParams(window.location.search);
    const roomId = params.get('room');
    const circuit = params.get('circuit') as CircuitId | null;
    if (!roomId) return;
    if (circuit && CIRCUITS.some((c) => c.id === circuit)) {
      this.activeCircuit = circuit;
    }
    void this.open().then(async () => {
      const joined = await this.cb.onCreateOrJoin({
        mode: 'player',
        roomId,
        circuitId: this.activeCircuit,
      });
      if (joined) {
        this.activeRoomId = joined;
        this.feedbackMsg = `Bergabung ke room undangan (${joined.slice(0, 6)}).`;
        this.close();
      }
    });
  }

  private async ensureHostedRoom(): Promise<boolean> {
    if (this.activeRoomId && this.mp.isConnected()) return true;
    const roomCode = this.activeRoomCode || generateRoomCode();
    const roomId = await this.cb.onCreateOrJoin({
      mode: 'player',
      roomCode,
      circuitId: this.activeCircuit,
      createNew: true,
    });
    if (!roomId) {
      this.feedbackMsg = 'Gagal membuat room. Pastikan server game online aktif.';
      this.render();
      return false;
    }
    this.activeRoomCode = roomCode;
    this.activeRoomId = roomId;
    this.mp.registerHostedRoom(roomCode, roomId, this.activeCircuit, 1);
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
        <span class="invite-code">Kode: ${this.escapeHtml(inv.roomCode)}</span>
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
      const joined = await this.cb.onCreateOrJoin({
        mode: 'player',
        roomId: target.roomId,
        roomCode: target.roomCode,
        circuitId: (target.circuitId as CircuitId) || 'monza',
      });
      if (joined) {
        this.activeRoomId = joined;
        this.activeRoomCode = target.roomCode;
        this.mp.registerHostedRoom(target.roomCode, joined, target.circuitId, 2);
        this.close();
      }
    });
    this.toast.querySelector('#declineInviteBtn')?.addEventListener('click', () => {
      this.pendingInvite = null;
      this.renderToast();
    });
  }

  private render(): void {
    const myId = this.mp.getLobbySessionId();
    const statusText =
      this.lobbyStatus === 'connected'
        ? `Connected (${this.users.length} online)`
        : this.lobbyStatus === 'connecting'
          ? 'Connecting...'
          : 'Offline Server';

    const roomRows =
      this.rooms.length === 0
        ? '<div class="lobby-empty">Belum ada room aktif. Buat room baru untuk mulai balapan.</div>'
        : this.rooms
            .map(
              (r) => `
          <div class="lobby-row">
            <div>
              <div class="lobby-row-title">${this.escapeHtml(r.hostName)} <span class="invite-code">${this.escapeHtml(r.roomCode)}</span></div>
              <div class="lobby-row-sub">${this.escapeHtml(r.circuitId.toUpperCase())} · ${r.players}/${r.maxPlayers} tim</div>
            </div>
            <div class="lobby-row-actions">
              <button class="btn-primary" data-join-room="${this.escapeHtml(r.roomId)}" data-join-code="${this.escapeHtml(r.roomCode)}" data-join-circuit="${this.escapeHtml(r.circuitId)}">Join</button>
              <button data-spec-room="${this.escapeHtml(r.roomId)}" data-spec-circuit="${this.escapeHtml(r.circuitId)}">Spectate</button>
            </div>
          </div>`
            )
            .join('');

    const userRows =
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

    const circuitOpts = CIRCUITS.map(
      (c) => `<option value="${c.id}" ${c.id === this.activeCircuit ? 'selected' : ''}>${c.label}</option>`
    ).join('');

    this.overlay.innerHTML = `
      <div class="lobby-card">
        <div class="lobby-header">
          <div>
            <h2>Online Paddock Lobby</h2>
            <span class="lobby-status ${this.lobbyStatus === 'connected' ? 'is-online' : ''}">${statusText}</span>
          </div>
          <div class="lobby-header-actions">
            ${this.mp.isConnected() ? '<button id="lobbyLeaveRaceBtn">Leave Race</button>' : ''}
            <button id="lobbyCloseBtn">Tutup</button>
          </div>
        </div>

        ${this.feedbackMsg ? `<div class="lobby-feedback">${this.escapeHtml(this.feedbackMsg)}</div>` : ''}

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
              <select id="lobbyCircuitSelect">${circuitOpts}</select>
              <button id="lobbyCreateBtn" class="btn-primary">Create Room &amp; Race</button>
            </div>
            ${
              this.activeRoomId
                ? `<div class="lobby-host-box">
                    <span>Room aktif: <strong>${this.escapeHtml(this.activeRoomCode)}</strong></span>
                    <button id="lobbyCopyLinkBtn">Copy Invite Link</button>
                  </div>`
                : ''
            }
            <div class="lobby-code-row">
              <input id="lobbyCodeInput" type="text" maxlength="8" placeholder="Masukkan kode room..." />
              <button id="lobbyJoinCodeBtn">Join Kode</button>
            </div>

            <h3>Room Aktif (${this.rooms.length})</h3>
            <div class="lobby-list">${roomRows}</div>
          </div>

          <div class="lobby-section">
            <h3>Pemain Online (${this.users.length})</h3>
            <div class="lobby-list">${userRows}</div>
          </div>
        </div>
      </div>
    `;

    this.overlay.querySelector('#lobbyCloseBtn')?.addEventListener('click', () => this.close());
    this.overlay.querySelector('#lobbyLeaveRaceBtn')?.addEventListener('click', () => {
      this.cb.onLeaveRace();
      this.activeRoomCode = '';
      this.activeRoomId = '';
      this.feedbackMsg = 'Keluar dari balapan online.';
      this.render();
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
      this.feedbackMsg = `Nama disimpan: ${val}`;
      this.render();
    });
    this.overlay.querySelector('#lobbyCircuitSelect')?.addEventListener('change', (e) => {
      this.activeCircuit = (e.target as HTMLSelectElement).value as CircuitId;
    });
    this.overlay.querySelector('#lobbyCreateBtn')?.addEventListener('click', async () => {
      const ok = await this.ensureHostedRoom();
      if (ok) {
        this.feedbackMsg = `Room ${this.activeRoomCode} dibuat. Bagikan link atau klik Invite di daftar pemain.`;
        this.close();
      }
    });
    this.overlay.querySelector('#lobbyCopyLinkBtn')?.addEventListener('click', async () => {
      const link = this.buildInviteLink();
      try {
        await navigator.clipboard.writeText(link);
        this.feedbackMsg = `Link undangan disalin: ${this.activeRoomCode}`;
      } catch {
        this.feedbackMsg = `Salin manual: ${link}`;
      }
      this.render();
    });
    this.overlay.querySelector('#lobbyJoinCodeBtn')?.addEventListener('click', async () => {
      const input = this.overlay.querySelector('#lobbyCodeInput') as HTMLInputElement | null;
      const code = (input?.value ?? '').trim().toUpperCase();
      const target = this.rooms.find((r) => r.roomCode === code);
      if (!target) {
        this.feedbackMsg = `Kode room "${code}" tidak ditemukan.`;
        this.render();
        return;
      }
      const joined = await this.cb.onCreateOrJoin({
        mode: 'player',
        roomId: target.roomId,
        roomCode: target.roomCode,
        circuitId: (target.circuitId as CircuitId) || 'monza',
      });
      if (joined) {
        this.activeRoomId = joined;
        this.activeRoomCode = target.roomCode;
        this.mp.registerHostedRoom(target.roomCode, joined, target.circuitId, target.players + 1);
        this.close();
      }
    });

    this.overlay.querySelectorAll<HTMLButtonElement>('[data-join-room]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const roomId = btn.dataset.joinRoom || '';
        const roomCode = btn.dataset.joinCode || '';
        const circuitId = (btn.dataset.joinCircuit as CircuitId) || 'monza';
        const joined = await this.cb.onCreateOrJoin({ mode: 'player', roomId, roomCode, circuitId });
        if (joined) {
          this.activeRoomId = joined;
          this.activeRoomCode = roomCode;
          this.mp.registerHostedRoom(roomCode, joined, circuitId, 2);
          this.close();
        }
      });
    });

    this.overlay.querySelectorAll<HTMLButtonElement>('[data-spec-room]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const roomId = btn.dataset.specRoom || '';
        const circuitId = (btn.dataset.specCircuit as CircuitId) || 'monza';
        const joined = await this.cb.onCreateOrJoin({ mode: 'spectator', roomId, circuitId });
        if (joined) this.close();
      });
    });

    this.overlay.querySelectorAll<HTMLButtonElement>('[data-invite-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const targetId = btn.dataset.inviteId || '';
        const targetName = btn.dataset.inviteName || 'Pemain';
        const ready = await this.ensureHostedRoom();
        if (!ready) return;
        this.mp.sendInvite(targetId, this.activeRoomCode, this.activeRoomId, this.activeCircuit);
        this.feedbackMsg = `Undangan dikirim ke ${targetName} (Room ${this.activeRoomCode}).`;
        this.render();
      });
    });
  }
}
