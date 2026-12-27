import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RaceSimulation } from '../src/engine/RaceSimulation';
import { setLang } from '../src/core/i18n';
import { chipContent } from '../src/features/hud/RaceChip';

test('Chip status: tiap tahap punya teks utuh', () => {
  setLang('id');
  const sim = new RaceSimulation();
  sim.manualDriveEnabled = false;
  sim.startIntroCountdown(10, true, 3);
  const me = sim.drivers[0];
  const seen: string[] = [];
  const chip = () => {
    const { text, kind } = chipContent(sim, me, true);
    seen.push(text);
    return `${kind}:${text}`;
  };

  assert.equal(chip(), 'pit:PIT EXIT');
  me.pitState = 'track';
  assert.equal(chip(), 'formation:OUT LAP');
  me.totalProgress = 0;
  assert.equal(chip(), 'formation:QUALIFYING LAP 1/3');
  me.totalProgress = 2.4;
  assert.equal(chip(), 'formation:QUALIFYING LAP 3/3');
  me.totalProgress = 3.1;
  assert.equal(chip(), 'wait:MENUNGGU 19 PEMBALAP');
  sim.applyQuali(sim.drivers.map((d) => d.id * 1000));
  assert.equal(chip(), 'formation:KUALIFIKASI SELESAI');
  for (let t = 0; t < 3; t += 0.05) sim.step(0.05);
  assert.equal(chip(), 'formation:WARM-UP LAP');
  me.formationAt = 1;
  me.gridSlot = 4;
  assert.equal(chip(), 'formation:GRID P5');
  sim.onlineDriverId = me.id;
  assert.equal(chip(), 'formation:GRID');
  sim.onlineDriverId = null;

  sim.racePhase = 'countdown';
  sim.gridOrder = null;
  assert.equal(chip(), 'formation:GRID');
  sim.gridOrder = [2, me.id];
  assert.equal(chip(), 'formation:GRID P2');

  sim.racePhase = 'racing';
  assert.equal(chip(), 'race:RACE');
  sim.safetyCarActive = true;
  assert.equal(chip(), 'pit:SAFETY CAR');
  sim.safetyCarActive = false;

  me.pitState = 'pit_in';
  me.bodyDamage = 0.14;
  assert.equal(chip(), `ok:INTEGRITAS ${RaceSimulation.integrityPct(me)}%, MASIH AMAN`);
  me.parts = { frontWing: 0.9, floor: 0.5 };
  assert.equal(chip(), 'pit:GANTI 2 KOMPONEN');
  me.parts = undefined;
  setLang('en');
  assert.equal(chip(), `ok:INTEGRITY ${RaceSimulation.integrityPct(me)}%, STILL SAFE`);
  me.bodyDamage = 1;
  assert.equal(chip(), 'mustpit:AUTO PIT');
  me.pitState = 'pit_box';
  assert.equal(chip(), 'pit:PIT STOP');
  me.pitState = 'pit_out';
  assert.equal(chip(), 'pit:PIT EXIT');
  me.pitState = 'track';
  me.bodyDamage = 0;
  sim.racePhase = 'finished';
  assert.equal(chip(), 'wait:FINISH');

  assert.ok(seen.every((s) => !s.includes('...') && !s.includes('…')));
});
