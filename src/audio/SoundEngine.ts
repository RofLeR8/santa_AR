/**
 * Tiny procedural sound design built on the Web Audio API.
 * No audio files are shipped: ambience, sleigh bells and magical chimes are
 * synthesised in the browser and stay silent until the first user gesture.
 */

export type SoundCue =
  | 'click'
  | 'place'
  | 'start'
  | 'noticed'
  | 'snap'
  | 'cast'
  | 'finale'
  | 'error';

const STORAGE_KEY = 'santa-ar-muted';

class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private ambientNodes: AudioNode[] = [];
  private ambientGain: GainNode | null = null;
  private ambientStarted = false;
  private bellTimer: number | null = null;
  private muted = false;
  private listeners = new Set<(muted: boolean) => void>();

  constructor() {
    try {
      this.muted = window.localStorage.getItem(STORAGE_KEY) === '1';
    } catch {
      this.muted = false;
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  subscribe(listener: (muted: boolean) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Must be called from a user gesture at least once. Safe to call repeatedly. */
  unlock(): void {
    if (typeof window === 'undefined') return;
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return;

    if (!this.ctx) {
      try {
        this.ctx = new AudioCtor();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.muted ? 0 : 0.9;
        this.master.connect(this.ctx.destination);

        this.musicBus = this.ctx.createGain();
        this.musicBus.gain.value = 0.85;
        this.musicBus.connect(this.master);

        this.sfxBus = this.ctx.createGain();
        this.sfxBus.gain.value = 0.9;
        this.sfxBus.connect(this.master);

        this.noiseBuffer = this.createNoiseBuffer();
      } catch {
        this.ctx = null;
        return;
      }
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    try {
      window.localStorage.setItem(STORAGE_KEY, muted ? '1' : '0');
    } catch {
      // storage may be unavailable in private mode
    }
    if (this.ctx && this.master) {
      const now = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setTargetAtTime(muted ? 0 : 0.9, now, 0.08);
    }
    for (const listener of this.listeners) listener(muted);
  }

  toggleMuted(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  startAmbient(): void {
    if (this.ambientStarted) return;
    this.unlock();
    const ctx = this.ctx;
    if (!ctx || !this.musicBus) return;
    this.ambientStarted = true;

    const now = ctx.currentTime;
    const bus = ctx.createGain();
    bus.gain.setValueAtTime(0.0001, now);
    bus.gain.exponentialRampToValueAtTime(0.5, now + 4);
    bus.connect(this.musicBus);
    this.ambientGain = bus;

    // Warm, slow winter-night pad (Cmaj9-ish without the third's brightness).
    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.frequency.value = 520;
    padFilter.Q.value = 0.4;
    padFilter.connect(bus);
    this.ambientNodes.push(padFilter);

    const padNotes: Array<[number, number, OscillatorType, number]> = [
      [65.41, 0.055, 'sine', -4],
      [130.81, 0.05, 'triangle', 3],
      [196.0, 0.036, 'sine', -2],
      [329.63, 0.018, 'sine', 5],
      [493.88, 0.008, 'sine', -6],
    ];
    for (const [freq, gainValue, type, detune] of padNotes) {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq;
      osc.detune.value = detune;
      const gain = ctx.createGain();
      gain.gain.value = gainValue;

      // Gentle individual breathing so the chord never feels static.
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.05 + Math.random() * 0.07;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = gainValue * 0.35;
      lfo.connect(lfoGain);
      lfoGain.connect(gain.gain);

      osc.connect(gain);
      gain.connect(padFilter);
      osc.start();
      lfo.start();
      this.ambientNodes.push(osc, gain, lfo, lfoGain);
    }

    // Soft filtered wind.
    if (this.noiseBuffer) {
      const wind = ctx.createBufferSource();
      wind.buffer = this.noiseBuffer;
      wind.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 380;
      windFilter.Q.value = 0.6;
      const windGain = ctx.createGain();
      windGain.gain.value = 0.035;
      const windLfo = ctx.createOscillator();
      windLfo.frequency.value = 0.08;
      const windLfoGain = ctx.createGain();
      windLfoGain.gain.value = 170;
      windLfo.connect(windLfoGain);
      windLfoGain.connect(windFilter.frequency);
      wind.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(bus);
      wind.start();
      windLfo.start();
      this.ambientNodes.push(wind, windFilter, windGain, windLfo, windLfoGain);
    }

    // Slow filter drift.
    const sweep = ctx.createOscillator();
    sweep.frequency.value = 0.035;
    const sweepGain = ctx.createGain();
    sweepGain.gain.value = 140;
    sweep.connect(sweepGain);
    sweepGain.connect(padFilter.frequency);
    sweep.start();
    this.ambientNodes.push(sweep, sweepGain);

    this.scheduleNextChime(3200);
  }

  stopAmbient(): void {
    if (!this.ambientStarted) return;
    this.ambientStarted = false;
    if (this.bellTimer !== null) {
      window.clearTimeout(this.bellTimer);
      this.bellTimer = null;
    }
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    if (this.ambientGain) {
      const g = this.ambientGain;
      g.gain.cancelScheduledValues(now);
      g.gain.setTargetAtTime(0.0001, now, 0.35);
    }
    const nodes = this.ambientNodes;
    this.ambientNodes = [];
    this.ambientGain = null;
    window.setTimeout(() => {
      for (const node of nodes) {
        try {
          if (node instanceof OscillatorNode || node instanceof AudioBufferSourceNode) {
            node.stop();
          }
          node.disconnect();
        } catch {
          // already stopped
        }
      }
    }, 1400);
  }

  /**
   * Plays a short interface or story sound. Never throws.
   * `durationSeconds` lets timed cues (the snow-vortex spell) line up with the
   * engine's phase length instead of a hardcoded timeline.
   */
  cue(name: SoundCue, durationSeconds?: number): void {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    try {
      this.playCue(name, durationSeconds);
    } catch {
      // Audio must never break the AR experience.
    }
  }

  private playCue(name: SoundCue, durationSeconds?: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime + 0.02;

    switch (name) {
      case 'click':
        this.bell(1174.66, t, 0.16, 0.025, this.musicBus);
        break;
      case 'place':
        this.sparkleArpeggio([1318.51, 1567.98, 1975.53, 2637.02], t, 0.075, 0.07);
        this.tone(72, t, 0.32, 'sine', 0.22, 0.012);
        this.shimmer(t, 0.55, 0.035, 4200);
        break;
      case 'start':
        this.bell(783.99, t, 0.6, 0.055, this.musicBus);
        this.bell(1046.5, t + 0.16, 0.75, 0.045, this.musicBus);
        break;
      case 'noticed':
        this.tone(118, t, 0.36, 'sine', 0.55, 0.008, 52);
        this.tone(236, t, 0.22, 'triangle', 0.12, 0.008, 90);
        this.noiseSweep(t, 0.42, 0.24, 'bandpass', 1600, 380, 1.1);
        this.bell(2093, t + 0.02, 0.35, 0.05, this.sfxBus);
        this.bell(2489, t + 0.09, 0.4, 0.04, this.sfxBus);
        break;
      case 'snap':
        // Dry, crisp finger snap: a bright click transient, a tiny wooden
        // knock body and a short airy tail that hints at the magic to come.
        this.noiseSweep(t, 0.045, 0.5, 'highpass', 2600, 1500, 0.7);
        this.tone(1880, t, 0.035, 'triangle', 0.32, 0.002, 1240);
        this.tone(760, t, 0.065, 'sine', 0.24, 0.002, 520);
        this.tone(148, t, 0.12, 'sine', 0.18, 0.004, 92);
        this.noiseSweep(t + 0.05, 0.5, 0.11, 'bandpass', 3200, 6800, 1.4);
        this.bell(2637.02, t + 0.05, 0.55, 0.035, this.sfxBus);
        break;
      case 'cast': {
        // Snow-vortex spell: a low rumble, wind rising and spinning up, bells
        // swirling faster and faster, then a final burst as he vanishes in it.
        const total = Math.min(5, Math.max(0.6, durationSeconds ?? 2.9));
        const span = Math.max(0.45, total - 0.14);
        this.tone(62, t, span, 'sine', 0.3, Math.min(0.5, span * 0.35), 44);
        this.tone(93, t + Math.min(0.14, span * 0.1), span * 0.86, 'triangle', 0.1, 0.3, 60);
        this.noiseSweep(t, span, 0.24, 'bandpass', 140, 3400, 1.25);
        this.noiseSweep(t + Math.min(0.25, span * 0.2), span * 0.92, 0.12, 'bandpass', 520, 5200, 0.9);
        const swirlNotes = [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98, 2093, 2637.02];
        const chimeCount = span > 1.4 ? 26 : 10;
        for (let i = 0; i < chimeCount; i++) {
          // Chimes accelerate toward the vanish, mirroring the spinning vortex.
          const u = i / Math.max(1, chimeCount - 1);
          const at = t + 0.08 + Math.pow(u, 0.72) * (span - 0.1);
          const freq = swirlNotes[Math.floor(Math.random() * swirlNotes.length)] * (1 + u * 0.14);
          this.bell(freq, at, 0.2 + 0.2 * u, 0.022 + 0.022 * u, this.sfxBus);
        }
        for (let i = 0; i < 6; i++) {
          const at = t + 0.16 + Math.pow(i / 5, 1.35) * Math.max(0.1, span - 0.26);
          this.tone(84 - i * 5, at, 0.2, 'sine', 0.15 + 0.03 * i, 0.008, 46);
        }
        // Vanish pop: bright chord over a deep thump.
        const pop = t + total;
        this.tone(58, pop, 0.5, 'sine', 0.4, 0.006, 34);
        this.bell(1046.5, pop, 0.9, 0.07, this.sfxBus);
        this.bell(1567.98, pop + 0.03, 0.85, 0.055, this.sfxBus);
        this.bell(2093, pop + 0.06, 0.8, 0.045, this.sfxBus);
        this.shimmer(pop, 1.1, 0.05, 4600);
        break;
      }
      case 'finale': {
        const motif = [1046.5, 1318.51, 1567.98, 2093, 1975.53, 1567.98, 1318.51, 1567.98, 2093];
        motif.forEach((freq, index) => {
          const at = t + index * 0.135;
          this.bell(freq, at, 1.25, 0.065, this.sfxBus);
          this.bell(freq * 2, at, 0.6, 0.018, this.sfxBus);
        });
        this.shimmer(t, 2.6, 0.055, 5200);
        this.tone(130.81, t, 2.4, 'sine', 0.1, 0.3);
        this.tone(196.0, t + 0.2, 2.3, 'sine', 0.065, 0.3);
        break;
      }
      case 'error':
        this.tone(220, t, 0.2, 'sine', 0.06, 0.01, 174);
        break;
    }
  }

  private scheduleNextChime(delay: number): void {
    if (!this.ambientStarted) return;
    this.bellTimer = window.setTimeout(() => {
      if (!this.ambientStarted) return;
      const ctx = this.ctx;
      if (ctx && !this.muted) {
        const notes = [1046.5, 1174.66, 1318.51, 1567.98, 1760, 2093];
        const count = Math.random() > 0.55 ? 2 : 1;
        const start = ctx.currentTime + 0.05;
        const base = Math.floor(Math.random() * (notes.length - 2));
        for (let i = 0; i < count; i++) {
          const freq = notes[Math.min(notes.length - 1, base + i)];
          this.bell(freq, start + i * 0.42, 1.4, 0.024, this.musicBus);
        }
      }
      this.scheduleNextChime(4200 + Math.random() * 5200);
    }, delay);
  }

  private sparkleArpeggio(freqs: number[], start: number, step: number, gain: number): void {
    freqs.forEach((freq, index) => {
      this.bell(freq, start + index * step, 1.1, gain, this.sfxBus);
    });
  }

  /** Soft bell-like tone with inharmonic partials. */
  private bell(
    freq: number,
    start: number,
    duration: number,
    gainValue: number,
    bus: GainNode | null,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const out = bus ?? this.sfxBus;
    if (!out) return;

    const partials: Array<[number, number, number]> = [
      [1, 1, 1],
      [2.0, 0.32, 0.62],
      [2.76, 0.16, 0.45],
      [4.07, 0.09, 0.32],
    ];
    const outputGain = ctx.createGain();
    outputGain.gain.value = gainValue;
    outputGain.connect(out);

    for (const [ratio, amp, decayScale] of partials) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq * ratio;
      const env = ctx.createGain();
      const peak = amp * 0.9;
      env.gain.setValueAtTime(0.0001, start);
      env.gain.exponentialRampToValueAtTime(peak, start + 0.008);
      env.gain.exponentialRampToValueAtTime(0.0001, start + duration * decayScale);
      osc.connect(env);
      env.connect(outputGain);
      osc.start(start);
      osc.stop(start + duration * decayScale + 0.05);
      osc.onended = () => {
        env.disconnect();
        osc.disconnect();
      };
    }
    window.setTimeout(
      () => {
        outputGain.disconnect();
      },
      Math.ceil((duration + 0.2) * 1000),
    );
  }

  private tone(
    freq: number,
    start: number,
    duration: number,
    type: OscillatorType,
    gainValue: number,
    attack = 0.008,
    endFreq?: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this.sfxBus) return;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), start + duration);
    }
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0002, gainValue), start + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(env);
    env.connect(this.sfxBus);
    osc.start(start);
    osc.stop(start + duration + 0.04);
    osc.onended = () => {
      env.disconnect();
      osc.disconnect();
    };
  }

  private noiseSweep(
    start: number,
    duration: number,
    gainValue: number,
    type: BiquadFilterType,
    freqStart: number,
    freqEnd: number,
    q: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this.sfxBus || !this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(freqStart, start);
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), start + duration);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.exponentialRampToValueAtTime(gainValue, start + Math.min(0.08, duration * 0.25));
    env.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    src.connect(filter);
    filter.connect(env);
    env.connect(this.sfxBus);
    src.start(start);
    src.stop(start + duration + 0.05);
    src.onended = () => {
      src.disconnect();
      filter.disconnect();
      env.disconnect();
    };
  }

  private shimmer(start: number, duration: number, gainValue: number, cutoff: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.sfxBus || !this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = cutoff;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.exponentialRampToValueAtTime(gainValue, start + 0.06);
    env.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    src.connect(hp);
    hp.connect(env);
    env.connect(this.sfxBus);
    src.start(start);
    src.stop(start + duration + 0.05);
    src.onended = () => {
      src.disconnect();
      hp.disconnect();
      env.disconnect();
    };
  }

  private createNoiseBuffer(): AudioBuffer | null {
    const ctx = this.ctx;
    if (!ctx) return null;
    const length = Math.floor(ctx.sampleRate * 2.2);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      // Slightly smoothed noise feels more like wind than static.
      last = last * 0.32 + white * 0.68;
      data[i] = last * 0.85;
    }
    return buffer;
  }
}

export const sound = new SoundEngine();
