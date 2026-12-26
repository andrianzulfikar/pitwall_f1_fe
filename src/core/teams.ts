/**
 * Sepuluh tim, urut klasemen konstruktor 2026 dari juara sampai terakhir. Warnanya mengikuti pabrikan itu; nama tim &
 * pembalapnya karangan dan diacak (`shuffleNames`). Rekam jejak per akhir musim 2026:
 * https://en.wikipedia.org/wiki/List_of_Formula_One_constructors
 */
interface TrackRecord {
  points2026: number;
  starts: number;
  wins: number;
  podiums: number;
  titles: number;
}

export interface TeamDef {
  id: string;
  name: string;
  color: number;
  roofColor: number;
  /** Kode 3 huruf & nama lengkap pembalap utama lalu pembalap kedua. */
  drivers: [string, string];
  driverNames: [string, string];
  /** Level pengalaman 0..100: menentukan urutan grid & kecepatan AI. */
  level: number;
  /** Laju puncak mobil (km/h) tanpa DRS; dipakai fisika pemain & AI, dan ditampilkan saat memilih tim. */
  topSpeedKmh: number;
}

const RECORDS: Array<[string, number, number, TrackRecord]> = [
  // Mercedes, Ferrari, Red Bull, McLaren, Racing Bulls, Alpine, Haas, Audi, Williams, Aston Martin
  ['silver', 0x00d2be, 0x0b1f24, { points2026: 734, starts: 364, wins: 144, podiums: 337, titles: 9 }],
  ['red', 0xdc0000, 0xfff200, { points2026: 545, starts: 1145, wins: 250, podiums: 849, titles: 16 }],
  ['navy', 0x1e3a9f, 0xffc906, { points2026: 485, starts: 440, wins: 135, podiums: 314, titles: 6 }],
  ['papaya', 0xff8000, 0x1c1c1c, { points2026: 484, starts: 1016, wins: 206, podiums: 570, titles: 10 }],
  ['white', 0xe8ecf5, 0x1634cb, { points2026: 116, starts: 71, wins: 0, podiums: 1, titles: 0 }],
  ['pink', 0x0a7bd6, 0xff87bc, { points2026: 89, starts: 137, wins: 1, podiums: 6, titles: 0 }],
  ['grey', 0xb6babd, 0xe6002b, { points2026: 32, starts: 237, wins: 0, podiums: 0, titles: 0 }],
  ['titanium', 0x3b3f46, 0xf50537, { points2026: 29, starts: 22, wins: 0, podiums: 0, titles: 0 }],
  ['blue', 0x1868db, 0x9fd2ff, { points2026: 16, starts: 873, wins: 114, podiums: 315, titles: 9 }],
  ['green', 0x00665e, 0xcedc00, { points2026: 7, starts: 142, wins: 0, podiums: 9, titles: 0 }],
];

/** Bobot level: performa musim ini paling besar, sisanya rekam jejak. Tiap variabel relatif terhadap tim terbaiknya. */
const LEVEL_PARTS: Array<[number, (r: TrackRecord) => number]> = [
  [40, (r) => r.points2026],
  [20, (r) => r.wins / r.starts],
  [15, (r) => r.titles],
  [15, (r) => Math.sqrt(r.starts)],
  [10, (r) => r.podiums / r.starts],
];

function levelOf(record: TrackRecord): number {
  return LEVEL_PARTS.reduce((sum, [weight, value]) => sum + (weight * value(record)) / Math.max(...RECORDS.map((r) => value(r[3]))), 0);
}

/** Laju puncak tim terlemah, dan tambahannya untuk tim berlevel 100. */
const TOP_SPEED_MIN_KMH = 318;
const TOP_SPEED_LEVEL_KMH = 18;

export const F1_TEAMS: TeamDef[] = RECORDS.map(([id, color, roofColor, record]) => {
  const level = Math.round(levelOf(record));
  return { id, color, roofColor, name: '', drivers: ['', ''], driverNames: ['', ''], level, topSpeedKmh: Math.round(TOP_SPEED_MIN_KMH + (TOP_SPEED_LEVEL_KMH * level) / 100) };
});

const byLevel = F1_TEAMS.map((_, i) => i).sort((a, b) => F1_TEAMS[b].level - F1_TEAMS[a].level);

/** Kotak grid (0 = pole) pembalap ber-id 1..20: tim berlevel tertinggi di depan, pembalap utama di depan rekannya. */
export function gridIndexOf(driverId: number): number {
  return byLevel.indexOf(Math.floor((driverId - 1) / 2)) * 2 + ((driverId - 1) % 2);
}

const TEAM_FIRST = ['Volt', 'Apex', 'Cobalt', 'Solaris', 'Vortex', 'Onyx', 'Azure', 'Nova', 'Zenith', 'Falcon', 'Komodo', 'Garuda', 'Orion', 'Tundra', 'Mistral', 'Pulsar', 'Rajawali', 'Quasar', 'Halcyon', 'Ember'];
const TEAM_LAST = ['Racing', 'GP', 'Grand Prix', 'Works', 'Team', 'Sport', 'Corse', 'Speed'];
const FIRST_NAMES = ['Luca', 'Kai', 'Noa', 'Mika', 'Andre', 'Theo', 'Rio', 'Elio', 'Sasha', 'Jonas', 'Bima', 'Dara', 'Hugo', 'Iker', 'Yuki', 'Nico', 'Remy', 'Tomas', 'Arya', 'Robin', 'Ezra', 'Milan', 'Otto', 'Joao'];
/** Tiga huruf pertama semuanya berbeda: itu kode di papan waktu. */
const LAST_NAMES = ['Marino', 'Tanaka', 'Holt', 'Weston', 'Lindqvist', 'Klein', 'Moreau', 'Vega', 'Flores', 'Dubois', 'Novak', 'Ibarra', 'Costa', 'Brandt', 'Park', 'Silva', 'Cruz', 'Wijaya', 'Berger', 'Pratama', 'Okafor', 'Jansen', 'Rossi', 'Haddad', 'Nakano', 'Eriksen', 'Santoso', 'Dvorak', 'Quinn', 'Zhou'];

/** Urutan acak yang sama untuk seed yang sama. */
function shuffled<T>(items: T[], seed: string): T[] {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    h = Math.imul(h ^ (h >>> 15), 2246822507) + 0x6d2b79f5;
    const j = ((h ^ (h >>> 13)) >>> 0) % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Nama tim & pembalap baru. Online memakai kode room sebagai seed supaya semua layar menampilkan nama yang sama. */
export function shuffleNames(seed: string): void {
  const teams = shuffled(TEAM_FIRST, `${seed}t`);
  const suffixes = shuffled([...TEAM_LAST, ...TEAM_LAST], `${seed}s`);
  const first = shuffled(FIRST_NAMES, `${seed}f`);
  const last = shuffled(LAST_NAMES, `${seed}l`);
  F1_TEAMS.forEach((team, i) => {
    team.name = `${teams[i]} ${suffixes[i]}`;
    team.driverNames = [`${first[i * 2]} ${last[i * 2]}`, `${first[i * 2 + 1]} ${last[i * 2 + 1]}`];
    team.drivers = [last[i * 2].slice(0, 3).toUpperCase(), last[i * 2 + 1].slice(0, 3).toUpperCase()];
  });
}
shuffleNames('pitrace');
