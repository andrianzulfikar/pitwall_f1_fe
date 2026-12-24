/**
 * Bahasa UI (ID/EN). Kunci kamus = teks Indonesia asli, jadi markup tidak perlu ditandai.
 * - Teks statis & template (HTML, lobi) diterjemahkan otomatis oleh `startDomTranslation`.
 * - Teks dengan variabel memakai `t('... {name} ...', { name })`.
 */
export type Lang = 'id' | 'en';

const STORAGE_KEY = 'pitwall_lang';

const EN: Record<string, string> = {
  // Bar atas & tooltip
  'Pilih Sirkuit': 'Select circuit',
  'Preset Kamera': 'Camera presets',
  'Buka/Tutup Live Timing': 'Show or hide live timing',
  'Buka/Tutup Panel Tim': 'Show or hide the team panel',
  'Tampilkan Tombol Sentuh': 'Show touch controls',
  'Layar Penuh': 'Fullscreen',
  'Simpan progres ke browser': 'Save progress in this browser',
  'Muat progres tersimpan': 'Load saved progress',
  'Preset Kualitas': 'Quality preset',
  'Toggle Audio SFX': 'Turn sound effects on or off',
  'Mode setir & gas manual vs Auto AI': 'Drive yourself or let the AI drive',
  'Toggle Gigi Otomatis / Manual (Q/E atau L1/R1)': 'Switch between automatic and manual gears (Q/E or L1/R1)',
  'Gigi aktif': 'Current gear',
  'Mulai ulang balapan dari lampu start': 'Restart the race from the start lights',
  'Ganti waktu: siang, sore, malam': 'Change the time of day',
  'Siang': 'Day',
  'Sore': 'Evening',
  'Malam': 'Night',
  'Toggle Hujan': 'Turn rain on or off',
  'Gabung balapan live online': 'Join a live online race',
  'Tonton balapan live': 'Watch a live race',
  'Status Controller PS4 Bluetooth/USB': 'PS4 controller status (Bluetooth or USB)',
  'Ganti bahasa': 'Change language',
  'Kaca Spion': 'Mirrors',
  'Kecepatan Simulasi': 'Simulation speed',

  // Layar & menu
  'Putar Layar ke Landscape': 'Rotate to landscape',
  'Untuk pengalaman balap penuh di Android Chrome, gunakan mode landscape.':
    'For the full racing view on Android Chrome, play in landscape.',
  'Aktifkan Fullscreen Landscape': 'Go fullscreen in landscape',
  'KERUSAKAN BERAT! Masuk pit sekarang.': 'Heavy damage! Pit now.',
  'Pilih sirkuit dan mode balapan untuk mulai.': 'Pick a circuit and a race mode to start.',
  'Sirkuit': 'Circuit',
  'Monza (Italia)': 'Monza (Italy)',
  'Suzuka (Jepang)': 'Suzuka (Japan)',
  'Balapan offline lawan 19 AI · Keyboard, PS4 & Touch': 'Race offline against 19 AI drivers · keyboard, PS4 or touch',
  'Online Paddock Lobby & Invite teman': 'Online paddock lobby and friend invites',
  'Memuat room aktif...': 'Loading active rooms...',
  'Siap Online': 'Ready to go online',

  // Tombol sentuh (label aksesibilitas)
  'Ganti Pembalap': 'Switch driver',
  'Ganti Kamera': 'Switch camera',
  'Belok Kiri': 'Steer left',
  'Belok Kanan': 'Steer right',
  'Turunkan Pace': 'Lower pace',
  'Naikkan Pace': 'Raise pace',
  'Mode ERS': 'ERS mode',
  'Masuk Pit Stop': 'Box for a pit stop',
  'Turun Gigi': 'Shift down',
  'Naik Gigi': 'Shift up',
  'Rem': 'Brake',
  'REM': 'BRAKE',

  // Pesan radio & peringatan
  'DualShock 4 terhubung! L1/R1 pilih mobil, D-Pad atur Pace/ERS, X untuk Box.':
    'DualShock 4 connected. L1/R1 switches car, the D-pad sets pace and ERS, X boxes.',
  'Controller PS4 terputus.': 'PS4 controller disconnected.',
  'Menuju Pit Otomatis': 'Heading to the pits automatically',
  'Progres balapan tersimpan di browser.': 'Race progress saved in this browser.',
  'Belum ada data simpanan yang valid.': 'No valid saved race yet.',
  'BAN LEPAS! Masuk pit untuk ganti ban & perbaikan!': 'Wheel off! Pit for new tyres and repairs.',
  'INTEGRITY {pct}%! Masuk pit untuk perbaikan body.': 'Integrity {pct}%! Pit to fix the bodywork.',
  '{rooms} Room Aktif · {users} Online': '{rooms} active rooms · {users} online',

  // Lobi online
  'Tutup': 'Close',
  'Nama Pembalap': 'Driver name',
  'Simpan': 'Save',
  'Buat / Gabung Room': 'Create or join a room',
  'Buat Room': 'Create room',
  'Masukkan kode room...': 'Enter a room code...',
  'Join Kode': 'Join with code',
  'Terima & Gabung': 'Accept and join',
  'Tolak': 'Decline',
  'Anda': 'You',
  'mengundang Anda balapan di': 'invited you to race at',
  'Room aktif:': 'Active room:',
  '· Menunggu host memulai balapan...': '· Waiting for the host to start...',
  'Belum ada room aktif. Buat room baru untuk mulai balapan.': 'No active rooms yet. Create one to start a race.',
  'Belum ada pemain online.': 'No players online yet.',
  'Keluar dari room.': 'You left the room.',
  'Server lobi belum aktif. Jalankan game-server (port 2567) atau coba lagi.':
    'The lobby server is offline. Start game-server (port 2567) or try again.',
  'Gagal membuat room. Pastikan server game online aktif.': "Couldn't create a room. Check that the online game server is running.",
  'Terjadi kesalahan di lobi.': 'Something went wrong in the lobby.',
  'Room Aktif ({n})': 'Active rooms ({n})',
  '{names} telah bergabung ke room ini': '{names} joined this room',
  'Menunggu pemain...': 'Waiting for players...',
  'Sudah bergabung': 'Joined',
  'Mulai Balapan': 'Start race',
  'Pemain Online ({n})': 'Players online ({n})',
  'Kode: {code}': 'Code: {code}',
  'Room {code} dibuat. Tunggu pemain lain masuk, lalu tekan Mulai Balapan.':
    'Room {code} is ready. Wait for other players, then press Start Race.',
  'Room {code} dibuat. Tunggu pemain lain masuk atau tekan Mulai Balapan.':
    'Room {code} is ready. Wait for other players or press Start Race.',
  'Bergabung di Room {code}. Menunggu host memulai balapan...': 'Joined room {code}. Waiting for the host to start...',
  'Nama disimpan: {name}': 'Name saved: {name}',
  'Kode room "{code}" tidak ditemukan.': 'Room code "{code}" not found.',
  'Undangan dikirim ke {name} (Room {code}).': 'Invite sent to {name} (room {code}).',
  'Link undangan disalin: {code}': 'Invite link copied: {code}',
  'Salin manual: {link}': 'Copy it manually: {link}',
};

function detectLang(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'id' || saved === 'en') return saved;
  } catch {
    // localStorage diblokir (mode privat): pakai bahasa browser
  }
  return (navigator.language || '').toLowerCase().startsWith('id') ? 'id' : 'en';
}

let lang: Lang = detectLang();

export function getLang(): Lang {
  return lang;
}

/** Terjemahkan teks Indonesia (kunci) ke bahasa aktif, lalu isi `{var}`. */
export function t(idText: string, vars: Record<string, string | number> = {}): string {
  const base = lang === 'en' ? EN[idText] ?? idText : idText;
  return base.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

const ATTRS = ['title', 'aria-label', 'placeholder'] as const;
/** Teks asli (Indonesia) per node/atribut, supaya bisa kembali ke ID. */
const originalText = new WeakMap<Node, string>();
const writtenText = new WeakMap<Node, string>();
const originalAttr = new WeakMap<Element, Map<string, string>>();

function translateTextNode(node: Text): void {
  const current = node.data;
  // Teks baru dari aplikasi (bukan hasil terjemahan kita) jadi sumber asli yang baru
  if (writtenText.get(node) !== current) originalText.set(node, current);
  const source = originalText.get(node) ?? current;
  const key = source.trim();
  if (!key) return;
  const next = lang === 'en' && EN[key] ? source.replace(key, EN[key]) : source;
  if (next !== current) {
    writtenText.set(node, next);
    node.data = next;
  } else {
    writtenText.set(node, current);
  }
}

function translateElementAttrs(el: Element): void {
  let originals = originalAttr.get(el);
  for (const name of ATTRS) {
    const value = el.getAttribute(name);
    if (value === null) continue;
    if (!originals) originalAttr.set(el, (originals = new Map()));
    const known = originals.get(name);
    if (known === undefined || (value !== known && value !== EN[known])) originals.set(name, value);
    const source = originals.get(name)!;
    const next = lang === 'en' ? EN[source] ?? source : source;
    if (next !== value) el.setAttribute(name, next);
  }
}

function translateTree(root: Node): void {
  if (root.nodeType === Node.TEXT_NODE) {
    translateTextNode(root as Text);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  const el = root as Element;
  if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE') return;
  translateElementAttrs(el);
  for (const child of Array.from(el.childNodes)) translateTree(child);
}

let observer: MutationObserver | null = null;

/** Terjemahkan seluruh halaman & ikuti teks/elemen yang ditambahkan kemudian. */
export function startDomTranslation(root: HTMLElement = document.body): void {
  document.documentElement.lang = lang;
  translateTree(root);
  if (observer) return;
  observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.type === 'characterData') translateTextNode(m.target as Text);
      else if (m.type === 'attributes') translateElementAttrs(m.target as Element);
      else m.addedNodes.forEach(translateTree);
    }
  });
  observer.observe(root, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: [...ATTRS],
  });
}

export function setLang(next: Lang): void {
  lang = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // tidak bisa disimpan: tetap berlaku untuk sesi ini
  }
  if (typeof document === 'undefined') return;
  document.documentElement.lang = next;
  translateTree(document.body);
}

/** Untuk tes: daftar kunci kamus. */
export const EN_KEYS = Object.keys(EN);
