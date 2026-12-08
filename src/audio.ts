// SPDX-License-Identifier: GPL-3.0-or-later
// Pure Web Audio API procedural sound synthesizer with master limiter & cancellable charges.

export interface SoundSink {
  playCannonFire(): void;
  playShotgunFire(): void;
  playBounce(soft?: boolean): void;
  playTankExplosion(): void;
  playPickup(): void;
  playLaserFire(): void;
  playGatlingCharge(tankId: number): void;
  playGatlingShot(): void;
  playFragLaunch(): void;
  playFragExplode(): void;
  playMissileLaunch(): void;
  playHomingLock(): void;
  playDeathRayCharge(tankId: number): void;
  playDeathRayBlast(): void;
  playMinePlace(): void;
  playMineTrigger(): void;
  playRoundWin(): void;
  playRoundDraw(): void;
  playMatchWin(): void;
  playUiClick(): void;
  stopTankCharge(tankId: number): void;
  cancelAllCharges(): void;
}

const noop = (): void => {};

export const NOOP_SOUND: SoundSink = {
  playCannonFire: noop,
  playShotgunFire: noop,
  playBounce: noop,
  playTankExplosion: noop,
  playPickup: noop,
  playLaserFire: noop,
  playGatlingCharge: noop,
  playGatlingShot: noop,
  playFragLaunch: noop,
  playFragExplode: noop,
  playMissileLaunch: noop,
  playHomingLock: noop,
  playDeathRayCharge: noop,
  playDeathRayBlast: noop,
  playMinePlace: noop,
  playMineTrigger: noop,
  playRoundWin: noop,
  playRoundDraw: noop,
  playMatchWin: noop,
  playUiClick: noop,
  stopTankCharge: noop,
  cancelAllCharges: noop,
};

interface ActiveCharge {
  osc: OscillatorNode;
  gain: GainNode;
}

export class SoundEngine implements SoundSink {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private activeCharges = new Map<number, ActiveCharge>();
  private muted = false;
  private volume = 0.75;
  private lastBounceTime = 0;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume;

      // Soft master limiter prevents clipping during multi-explosion / Gatling / Frag storms
      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -10;
      this.compressor.knee.value = 12;
      this.compressor.ratio.value = 8;
      this.compressor.attack.value = 0.003;
      this.compressor.release.value = 0.12;

      this.masterGain.connect(this.compressor);
      this.compressor.connect(this.ctx.destination);
      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {
        /* ignore autoplay policy error until next user gesture */
      });
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) this.cancelAllCharges();
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        this.muted ? 0 : this.volume,
        this.ctx.currentTime,
        0.01
      );
    }
  }

  public setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        this.muted ? 0 : this.volume,
        this.ctx.currentTime,
        0.01
      );
    }
  }

  public setPaused(paused: boolean): void {
    if (paused) {
      this.cancelAllCharges();
      if (this.ctx && this.ctx.state === 'running') {
        void this.ctx.suspend().catch(() => {});
      }
    } else if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
  }

  public stopTankCharge(tankId: number): void {
    const active = this.activeCharges.get(tankId);
    if (!active || !this.ctx) return;
    this.activeCharges.delete(tankId);
    const now = this.ctx.currentTime;
    try {
      active.gain.gain.cancelScheduledValues(now);
      active.gain.gain.setTargetAtTime(0.0001, now, 0.012);
      active.osc.stop(now + 0.05);
    } catch {
      /* oscillator may already have stopped */
    }
  }

  public cancelAllCharges(): void {
    for (const id of [...this.activeCharges.keys()]) {
      this.stopTankCharge(id);
    }
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const len = ctx.sampleRate * 1.5;
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private ready(): boolean {
    if (this.muted || !this.ctx || !this.masterGain) return false;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
      return false;
    }
    return true;
  }

  /** Classic punchy tank cannon pop */
  public playCannonFire(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(210, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.09);
    gain.gain.setValueAtTime(0.32, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.11);

    this.playFilteredNoise(0.065, 1100, 'bandpass', 0.22);
  }

  /** Punchy double-barrel shotgun blast */
  public playShotgunFire(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(165, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.16);
    gain.gain.setValueAtTime(0.36, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.19);

    this.playFilteredNoise(0.18, 1650, 'lowpass', 0.4);
  }

  /** Crisp ricochet tick off maze wall */
  public playBounce(soft = false): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    if (now - this.lastBounceTime < 0.025) return;
    this.lastBounceTime = now;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const pitch = (soft ? 680 : 540) + Math.random() * 140;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(pitch, now);
    osc.frequency.exponentialRampToValueAtTime(pitch * 0.45, now + 0.04);

    const amp = soft ? 0.07 : 0.14;
    gain.gain.setValueAtTime(amp, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.05);
  }

  /** Booming tank destruction */
  public playTankExplosion(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(125, now);
    osc.frequency.exponentialRampToValueAtTime(24, now + 0.42);
    oscGain.gain.setValueAtTime(0.38, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.46);
    osc.connect(oscGain);
    oscGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.48);

    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1600, now);
      filter.frequency.exponentialRampToValueAtTime(140, now + 0.52);

      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.42, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);

      src.connect(filter);
      filter.connect(nGain);
      nGain.connect(this.masterGain);
      src.start(now);
      src.stop(now + 0.56);
    }
  }

  /** Bright two-tone weapon crate pickup chime */
  public playPickup(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const freqs = [520, 780];
    freqs.forEach((f, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + idx * 0.065;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.22, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.12);
    });
  }

  /** Instant sci-fi ricochet laser zap */
  public playLaserFire(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(1950, now);
    osc.frequency.exponentialRampToValueAtTime(220, now + 0.24);
    gain.gain.setValueAtTime(0.26, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1200, now);
    filter.Q.value = 2.0;

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.27);
  }

  /** Cancellable Gatling spin-up charge sound */
  public playGatlingCharge(tankId: number): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    this.stopTankCharge(tankId);
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(95, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.8);
    g.gain.setValueAtTime(0.04, now);
    g.gain.linearRampToValueAtTime(0.18, now + 0.72);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.84);

    const lpf = this.ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.setValueAtTime(700, now);

    osc.connect(lpf);
    lpf.connect(g);
    g.connect(this.masterGain);
    this.activeCharges.set(tankId, { osc, gain: g });
    osc.onended = () => {
      if (this.activeCharges.get(tankId)?.osc === osc) {
        this.activeCharges.delete(tankId);
      }
    };
    osc.start(now);
    osc.stop(now + 0.85);
  }

  /** Staccato Gatling pellet pop */
  public playGatlingShot(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(340 + Math.random() * 70, now);
    osc.frequency.exponentialRampToValueAtTime(110, now + 0.038);
    g.gain.setValueAtTime(0.11, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.042);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.045);
  }

  /** Heavy Frag Bomb launch thump */
  public playFragLaunch(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(175, now);
    osc.frequency.exponentialRampToValueAtTime(55, now + 0.14);
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  /** Sharp shrapnel burst (Frag Bomb & Booby Trap detonation) */
  public playFragExplode(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(180, now);
    osc.frequency.exponentialRampToValueAtTime(36, now + 0.28);
    g.gain.setValueAtTime(0.3, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.31);

    this.playFilteredNoise(0.28, 1900, 'lowpass', 0.32);
  }

  /** Rocket launch whoosh for RC & Homing missiles */
  public playMissileLaunch(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    this.playFilteredNoise(0.28, 950, 'bandpass', 0.25);
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(320, now + 0.16);
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.21);
  }

  /** Crisp target lock-on double beep for Homing Missile */
  public playHomingLock(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    [0, 0.08].forEach((offset) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(1180, now + offset);
      g.gain.setValueAtTime(0.12, now + offset);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.055);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now + offset);
      osc.stop(now + offset + 0.06);
    });
  }

  /** Cancellable Death Ray rising energy charge */
  public playDeathRayCharge(tankId: number): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    this.stopTankCharge(tankId);
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(180, now);
    osc.frequency.exponentialRampToValueAtTime(1350, now + 0.45);
    g.gain.setValueAtTime(0.05, now);
    g.gain.linearRampToValueAtTime(0.24, now + 0.42);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
    osc.connect(g);
    g.connect(this.masterGain);
    this.activeCharges.set(tankId, { osc, gain: g });
    osc.onended = () => {
      if (this.activeCharges.get(tankId)?.osc === osc) {
        this.activeCharges.delete(tankId);
      }
    };
    osc.start(now);
    osc.stop(now + 0.5);
  }

  /** Massive wall-piercing Death Ray blast */
  public playDeathRayBlast(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc1.type = 'sawtooth';
    osc2.type = 'square';
    osc1.frequency.setValueAtTime(520, now);
    osc1.frequency.exponentialRampToValueAtTime(92, now + 0.38);
    osc2.frequency.setValueAtTime(260, now);
    osc2.frequency.exponentialRampToValueAtTime(48, now + 0.38);
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.42);

    osc1.connect(g);
    osc2.connect(g);
    g.connect(this.masterGain);
    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.43);
    osc2.stop(now + 0.43);

    this.playFilteredNoise(0.35, 2200, 'bandpass', 0.28);
  }

  /** Booby Trap placement click */
  public playMinePlace(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(190, now + 0.06);
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.075);
  }

  /** Booby Trap rapid warning chirp just before detonation */
  public playMineTrigger(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    [0, 0.06, 0.12].forEach((offset, i) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(980 + i * 240, now + offset);
      g.gain.setValueAtTime(0.13, now + offset);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.045);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now + offset);
      osc.stop(now + offset + 0.05);
    });
  }

  /** Round win chime */
  public playRoundWin(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const notes = [440, 554.37, 659.25];
    notes.forEach((freq, i) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + i * 0.08;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.18, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.24);
    });
  }

  /** Match victory fanfare */
  public playMatchWin(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + i * 0.095;
      const dur = i === notes.length - 1 ? 0.42 : 0.16;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.22, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + dur + 0.03);
    });
  }

  /** Draw / tie low tone */
  public playRoundDraw(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const notes = [330, 261.63];
    notes.forEach((freq, i) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + i * 0.12;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.16, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.22);
    });
  }

  /** Subtle UI button click */
  public playUiClick(): void {
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(640, now);
    osc.frequency.exponentialRampToValueAtTime(340, now + 0.035);
    g.gain.setValueAtTime(0.11, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.045);
  }

  private playFilteredNoise(
    duration: number,
    freq: number,
    type: BiquadFilterType,
    amplitude: number
  ): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(freq, now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(amplitude, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
    src.stop(now + duration + 0.02);
  }
}
