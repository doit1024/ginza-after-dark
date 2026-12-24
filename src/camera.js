// Camera Simulation & Clamped Motion Controller (Sections 17 & 22)
import { clamp } from './utils/prng.js';

export const CAMERA_MODES = {
  cinematic: 0,
  film: 1,
  cctv: 2,
  neutral: 3,
};

export class CameraSystem {
  constructor(scene) {
    this.scene = scene;
    this.mode = 'cinematic';
    this.exposure = 0.0;       // EV (-1.5 .. +1.5)
    this.whiteBalance = 0.0;   // -1 .. +1
    this.bloom = 0.55;         // 0 .. 1.5
    this.grain = 0.42;         // 0 .. 1.5
    this.vignette = 0.42;      // 0 .. 1.0
    this.dofAmount = 0.25;     // 0 .. 1.0
    this.focusDistance = scene.camera?.focusDistanceMeters ?? 6.0;
    this.reducedMotion = false;

    // Optional subtle clamped motion (Section 22 — default viewpoint fixed)
    this.breathingEnabled = false;
    this.parallaxEnabled = false;
    this.zoom = 1.0; // 1.0 .. 1.08
    this._pointerNdc = [0, 0];
    this._smoothPointer = [0, 0];
    this.motionUniform = new Float32Array([0, 0, 1.0, 0]);

    // True CCTV 15 FPS simulation state (Section 17)
    this.cctvFps = 15.0;
    this.cctvWidth = 640;
    this.cctvHeight = 360;
    this.cctvTimestampEnabled = true;
    this._cctvAccum = 1.0; // force initial frame
    this.cctvShouldUpdateFrame = true;
    this.cctvFrameCount = 0;
    this.cctvSampledTime = 0;

    // Camera intrinsics uniform: (nearM, farM, tanHalfFovY, aspect)
    const cam = scene.camera;
    const tanHalfY = Math.tan((cam.fovYDegrees * Math.PI) / 360.0);
    const aspect = scene.resolution.width / scene.resolution.height;
    this.camParamsUniform = new Float32Array([cam.nearMeters, cam.farMeters, tanHalfY, aspect]);
    this.camHeight = cam.heightMeters;
  }

  getModeIndex() {
    return CAMERA_MODES[this.mode] ?? 0;
  }

  setPointerNormalized(nx, ny) {
    this._pointerNdc[0] = clamp(nx, -1, 1);
    this._pointerNdc[1] = clamp(ny, -1, 1);
  }

  update(dt, time) {
    // CCTV true 15 FPS cadence accumulator
    if (this.mode === 'cctv') {
      const interval = 1.0 / this.cctvFps;
      this._cctvAccum += dt;
      if (this._cctvAccum >= interval) {
        this._cctvAccum %= interval;
        this.cctvShouldUpdateFrame = true;
        this.cctvFrameCount++;
        this.cctvSampledTime = time;
      } else {
        this.cctvShouldUpdateFrame = false;
      }
    } else {
      this._cctvAccum = 1.0;
      this.cctvShouldUpdateFrame = true;
      this.cctvSampledTime = time;
    }

    // Clamped subtle camera motion (disabled in neutral & CCTV modes, strictly clamped to avoid exposing unavailable geometry)
    if (this.mode === 'neutral' || this.mode === 'cctv') {
      this.motionUniform[0] = 0;
      this.motionUniform[1] = 0;
      this.motionUniform[2] = 1.0;
      this.motionUniform[3] = 0;
      return;
    }

    const damp = dt > 0 ? 1.0 - Math.exp(-dt * 4.0) : 1.0;
    this._smoothPointer[0] += (this._pointerNdc[0] - this._smoothPointer[0]) * damp;
    this._smoothPointer[1] += (this._pointerNdc[1] - this._smoothPointer[1]) * damp;

    let panX = 0;
    let panY = 0;
    let zoom = clamp(this.zoom, 1.0, 1.08);
    let parallax = 0;

    if (this.breathingEnabled && !this.reducedMotion) {
      panX += Math.sin(time * 0.31) * 0.0028;
      panY += Math.cos(time * 0.23) * 0.0022;
      zoom = Math.max(zoom, 1.012 + Math.sin(time * 0.19) * 0.004);
      parallax = Math.max(parallax, 0.7);
    }

    if (this.parallaxEnabled && !this.reducedMotion) {
      panX += this._smoothPointer[0] * 0.0075;
      panY += this._smoothPointer[1] * 0.0055;
      zoom = Math.max(zoom, 1.022);
      parallax = 1.0;
    }

    // Strictly clamp pan inside available overscan margin so no borders ever tear
    const maxMargin = Math.max(0, (zoom - 1.0) * 0.42);
    this.motionUniform[0] = clamp(panX, -maxMargin, maxMargin);
    this.motionUniform[1] = clamp(panY, -maxMargin, maxMargin);
    this.motionUniform[2] = zoom;
    this.motionUniform[3] = parallax;
  }

  getSimulatedCCTVTimestamp(elapsedSec) {
    // Local simulated midnight Tokyo time starting at 23:45:00
    const baseSec = 23 * 3600 + 45 * 60 + Math.floor(elapsedSec);
    const hh = String(Math.floor(baseSec / 3600) % 24).padStart(2, '0');
    const mm = String(Math.floor((baseSec % 3600) / 60)).padStart(2, '0');
    const ss = String(baseSec % 60).padStart(2, '0');
    return `GINZA-CHUO CAM-04  SIMULATED LOCAL  2026-10-14 ${hh}:${mm}:${ss}  15FPS 640x360`;
  }
}
