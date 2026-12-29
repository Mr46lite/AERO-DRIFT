import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioEngine } from '../src/core/AudioEngine';

function createMockAudioContext() {
  const makeParam = (initial = 0) => ({
    value: initial,
    cancelScheduledValues: vi.fn(),
    setValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
  });

  const gains: Array<{ gain: ReturnType<typeof makeParam>; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }> = [];
  const oscs: Array<{
    type: string;
    frequency: ReturnType<typeof makeParam>;
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    onended: (() => void) | null;
  }> = [];
  const shapers: Array<{ curve: unknown; oversample: string; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }> = [];
  const panners: Array<{ pan: ReturnType<typeof makeParam>; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }> = [];
  const sources: Array<{
    buffer: unknown;
    loop: boolean;
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    onended: (() => void) | null;
  }> = [];

  const ctx = {
    state: 'running' as AudioContextState,
    currentTime: 1.5,
    sampleRate: 44100,
    destination: {},
    createGain: vi.fn(() => {
      const g = { gain: makeParam(0.24), connect: vi.fn(), disconnect: vi.fn() };
      gains.push(g);
      return g;
    }),
    createBuffer: vi.fn((_ch: number, len: number) => ({
      getChannelData: () => new Float32Array(len),
    })),
    createBufferSource: vi.fn(() => {
      const s = {
        buffer: null,
        loop: false,
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
        onended: null,
      };
      sources.push(s);
      return s;
    }),
    createBiquadFilter: vi.fn(() => ({
      type: 'lowpass',
      frequency: makeParam(300),
      Q: makeParam(1),
      connect: vi.fn(),
      disconnect: vi.fn(),
    })),
    createOscillator: vi.fn(() => {
      const o = {
        type: 'sawtooth',
        frequency: makeParam(92),
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
        onended: null,
      };
      oscs.push(o);
      return o;
    }),
    createWaveShaper: vi.fn(() => {
      const ws = { curve: null, oversample: '4x', connect: vi.fn(), disconnect: vi.fn() };
      shapers.push(ws);
      return ws;
    }),
    createStereoPanner: vi.fn(() => {
      const p = { pan: makeParam(0), connect: vi.fn(), disconnect: vi.fn() };
      panners.push(p);
      return p;
    }),
    suspend: vi.fn(async () => {
      ctx.state = 'suspended';
    }),
    resume: vi.fn(async () => {
      ctx.state = 'running';
    }),
    close: vi.fn(async () => {
      ctx.state = 'closed';
    }),
  };

  return { ctx, gains, oscs, shapers, panners, sources };
}

describe('AudioEngine v6 multi-layer synth, hygiene & voice capping', () => {
  const origAudioCtx = (window as unknown as { AudioContext?: unknown }).AudioContext;

  afterEach(() => {
    vi.useRealTimers();
    (window as unknown as { AudioContext?: unknown }).AudioContext = origAudioCtx;
  });

  it('mutes to 0%, builds WaveShaper oversample=none once, suspends/resumes safely, and restores armed hum', () => {
    const { ctx, gains, shapers } = createMockAudioContext();
    (window as unknown as { AudioContext?: unknown }).AudioContext = vi.fn(() => ctx);

    const audio = new AudioEngine();
    audio.unlock();
    expect(gains.length).toBeGreaterThan(0);
    expect(shapers).toHaveLength(1);
    expect(shapers[0].oversample).toBe('none');
    expect(shapers[0].curve).toBeInstanceOf(Float32Array);

    const masterGain = gains[0].gain;
    const armedGain = gains[gains.length - 1].gain;

    // Arm hum turns ON while active
    audio.setSwarmArmedHum(true);
    expect(armedGain.setTargetAtTime).toHaveBeenLastCalledWith(0.055, expect.any(Number), expect.any(Number));

    // Pause -> 0% mute + suspend + armed hum drops to 0
    audio.setPaused(true);
    expect(audio.isEffectivelyMuted()).toBe(true);
    expect(masterGain.cancelScheduledValues).toHaveBeenCalled();
    expect(masterGain.linearRampToValueAtTime).toHaveBeenCalledWith(0, expect.any(Number));
    expect(armedGain.setTargetAtTime).toHaveBeenLastCalledWith(0, expect.any(Number), expect.any(Number));
    expect(ctx.suspend).toHaveBeenCalled();

    // Short-circuit one-shots while muted (zero node allocations, zero timers)
    const preOscCount = ctx.createOscillator.mock.calls.length;
    audio.playExplosion();
    audio.playGateWhoosh(0.5);
    audio.playSwarmReady();
    audio.playSwarmBlocked();
    audio.playMissileLaunch(4);
    expect(ctx.createOscillator.mock.calls.length).toBe(preOscCount);
    expect(audio.getPendingTimerCount()).toBe(0);
    expect(audio.getActiveExplosionCount()).toBe(0);

    // Unpause -> resumes context AND restores persistent swarmArmedWanted hum
    audio.setPaused(false);
    expect(audio.isEffectivelyMuted()).toBe(false);
    expect(ctx.resume).toHaveBeenCalled();
    expect(armedGain.setTargetAtTime).toHaveBeenLastCalledWith(0.055, expect.any(Number), expect.any(Number));

    // Extended updateJet telemetry runs cleanly
    audio.updateJet(0.95, 1.05, true, 3.8, 12, 0.25);

    // Visibility hidden -> 0% mute + suspend
    audio.setHidden(true);
    expect(audio.isEffectivelyMuted()).toBe(true);
    audio.setHidden(false);
    expect(audio.isEffectivelyMuted()).toBe(false);

    audio.dispose();
  });

  it('caps concurrent explosions at 3, handles idempotent onended double-fires, disconnects nodes, and resets counts on dispose', () => {
    const { ctx, oscs, panners, sources } = createMockAudioContext();
    (window as unknown as { AudioContext?: unknown }).AudioContext = vi.fn(() => ctx);

    const audio = new AudioEngine();
    audio.unlock();
    const baseOscLen = oscs.length;

    // Fire 5 explosions rapidly -> capped at 3
    for (let i = 0; i < 5; i++) audio.playExplosion();
    expect(audio.getActiveExplosionCount()).toBe(3);
    const expOsc = oscs[baseOscLen];
    expect(expOsc).toBeDefined();

    // Double-firing onended decrements activeExplosions ONLY once & disconnects node
    expOsc.onended?.();
    expOsc.onended?.();
    expect(audio.getActiveExplosionCount()).toBe(2);
    expect(expOsc.disconnect).toHaveBeenCalled();

    // Stereo-panned gate whoosh disconnects source onended
    const preSrcLen = sources.length;
    audio.playGateWhoosh(-0.6);
    expect(panners.length).toBeGreaterThan(0);
    expect(panners[panners.length - 1].pan.value).toBeCloseTo(-0.6, 4);
    const whooshSrc = sources[preSrcLen];
    whooshSrc.onended?.();
    expect(whooshSrc.disconnect).toHaveBeenCalled();

    // dispose() resets voice counters cleanly
    audio.dispose();
    expect(audio.getActiveExplosionCount()).toBe(0);
  });

  it('self-deletes pendingTimers after firing and clears remaining timers on pause/dispose', () => {
    vi.useFakeTimers();
    const { ctx } = createMockAudioContext();
    (window as unknown as { AudioContext?: unknown }).AudioContext = vi.fn(() => ctx);

    const audio = new AudioEngine();
    audio.unlock();

    audio.playMissileLaunch(3); // schedules 2 staggered timers
    expect(audio.getPendingTimerCount()).toBe(2);

    vi.advanceTimersByTime(200);
    expect(audio.getPendingTimerCount()).toBe(0); // Self-deleted after firing

    audio.playSwarmBlocked();
    audio.playCheckpoint();
    expect(audio.getPendingTimerCount()).toBe(2);
    audio.setPaused(true);
    expect(audio.getPendingTimerCount()).toBe(0);

    audio.dispose();
  });
});
