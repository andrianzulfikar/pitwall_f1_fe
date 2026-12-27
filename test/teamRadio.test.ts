import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { RaceSimulation } from '../src/engine/RaceSimulation';
import { RADIO_LINES, RadioKey, RadioState, radioCues, radioState, TeamRadio } from '../src/features/radio/TeamRadio';

const base: RadioState = {
  phase: 'racing', stage: null, qualiLap: 0, qualiDone: false, onPole: false, position: 8, penaltySec: 0, offences: 0, serving: false, lap: 2, totalLaps: 5, pitState: 'track', boxRequested: false, mustPit: false, tyresGone: false,
  owesStop: false, tyresLow: false, integrityPct: 100, metersToPit: 3000, offTrack: false, safetyCar: false, raining: false,
  tyreCall: null, tyreChosen: true, broken: [], replace: [],
};
const cues = (from: Partial<RadioState>, to: Partial<RadioState>) => radioCues({ ...base, ...from }, { ...base, ...from, ...to });

test('Radio tim: tiap pesan punya teks dan rekaman dalam dua bahasa', () => {
  for (const [key, line] of Object.entries(RADIO_LINES)) {
    for (const lang of ['en', 'id'] as const) {
      assert.ok(line[lang].length > 5);
      assert.ok(existsSync(`public/audio/radio/${lang}/${key}.mp3`), `${lang}/${key}`);
    }
  }
});

test('Radio tim: pesan mengikuti kejadian balapan', () => {
  assert.deepEqual(cues({ phase: 'formation', stage: 'quali' }, { stage: 'formation' }), ['formation']);
  assert.deepEqual(cues({ phase: 'formation', stage: 'formation' }, { stage: 'grid' }), ['grid']);
  assert.deepEqual(cues({ phase: 'countdown' }, { phase: 'racing' }), ['go']);
  assert.deepEqual(cues({}, { boxRequested: true }), ['box']);
  assert.deepEqual(cues({}, { boxRequested: true, owesStop: true }), ['owe_stop']);
  assert.deepEqual(cues({ boxRequested: true }, { boxRequested: false }), ['stay_out']);
  assert.deepEqual(cues({ boxRequested: true, metersToPit: 40 }, { metersToPit: 4900 }), ['missed_pit']);
  assert.deepEqual(cues({}, { mustPit: true, boxRequested: true, integrityPct: 25 }), ['damage']);
  assert.deepEqual(cues({}, { mustPit: true, boxRequested: true, tyresGone: true }), ['tyres_gone']);
  assert.deepEqual(cues({ boxRequested: true }, { pitState: 'pit_in', boxRequested: false }), ['pit_lane', 'car_ok'], 'mobil masih bagus');
  assert.deepEqual(cues({ boxRequested: true, integrityPct: 50 }, { pitState: 'pit_in', boxRequested: false }), ['pit_lane']);
  assert.deepEqual(cues({ pitState: 'pit_box' }, { pitState: 'pit_out' }), ['pit_go']);
  assert.deepEqual(cues({}, { integrityPct: 92 }), ['contact']);
  assert.deepEqual(cues({ lap: 4 }, { lap: 5 }), ['last_lap']);
  assert.deepEqual(cues({ lap: 5 }, { lap: 6, position: 1, phase: 'finished' }), ['win']);
  assert.deepEqual(cues({ lap: 5 }, { lap: 6, position: 3 }), ['podium']);
  assert.deepEqual(cues({ lap: 5 }, { lap: 6, position: 9 }), ['finish']);
  assert.deepEqual(cues({}, {}), []);
  assert.deepEqual(cues({}, { raining: true, tyreCall: 'I', boxRequested: true, tyreChosen: false }), ['rain_inter']);
  assert.deepEqual(cues({}, { raining: true, tyreCall: 'W', boxRequested: true, tyreChosen: false }), ['rain_wet']);
  assert.deepEqual(cues({}, { tyreCall: 'M', boxRequested: true, tyreChosen: false }), ['dry_slick']);
  assert.deepEqual(cues({ tyreCall: 'M', boxRequested: true, tyreChosen: false }, { tyreChosen: true }), ['tyre_ok']);
  assert.deepEqual(cues({ boxRequested: true, tyreChosen: false }, { pitState: 'pit_in', boxRequested: false }), ['tyre_pick', 'car_ok']);
  assert.deepEqual(cues({}, { broken: ['fix_front_wing'], replace: ['fix_front_wing'] }), ['fix_front_wing']);
  assert.deepEqual(cues({ boxRequested: true, replace: ['fix_floor'] }, { pitState: 'pit_in' }), ['pit_lane', 'fix_floor'], 'bukan "mobil masih bagus"');
  assert.deepEqual(cues({ pitState: 'pit_box', replace: ['fix_floor'] }, { pitState: 'pit_out', replace: [] }), ['parts_done']);
});

test('Radio tim: pesan kualifikasi', () => {
  const quali = { phase: 'formation', stage: 'quali' } as const;
  assert.deepEqual(cues({ phase: 'formation' }, { stage: 'quali' }), ['radio_check', 'quali_start']);
  assert.deepEqual(cues(quali, { qualiLap: 1 }), ['quali_push']);
  assert.deepEqual(cues({ ...quali, qualiLap: 1 }, { qualiLap: 2 }), [], 'hanya di lap berwaktu pertama');
  assert.deepEqual(cues({ ...quali, qualiLap: 1 }, { qualiDone: true }), ['quali_done']);
  assert.deepEqual(cues({ ...quali, qualiLap: 1, qualiDone: true }, { onPole: true }), ['quali_pole']);
  assert.deepEqual(cues({ ...quali, qualiLap: 1 }, { qualiDone: true, onPole: true }), ['quali_pole'], 'pemain finis paling akhir');
});

test('Radio tim: pembukaan kualifikasi tetap terdengar pada pembaruan pertama', () => {
  const quali = { phase: 'formation', stage: 'quali' } as const;
  const a = radio();
  a.run({ ...quali, pitState: 'pit_box' }, 10);
  assert.deepEqual(a.said, ['radio_check', 'quali_start']);
  const b = radio();
  b.run({ ...quali, qualiLap: 1 }, 10);
  assert.deepEqual(b.said, [], 'masuk di tengah kualifikasi');
});

test('Radio tim: penalti menabrak', () => {
  assert.deepEqual(cues({}, { offences: 1, integrityPct: 92 }), ['penalty_warning'], 'tidak ditambah komentar senggolan');
  assert.deepEqual(cues({ offences: 1 }, { offences: 2, penaltySec: 2 }), ['penalty']);
  assert.deepEqual(cues({ pitState: 'pit_in', penaltySec: 5 }, { pitState: 'pit_box', serving: true }), ['penalty_serve']);
  assert.deepEqual(cues({ lap: 5, penaltySec: 3 }, { lap: 6, position: 1 }), ['penalty_finish'], 'belum disebut menang');
  assert.deepEqual(cues({ lap: 6, penaltySec: 3, position: 2 }, { phase: 'finished' }), ['podium']);
  assert.deepEqual(cues({ lap: 5, penaltySec: 3 }, { lap: 6, penaltySec: 0, position: 2 }), ['penalty_finish', 'podium'], 'online');
});

function radio() {
  const said: RadioKey[] = [];
  let left = 0;
  const r = new TeamRadio((key) => { said.push(key); left = 3; }, () => left > 0);
  const run = (state: Partial<RadioState>, sec: number) => {
    for (let t = 0; t < sec; t += 0.1) {
      left -= 0.1;
      r.update({ ...base, ...state }, 1, 0.1);
    }
  };
  return { said, run };
}

test('Radio tim: tanpa suara pun tiap teks sempat dibaca', () => {
  const at: number[] = [];
  let now = 0;
  const r = new TeamRadio(() => at.push(now), () => false);
  const go = (state: Partial<RadioState>, sec: number) => {
    for (let t = 0; t < sec; t += 0.1, now += 0.1) r.update({ ...base, ...state }, 1, 0.1);
  };
  go({ boxRequested: true }, 1);
  go({ pitState: 'pit_in', tyreChosen: false, replace: ['fix_floor'] }, 6);
  assert.equal(at.length, 2);
  assert.ok(at[1] - at[0] >= 2.4, `${at}`);
});

test('Radio tim: pesan menjalani penalti tidak kalah antre', () => {
  const { said, run } = radio();
  run({ penaltySec: 3, boxRequested: true, tyreChosen: false }, 5);
  run({ penaltySec: 3, pitState: 'pit_in', tyreChosen: false, replace: ['fix_floor'] }, 0.5);
  run({ penaltySec: 3, pitState: 'pit_box', serving: true, replace: ['fix_floor'] }, 6);
  assert.deepEqual(said.slice(0, 2), ['tyre_pick', 'penalty_serve']);
});

test('Radio tim: posisi disebut setelah mantap, saling salip tidak dibacakan', () => {
  const { said, run } = radio();
  run({ position: 5 }, 10);
  for (let i = 0; i < 5; i++) {
    run({ position: 4 }, 1);
    run({ position: 5 }, 1);
  }
  assert.deepEqual(said, []);
  run({ position: 4 }, 12);
  run({ position: 1 }, 12);
  run({ position: 2 }, 12);
  assert.deepEqual(said, ['gained', 'p1', 'lost']);
});

test('Radio tim: tidak saling memotong, pesan penting didahulukan, pesan basi dibuang', () => {
  const { said, run } = radio();
  run({}, 6);
  run({ safetyCar: true }, 0.2);
  assert.deepEqual(said, ['safety_car']);
  // Saat radio masih berbunyi: ban menipis (biasa) lalu diminta masuk pit (penting)
  run({ safetyCar: true, tyresLow: true }, 1);
  assert.equal(said.length, 1);
  run({ safetyCar: true, tyresLow: true, boxRequested: true }, 12);
  assert.deepEqual(said, ['safety_car', 'box']);
});

test('Radio tim: keadaan dibaca dari simulasi', () => {
  const sim = new RaceSimulation();
  sim.startIntroCountdown(10, true, 3);
  const d = sim.drivers[0];
  assert.deepEqual([radioState(sim, d, false).stage, radioState(sim, d, false).phase], ['quali', 'formation']);
  sim.racePhase = 'racing';
  d.lap = sim.totalLaps - 1;
  assert.equal(radioState(sim, d, false).owesStop, true);
  d.pitStops = 1;
  assert.equal(radioState(sim, d, false).owesStop, false);
});

test('Radio tim: selama mobil diantar ke pit hanya pesan soal pit yang keluar', () => {
  const auto = { mustPit: true, boxRequested: true, integrityPct: 20 };
  const noise = { offTrack: true, safetyCar: true, raining: true, lap: 5, tyresLow: true };
  assert.deepEqual(cues(auto, noise), []);
  for (const pitState of ['pit_in', 'pit_box', 'pit_out'] as const) assert.deepEqual(cues({ pitState }, { ...noise, integrityPct: 90 }), []);
  assert.deepEqual(cues({ pitState: 'pit_box' }, { pitState: 'pit_out', raining: true }), ['pit_go']);

  // Posisi merosot sejak diantar ke pit sampai keluar: tidak dibahas, juga sesudah kembali ke trek
  const { said, run } = radio();
  run({ position: 5 }, 10);
  run({ ...auto, position: 9 }, 12);
  run({ pitState: 'pit_in', integrityPct: 20, position: 14 }, 10);
  run({ pitState: 'pit_box', integrityPct: 100, position: 17 }, 10);
  run({ pitState: 'pit_out', position: 18 }, 6);
  run({ position: 18 }, 12);
  assert.deepEqual(said, ['damage', 'pit_lane', 'pit_go']);
  run({ position: 19 }, 12);
  assert.equal(said.at(-1), 'lost', 'di trek komentar posisi kembali');
});

test('Radio tim: pesan yang masih antre dibuang saat mobil mulai diantar ke pit', () => {
  const { said, run } = radio();
  run({}, 6);
  run({ safetyCar: true }, 0.2);
  run({ safetyCar: true, raining: true }, 1);
  run({ safetyCar: true, raining: true, mustPit: true, boxRequested: true, tyresGone: true }, 15);
  assert.deepEqual(said, ['safety_car', 'tyres_gone']);
});
