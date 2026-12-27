/**
 * Cohesive procedural Web Audio API sound designer + subtle underwater ambience
 * + mobile haptic feedback. All audio is generated locally (zero external files,
 * zero licensing ambiguity) and never autoplays before user gesture.
 */
export interface AudioSettings {
  muted: boolean;
  masterVolume: number;
  sfxVolume: number;
  ambienceVolume: number;
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private ambienceGain: GainNode | null = null;
  private ambienceStarted = false;
  private noiseBuffer: AudioBuffer | null = null;
  private bubbleTimer: ReturnType<typeof setInterval> | null = null;

  private muted = false;
  private masterVolume = 0.85;
  private sfxVolume = 0.85;
  private ambienceVolume = 0.45;
  private hidden = false;
  private lastClinkAt = 0;

  constructor(settings: Partial<AudioSettings> = {}) {
    this.muted = Boolean(settings.muted);
    this.masterVolume = clamp(settings.masterVolume ?? 0.85);
    this.sfxVolume = clamp(settings.sfxVolume ?? 0.85);
    this.ambienceVolume = clamp(settings.ambienceVolume ?? 0.45);
  }

  getSettings(): AudioSettings {
    return {
      muted: this.muted,
      masterVolume: this.masterVolume,
      sfxVolume: this.sfxVolume,
      ambienceVolume: this.ambienceVolume,
    };
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.syncGains();
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMasterVolume(vol: number): void {
    this.masterVolume = clamp(vol);
    this.syncGains();
  }

  setSfxVolume(vol: number): void {
    this.sfxVolume = clamp(vol);
    this.syncGains();
  }

  setAmbienceVolume(vol: number): void {
    this.ambienceVolume = clamp(vol);
    this.syncGains();
  }

  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    this.syncGains();
  }

  unlock(): void {
    try {
      if (!this.ctx) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        this.ctx = new AudioCtx();

        this.masterGain = this.ctx.createGain();
        this.sfxGain = this.ctx.createGain();
        this.ambienceGain = this.ctx.createGain();

        this.sfxGain.connect(this.masterGain);
        this.ambienceGain.connect(this.masterGain);
        this.masterGain.connect(this.ctx.destination);

        this.buildNoiseBuffer();
        this.syncGains();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      if (!this.ambienceStarted && this.ctx.state === 'running') {
        this.startUnderwaterAmbience();
      }
    } catch {
      // Ignore environments without Web Audio
    }
  }

  private syncGains(): void {
    if (!this.ctx || !this.masterGain || !this.sfxGain || !this.ambienceGain) return;
    const now = this.ctx.currentTime;
    const effectiveMaster = this.muted || this.hidden ? 0 : this.masterVolume;
    this.masterGain.gain.setTargetAtTime(effectiveMaster, now, 0.04);
    this.sfxGain.gain.setTargetAtTime(this.sfxVolume, now, 0.03);
    this.ambienceGain.gain.setTargetAtTime(this.ambienceVolume * 0.24, now, 0.12);
  }

  private buildNoiseBuffer(): void {
    if (!this.ctx) return;
    const len = this.ctx.sampleRate * 2.0;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    // Soft pink-ish noise feels much warmer underwater than harsh white noise
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.12) * 1.4));
    }
    this.noiseBuffer = buf;
  }

  private startUnderwaterAmbience(): void {
    if (!this.ctx || !this.ambienceGain || !this.noiseBuffer || this.ambienceStarted) return;
    this.ambienceStarted = true;

    // Gentle looping ocean-current swell modulated by slow dual LFOs
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 320;
    filter.Q.value = 1.6;

    const lfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    lfo.frequency.value = 0.12;
    lfoGain.gain.value = 140;
    lfo.connect(lfoGain).connect(filter.frequency);
    lfo.start();

    src.connect(filter).connect(this.ambienceGain);
    src.start();

    // Occasional ultra-subtle distant bubble chime for peaceful miniature-world atmosphere
    this.bubbleTimer = setInterval(() => {
      if (this.muted || this.hidden || !this.ctx || !this.ambienceGain || this.ambienceVolume <= 0.02) return;
      if (this.ctx.state !== 'running' || Math.random() > 0.45) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      const f0 = 380 + Math.random() * 420;
      osc.frequency.setValueAtTime(f0, now);
      osc.frequency.exponentialRampToValueAtTime(f0 * (1.45 + Math.random() * 0.5), now + 0.11);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.11, now + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      osc.connect(g).connect(this.ambienceGain);
      osc.start(now);
      osc.stop(now + 0.14);
    }, 1800);
  }

  private ready(): AudioContext | null {
    if (this.muted || this.hidden || !this.ctx || !this.sfxGain || this.ctx.state !== 'running') return null;
    if (!this.ambienceStarted) this.startUnderwaterAmbience();
    return this.ctx;
  }

  private haptic(pattern: number | number[]): void {
    if (this.muted) return;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(pattern);
      }
    } catch {
      // Ignored on unsupported devices
    }
  }

  private connectPanned(node: AudioNode, pan: number, dest: AudioNode): void {
    const ctx = this.ctx;
    if (!ctx || Math.abs(pan) < 0.01 || typeof ctx.createStereoPanner !== 'function') {
      node.connect(dest);
      return;
    }
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    node.connect(panner).connect(dest);
  }

  playUiClick(): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(760, now + 0.042);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.055, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.052);
    osc.connect(g).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.058);
  }

  playPumpPress(side: 0 | 1): void {
    this.haptic(10);
    const ctx = this.ready();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const pan = side === 0 ? -0.36 : 0.36;

    // 1. Tactile rubber dome compression thump
    const click = ctx.createOscillator();
    const clickGain = ctx.createGain();
    click.type = 'triangle';
    const base = side === 0 ? 148 : 164;
    click.frequency.setValueAtTime(base, now);
    click.frequency.exponentialRampToValueAtTime(base * 2.5, now + 0.065);
    click.frequency.exponentialRampToValueAtTime(base * 0.82, now + 0.13);
    clickGain.gain.setValueAtTime(0.001, now);
    clickGain.gain.linearRampToValueAtTime(0.22, now + 0.008);
    clickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    click.connect(clickGain);
    this.connectPanned(clickGain, pan, this.sfxGain);
    click.start(now);
    click.stop(now + 0.15);

    // 2. Pressurized underwater jet whoosh (bandpass warm pink noise)
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.setValueAtTime(2.2, now);
      filter.frequency.setValueAtTime(320, now);
      filter.frequency.exponentialRampToValueAtTime(1180, now + 0.12);
      filter.frequency.exponentialRampToValueAtTime(460, now + 0.28);
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.linearRampToValueAtTime(0.28, now + 0.025);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.30);
      noise.connect(filter).connect(nGain);
      this.connectPanned(nGain, pan, this.sfxGain);
      noise.start(now, Math.random() * 1.1, 0.32);
    }

    // 3. Pair of crisp ascending stereo bubble pops
    [0.03, 0.085].forEach((offset, i) => {
      const pop = ctx.createOscillator();
      const popGain = ctx.createGain();
      pop.type = 'sine';
      const f = 490 + i * 210 + Math.random() * 130;
      pop.frequency.setValueAtTime(f, now + offset);
      pop.frequency.exponentialRampToValueAtTime(f * 2.1, now + offset + 0.08);
      popGain.gain.setValueAtTime(0.001, now + offset);
      popGain.gain.linearRampToValueAtTime(0.065 / (i + 1), now + offset + 0.01);
      popGain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.09);
      pop.connect(popGain);
      this.connectPanned(popGain, pan + (i === 0 ? -0.06 : 0.08), this.sfxGain!);
      pop.start(now + offset);
      pop.stop(now + offset + 0.10);
    });
  }

  playPumpRelease(): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(140, now + 0.045);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.035, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(g).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  playRingClink(intensity: number): void {
    const nowMs = performance.now();
    if (nowMs - this.lastClinkAt < 95) return;
    this.lastClinkAt = nowMs;

    const ctx = this.ready();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const v = Math.min(1, Math.max(0.15, intensity)) * 0.08;

    // Warm dual-harmonic underwater hollow-plastic tap
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2200, now);
    lp.Q.value = 1.2;
    lp.connect(this.sfxGain);

    const fundamental = 680 + Math.random() * 340;
    const overtone = 1420 + Math.random() * 560;

    [
      { freq: fundamental, amp: v, dur: 0.062 },
      { freq: overtone, amp: v * 0.42, dur: 0.036 },
    ].forEach(({ freq, amp, dur }) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.72, now + dur);
      g.gain.setValueAtTime(amp, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + dur + 0.008);
      osc.connect(g).connect(lp);
      osc.start(now);
      osc.stop(now + dur + 0.015);
    });
  }

  playRingPlaced(placedCount: number, isOpponent = false): void {
    if (!isOpponent) this.haptic([28, 35, 22]);
    const ctx = this.ready();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const notes = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];
    const base = notes[Math.min(notes.length - 1, Math.max(0, placedCount - 1))];
    const gainLevel = isOpponent ? 0.08 : 0.22;

    [base, base * 1.5, base * 2.0].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = i === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * 0.045);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.02, now + i * 0.045 + 0.28);
      g.gain.setValueAtTime(0.001, now + i * 0.045);
      g.gain.linearRampToValueAtTime(gainLevel / (i + 1), now + i * 0.045 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.045 + 0.42);
      osc.connect(g).connect(this.sfxGain!);
      osc.start(now + i * 0.045);
      osc.stop(now + i * 0.045 + 0.44);
    });

    // Subtle celebratory bubble trill for local ring landing
    if (!isOpponent) {
      [0.06, 0.12].forEach((offset, idx) => {
        const b = ctx.createOscillator();
        const bg = ctx.createGain();
        b.type = 'sine';
        const bf = 620 + idx * 240 + Math.random() * 90;
        b.frequency.setValueAtTime(bf, now + offset);
        b.frequency.exponentialRampToValueAtTime(bf * 1.85, now + offset + 0.075);
        bg.gain.setValueAtTime(0.001, now + offset);
        bg.gain.linearRampToValueAtTime(0.055, now + offset + 0.01);
        bg.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.085);
        b.connect(bg).connect(this.sfxGain!);
        b.start(now + offset);
        b.stop(now + offset + 0.095);
      });
    }
  }

  playCountdown(value: number): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const go = value <= 0;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = go ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(go ? 880 : 440, now);
    if (go) osc.frequency.exponentialRampToValueAtTime(1174.66, now + 0.24);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(go ? 0.22 : 0.14, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, now + (go ? 0.36 : 0.18));
    osc.connect(g).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + (go ? 0.38 : 0.20));
  }

  playPlayerJoined(): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99].forEach((f, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + i * 0.08);
      g.gain.setValueAtTime(0.001, now + i * 0.08);
      g.gain.linearRampToValueAtTime(0.11, now + i * 0.08 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.08 + 0.24);
      osc.connect(g).connect(this.sfxGain!);
      osc.start(now + i * 0.08);
      osc.stop(now + i * 0.08 + 0.26);
    });
  }

  playVictory(): void {
    this.haptic([60, 40, 60, 40, 140]);
    const ctx = this.ready();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => {
      const t = now + i * 0.095;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = i >= 3 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.19, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.52);
      osc.connect(g).connect(this.sfxGain!);
      osc.start(t);
      osc.stop(t + 0.54);
    });
  }

  playDefeat(): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    [392.0, 349.23, 311.13, 261.63].forEach((f, i) => {
      const t = now + i * 0.14;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.12, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.36);
      osc.connect(g).connect(this.sfxGain!);
      osc.start(t);
      osc.stop(t + 0.38);
    });
  }

  dispose(): void {
    if (this.bubbleTimer) {
      clearInterval(this.bubbleTimer);
      this.bubbleTimer = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}

function clamp(v: number): number {
  return Math.max(0, Math.min(1, v));
}
