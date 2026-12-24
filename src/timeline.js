// Seeded Deterministic 50-Second Cinematic Demonstration Timeline (Section 23)
// 0–5s:   Quiet Ginza street with all lights on & moderate rain
// 5–10s:  Extinguish every light sequentially
// 10–18s: Restore L1..L7 one by one with distinct startup animations
// 18–24s: Increase rain intensity & active wet-road reflections
// 24–30s: Move dynamic light orb through street illuminating walls & pavement
// 30–35s: Trigger lightning & delayed thunder
// 35–40s: Transition into Japanese film photography mode
// 40–45s: Switch to CCTV mode (640x360 @ 15 FPS)
// 45–50s: Return to cinematic view & hide interface

import { clamp, lerp, smoothstep } from './utils/prng.js';

export class DemoTimeline {
  constructor({ lighting, weather, camera, presetManager, bundle, onSyncUI, onSetImmersive, onFinished }) {
    this.lighting = lighting;
    this.weather = weather;
    this.camera = camera;
    this.presetManager = presetManager;
    this.bundle = bundle;
    this.onSyncUI = onSyncUI || (() => {});
    this.onSetImmersive = onSetImmersive || (() => {});
    this.onFinished = onFinished || (() => {});

    this.active = false;
    this.time = 0;
    this.duration = 50.0;
    this.currentLabel = '';
    this._fired = new Set();
  }

  start() {
    this.active = true;
    this.time = 0;
    this._fired.clear();
    this.onSetImmersive(false);
    this.presetManager.apply('ginza-midnight', 0.0);
    this.lighting.orb.enabled = false;
    this.lighting.orb.visible = true;
    this.lighting.orb.intensity = 1.25;
    this.lighting.orb.color = [1.0, 0.84, 0.58];
    this.currentLabel = '00–05s · 銀座深夜 / Ginza Midnight';
    this.onSyncUI();
  }

  stop() {
    if (!this.active) return;
    this.active = false;
    this.lighting.orb.enabled = false;
    this.currentLabel = '';
    this.onSyncUI();
  }

  _once(key, fn) {
    if (!this._fired.has(key)) {
      this._fired.add(key);
      fn();
      this.onSyncUI();
    }
  }

  update(dt) {
    if (!this.active) return;
    this.time += dt;
    const t = this.time;

    // 0–5s: Quiet Ginza midnight
    if (t < 5.0) {
      this.currentLabel = '00–05s · 銀座深夜 / Ginza Midnight';
    }
    // 5–10s: Extinguish all 7 lights sequentially (every ~0.62s)
    else if (t < 10.0) {
      this.currentLabel = '05–10s · 消灯シーケンス / Sequential Blackout';
      for (let i = 0; i < 7; i++) {
        if (t >= 5.0 + i * 0.62) {
          this._once(`off_${i}`, () => {
            this.lighting.setLightEnabled(i, false, false);
          });
        }
      }
    }
    // 10–18s: Restore L1..L7 one by one with physical startup curves
    else if (t < 18.0) {
      this.currentLabel = '10–18s · 順次点灯 / Sequential Ignition';
      for (let i = 0; i < 7; i++) {
        if (t >= 10.2 + i * 1.02) {
          this._once(`on_${i}`, () => {
            this.lighting.lights[i].brightness = 1.0;
            this.lighting.setLightEnabled(i, true, true);
          });
        }
      }
    }
    // 18–24s: Intensify rain & wet reflections
    else if (t < 24.0) {
      this.currentLabel = '18–24s · 豪雨と路面反射 / Intensifying Downpour';
      const p = smoothstep(18.0, 23.0, t);
      this.weather.rainIntensity = lerp(0.55, 1.0, p);
      this.weather.rainSpeed = lerp(1.0, 1.32, p);
      this.weather.windStrength = lerp(0.28, 0.72, p);
      this.weather.rippleIntensity = lerp(0.72, 1.0, p);
      this.weather.fogDensity = lerp(0.014, 0.022, p);
    }
    // 24–30s: Sweep dynamic light orb across boutique façade, crosswalk, and alley
    else if (t < 30.0) {
      this.currentLabel = '24–30s · 動的ライトオーブ / Dynamic Light Orb';
      this._once('orb_start', () => {
        this.lighting.orb.enabled = true;
        this.lighting.orb.visible = true;
        this.lighting.orb.intensity = 1.35;
      });
      const p = clamp((t - 24.0) / 6.0, 0, 1);
      // Graceful curved sweep across stone corner, crosswalk puddles, and alley entrance
      const u = 0.22 + 0.56 * p;
      const v = 0.72 - 0.24 * Math.sin(p * Math.PI) + 0.08 * Math.sin(p * Math.PI * 2.0);
      this.lighting.setOrbFromUV(u, v, this.bundle.depthFloat01, this.bundle.width, this.bundle.height);
    }
    // 30–35s: Trigger lightning & delayed thunder
    else if (t < 35.0) {
      this.currentLabel = '30–35s · 稲妻と遠雷 / Lightning & Thunder';
      this._once('orb_end', () => {
        this.lighting.orb.enabled = false;
      });
      if (t >= 30.6) {
        this._once('lightning_1', () => {
          this.weather.triggerLightning(998877);
        });
      }
    }
    // 35–40s: Transition to Japanese Film Photography mode
    else if (t < 40.0) {
      this.currentLabel = '35–40s · 日本フィルム写真 / Japanese Film Mode';
      this._once('film_mode', () => {
        this.camera.mode = 'film';
        this.camera.bloom = 0.68;
        this.camera.grain = 0.65;
        this.camera.vignette = 0.52;
        this.camera.whiteBalance = 0.14;
      });
    }
    // 40–45s: Switch to CCTV mode (640x360 @ 15 FPS)
    else if (t < 45.0) {
      this.currentLabel = '40–45s · 街頭防犯カメラ / CCTV 640×360 15FPS';
      this._once('cctv_mode', () => {
        this.camera.mode = 'cctv';
        this.camera.whiteBalance = -0.05;
      });
    }
    // 45–50s: Return to cinematic mode & hide interface
    else if (t < 50.0) {
      this.currentLabel = '45–50s · シネマティック没入 / Immersive Return';
      this._once('return_cinematic', () => {
        this.presetManager.apply('ginza-midnight', 1.4);
        this.onSetImmersive(true);
      });
    } else {
      this.active = false;
      this.currentLabel = '';
      this.onSyncUI();
      this.onFinished();
    }
  }
}
