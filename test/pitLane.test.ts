import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CIRCUITS, CircuitConfig } from '../src/engine/circuits';
import { PIT_QUEUE_M, pitCarPosition } from '../src/engine/PitBays';
import { DriverState, PIT_BOX_STOP_T, PitState, RaceSimulation } from '../src/engine/RaceSimulation';
import { buildTrackCurves } from '../src/engine/trackLayout';

const DT = 0.05;
const CAR_LEN = 5.2;
const CAR_WIDTH = 1.9;

/** Sim dengan geometri pit sirkuit asli, dipasang seperti SceneManager.applyTrackGeometryToSim. */
function circuitSim(data: CircuitConfig) {
  const { trackCurve, pitCurve, pitLayout } = buildTrackCurves(data);
  const crashed: number[] = [];
  const sim = new RaceSimulation(undefined, undefined, (id) => crashed.push(id));
  sim.racePhase = 'racing';
  sim.manualDriveEnabled = false;
  sim.setTotalLaps(30);
  sim.circuitLengthMeters = data.lengthMeters;
  sim.worldTrackLengthMeters = trackCurve.getLength() * 0.65;
  sim.trackHalfWidth = data.trackWidth / 2;

  const samples = trackCurve.getSpacedPoints(2000);
  const closestT = (p: THREE.Vector3) => {
    let best = 0;
    for (let i = 1; i < 2000; i++) {
      if (Math.hypot(samples[i].x - p.x, samples[i].z - p.z) < Math.hypot(samples[best].x - p.x, samples[best].z - p.z)) best = i;
    }
    return best / 2000;
  };
  sim.pitEntryT = closestT(pitCurve.getPointAt(0));
  const exit = pitCurve.getPointAt(1);
  sim.pitExitT = closestT(exit);
  const right = trackCurve.getTangentAt(sim.pitExitT).cross(new THREE.Vector3(0, 1, 0)).normalize();
  sim.pitExitLaneOffset = exit.clone().sub(trackCurve.getPointAt(sim.pitExitT)).dot(right);
  sim.pitLaneLengthMeters = pitCurve.getLength() * 0.65;
  sim.pitBoxTs = pitLayout.bays.map((b) => b.boxT);
  sim.pitQueueT = PIT_QUEUE_M / pitLayout.lengthM;

  /** Kotak mobil di dunia: pusat + arah hidung. */
  const pose = (d: DriverState) => {
    const at = (t: number) => pitCarPosition(pitCurve, pitLayout, d.teamIndex, t, new THREE.Vector3());
    const pos = at(d.pitT);
    const dir = at(d.pitT + 0.003).sub(at(d.pitT - 0.003)).setY(0).normalize();
    return { x: pos.x, z: pos.z, fx: dir.x, fz: dir.z };
  };
  /** Pasangan mobil di jalan pit yang kotaknya saling menembus (SAT). */
  const overlaps = (): string[] => {
    const cars = sim.drivers.filter((d) => d.pitState !== 'track').map((d) => ({ d, p: pose(d) }));
    const out: string[] = [];
    for (let i = 0; i < cars.length; i++) {
      for (let j = i + 1; j < cars.length; j++) {
        const a = cars[i].p;
        const b = cars[j].p;
        const separated = [a, b].some((c) =>
          [[c.fx, c.fz], [-c.fz, c.fx]].some(([ux, uz]) => {
            const reach = [a, b].reduce(
              (s, q) => s + (Math.abs(q.fx * ux + q.fz * uz) * CAR_LEN + Math.abs(q.fx * uz - q.fz * ux) * CAR_WIDTH) / 2,
              0
            );
            return Math.abs((b.x - a.x) * ux + (b.z - a.z) * uz) >= reach;
          })
        );
        if (!separated) out.push(`${cars[i].d.id}/${cars[j].d.id}`);
      }
    }
    return out;
  };
  return { sim, crashed, overlaps };
}

/** Taruh mobil `metersBefore` meter sebelum pintu masuk pit, minta box. */
function approach(sim: RaceSimulation, d: DriverState, metersBefore: number, lane = 0, kmh = 200): void {
  d.trackT = d.targetTrackT = (sim.pitEntryT - metersBefore / sim.worldTrackLengthMeters + 1) % 1;
  d.lap = 2;
  d.totalProgress = 1 + d.trackT;
  d.laneOffset = lane;
  d.speedKmh = kmh;
  d.boxRequested = true;
}

/** Jalankan sampai semua `cars` sudah masuk dan keluar pit; kembalikan lama simulasi & tahanan terlama di teluk. */
function runPit(c: ReturnType<typeof circuitSim>, cars: DriverState[], maxSec = 400) {
  const entered = new Set<number>();
  const bad = new Set<string>();
  let sec = 0;
  let hold = 0;
  while (sec < maxSec && !cars.every((d) => entered.has(d.id) && d.pitState === 'track')) {
    c.sim.step(DT);
    sec += DT;
    for (const d of cars) {
      if (d.pitState !== 'track') entered.add(d.id);
      if (d.pitState === 'pit_box') hold = Math.max(hold, -d.pitTimer);
    }
    for (const pair of c.overlaps()) bad.add(pair);
  }
  const stuck = cars.filter((d) => !entered.has(d.id) || d.pitState !== 'track').map((d) => `${d.code}:${d.pitState}@${d.pitT.toFixed(2)}`);
  return { sec, hold, bad: [...bad], stuck };
}

for (const data of Object.values(CIRCUITS)) {
  test(`${data.id}: 20 mobil masuk pit di lap yang sama tanpa saling menembus atau macet`, () => {
    const c = circuitSim(data);
    c.sim.drivers.forEach((d, i) => approach(c.sim, d, 60 + i * 9, i % 2 ? 2 : -2));
    const r = runPit(c, c.sim.drivers);
    console.log(`${data.id}: ${r.sec.toFixed(1)} s, tahan teluk ${r.hold.toFixed(1)} s, tembus ${r.bad.length}`);
    assert.deepEqual(r.stuck, []);
    assert.deepEqual(r.bad, []);
  });

  test(`${data.id}: rekan setim & rival masuk berdempetan`, () => {
    for (const teams of [[0, 0, 1, 1], [3, 2, 2, 3], [9, 0, 9, 0]]) {
      const c = circuitSim(data);
      const pool = [...c.sim.drivers];
      const cars = teams.map((t) => pool.splice(pool.findIndex((d) => d.teamIndex === t), 1)[0]);
      c.sim.drivers = cars;
      cars.forEach((d, i) => approach(c.sim, d, 80 + Math.floor(i / 2), i % 2 ? 2.5 : -2.5));
      const r = runPit(c, cars);
      assert.deepEqual(r.stuck, [], `tim ${teams}`);
      assert.deepEqual(r.bad, [], `tim ${teams}`);
    }
  });

  test(`${data.id}: keluar pit tidak menabrak mobil yang sedang lewat`, () => {
    const c = circuitSim(data);
    const exitedAt = new Map<number, number>();
    let exits = 0;
    let hits = 0;
    let wait = 0;
    let longest = 0;
    const waiting = new Map<number, number>();
    c.sim.drivers.forEach((d, i) => {
      if (i % 2) approach(c.sim, d, 60 + i * 30);
    });
    for (let sec = 0; sec < 600; sec += DT) {
      for (const d of c.sim.drivers) {
        // Mobil pit diservis terus-menerus; ban mobil lain dijaga supaya mereka tetap di trek
        d.tyreLife = 90;
        d.bodyDamage = 0;
        d.detachedWheel = 'none';
        if (d.id % 2 === 0 && d.pitState === 'track') d.boxRequested = true;
      }
      const before = c.sim.drivers.map((d) => d.pitState);
      c.crashed.length = 0;
      c.sim.step(DT);
      c.sim.drivers.forEach((d, i) => {
        if (before[i] === 'pit_out' && d.pitState === 'track') {
          exitedAt.set(d.id, sec);
          exits++;
        }
        wait = d.pitState === 'pit_out' && d.speedKmh < 1 ? (waiting.get(d.id) ?? 0) + DT : 0;
        waiting.set(d.id, wait);
        longest = Math.max(longest, wait);
      });
      hits += c.crashed.filter((id) => sec - (exitedAt.get(id) ?? -99) < 4).length;
    }
    console.log(`${data.id}: keluar pit ${exits}, tabrakan < 4 s ${hits}, berhenti terlama ${longest.toFixed(1)} s`);
    assert.ok(exits >= 20, `hanya ${exits} kali keluar`);
    assert.ok(longest < 30, `menunggu ${longest} s`);
    assert.equal(hits, 0);
  });

  test(`${data.id}: pemain mengerem di jalan pit, mobil di belakang berhenti lalu jalan lagi`, () => {
    const c = circuitSim(data);
    const [me, ...rest] = [c.sim.drivers[0], ...c.sim.drivers.slice(1, 6)];
    c.sim.drivers = [me, ...rest];
    c.sim.manualDriveEnabled = true;
    c.sim.manualDriverId = me.id;
    me.pitState = 'pit_out';
    me.pitT = 0.7;
    c.sim.setManualInput(me.id, 0, 0, 1);
    rest.forEach((d, i) => approach(c.sim, d, 40 + i * 15));
    for (let sec = 0; sec < 90; sec += DT) {
      c.sim.step(DT);
      assert.deepEqual(c.overlaps(), [], `detik ${sec.toFixed(1)}`);
    }
    assert.equal(me.pitState, 'pit_out');
    assert.ok(rest.every((d) => d.pitState !== 'track' && d.speedKmh < 1), rest.map((d) => `${d.pitState} ${d.speedKmh}`).join());
    c.sim.setManualInput(me.id, 0, 1, 0);
    const r = runPit(c, rest);
    assert.deepEqual(r.stuck, []);
    assert.deepEqual(r.bad, []);
  });
}

/** Pemain lain yang pit di perangkatnya sendiri: tidak tahu mobil lain, dan laporannya tiba terlambat `delaySec`. */
function remotePitStop(startSec: number, delaySec: number, lengthM: number) {
  const box = PIT_BOX_STOP_T;
  const laneSec = (lengthM * 0.65) / (80 / 3.6);
  return (now: number): { state: PitState; t: number; kmh: number } => {
    const sec = now - startSec - delaySec;
    if (sec < 0) return { state: 'track', t: 0, kmh: 80 };
    const inSec = box * laneSec;
    if (sec < inSec) return { state: 'pit_in', t: sec / laneSec, kmh: 80 };
    if (sec < inSec + 2.6) return { state: 'pit_box', t: box, kmh: 0 };
    const t = box + (sec - inSec - 2.6) / laneSec;
    return t < 1 ? { state: 'pit_out', t, kmh: 80 } : { state: 'track', t: 1, kmh: 80 };
  };
}

for (const data of Object.values(CIRCUITS)) {
  test(`${data.id}: online, mobil pemain lain tidak bertumpuk di pit walau laporannya bertabrakan & terlambat`, () => {
    const lengthM = buildTrackCurves(data).pitCurve.getLength();
    for (const starts of [[0, 0, 0], [0, 0.3, 0.5], [0, 3, 6], [2, 5.5, 5.7], [5, 1, 3], [8, 8.2, 4], [1.5, 1.2, 7]]) {
      const c = circuitSim(data);
      const peers = [0, 4, 9].map((team) => c.sim.drivers.find((d) => d.teamIndex === team)!);
      const local = c.sim.drivers.filter((d) => !peers.includes(d)).slice(0, 4);
      c.sim.drivers = [...peers, ...local];
      local.forEach((d, i) => approach(c.sim, d, 40 + i * 40));
      const feeds = peers.map((d, i) => {
        d.isRemotePeer = true;
        d.trackT = d.targetTrackT = c.sim.pitEntryT - 0.02 * (i + 1);
        return remotePitStop(starts[i] + 0.5, 0.2 + i * 0.15, lengthM);
      });
      const bad = new Set<string>();
      const seen = new Set<number>();
      for (let n = 0; n * DT < 90; n++) {
        if (n % 5 === 0) {
          peers.forEach((d, i) => {
            const r = feeds[i](n * DT);
            d.speedKmh = r.kmh;
            c.sim.syncPeerPit(d, r.state, r.t);
          });
        }
        c.sim.step(DT);
        peers.forEach((d) => d.pitState !== 'track' && seen.add(d.id));
        for (const pair of c.overlaps()) bad.add(pair);
      }
      assert.deepEqual([...bad], [], `mulai ${starts}`);
      assert.equal(seen.size, 3, 'semua pemain lain terlihat masuk pit');
      assert.ok(c.sim.drivers.every((d) => d.pitState === 'track'), `macet: ${c.sim.drivers.map((d) => d.pitState)}`);
    }
  });
}

/** Dua perangkat, masing-masing menyetir mobilnya sendiri dan melihat yang lain lewat laporan tiap 250 ms + tunda jaringan. */
/** `views[i]` = [tim sendiri, tim lawan] di layar perangkat i; bisa berbeda antar layar. */
function twoDevices(views: Array<[number, number]>, startGapSec: number) {
  const devices = views.map(([team, peerTeam], i) => {
    const { sim } = circuitSim(CIRCUITS.monza);
    const me = sim.drivers.find((d) => d.teamIndex === team)!;
    const peer = sim.drivers.find((d) => d.teamIndex === peerTeam && d !== me)!;
    sim.drivers = [me, peer];
    sim.manualDriveEnabled = true;
    sim.setManualInput(me.id, 0, 1, 0);
    peer.isRemotePeer = true;
    for (const d of [me, peer]) {
      d.pitState = 'pit_box';
      d.pitT = d.targetPitT = sim.pitBoxT(d);
      d.pitTimer = 1 + (d === me ? i : 1 - i) * startGapSec;
    }
    return { sim, me, peer, mail: [] as Array<{ at: number; state: PitState; t: number; kmh: number; trackT: number }>, outSec: Infinity };
  });
  for (let n = 0; n * DT < 40; n++) {
    const sec = n * DT;
    if (n % 5 === 0) {
      devices.forEach(({ sim, me }, i) => {
        devices[1 - i].mail.push({ at: sec + 0.3, state: me.pitState, t: sim.toSharedPitT(me), kmh: me.speedKmh, trackT: me.trackT });
      });
    }
    for (const dev of devices) {
      while (dev.mail[0]?.at <= sec) {
        const r = dev.mail.shift()!;
        dev.peer.speedKmh = r.kmh;
        dev.peer.targetTrackT = r.trackT;
        if (r.state === 'track' && dev.peer.pitState !== 'track') dev.peer.trackT = r.trackT;
        dev.sim.syncPeerPit(dev.peer, r.state, r.t);
      }
      dev.sim.step(DT);
      if (dev.me.pitState === 'track') dev.outSec = Math.min(dev.outSec, sec);
    }
  }
  return devices.map((d) => d.outSec);
}

test('Lampu keluar pit tetap merah untuk pemain lain yang sedang lewat, tidak untuk laporan basi', () => {
  const { sim } = circuitSim(CIRCUITS.monza);
  const [me, , other] = sim.drivers;
  const s = sim as unknown as { pitExitBlocked(d: typeof me): boolean; pitExitLaneOffset: number };
  Object.assign(me, { pitState: 'pit_out', pitT: 0.97, speedKmh: 0, pitHeldSec: 10 });
  Object.assign(other, { isRemotePeer: true, speedKmh: 250, laneOffset: s.pitExitLaneOffset });
  sim.drivers = [me, other];
  const blockedSomewhere = () => {
    for (let m = 0; m < 600; m += 10) {
      other.trackT = (sim.pitExitT - m / sim.circuitLengthMeters + 1) % 1;
      if (s.pitExitBlocked(me)) return true;
    }
    return false;
  };
  assert.equal(blockedSomewhere(), true);
  other.peerStale = true;
  assert.equal(blockedSomewhere(), false);
});

test('Dua pemain keluar dari teluk bersamaan: tidak ada yang tertahan di jalan pit kosong', () => {
  // Mobil sendirian di jalan pit sebagai pembanding: teluk paling awal, ~210 m sampai pintu keluar
  const alone = Math.min(...twoDevices([[0, 9], [9, 0]], 30));
  const same = ([[0, 1], [0, 4], [0, 9], [2, 2]] as Array<[number, number]>).map(([a, b]): Array<[number, number]> => [[a, b], [b, a]]);
  // Tiap layar menaruh pemain lain di teluk yang berbeda: keduanya melihat lawan di depannya
  const crossed: Array<[number, number]> = [[0, 1], [0, 1]];
  for (const teams of [...same, crossed]) {
    for (const gap of [0, 0.4, 1]) {
      const out = twoDevices(teams, gap);
      out.forEach((sec, i) => assert.ok(sec - i * gap - alone < 5, `tim ${teams.join(' | ')} selisih ${gap}: keluar ${out.map((s) => s.toFixed(1))} dtk, sendirian ${alone.toFixed(1)}`));
    }
  }
});
