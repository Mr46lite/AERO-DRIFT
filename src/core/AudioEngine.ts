import { clamp } from './SeededRandom';

const MAX_CONCURRENT_EXPLOSIONS = 3;
const MAX_CONCURRENT_WHOOSHES = 4;

/**
 * Multi-layer procedural Web Audio API synthesizer (zero external assets):
 * - Dual detuned turbine whine oscillators + low-end sub-rumble
 * - Pre-computed WaveShaperNode (oversample='none') crackling Afterburner roar w/ ~14 Hz flutter
 * - Stereo bandpass canopy wind rush & high-G / low-altitude airframe groan/buffet
 * - Tracked pendingTimers Set (self-deleting on fire, cleared on pause/hidden/dispose)
 * - Voice-capped explosions/whooshes with idempotent onended cleanup & node disconnection
 * - Persistent swarmArmedWanted hum state restored cleanly across pause/visibility cycles
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineOscA: OscillatorNode | null = null;
  private engineOscB: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private subFilter: BiquadFilterNode | null = null;
  private subGain: GainNode | null = null;
  private abFilter: BiquadFilterNode | null = null;
  private abShaper: WaveShaperNode | null = null;
  private abGain: GainNode | null = null;
  private abLfo: OscillatorNode | null = null;
  private abLfoGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private groanOsc: OscillatorNode | null = null;
  private groanGain: GainNode | null = null;
  private armedOsc: OscillatorNode | null = null;
  private armedGain: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;

  private enabled = false;
  private muted = false;
  private paused = false;
  private hidden = false;
  private wasSupersonic = false;
  private swarmArmedWanted = false;
  private lastMasterValue = 0.24;

  private readonly pendingTimers = new Set<ReturnType<typeof setTimeout>>();
  private activeExplosions = 0;
  private activeWhooshes = 0;

  private clearPendingTimers(): void {
    this.pendingTimers.forEach((id) => clearTimeout(id));
    this.pendingTimers.clear();
  }

  private scheduleTimer(fn: () => void, ms: number): void {
    const id = setTimeout(() => {
      this.pendingTimers.delete(id);
      if (this.isEffectivelyMuted() || !this.ctx || this.ctx.state !== 'running') return;
      fn();
    }, ms);
    this.pendingTimers.add(id);
  }

  isMuted(): boolean {
    return this.muted;
  }

  isRunning(): boolean {
    return Boolean(this.ctx && this.ctx.state === 'running');
  }

  isEffectivelyMuted(): boolean {
    return this.muted || this.paused || this.hidden;
  }

  getPendingTimerCount(): number {
    return this.pendingTimers.size;
  }

  getActiveExplosionCount(): number {
    return this.activeExplosions;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (!this.isEffectivelyMuted()) {
      this.unlock();
    }
    this.syncAudioState();
    return this.muted;
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused) this.clearPendingTimers();
    this.syncAudioState();
  }

  setHidden(hidden: boolean): void {
    if (this.hidden === hidden) return;
    this.hidden = hidden;
    if (hidden) this.clearPendingTimers();
    this.syncAudioState();
  }

  setSwarmArmedHum(active: boolean): void {
    this.swarmArmedWanted = active;
    this.syncArmedHumGain();
  }

  private syncArmedHumGain(): void {
    if (!this.ctx || !this.armedGain) return;
    const now = this.ctx.currentTime;
    const shouldSound = this.swarmArmedWanted && !this.isEffectivelyMuted() && this.ctx.state === 'running';
    this.safeRampParam(this.armedGain.gain, shouldSound ? 0.055 : 0, now, 0.04);
  }

  private buildCracklingCurve(samples = 256): Float32Array<ArrayBuffer> {
    const curve = new Float32Array(new ArrayBuffer(samples * 4));
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / (samples - 1) - 1;
      curve[i] = Math.tanh(x * 2.8) + 0.08 * Math.sin(x * Math.PI * 3);
    }
    return curve;
  }

  unlock(): void {
    if (this.isEffectivelyMuted()) return;
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      try {
        this.ctx = new AudioCtx();
      } catch {
        return;
      }

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.24;
      this.lastMasterValue = 0.24;
      this.masterGain.connect(this.ctx.destination);

      // Shared pink-tinted noise buffer for rumble, afterburner, canopy wind, and one-shots
      const bufSize = Math.max(1024, Math.floor(this.ctx.sampleRate * 2));
      const noiseBuf = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < bufSize; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.95 * b2 + white * 0.048;
        data[i] = clamp((b0 + b1 + b2 + white * 0.2) * 0.9, -1, 1);
      }
      this.noiseBuf = noiseBuf;

      // 1. Sub-rumble (40-90 Hz lowpass noise)
      const subSrc = this.ctx.createBufferSource();
      subSrc.buffer = noiseBuf;
      subSrc.loop = true;
      this.subFilter = this.ctx.createBiquadFilter();
      this.subFilter.type = 'lowpass';
      this.subFilter.frequency.value = 68;
      this.subGain = this.ctx.createGain();
      this.subGain.gain.value = 0.09;
      subSrc.connect(this.subFilter);
      this.subFilter.connect(this.subGain);
      this.subGain.connect(this.masterGain);
      subSrc.start();

      // 2. Crackling Afterburner roar (waveshaped pink noise + ~14 Hz LFO flutter)
      const abSrc = this.ctx.createBufferSource();
      abSrc.buffer = noiseBuf;
      abSrc.loop = true;
      this.abFilter = this.ctx.createBiquadFilter();
      this.abFilter.type = 'bandpass';
      this.abFilter.frequency.value = 340;
      this.abFilter.Q.value = 0.65;
      this.abGain = this.ctx.createGain();
      this.abGain.gain.value = 0.04;

      if (typeof this.ctx.createWaveShaper === 'function') {
        this.abShaper = this.ctx.createWaveShaper();
        this.abShaper.curve = this.buildCracklingCurve();
        this.abShaper.oversample = 'none';
        abSrc.connect(this.abFilter);
        this.abFilter.connect(this.abShaper);
        this.abShaper.connect(this.abGain);
      } else {
        abSrc.connect(this.abFilter);
        this.abFilter.connect(this.abGain);
      }
      this.abGain.connect(this.masterGain);
      abSrc.start();

      this.abLfo = this.ctx.createOscillator();
      this.abLfo.type = 'sine';
      this.abLfo.frequency.value = 14;
      this.abLfoGain = this.ctx.createGain();
      this.abLfoGain.gain.value = 0;
      this.abLfo.connect(this.abLfoGain);
      this.abLfoGain.connect(this.abGain.gain);
      this.abLfo.start();

      // 3. Canopy wind rush (bandpass noise scaled by airspeed + AoA)
      const windSrc = this.ctx.createBufferSource();
      windSrc.buffer = noiseBuf;
      windSrc.loop = true;
      this.windFilter = this.ctx.createBiquadFilter();
      this.windFilter.type = 'bandpass';
      this.windFilter.frequency.value = 540;
      this.windFilter.Q.value = 1.1;
      this.windGain = this.ctx.createGain();
      this.windGain.gain.value = 0.03;
      windSrc.connect(this.windFilter);
      this.windFilter.connect(this.windGain);
      this.windGain.connect(this.masterGain);
      windSrc.start();

      // 4. Dual detuned turbine whistle oscillators
      const oscFilter = this.ctx.createBiquadFilter();
      oscFilter.type = 'lowpass';
      oscFilter.frequency.value = 420;
      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.value = 0.032;

      this.engineOscA = this.ctx.createOscillator();
      this.engineOscA.type = 'sawtooth';
      this.engineOscA.frequency.value = 92;
      this.engineOscB = this.ctx.createOscillator();
      this.engineOscB.type = 'sawtooth';
      this.engineOscB.frequency.value = 93.4;

      this.engineOscA.connect(oscFilter);
      this.engineOscB.connect(oscFilter);
      oscFilter.connect(this.engineGain);
      this.engineGain.connect(this.masterGain);
      this.engineOscA.start();
      this.engineOscB.start();

      // 5. High-G / low-altitude airframe stress groan
      this.groanOsc = this.ctx.createOscillator();
      this.groanOsc.type = 'triangle';
      this.groanOsc.frequency.value = 64;
      this.groanGain = this.ctx.createGain();
      this.groanGain.gain.value = 0;
      this.groanOsc.connect(this.groanGain);
      this.groanGain.connect(this.masterGain);
      this.groanOsc.start();

      // 6. Persistent Swarm ARMED harmonic hum (controlled via swarmArmedWanted)
      this.armedOsc = this.ctx.createOscillator();
      this.armedOsc.type = 'sine';
      this.armedOsc.frequency.value = 440;
      this.armedGain = this.ctx.createGain();
      this.armedGain.gain.value = 0;
      this.armedOsc.connect(this.armedGain);
      this.armedGain.connect(this.masterGain);
      this.armedOsc.start();

      this.enabled = true;
    }

    this.syncAudioState();
  }

  private safeRampParam(param: AudioParam, target: number, now: number, timeConstant: number): void {
    const current = Number.isFinite(param.value) ? param.value : target;
    if (typeof param.cancelScheduledValues === 'function') {
      param.cancelScheduledValues(now);
    }
    if (typeof param.setValueAtTime === 'function') {
      param.setValueAtTime(current, now);
    }
    if (typeof param.setTargetAtTime === 'function') {
      param.setTargetAtTime(target, now, timeConstant);
    } else {
      param.value = target;
    }
  }

  private syncAudioState(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const shouldMute = this.isEffectivelyMuted();
    const target = shouldMute ? 0 : 0.24;

    const current = Number.isFinite(this.masterGain.gain.value)
      ? this.masterGain.gain.value
      : this.lastMasterValue;
    if (typeof this.masterGain.gain.cancelScheduledValues === 'function') {
      this.masterGain.gain.cancelScheduledValues(now);
    }
    if (typeof this.masterGain.gain.setValueAtTime === 'function') {
      this.masterGain.gain.setValueAtTime(current, now);
    }
    if (shouldMute) {
      if (typeof this.masterGain.gain.linearRampToValueAtTime === 'function') {
        this.masterGain.gain.linearRampToValueAtTime(0, now + 0.015);
      } else {
        this.masterGain.gain.value = 0;
      }
      this.lastMasterValue = 0;
      this.syncArmedHumGain();
      if (this.ctx.state === 'running' && typeof this.ctx.suspend === 'function') {
        try {
          const p = this.ctx.suspend();
          if (p && typeof p.catch === 'function') void p.catch(() => undefined);
        } catch {
          // Ignore suspend errors
        }
      }
    } else {
      if (this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
        try {
          const p = this.ctx.resume();
          if (p && typeof p.catch === 'function') void p.catch(() => undefined);
        } catch {
          // Ignore resume errors
        }
      }
      if (typeof this.masterGain.gain.setTargetAtTime === 'function') {
        this.masterGain.gain.setTargetAtTime(target, now, 0.04);
      } else {
        this.masterGain.gain.value = target;
      }
      this.lastMasterValue = target;
      this.syncArmedHumGain();
    }
  }

  updateJet(
    throttle: number,
    mach: number,
    boosting: boolean,
    gLoad = 1,
    aglM = 100,
    aoaRad = 0,
  ): void {
    if (!this.enabled || !this.ctx || this.isEffectivelyMuted() || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    // Dual detuned turbine whine
    if (this.engineOscA && this.engineOscB && this.engineGain) {
      const pitch = 78 + throttle * 115 + (boosting ? 48 : 0) + mach * 28;
      this.safeRampParam(this.engineOscA.frequency, pitch, now, 0.06);
      this.safeRampParam(this.engineOscB.frequency, pitch * 1.016, now, 0.06);
      this.safeRampParam(
        this.engineGain.gain,
        0.022 + throttle * 0.036 + (boosting ? 0.026 : 0),
        now,
        0.06,
      );
    }

    // Low-end sub-rumble
    if (this.subFilter && this.subGain) {
      this.safeRampParam(this.subFilter.frequency, 46 + throttle * 30 + (boosting ? 22 : 0), now, 0.08);
      this.safeRampParam(this.subGain.gain, 0.08 + throttle * 0.14 + (boosting ? 0.16 : 0), now, 0.07);
    }

    // Crackling Afterburner roar + flutter LFO
    if (this.abFilter && this.abGain && this.abLfoGain) {
      this.safeRampParam(this.abFilter.frequency, 240 + throttle * 560 + (boosting ? 920 : 0), now, 0.05);
      this.safeRampParam(this.abGain.gain, 0.04 + throttle * 0.11 + (boosting ? 0.24 : 0), now, 0.05);
      this.safeRampParam(this.abLfoGain.gain, boosting ? 0.055 : 0, now, 0.06);
    }

    // Canopy wind rush scaled by airspeed + AoA
    if (this.windFilter && this.windGain) {
      const aoaFactor = clamp(Math.abs(aoaRad) * 2.2, 0, 1);
      this.safeRampParam(this.windFilter.frequency, 420 + mach * 900 + aoaFactor * 480, now, 0.07);
      this.safeRampParam(this.windGain.gain, clamp(mach * 0.14 + aoaFactor * 0.08, 0, 0.24), now, 0.07);
    }

    // High-G / low-altitude terrain-skim airframe groan
    if (this.groanOsc && this.groanGain) {
      const gStress = clamp((gLoad - 2.6) / 2.2, 0, 1);
      const lowAltStress = aglM < 25 ? clamp((25 - aglM) / 25, 0, 1) * 0.7 : 0;
      const stress = Math.max(gStress, lowAltStress);
      this.safeRampParam(this.groanOsc.frequency, 58 + stress * 34, now, 0.06);
      this.safeRampParam(this.groanGain.gain, stress * 0.09, now, 0.06);
    }

    // Transonic boom cue when crossing Mach 1
    const isSupersonic = mach >= 0.99;
    if (isSupersonic && !this.wasSupersonic) {
      this.playTone(98, 28, 0.36, 'triangle', 0.44);
    }
    this.wasSupersonic = isSupersonic;
    this.syncArmedHumGain();
  }

  playCheckpoint(): void {
    if (this.isEffectivelyMuted()) return;
    this.playTone(523.25, 783.99, 0.18, 'sine', 0.22);
    this.scheduleTimer(() => {
      this.playTone(783.99, 1046.5, 0.22, 'sine', 0.16);
    }, 80);
  }

  playGateWhoosh(pan = 0): void {
    if (this.isEffectivelyMuted()) return;
    this.playWhoosh(pan, 0.28, 1600, 320, 0.24);
  }

  playFlybyWhoosh(pan = 0, closingSpeed = 200): void {
    if (this.isEffectivelyMuted()) return;
    const speedNorm = clamp(closingSpeed / 400, 0.4, 1.5);
    this.playWhoosh(pan, 0.32, 1200 * speedNorm, 240 * speedNorm, clamp(0.18 * speedNorm, 0.08, 0.28));
  }

  playSwarmReady(): void {
    if (this.isEffectivelyMuted() || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const carrier = this.ctx.createOscillator();
    const mod = this.ctx.createOscillator();
    const modGain = this.ctx.createGain();
    const g = this.ctx.createGain();

    carrier.type = 'sine';
    carrier.frequency.setValueAtTime(740, now);
    carrier.frequency.exponentialRampToValueAtTime(1180, now + 0.11);

    mod.type = 'sine';
    mod.frequency.setValueAtTime(185, now);
    modGain.gain.setValueAtTime(90, now);

    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

    mod.connect(modGain);
    modGain.connect(carrier.frequency);
    carrier.connect(g);
    g.connect(this.masterGain);

    carrier.onended = () => {
      this.safeDisconnect(carrier, mod, modGain, g);
    };

    try {
      mod.start(now);
      carrier.start(now);
      mod.stop(now + 0.16);
      carrier.stop(now + 0.16);
    } catch {
      this.safeDisconnect(carrier, mod, modGain, g);
    }
  }

  playSwarmArmed(): void {
    if (this.isEffectivelyMuted()) return;
    this.playTone(880, 1175, 0.09, 'square', 0.09);
  }

  playSwarmBlocked(): void {
    if (this.isEffectivelyMuted()) return;
    this.playTone(170, 125, 0.09, 'sawtooth', 0.12);
    this.scheduleTimer(() => {
      this.playTone(155, 110, 0.11, 'sawtooth', 0.12);
    }, 115);
  }

  playMissileLaunch(count = 1): void {
    if (this.isEffectivelyMuted()) return;
    const clamped = Math.max(1, Math.min(6, Math.round(count)));
    const fireSnap = () => {
      this.playNoiseBurst(0.24, 1300, 0.28, 'bandpass');
      this.playTone(340, 88, 0.19, 'sawtooth', 0.12);
    };
    fireSnap();
    for (let i = 1; i < clamped; i++) {
      this.scheduleTimer(fireSnap, i * 65);
    }
  }

  playExplosion(): void {
    if (this.isEffectivelyMuted() || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    if (this.activeExplosions >= MAX_CONCURRENT_EXPLOSIONS) return;
    this.activeExplosions++;

    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      if (this.activeExplosions > 0) this.activeExplosions--;
    };

    const now = this.ctx.currentTime;
    const dur = 0.48;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.exponentialRampToValueAtTime(24, now + dur);
    g.gain.setValueAtTime(0.36, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.onended = () => {
      release();
      this.safeDisconnect(osc, g);
    };

    try {
      osc.start(now);
      osc.stop(now + dur + 0.04);
      this.playNoiseBurst(0.45, 380, 0.36, 'lowpass');
    } catch {
      release();
      this.safeDisconnect(osc, g);
    }
  }

  private playWhoosh(
    pan: number,
    duration: number,
    freqStart: number,
    freqEnd: number,
    gainVal: number,
  ): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuf || this.ctx.state !== 'running') return;
    if (this.activeWhooshes >= MAX_CONCURRENT_WHOOSHES) return;
    this.activeWhooshes++;

    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      if (this.activeWhooshes > 0) this.activeWhooshes--;
    };

    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(Math.max(80, freqStart), now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(60, freqEnd), now + duration);
    filter.Q.value = 1.4;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(gainVal, now + duration * 0.25);
    g.gain.exponentialRampToValueAtTime(0.001, now + duration);

    const panner =
      typeof this.ctx.createStereoPanner === 'function' ? this.ctx.createStereoPanner() : null;
    if (panner) {
      panner.pan.value = clamp(pan, -1, 1);
      src.connect(filter);
      filter.connect(g);
      g.connect(panner);
      panner.connect(this.masterGain);
    } else {
      src.connect(filter);
      filter.connect(g);
      g.connect(this.masterGain);
    }

    src.onended = () => {
      release();
      this.safeDisconnect(src, filter, g, panner);
    };

    try {
      src.start(now);
      src.stop(now + duration + 0.04);
    } catch {
      release();
      this.safeDisconnect(src, filter, g, panner);
    }
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType,
    gainVal: number,
  ): void {
    if (!this.ctx || !this.masterGain || this.isEffectivelyMuted() || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
    g.gain.setValueAtTime(gainVal, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.onended = () => {
      this.safeDisconnect(osc, g);
    };
    try {
      osc.start(now);
      osc.stop(now + duration + 0.04);
    } catch {
      this.safeDisconnect(osc, g);
    }
  }

  private playNoiseBurst(
    duration: number,
    cutoff: number,
    gainVal: number,
    filterType: BiquadFilterType = 'lowpass',
  ): void {
    if (!this.ctx || !this.masterGain || this.isEffectivelyMuted() || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const len = Math.max(64, Math.floor(this.ctx.sampleRate * duration));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = cutoff;
    const g = this.ctx.createGain();
    g.gain.value = gainVal;
    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    src.onended = () => {
      this.safeDisconnect(src, filter, g);
    };
    try {
      src.start(now);
      src.stop(now + duration + 0.04);
    } catch {
      this.safeDisconnect(src, filter, g);
    }
  }

  private safeDisconnect(...nodes: Array<AudioNode | null | undefined>): void {
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n && typeof n.disconnect === 'function') {
        try {
          n.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      }
    }
  }

  dispose(): void {
    this.clearPendingTimers();
    this.activeExplosions = 0;
    this.activeWhooshes = 0;
    this.swarmArmedWanted = false;
    if (this.ctx) {
      if (typeof this.ctx.close === 'function') {
        try {
          const p = this.ctx.close();
          if (p && typeof p.catch === 'function') void p.catch(() => undefined);
        } catch {
          // Ignore close errors
        }
      }
      this.ctx = null;
    }
    this.masterGain = null;
    this.engineOscA = null;
    this.engineOscB = null;
    this.engineGain = null;
    this.subFilter = null;
    this.subGain = null;
    this.abFilter = null;
    this.abShaper = null;
    this.abGain = null;
    this.abLfo = null;
    this.abLfoGain = null;
    this.windFilter = null;
    this.windGain = null;
    this.groanOsc = null;
    this.groanGain = null;
    this.armedOsc = null;
    this.armedGain = null;
    this.noiseBuf = null;
    this.enabled = false;
  }
}
