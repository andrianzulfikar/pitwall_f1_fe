import { logger } from './logger';

export type SfxName =
  | 'start_beep'
  | 'lights_out'
  | 'crash_impact'
  | 'pit_stop'
  | 'checkered_flag'
  | 'gear_shift'
  | 'brake_screech'
  | 'kerb_rumble'
  | 'brake_loop'
  | 'tyre_squeal'
  | 'ers_boost';

const AUDIO_FILES: Record<SfxName | 'rain_ambience' | 'engine_real', string> = {
  engine_real: '/audio/engine_real.mp3',
  rain_ambience: '/audio/rain_ambience.mp3',
  start_beep: '/audio/start_beep.mp3',
  lights_out: '/audio/lights_out.mp3',
  crash_impact: '/audio/crash_impact.mp3',
  pit_stop: '/audio/pit_stop.mp3',
  checkered_flag: '/audio/checkered_flag.mp3',
  gear_shift: '/audio/gear_shift.mp3',
  brake_screech: '/audio/brake_screech.mp3',
  kerb_rumble: '/audio/kerb_rumble.mp3',
  brake_loop: '/audio/brake_loop.mp3',
  tyre_squeal: '/audio/tyre_squeal.mp3',
  ers_boost: '/audio/ers_boost.mp3',
};

/** Suara balapan diredam ke porsi ini selama radio tim berbicara; volume radionya sendiri. */
const DUCKED_GAIN = 0.22;
const RADIO_GAIN = 1.1;

const GEAR_SPEED_BOUNDS = [0, 72, 118, 162, 202, 240, 274, 304, 360];

function makeSoftClipCurve(amount = 2.4): Float32Array<ArrayBuffer> {
  const n = 256;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = Math.tanh(x * amount);
  }
  return curve;
}

/**
 * Mengelola audio F1: mesin V6 Turbo-Hybrid prosedural via Web Audio API (tanpa putus/klik)
 * dipadukan dengan efek SFX statis ElevenLabs (start, rem, ERS, pit, hujan).
 */
export class AudioManager {
  private ctx: AudioContext | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private oscMain: OscillatorNode | null = null;
  private oscSub: OscillatorNode | null = null;
  private oscHarm: OscillatorNode | null = null;
  private oscTurbo: OscillatorNode | null = null;
  private turboGain: GainNode | null = null;
  private engineLowpass: BiquadFilterNode | null = null;
  private enginePeak: BiquadFilterNode | null = null;
  private engineMasterGain: GainNode | null = null;
  private realEngineSource: AudioBufferSourceNode | null = null;
  private realEngineGain: GainNode | null = null;
  private rainSource: AudioBufferSourceNode | null = null;
  private rainGain: GainNode | null = null;
  private brakeLoop: { source: AudioBufferSourceNode; gain: GainNode } | null = null;
  private squealLoop: { source: AudioBufferSourceNode; gain: GainNode } | null = null;
  private kerbLoop: { source: AudioBufferSourceNode; gain: GainNode } | null = null;
  private lastGear = 0;
  private lastSpeedKmh = 0;
  private smoothedRpm = 6200;
  private shiftCutUntil = 0;
  private blipUntil = 0;
  private lastShiftTime = 0;
  private isLoaded = false;
  public enabled = true;

  private silentUnlocked = false;

  /** Semua suara balapan lewat sini supaya bisa diredam bersama; radio tim tidak. */
  private raceGain: GainNode | null = null;
  private readonly radioBuffers = new Map<string, Promise<AudioBuffer | null>>();
  private radioSource: AudioBufferSourceNode | null = null;
  private radioLoading = false;

  /** Pesan radio masih dimuat atau terdengar. */
  public get radioBusy(): boolean {
    return this.radioLoading || this.radioSource !== null;
  }

  private raceBus(): GainNode {
    if (!this.raceGain) {
      this.raceGain = this.ctx!.createGain();
      this.raceGain.connect(this.ctx!.destination);
    }
    return this.raceGain;
  }

  private duckRace(on: boolean): void {
    if (this.ctx) this.raceBus().gain.setTargetAtTime(on ? DUCKED_GAIN : 1, this.ctx.currentTime, on ? 0.06 : 0.25);
  }

  private loadRadio(url: string): Promise<AudioBuffer | null> {
    let pending = this.radioBuffers.get(url);
    if (!pending) {
      pending = fetch(url)
        .then(async (res) => (res.ok ? this.ctx!.decodeAudioData(await res.arrayBuffer()) : null))
        .catch((err) => {
          logger.warn('Failed to load team radio', { url, err: String(err) });
          // Dicoba lagi saat pesan ini dipakai berikutnya
          this.radioBuffers.delete(url);
          return null;
        });
      this.radioBuffers.set(url, pending);
    }
    return pending;
  }

  /** Putar rekaman radio tim dan kecilkan suara balapan selama itu. `onStart` dipanggil saat benar-benar mulai. */
  public playRadio(url: string, onStart?: () => void): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') {
      // Suara mati: teksnya tetap tampil
      onStart?.();
      return;
    }
    this.radioLoading = true;
    void this.loadRadio(url).then((buf) => {
      this.radioLoading = false;
      onStart?.();
      if (!buf || !this.ctx || !this.enabled) return;
      this.radioSource?.stop();
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const gain = this.ctx.createGain();
      gain.gain.value = RADIO_GAIN;
      src.connect(gain).connect(this.ctx.destination);
      src.onended = () => {
        // Pesan baru mungkin sudah mulai: peredaman tetap miliknya
        if (this.radioSource !== src) return;
        this.radioSource = null;
        this.duckRace(false);
      };
      this.radioSource = src;
      this.duckRace(true);
      src.start();
    });
  }

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      void this.preloadAll();
    }
    if (this.ctx.state !== 'running') {
      void this.ctx.resume();
    }
    if (!this.silentUnlocked) {
      try {
        const buffer = this.ctx.createBuffer(1, 1, 22050);
        const source = this.ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(this.ctx.destination);
        source.start(0);
        this.silentUnlocked = true;
      } catch {
        // Ignore if mobile browser blocks before next gesture
      }
    }
  }

  private async preloadAll(): Promise<void> {
    if (this.isLoaded || !this.ctx) return;
    this.isLoaded = true;
    await Promise.all(
      Object.entries(AUDIO_FILES).map(async ([key, url]) => {
        try {
          const res = await fetch(url);
          if (!res.ok) return;
          const arr = await res.arrayBuffer();
          const buf = await this.ctx!.decodeAudioData(arr);
          this.buffers.set(key, buf);
        } catch (err) {
          logger.warn('Failed to decode audio', { key, err: String(err) });
        }
      })
    );
  }

  public setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) this.radioSource?.stop();
    if (!on && this.ctx) {
      const now = this.ctx.currentTime;
      this.engineMasterGain?.gain.setTargetAtTime(0, now, 0.05);
      this.realEngineGain?.gain.setTargetAtTime(0, now, 0.05);
      this.rainGain?.gain.setTargetAtTime(0, now, 0.05);
      this.brakeLoop?.gain.gain.setTargetAtTime(0, now, 0.05);
      this.squealLoop?.gain.gain.setTargetAtTime(0, now, 0.05);
      this.kerbLoop?.gain.gain.setTargetAtTime(0, now, 0.05);
    }
  }

  public playSfx(name: SfxName, volume = 0.55): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const buf = this.buffers.get(name);
    if (!buf) return;

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const gain = this.ctx.createGain();
    gain.gain.value = volume;
    src.connect(gain).connect(this.raceBus());
    src.start();
  }

  private createLoopNode(key: SfxName | 'rain_ambience'): {
    source: AudioBufferSourceNode;
    gain: GainNode;
  } | null {
    if (!this.ctx) return null;
    const buf = this.buffers.get(key);
    if (!buf) return null;
    const source = this.ctx.createBufferSource();
    source.buffer = buf;
    source.loop = true;
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    source.connect(gain).connect(this.raceBus());
    source.start();
    return { source, gain };
  }

  private initEngineSynth(): void {
    if (!this.ctx || this.engineMasterGain) return;
    const ctx = this.ctx;

    const shaper = ctx.createWaveShaper();
    shaper.curve = makeSoftClipCurve(2.2);
    shaper.oversample = '2x';

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 1400;
    lowpass.Q.value = 0.9;

    const peak = ctx.createBiquadFilter();
    peak.type = 'peaking';
    peak.frequency.value = 780;
    peak.Q.value = 2.2;
    peak.gain.value = 5;

    const master = ctx.createGain();
    master.gain.value = 0;

    shaper.connect(lowpass).connect(peak).connect(master).connect(this.raceBus());

    const oscMain = ctx.createOscillator();
    oscMain.type = 'sawtooth';
    const gMain = ctx.createGain();
    gMain.gain.value = 0.42;
    oscMain.connect(gMain).connect(shaper);

    const oscSub = ctx.createOscillator();
    oscSub.type = 'triangle';
    const gSub = ctx.createGain();
    gSub.gain.value = 0.35;
    oscSub.connect(gSub).connect(shaper);

    const oscHarm = ctx.createOscillator();
    oscHarm.type = 'sawtooth';
    const gHarm = ctx.createGain();
    gHarm.gain.value = 0.22;
    oscHarm.connect(gHarm).connect(shaper);

    const oscTurbo = ctx.createOscillator();
    oscTurbo.type = 'sine';
    const gTurbo = ctx.createGain();
    gTurbo.gain.value = 0.03;
    oscTurbo.connect(gTurbo).connect(master);

    oscMain.start();
    oscSub.start();
    oscHarm.start();
    oscTurbo.start();

    this.oscMain = oscMain;
    this.oscSub = oscSub;
    this.oscHarm = oscHarm;
    this.oscTurbo = oscTurbo;
    this.turboGain = gTurbo;
    this.engineLowpass = lowpass;
    this.enginePeak = peak;
    this.engineMasterGain = master;
  }

  /** `forcedRpm` = putaran mesin dari fisika (mobil manual); tanpa itu rpm ditaksir dari kecepatan. */
  public updateEngine(speedKmh: number, isRacing: boolean, forcedGear?: number, forcedRpm?: number): number {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running' || !isRacing || speedKmh <= 2) {
      if (this.ctx) {
        const now = this.ctx.currentTime;
        this.engineMasterGain?.gain.setTargetAtTime(0, now, 0.08);
        this.realEngineGain?.gain.setTargetAtTime(0, now, 0.08);
      }
      this.lastGear = 0;
      this.lastSpeedKmh = speedKmh;
      return forcedGear ? Math.max(1, Math.min(8, forcedGear)) : 1;
    }

    this.initEngineSynth();
    if (!this.oscMain || !this.oscSub || !this.oscHarm || !this.oscTurbo || !this.engineMasterGain || !this.engineLowpass || !this.enginePeak || !this.turboGain) {
      return forcedGear ? Math.max(1, Math.min(8, forcedGear)) : 1;
    }

    const now = this.ctx.currentTime;
    let gear = 8;
    if (forcedGear !== undefined && forcedGear >= 1 && forcedGear <= 8) {
      gear = Math.round(forcedGear);
    } else {
      for (let g = 1; g <= 8; g++) {
        if (speedKmh < GEAR_SPEED_BOUNDS[g]) {
          gear = g;
          break;
        }
      }
      // Hysteresis & jeda minimum 0.38s agar perpindahan gigi auto tidak terlalu cepat/bolak-balik
      if (this.lastGear > 0 && gear !== this.lastGear) {
        if (now - this.lastShiftTime < 0.38) {
          gear = this.lastGear;
        } else if (gear > this.lastGear && speedKmh < GEAR_SPEED_BOUNDS[this.lastGear] + 6) {
          gear = this.lastGear;
        } else if (gear < this.lastGear && speedKmh > GEAR_SPEED_BOUNDS[this.lastGear - 1] - 6) {
          gear = this.lastGear;
        }
      }
    }

    if (this.lastGear > 0 && gear !== this.lastGear) {
      this.lastShiftTime = now;
      if (gear > this.lastGear) {
        this.shiftCutUntil = now + 0.055;
        this.playSfx('gear_shift', 0.22);
      } else {
        this.blipUntil = now + 0.07;
      }
    }
    this.lastGear = gear;

    const minV = GEAR_SPEED_BOUNDS[gear - 1];
    const maxV = GEAR_SPEED_BOUNDS[gear];
    // Rentang fisika 4.500..15.000 rpm dipetakan ke rentang suara yang sama
    const ratio = forcedRpm !== undefined ? (forcedRpm - 9000) / 6000 : (speedKmh - minV) / Math.max(1, maxV - minV);
    const rpmRatio = Math.min(1, Math.max(0.05, ratio));
    const targetRpm = 6200 + rpmRatio * 6400 + (now < this.blipUntil ? 1100 : 0);
    this.smoothedRpm += (targetRpm - this.smoothedRpm) * 0.28;

    const dv = speedKmh - this.lastSpeedKmh;
    this.lastSpeedKmh = speedKmh;
    const load = dv >= -0.05 ? Math.min(1, 0.55 + Math.max(0, dv) * 0.45) : 0.28;

    const fundamental = (this.smoothedRpm / 60) * 3;
    this.oscMain.frequency.setTargetAtTime(fundamental, now, 0.025);
    this.oscSub.frequency.setTargetAtTime(fundamental * 0.5, now, 0.025);
    this.oscHarm.frequency.setTargetAtTime(fundamental * 1.5, now, 0.025);

    const turboFreq = 900 + ((this.smoothedRpm - 6200) / 6400) * 1700;
    this.oscTurbo.frequency.setTargetAtTime(turboFreq, now, 0.04);
    this.turboGain.gain.setTargetAtTime(0.015 + load * 0.045, now, 0.04);

    const cutoff = 650 + ((this.smoothedRpm - 6200) / 6400) * 2600 + load * 950;
    this.engineLowpass.frequency.setTargetAtTime(cutoff, now, 0.03);
    this.enginePeak.frequency.setTargetAtTime(550 + ((this.smoothedRpm - 6200) / 6400) * 850, now, 0.04);

    const isCut = now < this.shiftCutUntil;
    const synthGain = isCut ? 0.025 : 0.055 + load * 0.04;
    this.engineMasterGain.gain.setTargetAtTime(synthGain, now, isCut ? 0.008 : 0.04);

    // Layer rekaman asli ElevenLabs F1 V6 onboard (trimmed loop) mengikuti RPM
    if (!this.realEngineSource || !this.realEngineGain) {
      const realBuf = this.buffers.get('engine_real');
      if (realBuf) {
        const src = this.ctx.createBufferSource();
        src.buffer = realBuf;
        src.loop = true;
        if (realBuf.duration > 1.0) {
          src.loopStart = 0.25;
          src.loopEnd = realBuf.duration - 0.25;
        }
        const gain = this.ctx.createGain();
        gain.gain.value = 0;
        src.connect(gain).connect(this.raceBus());
        src.start(0, 0.25);
        this.realEngineSource = src;
        this.realEngineGain = gain;
      }
    }
    if (this.realEngineSource && this.realEngineGain) {
      const rpmNorm = (this.smoothedRpm - 6200) / 6400;
      const realRate = 0.68 + rpmNorm * 0.72;
      const realGain = isCut ? 0.03 : 0.18 * (0.4 + load * 0.6);
      this.realEngineSource.playbackRate.setTargetAtTime(realRate, now, 0.04);
      this.realEngineGain.gain.setTargetAtTime(realGain, now, isCut ? 0.008 : 0.05);
    }
    return gear;
  }

  /**
   * Suara ban kontinu: decit rem (sebanding tekanan rem × kecepatan), decit ban di batas grip,
   * dan getar kerb (frekuensi mengikuti kecepatan melewati strip merah-putih).
   */
  public updateTyres(brake: number, speedKmh: number, gripUsage: number, onKerb: boolean, active: boolean): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const on = this.enabled && active && this.ctx.state === 'running';
    if (on && !this.brakeLoop) this.brakeLoop = this.createLoopNode('brake_loop');
    if (on && !this.squealLoop) this.squealLoop = this.createLoopNode('tyre_squeal');
    if (on && !this.kerbLoop) this.kerbLoop = this.createLoopNode('kerb_rumble');
    const speedK = Math.min(1, Math.max(0, (speedKmh - 40) / 200));
    const brakeVol = on && brake > 0.3 && speedKmh > 15 ? Math.min(0.55, brake * (0.25 + speedK * 0.3)) : 0;
    const squealVol = on && speedKmh > 30 ? Math.min(0.3, Math.max(0, gripUsage - 0.85) * 1.2) : 0;
    const kerbVol = on && onKerb && speedKmh > 15 ? 0.2 + speedK * 0.25 : 0;
    this.brakeLoop?.gain.gain.setTargetAtTime(brakeVol, now, brakeVol > 0 ? 0.05 : 0.12);
    this.squealLoop?.gain.gain.setTargetAtTime(squealVol, now, 0.08);
    this.kerbLoop?.gain.gain.setTargetAtTime(kerbVol, now, 0.04);
    // Ritme getar kerb mengikuti kecepatan (sampel direkam ~200 km/h)
    this.kerbLoop?.source.playbackRate.setTargetAtTime(Math.min(1.4, Math.max(0.6, speedKmh / 200)), now, 0.1);
  }

  public updateRain(isRaining: boolean): void {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running' || !isRaining) {
      if (this.rainGain && this.ctx) {
        this.rainGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.2);
      }
      return;
    }

    if (!this.rainSource || !this.rainGain) {
      const node = this.createLoopNode('rain_ambience');
      if (!node) return;
      this.rainSource = node.source;
      this.rainGain = node.gain;
    }
    this.rainGain.gain.setTargetAtTime(0.18, this.ctx.currentTime, 0.3);
  }

  public dispose(): void {
    try {
      this.oscMain?.stop();
      this.oscSub?.stop();
      this.oscHarm?.stop();
      this.oscTurbo?.stop();
      this.realEngineSource?.stop();
      this.rainSource?.stop();
      void this.ctx?.close();
    } catch {
      // Abaikan jika AudioContext sudah tertutup
    }
  }
}
