// Weather & Procedural Seeded Lightning Controller (Sections 12, 13, 14, 15)
import { clamp, createPRNG } from './utils/prng.js';

export class WeatherSystem {
  constructor(scene) {
    this.scene = scene;
    this.rainIntensity = 0.55;
    this.rainSpeed = 1.0;
    this.windDir = 0.25;       // -1 (left) .. +1 (right)
    this.windStrength = 0.28;  // 0 .. 1
    this.dropSize = 1.0;       // 0.5 .. 1.8
    this.rainVisibility = 0.85;
    this.rippleIntensity = 0.72;
    this.fogDensity = scene.atmosphere?.defaultFogDensity ?? 0.014;

    // Lightning state (Section 15)
    this.autoLightning = false;
    this.autoLightningFreq = 0.25; // 0..1
    this.lightningIntensity = 1.0;
    this.reducedMotion = false;

    this.flashLevel = 0.0;
    this.lightningDir = new Float32Array([0.55, 0.72, -0.42]);
    this.boltSegCount = 0;
    this.boltSegs = new Float32Array(24 * 4);
    this.boltWidth = new Float32Array(24);

    this._rng = createPRNG(23451145);
    this._strikeActive = false;
    this._strikeTime = 0;
    this._strikePattern = [];
    this._nextAutoStrike = 9.0;
    this._thunderCallbacks = [];
    this._pendingThunders = [];
  }

  onThunder(cb) {
    this._thunderCallbacks.push(cb);
  }

  triggerLightning(seedOverride = null) {
    const rng = seedOverride !== null ? createPRNG(seedOverride) : this._rng;
    this._strikeActive = true;
    this._strikeTime = 0;

    // Generate irregular realistic multi-pulse flash envelope (attenuated in reduced-motion)
    if (this.reducedMotion) {
      this._strikePattern = [
        { t0: 0.0, peak: 0.32, dur: 0.35 },
      ];
    } else {
      this._strikePattern = [
        { t0: 0.00, peak: 1.00, dur: 0.11 },
        { t0: 0.13, peak: 0.62, dur: 0.09 },
        { t0: 0.26, peak: 0.84, dur: 0.18 },
        { t0: 0.48, peak: 0.26, dur: 0.34 },
      ];
    }

    // Generate procedural jagged random-walk bolt confined to the upper-right Tokyo sky region
    // Sky gap spans roughly u in [0.835..0.955], v in [0.00..0.38]
    const startX = 0.855 + rng() * 0.085;
    const startY = 0.0;
    let cx = startX;
    let cy = startY;
    let segIdx = 0;

    const mainSteps = 10;
    const branchCandidates = [];
    for (let s = 0; s < mainSteps && segIdx < 16; s++) {
      const nx = clamp(cx + (rng() - 0.48) * 0.028, 0.835, 0.962);
      const ny = cy + 0.028 + rng() * 0.016;
      this.boltSegs[segIdx * 4] = cx;
      this.boltSegs[segIdx * 4 + 1] = cy;
      this.boltSegs[segIdx * 4 + 2] = nx;
      this.boltSegs[segIdx * 4 + 3] = ny;
      this.boltWidth[segIdx] = 0.0024 * (1.0 - s * 0.045);
      if (s >= 2 && s <= 7 && rng() > 0.45) {
        branchCandidates.push({ x: nx, y: ny, dir: rng() > 0.5 ? 1 : -1 });
      }
      cx = nx;
      cy = ny;
      segIdx++;
      if (cy > 0.39) break;
    }

    // Optional jagged secondary branches
    for (const bc of branchCandidates) {
      let bx = bc.x;
      let by = bc.y;
      const bSteps = 2 + Math.floor(rng() * 3);
      for (let k = 0; k < bSteps && segIdx < 24; k++) {
        const nx = clamp(bx + bc.dir * (0.008 + rng() * 0.018), 0.83, 0.968);
        const ny = by + 0.018 + rng() * 0.016;
        this.boltSegs[segIdx * 4] = bx;
        this.boltSegs[segIdx * 4 + 1] = by;
        this.boltSegs[segIdx * 4 + 2] = nx;
        this.boltSegs[segIdx * 4 + 3] = ny;
        this.boltWidth[segIdx] = 0.0012 * (1.0 - k * 0.22);
        bx = nx;
        by = ny;
        segIdx++;
      }
    }
    this.boltSegCount = segIdx;

    // Directional flash vector coming from upper-right sky
    this.lightningDir[0] = 0.48 + (startX - 0.88) * 1.4;
    this.lightningDir[1] = 0.76;
    this.lightningDir[2] = -0.36;

    // Schedule distance-delayed thunder (approx 0.6–2.4 km -> 1.8–6.8s delay, clamped nicely for UX to 0.7–2.8s)
    const distKm = 0.45 + rng() * 1.35;
    const delaySec = 0.55 + distKm * 1.35;
    this._pendingThunders.push({
      remaining: delaySec,
      distanceKm: distKm,
      intensity: this.lightningIntensity,
    });
  }

  update(dt) {
    // Handle scheduled delayed thunder events
    for (let i = this._pendingThunders.length - 1; i >= 0; i--) {
      const th = this._pendingThunders[i];
      th.remaining -= dt;
      if (th.remaining <= 0) {
        this._pendingThunders.splice(i, 1);
        for (const cb of this._thunderCallbacks) cb(th);
      }
    }

    // Automatic lightning timer
    if (this.autoLightning && !this.reducedMotion && this.autoLightningFreq > 0.01) {
      this._nextAutoStrike -= dt;
      if (this._nextAutoStrike <= 0) {
        this.triggerLightning();
        const minGap = 24.0 - this.autoLightningFreq * 18.0; // 6s .. 24s
        this._nextAutoStrike = minGap * (0.65 + this._rng() * 0.85);
      }
    }

    // Evaluate active multi-flash envelope
    if (!this._strikeActive) {
      this.flashLevel = 0.0;
      return;
    }

    this._strikeTime += dt;
    let val = 0;
    let maxEnd = 0;
    for (const p of this._strikePattern) {
      const end = p.t0 + p.dur;
      if (end > maxEnd) maxEnd = end;
      if (this._strikeTime >= p.t0 && this._strikeTime <= end) {
        const u = (this._strikeTime - p.t0) / p.dur;
        const env = u < 0.15 ? u / 0.15 : Math.exp(-(u - 0.15) * 4.5);
        val = Math.max(val, p.peak * env);
      }
    }
    this.flashLevel = val * this.lightningIntensity;
    if (this._strikeTime > maxEnd + 0.08) {
      this._strikeActive = false;
      this.flashLevel = 0.0;
    }
  }
}
