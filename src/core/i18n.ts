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
  'Grafik': 'Graphics',
  'Kualitas grafik': 'Graphics quality',
  'Kualitas yang sedang dipakai': 'Quality in use now',
  'Otomatis': 'Automatic',
  'Tinggi': 'High',
  'Sedang': 'Medium',
  'Rendah': 'Low',
  'Pilihan Anda jadi batas tertinggi. Saat balapan, kualitas turun sendiri kalau gambar tersendat dan naik lagi kalau sudah lancar.': 'Your choice is the upper limit. During a race, quality drops on its own if the picture stutters and rises again once it runs smoothly.',
  'Toggle Audio SFX': 'Turn sound effects on or off',
  'Mode setir & gas manual vs Auto AI': 'Drive yourself or let the AI drive',
  'Toggle Gigi Otomatis / Manual (Q/E atau L1/R1)': 'Switch between automatic and manual gears (Q/E or L1/R1)',
  'Gigi aktif': 'Current gear',
  'Mulai ulang balapan dari lampu start': 'Restart the race from the start lights',
  'Ganti waktu: siang, sore, malam': 'Change the time of day',
  'Siang': 'Day',
  'Sore': 'Afternoon',
  'Waktu balapan': 'Race time',
  'Malam': 'Night',
  'Toggle Hujan': 'Turn rain on or off',
  'Buat atau gabung room untuk balapan dengan pemain lain': 'Create or join a room to race other players',
  'Mobil pengaman: semua mobil melambat sementara': 'Safety car: every car slows down for a while',
  'Safety Car masuk trek. Semua mobil melambat sampai tombol Safety Car ditekan lagi.':
    'Safety Car on track. Every car slows down until you press Safety Car again.',
  'Safety Car keluar. Balapan kembali ke kecepatan penuh.': 'Safety Car is in. Racing resumes at full speed.',
  'Tonton balapan live': 'Watch a live race',
  'Status Controller PS4 Bluetooth/USB': 'PS4 controller status (Bluetooth or USB)',
  'Ganti bahasa': 'Change language',
  'Kaca Spion': 'Mirrors',

  // Panduan menyetir
  'Panduan: On': 'Guide: On',
  'Panduan: Off': 'Guide: Off',
  'Panah gas dan rem di trek, plus petunjuk tikungan': 'Throttle and brake arrows on the track, plus corner hints',
  'Kiri tajam': 'Sharp left',
  'Kanan tajam': 'Sharp right',
  'Kiri tumpul': 'Gentle left',
  'Kanan tumpul': 'Gentle right',
  'Hairpin kiri': 'Hairpin left',
  'Hairpin kanan': 'Hairpin right',
  'LEPAS GAS': 'LIFT',
  'Kecepatan Simulasi': 'Simulation speed',

  // Layar & menu
  'Putar Layar ke Landscape': 'Rotate to landscape',
  'Untuk pengalaman balap penuh di Android Chrome, gunakan mode landscape.':
    'For the full racing view on Android Chrome, play in landscape.',
  'Aktifkan Fullscreen Landscape': 'Go fullscreen in landscape',
  'Tidak bisa ganti mobil selama balapan online.': 'You can\'t switch cars during an online race.',
  'Sirkuit': 'Circuit',
  'Balapan cepat': 'Quick race',
  'Jeda': 'Pause',
  'Lanjut': 'Resume',
  'Balapan online': 'Online race',
  'Mulai ulang balapan': 'Restart race',
  'Ketuk lagi untuk mengulang': 'Tap again to restart',
  'Ulangi?': 'Restart?',
  'Posisi balapan': 'Race positions',
  'Waktu lap': 'Lap times',
  'Lap terbaik': 'Best lap',
  'Strategi': 'Strategy',
  'ANDA': 'YOU',
  'Balapan lagi': 'Race again',
  'Mulai balapan': 'Start race',
  'Kembali': 'Back',
  'Finis, menunggu pemain lain': 'Finished, waiting for others',
  'Balapan segera ditutup': 'Race closing soon',
  'Finis': 'Finished',
  'INTEGRITAS {n}%, MASIH AMAN': 'INTEGRITY {n}%, STILL SAFE',
  'Kembali ke room': 'Back to the room',
  'HP kehabisan memori grafis. Gambar sedang dipulihkan, balapan tetap berjalan.':
    'Your phone ran out of graphics memory. The picture is coming back and the race is still running.',
  'Muat ulang game': 'Reload the game',
  'Pengaturan': 'Settings',
  'Menu awal': 'Main menu',
  'Kendali balapan': 'Race controls',

  // Negara
  'Italia': 'Italy',
  'Monako': 'Monaco',
  'Britania Raya': 'United Kingdom',
  'Belgia': 'Belgium',
  'Jepang': 'Japan',
  'Brasil': 'Brazil',
  'Hungaria': 'Hungary',
  'Spanyol': 'Spain',
  'Tiongkok': 'China',
  'Singapura': 'Singapore',

  // Garasi & cuaca
  'Garasi': 'Garage',
  'Pilih tim': 'Choose a team',
  'Pilih pembalap': 'Choose a driver',
  'Nama pembalap': 'Driver name',
  'Ban start': 'Starting tyres',
  'Girboks': 'Gearbox',
  'Gigi otomatis': 'Automatic gears',
  'Gigi manual': 'Manual gears',
  'Kering, cepat': 'Dry, fast',
  'Kering, seimbang': 'Dry, balanced',
  'Kering, awet': 'Dry, long life',
  'Cuaca': 'Weather',
  'Tingkat AI': 'AI level',
  'Mudah': 'Easy',
  'Sulit': 'Hard',
  'Kering': 'Dry',
  'Hujan ringan': 'Light rain',
  'Hujan deras': 'Heavy rain',

  // Tombol sentuh (label aksesibilitas)
  'Ganti Pembalap': 'Switch driver',
  'Ganti Kamera': 'Switch camera',
  'Belok Kiri': 'Steer left',
  'Belok Kanan': 'Steer right',
  'Ganti Pace': 'Change pace',
  'Mode ERS': 'ERS mode',
  'Masuk Pit Stop': 'Pit stop',
  'Turun Gigi': 'Shift down',
  'Naik Gigi': 'Shift up',
  'Rem': 'Brake',
  'REM': 'BRAKE',
  'GAS': 'THROTTLE',
  'Gas': 'Throttle',

  // Kelompok bar atas & menu
  'Balapan': 'Race',
  'Kemudi': 'Driving',
  'Tampilan': 'View',
  'Kondisi Trek': 'Track conditions',
  'Lainnya': 'More',
  'Jumlah Lap': 'Laps',
  'Tim {n}': 'Team {n}',

  // Panel tim, spion & pit
  'Kiri': 'Left',
  'Kanan': 'Right',
  'Tengah': 'Centre',
  'DI PIT': 'IN PIT',
  'Sayap depan': 'Front wing',
  'Sayap belakang': 'Rear wing',
  'Lantai mobil': 'Floor',
  'Bodi kiri': 'Left bodywork',
  'Bodi kanan': 'Right bodywork',
  'Suspensi kiri depan': 'Front left suspension',
  'Suspensi kanan depan': 'Front right suspension',
  'Suspensi kiri belakang': 'Rear left suspension',
  'Suspensi kanan belakang': 'Rear right suspension',
  'Kondisi mobil': 'Car condition',
  'GANTI {n} KOMPONEN': 'CHANGING {n} PARTS',
  'PENALTI {n} DETIK DI PIT': '{n}s PIT PENALTY',
  'PENALTI {n} DETIK': '{n}s PENALTY',
  'PENALTI {n}': 'PENALTY {n}',
  'PERINGATAN: MENABRAK': 'WARNING: CONTACT',
  'WAKTU FINIS +{n} DETIK': 'FINISH TIME +{n}s',
  'Rusak: {parts}': 'Broken: {parts}',
  'Diganti: {parts}': 'Changing: {parts}',
  'Hujan turun': 'It is raining',
  'Lintasan mengering': 'Track is drying',
  'Ban {name}?': '{name} tyres?',
  'Ya': 'Yes',
  'Nanti': 'Later',
  'Pilih ban': 'Pick your tyres',
  'Saran': 'Best',
  'Lunak': 'Soft',
  'Keras': 'Hard',
  'Basah': 'Wet',
  'PIT WAJIB': 'PIT REQUIRED',
  'BATAL PIT': 'CANCEL PIT',
  'MASUK PIT ({tyre})': 'PIT ({tyre})',

  // Pesan radio & peringatan
  'DualShock 4 terhubung! L1/R1 pilih mobil, D-Pad atur Pace/ERS, X untuk masuk pit.':
    'DualShock 4 connected. L1/R1 switches car, the D-pad sets pace and ERS, X calls a pit stop.',
  'Controller PS4 terputus.': 'PS4 controller disconnected.',
  'Masuk jalan pit. Kemudi kembali ke kamu setelah servis.': 'In the pit lane. You get the wheel back after the stop.',
  'Progres balapan tersimpan di browser.': 'Race progress saved in this browser.',
  'online': 'online',
  'room aktif': 'active rooms',
  'Setir: Tombol': 'Steering: Buttons',
  'Setir: Geser': 'Steering: Slider',
  'Setir di layar sentuh: tombol kiri dan kanan, atau geser': 'Touch steering: left and right buttons, or a slider',
  'Belakang helm': 'Behind helmet',
  'Balapan bisa disimpan setelah lap pemanasan selesai.': 'You can save the race once the formation lap is over.',
  'Belum ada data simpanan yang valid.': 'No valid saved race yet.',
  'Simpanan tidak bisa dimuat saat balapan online.': 'You can\'t load a save during an online race.',
  'Mobil dibawa ke pit otomatis. Kemudi kembali ke kamu setelah servis.': 'The car is driving itself to the pits. You get the wheel back after the stop.',
  'Cuaca dan Safety Car tidak bisa diubah selama balapan online.': 'You can\'t change the weather or the Safety Car during an online race.',

  // Lobi online
  'Tutup': 'Close',
  'Gabung Room': 'Join a room',
  'Buat Room': 'Create room',
  'Masukkan kode room...': 'Enter a room code...',
  'Join Kode': 'Join with code',
  'Terima & Gabung': 'Accept and join',
  'Tolak': 'Decline',
  'Anda': 'You',
  'Pemain': 'Player',
  'Terhubung ({users} online · {rooms} room aktif)': 'Connected ({users} online · {rooms} active rooms)',
  '{n} lap': '{n} laps',
  '{players}/{max} tim': '{players}/{max} teams',
  'Diatur host': 'Set by the host',
  'Siap': 'Ready',
  'Batal siap': 'Not ready',
  'Belum siap': 'Not ready',
  'Salin link undangan': 'Copy invite link',
  'Hasil kualifikasi': 'Qualifying results',
  'Lap kualifikasi': 'Qualifying laps',
  'KUALIFIKASI SELESAI': 'QUALIFYING OVER',
  'MENUNGGU {n} PEMBALAP': 'WAITING FOR {n} DRIVERS',
  'Kualifikasi dimulai. Kemudi jadi milikmu begitu mobil keluar dari jalan pit.': 'Qualifying is on. You take the wheel once the car leaves the pit lane.',
  'Balapan mulai sendiri setelah semua pemain siap. Sebelumnya ada kualifikasi {n} lap untuk menentukan posisi start, lalu satu lap pemanasan.':
    'The race starts by itself once everyone is ready. Before it, qualifying ({n} lap) sets the grid, then there is one warm-up lap.',
  'Pembalap itu sudah dipakai {name}. Kamu dipindah ke pembalap kosong.': '{name} already has that driver. You were moved to a free one.',
  'mengundang Anda balapan di': 'invited you to race at',
  'Belum ada room aktif. Buat room baru untuk mulai balapan.': 'No active rooms yet. Create one to start a race.',
  'Belum ada pemain online.': 'No players online yet.',
  'Keluar dari room.': 'You left the room.',
  'Server lobi belum aktif. Jalankan game-server (port 2567) atau coba lagi.':
    'The lobby server is offline. Start game-server (port 2567) or try again.',
  'Gagal membuat room. Pastikan server game online aktif.': "Couldn't create a room. Check that the online game server is running.",
  'Terjadi kesalahan di lobi.': 'Something went wrong in the lobby.',
  'Room Aktif ({n})': 'Active rooms ({n})',
  'Mulai Balapan': 'Start race',
  'Pemain Online ({n})': 'Players online ({n})',
  'Kode: {code}': 'Code: {code}',
  'Room {code} dibuat. Balapan mulai sendiri setelah semua pemain siap.': 'Room {code} is open. The race starts by itself once everyone is ready.',
  'Kamu masuk Room {code}. Atur mobilmu, lalu tekan Siap.': 'You joined room {code}. Set up your car, then press Ready.',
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
