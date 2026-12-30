/**
 * Web Audio tactile tabletop synthesizer (zero external sound files).
 */

export const soundFX = {
  muted: false,
  ctx: null,
  _noiseBuf: null,

  ensureCtx() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  },

  getNoiseBuffer() {
    if (!this.ctx) return null;
    if (!this._noiseBuf) {
      const length = Math.floor(this.ctx.sampleRate * 0.6);
      const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this._noiseBuf = buffer;
    }
    return this._noiseBuf;
  },

  playTone(freq, type = 'sine', duration = 0.14, gainVal = 0.12, delay = 0, freqEnd = null) {
    if (this.muted) return;
    try {
      this.ensureCtx();
      if (!this.ctx) return;
      const startAt = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, startAt);
      if (freqEnd !== null) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), startAt + duration);
      }
      gain.gain.setValueAtTime(gainVal, startAt);
      gain.gain.exponentialRampToValueAtTime(0.001, startAt + duration);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(startAt);
      osc.stop(startAt + duration + 0.01);
    } catch (e) {}
  },

  playNoise({
    duration = 0.08,
    filterType = 'bandpass',
    freqStart = 1800,
    freqEnd = 900,
    q = 1.4,
    gain = 0.14,
    delay = 0
  } = {}) {
    if (this.muted) return;
    try {
      this.ensureCtx();
      if (!this.ctx) return;
      const buffer = this.getNoiseBuffer();
      if (!buffer) return;
      const startAt = this.ctx.currentTime + delay;
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = filterType;
      filter.frequency.setValueAtTime(freqStart, startAt);
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), startAt + duration);
      filter.Q.setValueAtTime(q, startAt);

      const amp = this.ctx.createGain();
      amp.gain.setValueAtTime(0.001, startAt);
      amp.gain.linearRampToValueAtTime(gain, startAt + Math.min(0.008, duration * 0.2));
      amp.gain.exponentialRampToValueAtTime(0.001, startAt + duration);

      src.connect(filter);
      filter.connect(amp);
      amp.connect(this.ctx.destination);
      src.start(startAt);
      src.stop(startAt + duration + 0.01);
    } catch (e) {}
  },

  cardPlay() {
    // Crisp paper snap + soft low felt thud
    this.playNoise({ duration: 0.06, filterType: 'bandpass', freqStart: 2200, freqEnd: 850, q: 1.6, gain: 0.16, delay: 0 });
    this.playTone(115, 'triangle', 0.08, 0.11, 0, 58);
  },

  cardDraw() {
    // Quick papery deck slide
    this.playNoise({ duration: 0.08, filterType: 'bandpass', freqStart: 2200, freqEnd: 950, q: 1.2, gain: 0.12, delay: 0 });
  },

  cardFlip() {
    // Light crisp card flick
    this.playNoise({ duration: 0.055, filterType: 'highpass', freqStart: 2600, freqEnd: 1300, q: 0.9, gain: 0.09, delay: 0 });
  },

  cardShuffle() {
    // 6-tap rapid riffle noise cascade
    for (let i = 0; i < 6; i++) {
      const f = 1500 + (i % 3) * 320;
      this.playNoise({
        duration: 0.048,
        filterType: 'bandpass',
        freqStart: f,
        freqEnd: f * 0.55,
        q: 1.8,
        gain: 0.11,
        delay: i * 0.055
      });
    }
  },

  nopeAlert() {
    this.playTone(220, 'sawtooth', 0.14, 0.15, 0);
    this.playTone(185, 'sawtooth', 0.22, 0.15, 0.12);
  },

  explosion() {
    this.playNoise({ duration: 0.55, filterType: 'lowpass', freqStart: 920, freqEnd: 110, q: 0.8, gain: 0.3, delay: 0 });
    this.playTone(115, 'sawtooth', 0.45, 0.24, 0, 38);
    this.playTone(68, 'square', 0.55, 0.22, 0.08, 28);
  },

  defuse() {
    this.playTone(440, 'triangle', 0.12, 0.14, 0);
    this.playTone(554, 'triangle', 0.12, 0.14, 0.1);
    this.playTone(659, 'triangle', 0.22, 0.16, 0.2);
  },

  win() {
    [523, 659, 784, 1046].forEach((f, i) => this.playTone(f, 'triangle', 0.2, 0.14, i * 0.1));
  }
};

export function initAudioToggle() {
  const btn = document.getElementById('btn-sound-toggle');
  if (!btn) return;
  btn.addEventListener('click', () => {
    soundFX.muted = !soundFX.muted;
    const icon = document.getElementById('sound-icon');
    const label = document.getElementById('sound-label');
    if (icon) icon.textContent = soundFX.muted ? '🔇' : '🔊';
    if (label) label.textContent = soundFX.muted ? 'Muted' : 'SFX On';
  });
}
