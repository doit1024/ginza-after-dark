// Six Cinematic Scene Presets with Smooth Runtime Transitions (Section 21)
import { lerp } from './utils/prng.js';

export const SCENE_PRESETS = [
  {
    id: 'ginza-midnight',
    nameZh: '银座深夜',
    nameEn: 'Ginza Midnight',
    nameJa: '銀座深夜',
    lightsEnabled: [true, true, true, true, true, true, true],
    lightsBrightness: [1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
    naturalFlicker: true,
    orbEnabled: false,
    weather: {
      rainIntensity: 0.55,
      rainSpeed: 1.0,
      windDir: 0.25,
      windStrength: 0.28,
      dropSize: 1.0,
      rainVisibility: 0.85,
      rippleIntensity: 0.72,
      fogDensity: 0.014,
      autoLightning: false,
    },
    camera: {
      mode: 'cinematic',
      exposure: 0.0,
      whiteBalance: 0.0,
      bloom: 0.52,
      grain: 0.38,
      vignette: 0.40,
      focusDistance: 6.0,
    },
  },
  {
    id: 'last-izakaya',
    nameZh: '最后的居酒屋',
    nameEn: 'Last Izakaya',
    nameJa: '最後の居酒屋',
    // Boutique off, Konbini dimmed, Neon off, Izakaya warm & illuminated, street/alley subtle
    lightsEnabled: [true, true, true, false, false, false, true],
    lightsBrightness: [0.55, 1.25, 0.28, 0.0, 0.0, 0.0, 0.65],
    naturalFlicker: true,
    orbEnabled: false,
    weather: {
      rainIntensity: 0.34,
      rainSpeed: 0.85,
      windDir: 0.15,
      windStrength: 0.18,
      dropSize: 0.95,
      rainVisibility: 0.78,
      rippleIntensity: 0.52,
      fogDensity: 0.017,
      autoLightning: false,
    },
    camera: {
      mode: 'film',
      exposure: 0.08,
      whiteBalance: 0.26,
      bloom: 0.68,
      grain: 0.62,
      vignette: 0.52,
      focusDistance: 6.5,
    },
  },
  {
    id: 'tokyo-downpour',
    nameZh: '东京暴雨',
    nameEn: 'Tokyo Downpour',
    nameJa: '東京豪雨',
    lightsEnabled: [true, true, true, true, true, true, true],
    lightsBrightness: [1.15, 1.05, 1.15, 1.25, 1.15, 1.10, 1.20],
    naturalFlicker: true,
    orbEnabled: false,
    weather: {
      rainIntensity: 1.0,
      rainSpeed: 1.38,
      windDir: 0.62,
      windStrength: 0.82,
      dropSize: 1.15,
      rainVisibility: 1.05,
      rippleIntensity: 1.0,
      fogDensity: 0.025,
      autoLightning: true,
      autoLightningFreq: 0.52,
    },
    camera: {
      mode: 'cinematic',
      exposure: 0.02,
      whiteBalance: -0.10,
      bloom: 0.72,
      grain: 0.45,
      vignette: 0.48,
      focusDistance: 5.5,
    },
  },
  {
    id: 'blackout',
    nameZh: '停电之后',
    nameEn: 'Blackout',
    nameJa: '停電の夜',
    lightsEnabled: [false, false, false, false, false, false, false],
    lightsBrightness: [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
    naturalFlicker: false,
    orbEnabled: false,
    weather: {
      rainIntensity: 0.48,
      rainSpeed: 0.95,
      windDir: 0.20,
      windStrength: 0.32,
      dropSize: 1.0,
      rainVisibility: 0.72,
      rippleIntensity: 0.65,
      fogDensity: 0.016,
      autoLightning: false,
    },
    camera: {
      mode: 'cinematic',
      exposure: 0.12,
      whiteBalance: -0.18,
      bloom: 0.30,
      grain: 0.65,
      vignette: 0.50,
      focusDistance: 6.0,
    },
  },
  {
    id: 'midnight-konbini',
    nameZh: '凌晨便利店',
    nameEn: 'Midnight Konbini',
    nameJa: '深夜コンビニ',
    // Convenience store brightly lit, vending machine active, others dimmed/off
    lightsEnabled: [true, false, true, false, false, true, false],
    lightsBrightness: [0.35, 0.0, 1.35, 0.0, 0.0, 1.20, 0.0],
    naturalFlicker: true,
    orbEnabled: false,
    weather: {
      rainIntensity: 0.28,
      rainSpeed: 0.85,
      windDir: -0.15,
      windStrength: 0.16,
      dropSize: 0.92,
      rainVisibility: 0.75,
      rippleIntensity: 0.42,
      fogDensity: 0.015,
      autoLightning: false,
    },
    camera: {
      mode: 'cinematic',
      exposure: 0.06,
      whiteBalance: -0.22,
      bloom: 0.58,
      grain: 0.44,
      vignette: 0.45,
      focusDistance: 6.2,
    },
  },
  {
    id: 'cctv',
    nameZh: '监控视角',
    nameEn: 'CCTV',
    nameJa: '防犯カメラ',
    lightsEnabled: [true, true, true, true, true, true, true],
    lightsBrightness: [1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
    naturalFlicker: true,
    orbEnabled: false,
    weather: {
      rainIntensity: 0.55,
      rainSpeed: 1.0,
      windDir: 0.25,
      windStrength: 0.28,
      dropSize: 1.0,
      rainVisibility: 0.82,
      rippleIntensity: 0.68,
      fogDensity: 0.014,
      autoLightning: false,
    },
    camera: {
      mode: 'cctv',
      exposure: 0.05,
      whiteBalance: -0.05,
      bloom: 0.32,
      grain: 0.55,
      vignette: 0.55,
      focusDistance: 6.0,
    },
  },
];

export class PresetManager {
  constructor(lighting, weather, camera) {
    this.lighting = lighting;
    this.weather = weather;
    this.camera = camera;
    this.activePresetId = 'ginza-midnight';
    this._transition = null;
  }

  apply(presetId, duration = 1.15) {
    const preset = SCENE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return null;
    this.activePresetId = preset.id;

    // Immediately switch discrete states (camera mode, autoLightning, orb)
    this.camera.mode = preset.camera.mode;
    this.lighting.naturalFlicker = preset.naturalFlicker;
    this.lighting.orb.enabled = preset.orbEnabled;
    this.weather.autoLightning = Boolean(preset.weather.autoLightning);
    if (preset.weather.autoLightningFreq !== undefined) {
      this.weather.autoLightningFreq = preset.weather.autoLightningFreq;
    }

    // Apply light switches smoothly via LightingSystem's damped transitions
    for (let i = 0; i < 7; i++) {
      const targetOn = preset.lightsEnabled[i];
      const targetBr = preset.lightsBrightness[i];
      if (targetOn) {
        this.lighting.lights[i].brightness = targetBr;
        this.lighting.setLightEnabled(i, true, duration > 0.2);
        this.lighting.lights[i].targetLevel = targetBr;
      } else {
        this.lighting.setLightEnabled(i, false, false);
      }
    }

    if (duration <= 0.01) {
      Object.assign(this.weather, preset.weather);
      Object.assign(this.camera, preset.camera);
      this._transition = null;
      return preset;
    }

    this._transition = {
      elapsed: 0,
      duration,
      fromWeather: {
        rainIntensity: this.weather.rainIntensity,
        rainSpeed: this.weather.rainSpeed,
        windDir: this.weather.windDir,
        windStrength: this.weather.windStrength,
        dropSize: this.weather.dropSize,
        rainVisibility: this.weather.rainVisibility,
        rippleIntensity: this.weather.rippleIntensity,
        fogDensity: this.weather.fogDensity,
      },
      toWeather: preset.weather,
      fromCamera: {
        exposure: this.camera.exposure,
        whiteBalance: this.camera.whiteBalance,
        bloom: this.camera.bloom,
        grain: this.camera.grain,
        vignette: this.camera.vignette,
        focusDistance: this.camera.focusDistance,
      },
      toCamera: preset.camera,
    };
    return preset;
  }

  update(dt) {
    if (!this._transition) return false;
    const tr = this._transition;
    tr.elapsed += dt;
    const rawT = Math.min(1, tr.elapsed / tr.duration);
    const t = rawT * rawT * (3 - 2 * rawT);

    for (const k of Object.keys(tr.fromWeather)) {
      if (tr.toWeather[k] !== undefined) {
        this.weather[k] = lerp(tr.fromWeather[k], tr.toWeather[k], t);
      }
    }
    for (const k of Object.keys(tr.fromCamera)) {
      if (tr.toCamera[k] !== undefined) {
        this.camera[k] = lerp(tr.fromCamera[k], tr.toCamera[k], t);
      }
    }
    if (rawT >= 1) {
      this._transition = null;
    }
    return true;
  }
}
