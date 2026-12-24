#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform sampler2D uDepth;

uniform int uCameraMode;       // 0 = Cinematic, 1 = Japanese Film, 2 = CCTV, 3 = Neutral Diagnostic
uniform float uTime;
uniform vec2 uResolution;
uniform vec4 uCamParams;
uniform float uFocusDistance;

// Camera controls
uniform float uExposure;       // EV offset (-2.0 .. +2.0)
uniform float uWhiteBalance;   // -1.0 (cool) .. +1.0 (warm)
uniform float uBloomStrength;  // 0.0 .. 1.5
uniform float uGrainStrength;  // 0.0 .. 1.5
uniform float uVignette;       // 0.0 .. 1.0
uniform float uDofAmount;      // 0.0 .. 1.0
uniform int uReducedMotion;

#include "includes/colorspace.glsl"
#include "includes/noise.glsl"
#include "includes/depth.glsl"

vec3 applyWhiteBalance(vec3 col, float wb) {
  // Subtle photographic Kelvin shift (cool tungsten correction <-> warm amber)
  vec3 warm = vec3(1.0 + wb * 0.18, 1.0 + wb * 0.03, 1.0 - wb * 0.19);
  return col * max(warm, vec3(0.55));
}

// Restrained photographic shoulder roll-off that preserves midtones closely near exposure=0
vec3 softPhotographicRollOff(vec3 c) {
  // Keep values <= 0.72 virtually linear so original photograph stays authentic; gently compress > 0.72
  vec3 over = max(c - vec3(0.72), vec3(0.0));
  vec3 compressed = vec3(0.72) + over / (vec3(1.0) + over * 1.45);
  return min(c, compressed);
}

vec3 filmToneCurve(vec3 c) {
  // Understated Japanese film curve: slightly lifted matte blacks + gentle highlight roll-off
  vec3 lifted = c + vec3(0.0085, 0.0095, 0.0115) * (1.0 - smoothstep(0.0, 0.18, c));
  vec3 over = max(lifted - vec3(0.62), vec3(0.0));
  return min(lifted, vec3(0.62) + over / (vec3(1.0) + over * 1.75));
}

vec3 sampleSubtleDoF(vec2 uv, float cocPx) {
  vec3 center = texture(uScene, uv).rgb;
  if (cocPx < 0.35) return center;
  vec2 texel = cocPx / max(uResolution, vec2(1.0));
  vec3 sum = center * 0.36;
  sum += texture(uScene, uv + vec2( texel.x,  0.0)).rgb * 0.16;
  sum += texture(uScene, uv + vec2(-texel.x,  0.0)).rgb * 0.16;
  sum += texture(uScene, uv + vec2( 0.0,  texel.y)).rgb * 0.16;
  sum += texture(uScene, uv + vec2( 0.0, -texel.y)).rgb * 0.16;
  return sum;
}

void main() {
  // Mode 3 — Neutral Diagnostic: exact sRGB conversion with zero postprocessing
  if (uCameraMode == 3) {
    vec3 raw = texture(uScene, vUv).rgb;
    outColor = vec4(linearToSrgb(raw), 1.0);
    return;
  }

  vec2 uv = vUv;

  // Mode 2 — CCTV (barrel lens distortion before sampling)
  float cctvMask = 1.0;
  if (uCameraMode == 2) {
    vec2 centered = uv * 2.0 - 1.0;
    float r2 = dot(centered, centered);
    vec2 distorted = centered * (1.0 + 0.11 * r2 + 0.025 * r2 * r2);
    uv = distorted * 0.5 + 0.5;
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
      outColor = vec4(0.01, 0.012, 0.015, 1.0);
      return;
    }
    cctvMask = smoothstep(0.0, 0.015, uv.x) * smoothstep(0.0, 0.015, 1.0 - uv.x)
             * smoothstep(0.0, 0.015, uv.y) * smoothstep(0.0, 0.015, 1.0 - uv.y);
  }

  float expScale = pow(2.0, uExposure);
  vec3 bloom = texture(uBloom, uv).rgb;
  float d01 = texture(uDepth, vec2(uv.x, 1.0 - uv.y)).r;
  float depthM = depth01ToMeters(d01, uCamParams);

  // Subtle depth-dependent optical blur outside focus plane
  float coc = abs(depthM - uFocusDistance) / max(depthM + uFocusDistance * 0.5, 4.0);
  float blurPx = (uCameraMode == 1 ? 1.35 : 0.95) * coc * uDofAmount * 2.2;
  vec3 col = (uCameraMode == 2) ? texture(uScene, uv).rgb : sampleSubtleDoF(uv, blurPx);

  col *= expScale;
  col = applyWhiteBalance(col, uWhiteBalance);

  // Deterministic frame seed (respects reduced-motion by slowing temporal grain)
  float grainTime = uReducedMotion == 1 ? floor(uTime * 2.0) : floor(uTime * 24.0);
  vec2 pixelCoord = floor(uv * uResolution);

  if (uCameraMode == 0) {
    // === Mode A: Cinematic Photography ===
    col += bloom * expScale * uBloomStrength * 0.38;
    col = softPhotographicRollOff(col);

    // Physical shot noise proportional to sqrt(linear signal) + low-level sensor read noise
    if (uGrainStrength > 0.001) {
      float n1 = hash12(pixelCoord + vec2(grainTime * 17.3, grainTime * 31.1)) - 0.5;
      float n2 = hash12(pixelCoord + vec2(grainTime * 43.7, grainTime * 11.9)) - 0.5;
      float gauss = (n1 + n2) * 0.707;
      vec3 shotSigma = sqrt(max(col, vec3(0.0005))) * 0.013;
      vec3 readSigma = vec3(0.0022);
      col = max(col + (shotSigma + readSigma) * gauss * uGrainStrength, vec3(0.0));
    }

    // Subtle photographic optical vignette
    vec2 vigP = (vUv - 0.5) * vec2(uCamParams.w / 1.777, 1.0);
    float vig = 1.0 - smoothstep(0.32, 0.92, length(vigP)) * uVignette * 0.42;
    col *= vig;
    outColor = vec4(linearToSrgb(col), 1.0);
    return;
  }

  if (uCameraMode == 1) {
    // === Mode B: Japanese Film Photography ===
    // Restrained warm red-orange halation around warm bright light sources + soft optical bloom
    vec3 warmHalationTint = vec3(1.28, 0.52, 0.24);
    float warmMask = smoothstep(0.05, 0.45, bloom.r - bloom.b * 0.45);
    col += bloom * expScale * (0.26 * uBloomStrength + 0.34 * uBloomStrength * warmHalationTint * warmMask);

    // Subtle Japanese nighttime film color grading (deep cool slate shadows, muted cream highlights)
    float lum = luminance(col);
    vec3 shadowTint = vec3(0.95, 0.99, 1.06);
    vec3 highTint = vec3(1.03, 1.00, 0.95);
    col *= mix(shadowTint, highTint, smoothstep(0.04, 0.45, lum));

    // Slightly muted saturation for refined understated look
    float l2 = luminance(col);
    col = mix(vec3(l2), col, 0.88);
    col = filmToneCurve(col);

    // Fine organic multi-scale film grain
    if (uGrainStrength > 0.001) {
      vec2 gFine = pixelCoord * 0.92;
      vec2 gMed = floor(pixelCoord * 0.5);
      float fN = (hash12(gFine + vec2(grainTime * 19.1, 7.3)) - 0.5)
               + (hash12(gFine + vec2(3.7, grainTime * 29.7)) - 0.5);
      float mN = hash12(gMed + vec2(grainTime * 13.7, grainTime * 23.3)) - 0.5;
      float grain = (fN * 0.65 + mN * 0.55);
      // Film grain peaks in midtones and softly fades in pure highlights
      float filmWeight = smoothstep(0.0, 0.08, l2) * (1.0 - smoothstep(0.65, 1.0, l2) * 0.6) + 0.22;
      col = max(col + vec3(grain * 0.019 * filmWeight * uGrainStrength), vec3(0.0));
    }

    vec2 vigP = (vUv - 0.5) * vec2(uCamParams.w / 1.777, 1.0);
    float vig = 1.0 - smoothstep(0.28, 0.90, length(vigP)) * (uVignette * 0.52 + 0.06);
    col *= vig;
    outColor = vec4(linearToSrgb(col), 1.0);
    return;
  }

  // === Mode C: Fixed Street Security Camera (CCTV — 640x360 internal @ 15 FPS) ===
  // Subtle 8x8 macroblock compression quantization artifact
  vec2 cctvRes = vec2(640.0, 360.0);
  vec2 blockUv = (floor(uv * cctvRes / 8.0) * 8.0 + 4.0) / cctvRes;
  vec3 blockCol = texture(uScene, blockUv).rgb * expScale;
  col = mix(col, blockCol, 0.14);

  // Subtle highlight clipping & reduced dynamic range
  col += bloom * expScale * 0.16;
  col = clamp((col - 0.008) * 1.12, vec3(0.0), vec3(0.88));

  // Cool security-sensor color cast & reduced saturation
  float cLum = luminance(col);
  col = mix(vec3(cLum), col, 0.34);
  col *= vec3(0.92, 1.01, 1.05);

  // Convert to sRGB for digital sensor noise, subtle quantization, and scanlines
  vec3 srgb = linearToSrgb(col);
  // 6-bit-like slight banding in shadow regions (compression artifact)
  srgb = mix(srgb, floor(srgb * 48.0 + 0.5) / 48.0, 0.28);

  // Digital luma + chroma noise (updated at 15 FPS via uTime stepped by CCTV accumulator)
  float cctvFrame = floor(uTime * 15.0);
  vec2 cctvPx = floor(uv * cctvRes);
  float lumaN = (hash12(cctvPx + vec2(cctvFrame * 23.1, cctvFrame * 41.7)) - 0.5) * 0.075;
  float chromaN = (hash12(floor(cctvPx * 0.5) + vec2(cctvFrame * 11.3, 5.1)) - 0.5) * 0.035;
  srgb += vec3(lumaN + chromaN * 0.5, lumaN - chromaN * 0.3, lumaN + chromaN);

  // Subtle horizontal scanlines
  float scan = 0.94 + 0.06 * sin(uv.y * 360.0 * 3.14159265);
  srgb *= scan;

  // Stronger fixed-lens security camera vignette
  vec2 vigC = vUv - 0.5;
  float vig = 1.0 - smoothstep(0.26, 0.76, length(vigC)) * 0.55;
  srgb *= vig * cctvMask;

  outColor = vec4(clamp(srgb, vec3(0.0), vec3(1.0)), 1.0);
}
