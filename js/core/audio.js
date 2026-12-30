/**
 * Web Audio tactile tabletop synthesizer (zero external sound files).
 */

const SVG_SPEAKER_ON = `<svg viewBox="0 0 24 24" class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>`;
const SVG_SPEAKER_OFF = `<svg viewBox="0 0 24 24" class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>`;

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
    this.playNoise({ duration: 0.06, filterType: 'bandpass', freqStart: 2200, freqEnd: 850, q: 1.6, gain: 0.16, delay: 0 });
    this.playTone(115, 'triangle', 0.08, 0.11, 0, 58);
  },

  cardDraw() {
    this.playNoise({ duration: 0.08, filterType: 'bandpass', freqStart: 2200, freqEnd: 950, q: 1.2, gain: 0.12, delay: 0 });
  },

  cardFlip() {
    this.playNoise({ duration: 0.055, filterType: 'highpass', freqStart: 2600, freqEnd: 1300, q: 0.9, gain: 0.09, delay: 0 });
  },

  cardShuffle() {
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
  },

  diceRoll() {
    for (let i = 0; i < 4; i++) {
      this.playNoise({
        duration: 0.045,
        filterType: 'bandpass',
        freqStart: 900 + i * 180,
        freqEnd: 480,
        q: 2.1,
        gain: 0.14,
        delay: i * 0.065
      });
    }
    this.playTone(190, 'triangle', 0.07, 0.09, 0.26, 95);
  },

  coinClink() {
    this.playTone(1480, 'sine', 0.09, 0.09, 0, 1520);
    this.playTone(2180, 'triangle', 0.14, 0.06, 0.035, 2120);
  }
};

export function initAudioToggle() {
  const btn = document.getElementById('btn-sound-toggle');
  if (!btn) return;
  btn.addEventListener('click', () => {
    soundFX.muted = !soundFX.muted;
    btn.classList.toggle('is-muted', soundFX.muted);
    btn.title = soundFX.muted ? 'Sound Effects: Off' : 'Sound Effects: On';
    const icon = document.getElementById('sound-icon');
    const label = document.getElementById('sound-label');
    if (icon) icon.innerHTML = soundFX.muted ? SVG_SPEAKER_OFF : SVG_SPEAKER_ON;
    if (label) label.textContent = soundFX.muted ? 'Muted' : 'SFX On';
  });
}
