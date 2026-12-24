// Native WebGL2 Multi-Pass Renderer (Sections 09, 17, 19, 24)
// Pass 0 (optional): Half-res contact shadows when dynamic orb active
// Pass 1: Scene composition -> offscreen RGBA16F (or RGBA8 fallback) framebuffer
// Pass 1.5: Lightweight downsampled threshold bloom + separable blur
// Pass 2: Camera postprocessing -> display canvas (or 640x360@15FPS CCTV FBO -> display)

import { createProgramFromFiles } from './utils/shaderLoader.js';
import {
  probeWebGL2Capabilities,
  uploadSceneTextures,
  deleteSceneTextures,
} from './textures.js';
import { clamp } from './utils/prng.js';

export const QUALITY_LEVELS = {
  high: {
    name: 'high',
    scale: 1.0,
    rainLayers: 8,
    shadowSteps: 24,
    useShadowPass: true,
    bloomScale: 0.5,
    bloomIterations: 2,
  },
  medium: {
    name: 'medium',
    scale: 0.8,
    rainLayers: 5,
    shadowSteps: 12,
    useShadowPass: true,
    bloomScale: 0.35,
    bloomIterations: 1,
  },
  low: {
    name: 'low',
    scale: 0.62,
    rainLayers: 3,
    shadowSteps: 0,
    useShadowPass: false,
    bloomScale: 0.25,
    bloomIterations: 1,
  },
};

function createFBO(gl, width, height, internalFormat, format, type, filter = gl.LINEAR) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, format, type, null);

  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (status !== gl.FRAMEBUFFER_COMPLETE) {
    gl.deleteTexture(tex);
    gl.deleteFramebuffer(fbo);
    return null;
  }
  return { fbo, tex, width, height };
}

function destroyFBO(gl, obj) {
  if (!obj) return;
  if (obj.fbo) gl.deleteFramebuffer(obj.fbo);
  if (obj.tex) gl.deleteTexture(obj.tex);
}

export class GinzaRenderer {
  constructor(canvas, scene, bundle) {
    this.canvas = canvas;
    this.scene = scene;
    this.bundle = bundle;
    this.gl = null;
    this.caps = null;
    this.contextLost = false;

    this.qualityMode = 'auto'; // auto | high | medium | low
    this.activeQuality = QUALITY_LEVELS.high;
    this.fpsSmoothed = 60;
    this._autoCooldown = 0;

    this.programs = {};
    this.uniforms = {};
    this.textures = null;
    this.fbos = {};
    this.vao = null;

    this._renderW = bundle.width;
    this._renderH = bundle.height;

    this._onContextLost = (e) => {
      e.preventDefault();
      this.contextLost = true;
      console.warn('[GinzaRenderer] WebGL2 context lost');
    };
    this._onContextRestored = async () => {
      console.info('[GinzaRenderer] Restoring WebGL2 context…');
      await this._initGLResources();
      this.contextLost = false;
    };
    canvas.addEventListener('webglcontextlost', this._onContextLost, false);
    canvas.addEventListener('webglcontextrestored', this._onContextRestored, false);
  }

  async init() {
    const gl = this.canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true, // supports screenshot & neutral pixel validation
      powerPreference: 'high-performance',
    });
    if (!gl) {
      throw new Error('WebGL2 unavailable');
    }
    this.gl = gl;
    await this._initGLResources();
    return this.caps;
  }

  async _initGLResources() {
    const gl = this.gl;
    this.caps = probeWebGL2Capabilities(gl);
    this.vao = gl.createVertexArray();

    // Compile all shader programs using module-relative URLs so subpages (e.g. tests/) work cleanly
    const shaderUrl = (name) => new URL(`../shaders/${name}`, import.meta.url).href;
    const [sceneProg, shadowProg, bloomProg, postProg] = await Promise.all([
      createProgramFromFiles(gl, shaderUrl('fullscreen.vert'), shaderUrl('scene.frag'), 'scene'),
      createProgramFromFiles(gl, shaderUrl('fullscreen.vert'), shaderUrl('shadow.frag'), 'shadow'),
      createProgramFromFiles(gl, shaderUrl('fullscreen.vert'), shaderUrl('bloom.frag'), 'bloom'),
      createProgramFromFiles(gl, shaderUrl('fullscreen.vert'), shaderUrl('postprocess.frag'), 'postprocess'),
    ]);

    this.programs = { scene: sceneProg, shadow: shadowProg, bloom: bloomProg, post: postProg };
    this._cacheUniforms();

    if (this.textures) deleteSceneTextures(gl, this.textures);
    this.textures = uploadSceneTextures(gl, this.bundle, this.caps);

    // Build dedicated 640x360 CCTV offscreen FBO (Section 17)
    this._rebuildFBOs(this._renderW, this._renderH);
  }

  _cacheUniforms() {
    const gl = this.gl;
    const getMap = (prog, names) => {
      const m = {};
      for (const n of names) m[n] = gl.getUniformLocation(prog, n);
      return m;
    };
    this.uniforms.scene = getMap(this.programs.scene, [
      'uFlipY',
      'uOriginal', 'uLightLayers', 'uDepth', 'uNormal', 'uAlbedo',
      'uMaskA', 'uMaskB', 'uMaskTraffic', 'uShadowMap',
      'uNeutralMode', 'uTime', 'uResolution',
      'uCamParams', 'uCamHeight', 'uFocusDistance', 'uCamMotion',
      'uLightEff', 'uLightTint', 'uLightWorldPos', 'uLightColor',
      'uOrbPos', 'uOrbColor', 'uOrbIntensity', 'uOrbVisible', 'uUseShadowMap', 'uShadowSteps',
      'uRainLayers', 'uRainIntensity', 'uRainSpeed', 'uWindDir', 'uWindStrength',
      'uDropSize', 'uRainVisibility', 'uRippleIntensity', 'uFogDensity', 'uSkyFogColor', 'uAmbientSkyColor',
      'uLightningFlash', 'uLightningDir', 'uBoltSegCount', 'uBoltSegs', 'uBoltWidth',
      'uTrafficState',
    ]);
    this.uniforms.shadow = getMap(this.programs.shadow, [
      'uFlipY',
      'uDepth', 'uCamParams', 'uCamHeight', 'uOrbPos', 'uOrbIntensity', 'uShadowSteps',
    ]);
    this.uniforms.bloom = getMap(this.programs.bloom, [
      'uFlipY',
      'uTex', 'uTexelSize', 'uPass', 'uThreshold', 'uSoftKnee',
    ]);
    this.uniforms.post = getMap(this.programs.post, [
      'uFlipY',
      'uScene', 'uBloom', 'uDepth', 'uCameraMode', 'uTime', 'uResolution',
      'uCamParams', 'uFocusDistance', 'uExposure', 'uWhiteBalance',
      'uBloomStrength', 'uGrainStrength', 'uVignette', 'uDofAmount', 'uReducedMotion',
    ]);
  }

  _createHDRFBO(w, h) {
    const gl = this.gl;
    if (this.caps.colorBufferHalfFloat) {
      const fbo = createFBO(gl, w, h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR);
      if (fbo) return fbo;
    }
    return createFBO(gl, w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
  }

  _rebuildFBOs(w, h) {
    const gl = this.gl;
    w = Math.max(320, Math.min(this.caps.maxTextureSize, Math.round(w)));
    h = Math.max(180, Math.min(this.caps.maxTextureSize, Math.round(h)));

    for (const k of Object.keys(this.fbos)) {
      if (k !== 'cctv' && k !== 'cctvScene') destroyFBO(gl, this.fbos[k]);
    }

    const q = this.activeQuality;
    const bw = Math.max(160, Math.round(w * q.bloomScale));
    const bh = Math.max(90, Math.round(h * q.bloomScale));
    const sw = Math.max(240, Math.round(w * 0.5));
    const sh = Math.max(135, Math.round(h * 0.5));

    this.fbos.scene = this._createHDRFBO(w, h);
    this.fbos.bloomA = this._createHDRFBO(bw, bh);
    this.fbos.bloomB = this._createHDRFBO(bw, bh);
    this.fbos.shadow = createFBO(gl, sw, sh, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);

    if (!this.fbos.cctv) {
      // Dedicated 640x360 CCTV internal scene & output buffers (Section 17)
      this.fbos.cctvScene = this._createHDRFBO(640, 360);
      this.fbos.cctv = createFBO(gl, 640, 360, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    }

    this._renderW = w;
    this._renderH = h;
  }

  setQualityMode(mode) {
    this.qualityMode = mode;
    if (mode !== 'auto' && QUALITY_LEVELS[mode]) {
      this.activeQuality = QUALITY_LEVELS[mode];
      this.resize(this.canvas.clientWidth || this.bundle.width, this.canvas.clientHeight || this.bundle.height, true);
    }
  }

  resize(displayW, displayH, force = false) {
    if (!this.gl || this.contextLost) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const aspect = this.bundle.width / this.bundle.height;
    let targetW = Math.round(displayW * dpr * this.activeQuality.scale);
    let targetH = Math.round(displayH * dpr * this.activeQuality.scale);

    // Clamp to sensible bounds while keeping exact 16:9 aspect ratio matching master photograph
    if (targetW / Math.max(1, targetH) > aspect) {
      targetW = Math.round(targetH * aspect);
    } else {
      targetH = Math.round(targetW / aspect);
    }
    targetW = clamp(targetW, 480, Math.max(1920, this.bundle.width));
    targetH = Math.round(targetW / aspect);

    if (!force && Math.abs(targetW - this.canvas.width) < 8 && Math.abs(targetH - this.canvas.height) < 8) {
      return;
    }
    this.canvas.width = targetW;
    this.canvas.height = targetH;
    this._rebuildFBOs(targetW, targetH);
  }

  updateAutoQuality(dt) {
    if (dt <= 0 || dt > 0.5) return;
    const instFps = 1.0 / dt;
    this.fpsSmoothed = this.fpsSmoothed * 0.92 + instFps * 0.08;

    if (this.qualityMode !== 'auto') return;
    this._autoCooldown = Math.max(0, this._autoCooldown - dt);
    if (this._autoCooldown > 0) return;

    const cur = this.activeQuality.name;
    if (this.fpsSmoothed < 27 && cur !== 'low') {
      this.activeQuality = cur === 'high' ? QUALITY_LEVELS.medium : QUALITY_LEVELS.low;
      this.resize(this.canvas.clientWidth || this.bundle.width, this.canvas.clientHeight || this.bundle.height, true);
      this._autoCooldown = 3.0;
    } else if (this.fpsSmoothed > 54 && cur !== 'high') {
      this.activeQuality = cur === 'low' ? QUALITY_LEVELS.medium : QUALITY_LEVELS.high;
      this.resize(this.canvas.clientWidth || this.bundle.width, this.canvas.clientHeight || this.bundle.height, true);
      this._autoCooldown = 4.0;
    }
  }

  _bindTex(unit, target, tex) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(target, tex);
  }

  render(lighting, weather, camera, time) {
    if (!this.gl || this.contextLost) return;
    const gl = this.gl;
    const q = this.activeQuality;
    const isNeutral = camera.mode === 'neutral';
    const isCCTV = camera.mode === 'cctv';

    // In CCTV mode, hold the previous 640x360 frame between 15 FPS ticks!
    if (isCCTV && !camera.cctvShouldUpdateFrame && this.fbos.cctv) {
      this._blitFBOToScreen(this.fbos.cctv);
      return;
    }

    const activeTime = isCCTV ? camera.cctvSampledTime : time;
    const sceneTarget = isCCTV ? this.fbos.cctvScene : this.fbos.scene;

    gl.bindVertexArray(this.vao);

    // === Optional Pass 0: Half-res contact shadow pass for dynamic light orb ===
    const orbActive = !isNeutral && lighting.orb.enabled && lighting.orb.intensity > 0.001;
    const useShadowPass = orbActive && q.useShadowPass && q.shadowSteps > 0 && this.fbos.shadow;
    if (useShadowPass) {
      const shFbo = this.fbos.shadow;
      gl.bindFramebuffer(gl.FRAMEBUFFER, shFbo.fbo);
      gl.viewport(0, 0, shFbo.width, shFbo.height);
      gl.useProgram(this.programs.shadow);
      this._bindTex(0, gl.TEXTURE_2D, this.textures.depth);
      const u = this.uniforms.shadow;
      gl.uniform1i(u.uFlipY, 1);
      gl.uniform1i(u.uDepth, 0);
      gl.uniform4fv(u.uCamParams, camera.camParamsUniform);
      gl.uniform1f(u.uCamHeight, camera.camHeight);
      gl.uniform3fv(u.uOrbPos, lighting.orb.worldPos);
      gl.uniform1f(u.uOrbIntensity, lighting.orb.intensity);
      gl.uniform1i(u.uShadowSteps, q.shadowSteps);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // === Pass 1: Scene Composition ===
    gl.bindFramebuffer(gl.FRAMEBUFFER, sceneTarget.fbo);
    gl.viewport(0, 0, sceneTarget.width, sceneTarget.height);
    gl.useProgram(this.programs.scene);

    this._bindTex(0, gl.TEXTURE_2D, this.textures.original);
    this._bindTex(1, gl.TEXTURE_2D_ARRAY, this.textures.lightArray);
    this._bindTex(2, gl.TEXTURE_2D, this.textures.depth);
    this._bindTex(3, gl.TEXTURE_2D, this.textures.normal);
    this._bindTex(4, gl.TEXTURE_2D, this.textures.albedo);
    this._bindTex(5, gl.TEXTURE_2D, this.textures.maskA);
    this._bindTex(6, gl.TEXTURE_2D, this.textures.maskB);
    this._bindTex(7, gl.TEXTURE_2D, this.textures.maskTraffic);
    this._bindTex(8, gl.TEXTURE_2D, this.fbos.shadow.tex);

    const us = this.uniforms.scene;
    gl.uniform1i(us.uFlipY, 1);
    gl.uniform1i(us.uOriginal, 0);
    gl.uniform1i(us.uLightLayers, 1);
    gl.uniform1i(us.uDepth, 2);
    gl.uniform1i(us.uNormal, 3);
    gl.uniform1i(us.uAlbedo, 4);
    gl.uniform1i(us.uMaskA, 5);
    gl.uniform1i(us.uMaskB, 6);
    gl.uniform1i(us.uMaskTraffic, 7);
    gl.uniform1i(us.uShadowMap, 8);

    gl.uniform1i(us.uNeutralMode, isNeutral ? 1 : 0);
    gl.uniform1f(us.uTime, activeTime);
    gl.uniform2f(us.uResolution, sceneTarget.width, sceneTarget.height);

    gl.uniform4fv(us.uCamParams, camera.camParamsUniform);
    gl.uniform1f(us.uCamHeight, camera.camHeight);
    gl.uniform1f(us.uFocusDistance, camera.focusDistance);
    gl.uniform4fv(us.uCamMotion, camera.motionUniform);

    gl.uniform1fv(us.uLightEff, lighting.effectiveArray);
    gl.uniform3fv(us.uLightTint, lighting.tintArray);
    gl.uniform3fv(us.uLightWorldPos, lighting.worldPosArray);
    gl.uniform3fv(us.uLightColor, lighting.colorArray);

    gl.uniform3fv(us.uOrbPos, lighting.orb.worldPos);
    gl.uniform3fv(us.uOrbColor, lighting.orb.color);
    gl.uniform1f(us.uOrbIntensity, orbActive ? lighting.orb.intensity : 0.0);
    gl.uniform1i(us.uOrbVisible, lighting.orb.visible ? 1 : 0);
    gl.uniform1i(us.uUseShadowMap, useShadowPass ? 1 : 0);
    gl.uniform1i(us.uShadowSteps, useShadowPass ? 0 : q.shadowSteps);

    gl.uniform1i(us.uRainLayers, q.rainLayers);
    gl.uniform1f(us.uRainIntensity, weather.rainIntensity);
    gl.uniform1f(us.uRainSpeed, weather.rainSpeed);
    gl.uniform1f(us.uWindDir, weather.windDir);
    gl.uniform1f(us.uWindStrength, weather.windStrength);
    gl.uniform1f(us.uDropSize, weather.dropSize);
    gl.uniform1f(us.uRainVisibility, weather.rainVisibility);
    gl.uniform1f(us.uRippleIntensity, weather.rippleIntensity);
    gl.uniform1f(us.uFogDensity, weather.fogDensity);
    const atm = this.scene.atmosphere;
    gl.uniform3fv(us.uSkyFogColor, atm.skyFogColor);
    gl.uniform3fv(us.uAmbientSkyColor, atm.ambientSkyColor);

    gl.uniform1f(us.uLightningFlash, weather.flashLevel);
    gl.uniform3fv(us.uLightningDir, weather.lightningDir);
    gl.uniform1i(us.uBoltSegCount, weather.boltSegCount);
    gl.uniform4fv(us.uBoltSegs, weather.boltSegs);
    gl.uniform1fv(us.uBoltWidth, weather.boltWidth);

    gl.uniform4fv(us.uTrafficState, lighting.trafficSignal.stateUniform);

    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // === Pass 1.5: Downsampled Threshold Bloom / Film Halation ===
    if (!isNeutral && camera.bloom > 0.01) {
      const ub = this.uniforms.bloom;
      const bA = this.fbos.bloomA;
      const bB = this.fbos.bloomB;
      gl.useProgram(this.programs.bloom);

      // Extract bright highlights
      gl.bindFramebuffer(gl.FRAMEBUFFER, bA.fbo);
      gl.viewport(0, 0, bA.width, bA.height);
      this._bindTex(0, gl.TEXTURE_2D, sceneTarget.tex);
      gl.uniform1i(ub.uFlipY, 0);
      gl.uniform1i(ub.uTex, 0);
      gl.uniform2f(ub.uTexelSize, 1.0 / sceneTarget.width, 1.0 / sceneTarget.height);
      gl.uniform1i(ub.uPass, 0);
      gl.uniform1f(ub.uThreshold, camera.mode === 'film' ? 0.42 : 0.56);
      gl.uniform1f(ub.uSoftKnee, 0.5);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // Separable Gaussian blur iterations
      for (let it = 0; it < q.bloomIterations; it++) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, bB.fbo);
        gl.viewport(0, 0, bB.width, bB.height);
        this._bindTex(0, gl.TEXTURE_2D, bA.tex);
        gl.uniform2f(ub.uTexelSize, 1.0 / bA.width, 1.0 / bA.height);
        gl.uniform1i(ub.uPass, 1);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        gl.bindFramebuffer(gl.FRAMEBUFFER, bA.fbo);
        gl.viewport(0, 0, bA.width, bA.height);
        this._bindTex(0, gl.TEXTURE_2D, bB.tex);
        gl.uniform2f(ub.uTexelSize, 1.0 / bB.width, 1.0 / bB.height);
        gl.uniform1i(ub.uPass, 2);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
    }

    // === Pass 2: Camera Postprocessing ===
    if (isCCTV) {
      // Render CCTV postprocessing into dedicated 640x360 buffer, then blit to screen
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos.cctv.fbo);
      gl.viewport(0, 0, 640, 360);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    }

    gl.useProgram(this.programs.post);
    this._bindTex(0, gl.TEXTURE_2D, sceneTarget.tex);
    this._bindTex(1, gl.TEXTURE_2D, this.fbos.bloomA.tex);
    this._bindTex(2, gl.TEXTURE_2D, this.textures.depth);

    const up = this.uniforms.post;
    gl.uniform1i(up.uFlipY, 0);
    gl.uniform1i(up.uScene, 0);
    gl.uniform1i(up.uBloom, 1);
    gl.uniform1i(up.uDepth, 2);
    gl.uniform1i(up.uCameraMode, camera.getModeIndex());
    gl.uniform1f(up.uTime, activeTime);
    gl.uniform2f(up.uResolution, isCCTV ? 640 : this.canvas.width, isCCTV ? 360 : this.canvas.height);
    gl.uniform4fv(up.uCamParams, camera.camParamsUniform);
    gl.uniform1f(up.uFocusDistance, camera.focusDistance);
    gl.uniform1f(up.uExposure, camera.exposure);
    gl.uniform1f(up.uWhiteBalance, camera.whiteBalance);
    gl.uniform1f(up.uBloomStrength, camera.bloom);
    gl.uniform1f(up.uGrainStrength, camera.grain);
    gl.uniform1f(up.uVignette, camera.vignette);
    gl.uniform1f(up.uDofAmount, camera.dofAmount);
    gl.uniform1i(up.uReducedMotion, camera.reducedMotion ? 1 : 0);

    gl.drawArrays(gl.TRIANGLES, 0, 3);

    if (isCCTV) {
      this._blitFBOToScreen(this.fbos.cctv);
    }
  }

  _blitFBOToScreen(fboObj) {
    const gl = this.gl;
    gl.bindVertexArray(this.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.programs.bloom);
    this._bindTex(0, gl.TEXTURE_2D, fboObj.tex);
    const ub = this.uniforms.bloom;
    gl.uniform1i(ub.uFlipY, 0);
    gl.uniform1i(ub.uTex, 0);
    gl.uniform1i(ub.uPass, 3);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /**
   * Section 09 Neutral Validation at exact original image resolution:
   * Renders neutral diagnostic mode at native WxH and measures max/avg pixel error vs original.png.
   */
  validateNeutralAccuracy(lighting, weather, camera) {
    const gl = this.gl;
    const origW = this.bundle.width;
    const origH = this.bundle.height;
    const prevW = this.canvas.width;
    const prevH = this.canvas.height;
    const prevMode = camera.mode;

    this.canvas.width = origW;
    this.canvas.height = origH;
    this._rebuildFBOs(origW, origH);
    camera.mode = 'neutral';
    this.render(lighting, weather, camera, 0);

    const rendered = new Uint8Array(origW * origH * 4);
    gl.readPixels(0, 0, origW, origH, gl.RGBA, gl.UNSIGNED_BYTE, rendered);

    const ref = this.bundle.originalPx;
    let maxErr = 0;
    let sumErr = 0;
    let exactPixels = 0;
    const totalPixels = origW * origH;

    for (let y = 0; y < origH; y++) {
      // WebGL readPixels is bottom-up; originalPx is top-down
      const glRow = (origH - 1 - y) * origW;
      const refRow = y * origW;
      for (let x = 0; x < origW; x++) {
        const gIdx = (glRow + x) * 4;
        const rIdx = (refRow + x) * 4;
        const dr = Math.abs(rendered[gIdx] - ref[rIdx]);
        const dg = Math.abs(rendered[gIdx + 1] - ref[rIdx + 1]);
        const db = Math.abs(rendered[gIdx + 2] - ref[rIdx + 2]);
        const m = Math.max(dr, dg, db);
        if (m > maxErr) maxErr = m;
        if (m === 0) exactPixels++;
        sumErr += dr + dg + db;
      }
    }

    // Restore display state
    camera.mode = prevMode;
    this.canvas.width = prevW;
    this.canvas.height = prevH;
    this._rebuildFBOs(prevW, prevH);

    return {
      width: origW,
      height: origH,
      maxChannelError255: maxErr,
      avgChannelError255: +(sumErr / (totalPixels * 3)).toFixed(4),
      exactMatchPercent: +((exactPixels / totalPixels) * 100).toFixed(2),
    };
  }
}
