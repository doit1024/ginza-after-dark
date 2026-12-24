// Dependency-free Auxiliary Map Generator + Section 08 Image Preprocessing Orchestrator
import { SRGB8_TO_LINEAR, linearToSrgb } from '../src/utils/float16.js';

const canvas = document.getElementById('previewCanvas');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const progressEl = document.getElementById('progressFill');
const logEl = document.getElementById('log');
const previewSelect = document.getElementById('previewSelect');
const manualAlignGrid = document.getElementById('manualAlignGrid');

const state = {
  scene: null,
  width: 1344,
  height: 756,
  previews: {},
  stats: null,
};

function log(msg) {
  logEl.textContent += msg + '\n';
  logEl.scrollTop = logEl.scrollHeight;
}

function setStatus(text, pct = null) {
  statusEl.textContent = text;
  if (pct !== null) progressEl.style.width = `${Math.max(0, Math.min(100, pct))}%`;
}

async function loadImagePixels(url) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = () => reject(new Error(`Failed to load ${url}`));
    img.src = url + '?t=' + Date.now();
  });
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const data = g.getImageData(0, 0, c.width, c.height);
  return { width: c.width, height: c.height, data: data.data, img };
}

async function rgbaToPngBlob(rgba, w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  const id = new ImageData(new Uint8ClampedArray(rgba), w, h);
  g.putImageData(id, 0, 0);
  return await new Promise((res) => c.toBlob(res, 'image/png'));
}

async function saveBinary(relPath, blobOrUint8) {
  if (!document.getElementById('optAutoSave').checked) return false;
  const res = await fetch(`/api/save?path=${encodeURIComponent(relPath)}`, {
    method: 'POST',
    body: blobOrUint8,
  });
  if (!res.ok) {
    throw new Error(`Save failed (${res.status}) for ${relPath}`);
  }
  const json = await res.json();
  log(`  saved ${relPath} (${(json.bytes / 1024).toFixed(1)} KB)`);
  return true;
}

function showPreview(key) {
  const rgba = state.previews[key];
  if (!rgba) return;
  canvas.width = state.width;
  canvas.height = state.height;
  ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), state.width, state.height), 0, 0);
}

function smoothstep(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / Math.max(1e-6, e1 - e0)));
  return t * t * (3 - 2 * t);
}

// Helper: draw anti-aliased normalized polygons onto an offscreen canvas and return alpha/luminance mask Float32Array
function rasterizePolygons(w, h, drawFn, blurPx = 0) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  g.clearRect(0, 0, w, h);
  if (blurPx > 0) g.filter = `blur(${blurPx}px)`;
  drawFn(g, w, h);
  g.filter = 'none';
  const px = g.getImageData(0, 0, w, h).data;
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = px[i * 4] / 255.0;
  return out;
}

function fillPoly(g, w, h, pts, color = '#fff') {
  g.fillStyle = color;
  g.beginPath();
  pts.forEach(([x, y], idx) => {
    if (idx === 0) g.moveTo(x * w, y * h);
    else g.lineTo(x * w, y * h);
  });
  g.closePath();
  g.fill();
}

function fillRectN(g, w, h, x, y, rw, rh, color = '#fff') {
  g.fillStyle = color;
  g.fillRect(x * w, y * h, rw * w, rh * h);
}

function maskToRGBA(mask, w, h) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0, p = 0; i < w * h; i++, p += 4) {
    const v = Math.max(0, Math.min(255, Math.round(mask[i] * 255)));
    out[p] = v;
    out[p + 1] = v;
    out[p + 2] = v;
    out[p + 3] = 255;
  }
  return out;
}

/**
 * Derive light-off-06.png (vending machine extinguished) via linear-space residual isolation
 * from original.png, all-off.png (which has the AI-generated unlit vending machine & dark alley),
 * and the 6 other AI light-off edits.
 */
async function generateLightOff06(orig, allOff, otherLightOffs, w, h) {
  log('Deriving light-off-06.png (vending machine L6) via residual difference isolation…');
  const out = new Uint8ClampedArray(orig.data);

  // Soft mask covering vending machine cabinet, adjacent stone wall, bicycle, and cool-blue road spill
  const vmCore = rasterizePolygons(w, h, (g, W, H) => {
    fillPoly(g, W, H, [
      [0.706, 0.538], [0.742, 0.542], [0.742, 0.716], [0.706, 0.718]
    ]);
  }, 4);

  const vmRegion = rasterizePolygons(w, h, (g, W, H) => {
    fillPoly(g, W, H, [
      [0.640, 0.480], [0.835, 0.490], [0.875, 0.890], [0.645, 0.915]
    ]);
  }, 24);

  for (let i = 0; i < w * h; i++) {
    const mReg = vmRegion[i];
    if (mReg < 0.005) continue;
    const p = i * 4;
    const mCore = vmCore[i];

    // Linear RGB of original and all-off
    const pr = SRGB8_TO_LINEAR[orig.data[p]];
    const pg = SRGB8_TO_LINEAR[orig.data[p + 1]];
    const pb = SRGB8_TO_LINEAR[orig.data[p + 2]];

    const ar = SRGB8_TO_LINEAR[allOff.data[p]];
    const ag = SRGB8_TO_LINEAR[allOff.data[p + 1]];
    const ab = SRGB8_TO_LINEAR[allOff.data[p + 2]];

    // Total removed illumination from all-off
    const totR = Math.max(0, pr - ar);
    const totG = Math.max(0, pg - ag);
    const totB = Math.max(0, pb - ab);

    // Sum of illumination already accounted for by L1, L2, L3, L4, L5, L7
    let othR = 0, othG = 0, othB = 0;
    for (const q of otherLightOffs) {
      othR += Math.max(0, pr - SRGB8_TO_LINEAR[q.data[p]]);
      othG += Math.max(0, pg - SRGB8_TO_LINEAR[q.data[p + 1]]);
      othB += Math.max(0, pb - SRGB8_TO_LINEAR[q.data[p + 2]]);
    }

    // Residual attributable specifically to L6 (vending machine)
    // Inside the vending cabinet core, replace cleanly with all-off's unlit cabinet;
    // outside on walls/bicycle/wet asphalt, remove only the cool-blue residual not owned by L5 or L7.
    const resR = Math.max(0, totR - othR * 0.92);
    const resG = Math.max(0, totG - othG * 0.92);
    const resB = Math.max(0, totB - othB * 0.92);

    // Cool-blue preference outside the cabinet so warm boutique/alley bounce isn't touched
    const coolness = smoothstep(-0.01, 0.05, (resB - resR * 0.72) + (pb - pr) * 0.35);
    const spillWeight = mReg * (0.35 + 0.65 * coolness);

    const remR = resR * Math.max(mCore, spillWeight);
    const remG = resG * Math.max(mCore, spillWeight);
    const remB = resB * Math.max(mCore, spillWeight);

    // Blend smoothly toward allOff inside the cabinet core
    let nr = Math.max(ar, pr - remR);
    let ng = Math.max(ag, pg - remG);
    let nb = Math.max(ab, pb - remB);

    nr = nr * (1 - mCore) + ar * mCore;
    ng = ng * (1 - mCore) + ag * mCore;
    nb = nb * (1 - mCore) + ab * mCore;

    out[p]     = Math.max(0, Math.min(255, Math.round(linearToSrgb(nr) * 255)));
    out[p + 1] = Math.max(0, Math.min(255, Math.round(linearToSrgb(ng) * 255)));
    out[p + 2] = Math.max(0, Math.min(255, Math.round(linearToSrgb(nb) * 255)));
    out[p + 3] = 255;
  }

  return out;
}

/**
 * Generate architecturally calibrated, pixel-aligned Depth, Normal, Albedo & 9 Semantic Masks
 * directly calibrated to the 1344x756 Ginza street corner master photograph.
 */
async function generateAuxiliaryMaps(scene, orig, allOff, w, h) {
  log('Generating calibrated metric depth, camera-space normals, intrinsic albedo, and 9 semantic masks…');

  // 1. SKY MASK (upper-right sky gap + tiny left gap, refined by dark navy blue chroma)
  const skyPoly = rasterizePolygons(w, h, (g, W, H) => {
    // Upper-right night sky above alley & corner building
    fillPoly(g, W, H, [
      [0.822, 0.0], [0.972, 0.0], [0.968, 0.395], [0.916, 0.435],
      [0.902, 0.335], [0.880, 0.250], [0.875, 0.195], [0.835, 0.190], [0.822, 0.080]
    ]);
  }, 1.5);

  const maskSky = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const m = skyPoly[i];
    if (m < 0.01) continue;
    const p = i * 4;
    const r = allOff.data[p] / 255;
    const g = allOff.data[p + 1] / 255;
    const b = allOff.data[p + 2] / 255;
    // Exclude dark silhouetted poles/cables/rooftops where b is very low
    const blueSky = smoothstep(0.06, 0.14, b) * smoothstep(-0.01, 0.04, b - r);
    maskSky[i] = m * (0.25 + 0.75 * blueSky);
  }

  // 2. ROAD MASK (all wet asphalt below curbs, sweeping down the right alley to vanishing point)
  const maskRoad = rasterizePolygons(w, h, (g, W, H) => {
    fillPoly(g, W, H, [
      [0.0, 0.680], [0.165, 0.678], [0.215, 0.675], [0.305, 0.675],
      [0.180, 0.725], [0.155, 0.752], [0.220, 0.772], [0.360, 0.788],
      [0.525, 0.802], [0.655, 0.790], [0.715, 0.735], [0.815, 0.672],
      [0.895, 0.625], [0.955, 0.602], [0.962, 0.665], [1.0, 0.715],
      [1.0, 1.0], [0.0, 1.0]
    ]);
  }, 1.5);

  // 3. SIDEWALK MASK (raised corner sidewalk + left izakaya/konbini sidewalk)
  const maskSidewalk = rasterizePolygons(w, h, (g, W, H) => {
    // Corner sidewalk around boutique
    fillPoly(g, W, H, [
      [0.155, 0.742], [0.185, 0.720], [0.320, 0.692], [0.425, 0.712],
      [0.595, 0.738], [0.695, 0.720], [0.720, 0.730], [0.652, 0.790],
      [0.525, 0.802], [0.360, 0.788], [0.218, 0.770]
    ]);
    // Left izakaya/konbini curb strip
    fillPoly(g, W, H, [
      [0.0, 0.668], [0.325, 0.656], [0.325, 0.680], [0.0, 0.686]
    ]);
  }, 1.5);

  // 4. GLASS MASK (boutique windows, upper office windows, konbini glass, izakaya sliding glass, vending front)
  const maskGlass = rasterizePolygons(w, h, (g, W, H) => {
    // Luxury boutique front glass
    fillPoly(g, W, H, [[0.428, 0.472], [0.568, 0.464], [0.568, 0.726], [0.428, 0.714]]);
    // Luxury boutique curved right-corner glass
    fillPoly(g, W, H, [[0.614, 0.466], [0.685, 0.474], [0.685, 0.722], [0.614, 0.730]]);
    // 2nd floor front office window (reflecting red neon)
    fillPoly(g, W, H, [[0.424, 0.220], [0.568, 0.184], [0.568, 0.324], [0.424, 0.352]]);
    // 2nd floor corner right glass
    fillPoly(g, W, H, [[0.606, 0.168], [0.688, 0.188], [0.688, 0.328], [0.606, 0.318]]);
    // 2nd floor alley-side windows
    fillPoly(g, W, H, [[0.706, 0.215], [0.795, 0.315], [0.795, 0.425], [0.706, 0.355]]);
    // 3rd floor front windows
    fillPoly(g, W, H, [[0.424, 0.0], [0.568, 0.0], [0.568, 0.068], [0.424, 0.105]]);
    // Convenience store glass front
    fillPoly(g, W, H, [[0.200, 0.525], [0.325, 0.528], [0.325, 0.658], [0.200, 0.658]]);
    // Mid-left building upper windows
    fillPoly(g, W, H, [[0.208, 0.088], [0.315, 0.135], [0.315, 0.208], [0.208, 0.172]]);
    fillPoly(g, W, H, [[0.208, 0.220], [0.315, 0.258], [0.315, 0.332], [0.208, 0.305]]);
    fillPoly(g, W, H, [[0.208, 0.365], [0.315, 0.390], [0.315, 0.456], [0.208, 0.440]]);
    // Vending machine glass display
    fillPoly(g, W, H, [[0.720, 0.548], [0.739, 0.550], [0.739, 0.642], [0.720, 0.642]]);
    // Izakaya 2nd floor windows
    fillPoly(g, W, H, [[0.042, 0.335], [0.145, 0.360], [0.145, 0.435], [0.042, 0.420]]);
  }, 1.0);

  // 5. METAL MASK (poles, bollards, manhole cover, drainage grate, AC units, bicycle, vending cabinet)
  const rawMetalPoles = rasterizePolygons(w, h, (g, W, H) => {
    // Street lamp pole & arm (tight tapered silhouette ROI)
    fillPoly(g, W, H, [[0.156, 0.108], [0.242, 0.134], [0.242, 0.152], [0.156, 0.130]]);
    fillPoly(g, W, H, [[0.236, 0.128], [0.241, 0.128], [0.242, 0.742], [0.235, 0.742]]);
    // Traffic signal pole & arm & head
    fillPoly(g, W, H, [[0.314, 0.342], [0.320, 0.342], [0.321, 0.762], [0.314, 0.762]]);
    fillRectN(g, W, H, 0.312, 0.386, 0.052, 0.011);
    fillRectN(g, W, H, 0.346, 0.410, 0.020, 0.068);
    // Pedestrian bollards (tightly aligned to actual bollard tops & widths)
    fillRectN(g, W, H, 0.170, 0.686, 0.007, 0.052);
    fillRectN(g, W, H, 0.202, 0.692, 0.007, 0.054);
    fillRectN(g, W, H, 0.254, 0.694, 0.007, 0.062);
    fillRectN(g, W, H, 0.292, 0.662, 0.005, 0.042);
    fillRectN(g, W, H, 0.327, 0.704, 0.007, 0.068);
    fillRectN(g, W, H, 0.520, 0.704, 0.009, 0.096);
  }, 0.5);

  const rawMetalFixtures = rasterizePolygons(w, h, (g, W, H) => {
    // Foreground circular manhole cover
    g.fillStyle = '#fff';
    g.beginPath();
    g.ellipse(0.606 * W, 0.925 * H, 0.056 * W, 0.025 * H, 0.0, 0, Math.PI * 2);
    g.fill();
    // Stormwater drainage grate diagonal band
    fillPoly(g, W, H, [[0.115, 0.995], [0.548, 0.806], [0.562, 0.812], [0.180, 1.0]]);
    // Vending machine metal chassis
    fillPoly(g, W, H, [[0.708, 0.542], [0.741, 0.545], [0.741, 0.715], [0.708, 0.715]]);
    // Outdoor AC units on alley wall
    fillPoly(g, W, H, [[0.760, 0.464], [0.805, 0.472], [0.805, 0.538], [0.760, 0.532]]);
    // Parked bicycle
    fillPoly(g, W, H, [[0.752, 0.625], [0.796, 0.625], [0.796, 0.715], [0.752, 0.715]]);
    // Izakaya AC unit
    fillRectN(g, W, H, 0.014, 0.425, 0.036, 0.048);
  }, 1.0);

  // Precompute all-off luminance for pixel-accurate dark steel silhouette gating
  const allOffLum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    allOffLum[i] = (0.2126 * allOff.data[p] + 0.7152 * allOff.data[p + 1] + 0.0722 * allOff.data[p + 2]) / 255.0;
  }

  const maskMetal = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    // Dark metal silhouettes in all-off have luminance well below surrounding stone/konbini/crosswalk
    const darkSilhouette = 1.0 - smoothstep(0.065, 0.135, allOffLum[i]);
    maskMetal[i] = Math.max(rawMetalFixtures[i], rawMetalPoles[i] * darkSilhouette);
  }

  // 6. BUILDINGS MASK (everything not sky, not road, not sidewalk)
  const maskBuildings = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    maskBuildings[i] = Math.max(0, Math.min(1, 1.0 - Math.max(maskSky[i], maskRoad[i], maskSidewalk[i])));
  }

  // 7. PUDDLES MASK (strictly on road/low curb, combining standing-water pools + actual specular sheen)
  const puddleZones = rasterizePolygons(w, h, (g, W, H) => {
    // Prominent standing puddle across lower-right foreground
    fillPoly(g, W, H, [
      [0.510, 0.835], [0.640, 0.840], [0.785, 0.855], [0.960, 0.895],
      [0.985, 0.945], [0.845, 0.922], [0.695, 0.892], [0.525, 0.862]
    ]);
    // Lower center wet mirror pool (reflecting boutique & red neon)
    fillPoly(g, W, H, [
      [0.310, 0.870], [0.545, 0.845], [0.580, 0.995], [0.240, 0.995]
    ]);
    // Right narrow alley wet wheel-track reflection corridor
    fillPoly(g, W, H, [
      [0.645, 0.795], [0.755, 0.715], [0.920, 0.615], [0.962, 0.630],
      [0.935, 0.795], [0.760, 0.848]
    ]);
    // Left crosswalk wet sheen & izakaya puddle
    fillPoly(g, W, H, [
      [0.010, 0.705], [0.265, 0.780], [0.355, 0.855], [0.220, 0.935], [0.010, 0.845]
    ]);
  }, 10);

  const maskPuddles = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const road = maskRoad[i];
    if (road < 0.05) continue;
    const p = i * 4;
    // Detect specular/mirror water contrast from original & all-off (bright reflections OR deep dark sky mirror)
    const oLum = (0.2126 * orig.data[p] + 0.7152 * orig.data[p + 1] + 0.0722 * orig.data[p + 2]) / 255;
    const aLum = (0.2126 * allOff.data[p] + 0.7152 * allOff.data[p + 1] + 0.0722 * allOff.data[p + 2]) / 255;
    const refBoost = smoothstep(0.06, 0.35, oLum - aLum);
    const darkMirror = 1.0 - smoothstep(0.04, 0.14, aLum);
    const notMetal = 1.0 - maskMetal[i] * 0.85;
    const base = puddleZones[i] * 0.78 + refBoost * 0.42 + darkMirror * 0.18 * puddleZones[i];
    maskPuddles[i] = Math.max(0, Math.min(1, road * notMetal * base));
  }

  // 8. EMISSIVE MASK (bright emissive light sources from P - A high-luminance delta)
  const maskEmissive = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    const pr = SRGB8_TO_LINEAR[orig.data[p]];
    const pg = SRGB8_TO_LINEAR[orig.data[p + 1]];
    const pb = SRGB8_TO_LINEAR[orig.data[p + 2]];
    const ar = SRGB8_TO_LINEAR[allOff.data[p]];
    const ag = SRGB8_TO_LINEAR[allOff.data[p + 1]];
    const ab = SRGB8_TO_LINEAR[allOff.data[p + 2]];
    const dLum = Math.max(0, 0.2126 * (pr - ar) + 0.7152 * (pg - ag) + 0.0722 * (pb - ab));
    const maxC = Math.max(pr - ar, pg - ag, pb - ab);
    const roadPenalty = 1.0 - maskRoad[i] * 0.82; // exclude road reflections from primary emissives
    maskEmissive[i] = Math.max(0, Math.min(1, smoothstep(0.14, 0.55, Math.max(dLum, maxC * 0.85)) * roadPenalty));
  }

  // 9. TRAFFIC SIGNAL MASK (R = upper red lens, G = lower green/yellow lens, B = housing)
  const maskTrafficRGBA = new Uint8ClampedArray(w * h * 4);
  const ts = scene.trafficSignal;
  const [ux, uy] = ts.upperLensUV;
  const [lx, ly] = ts.lowerLensUV;
  const [rx, ry] = ts.lensRadiusUV;
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const dUp = Math.hypot((u - ux) / rx, (v - uy) / ry);
      const dLo = Math.hypot((u - lx) / rx, (v - ly) / ry);
      const up = 1.0 - smoothstep(0.65, 1.05, dUp);
      const lo = 1.0 - smoothstep(0.65, 1.05, dLo);
      const inBox = (u >= 0.344 && u <= 0.369 && v >= 0.410 && v <= 0.478) ? 1.0 : 0.0;
      const p = (y * w + x) * 4;
      maskTrafficRGBA[p] = Math.round(up * 255);
      maskTrafficRGBA[p + 1] = Math.round(lo * 255);
      maskTrafficRGBA[p + 2] = Math.round(inBox * 255);
      maskTrafficRGBA[p + 3] = 255;
    }
  }

  // 10. CALIBRATED METRIC DEPTH MAP (near darker = 0, far brighter = 1, sky = 1.0)
  // Encoding: log normalized between near=2.4m and far=65.0m:
  //   d01 = log(z / near) / log(far / near)
  const near = scene.camera.nearMeters;
  const far = scene.camera.farMeters;
  const logSpan = Math.log(far / near);
  const camH = scene.camera.heightMeters;
  const horizonV = scene.camera.horizonV;
  const tanHalfY = Math.tan((scene.camera.fovYDegrees * Math.PI) / 360.0);

  // Pre-build tight tapered foreground ROIs (gated below by exact dark-metal silhouettes)
  const fgPole1 = rasterizePolygons(w, h, (g, W, H) => {
    fillPoly(g, W, H, [[0.156, 0.108], [0.242, 0.134], [0.242, 0.152], [0.156, 0.130]]);
    fillPoly(g, W, H, [[0.236, 0.128], [0.241, 0.128], [0.242, 0.742], [0.235, 0.742]]);
  }, 0.5);
  const fgSignal = rasterizePolygons(w, h, (g, W, H) => {
    fillPoly(g, W, H, [[0.314, 0.342], [0.320, 0.342], [0.321, 0.762], [0.314, 0.762]]);
    fillRectN(g, W, H, 0.312, 0.386, 0.052, 0.011);
    fillRectN(g, W, H, 0.346, 0.410, 0.020, 0.068);
  }, 0.5);
  const fgBollards = rasterizePolygons(w, h, (g, W, H) => {
    fillRectN(g, W, H, 0.520, 0.704, 0.009, 0.096);
    fillRectN(g, W, H, 0.327, 0.704, 0.007, 0.068);
    fillRectN(g, W, H, 0.254, 0.694, 0.007, 0.062);
    fillRectN(g, W, H, 0.202, 0.692, 0.007, 0.054);
    fillRectN(g, W, H, 0.170, 0.686, 0.007, 0.052);
  }, 0.5);
  const fgRightWall = rasterizePolygons(w, h, (g, W, H) => {
    fillPoly(g, W, H, [[0.962, 0.0], [1.0, 0.0], [1.0, 0.720], [0.955, 0.670], [0.962, 0.400]]);
  }, 1.5);

  const depthMeters = new Float32Array(w * h);
  const depth01Arr = new Float32Array(w * h);

  // Planar normal field (camera-space: +X right, +Y up, +Z toward camera)
  const normalXYZ = new Float32Array(w * h * 3);

  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const idx = y * w + x;

      // Default building/architecture calibrated depth & planar normal
      let z = 12.0;
      let nx = 0.0, ny = 0.0, nz = 1.0;

      if (maskSky[idx] > 0.5) {
        z = far;
        nx = 0; ny = 0; nz = 1;
      } else if (maskRoad[idx] > 0.5 || maskSidewalk[idx] > 0.5) {
        // Perspective ground plane calibrated to street geometry:
        // Only the right narrow side alley (u > 0.66) extends into far depth (~48m);
        // the left/center street terminates smoothly at the izakaya/konbini/boutique building bases (~11–15m)
        // so fog never creates an artificial far-depth strip behind the foreground bollards.
        const effH = maskSidewalk[idx] > 0.5 ? camH - 0.14 : camH;
        const groundHorizon = 0.565;
        const downSlope = Math.max(0.020, (v - groundHorizon) * 2.0 * tanHalfY);
        const rawGroundZ = effH / downSlope;

        const alleyFactor = smoothstep(0.64, 0.80, u);
        const leftMaxZ = u < 0.18 ? 14.2 : (u < 0.34 ? 15.2 : 11.4);
        const maxGroundZ = leftMaxZ * (1.0 - alleyFactor) + (far * 0.86) * alleyFactor;
        z = Math.max(near, Math.min(maxGroundZ, rawGroundZ));
        nx = 0.0; ny = 1.0; nz = 0.0;
      } else {
        // Architectural planes calibrated from Ginza street corner perspective
        if (u < 0.175 && v > 0.22) {
          // Far-left 2-story Izakaya building
          z = 13.8 + (0.175 - u) * 5.0;
          nx = 0.22; ny = 0.0; nz = 0.975;
        } else if (u < 0.325) {
          // Mid-left convenience store & office building (set slightly further back)
          z = 15.2 + (0.325 - u) * 7.0;
          nx = 0.28; ny = 0.0; nz = 0.96;
        } else if (u < 0.606) {
          // Hero Ginza corner granite building — front-left façade (boutique & red neon)
          // Corner edge at u=0.606 is ~9.4m, slopes back to ~12.6m at u=0.325
          const t = (0.606 - u) / (0.606 - 0.325);
          z = 9.4 + t * 3.2;
          nx = -0.32; ny = 0.0; nz = 0.947;
        } else if (u < 0.855) {
          // Hero corner building — right alley façade (curved window, vending machine, AC units)
          // Extends from 9.4m at u=0.606 back to ~26m at u=0.855
          const t = (u - 0.606) / (0.855 - 0.606);
          z = 9.4 + t * t * 17.5 + t * 4.5;
          // Curved corner glass near u=0.606..0.685 smoothly rotates normal
          if (u < 0.688 && v > 0.46 && v < 0.73) {
            const ct = (u - 0.606) / 0.082;
            nx = 0.25 + ct * 0.62;
            nz = Math.sqrt(Math.max(0.05, 1.0 - nx * nx));
          } else {
            nx = 0.84; ny = 0.0; nz = 0.542;
          }
        } else if (u < 0.962) {
          // Distant narrow side-alley buildings receding into mist (24m..56m)
          const t = (u - 0.855) / (0.962 - 0.855);
          z = 26.0 + t * 30.0;
          nx = 0.78; ny = 0.0; nz = 0.625;
        } else {
          // Far-right foreground building edge
          z = 7.2 + (1.0 - u) * 40.0;
          nx = -0.94; ny = 0.0; nz = 0.34;
        }
      }

      // Apply foreground object depth overrides gated strictly by dark-metal silhouette matte
      if (fgRightWall[idx] > 0.4 && u > 0.955) {
        const wgt = fgRightWall[idx];
        const zWall = 6.5 + (1.0 - u) * 55.0;
        z = z * (1 - wgt) + zWall * wgt;
        nx = -0.92; ny = 0.0; nz = 0.39;
      }

      const sil = 1.0 - smoothstep(0.042, 0.082, allOffLum[idx]);
      const p1w = fgPole1[idx] * sil;
      if (p1w > 0.20) {
        z = z * (1 - p1w) + 7.6 * p1w;
        if (p1w > 0.55) { nx = 0.0; ny = 0.0; nz = 1.0; }
      }
      const sgw = fgSignal[idx] * sil;
      if (sgw > 0.20) {
        z = z * (1 - sgw) + 8.1 * sgw;
        if (sgw > 0.55) { nx = 0.0; ny = 0.0; nz = 1.0; }
      }
      const blw = fgBollards[idx] * sil;
      if (blw > 0.20) {
        const zBol = u > 0.45 ? 6.6 : 8.2;
        z = z * (1 - blw) + zBol * blw;
        if (blw > 0.55) { nx = 0.0; ny = 0.0; nz = 1.0; }
      }

      depthMeters[idx] = z;
      const d01 = Math.max(0, Math.min(1, Math.log(Math.max(near, z) / near) / logSpan));
      depth01Arr[idx] = d01;

      const n3 = idx * 3;
      normalXYZ[n3] = nx;
      normalXYZ[n3 + 1] = ny;
      normalXYZ[n3 + 2] = nz;
    }
  }

  // Smooth depth slightly along non-silhouette transitions? Keep edges crisp; only subtle 1px anti-alias via luminance micro-bump on normals
  const lumAllOff = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    lumAllOff[i] = (0.2126 * allOff.data[p] + 0.7152 * allOff.data[p + 1] + 0.0722 * allOff.data[p + 2]) / 255.0;
  }

  const normalRGBA = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const n3 = idx * 3;
      let nx = normalXYZ[n3];
      let ny = normalXYZ[n3 + 1];
      let nz = normalXYZ[n3 + 2];

      // Add subtle photographic surface micro-relief from all-off luminance gradients
      // (granite mortar lines, asphalt grain, manhole cover relief, wood slats)
      if (x > 0 && x < w - 1 && y > 0 && y < h - 1 && maskSky[idx] < 0.2) {
        const gx = lumAllOff[idx + 1] - lumAllOff[idx - 1];
        const gy = lumAllOff[idx + w] - lumAllOff[idx - w];
        const bumpScale = maskPuddles[idx] > 0.45 ? 0.15 : (maskGlass[idx] > 0.45 ? 0.08 : 0.75);
        nx -= gx * bumpScale;
        ny += gy * bumpScale;
        const invLen = 1.0 / Math.max(1e-5, Math.hypot(nx, ny, nz));
        nx *= invLen; ny *= invLen; nz *= invLen;
      }

      const p = idx * 4;
      normalRGBA[p]     = Math.max(0, Math.min(255, Math.round((nx * 0.5 + 0.5) * 255)));
      normalRGBA[p + 1] = Math.max(0, Math.min(255, Math.round((ny * 0.5 + 0.5) * 255)));
      normalRGBA[p + 2] = Math.max(0, Math.min(255, Math.round((nz * 0.5 + 0.5) * 255)));
      normalRGBA[p + 3] = 255;
    }
  }

  // 11. INTRINSIC ALBEDO MAP (de-lit intrinsic surface color derived from all-off.png with ambient normalization)
  const albedoRGBA = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    const r = SRGB8_TO_LINEAR[allOff.data[p]];
    const g = SRGB8_TO_LINEAR[allOff.data[p + 1]];
    const b = SRGB8_TO_LINEAR[allOff.data[p + 2]];

    // Remove cool blue nocturnal sky cast & lift shadowed ambient toward intrinsic reflectance
    const deBlueR = r * 3.15;
    const deBlueG = g * 2.85;
    const deBlueB = b * 2.35;
    // Soft Reinhard compression to preserve material texture detail without blowing highlights
    const ar = deBlueR / (0.65 + deBlueR);
    const ag = deBlueG / (0.65 + deBlueG);
    const ab = deBlueB / (0.65 + deBlueB);

    albedoRGBA[p]     = Math.max(0, Math.min(255, Math.round(linearToSrgb(ar) * 255)));
    albedoRGBA[p + 1] = Math.max(0, Math.min(255, Math.round(linearToSrgb(ag) * 255)));
    albedoRGBA[p + 2] = Math.max(0, Math.min(255, Math.round(linearToSrgb(ab) * 255)));
    albedoRGBA[p + 3] = 255;
  }

  const depthRGBA = maskToRGBA(depth01Arr, w, h);

  return {
    depthRGBA,
    normalRGBA,
    albedoRGBA,
    masks: {
      'mask-sky': maskToRGBA(maskSky, w, h),
      'mask-road': maskToRGBA(maskRoad, w, h),
      'mask-puddles': maskToRGBA(maskPuddles, w, h),
      'mask-glass': maskToRGBA(maskGlass, w, h),
      'mask-metal': maskToRGBA(maskMetal, w, h),
      'mask-buildings': maskToRGBA(maskBuildings, w, h),
      'mask-sidewalk': maskToRGBA(maskSidewalk, w, h),
      'mask-emissive': maskToRGBA(maskEmissive, w, h),
      'mask-traffic': maskTrafficRGBA,
    },
  };
}

async function runGenerateMaps() {
  setStatus('Loading master and light-off images…', 5);
  const scene = state.scene;
  const orig = await loadImagePixels('../' + scene.assets.original);
  const allOff = await loadImagePixels('../' + scene.assets.allOff);
  state.width = orig.width;
  state.height = orig.height;
  state.previews.original = orig.data;
  state.previews.allOff = allOff.data;

  // Load the 6 AI-generated light-off images (L1, L2, L3, L4, L5, L7)
  const otherIndices = [0, 1, 2, 3, 4, 6];
  const others = [];
  for (const idx of otherIndices) {
    others.push(await loadImagePixels('../' + scene.lights[idx].lightOffTexture));
  }

  // Generate and save light-off-06.png
  setStatus('Synthesizing light-off-06.png (vending machine residual isolation)…', 25);
  const l6RGBA = await generateLightOff06(orig, allOff, others, orig.width, orig.height);
  await saveBinary('assets/textures/light-off-06.png', await rgbaToPngBlob(l6RGBA, orig.width, orig.height));

  // Generate and save auxiliary maps & masks
  setStatus('Generating depth, normal, albedo, and 9 semantic masks…', 50);
  const aux = await generateAuxiliaryMaps(scene, orig, allOff, orig.width, orig.height);

  state.previews.depth = aux.depthRGBA;
  state.previews.normal = aux.normalRGBA;
  state.previews.albedo = aux.albedoRGBA;
  for (const [name, rgba] of Object.entries(aux.masks)) {
    state.previews[name] = rgba;
  }

  setStatus('Saving auxiliary maps and semantic masks…', 75);
  await saveBinary('assets/textures/depth.png', await rgbaToPngBlob(aux.depthRGBA, orig.width, orig.height));
  await saveBinary('assets/textures/normal.png', await rgbaToPngBlob(aux.normalRGBA, orig.width, orig.height));
  await saveBinary('assets/textures/albedo.png', await rgbaToPngBlob(aux.albedoRGBA, orig.width, orig.height));

  for (const [name, rgba] of Object.entries(aux.masks)) {
    await saveBinary(`assets/textures/masks/${name}.png`, await rgbaToPngBlob(rgba, orig.width, orig.height));
  }

  showPreview('depth');
  previewSelect.value = 'depth';
  setStatus('Auxiliary maps and light-off-06.png generated and saved.', 100);
  log('Auxiliary map generation complete.');
  return { orig, allOff, aux };
}

async function runFullPipeline() {
  try {
    document.getElementById('btnGenMaps').disabled = true;
    document.getElementById('btnRunPipeline').disabled = true;
    logEl.textContent = '';
    log('=== Ginza After Dark — Section 08 Preprocessing Pipeline ===');

    const { orig, allOff, aux } = await runGenerateMaps();

    setStatus('Loading all 7 light-off images for worker preprocessing…', 10);
    const scene = state.scene;
    const lightOffRGBAs = [];
    for (let i = 0; i < scene.lights.length; i++) {
      const img = await loadImagePixels('../' + scene.lights[i].lightOffTexture);
      lightOffRGBAs.push(img.data);
    }

    const manualShifts = scene.lights.map((_, i) => ({
      dx: parseFloat(document.getElementById(`mdx_${i}`)?.value || '0') || 0,
      dy: parseFloat(document.getElementById(`mdy_${i}`)?.value || '0') || 0,
    }));

    const options = {
      autoAlign: document.getElementById('optAutoAlign').checked,
      exposureComp: document.getElementById('optExposureComp').checked,
      denoiseShared: document.getElementById('optDenoiseShared').checked,
      ambientRecovery: document.getElementById('optAmbientRecovery').checked,
    };

    const worker = new Worker('./worker.js', { type: 'module' });
    const result = await new Promise((resolve, reject) => {
      worker.onmessage = (ev) => {
        const msg = ev.data;
        if (msg.type === 'progress') {
          setStatus(msg.step, msg.pct);
          log(`[${msg.pct}%] ${msg.step}`);
        } else if (msg.type === 'result') {
          resolve(msg);
        } else if (msg.type === 'error') {
          reject(new Error(msg.message));
        }
      };
      worker.onerror = (err) => reject(err);
      worker.postMessage({
        width: orig.width,
        height: orig.height,
        scene,
        originalRGBA: orig.data,
        allOffRGBA: allOff.data,
        lightOffRGBAs,
        depthRGBA: aux.depthRGBA,
        manualShifts,
        options,
      });
    });
    worker.terminate();

    state.stats = result.stats;
    state.previews.reconAllOff = result.reconAllOffRGBA;
    state.previews.sharedNoise = result.sharedNoiseRGBA;
    for (let i = 0; i < scene.lights.length; i++) {
      state.previews[`L${i + 1}`] = result.previewRGBAs[i];
    }

    setStatus('Saving 7 Float16 HDR light layers (.f16z) and PNG previews…', 94);
    for (let i = 0; i < scene.lights.length; i++) {
      const num = String(i + 1).padStart(2, '0');
      await saveBinary(`assets/textures/lights/light-${num}.f16z`, result.encodedF16Z[i]);
      const pngBlob = await rgbaToPngBlob(result.previewRGBAs[i], orig.width, orig.height);
      await saveBinary(`assets/textures/lights/light-${num}.png`, pngBlob);
    }
    const reconBlob = await rgbaToPngBlob(result.reconAllOffRGBA, orig.width, orig.height);
    await saveBinary('assets/textures/lights/reconstructed-all-off.png', reconBlob);
    await saveBinary(
      'assets/textures/lights/stats.json',
      new Blob([JSON.stringify(result.stats, null, 2)], { type: 'application/json' })
    );

    log('\n=== Preprocessing Statistics ===');
    log(JSON.stringify(result.stats, null, 2));
    showPreview('reconAllOff');
    previewSelect.value = 'reconAllOff';
    setStatus('All assets preprocessed and exported successfully!', 100);
    window.__PREPROCESS_DONE__ = result.stats;
  } catch (err) {
    setStatus(`Error: ${err.message}`, 0);
    log(`ERROR: ${err.stack || err.message}`);
    window.__PREPROCESS_ERROR__ = String(err);
  } finally {
    document.getElementById('btnGenMaps').disabled = false;
    document.getElementById('btnRunPipeline').disabled = false;
  }
}

async function init() {
  const res = await fetch('../assets/scene.json?t=' + Date.now());
  state.scene = await res.json();

  // Build manual alignment override inputs
  manualAlignGrid.innerHTML = '';
  state.scene.lights.forEach((l, i) => {
    const div = document.createElement('div');
    div.className = 'item';
    div.innerHTML = `
      <strong>${l.id} ${l.nameEn}</strong>
      <div>
        dx <input type="number" step="0.25" value="0" id="mdx_${i}" />
        dy <input type="number" step="0.25" value="0" id="mdy_${i}" />
      </div>
    `;
    manualAlignGrid.appendChild(div);
  });

  previewSelect.addEventListener('change', () => showPreview(previewSelect.value));
  document.getElementById('btnGenMaps').addEventListener('click', runGenerateMaps);
  document.getElementById('btnRunPipeline').addEventListener('click', runFullPipeline);

  // Auto-run if ?autorun=1 is passed
  if (new URLSearchParams(location.search).get('autorun') === '1') {
    runFullPipeline();
  }
}

init();
