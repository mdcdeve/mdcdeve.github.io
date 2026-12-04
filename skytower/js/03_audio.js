'use strict';

// =========================================================================
  // 2. PROCEDURAL WEB AUDIO ENGINE
  // =========================================================================
  class AudioEngine {
    constructor() {
      this.ctx = null;
      this.muted = false;
      this.sfxVol = 0.75;
      this.ambVol = 0.55;
      this.bgmVol = 0.45;
      this.bgmEnabled = true;
      this.bgmTimer = null;
      this.bgmStep = 0;
      this.useGithubWav = true;
      this.sfxBase = 'https://mdcdeve.github.io/skytower/assets/sfx/';
      this.sfxApiUrl = 'https://api.github.com/repos/mdcdeve/mdcdeve.github.io/contents/skytower/assets/sfx';
      this.wavBuffers = {};
      this.customSfxFiles = [];
      this.customSlotMap = {};
      try {
        const saved = localStorage.getItem('skytower_sfx_map_v1');
        if (saved) this.customSlotMap = JSON.parse(saved);
      } catch (e) {}
      this.ambientGain = null;
      this.ambientFilter = null;
      this.elevHumGain = null;
      this.rainGain = null;
      this.initialized = false;
      this.lastDing = 0;
      this.lastDoor = 0;
    }

    init() {
      if (this.initialized) {
        if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
        return;
      }
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        this.ctx = new AudioCtx();
        this.initialized = true;

        // 1. Warm City & Lobby Chatter Hum
        const bufferSize = this.ctx.sampleRate * 2;
        const buf = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
        const data = buf.getChannelData(0);
        let b0 = 0, b1 = 0, b2 = 0;
        for (let i = 0; i < bufferSize; i++) {
          const white = Math.random() * 2 - 1;
          b0 = 0.997 * b0 + white * 0.029;
          b1 = 0.985 * b1 + white * 0.032;
          b2 = 0.950 * b2 + white * 0.048;
          data[i] = (b0 + b1 + b2) * 0.16;
        }
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 280;
        this.ambientFilter = filter;
        this.ambientGain = this.ctx.createGain();
        this.ambientGain.gain.value = this.muted ? 0 : 0.04 * this.ambVol;
        src.connect(filter);
        filter.connect(this.ambientGain);
        this.ambientGain.connect(this.ctx.destination);
        src.start();

        // 1b. Subtle Mechanical Elevator Motor/Cable Hum (fades in when cars move & zoomed in!)
        const hOsc = this.ctx.createOscillator();
        hOsc.type = 'triangle';
        hOsc.frequency.value = 96;
        const hFlt = this.ctx.createBiquadFilter();
        hFlt.type = 'lowpass';
        hFlt.frequency.value = 180;
        this.elevHumGain = this.ctx.createGain();
        this.elevHumGain.gain.value = 0;
        hOsc.connect(hFlt);
        hFlt.connect(this.elevHumGain);
        this.elevHumGain.connect(this.ctx.destination);
        hOsc.start();

        // 2. Dynamic Rain Ambient Layer (faded in during rainy weather)
        const rainBuf = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
        const rData = rainBuf.getChannelData(0);
        let rlp = 0;
        for (let i = 0; i < bufferSize; i++) {
          rlp = 0.78 * rlp + 0.22 * (Math.random() * 2 - 1);
          rData[i] = rlp * 0.28;
        }
        const rSrc = this.ctx.createBufferSource();
        rSrc.buffer = rainBuf;
        rSrc.loop = true;
        const rFilter = this.ctx.createBiquadFilter();
        rFilter.type = 'bandpass';
        rFilter.frequency.value = 1100;
        this.rainGain = this.ctx.createGain();
        this.rainGain.gain.value = 0;
        rSrc.connect(rFilter);
        rFilter.connect(this.rainGain);
        this.rainGain.connect(this.ctx.destination);
        rSrc.start();

        this.preloadGithubWavs();
        this.startBGM();
      } catch (e) {}
    }

    startBGM() {
      if (this.bgmTimer) return;
      const prog = [
        { bass: 130.81, notes: [261.63, 329.63, 392.00, 493.88, 587.33] }, // Cmaj9
        { bass: 110.00, notes: [220.00, 261.63, 329.63, 392.00, 493.88] }, // Am9
        { bass: 146.83, notes: [293.66, 349.23, 440.00, 523.25, 659.25] }, // Dm9
        { bass: 98.00,  notes: [246.94, 349.23, 392.00, 440.00, 659.25] }, // G13
        { bass: 164.81, notes: [329.63, 392.00, 493.88, 587.33] },         // Em7
        { bass: 110.00, notes: [220.00, 277.18, 329.63, 392.00] },         // A7
        { bass: 146.83, notes: [293.66, 349.23, 440.00, 523.25] },         // Dm7
        { bass: 98.00,  notes: [246.94, 329.63, 349.23, 440.00] },         // G9
      ];
      const playBar = () => {
        if (this.muted || !this.bgmEnabled || !this.ctx || this.ctx.state !== 'running' || this.bgmVol <= 0.01) return;
        const bar = prog[this.bgmStep % prog.length];
        this.bgmStep++;
        const vol = 0.042 * this.bgmVol;
        // Soft Rhodes chord
        bar.notes.forEach((f, idx) => {
          this.playRawNote(f, 'sine', 1.85, vol * 0.65, idx * 0.035);
          this.playRawNote(f * 2, 'triangle', 0.45, vol * 0.14, idx * 0.035);
        });
        // Warm upright bass (2 beats)
        this.playRawNote(bar.bass, 'triangle', 0.85, vol * 1.45, 0);
        this.playRawNote(bar.bass * 1.122, 'triangle', 0.85, vol * 1.25, 0.95);
        // Gentle melodic Rhodes motif on alternating bars
        if (this.bgmStep % 2 === 1) {
          const mel = bar.notes[bar.notes.length - 1] * 1.5;
          this.playRawNote(mel, 'sine', 0.55, vol * 0.45, 0.5);
          this.playRawNote(mel * 0.89, 'sine', 0.65, vol * 0.4, 1.15);
        }
      };
      playBar();
      this.bgmTimer = setInterval(playBar, 1950);
    }

    playRawNote(freq, type, duration, gainVal, delay = 0) {
      if (!this.ctx || this.ctx.state !== 'running') return;
      try {
        const now = this.ctx.currentTime + delay;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, now);
        g.gain.setValueAtTime(0.0005, now);
        g.gain.linearRampToValueAtTime(Math.max(0.001, gainVal), now + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0005, now + duration);
        osc.connect(g);
        g.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + duration + 0.02);
      } catch (e) {}
    }

    loadWavFile(slotKey, filename) {
      if (!this.ctx) return Promise.resolve(false);
      return fetch(`${this.sfxBase}${filename}`)
        .then(r => r.ok ? r.arrayBuffer() : null)
        .then(ab => ab ? this.ctx.decodeAudioData(ab) : null)
        .then(decoded => {
          if (decoded) { this.wavBuffers[slotKey] = decoded; return true; }
          return false;
        })
        .catch(() => false);
    }

    setCustomSlot(slotKey, filename) {
      if (!filename) {
        delete this.customSlotMap[slotKey];
        this.loadWavFile(slotKey, `${slotKey}.wav`);
      } else {
        this.customSlotMap[slotKey] = filename;
        this.loadWavFile(slotKey, filename);
      }
      try { localStorage.setItem('skytower_sfx_map_v1', JSON.stringify(this.customSlotMap)); } catch (e) {}
    }

    previewRemoteWav(filename) {
      if (!this.ctx) this.init();
      if (!this.ctx) return;
      const key = `__preview_${filename}`;
      if (this.wavBuffers[key]) {
        this.playWavIfReady(key, 0.6);
        return;
      }
      this.loadWavFile(key, filename).then(ok => {
        if (ok) this.playWavIfReady(key, 0.6);
      });
    }

    fetchGithubSfxList() {
      return fetch(this.sfxApiUrl)
        .then(r => r.ok ? r.json() : [])
        .then(list => {
          if (Array.isArray(list)) {
            this.customSfxFiles = list.map(x => x.name).filter(n => n && n.toLowerCase().endsWith('.wav')).sort();
          }
          return this.customSfxFiles;
        })
        .catch(() => this.customSfxFiles);
    }

    preloadGithubWavs() {
      if (!this.useGithubWav || !this.ctx) return;
      const names = [
        'elevator_ding_up', 'elevator_ding_down', 'elevator_doors',
        'build_thud', 'demolish_boom', 'cash_register', 'star_fanfare',
        'fire_alarm', 'bomb_beep', 'morning_birds', 'evening_crickets',
        'metro_horn', 'ui_click'
      ];
      for (const name of names) {
        const targetFile = this.customSlotMap[name] || `${name}.wav`;
        this.loadWavFile(name, targetFile);
      }
    }

    playWavIfReady(name, gainScale = 0.5) {
      if (!this.useGithubWav || !this.wavBuffers[name] || !this.ctx || this.ctx.state !== 'running') return false;
      try {
        const src = this.ctx.createBufferSource();
        src.buffer = this.wavBuffers[name];
        const g = this.ctx.createGain();
        g.gain.value = gainScale * this.sfxVol;
        src.connect(g);
        g.connect(this.ctx.destination);
        src.start();
        return true;
      } catch (e) { return false; }
    }

    setZoom(zoom) {
      if (!this.ambientGain || !this.ctx || this.muted) return;
      const target = Math.max(0.012, Math.min(0.08, (0.02 + zoom * 0.022) * this.ambVol));
      this.ambientGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.2);
    }

    updateDynamicMix(zoom, camY, activeAgents, movingCars) {
      if (!this.ctx || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      if (this.muted) {
        if (this.elevHumGain) this.elevHumGain.gain.setTargetAtTime(0, now, 0.15);
        return;
      }
      if (this.ambientGain && this.ambientFilter) {
        const crowdFactor = Math.min(1, activeAgents / 80);
        const altFactor = Math.max(0, Math.min(1, camY / 45));
        const gTarget = Math.max(0.01, Math.min(0.095, (0.018 + zoom * 0.02 + crowdFactor * 0.028 * (1 - altFactor * 0.5)) * this.ambVol));
        const fTarget = 220 + (1 - altFactor) * (180 + crowdFactor * 260) + altFactor * 420;
        this.ambientGain.gain.setTargetAtTime(gTarget, now, 0.3);
        this.ambientFilter.frequency.setTargetAtTime(fTarget, now, 0.3);
      }
      if (this.elevHumGain) {
        const hTarget = movingCars > 0 ? Math.min(0.032, (0.008 + movingCars * 0.004) * Math.min(1.3, zoom) * this.ambVol) : 0;
        this.elevHumGain.gain.setTargetAtTime(hTarget, now, 0.22);
      }
    }

    setWeather(weather) {
      if (!this.rainGain || !this.ctx) return;
      const target = (!this.muted && weather === 'rainy') ? 0.08 * this.ambVol : 0;
      this.rainGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.5);
    }

    toggleMute() {
      this.muted = !this.muted;
      if (this.ambientGain && this.ctx) {
        this.ambientGain.gain.setTargetAtTime(this.muted ? 0 : 0.04 * this.ambVol, this.ctx.currentTime, 0.1);
      }
      if (this.rainGain && this.ctx && this.muted) {
        this.rainGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1);
      }
      return this.muted;
    }

    playTone(freq, type, duration, gainVal, slideTo = null, delay = 0) {
      if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
      try {
        const now = this.ctx.currentTime + delay;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, now);
        if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, now + duration);
        gain.gain.setValueAtTime(Math.max(0.001, gainVal * this.sfxVol), now);
        gain.gain.exponentialRampToValueAtTime(0.0008, now + duration);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + duration);
      } catch (e) {}
    }

    playNoiseBurst(duration, gainVal, filterFreq = 1200, delay = 0) {
      if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
      try {
        const now = this.ctx.currentTime + delay;
        const len = Math.max(1, Math.floor(this.ctx.sampleRate * duration));
        const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const d = buf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        const flt = this.ctx.createBiquadFilter();
        flt.type = 'bandpass';
        flt.frequency.value = filterFreq;
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(Math.max(0.001, gainVal * this.sfxVol), now);
        g.gain.exponentialRampToValueAtTime(0.0008, now + duration);
        src.connect(flt);
        flt.connect(g);
        g.connect(this.ctx.destination);
        src.start(now);
      } catch (e) {}
    }

    playClick() {
      if (this.muted) return;
      if (this.playWavIfReady('ui_click', 0.35)) return;
      this.playTone(1150, 'triangle', 0.035, 0.06, 520);
    }

    playBuild() {
      if (this.muted) return;
      if (this.playWavIfReady('build_thud', 0.55)) return;
      this.playTone(155, 'triangle', 0.14, 0.18, 46);
      this.playNoiseBurst(0.05, 0.08, 1800, 0.04);
      this.playTone(340, 'sine', 0.07, 0.06, 500, 0.045);
    }

    playDemolish() {
      if (this.muted) return;
      if (this.playWavIfReady('demolish_boom', 0.6)) return;
      this.playTone(105, 'sawtooth', 0.25, 0.14, 32);
      this.playNoiseBurst(0.32, 0.16, 480, 0.02);
    }

    playDing(dir = 1) {
      if (this.muted) return;
      const now = performance.now();
      if (now - this.lastDing < 420) return;
      this.lastDing = now;
      const key = dir >= 0 ? 'elevator_ding_up' : 'elevator_ding_down';
      if (this.playWavIfReady(key, 0.35)) return;
      const f1 = dir >= 0 ? 1046.5 : 1318.5;
      const f2 = dir >= 0 ? 1318.5 : 1046.5;
      this.playTone(f1, 'sine', 0.32, 0.055);
      this.playTone(f1 * 2.76, 'sine', 0.14, 0.015);
      this.playTone(f2, 'sine', 0.38, 0.055, null, 0.1);
    }

    playDoors() {
      if (this.muted) return;
      const now = performance.now();
      if (now - this.lastDoor < 650) return;
      this.lastDoor = now;
      if (this.playWavIfReady('elevator_doors', 0.28)) return;
      this.playNoiseBurst(0.22, 0.045, 950);
    }

    playCash() {
      if (this.muted) return;
      if (this.playWavIfReady('cash_register', 0.5)) return;
      this.playNoiseBurst(0.05, 0.07, 2400);
      this.playTone(1760, 'sine', 0.22, 0.07, null, 0.05);
      this.playTone(2349.3, 'sine', 0.32, 0.08, null, 0.11);
    }

    playStarUp() {
      if (this.muted) return;
      if (this.playWavIfReady('star_fanfare', 0.55)) return;
      [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => {
        this.playTone(f, 'triangle', 0.42, 0.1, null, i * 0.085);
      });
    }

    playAlarm() {
      if (this.muted) return;
      if (this.playWavIfReady('fire_alarm', 0.5)) return;
      [0, 0.24, 0.48].forEach(d => {
        this.playTone(760, 'sawtooth', 0.16, 0.08, 600, d);
      });
    }

    playBombBeep() {
      if (this.muted) return;
      if (this.playWavIfReady('bomb_beep', 0.45)) return;
      this.playTone(1480, 'square', 0.11, 0.06, null, 0);
      this.playTone(1480, 'square', 0.11, 0.06, null, 0.2);
    }

    playMorningBirds() {
      if (this.muted) return;
      if (this.playWavIfReady('morning_birds', 0.4)) return;
      this.playTone(2400, 'sine', 0.11, 0.04, 3400, 0.0);
      this.playTone(2900, 'sine', 0.10, 0.035, 2200, 0.16);
      this.playTone(2600, 'sine', 0.12, 0.04, 3600, 0.34);
    }

    playEveningCrickets() {
      if (this.muted) return;
      if (this.playWavIfReady('evening_crickets', 0.35)) return;
      [0, 0.07, 0.14, 0.38, 0.45].forEach(d => {
        this.playTone(4100, 'sine', 0.045, 0.025, 4250, d);
      });
    }

    playMetro() {
      if (this.muted) return;
      if (this.playWavIfReady('metro_horn', 0.45)) return;
      this.playNoiseBurst(0.65, 0.09, 260);
      this.playTone(165, 'sawtooth', 0.38, 0.055, 155, 0.05);
      this.playTone(207, 'sawtooth', 0.38, 0.045, 198, 0.05);
    }
  }
