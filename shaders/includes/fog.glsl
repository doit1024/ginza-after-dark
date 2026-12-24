// Depth-dependent exponential atmospheric fog & localized 7-light volumetric scattering (Section 14)

vec3 applyAtmosphericFog(
  vec3 sceneColor,
  vec2 uv,
  vec3 worldPos,
  float depthMeters,
  float skyMask,
  float fogDensity,
  float rainIntensity,
  vec3 skyFogColor,
  vec3 lightWorldPos[7],
  vec3 lightColor[7],
  float lightEff[7],
  vec3 orbPos,
  vec3 orbColor,
  float orbIntensity,
  float lightningFlash
) {
  if (fogDensity <= 0.0001 && lightningFlash <= 0.001) return sceneColor;

  // Rain slightly boosts airborne mist scattering
  float effDensity = fogDensity * (1.0 + 0.35 * rainIntensity);
  // Gentle quadratic onset in foreground (<10m) so close street furniture never shows hard fog cutouts,
  // transitioning smoothly into exponential depth attenuation down the side alley (12m..60m)
  float fogDist = max(0.0, depthMeters - 6.0) * smoothstep(5.5, 13.5, depthMeters);
  float transmittance = exp(-effDensity * fogDist);
  // Keep upper sky slightly clearer than lower misty street canyon
  transmittance = mix(transmittance, mix(transmittance, 1.0, 0.45), skyMask);

  // Base ambient nighttime atmospheric haze (dark cool navy-gray, never a white sheet)
  vec3 baseFogCol = skyFogColor * (0.85 + 0.35 * lightningFlash) + vec3(0.16, 0.22, 0.32) * lightningFlash * 0.65;

  // Localized scattered illumination from each of the 7 artificial lights
  vec3 inscatter = vec3(0.0);
  float scatterScale = clamp(effDensity * 18.0, 0.0, 1.45);
  vec3 rayDir = normalize(worldPos - vec3(0.0, 1.6, 0.0));
  vec3 rayOrigin = vec3(0.0, 1.6, 0.0);

  for (int i = 0; i < 7; i++) {
    float ki = lightEff[i];
    if (ki < 0.01) continue;

    // Closest point along camera view ray to light source (bounded by surface depth)
    vec3 toL = lightWorldPos[i] - rayOrigin;
    float tClosest = clamp(dot(toL, rayDir), 0.0, depthMeters);
    vec3 closestPt = rayOrigin + rayDir * tClosest;
    float perpDist = length(lightWorldPos[i] - closestPt);

    // Analytic soft radial haze lobe in 3D + mild distance path weighting
    float halo = exp(-perpDist * perpDist * 0.16) / (1.0 + 0.03 * tClosest);
    // Boost distant alley mist scattering around L7 cleanly
    float depthBoost = smoothstep(2.0, 14.0, tClosest);
    inscatter += lightColor[i] * ki * halo * (0.045 + 0.055 * depthBoost) * scatterScale;
  }

  // Dynamic light orb volumetric mist halo
  if (orbIntensity > 0.01) {
    vec3 toO = orbPos - rayOrigin;
    float tClosest = clamp(dot(toO, rayDir), 0.0, depthMeters);
    vec3 closestPt = rayOrigin + rayDir * tClosest;
    float perpDist = length(orbPos - closestPt);
    float halo = exp(-perpDist * perpDist * 0.38);
    inscatter += orbColor * orbIntensity * halo * (0.06 + 0.08 * scatterScale);
  }

  vec3 fogged = mix(baseFogCol, sceneColor, transmittance);
  return fogged + inscatter;
}
