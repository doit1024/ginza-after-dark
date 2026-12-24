// Ginza After Dark — Main Application Entrypoint
import { loadSceneAssetBundle } from './textures.js';
import { LightingSystem } from './lighting.js';
import { WeatherSystem } from './weather.js';
import { CameraSystem } from './camera.js';
import { GinzaRenderer } from './renderer.js';
import { EnvironmentalAudio } from './audio.js';
import { PresetManager } from './presets.js';
import { DemoTimeline } from './timeline.js';
import { SceneRecorder } from './recorder.js';
import { ControlsUI } from './controls.js';

const loadingOverlay = document.getElementById('loadingOverlay');
const loadingFill = document.getElementById('loadingFill');
const loadingMsg = document.getElementById('loadingMsg');
const canvas = document.getElementById('glCanvas');
const staticFallback = document.getElementById('staticFallback');

function setProgress(msg, frac) {
  loadingMsg.textContent = msg;
  loadingFill.style.width = `${Math.round(frac * 100)}%`;
}

function showFallback(reason) {
  loadingOverlay.classList.add('hidden');
  canvas.style.display = 'none';
  staticFallback.style.display = 'flex';
  const p = staticFallback.querySelector('p');
  if (p && reason) p.textContent = reason;
}

async function bootstrap() {
  try {
    setProgress('Loading scene configuration…', 0.05);
    const sceneRes = await fetch('./assets/scene.json');
    if (!sceneRes.ok) throw new Error(`Unable to load assets/scene.json (${sceneRes.status})`);
    const scene = await sceneRes.json();

    // Check WebGL2 support early
    const testGl = canvas.getContext('webgl2');
    if (!testGl) {
      showFallback('WebGL2 is unavailable in this browser. Showing the static master photograph.');
      return;
    }

    const bundle = await loadSceneAssetBundle(scene, (msg, frac) => setProgress(msg, 0.08 + frac * 0.78));
    setProgress('Compiling WebGL2 shaders & uploading HDR layers…', 0.90);

    const lighting = new LightingSystem(scene);
    const weather = new WeatherSystem(scene);
    const camera = new CameraSystem(scene);
    const audio = new EnvironmentalAudio();
    const renderer = new GinzaRenderer(canvas, scene, bundle);
    const caps = await renderer.init();

    // Connect delayed thunder events to procedural Web Audio thunder generator
    weather.onThunder((ev) => audio.playThunder(ev));

    const presetManager = new PresetManager(lighting, weather, camera);
    const recorder = new SceneRecorder(canvas, camera, audio);

    let controls = null;
    const timeline = new DemoTimeline({
      lighting,
      weather,
      camera,
      presetManager,
      bundle,
      onSyncUI: () => controls && controls.syncFromState(),
      onSetImmersive: (v) => controls && controls.setImmersive(v),
      onFinished: () => controls && controls.syncFromState(),
    });

    controls = new ControlsUI({
      scene,
      bundle,
      lighting,
      weather,
      camera,
      audio,
      renderer,
      presetManager,
      timeline,
      recorder,
      canvas,
    });

    // Respect OS reduced-motion preference by default
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const rm = document.getElementById('chkReducedMotion');
      rm.checked = true;
      rm.dispatchEvent(new Event('change'));
    }

    const doResize = () => renderer.resize(window.innerWidth, window.innerHeight);
    window.addEventListener('resize', doResize);
    doResize();

    // Pause rendering and audio cleanly when tab is hidden
    let paused = false;
    document.addEventListener('visibilitychange', () => {
      paused = document.hidden;
      if (paused) {
        audio.pauseForHidden();
      } else {
        lastTs = performance.now();
        audio.resumeIfEnabled();
      }
    });

    // Apply default Ginza Midnight preset
    presetManager.apply('ginza-midnight', 0.0);
    controls.syncFromState();

    // Support URL query ?preset=<id>&ui=0 for automated screenshots & sharing
    const params = new URLSearchParams(location.search);
    if (params.has('preset')) {
      presetManager.apply(params.get('preset'), 0.0);
      controls.syncFromState();
    }
    if (params.get('ui') === '0') {
      controls.setImmersive(true);
    }

    setProgress('Ready', 1.0);
    setTimeout(() => loadingOverlay.classList.add('hidden'), 180);

    let simTime = 0;
    let lastTs = performance.now();
    let hudTimer = 0;

    function frame(now) {
      requestAnimationFrame(frame);
      if (paused) return;

      const dt = Math.min(0.05, Math.max(0.0001, (now - lastTs) / 1000));
      lastTs = now;
      simTime += dt;

      if (presetManager.update(dt)) {
        controls.syncFromState();
      }
      timeline.update(dt);
      lighting.update(dt, simTime);
      weather.update(dt);
      camera.update(dt, simTime);
      audio.update(dt, weather, lighting);
      renderer.updateAutoQuality(dt);
      renderer.render(lighting, weather, camera, simTime);

      if (recorder.recording) {
        recorder.setOverlayState(
          `${scene.title.ja}  ${scene.title.en}`,
          timeline.active ? timeline.currentLabel : scene.title.subtitle,
          simTime
        );
        recorder.drawCompositeFrame();
      }

      hudTimer += dt;
      if (hudTimer >= 0.25) {
        hudTimer = 0;
        controls.updateLiveHUD(simTime);
      }
    }

    // Expose live diagnostic handle for tests/validation.html and QA inspection
    window.__GINZA_APP__ = {
      scene,
      caps,
      bundle,
      lighting,
      weather,
      camera,
      audio,
      renderer,
      presetManager,
      timeline,
      recorder,
      controls,
      validateNeutral: () => renderer.validateNeutralAccuracy(lighting, weather, camera),
    };

    requestAnimationFrame(frame);
  } catch (err) {
    console.error('[Ginza After Dark] Startup failure:', err);
    showFallback(`Unable to initialize WebGL2 scene: ${err.message}`);
  }
}

bootstrap();
