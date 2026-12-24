// Dependency-free Image Registration Module (Section 08.1)
// - Grayscale luminance conversion
// - Multi-scale Gaussian image pyramids
// - Normalized Cross-Correlation (NCC) outside light influence mask
// - Subpixel parabolic peak interpolation
// - Edge magnitude comparison (Sobel)
// - Bilinear interpolation resampling (with optional affine transform)

export function linearRGBToLuminance(rgb, w, h) {
  const lum = new Float32Array(w * h);
  for (let i = 0, p = 0; i < lum.length; i++, p += 3) {
    lum[i] = 0.2126 * rgb[p] + 0.7152 * rgb[p + 1] + 0.0722 * rgb[p + 2];
  }
  return lum;
}

export function sobelEdgeMagnitude(lum, w, h) {
  const edges = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    const ym1 = (y - 1) * w;
    const y0 = y * w;
    const yp1 = (y + 1) * w;
    for (let x = 1; x < w - 1; x++) {
      const gx =
        -lum[ym1 + x - 1] + lum[ym1 + x + 1]
        - 2 * lum[y0 + x - 1] + 2 * lum[y0 + x + 1]
        - lum[yp1 + x - 1] + lum[yp1 + x + 1];
      const gy =
        -lum[ym1 + x - 1] - 2 * lum[ym1 + x] - lum[ym1 + x + 1]
        + lum[yp1 + x - 1] + 2 * lum[yp1 + x] + lum[yp1 + x + 1];
      edges[y0 + x] = Math.hypot(gx, gy);
    }
  }
  return edges;
}

export function downsample2x(src, w, h) {
  const nw = Math.max(1, w >> 1);
  const nh = Math.max(1, h >> 1);
  const dst = new Float32Array(nw * nh);
  for (let y = 0; y < nh; y++) {
    const sy = Math.min(h - 2, y * 2);
    for (let x = 0; x < nw; x++) {
      const sx = Math.min(w - 2, x * 2);
      dst[y * nw + x] = 0.25 * (
        src[sy * w + sx] +
        src[sy * w + sx + 1] +
        src[(sy + 1) * w + sx] +
        src[(sy + 1) * w + sx + 1]
      );
    }
  }
  return { data: dst, width: nw, height: nh };
}

export function buildPyramid(img, w, h, levels = 3) {
  const pyr = [{ data: img, width: w, height: h }];
  let cur = pyr[0];
  for (let l = 1; l < levels; l++) {
    cur = downsample2x(cur.data, cur.width, cur.height);
    pyr.push(cur);
  }
  return pyr;
}

function nccAtShift(ref, mov, mask, w, h, dx, dy, step = 1) {
  const margin = Math.max(4, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))) + 2);
  let sumA = 0, sumB = 0, n = 0;
  for (let y = margin; y < h - margin; y += step) {
    const my = y + dy;
    if (my < 0 || my >= h) continue;
    for (let x = margin; x < w - margin; x += step) {
      const idx = y * w + x;
      if (mask && mask[idx] > 0.25) continue; // skip pixels inside light influence
      const mx = x + dx;
      if (mx < 0 || mx >= w) continue;
      sumA += ref[idx];
      sumB += mov[my * w + mx];
      n++;
    }
  }
  if (n < 32) return -1;
  const meanA = sumA / n;
  const meanB = sumB / n;
  let num = 0, denA = 0, denB = 0;
  for (let y = margin; y < h - margin; y += step) {
    const my = y + dy;
    if (my < 0 || my >= h) continue;
    for (let x = margin; x < w - margin; x += step) {
      const idx = y * w + x;
      if (mask && mask[idx] > 0.25) continue;
      const mx = x + dx;
      if (mx < 0 || mx >= w) continue;
      const da = ref[idx] - meanA;
      const db = mov[my * w + mx] - meanB;
      num += da * db;
      denA += da * da;
      denB += db * db;
    }
  }
  const denom = Math.sqrt(denA * denB);
  return denom > 1e-9 ? num / denom : 0;
}

function parabolicOffset(vPrev, vCurr, vNext) {
  const denom = vPrev - 2 * vCurr + vNext;
  if (Math.abs(denom) < 1e-8) return 0;
  return Math.max(-0.5, Math.min(0.5, 0.5 * (vPrev - vNext) / denom));
}

/**
 * Coarse-to-fine pyramid NCC registration on edge magnitudes outside influence mask.
 * Returns { dx, dy, ncc, edgeBefore, edgeAfter } where mov(x + dx, y + dy) aligns to ref(x, y).
 */
export function estimateSubpixelShift(refLum, movLum, influenceMask, w, h, maxShift = 6) {
  const refEdge = sobelEdgeMagnitude(refLum, w, h);
  const movEdge = sobelEdgeMagnitude(movLum, w, h);

  const refPyr = buildPyramid(refEdge, w, h, 3);
  const movPyr = buildPyramid(movEdge, w, h, 3);
  const maskPyr = influenceMask ? buildPyramid(influenceMask, w, h, 3) : null;

  let dx = 0;
  let dy = 0;

  // Coarse to fine
  for (let level = refPyr.length - 1; level >= 0; level--) {
    dx *= 2;
    dy *= 2;
    const r = refPyr[level];
    const m = movPyr[level];
    const mk = maskPyr ? maskPyr[level].data : null;
    const search = level === refPyr.length - 1 ? Math.max(2, Math.ceil(maxShift / (1 << level))) : 2;
    const step = level === 0 ? 2 : 1;

    let bestScore = -2;
    let bestX = dx;
    let bestY = dy;
    const scores = new Map();

    for (let oy = -search; oy <= search; oy++) {
      for (let ox = -search; ox <= search; ox++) {
        const cx = dx + ox;
        const cy = dy + oy;
        const sc = nccAtShift(r.data, m.data, mk, r.width, r.height, cx, cy, step);
        scores.set(`${cx},${cy}`, sc);
        if (sc > bestScore) {
          bestScore = sc;
          bestX = cx;
          bestY = cy;
        }
      }
    }
    dx = bestX;
    dy = bestY;

    if (level === 0) {
      const sXm = scores.get(`${dx - 1},${dy}`) ?? nccAtShift(r.data, m.data, mk, r.width, r.height, dx - 1, dy, 2);
      const sXp = scores.get(`${dx + 1},${dy}`) ?? nccAtShift(r.data, m.data, mk, r.width, r.height, dx + 1, dy, 2);
      const sYm = scores.get(`${dx},${dy - 1}`) ?? nccAtShift(r.data, m.data, mk, r.width, r.height, dx, dy - 1, 2);
      const sYp = scores.get(`${dx},${dy + 1}`) ?? nccAtShift(r.data, m.data, mk, r.width, r.height, dx, dy + 1, 2);
      const subX = parabolicOffset(sXm, bestScore, sXp);
      const subY = parabolicOffset(sYm, bestScore, sYp);
      const zeroScore = nccAtShift(r.data, m.data, mk, r.width, r.height, 0, 0, 2);

      // Only accept non-zero shift if it meaningfully improves NCC over (0,0)
      if (bestScore < zeroScore + 0.0005 && Math.abs(dx) <= 1 && Math.abs(dy) <= 1) {
        return { dx: 0, dy: 0, ncc: zeroScore, zeroNcc: zeroScore };
      }
      return {
        dx: dx + subX,
        dy: dy + subY,
        ncc: bestScore,
        zeroNcc: zeroScore,
      };
    }
  }

  return { dx: 0, dy: 0, ncc: 1, zeroNcc: 1 };
}

/**
 * Resample a linear RGB Float32Array (3 channels) with subpixel translation & optional small affine matrix.
 */
export function warpLinearRGB(src, w, h, dx, dy, scale = 1.0, rotRad = 0.0) {
  if (Math.abs(dx) < 1e-4 && Math.abs(dy) < 1e-4 && Math.abs(scale - 1) < 1e-5 && Math.abs(rotRad) < 1e-5) {
    return src.slice();
  }
  const dst = new Float32Array(w * h * 3);
  const cx = w * 0.5;
  const cy = h * 0.5;
  const cosR = Math.cos(rotRad) / scale;
  const sinR = Math.sin(rotRad) / scale;

  for (let y = 0; y < h; y++) {
    const ry = y - cy;
    for (let x = 0; x < w; x++) {
      const rx = x - cx;
      const sx = Math.max(0, Math.min(w - 1.001, cx + rx * cosR - ry * sinR + dx));
      const sy = Math.max(0, Math.min(h - 1.001, cy + rx * sinR + ry * cosR + dy));

      const x0 = sx | 0;
      const y0 = sy | 0;
      const x1 = Math.min(w - 1, x0 + 1);
      const y1 = Math.min(h - 1, y0 + 1);
      const fx = sx - x0;
      const fy = sy - y0;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const i00 = (y0 * w + x0) * 3;
      const i10 = (y0 * w + x1) * 3;
      const i01 = (y1 * w + x0) * 3;
      const i11 = (y1 * w + x1) * 3;
      const o = (y * w + x) * 3;

      dst[o]     = src[i00] * w00 + src[i10] * w10 + src[i01] * w01 + src[i11] * w11;
      dst[o + 1] = src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11;
      dst[o + 2] = src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11;
    }
  }
  return dst;
}
