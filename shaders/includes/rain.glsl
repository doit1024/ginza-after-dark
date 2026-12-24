// Procedural 8-layer physically-inspired depth-occluded rain with
// 1/50s shutter streaks, focus-plane DoF, wind tilt, and Henyey-Greenstein scattering (Section 12)

float henyeyGreenstein(float cosTheta, float g) {
  float g2 = g * g;
  float denom = max(0.05, 1.0 + g2 - 2.0 * g * cosTheta);
  return (1.0 - g2) / (4.0 * 3.14159265 * pow(denom, 1.5));
}

vec3 evaluateRain(
  vec2 uv,
  float sceneDepthMeters,
  vec4 camParams,
  float camHeight,
  float time,
  int numLayers,
  float rainIntensity,
  float rainSpeed,
  float windDir,
  float windStrength,
  float dropSize,
  float rainVisibility,
  float focusDistance,
  vec3 lightWorldPos[7],
  vec3 lightColor[7],
  float lightEff[7],
  vec3 orbPos,
  vec3 orbColor,
  float orbIntensity,
  float lightningFlash,
  vec3 ambientSkyColor
) {
  if (rainIntensity < 0.01 || rainVisibility < 0.01 || numLayers <= 0) {
    return vec3(0.0);
  }

  float aspect = camParams.w;
  float tanHalfY = camParams.z;
  vec3 camPos = vec3(0.0, camHeight, 0.0);

  // Camera ray direction for this pixel
  vec2 ndc = vec2(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  vec3 viewDir = normalize(vec3(ndc.x * tanHalfY * aspect, ndc.y * tanHalfY, -1.0));

  // Wind horizontal tilt (windDir in [-1, 1], windStrength in [0, 1])
  float windTilt = windDir * windStrength * 0.32;

  vec3 totalRain = vec3(0.0);

  // 8 depth planes spanning foreground (~3.2m) to deep Ginza side alley (~30m)
  const float LAYER_DEPTHS[8] = float[8](3.2, 4.8, 6.6, 9.0, 12.2, 16.5, 22.0, 29.5);

  for (int l = 0; l < 8; l++) {
    if (l >= numLayers) break;

    // Remap layer index across full depth span when using 3 or 5 layers on Low/Medium quality
    float depthIdx = (numLayers == 8)
      ? float(l)
      : (float(l) * 7.0 / max(1.0, float(numLayers - 1)));
    int i0 = int(floor(depthIdx));
    int i1 = min(7, i0 + 1);
    float zLayer = mix(LAYER_DEPTHS[i0], LAYER_DEPTHS[i1], fract(depthIdx));

    // Depth-based occlusion: raindrops behind solid buildings/poles are occluded
    float occlusion = smoothstep(zLayer - 0.75, zLayer + 0.55, sceneDepthMeters);
    if (occlusion < 0.01) continue;

    // Focus-plane Depth of Field (focusDistance ~ 6m):
    // Drops far from focus plane become wider, softer, and fainter
    float coc = abs(zLayer - focusDistance) / max(focusDistance, 2.0);
    float blurFactor = clamp(coc * 0.65, 0.0, 2.4);

    // Physical 1/50s shutter streak length (~0.18m at default rainSpeed=1.0 -> ~9 m/s fall velocity)
    float physicalStreakM = 0.18 * (0.65 + 0.55 * rainSpeed);
    // Perspective projection onto vertical UV height
    float projectedHeightM = 2.0 * zLayer * tanHalfY;
    float streakUV = clamp(physicalStreakM / max(projectedHeightM, 0.4), 0.008, 0.16);

    // Perspective cell density — fine photographic raindrop spacing
    float cols = mix(92.0, 285.0, clamp((zLayer - 3.0) / 26.0, 0.0, 1.0));
    float rows = max(4.0, 0.72 / max(streakUV, 0.014));

    // Apply wind shear to UVs (slight per-layer wind gust variation)
    float layerWind = windTilt * (0.85 + 0.30 * hash11(float(l) * 19.3 + 4.1));
    vec2 p = vec2(uv.x + uv.y * layerWind, uv.y);

    // Fall velocity in UV/s: ~9.0 m/s projected to this depth plane
    float fallRateUV = (9.0 * rainSpeed) / max(projectedHeightM, 0.5);
    float fallOffset = time * fallRateUV * (0.90 + 0.20 * hash11(float(l) * 7.13));

    // Per-column vertical phase offset breaks up horizontal band alignment
    float colIdx = floor(p.x * cols);
    float colPhase = hash11(colIdx * 12.9898 + float(l) * 78.233);
    vec2 grid = vec2(p.x * cols, (p.y - fallOffset) * rows + colPhase * 7.3);
    vec2 cell = floor(grid);
    vec2 f = fract(grid);

    vec2 rnd = hash22(cell + vec2(float(l) * 31.7, float(l) * 13.1));

    // Spawn probability controlled by rainIntensity & subtle spatial clustering
    float densityGate = clamp(rainIntensity * (0.28 + 0.34 * (1.0 - float(l) * 0.04)), 0.0, 0.78);
    if (rnd.x > densityGate) continue;

    // Slight horizontal jitter inside column
    float dropX = 0.15 + 0.70 * rnd.y;
    float dx = abs(f.x - dropX);

    // Apparent drop width: razor-thin in focus, softly wider out of focus
    float baseWidth = (0.022 + 0.026 * blurFactor) * dropSize * mix(1.15, 0.78, float(l) / 7.0);
    float horizProfile = exp(-(dx * dx) / max(0.00004, baseWidth * baseWidth));

    // Longitudinal 1/50s motion-blur shutter streak profile (delicate tapered filament)
    float streakStart = 0.06 + 0.28 * hash12(cell + vec2(3.7, 9.1));
    float streakLen = clamp(0.26 + 0.34 * rainSpeed, 0.20, 0.72);
    float yRel = (f.y - streakStart) / streakLen;
    float vertProfile = smoothstep(0.0, 0.28, yRel) * (1.0 - smoothstep(0.55, 1.0, yRel));

    // Out-of-focus attenuation (energy conservation across wider CoC keeps foreground drops subtle)
    float dofFade = 1.0 / (1.0 + blurFactor * blurFactor * 1.85 + blurFactor * 0.85);
    float dropAlpha = horizProfile * vertProfile * dofFade * occlusion;
    if (dropAlpha < 0.002) continue;

    // 3D world position of this raindrop on depth plane zLayer
    vec3 dropPos = reconstructWorldPos(uv, zLayer, camParams, camHeight);

    // Evaluate Henyey-Greenstein directional scattering from all 7 lights + orb + lightning
    // Back-lit drops (light behind drop relative to camera -> cosTheta > 0) scatter strongly forward!
    vec3 dropLight = ambientSkyColor * 0.22; // Faint sky light when all artificial lights are off

    for (int i = 0; i < 7; i++) {
      float ki = lightEff[i];
      if (ki < 0.01) continue;
      vec3 toLight = lightWorldPos[i] - dropPos;
      float d = length(toLight);
      vec3 lightDirFromLightToDrop = -toLight / max(d, 0.001);
      // Forward scatter angle: alignment between light travel direction and view-to-camera (-viewDir)
      float cosTheta = dot(lightDirFromLightToDrop, -viewDir);
      float phase = 0.16 + 1.55 * henyeyGreenstein(cosTheta, 0.62);
      float atten = 1.0 / (1.0 + 0.065 * d * d);
      dropLight += lightColor[i] * ki * phase * atten * 1.35;
    }

    // Dynamic light orb illuminates nearby rain
    if (orbIntensity > 0.01) {
      vec3 toOrb = orbPos - dropPos;
      float d = length(toOrb);
      float cosTheta = dot(-toOrb / max(d, 0.001), -viewDir);
      float phase = 0.20 + 1.65 * henyeyGreenstein(cosTheta, 0.62);
      float atten = 1.0 / (1.0 + 0.08 * d * d);
      dropLight += orbColor * orbIntensity * phase * atten * 1.75;
    }

    // Lightning flash strongly illuminates rain across the street
    if (lightningFlash > 0.005) {
      dropLight += vec3(0.78, 0.88, 1.0) * lightningFlash * 0.85;
    }

    // Restrained photographic opacity & atmospheric attenuation
    float distDim = exp(-0.022 * zLayer);
    totalRain += dropLight * dropAlpha * distDim * rainVisibility * 0.24;
  }

  return totalRain;
}
