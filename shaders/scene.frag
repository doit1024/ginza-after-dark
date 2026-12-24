#version 300 es
precision highp float;
precision highp sampler2DArray;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uOriginal;
uniform sampler2DArray uLightLayers;
uniform sampler2D uDepth;
uniform sampler2D uNormal;
uniform sampler2D uAlbedo;
uniform sampler2D uMaskA;       // R: sky, G: road, B: puddles, A: sidewalk
uniform sampler2D uMaskB;       // R: glass, G: metal, B: buildings, A: emissive
uniform sampler2D uMaskTraffic; // R: upper lens, G: lower lens, B: housing
uniform sampler2D uShadowMap;

// Mode & timing
uniform int uNeutralMode;
uniform float uTime;
uniform vec2 uResolution;

// Camera & subtle motion
uniform vec4 uCamParams;     // nearM, farM, tanHalfFovY, aspect
uniform float uCamHeight;
uniform float uFocusDistance;
uniform vec4 uCamMotion;     // panX, panY, zoom, parallaxStrength

// 7 controllable lights
uniform float uLightEff[7];
uniform vec3 uLightTint[7];
uniform vec3 uLightWorldPos[7];
uniform vec3 uLightColor[7];

// Dynamic movable light orb (Section 11)
uniform vec3 uOrbPos;
uniform vec3 uOrbColor;
uniform float uOrbIntensity;
uniform int uOrbVisible;
uniform int uUseShadowMap;
uniform int uShadowSteps;

// Weather (Sections 12, 13, 14)
uniform int uRainLayers;
uniform float uRainIntensity;
uniform float uRainSpeed;
uniform float uWindDir;
uniform float uWindStrength;
uniform float uDropSize;
uniform float uRainVisibility;
uniform float uRippleIntensity;
uniform float uFogDensity;
uniform vec3 uSkyFogColor;
uniform vec3 uAmbientSkyColor;

// Lightning (Section 15)
uniform float uLightningFlash;
uniform vec3 uLightningDir;
uniform int uBoltSegCount;
uniform vec4 uBoltSegs[24]; // (x0, y0, x1, y1) in UV space; branches encoded with negative width via separate array
uniform float uBoltWidth[24];

// Traffic signal (Section 16)
uniform vec4 uTrafficState; // enabled, stateIdx, intensity, time

#include "includes/colorspace.glsl"
#include "includes/noise.glsl"
#include "includes/depth.glsl"
#include "includes/materials.glsl"
#include "includes/shadow.glsl"
#include "includes/ripple.glsl"
#include "includes/reflection.glsl"
#include "includes/lighting.glsl"
#include "includes/rain.glsl"
#include "includes/fog.glsl"

float distToSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  return length(pa - ba * h);
}

vec2 applySubtleCameraMotion(vec2 uv) {
  float zoom = max(1.0, uCamMotion.z);
  vec2 offset = uCamMotion.xy;
  float parallax = uCamMotion.w;

  // Center-anchored subtle zoom (guarantees no out-of-bounds edges)
  vec2 zUv = (uv - 0.5) / zoom + 0.5;
  if (abs(offset.x) < 1e-5 && abs(offset.y) < 1e-5) {
    return clamp(zUv, vec2(0.001), vec2(0.999));
  }

  // Clamped depth-based parallax: nearer surfaces shift slightly more than far sky
  float d01 = texture(uDepth, clamp(zUv, vec2(0.0), vec2(1.0))).r;
  float depthShift = mix(1.0, 0.15, d01) * parallax;
  vec2 pUv = zUv + offset * depthShift;
  return clamp(pUv, vec2(0.001), vec2(0.999));
}

void main() {
  // Section 09 Neutral Diagnostic Bypass — exact decoded original photograph
  if (uNeutralMode == 1) {
    vec3 origSrgb = texture(uOriginal, vUv).rgb;
    outColor = vec4(srgbToLinear(origSrgb), 1.0);
    return;
  }

  vec2 uv = applySubtleCameraMotion(vUv);

  // Sample geometry & semantic masks
  float d01 = texture(uDepth, uv).r;
  float depthMeters = depth01ToMeters(d01, uCamParams);
  vec3 worldPos = reconstructWorldPos(uv, depthMeters, uCamParams, uCamHeight);

  vec4 maskA = texture(uMaskA, uv); // sky, road, puddles, sidewalk
  vec4 maskB = texture(uMaskB, uv); // glass, metal, buildings, emissive
  vec4 maskTraffic = texture(uMaskTraffic, uv);

  float skyMask = maskA.r;
  float roadMask = maskA.g;
  float puddleMask = maskA.b;
  float glassMask = maskB.r;

  // Evaluate procedural raindrop ripples on wet road & puddles (Section 13)
  RippleResult rip = evaluatePuddleRipples(
    worldPos,
    puddleMask,
    roadMask,
    uTime,
    uRainIntensity,
    uRippleIntensity,
    depthMeters
  );

  // Distort original and all 7 light layers consistently inside wet puddle regions
  // Prevent sampling across non-road curbs/poles by gating offset by neighbor road/puddle mask
  vec2 sampleUv = clamp(uv + rip.uvOffset, vec2(0.001), vec2(0.999));
  vec4 sampleMaskA = texture(uMaskA, sampleUv);
  float validWaterSample = clamp(sampleMaskA.g + sampleMaskA.b, 0.0, 1.0);
  vec2 finalColorUv = mix(uv, sampleUv, validWaterSample);

  // Base original image in linear RGB + 7 independent HDR light layers (Section 09)
  vec3 origLinear = srgbToLinear(texture(uOriginal, finalColorUv).rgb);
  vec3 color = composeSevenLights(origLinear, uLightLayers, finalColorUv, uLightEff, uLightTint);

  // Surface normal (camera-space) + puddle ripple perturbation
  vec3 N = normalize(texture(uNormal, uv).rgb * 2.0 - 1.0 + rip.normalPerturb);
  vec3 camPos = vec3(0.0, uCamHeight, 0.0);
  vec3 V = normalize(camPos - worldPos);
  vec3 albedo = srgbToLinear(texture(uAlbedo, uv).rgb);
  SurfaceMaterial mat = evaluateMaterial(maskA, maskB, albedo);

  // Subtle ripple micro-glint from nearby active streetlights/storefronts on puddles
  if (rip.waveStrength > 0.01 && puddleMask > 0.05) {
    float rippleSpec = rip.waveStrength * puddleMask * 0.055;
    float totalLightAct = 0.0;
    vec3 avgLightTint = vec3(0.0);
    for (int i = 0; i < 7; i++) {
      totalLightAct += uLightEff[i];
      avgLightTint += uLightColor[i] * uLightEff[i];
    }
    if (totalLightAct > 0.01) {
      color += (avgLightTint / max(totalLightAct, 1.0)) * rippleSpec * clamp(totalLightAct / 4.5, 0.0, 1.4);
    }
  }

  // Optional Japanese Traffic Signal (Section 16)
  color += evaluateTrafficSignal(finalColorUv, maskTraffic, roadMask, puddleMask, uTrafficState);

  // Section 11: Interactive Dynamic Light Orb (PBR diffuse + GGX + contact shadows + wet road reflection)
  if (uOrbIntensity > 0.001) {
    float shadow = 1.0;
    if (uUseShadowMap == 1) {
      shadow = texture(uShadowMap, vec2(uv.x, 1.0 - uv.y)).r;
    } else if (uShadowSteps > 0) {
      shadow = computeContactShadow(uDepth, worldPos, uOrbPos, uCamParams, uCamHeight, uShadowSteps);
    }
    color += evaluateDynamicOrbLighting(
      worldPos, N, V, albedo, mat, uOrbPos, uOrbColor, uOrbIntensity, shadow, skyMask
    );
    color += evaluateWetRoadReflection(
      worldPos, N, V, uOrbPos, uOrbColor, uOrbIntensity,
      roadMask, puddleMask, glassMask, mat.roughness, shadow
    );
  }

  // Section 15: Lightning bolt (sky-masked) + normal-mapped flash illumination
  if (uLightningFlash > 0.002) {
    vec3 boltCol = vec3(0.76, 0.87, 1.0);
    // Directional flash illumination across façades, road, glass, metal, and puddles
    if (skyMask < 0.95) {
      vec3 Lflash = normalize(uLightningDir);
      float NoL = clamp((dot(N, Lflash) + 0.25) / 1.25, 0.0, 1.0);
      vec3 H = normalize(Lflash + V);
      float NoH = max(dot(N, H), 0.0);
      float NoV = max(dot(N, V), 0.04);
      float D = D_GGX(NoH, mat.roughness);
      vec3 F = F_Schlick(max(dot(H, V), 0.0), mat.f0);
      vec3 diffFlash = albedo * NoL * 0.42;
      vec3 specFlash = D * F * (0.04 + 0.14 * mat.wetness + 0.12 * maskB.g + 0.14 * glassMask);
      // Distant architecture receives slightly stronger sky-flash fill
      float distFill = mix(0.65, 1.15, smoothstep(8.0, 42.0, depthMeters));
      color += boltCol * (diffFlash + specFlash) * uLightningFlash * distFill * (1.0 - skyMask);
    }
    // Brighten overcast clouds in sky region during flash
    color += vec3(0.45, 0.58, 0.82) * uLightningFlash * skyMask * 0.85;

    // Render procedural jagged lightning bolt strictly inside sky regions
    if (skyMask > 0.05 && uBoltSegCount > 0) {
      float aspect = uCamParams.w;
      vec2 pAsp = vec2(uv.x * aspect, uv.y);
      float boltGlow = 0.0;
      for (int i = 0; i < 24; i++) {
        if (i >= uBoltSegCount) break;
        vec4 seg = uBoltSegs[i];
        float w = max(0.0006, uBoltWidth[i]);
        float d = distToSegment(pAsp, vec2(seg.x * aspect, seg.y), vec2(seg.z * aspect, seg.w));
        float core = exp(-(d * d) / (w * w));
        float halo = exp(-d / (w * 9.0)) * 0.32;
        boltGlow += (core * 2.4 + halo) * smoothstep(0.0005, 0.0022, w + 0.001);
      }
      color += vec3(0.86, 0.94, 1.0) * boltGlow * uLightningFlash * skyMask;
    }
  }

  // Section 12: Multi-layer physically-inspired depth-occluded rain with Henyey-Greenstein scattering
  color += evaluateRain(
    uv,
    depthMeters,
    uCamParams,
    uCamHeight,
    uTime,
    uRainLayers,
    uRainIntensity,
    uRainSpeed,
    uWindDir,
    uWindStrength,
    uDropSize,
    uRainVisibility,
    uFocusDistance,
    uLightWorldPos,
    uLightColor,
    uLightEff,
    uOrbPos,
    uOrbColor,
    uOrbIntensity,
    uLightningFlash,
    uAmbientSkyColor
  );

  // Section 14: Depth-dependent exponential fog & localized 7-light atmospheric scattering
  color = applyAtmosphericFog(
    color,
    uv,
    worldPos,
    depthMeters,
    skyMask,
    uFogDensity,
    uRainIntensity,
    uSkyFogColor,
    uLightWorldPos,
    uLightColor,
    uLightEff,
    uOrbPos,
    uOrbColor,
    uOrbIntensity,
    uLightningFlash
  );

  // Optional visible marker for movable light orb (hidden cleanly when uOrbVisible == 0 while keeping lighting active)
  if (uOrbIntensity > 0.001 && uOrbVisible == 1) {
    vec2 orbUV = worldPosToUV(uOrbPos, uCamParams, uCamHeight);
    float orbDepth = -uOrbPos.z;
    if (orbDepth < depthMeters + 0.35) {
      vec2 d = (uv - orbUV) * vec2(uCamParams.w, 1.0);
      float dist = length(d);
      float radius = 0.011 * (8.0 / max(orbDepth, 2.0));
      float core = exp(-(dist * dist) / max(1e-6, radius * radius));
      float halo = exp(-dist / max(0.004, radius * 5.5)) * 0.25;
      color += uOrbColor * (core * 1.4 + halo) * clamp(uOrbIntensity, 0.2, 2.0);
    }
  }

  outColor = vec4(max(color, vec3(0.0)), 1.0);
}
