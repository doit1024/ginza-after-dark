// Editorial UI Controls Binding, Presets Bar, Pointer/Touch & Keyboard Interactions (Section 20)
import { SCENE_PRESETS } from './presets.js';

function rgbToHex([r, g, b]) {
  const h = (v) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

function hexToRgb(hex) {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (!m) return [1, 0.84, 0.62];
  return [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255];
}

export class ControlsUI {
  constructor({ scene, bundle, lighting, weather, camera, audio, renderer, presetManager, timeline, recorder, canvas }) {
    this.scene = scene;
    this.bundle = bundle;
    this.lighting = lighting;
    this.weather = weather;
    this.camera = camera;
    this.audio = audio;
    this.renderer = renderer;
    this.presetManager = presetManager;
    this.timeline = timeline;
    this.recorder = recorder;
    this.canvas = canvas;

    this.immersive = false;
    this._lightEls = [];
    this._presetEls = new Map();
    this._camBtns = [];
    this._qualBtns = [];
    this._draggingOrb = false;
    this._pointerDownPos = null;
    this._hoveredTarget = null;
    this._hoverTipEl = document.getElementById('lightHoverTip');
    this._hoverDotEl = document.getElementById('lightHoverDot');
    this._hoverNameEl = document.getElementById('lightHoverName');
    this._hoverStateEl = document.getElementById('lightHoverState');
    this._clickRingEl = document.getElementById('lightClickRing');

    this._buildAccordion();
    this._buildLightControls();
    this._buildPresetBar();
    this._bindAllControls();
    this._bindPointerAndKeys();
    this.syncFromState();
  }

  _buildAccordion() {
    document.querySelectorAll('#controlPanel .section-header').forEach((btn) => {
      btn.addEventListener('click', () => {
        btn.closest('.section').classList.toggle('open');
      });
    });
  }

  _buildLightControls() {
    const container = document.getElementById('lightControlsContainer');
    container.innerHTML = '';
    this._lightEls = this.lighting.lights.map((light, i) => {
      const cfg = light.cfg;
      const swatch = rgbToHex(cfg.color);
      const row = document.createElement('div');
      row.className = 'light-row';
      row.innerHTML = `
        <div class="light-top">
          <div class="light-label">
            <span class="light-swatch" style="background:${swatch};box-shadow:0 0 6px ${swatch}"></span>
            <span>${cfg.id} ${cfg.nameZh}</span>
            <span class="light-sub">${cfg.nameJa}</span>
          </div>
          <label class="switch">
            <input type="checkbox" id="chkLight_${i}" checked />
            <span class="switch-track"></span>
          </label>
        </div>
        <div class="ctrl-row">
          <div class="ctrl-head">
            <span style="font-size:10px;color:var(--text-muted)">${cfg.nameEn}</span>
            <span class="ctrl-val" id="valLight_${i}">1.00</span>
          </div>
          <input type="range" id="rngLight_${i}" min="0" max="${cfg.maxBrightness || 2}" step="0.02" value="${cfg.defaultBrightness ?? 1}" />
        </div>
      `;
      container.appendChild(row);

      const chk = row.querySelector(`#chkLight_${i}`);
      const rng = row.querySelector(`#rngLight_${i}`);
      const val = row.querySelector(`#valLight_${i}`);

      chk.addEventListener('change', () => {
        this.timeline.stop();
        if (chk.checked && this.lighting.lights[i].brightness < 0.05) {
          this.lighting.lights[i].brightness = 1.0;
          rng.value = '1.0';
          val.textContent = '1.00';
        }
        this.lighting.setLightEnabled(i, chk.checked, true);
      });

      rng.addEventListener('input', () => {
        this.timeline.stop();
        const v = parseFloat(rng.value);
        val.textContent = v.toFixed(2);
        this.lighting.setLightBrightness(i, v);
        if (v > 0.01 && !this.lighting.lights[i].enabled) {
          this.lighting.setLightEnabled(i, true, false);
          chk.checked = true;
        } else if (v <= 0.005 && this.lighting.lights[i].enabled) {
          this.lighting.setLightEnabled(i, false, false);
          chk.checked = false;
        }
      });

      return { chk, rng, val };
    });
  }

  _buildPresetBar() {
    const bar = document.getElementById('presetBar');
    bar.innerHTML = '';
    for (const preset of SCENE_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'preset-btn';
      btn.dataset.preset = preset.id;
      btn.innerHTML = `<span>${preset.nameZh}</span><span class="en">${preset.nameEn}</span>`;
      btn.addEventListener('click', () => {
        this.timeline.stop();
        this.presetManager.apply(preset.id, 1.15);
        this.syncFromState();
      });
      bar.appendChild(btn);
      this._presetEls.set(preset.id, btn);
    }
  }

  _bindSlider(id, valId, fmt, onChange) {
    const rng = document.getElementById(id);
    const val = document.getElementById(valId);
    rng.addEventListener('input', () => {
      const num = parseFloat(rng.value);
      val.textContent = fmt(num);
      onChange(num);
    });
    return { rng, val, fmt };
  }

  _bindAllControls() {
    const $ = (id) => document.getElementById(id);

    // Top bar
    const panel = $('controlPanel');
    const btnPanel = $('btnTogglePanel');
    btnPanel.addEventListener('click', () => {
      const collapsed = panel.classList.toggle('collapsed');
      btnPanel.classList.toggle('active', !collapsed);
    });

    $('btnImmersive').addEventListener('click', () => this.setImmersive(true));
    $('restoreUiBtn').addEventListener('click', () => this.setImmersive(false));

    const toggleAudio = async () => {
      if (!this.audio.enabled) {
        await this.audio.enable();
      } else {
        this.audio.disable();
      }
      this.syncFromState();
    };
    $('btnQuickAudio').addEventListener('click', toggleAudio);
    $('chkAudioEnabled').addEventListener('change', async (e) => {
      if (e.target.checked) await this.audio.enable();
      else this.audio.disable();
      this.syncFromState();
    });

    // Lighting bulk buttons & toggles
    $('btnAllOn').addEventListener('click', () => {
      this.timeline.stop();
      this.lighting.lights.forEach((l) => { if (l.brightness < 0.1) l.brightness = 1.0; });
      this.lighting.setAllLights(true, false);
      this.syncFromState();
    });
    $('btnAllOff').addEventListener('click', () => {
      this.timeline.stop();
      this.lighting.setAllLights(false, false);
      this.syncFromState();
    });
    $('btnSeqIgnite').addEventListener('click', () => {
      this.timeline.stop();
      this.lighting.triggerSequentialIgnition();
      this.syncFromState();
    });
    $('chkNaturalFlicker').addEventListener('change', (e) => {
      this.lighting.naturalFlicker = e.target.checked;
    });
    $('chkTrafficSignal').addEventListener('change', (e) => {
      this.lighting.trafficSignal.enabled = e.target.checked;
    });

    // Dynamic Light Orb
    $('chkOrbEnabled').addEventListener('change', (e) => {
      this.lighting.orb.enabled = e.target.checked;
      this.canvas.classList.toggle('orb-interactive', e.target.checked);
      if (e.target.checked) this._clearHoverTip();
    });
    $('chkOrbVisible').addEventListener('change', (e) => {
      this.lighting.orb.visible = e.target.checked;
    });
    $('inpOrbColor').addEventListener('input', (e) => {
      this.lighting.orb.color = hexToRgb(e.target.value);
    });
    this._sOrbInt = this._bindSlider('rngOrbIntensity', 'valOrbIntensity', (v) => v.toFixed(2), (v) => {
      this.lighting.orb.intensity = v;
    });

    // Weather sliders & lightning
    this._sRainInt = this._bindSlider('rngRainIntensity', 'valRainIntensity', (v) => v.toFixed(2), (v) => {
      this.weather.rainIntensity = v;
    });
    this._sRainSpd = this._bindSlider('rngRainSpeed', 'valRainSpeed', (v) => v.toFixed(2), (v) => {
      this.weather.rainSpeed = v;
    });
    this._sFog = this._bindSlider('rngFogDensity', 'valFogDensity', (v) => v.toFixed(3), (v) => {
      this.weather.fogDensity = v;
    });
    this._sWindDir = this._bindSlider('rngWindDir', 'valWindDir', (v) => v.toFixed(2), (v) => {
      this.weather.windDir = v;
    });
    this._sWindStr = this._bindSlider('rngWindStrength', 'valWindStrength', (v) => v.toFixed(2), (v) => {
      this.weather.windStrength = v;
    });
    this._sDropSize = this._bindSlider('rngDropSize', 'valDropSize', (v) => v.toFixed(2), (v) => {
      this.weather.dropSize = v;
    });
    this._sRainVis = this._bindSlider('rngRainVis', 'valRainVis', (v) => v.toFixed(2), (v) => {
      this.weather.rainVisibility = v;
    });
    this._sRipple = this._bindSlider('rngRippleIntensity', 'valRippleIntensity', (v) => v.toFixed(2), (v) => {
      this.weather.rippleIntensity = v;
    });
    $('btnManualLightning').addEventListener('click', () => this.weather.triggerLightning());
    $('chkAutoLightning').addEventListener('change', (e) => {
      this.weather.autoLightning = e.target.checked;
    });
    this._sLightFreq = this._bindSlider('rngLightningFreq', 'valLightningFreq', (v) => v.toFixed(2), (v) => {
      this.weather.autoLightningFreq = v;
    });
    this._sLightInt = this._bindSlider('rngLightningIntensity', 'valLightningIntensity', (v) => v.toFixed(2), (v) => {
      this.weather.lightningIntensity = v;
    });

    // Camera modes & sliders
    this._camBtns = [...document.querySelectorAll('[data-cam-mode]')];
    this._camBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.timeline.stop();
        this.camera.mode = btn.dataset.camMode;
        this.syncFromState();
      });
    });

    this._sExposure = this._bindSlider('rngExposure', 'valExposure', (v) => (v >= 0 ? '+' : '') + v.toFixed(2), (v) => {
      this.camera.exposure = v;
    });
    this._sWB = this._bindSlider('rngWhiteBalance', 'valWhiteBalance', (v) => v.toFixed(2), (v) => {
      this.camera.whiteBalance = v;
    });
    this._sBloom = this._bindSlider('rngBloom', 'valBloom', (v) => v.toFixed(2), (v) => {
      this.camera.bloom = v;
    });
    this._sGrain = this._bindSlider('rngGrain', 'valGrain', (v) => v.toFixed(2), (v) => {
      this.camera.grain = v;
    });
    this._sVig = this._bindSlider('rngVignette', 'valVignette', (v) => v.toFixed(2), (v) => {
      this.camera.vignette = v;
    });
    this._sFocus = this._bindSlider('rngFocusDist', 'valFocusDist', (v) => `${v.toFixed(1)} m`, (v) => {
      this.camera.focusDistance = v;
    });
    $('chkCctvTs').addEventListener('change', (e) => {
      this.camera.cctvTimestampEnabled = e.target.checked;
    });
    $('chkBreathing').addEventListener('change', (e) => {
      this.camera.breathingEnabled = e.target.checked;
    });
    $('chkParallax').addEventListener('change', (e) => {
      this.camera.parallaxEnabled = e.target.checked;
    });

    // Sound mixer
    this._sMasterVol = this._bindSlider('rngMasterVol', 'valMasterVol', (v) => v.toFixed(2), (v) => {
      this.audio.masterVolume = v;
    });
    this._sRainVol = this._bindSlider('rngRainVol', 'valRainVol', (v) => v.toFixed(2), (v) => {
      this.audio.rainVolume = v;
    });
    this._sWindVol = this._bindSlider('rngWindVol', 'valWindVol', (v) => v.toFixed(2), (v) => {
      this.audio.windVolume = v;
    });
    this._sThunderVol = this._bindSlider('rngThunderVol', 'valThunderVol', (v) => v.toFixed(2), (v) => {
      this.audio.thunderVolume = v;
    });
    this._sUrbanVol = this._bindSlider('rngUrbanVol', 'valUrbanVol', (v) => v.toFixed(2), (v) => {
      this.audio.urbanVolume = v;
    });

    // Quality
    this._qualBtns = [...document.querySelectorAll('[data-quality]')];
    this._qualBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.renderer.setQualityMode(btn.dataset.quality);
        this.syncFromState();
      });
    });
    $('chkReducedMotion').addEventListener('change', (e) => {
      const rm = e.target.checked;
      this.lighting.reducedMotion = rm;
      this.weather.reducedMotion = rm;
      this.camera.reducedMotion = rm;
    });

    // Recording & Demo
    const recStatus = $('recStatus');
    const btnStart = $('btnRecStart');
    const btnStop = $('btnRecStop');
    const btnExport = $('btnExportVideo');

    if (!this.recorder.isSupported()) {
      recStatus.textContent = 'MediaRecorder unavailable in this browser; PNG screenshot remains available.';
      btnStart.disabled = true;
    }

    btnStart.addEventListener('click', () => {
      try {
        const mime = this.recorder.start({
          width: 1920,
          height: 1080,
          fps: 30,
          includeOverlay: $('chkRecOverlay').checked,
        });
        btnStart.disabled = true;
        btnStop.disabled = false;
        btnExport.disabled = true;
        recStatus.textContent = `Recording 1920×1080 @ 30 FPS (${mime})…`;
      } catch (err) {
        recStatus.textContent = `Recording error: ${err.message}`;
      }
    });

    btnStop.addEventListener('click', async () => {
      const res = await this.recorder.stop();
      btnStart.disabled = false;
      btnStop.disabled = true;
      btnExport.disabled = !res;
      recStatus.textContent = res
        ? `Recorded ${(res.blob.size / (1024 * 1024)).toFixed(2)} MB (.${res.ext}) — ready to export.`
        : 'Recording stopped.';
    });

    btnExport.addEventListener('click', () => {
      if (this.recorder.downloadLastVideo('ginza-after-dark')) {
        recStatus.textContent = 'Video download started.';
      }
    });

    $('btnScreenshot').addEventListener('click', () => {
      this.recorder.includeOverlay = $('chkRecOverlay').checked;
      this.recorder.captureScreenshot('ginza-after-dark');
      recStatus.textContent = 'PNG screenshot captured.';
    });

    const btnDemo = $('btnPlayDemo');
    btnDemo.addEventListener('click', () => {
      if (this.timeline.active) {
        this.timeline.stop();
      } else {
        this.timeline.start();
      }
      this.syncFromState();
    });
  }

  _canvasUVFromClient(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    // Account for CSS object-fit: cover cropping so UV matches the exact rendered photograph pixel!
    const imgAspect = this.bundle.width / this.bundle.height;
    const boxAspect = rect.width / Math.max(1, rect.height);
    let drawW = rect.width;
    let drawH = rect.height;
    let offX = 0;
    let offY = 0;
    if (boxAspect > imgAspect) {
      drawH = rect.width / imgAspect;
      offY = (rect.height - drawH) * 0.5;
    } else {
      drawW = rect.height * imgAspect;
      offX = (rect.width - drawW) * 0.5;
    }
    const u = (clientX - rect.left - offX) / drawW;
    const v = (clientY - rect.top - offY) / drawH;
    // Account for subtle camera zoom / pan if active so hitboxes match rendered pixels
    const zoom = Math.max(1.0, this.camera.motionUniform[2] || 1.0);
    const panX = (this.camera.motionUniform[0] || 0) * (this.camera.motionUniform[3] || 0) * 0.55;
    const panY = (this.camera.motionUniform[1] || 0) * (this.camera.motionUniform[3] || 0) * 0.55;
    return [(u - 0.5) / zoom + 0.5 + panX, (v - 0.5) / zoom + 0.5 + panY];
  }

  _hitTestLightRegion(u, v) {
    if (u < 0 || u > 1 || v < 0 || v > 1) return null;

    // Check optional traffic signal first (compact localized box)
    const ts = this.scene.trafficSignal;
    if (ts && Array.isArray(ts.clickRegions)) {
      for (const [x0, y0, x1, y1] of ts.clickRegions) {
        if (u >= x0 && u <= x1 && v >= y0 && v <= y1) {
          return { kind: 'traffic' };
        }
      }
    }

    // Check all 7 lights using declarative clickRegions in scene.json
    for (let i = 0; i < this.lighting.lights.length; i++) {
      const cfg = this.lighting.lights[i].cfg;
      const regions = cfg.clickRegions;
      if (Array.isArray(regions) && regions.length > 0) {
        for (const [x0, y0, x1, y1] of regions) {
          if (u >= x0 && u <= x1 && v >= y0 && v <= y1) {
            return { kind: 'light', index: i };
          }
        }
      } else if (Array.isArray(cfg.imagePosition)) {
        const [cx, cy] = cfg.imagePosition;
        if (Math.hypot((u - cx) * 1.4, v - cy) < 0.065) {
          return { kind: 'light', index: i };
        }
      }
    }
    return null;
  }

  _clearHoverTip() {
    this._hoveredTarget = null;
    this.canvas.classList.remove('light-hover');
    if (this._hoverTipEl) this._hoverTipEl.classList.remove('visible');
  }

  _updateHoverTip(hit, clientX, clientY) {
    if (!hit || this.lighting.orb.enabled || this.camera.mode === 'neutral') {
      this._clearHoverTip();
      return;
    }
    this._hoveredTarget = hit;
    this.canvas.classList.add('light-hover');
    if (!this._hoverTipEl) return;

    if (hit.kind === 'traffic') {
      const on = this.lighting.trafficSignal.enabled;
      this._hoverDotEl.style.background = on ? '#e05347' : 'rgba(226,220,210,0.35)';
      this._hoverDotEl.style.boxShadow = on ? '0 0 6px #e05347' : 'none';
      this._hoverNameEl.textContent = '人行信号灯';
      this._hoverStateEl.textContent = on ? '点击关闭' : '点击开启';
    } else {
      const light = this.lighting.lights[hit.index];
      const cfg = light.cfg;
      const on = light.enabled && light.targetLevel > 0.02;
      const swatch = rgbToHex(cfg.color);
      this._hoverDotEl.style.background = on ? swatch : 'rgba(226,220,210,0.35)';
      this._hoverDotEl.style.boxShadow = on ? `0 0 6px ${swatch}` : 'none';
      this._hoverNameEl.textContent = `${cfg.id} ${cfg.nameZh}`;
      this._hoverStateEl.textContent = on ? '点击关灯' : '点击开灯';
    }

    const pad = 14;
    const tipW = this._hoverTipEl.offsetWidth || 160;
    const tipH = this._hoverTipEl.offsetHeight || 28;
    let tx = clientX + 14;
    let ty = clientY - tipH - 10;
    if (tx + tipW + pad > window.innerWidth) tx = clientX - tipW - 14;
    if (ty < pad) ty = clientY + 16;
    this._hoverTipEl.style.transform = `translate3d(${Math.round(tx)}px, ${Math.round(ty)}px, 0)`;
    this._hoverTipEl.classList.add('visible');
  }

  _pulseClickRing(clientX, clientY, colorHex = '#d49a56') {
    if (!this._clickRingEl) return;
    this._clickRingEl.style.left = `${Math.round(clientX)}px`;
    this._clickRingEl.style.top = `${Math.round(clientY)}px`;
    this._clickRingEl.style.borderColor = colorHex;
    this._clickRingEl.classList.remove('pulse');
    void this._clickRingEl.offsetWidth;
    this._clickRingEl.classList.add('pulse');
  }

  _toggleHitTarget(hit, clientX, clientY) {
    if (!hit) return;
    this.timeline.stop();

    if (hit.kind === 'traffic') {
      this.lighting.trafficSignal.enabled = !this.lighting.trafficSignal.enabled;
      this._pulseClickRing(clientX, clientY, this.lighting.trafficSignal.enabled ? '#e05347' : 'rgba(226,220,210,0.55)');
      this.syncFromState();
      this._updateHoverTip(hit, clientX, clientY);
      return;
    }

    const idx = hit.index;
    const light = this.lighting.lights[idx];
    const currentlyOn = light.enabled && light.targetLevel > 0.02;
    const nextOn = !currentlyOn;
    if (nextOn && light.brightness < 0.08) {
      light.brightness = light.cfg.defaultBrightness ?? 1.0;
    }
    this.lighting.setLightEnabled(idx, nextOn, true);
    this._pulseClickRing(clientX, clientY, nextOn ? rgbToHex(light.cfg.color) : 'rgba(226,220,210,0.55)');
    this.syncFromState();
    this._updateHoverTip(hit, clientX, clientY);
  }

  _bindPointerAndKeys() {
    const updateOrb = (clientX, clientY) => {
      if (!this.lighting.orb.enabled) return;
      const [u, v] = this._canvasUVFromClient(clientX, clientY);
      this.lighting.setOrbFromUV(u, v, this.bundle.depthFloat01, this.bundle.width, this.bundle.height);
    };

    this.canvas.addEventListener('pointerdown', (e) => {
      this._pointerDownPos = { x: e.clientX, y: e.clientY, button: e.button };
      if (this.lighting.orb.enabled) {
        this._draggingOrb = true;
        this.canvas.setPointerCapture(e.pointerId);
        updateOrb(e.clientX, e.clientY);
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      const ny = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1;
      this.camera.setPointerNormalized(nx, ny);
      if (this.lighting.orb.enabled) {
        if (this._draggingOrb || e.pointerType === 'mouse') {
          updateOrb(e.clientX, e.clientY);
        }
        return;
      }
      if (e.pointerType === 'mouse') {
        const [u, v] = this._canvasUVFromClient(e.clientX, e.clientY);
        const hit = this._hitTestLightRegion(u, v);
        this._updateHoverTip(hit, e.clientX, e.clientY);
      }
    });

    this.canvas.addEventListener('pointerup', (e) => {
      this._draggingOrb = false;
      const down = this._pointerDownPos;
      this._pointerDownPos = null;
      if (!down || down.button !== 0 || this.lighting.orb.enabled || this.camera.mode === 'neutral') return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      if (moved < 8) {
        const [u, v] = this._canvasUVFromClient(e.clientX, e.clientY);
        const hit = this._hitTestLightRegion(u, v);
        if (hit) {
          this._toggleHitTarget(hit, e.clientX, e.clientY);
          if (e.pointerType !== 'mouse') {
            setTimeout(() => this._clearHoverTip(), 900);
          }
        }
      }
    });

    this.canvas.addEventListener('pointerleave', () => {
      this._clearHoverTip();
    });

    window.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
      const k = e.key.toLowerCase();
      if (k >= '1' && k <= '7') {
        const idx = parseInt(k, 10) - 1;
        this.timeline.stop();
        this.lighting.setLightEnabled(idx, !this.lighting.lights[idx].enabled, true);
        this.syncFromState();
      } else if (k === 'h') {
        this.setImmersive(!this.immersive);
      } else if (k === 'escape' && this.immersive) {
        this.setImmersive(false);
      } else if (k === 'p') {
        document.getElementById('btnTogglePanel').click();
      } else if (k === 'l') {
        this.weather.triggerLightning();
      } else if (k === 'm') {
        document.getElementById('btnQuickAudio').click();
      } else if (k === 'o') {
        const chk = document.getElementById('chkOrbEnabled');
        chk.checked = !chk.checked;
        chk.dispatchEvent(new Event('change'));
      }
    });
  }

  setImmersive(enabled) {
    this.immersive = Boolean(enabled);
    document.body.classList.toggle('immersive', this.immersive);
  }

  _setSlider(s, v) {
    s.rng.value = String(v);
    s.val.textContent = s.fmt(v);
  }

  syncFromState() {
    const $ = (id) => document.getElementById(id);

    // Lights
    this.lighting.lights.forEach((l, i) => {
      const el = this._lightEls[i];
      if (!el) return;
      el.chk.checked = l.enabled;
      el.rng.value = String(l.enabled ? l.brightness : 0);
      el.val.textContent = (l.enabled ? l.brightness : 0).toFixed(2);
    });
    $('chkNaturalFlicker').checked = this.lighting.naturalFlicker;
    $('chkTrafficSignal').checked = this.lighting.trafficSignal.enabled;
    $('chkOrbEnabled').checked = this.lighting.orb.enabled;
    $('chkOrbVisible').checked = this.lighting.orb.visible;
    $('inpOrbColor').value = rgbToHex(this.lighting.orb.color);
    this._setSlider(this._sOrbInt, this.lighting.orb.intensity);
    this.canvas.classList.toggle('orb-interactive', this.lighting.orb.enabled);

    // Weather
    this._setSlider(this._sRainInt, this.weather.rainIntensity);
    this._setSlider(this._sRainSpd, this.weather.rainSpeed);
    this._setSlider(this._sFog, this.weather.fogDensity);
    this._setSlider(this._sWindDir, this.weather.windDir);
    this._setSlider(this._sWindStr, this.weather.windStrength);
    this._setSlider(this._sDropSize, this.weather.dropSize);
    this._setSlider(this._sRainVis, this.weather.rainVisibility);
    this._setSlider(this._sRipple, this.weather.rippleIntensity);
    $('chkAutoLightning').checked = this.weather.autoLightning;
    this._setSlider(this._sLightFreq, this.weather.autoLightningFreq);
    this._setSlider(this._sLightInt, this.weather.lightningIntensity);

    // Camera
    this._camBtns.forEach((b) => b.classList.toggle('active', b.dataset.camMode === this.camera.mode));
    this._setSlider(this._sExposure, this.camera.exposure);
    this._setSlider(this._sWB, this.camera.whiteBalance);
    this._setSlider(this._sBloom, this.camera.bloom);
    this._setSlider(this._sGrain, this.camera.grain);
    this._setSlider(this._sVig, this.camera.vignette);
    this._setSlider(this._sFocus, this.camera.focusDistance);
    $('chkCctvTs').checked = this.camera.cctvTimestampEnabled;
    $('chkBreathing').checked = this.camera.breathingEnabled;
    $('chkParallax').checked = this.camera.parallaxEnabled;

    // Audio
    $('chkAudioEnabled').checked = this.audio.enabled;
    const qa = $('btnQuickAudio');
    qa.textContent = this.audio.enabled ? 'Sound On' : 'Sound Off';
    qa.classList.toggle('active', this.audio.enabled);

    // Quality
    this._qualBtns.forEach((b) => b.classList.toggle('active', b.dataset.quality === this.renderer.qualityMode));

    // Presets
    for (const [id, btn] of this._presetEls.entries()) {
      btn.classList.toggle('active', id === this.presetManager.activePresetId);
    }

    // Demo button
    $('btnPlayDemo').textContent = this.timeline.active ? 'Stop Cinematic Demo' : 'Play 50s Cinematic Demo';
  }

  updateLiveHUD(timeSec) {
    const cctvHud = document.getElementById('cctvHud');
    const titleBlock = document.getElementById('titleBlock');
    const showCctv = this.camera.mode === 'cctv' && this.camera.cctvTimestampEnabled;
    cctvHud.classList.toggle('active', showCctv);
    titleBlock.style.visibility = showCctv ? 'hidden' : 'visible';
    if (showCctv) {
      document.getElementById('cctvTimestamp').textContent = this.camera.getSimulatedCCTVTimestamp(timeSec);
    }

    const demoBanner = document.getElementById('demoBanner');
    demoBanner.classList.toggle('active', this.timeline.active);
    if (this.timeline.active) {
      document.getElementById('demoBannerText').textContent = `${this.timeline.currentLabel} (${this.timeline.time.toFixed(1)}s / 50s)`;
    }

    // Update quality readouts (~4 Hz)
    const isCCTV = this.camera.mode === 'cctv';
    document.getElementById('statRes').textContent = isCCTV
      ? '640×360'
      : `${this.renderer.canvas.width}×${this.renderer.canvas.height}`;
    document.getElementById('statFps').textContent = isCCTV
      ? '15 (sim)'
      : String(Math.round(this.renderer.fpsSmoothed));
    document.getElementById('statTier').textContent = this.renderer.activeQuality.name;
    document.getElementById('statMode').textContent = this.camera.mode;
  }
}
