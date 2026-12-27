/** Bagian lebar dari tengah ke ujung yang sudah berarti setir penuh; sisanya tempat jempol. */
const FULL_TRAVEL = 0.8;
/** Di atas 1 = lebih halus di sekitar tengah. */
const CURVE = 1.4;

/** Letak jempol di jalur menjadi setir -1..1 (positif = kanan). */
export function steerFromTouch(clientX: number, left: number, width: number): number {
  const x = Math.max(-1, Math.min(1, ((clientX - left) / width - 0.5) * 2 / FULL_TRAVEL));
  return Math.sign(x) * Math.abs(x) ** CURVE;
}

/** Setir geser: mengikuti jempol selama disentuh, kembali lurus saat dilepas. Khusus sentuh; papan tik memakai tombol panah. */
export function bindSteerSlider(root: HTMLElement, onSteer: (steer: number) => void): void {
  let pointer: number | null = null;
  const set = (steer: number) => {
    // Kenop mengikuti jempol, bukan nilai setir yang sudah dilengkungkan
    root.style.setProperty('--knob', String(Math.sign(steer) * Math.abs(steer) ** (1 / CURVE)));
    onSteer(steer);
  };
  const follow = (e: PointerEvent) => {
    const box = root.getBoundingClientRect();
    set(steerFromTouch(e.clientX, box.left, box.width));
  };
  root.addEventListener('pointerdown', (e) => {
    if (pointer !== null) return;
    e.preventDefault();
    pointer = e.pointerId;
    root.setPointerCapture(e.pointerId);
    follow(e);
  });
  root.addEventListener('pointermove', (e) => {
    if (e.pointerId === pointer) follow(e);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    root.addEventListener(type, (e) => {
      if (e.pointerId !== pointer) return;
      pointer = null;
      set(0);
    });
  }
}
