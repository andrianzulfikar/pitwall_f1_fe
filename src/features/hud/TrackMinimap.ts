import type { RaceSimulation } from '../../engine/RaceSimulation';

export interface Point2D {
  x: number;
  z: number;
}

/**
 * Widget minimap trek 2D & live ranking pemain dalam room: daftar posisi semua pemain online,
 * serta bendera/flag 3 huruf (KAY, RAF, dll.) di atas lintasan.
 */
export class TrackMinimap {
  private readonly roomRankList: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private outline: Point2D[] = [];
  private lastRoomListHtml = '';

  constructor(roomRankList: HTMLElement, canvas: HTMLCanvasElement) {
    this.roomRankList = roomRankList;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
  }

  public setOutline(points: Point2D[]): void {
    this.outline = points;
  }

  private sampleOutline(t: number): Point2D {
    const n = this.outline.length;
    if (n === 0) return { x: 0.5, z: 0.5 };
    const wrapped = ((t % 1) + 1) % 1;
    const f = wrapped * (n - 1);
    const i0 = Math.floor(f);
    const i1 = Math.min(n - 1, i0 + 1);
    const a = f - i0;
    const p0 = this.outline[i0];
    const p1 = this.outline[i1];
    return {
      x: p0.x + (p1.x - p0.x) * a,
      z: p0.z + (p1.z - p0.z) * a,
    };
  }

  public render(sim: RaceSimulation, myDriverId: number): void {
    const sorted = sim.liveStandings();
    if (sorted.length === 0) return;

    const roomPlayers: Array<{ rank: number | string; code: string; isMe: boolean; name: string }> = [];

    for (let i = 0; i < sorted.length; i++) {
      const d = sorted[i];
      const rank = sim.livePosition(d) ?? '-';
      const isMe = d.id === myDriverId;
      if (isMe || d.isRemotePeer) {
        roomPlayers.push({ rank, code: d.code, isMe, name: d.fullName });
      }
    }

    // Sendirian: posisinya sudah ada di papan kiri atas
    if (roomPlayers.length < 2) roomPlayers.length = 0;
    const listHtml = roomPlayers
      .map(
        (p) =>
          `<span class="room-flag-chip ${p.isMe ? 'is-me' : 'is-peer'}" title="${p.name}">P${p.rank} ${p.code}</span>`
      )
      .join('');
    if (listHtml !== this.lastRoomListHtml) {
      this.roomRankList.innerHTML = listHtml;
      this.lastRoomListHtml = listHtml;
    }

    const ctx = this.ctx;
    if (!ctx || this.outline.length < 2) return;

    const w = this.canvas.width;
    const h = this.canvas.height;
    const pad = 16;
    const drawW = w - pad * 2;
    const drawH = h - pad * 2;
    const toX = (nx: number) => pad + nx * drawW;
    const toY = (nz: number) => pad + nz * drawH;

    ctx.clearRect(0, 0, w, h);

    // Draw track outline
    ctx.beginPath();
    for (let i = 0; i < this.outline.length; i++) {
      const p = this.outline[i];
      if (i === 0) ctx.moveTo(toX(p.x), toY(p.z));
      else ctx.lineTo(toX(p.x), toY(p.z));
    }
    ctx.closePath();
    ctx.strokeStyle = 'rgba(8, 9, 13, 0.55)';
    ctx.lineWidth = 7;
    ctx.lineJoin = 'round';
    ctx.stroke();

    ctx.strokeStyle = '#f4f4f5';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Draw AI cars as subtle dots first
    for (let i = 0; i < sorted.length; i++) {
      const d = sorted[i];
      if (d.id === myDriverId || d.isRemotePeer) continue;
      const p = this.sampleOutline(d.trackT);
      ctx.beginPath();
      ctx.arc(toX(p.x), toY(p.z), 2.3, 0, Math.PI * 2);
      ctx.fillStyle = '#8b8f9a';
      ctx.fill();
    }

    // Draw human players (peers + me last so my flag stays on top)
    const flagDrivers = sorted.filter((d) => d.isRemotePeer);
    const meDriver = sorted.find((d) => d.id === myDriverId);
    if (meDriver) flagDrivers.push(meDriver);

    ctx.font = 'bold 9px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (const d of flagDrivers) {
      const isMe = d.id === myDriverId;
      const p = this.sampleOutline(d.trackT);
      const cx = toX(p.x);
      const cy = toY(p.z);
      const label = d.code.slice(0, 3).toUpperCase();

      // Car marker dot
      ctx.beginPath();
      ctx.arc(cx, cy, isMe ? 4.8 : 4.2, 0, Math.PI * 2);
      ctx.fillStyle = isMe ? '#ffd60a' : '#f59e0b';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#0f172a';
      ctx.stroke();

      // 3-letter flag badge above car
      const bw = 26;
      const bh = 13;
      const bx = Math.max(2, Math.min(w - bw - 2, cx - bw * 0.5));
      const by = Math.max(2, cy - bh - 5);

      ctx.fillStyle = isMe ? '#ffd60a' : '#d97706';
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 3);
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#f8fafc';
      ctx.stroke();

      ctx.fillStyle = isMe ? '#08090d' : '#ffffff';
      ctx.fillText(label, bx + bw * 0.5, by + bh * 0.5 + 0.5);
    }
  }
}
