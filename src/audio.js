// Procedural Stereo Environmental Audio Engine — Web Audio API Only (Section 18)
// Generates layered midnight Tokyo rain, asphalt hiss, glass patter, metal drips,
// puddle plops, roadside drainage trickle, canyon wind, delayed thunder,
// occasional distant traffic, and subtle 50Hz East-Japan vending/commercial hum.

import { clamp, createPRNG } from './utils/prng.js';

export class EnvironmentalAudio {
  constructor() {
    this.ctx = null;
    this.enabled = false;
    this.initialized = false;
    this.mediaDest = null;

    // User mixer levels
    this.masterVolume = 0.72;
    this.rainVolume = 0.85;
    this.windVolume = 0.55;
    this.thunderVolume = 0.85;
    this.urbanVolume = 0.60;

    this._rng = createPRNG(11452345);
    this._dripTimer = 0.3;
    this._metalTimer = 0.5;
    this._carTimer = 14.0;
    this._nodes = {};
  }

  async enable() {
    if (!this.initialized) {
      this._buildGraph();
    }
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    this.enabled = true;
    this._ramp(this._nodes.masterGain.gain, this.masterVolume, 0.35);
    return true;
  }

  disable() {
    this.enabled = false;
    if (this.initialized && this.ctx) {
      this._ramp(this._nodes.masterGain.gain, 0.0, 0.3);
    }
  }

  pauseForHidden() {
    if (this.ctx && this.ctx.state === 'running') {
      this.ctx.suspend().catch(() => {});
    }
  }

  resumeIfEnabled() {
    if (this.enabled && this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  getAudioStream() {
    if (!this.initialized) return null;
    return this.mediaDest ? this.mediaDest.stream : null;
  }

  _ramp(param, val, sec = 0.15) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    param.cancelScheduledValues(now);
    param.setTargetAtTime(Math.max(0, val), now, Math.max(0.02, sec * 0.35));
  }

  _createNoiseBuffer(type, seconds = 6.0) {
    const sr = this.ctx.sampleRate;
    const len = Math.floor(sr * seconds);
    const buf = this.ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const out = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      let lastOut = 0;
      for (let i = 0; i < len; i++) {
        const white = this._rng() * 2 - 1;
        if (type === 'white') {
          out[i] = white * 0.65;
        } else if (type === 'pink') {
          // Paul Kellet pink noise approximation
          b0 = 0.99886 * b0 + white * 0.0555179;
          b1 = 0.99332 * b1 + white * 0.0750759;
          b2 = 0.96900 * b2 + white * 0.1538520;
          b3 = 0.86650 * b3 + white * 0.3104856;
          b4 = 0.55000 * b4 + white * 0.5329522;
          b5 = -0.7616 * b5 - white * 0.0168980;
          out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.095;
          b6 = white * 0.115926;
        } else {
          // Brown noise approximation
          lastOut = (lastOut + 0.022 * white) / 1.022;
          out[i] = lastOut * 2.6;
        }
      }
      // Crossfade loop ends seamlessly
      const fade = Math.min(2048, len >> 4);
      for (let i = 0; i < fade; i++) {
        const t = i / fade;
        out[len - fade + i] = out[len - fade + i] * (1 - t) + out[i] * t;
      }
    }
    return buf;
  }

  _loopBuffer(buffer) {
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.start(0, this._rng() * Math.max(0.1, buffer.duration - 0.1));
    return src;
  }

  _buildGraph() {
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC();

    const masterGain = this.ctx.createGain();
    masterGain.gain.value = 0.0;

    // Gentle mastering limiter/compressor to prevent clipping during thunder
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.knee.value = 12;
    comp.ratio.value = 4;
    comp.attack.value = 0.01;
    comp.release.value = 0.25;

    masterGain.connect(comp);
    comp.connect(this.ctx.destination);

    if (this.ctx.createMediaStreamDestination) {
      this.mediaDest = this.ctx.createMediaStreamDestination();
      comp.connect(this.mediaDest);
    }

    const whiteBuf = this._createNoiseBuffer('white', 5.0);
    const pinkBuf = this._createNoiseBuffer('pink', 6.0);
    const brownBuf = this._createNoiseBuffer('brown', 7.0);

    // 1. Rain bus (continuous rain + asphalt hiss + glass patter + drainage trickle)
    const rainBus = this.ctx.createGain();
    rainBus.gain.value = this.rainVolume;
    rainBus.connect(masterGain);

    // 1a. Continuous steady rain bed (pink noise -> LP + warm mid)
    const rainBedSrc = this._loopBuffer(pinkBuf);
    const rainBedLP = this.ctx.createBiquadFilter();
    rainBedLP.type = 'lowpass';
    rainBedLP.frequency.value = 2600;
    const rainBedGain = this.ctx.createGain();
    rainBedGain.gain.value = 0.34;
    rainBedSrc.connect(rainBedLP).connect(rainBedGain).connect(rainBus);

    // 1b. Rain hitting wet asphalt (bandpass white noise hiss)
    const asphaltSrc = this._loopBuffer(whiteBuf);
    const asphaltBP = this.ctx.createBiquadFilter();
    asphaltBP.type = 'bandpass';
    asphaltBP.frequency.value = 3900;
    asphaltBP.Q.value = 0.7;
    const asphaltGain = this.ctx.createGain();
    asphaltGain.gain.value = 0.14;
    asphaltSrc.connect(asphaltBP).connect(asphaltGain).connect(rainBus);

    // 1c. Rain hitting storefront glass (crisp high-band panned slightly center-left)
    const glassSrc = this._loopBuffer(whiteBuf);
    const glassHP = this.ctx.createBiquadFilter();
    glassHP.type = 'bandpass';
    glassHP.frequency.value = 6400;
    glassHP.Q.value = 1.6;
    const glassPan = this.ctx.createStereoPanner();
    glassPan.pan.value = -0.18;
    const glassGain = this.ctx.createGain();
    glassGain.gain.value = 0.055;
    glassSrc.connect(glassHP).connect(glassPan).connect(glassGain).connect(rainBus);

    // 1d. Roadside drainage flow (modulated resonant brown/pink trickle panned lower-left/center)
    const drainSrc = this._loopBuffer(pinkBuf);
    const drainBP = this.ctx.createBiquadFilter();
    drainBP.type = 'bandpass';
    drainBP.frequency.value = 920;
    drainBP.Q.value = 2.4;
    const drainLFO = this.ctx.createOscillator();
    drainLFO.frequency.value = 0.37;
    const drainLFOGain = this.ctx.createGain();
    drainLFOGain.gain.value = 240;
    drainLFO.connect(drainLFOGain).connect(drainBP.frequency);
    drainLFO.start();
    const drainPan = this.ctx.createStereoPanner();
    drainPan.pan.value = -0.25;
    const drainGain = this.ctx.createGain();
    drainGain.gain.value = 0.095;
    drainSrc.connect(drainBP).connect(drainPan).connect(drainGain).connect(rainBus);

    // 2. Wind between Ginza buildings (modulated bandpass brown noise)
    const windBus = this.ctx.createGain();
    windBus.gain.value = this.windVolume;
    windBus.connect(masterGain);

    const windSrc = this._loopBuffer(brownBuf);
    const windBP = this.ctx.createBiquadFilter();
    windBP.type = 'bandpass';
    windBP.frequency.value = 240;
    windBP.Q.value = 1.8;
    const windLFO = this.ctx.createOscillator();
    windLFO.frequency.value = 0.14;
    const windLFOGain = this.ctx.createGain();
    windLFOGain.gain.value = 95;
    windLFO.connect(windLFOGain).connect(windBP.frequency);
    windLFO.start();
    const windPan = this.ctx.createStereoPanner();
    windPan.pan.value = 0.25;
    const windGain = this.ctx.createGain();
    windGain.gain.value = 0.16;
    windSrc.connect(windBP).connect(windPan).connect(windGain).connect(windBus);

    // 3. Urban Ambience Bus (distant city floor + Tokyo 50Hz vending/commercial hum)
    const urbanBus = this.ctx.createGain();
    urbanBus.gain.value = this.urbanVolume;
    urbanBus.connect(masterGain);

    // Distant quiet Tokyo midnight city floor
    const citySrc = this._loopBuffer(brownBuf);
    const cityLP = this.ctx.createBiquadFilter();
    cityLP.type = 'lowpass';
    cityLP.frequency.value = 135;
    const cityGain = this.ctx.createGain();
    cityGain.gain.value = 0.08;
    citySrc.connect(cityLP).connect(cityGain).connect(urbanBus);

    // Subtle East-Japan 50Hz / 100Hz vending machine & commercial transformer hum (panned right toward L6)
    const humOsc1 = this.ctx.createOscillator();
    humOsc1.type = 'sine';
    humOsc1.frequency.value = 50.0; // Tokyo uses 50Hz mains
    const humOsc2 = this.ctx.createOscillator();
    humOsc2.type = 'triangle';
    humOsc2.frequency.value = 100.0;
    const humOsc2Gain = this.ctx.createGain();
    humOsc2Gain.gain.value = 0.22;
    const humLP = this.ctx.createBiquadFilter();
    humLP.type = 'lowpass';
    humLP.frequency.value = 180;
    const humPan = this.ctx.createStereoPanner();
    humPan.pan.value = 0.48;
    const humGain = this.ctx.createGain();
    humGain.gain.value = 0.028;

    humOsc1.connect(humLP);
    humOsc2.connect(humOsc2Gain).connect(humLP);
    humLP.connect(humPan).connect(humGain).connect(urbanBus);
    humOsc1.start();
    humOsc2.start();

    // 4. Thunder Bus
    const thunderBus = this.ctx.createGain();
    thunderBus.gain.value = this.thunderVolume;
    thunderBus.connect(masterGain);

    this._nodes = {
      masterGain,
      rainBus,
      rainBedLP,
      rainBedGain,
      asphaltGain,
      glassGain,
      drainGain,
      windBus,
      windBP,
      windPan,
      windGain,
      urbanBus,
      humGain,
      thunderBus,
      whiteBuf,
      brownBuf,
    };
    this.initialized = true;
  }

  _triggerPuddleDrip(rainIntensity) {
    if (!this.initialized || !this.enabled || rainIntensity < 0.05) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    const pan = this.ctx.createStereoPanner();

    const baseFreq = 620 + this._rng() * 980;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq * 0.85, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.48, now + 0.045);

    const amp = (0.012 + this._rng() * 0.022) * clamp(rainIntensity * 1.1, 0.2, 1.0);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(amp, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);

    pan.pan.value = (this._rng() * 2 - 1) * 0.82;
    osc.connect(g).connect(pan).connect(this._nodes.rainBus);
    osc.start(now);
    osc.stop(now + 0.075);
  }

  _triggerMetalAwningDrop(rainIntensity) {
    if (!this.initialized || !this.enabled || rainIntensity < 0.08) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const bp = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    const pan = this.ctx.createStereoPanner();

    const f = 1450 + this._rng() * 1900;
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(f, now);
    osc.frequency.exponentialRampToValueAtTime(f * 0.72, now + 0.032);
    bp.type = 'bandpass';
    bp.frequency.value = f;
    bp.Q.value = 6.0;

    const amp = (0.008 + this._rng() * 0.014) * clamp(rainIntensity, 0.2, 1.0);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(amp, now + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.042);

    pan.pan.value = -0.55 + this._rng() * 0.9;
    osc.connect(bp).connect(g).connect(pan).connect(this._nodes.rainBus);
    osc.start(now);
    osc.stop(now + 0.05);
  }

  _triggerDistantVehicle() {
    if (!this.initialized || !this.enabled) return;
    const now = this.ctx.currentTime;
    const dur = 5.5 + this._rng() * 3.5;
    const src = this.ctx.createBufferSource();
    src.buffer = this._nodes.brownBuf;
    src.loop = true;

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(140, now);
    lp.frequency.linearRampToValueAtTime(340, now + dur * 0.48);
    lp.frequency.linearRampToValueAtTime(110, now + dur);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.055, now + dur * 0.45);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    const dir = this._rng() > 0.5 ? 1 : -1;
    const pan = this.ctx.createStereoPanner();
    pan.pan.setValueAtTime(-0.85 * dir, now);
    pan.pan.linearRampToValueAtTime(0.85 * dir, now + dur);

    src.connect(lp).connect(g).connect(pan).connect(this._nodes.urbanBus);
    src.start(now);
    src.stop(now + dur + 0.1);
  }

  playThunder({ distanceKm = 0.9, intensity = 1.0 } = {}) {
    if (!this.initialized || !this.enabled) return;
    const now = this.ctx.currentTime;
    const dur = 4.2 + distanceKm * 1.8;
    const atten = clamp((1.15 - distanceKm * 0.32) * intensity, 0.25, 1.1);

    // Rumble layer (brown noise -> sweeping LP)
    const rumble = this.ctx.createBufferSource();
    rumble.buffer = this._nodes.brownBuf;
    rumble.loop = true;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(420 / (1 + distanceKm * 0.6), now);
    lp.frequency.exponentialRampToValueAtTime(68, now + dur);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.65 * atten, now + 0.14);
    g.gain.linearRampToValueAtTime(0.32 * atten, now + 0.55);
    g.gain.linearRampToValueAtTime(0.46 * atten, now + 0.95);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    const pan = this.ctx.createStereoPanner();
    pan.pan.value = 0.22 + (this._rng() - 0.5) * 0.35;

    rumble.connect(lp).connect(g).connect(pan).connect(this._nodes.thunderBus);
    rumble.start(now);
    rumble.stop(now + dur + 0.15);

    // Initial subtle high-mid crackle for closer strikes
    if (distanceKm < 1.1) {
      const crack = this.ctx.createBufferSource();
      crack.buffer = this._nodes.whiteBuf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 680;
      bp.Q.value = 0.9;
      const cg = this.ctx.createGain();
      cg.gain.setValueAtTime(0.0001, now);
      cg.gain.linearRampToValueAtTime(0.22 * atten, now + 0.03);
      cg.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);
      crack.connect(bp).connect(cg).connect(pan).connect(this._nodes.thunderBus);
      crack.start(now);
      crack.stop(now + 0.6);
    }
  }

  update(dt, weather, lighting) {
    if (!this.initialized) return;

    const r = clamp(weather.rainIntensity, 0, 1.5);
    const w = clamp(weather.windStrength, 0, 1.2);

    this._ramp(this._nodes.masterGain.gain, this.enabled ? this.masterVolume : 0, 0.2);
    this._ramp(this._nodes.rainBus.gain, this.rainVolume, 0.2);
    this._ramp(this._nodes.windBus.gain, this.windVolume, 0.2);
    this._ramp(this._nodes.thunderBus.gain, this.thunderVolume, 0.2);
    this._ramp(this._nodes.urbanBus.gain, this.urbanVolume, 0.2);

    // Modulate rain bed & surfaces smoothly with weather controls
    this._ramp(this._nodes.rainBedGain.gain, 0.06 + r * 0.36, 0.25);
    this._ramp(this._nodes.rainBedLP.frequency, 1400 + r * 2200, 0.25);
    this._ramp(this._nodes.asphaltGain.gain, r * 0.19, 0.25);
    this._ramp(this._nodes.glassGain.gain, r * 0.075, 0.25);
    this._ramp(this._nodes.drainGain.gain, clamp(r * 1.15, 0, 1) * 0.11, 0.3);

    // Modulate wind with wind strength & direction
    this._ramp(this._nodes.windGain.gain, 0.03 + w * 0.24, 0.3);
    this._ramp(this._nodes.windBP.frequency, 180 + w * 240, 0.35);
    this._ramp(this._nodes.windPan.pan, clamp(weather.windDir * 0.55, -0.7, 0.7), 0.35);

    // Tie 50Hz electrical hum directly to vending machine (L6 = index 5) + konbini (L3 = index 2) + neon (L4 = index 3)
    const lVending = lighting.effectiveArray[5] || 0;
    const lKonbini = lighting.effectiveArray[2] || 0;
    const lNeon = lighting.effectiveArray[3] || 0;
    const humActivity = clamp(lVending * 0.70 + lKonbini * 0.18 + lNeon * 0.12, 0, 1.3);
    this._ramp(this._nodes.humGain.gain, humActivity * 0.034, 0.3);

    if (!this.enabled) return;

    // Procedural discrete raindrop plops & metal awning ticks
    this._dripTimer -= dt * (0.5 + r * 2.2);
    if (this._dripTimer <= 0) {
      this._triggerPuddleDrip(r);
      this._dripTimer = 0.28 + this._rng() * 0.72;
    }

    this._metalTimer -= dt * (0.4 + r * 1.8);
    if (this._metalTimer <= 0) {
      this._triggerMetalAwningDrop(r);
      this._metalTimer = 0.45 + this._rng() * 1.1;
    }

    // Rare distant muffled Tokyo vehicle pass-by
    this._carTimer -= dt;
    if (this._carTimer <= 0) {
      this._triggerDistantVehicle();
      this._carTimer = 18.0 + this._rng() * 24.0;
    }
  }
}
