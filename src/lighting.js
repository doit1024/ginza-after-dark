// Independent 7-Light Controller, Startup Animations (Section 10),
// Dynamic Light Orb (Section 11), and Traffic Signal State Machine (Section 16)
import { clamp, fbm1D, hash1D, lerp, noise1D, smoothstep } from './utils/prng.js';

export class LightingSystem {
  constructor(scene) {
    this.scene = scene;
    this.naturalFlicker = true;
    this.reducedMotion = false;

    this.lights = scene.lights.map((cfg, idx) => ({
      id: cfg.id,
      index: idx,
      cfg,
      enabled: true,
      brightness: cfg.defaultBrightness ?? 1.0,
      // Smoothly animated internal value
      currentLevel: cfg.defaultBrightness ?? 1.0,
      targetLevel: cfg.defaultBrightness ?? 1.0,
      // Startup animation state
      starting: false,
      startElapsed: 0,
      startDelay: 0,
      effectiveIntensity: cfg.defaultBrightness ?? 1.0,
      tint: [1.0, 1.0, 1.0],
    }));

    // Flat GPU upload arrays (zero per-frame allocations)
    this.effectiveArray = new Float32Array(7);
    this.tintArray = new Float32Array(21);
    this.worldPosArray = new Float32Array(21);
    this.colorArray = new Float32Array(21);

    scene.lights.forEach((l, i) => {
      this.worldPosArray[i * 3] = l.worldPosition[0];
      this.worldPosArray[i * 3 + 1] = l.worldPosition[1];
      this.worldPosArray[i * 3 + 2] = l.worldPosition[2];
      this.colorArray[i * 3] = l.color[0];
      this.colorArray[i * 3 + 1] = l.color[1];
      this.colorArray[i * 3 + 2] = l.color[2];
    });

    // Dynamic movable light orb (Section 11)
    this.orb = {
      enabled: false,
      visible: true,
      intensity: 1.15,
      color: [1.0, 0.84, 0.62],
      uv: [0.54, 0.68],
      worldPos: new Float32Array([0.45, 1.25, -7.2]),
      targetWorldPos: [0.45, 1.25, -7.2],
      depthOffset: 1.35, // float slightly in front of struck surface
    };

    // Traffic signal (Section 16)
    const ts = scene.trafficSignal || {};
    this.trafficSignal = {
      enabled: Boolean(ts.enabled),
      intensity: 0.85,
      cycle: ts.cycleSeconds || { green: 11.0, yellow: 2.6, red: 12.0 },
      stateUniform: new Float32Array([ts.enabled ? 1 : 0, 2, 0.85, 0]),
    };

    this.update(0, 0);
  }

  setLightEnabled(index, enabled, useStartupAnim = true) {
    const l = this.lights[index];
    if (!l) return;
    const wasOff = !l.enabled || l.currentLevel < 0.05;
    l.enabled = Boolean(enabled);
    l.targetLevel = l.enabled ? l.brightness : 0.0;
    if (l.enabled && wasOff && useStartupAnim) {
      l.starting = true;
      l.startElapsed = 0;
      l.startDelay = 0;
    } else if (!l.enabled) {
      l.starting = false;
    }
  }

  setLightBrightness(index, value) {
    const l = this.lights[index];
    if (!l) return;
    l.brightness = clamp(value, 0, l.cfg.maxBrightness ?? 2.0);
    if (l.enabled) {
      l.targetLevel = l.brightness;
    }
  }

  setAllLights(enabled, useStartupAnim = false) {
    for (let i = 0; i < this.lights.length; i++) {
      this.setLightEnabled(i, enabled, useStartupAnim);
    }
  }

  triggerSequentialIgnition() {
    for (let i = 0; i < this.lights.length; i++) {
      const l = this.lights[i];
      l.enabled = true;
      if (l.brightness < 0.1) l.brightness = 1.0;
      l.currentLevel = 0.0;
      l.targetLevel = l.brightness;
      l.starting = true;
      l.startElapsed = 0;
      l.startDelay = l.cfg.startupDelay ?? i * 0.9;
    }
  }

  setOrbFromUV(u, v, depthFloat01, imgW, imgH) {
    this.orb.uv[0] = clamp(u, 0.03, 0.97);
    this.orb.uv[1] = clamp(v, 0.05, 0.96);

    const cam = this.scene.camera;
    const ix = clamp(Math.floor(this.orb.uv[0] * imgW), 0, imgW - 1);
    const iy = clamp(Math.floor(this.orb.uv[1] * imgH), 0, imgH - 1);
    const d01 = depthFloat01 ? depthFloat01[iy * imgW + ix] : 0.45;
    const surfaceZ = cam.nearMeters * Math.pow(cam.farMeters / cam.nearMeters, clamp(d01, 0, 1));
    // Place orb slightly in front of the geometry (bounded to street canyon depth)
    const orbZ = clamp(surfaceZ - this.orb.depthOffset, 2.8, 19.5);
    const tanHalfY = Math.tan((cam.fovYDegrees * Math.PI) / 360.0);
    const aspect = imgW / imgH;
    const ndcX = this.orb.uv[0] * 2 - 1;
    const ndcY = 1 - this.orb.uv[1] * 2;
    const wx = ndcX * tanHalfY * aspect * orbZ;
    const wy = Math.max(0.42, cam.heightMeters + ndcY * tanHalfY * orbZ);
    this.orb.targetWorldPos[0] = wx;
    this.orb.targetWorldPos[1] = wy;
    this.orb.targetWorldPos[2] = -orbZ;
  }

  _evalStartup(l, t) {
    const kind = l.cfg.startupAnimation;
    const reduced = this.reducedMotion;
    let mul = 1.0;
    let tintR = 1.0, tintG = 1.0, tintB = 1.0;
    let done = false;

    if (kind === 'street_lamp') {
      // Gradual sodium/HID warm-up with slight cool->warm neutral shift (2.6s)
      const p = clamp(t / 2.6, 0, 1);
      mul = smoothstep(0.0, 1.0, Math.pow(p, 0.85));
      tintR = lerp(1.06, 1.0, p);
      tintG = lerp(0.84, 1.0, p);
      tintB = lerp(0.68, 1.0, p);
      done = t >= 2.6;
    } else if (kind === 'izakaya') {
      // Soft tungsten filament warm ramp (1.1s)
      const p = clamp(t / 1.1, 0, 1);
      mul = smoothstep(0.0, 1.0, p);
      tintR = lerp(1.12, 1.0, p);
      tintG = lerp(0.82, 1.0, p);
      tintB = lerp(0.65, 1.0, p);
      done = t >= 1.1;
    } else if (kind === 'convenience_store') {
      // Brief fluorescent ballast startup: 2 quick blinks then clean stabilization (1.25s)
      if (reduced) {
        mul = smoothstep(0.0, 0.6, t);
        done = t >= 0.6;
      } else {
        if (t < 0.08) mul = 0.0;
        else if (t < 0.16) mul = 0.72;
        else if (t < 0.28) mul = 0.14;
        else if (t < 0.37) mul = 0.92;
        else if (t < 0.45) mul = 0.42;
        else mul = lerp(0.85, 1.0, smoothstep(0.45, 0.95, t));
        tintB = lerp(1.06, 1.0, clamp(t / 0.9, 0, 1));
        done = t >= 1.15;
      }
    } else if (kind === 'neon_sign') {
      // Irregular neon transformer ignition with realistic multi-pulse stutter (1.8s)
      if (reduced) {
        mul = smoothstep(0.0, 0.85, t);
        done = t >= 0.85;
      } else {
        if (t < 0.10) mul = 0.0;
        else if (t < 0.17) mul = 0.65;
        else if (t < 0.30) mul = 0.08;
        else if (t < 0.38) mul = 0.95;
        else if (t < 0.48) mul = 0.20;
        else if (t < 0.56) mul = 0.82;
        else if (t < 0.66) mul = 0.48;
        else mul = lerp(0.82, 1.0, smoothstep(0.66, 1.45, t));
        done = t >= 1.55;
      }
    } else if (kind === 'boutique') {
      // Smooth premium architectural dimmer ramp (1.8s, zero flicker)
      const p = clamp(t / 1.8, 0, 1);
      mul = p * p * (3 - 2 * p);
      done = t >= 1.8;
    } else if (kind === 'vending_machine') {
      // Fast electronic LED/display boot (0.75s)
      if (t < 0.12) mul = 0.35 * (t / 0.12);
      else if (t < 0.24) mul = 0.35 + 0.45 * smoothstep(0.12, 0.24, t);
      else mul = 0.80 + 0.20 * smoothstep(0.24, 0.65, t);
      tintB = lerp(1.08, 1.0, clamp(t / 0.65, 0, 1));
      done = t >= 0.7;
    } else {
      // Distant alley lamp: delayed slow warm glow (2.4s)
      const p = clamp((t - 0.35) / 2.0, 0, 1);
      mul = smoothstep(0.0, 1.0, p);
      tintR = lerp(1.08, 1.0, p);
      tintG = lerp(0.88, 1.0, p);
      done = t >= 2.4;
    }

    return { mul, tintR, tintG, tintB, done };
  }

  _evalAmbientModulation(l, time) {
    if (!this.naturalFlicker || l.currentLevel < 0.02) {
      return { mul: 1.0, tintR: 1.0, tintG: 1.0, tintB: 1.0 };
    }
    const kind = l.cfg.startupAnimation;
    const ampScale = this.reducedMotion ? 0.25 : 1.0;

    if (kind === 'izakaya') {
      // Subtle warm lantern/incandescent breathing
      const n = (fbm1D(time * 2.1, 201, 3) - 0.5) * 0.065 * ampScale;
      const warmDim = clamp(1.0 - l.currentLevel, 0, 0.7);
      return {
        mul: 1.0 + n,
        tintR: 1.0 + warmDim * 0.10,
        tintG: 1.0 - warmDim * 0.06,
        tintB: 1.0 - warmDim * 0.16,
      };
    }
    if (kind === 'neon_sign') {
      // Restrained neon tube shimmer + occasional subtle micro-dip
      const base = (noise1D(time * 7.5, 409) - 0.5) * 0.045 * ampScale;
      const rareTick = Math.floor(time * 2.4);
      const dipGate = hash1D(rareTick, 419) > 0.935 ? 1.0 : 0.0;
      const dipEnv = Math.sin(clamp((time * 2.4 - rareTick) * Math.PI, 0, Math.PI));
      const dip = this.reducedMotion ? 0.0 : dipGate * dipEnv * 0.18;
      return { mul: Math.max(0.65, 1.0 + base - dip), tintR: 1.0, tintG: 1.0, tintB: 1.0 };
    }
    if (kind === 'convenience_store') {
      const hum = (noise1D(time * 12.0, 307) - 0.5) * 0.015 * ampScale;
      return { mul: 1.0 + hum, tintR: 1.0, tintG: 1.0, tintB: 1.0 };
    }
    if (kind === 'vending_machine') {
      // Low-frequency electronic display modulation
      const mod = Math.sin(time * 1.45) * 0.016 * ampScale + (noise1D(time * 3.8, 601) - 0.5) * 0.014 * ampScale;
      return { mul: 1.0 + mod, tintR: 1.0, tintG: 1.0, tintB: 1.0 };
    }
    if (kind === 'distant_alley') {
      const haze = (fbm1D(time * 1.3, 709, 2) - 0.5) * 0.075 * ampScale;
      return { mul: 1.0 + haze, tintR: 1.0, tintG: 1.0, tintB: 1.0 };
    }
    // Street lamp & luxury boutique stay calm and rock-steady
    return { mul: 1.0, tintR: 1.0, tintG: 1.0, tintB: 1.0 };
  }

  update(dt, time) {
    const smoothRate = 1.0 - Math.exp(-dt * 5.2);

    for (let i = 0; i < this.lights.length; i++) {
      const l = this.lights[i];
      let tintR = 1.0, tintG = 1.0, tintB = 1.0;

      if (l.starting) {
        l.startElapsed += dt;
        const tLocal = l.startElapsed - l.startDelay;
        if (tLocal < 0) {
          l.currentLevel = 0.0;
        } else {
          const st = this._evalStartup(l, tLocal);
          l.currentLevel = l.brightness * st.mul;
          tintR *= st.tintR;
          tintG *= st.tintG;
          tintB *= st.tintB;
          if (st.done) {
            l.starting = false;
            l.currentLevel = l.targetLevel;
          }
        }
      } else {
        l.currentLevel += (l.targetLevel - l.currentLevel) * (dt > 0 ? smoothRate : 1.0);
        if (Math.abs(l.targetLevel - l.currentLevel) < 0.0004) {
          l.currentLevel = l.targetLevel;
        }
      }

      const amb = this._evalAmbientModulation(l, time);
      const eff = Math.max(0, l.currentLevel * amb.mul);
      l.effectiveIntensity = eff;
      l.tint[0] = tintR * amb.tintR;
      l.tint[1] = tintG * amb.tintG;
      l.tint[2] = tintB * amb.tintB;

      this.effectiveArray[i] = eff;
      this.tintArray[i * 3] = l.tint[0];
      this.tintArray[i * 3 + 1] = l.tint[1];
      this.tintArray[i * 3 + 2] = l.tint[2];
    }

    // Smoothly interpolate dynamic light orb 3D position
    const orbLerp = dt > 0 ? 1.0 - Math.exp(-dt * 12.0) : 1.0;
    this.orb.worldPos[0] += (this.orb.targetWorldPos[0] - this.orb.worldPos[0]) * orbLerp;
    this.orb.worldPos[1] += (this.orb.targetWorldPos[1] - this.orb.worldPos[1]) * orbLerp;
    this.orb.worldPos[2] += (this.orb.targetWorldPos[2] - this.orb.worldPos[2]) * orbLerp;

    // Update optional traffic signal timed state machine (Green -> Yellow -> Red)
    const ts = this.trafficSignal;
    const totalCycle = ts.cycle.green + ts.cycle.yellow + ts.cycle.red;
    const phase = (time + 14.0) % totalCycle; // starts on red/transition naturally
    let stateIdx = 0; // green
    if (phase < ts.cycle.green) stateIdx = 0;
    else if (phase < ts.cycle.green + ts.cycle.yellow) stateIdx = 1;
    else stateIdx = 2;

    ts.stateUniform[0] = ts.enabled ? 1.0 : 0.0;
    ts.stateUniform[1] = stateIdx;
    ts.stateUniform[2] = ts.intensity;
    ts.stateUniform[3] = time;
  }

  getTotalArtificialEnergy() {
    let sum = 0;
    for (let i = 0; i < 7; i++) sum += this.effectiveArray[i];
    return sum / 7.0;
  }
}
