// Web Worker for Section 08 Image Preprocessing Pipeline
// Performs:
//  08.1 Pyramid NCC subpixel registration + bilinear warp
//  08.2 sRGB -> Linear RGB Float32 conversion
//  08.3 Robust per-channel exposure & white-balance compensation
//  08.4 Light extraction L_i = P - Q_i
//  08.5 Shared texture noise suppression (per-pixel median of non-influenced residuals)
//  08.6 Shared ambient light recovery R = LowPass(B - A) with 3D inverse-square weights

import { SRGB8_TO_LINEAR, linearToSrgb, encodeF16Z } from '../src/utils/float16.js';
import { linearRGBToLuminance, estimateSubpixelShift, warpLinearRGB } from './alignment.js';

function rgba8ToLinearRGB(u8, w, h) {
  const out = new Float32Array(w * h * 3);
  for (let i = 0, p = 0, q = 0; i < w * h; i++, p += 4, q += 3) {
    out[q]     = SRGB8_TO_LINEAR[u8[p]];
    out[q + 1] = SRGB8_TO_LINEAR[u8[p + 1]];
    out[q + 2] = SRGB8_TO_LINEAR[u8[p + 2]];
  }
  return out;
}

function linearRGBToRGBA8(rgb, w, h, exposure = 1.0) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0, p = 0, q = 0; i < w * h; i++, p += 4, q += 3) {
    out[p]     = Math.max(0, Math.min(255, Math.round(linearToSrgb(Math.max(0, rgb[q] * exposure)) * 255)));
    out[p + 1] = Math.max(0, Math.min(255, Math.round(linearToSrgb(Math.max(0, rgb[q + 1] * exposure)) * 255)));
    out[p + 2] = Math.max(0, Math.min(255, Math.round(linearToSrgb(Math.max(0, rgb[q + 2] * exposure)) * 255)));
    out[p + 3] = 255;
  }
  return out;
}

function smoothstep(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / Math.max(1e-6, e1 - e0)));
  return t * t * (3 - 2 * t);
}

function buildInfluenceMask(lightCfg, w, h) {
  const mask = new Float32Array(w * h);
  const { center, radii, softness, box } = lightCfg.influenceMask;
  const [cx, cy] = center;
  const [rx, ry] = radii;
  const [bx0, by0, bx1, by1] = box;
  const soft = softness ?? 0.3;

  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    const by = smoothstep(by0 - 0.04, by0 + 0.04, v) * (1 - smoothstep(by1 - 0.04, by1 + 0.04, v));
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const bx = smoothstep(bx0 - 0.04, bx0 + 0.04, u) * (1 - smoothstep(bx1 - 0.04, bx1 + 0.04, u));
      const d = Math.hypot((u - cx) / rx, (v - cy) / ry);
      const radial = 1.0 - smoothstep(1.0 - soft, 1.0 + soft * 0.5, d);
      mask[y * w + x] = Math.max(0, Math.min(1, Math.max(radial, bx * by * 0.65)));
    }
  }
  return mask;
}

/**
 * Robust per-channel gain estimation (median of ratios P/Q outside light influence).
 */
function estimateExposureGain(P, Q, refRegions, influenceMask, w, h) {
  const samples = [[], [], []];
  const step = 3;
  for (let y = 0; y < h; y += step) {
    const v = (y + 0.5) / h;
    for (let x = 0; x < w; x += step) {
      const u = (x + 0.5) / w;
      const idx = y * w + x;
      if (influenceMask[idx] > 0.08) continue;

      let inRef = !refRegions || refRegions.length === 0;
      if (!inRef) {
        for (const [x0, y0, x1, y1] of refRegions) {
          if (u >= x0 && u <= x1 && v >= y0 && v <= y1) {
            inRef = true;
            break;
          }
        }
      }
      if (!inRef) continue;

      const p3 = idx * 3;
      const pr = P[p3], pg = P[p3 + 1], pb = P[p3 + 2];
      const qr = Q[p3], qg = Q[p3 + 1], qb = Q[p3 + 2];
      const lumP = 0.2126 * pr + 0.7152 * pg + 0.0722 * pb;
      const lumQ = 0.2126 * qr + 0.7152 * qg + 0.0722 * qb;
      // Reject very dark noisy pixels and clipped highlights
      if (lumP < 0.012 || lumP > 0.65 || lumQ < 0.012 || lumQ > 0.65) continue;
      if (qr > 0.008) samples[0].push(pr / qr);
      if (qg > 0.008) samples[1].push(pg / qg);
      if (qb > 0.008) samples[2].push(pb / qb);
    }
  }

  const gains = [1, 1, 1];
  for (let c = 0; c < 3; c++) {
    const arr = samples[c];
    if (arr.length >= 40) {
      arr.sort((a, b) => a - b);
      // Trimmed median (middle 50% mean for smoothness, clamped to plausible range)
      const lo = Math.floor(arr.length * 0.25);
      const hi = Math.floor(arr.length * 0.75);
      let s = 0;
      for (let i = lo; i < hi; i++) s += arr[i];
      const g = s / Math.max(1, hi - lo);
      gains[c] = Math.max(0.85, Math.min(1.18, g));
    }
  }
  return gains;
}

function applyGain(Q, gains) {
  const out = new Float32Array(Q.length);
  const [gr, gg, gb] = gains;
  for (let i = 0; i < Q.length; i += 3) {
    out[i]     = Q[i] * gr;
    out[i + 1] = Q[i + 1] * gg;
    out[i + 2] = Q[i + 2] * gb;
  }
  return out;
}

/**
 * Separable box blur (3 passes approximates Gaussian low-pass cleanly in O(N)).
 */
function lowPassRGB(src, w, h, radius) {
  let cur = src.slice();
  let tmp = new Float32Array(src.length);

  for (let pass = 0; pass < 3; pass++) {
    // Horizontal
    for (let y = 0; y < h; y++) {
      let sr = 0, sg = 0, sb = 0;
      const row = y * w;
      const span = 2 * radius + 1;
      for (let k = -radius; k <= radius; k++) {
        const cx = Math.max(0, Math.min(w - 1, k));
        const p = (row + cx) * 3;
        sr += cur[p]; sg += cur[p + 1]; sb += cur[p + 2];
      }
      for (let x = 0; x < w; x++) {
        const o = (row + x) * 3;
        tmp[o] = sr / span; tmp[o + 1] = sg / span; tmp[o + 2] = sb / span;
        const xAdd = Math.min(w - 1, x + radius + 1);
        const xSub = Math.max(0, x - radius);
        const pAdd = (row + xAdd) * 3;
        const pSub = (row + xSub) * 3;
        sr += cur[pAdd] - cur[pSub];
        sg += cur[pAdd + 1] - cur[pSub + 1];
        sb += cur[pAdd + 2] - cur[pSub + 2];
      }
    }
    // Vertical
    for (let x = 0; x < w; x++) {
      let sr = 0, sg = 0, sb = 0;
      const span = 2 * radius + 1;
      for (let k = -radius; k <= radius; k++) {
        const cy = Math.max(0, Math.min(h - 1, k));
        const p = (cy * w + x) * 3;
        sr += tmp[p]; sg += tmp[p + 1]; sb += tmp[p + 2];
      }
      for (let y = 0; y < h; y++) {
        const o = (y * w + x) * 3;
        cur[o] = sr / span; cur[o + 1] = sg / span; cur[o + 2] = sb / span;
        const yAdd = Math.min(h - 1, y + radius + 1);
        const ySub = Math.max(0, y - radius);
        const pAdd = (yAdd * w + x) * 3;
        const pSub = (ySub * w + x) * 3;
        sr += tmp[pAdd] - tmp[pSub];
        sg += tmp[pAdd + 1] - tmp[pSub + 1];
        sb += tmp[pAdd + 2] - tmp[pSub + 2];
      }
    }
  }
  return cur;
}

function reconstructWorldPos(u, v, depth01, camera) {
  const aspect = camera.width / camera.height;
  const tanHalfY = Math.tan((camera.fovYDegrees * Math.PI) / 360.0);
  const tanHalfX = tanHalfY * aspect;
  const near = camera.nearMeters;
  const far = camera.farMeters;
  // Decode logarithmic depth: near * (far / near)^depth01
  const zDist = near * Math.pow(far / near, Math.max(0, Math.min(1, depth01)));
  const ndcX = u * 2.0 - 1.0;
  const ndcY = 1.0 - v * 2.0;
  return [
    ndcX * tanHalfX * zDist,
    camera.heightMeters + ndcY * tanHalfY * zDist,
    -zDist,
  ];
}

function median7(a, b, c, d, e, f, g) {
  const arr = [a, b, c, d, e, f, g];
  arr.sort((x, y) => x - y);
  return arr[3];
}

self.onmessage = async (ev) => {
  const {
    width,
    height,
    scene,
    originalRGBA,
    allOffRGBA,
    lightOffRGBAs,
    depthRGBA,
    manualShifts,
    options,
  } = ev.data;

  const post = (msg) => self.postMessage({ type: 'progress', ...msg });

  try {
    post({ step: 'Converting sRGB images to linear Float32 RGB…', pct: 5 });
    const P = rgba8ToLinearRGB(originalRGBA, width, height);
    const A_raw = rgba8ToLinearRGB(allOffRGBA, width, height);
    const P_lum = linearRGBToLuminance(P, width, height);

    const depth01 = new Float32Array(width * height);
    for (let i = 0; i < width * height; i++) {
      depth01[i] = depthRGBA[i * 4] / 255.0;
    }

    const numLights = scene.lights.length;
    const masks = scene.lights.map((l) => buildInfluenceMask(l, width, height));
    const stats = {
      width,
      height,
      lights: [],
      allOffAlignment: null,
      reconstruction: {},
    };

    // Align all-off image to original
    post({ step: 'Aligning all-off image via pyramid NCC…', pct: 12 });
    const A_lum = linearRGBToLuminance(A_raw, width, height);
    const allOffAlign = options.autoAlign
      ? estimateSubpixelShift(P_lum, A_lum, null, width, height, 4)
      : { dx: 0, dy: 0, ncc: 1, zeroNcc: 1 };
    const A = warpLinearRGB(A_raw, width, height, allOffAlign.dx, allOffAlign.dy);
    stats.allOffAlignment = allOffAlign;

    // Process each light-off image: register -> exposure compensate -> extract L_i = P - Q_i
    const rawLayers = [];
    for (let i = 0; i < numLights; i++) {
      const lCfg = scene.lights[i];
      post({ step: `Registering & extracting ${lCfg.id} (${lCfg.nameEn})…`, pct: 16 + i * 7 });

      const Q_raw = rgba8ToLinearRGB(lightOffRGBAs[i], width, height);
      const Q_lum = linearRGBToLuminance(Q_raw, width, height);
      const manual = manualShifts?.[i] || { dx: 0, dy: 0 };

      let align = { dx: 0, dy: 0, ncc: 1, zeroNcc: 1 };
      if (options.autoAlign) {
        align = estimateSubpixelShift(P_lum, Q_lum, masks[i], width, height, 5);
      }
      const dx = align.dx + (manual.dx || 0);
      const dy = align.dy + (manual.dy || 0);
      const Q_aligned = warpLinearRGB(Q_raw, width, height, dx, dy);

      const gains = options.exposureComp
        ? estimateExposureGain(P, Q_aligned, lCfg.exposureRefRegions, masks[i], width, height)
        : [1, 1, 1];
      const Q_corr = applyGain(Q_aligned, gains);

      // L_i = P - Q_i (signed Float32 preserved until denoising)
      const L = new Float32Array(width * height * 3);
      for (let k = 0; k < L.length; k++) {
        L[k] = P[k] - Q_corr[k];
      }
      rawLayers.push(L);
      stats.lights.push({
        id: lCfg.id,
        dx: +dx.toFixed(3),
        dy: +dy.toFixed(3),
        ncc: +align.ncc.toFixed(5),
        gains: gains.map((g) => +g.toFixed(4)),
      });
    }

    // 08.5 Shared Texture Noise Suppression
    // Compute per-pixel median residual across the 7 layers; separate high-frequency shared redraw noise
    // from legitimate low-frequency shared illumination so we never wipe out true light overlap!
    post({ step: 'Removing shared AI redraw texture noise (median filter)…', pct: 68 });
    const sharedMedian = new Float32Array(width * height * 3);
    if (options.denoiseShared && numLights === 7) {
      for (let k = 0; k < sharedMedian.length; k++) {
        sharedMedian[k] = median7(
          rawLayers[0][k], rawLayers[1][k], rawLayers[2][k],
          rawLayers[3][k], rawLayers[4][k], rawLayers[5][k], rawLayers[6][k]
        );
      }
      // Keep only high-frequency component of sharedMedian (subtract its low-pass) so low-freq overlap stays intact
      const sharedLow = lowPassRGB(sharedMedian, width, height, 10);
      for (let idx = 0; idx < width * height; idx++) {
        const p3 = idx * 3;
        const hfR = sharedMedian[p3] - sharedLow[p3];
        const hfG = sharedMedian[p3 + 1] - sharedLow[p3 + 1];
        const hfB = sharedMedian[p3 + 2] - sharedLow[p3 + 2];
        for (let i = 0; i < numLights; i++) {
          const m = masks[i][idx];
          // Outside light's influence mask, suppress noisy high-frequency & faint residual fluctuations
          const keep = 0.08 + 0.92 * m;
          const L = rawLayers[i];
          L[p3]     = (L[p3]     - hfR * 0.85) * keep;
          L[p3 + 1] = (L[p3 + 1] - hfG * 0.85) * keep;
          L[p3 + 2] = (L[p3 + 2] - hfB * 0.85) * keep;
          // Suppress sub-threshold negative noise
          if (L[p3] < 0) L[p3] = Math.max(L[p3] * 0.25, -0.008);
          if (L[p3 + 1] < 0) L[p3 + 1] = Math.max(L[p3 + 1] * 0.25, -0.008);
          if (L[p3 + 2] < 0) L[p3 + 2] = Math.max(L[p3 + 2] * 0.25, -0.008);
        }
      }
    }

    // 08.6 Shared Ambient Light Recovery
    // B = P - sum(L_i)
    // R = LowPass(B - A)
    // Distribute positive missing ambient bounce R back to lights via inverse-square 3D distance weights w_i
    post({ step: 'Recovering shared indirect ambient illumination…', pct: 78 });
    const B = new Float32Array(width * height * 3);
    const diffBA = new Float32Array(width * height * 3);
    for (let k = 0; k < B.length; k++) {
      let sumL = 0;
      for (let i = 0; i < numLights; i++) sumL += rawLayers[i][k];
      B[k] = P[k] - sumL;
      diffBA[k] = B[k] - A[k];
    }

    const R = options.ambientRecovery
      ? lowPassRGB(diffBA, width, height, 18)
      : new Float32Array(width * height * 3);

    const cam = { ...scene.camera, width, height };
    const lightWorld = scene.lights.map((l) => l.worldPosition);
    const eps = 2.5; // prevents division spikes near light emitters

    if (options.ambientRecovery) {
      const weights = new Float32Array(numLights);
      for (let y = 0; y < height; y++) {
        const v = (y + 0.5) / height;
        for (let x = 0; x < width; x++) {
          const u = (x + 0.5) / width;
          const idx = y * width + x;
          const p3 = idx * 3;
          const rr = R[p3], rg = R[p3 + 1], rb = R[p3 + 2];
          // Only distribute positive missing indirect illumination (and small negative over-subtraction correction)
          if (Math.abs(rr) < 1e-5 && Math.abs(rg) < 1e-5 && Math.abs(rb) < 1e-5) continue;

          const wp = reconstructWorldPos(u, v, depth01[idx], cam);
          let wSum = 0;
          for (let i = 0; i < numLights; i++) {
            const lp = lightWorld[i];
            const d2 = (wp[0] - lp[0]) ** 2 + (wp[1] - lp[1]) ** 2 + (wp[2] - lp[2]) ** 2;
            // Weight by inverse-square 3D distance + gentle bias from influence mask
            const wgt = (0.35 + 0.65 * masks[i][idx]) / Math.max(d2, eps);
            weights[i] = wgt;
            wSum += wgt;
          }
          const invSum = wSum > 1e-9 ? 1.0 / wSum : 1.0 / numLights;
          for (let i = 0; i < numLights; i++) {
            const wi = weights[i] * invSum;
            const L = rawLayers[i];
            // Prevent excessive negative illumination when correcting over-subtraction
            L[p3]     = Math.max(-0.015, L[p3] + wi * rr);
            L[p3 + 1] = Math.max(-0.015, L[p3 + 1] + wi * rg);
            L[p3 + 2] = Math.max(-0.015, L[p3 + 2] + wi * rb);
          }
        }
      }
    }

    // Recompute final reconstructed all-off: B_final = max(P - sum(L_i_corrected), 0)
    post({ step: 'Validating reconstructed blackout & encoding Float16 HDR layers…', pct: 88 });
    const B_final = new Float32Array(width * height * 3);
    let sumAbsErr = 0;
    let sumSqErr = 0;
    let maxErr = 0;
    let sumAbsBefore = 0;
    for (let k = 0; k < B_final.length; k++) {
      let sumL = 0;
      for (let i = 0; i < numLights; i++) sumL += rawLayers[i][k];
      B_final[k] = Math.max(0, P[k] - sumL);
      const err = Math.abs(B_final[k] - A[k]);
      sumAbsErr += err;
      sumSqErr += err * err;
      if (err > maxErr) maxErr = err;
      sumAbsBefore += Math.abs(Math.max(0, B[k]) - A[k]);
    }
    const totalChannels = B_final.length;
    stats.reconstruction = {
      maeBeforeAmbientRecovery: +(sumAbsBefore / totalChannels).toFixed(5),
      maeAfterAmbientRecovery: +(sumAbsErr / totalChannels).toFixed(5),
      rmseAfterAmbientRecovery: +(Math.sqrt(sumSqErr / totalChannels)).toFixed(5),
      maxLinearError: +maxErr.toFixed(5),
    };

    // Pack each light layer to Float16 compressed binary (.f16z) + inspectable sRGB preview PNG
    const encodedF16Z = [];
    const previewRGBAs = [];
    for (let i = 0; i < numLights; i++) {
      const L = rawLayers[i];
      const rgbaF32 = new Float32Array(width * height * 4);
      let maxVal = 0;
      let energy = 0;
      for (let idx = 0, p3 = 0, p4 = 0; idx < width * height; idx++, p3 += 3, p4 += 4) {
        rgbaF32[p4]     = L[p3];
        rgbaF32[p4 + 1] = L[p3 + 1];
        rgbaF32[p4 + 2] = L[p3 + 2];
        rgbaF32[p4 + 3] = masks[i][idx];
        const m = Math.max(L[p3], L[p3 + 1], L[p3 + 2]);
        if (m > maxVal) maxVal = m;
        energy += Math.max(0, 0.2126 * L[p3] + 0.7152 * L[p3 + 1] + 0.0722 * L[p3 + 2]);
      }
      stats.lights[i].maxLinear = +maxVal.toFixed(4);
      stats.lights[i].meanLuminance = +(energy / (width * height)).toFixed(5);
      encodedF16Z.push(await encodeF16Z(rgbaF32, width, height));
      previewRGBAs.push(linearRGBToRGBA8(L, width, height, 1.0));
    }

    const reconAllOffRGBA = linearRGBToRGBA8(B_final, width, height, 1.0);
    const sharedNoiseRGBA = linearRGBToRGBA8(sharedMedian, width, height, 3.0);

    post({ step: 'Done!', pct: 100 });
    self.postMessage(
      {
        type: 'result',
        stats,
        encodedF16Z,
        previewRGBAs,
        reconAllOffRGBA,
        sharedNoiseRGBA,
      },
      [
        ...encodedF16Z.map((u) => u.buffer),
        ...previewRGBAs.map((u) => u.buffer),
        reconAllOffRGBA.buffer,
        sharedNoiseRGBA.buffer,
      ]
    );
  } catch (err) {
    self.postMessage({ type: 'error', message: err.stack || String(err) });
  }
};
