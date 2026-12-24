// Procedural expanding raindrop ripples on wet road & puddle surfaces (Section 13)

struct RippleResult {
  vec2 uvOffset;
  vec3 normalPerturb;
  float waveStrength;
};

RippleResult evaluatePuddleRipples(
  vec3 worldPos,
  float puddleMask,
  float roadMask,
  float time,
  float rainIntensity,
  float rippleIntensity,
  float depthMeters
) {
  RippleResult res;
  res.uvOffset = vec2(0.0);
  res.normalPerturb = vec3(0.0);
  res.waveStrength = 0.0;

  float waterWeight = clamp(puddleMask + roadMask * 0.22, 0.0, 1.0);
  float activity = rainIntensity * rippleIntensity;
  if (waterWeight < 0.02 || activity < 0.01) return res;

  // Fade distant ripples gracefully to avoid pixel aliasing down the deep alley
  float distAtten = 1.0 - smoothstep(14.0, 34.0, depthMeters);
  if (distAtten < 0.01) return res;

  // Use world-space ground plane coordinates (X, Z) so ripples follow street perspective
  vec2 xz = worldPos.xz;
  vec2 gradSum = vec2(0.0);
  float heightSum = 0.0;

  // Two overlapping cell scales for organic multi-size raindrop rings
  for (int layer = 0; layer < 2; layer++) {
    float scale = layer == 0 ? 1.55 : 2.65;
    float speed = layer == 0 ? 0.85 : 1.15;
    vec2 p = xz * scale;
    vec2 cell = floor(p);
    vec2 frac = fract(p);

    for (int dy = -1; dy <= 1; dy++) {
      for (int dx = -1; dx <= 1; dx++) {
        vec2 neighbor = cell + vec2(float(dx), float(dy));
        vec2 rnd = hash22(neighbor + float(layer) * 43.17);
        // Density gate tied to rain intensity
        float spawnProb = clamp(0.25 + 0.75 * rainIntensity, 0.0, 1.0);
        if (rnd.x > spawnProb) continue;

        float phase = fract(time * speed + rnd.y * 5.73 + rnd.x * 3.11);
        vec2 center = vec2(float(dx), float(dy)) + 0.18 + 0.64 * hash22(neighbor + vec2(11.3, 7.9));
        vec2 diff = frac - center;
        float dist = length(diff);

        float maxRad = 0.22 + 0.42 * phase;
        float ringDist = dist - maxRad;
        // 2 concentric crests fading outward over lifetime
        float envelope = exp(-ringDist * ringDist * 110.0) * (1.0 - phase) * (1.0 - phase) * smoothstep(0.0, 0.08, phase);
        float wave = sin(ringDist * 36.0) * envelope;
        float dWave = cos(ringDist * 36.0) * 36.0 * envelope;

        vec2 dir = diff / max(dist, 0.001);
        gradSum += dir * dWave * (layer == 0 ? 0.018 : 0.011);
        heightSum += abs(wave);
      }
    }
  }

  float strength = waterWeight * activity * distAtten;
  // Subtle perspective-aware UV refraction for reflections (stronger in puddles than damp asphalt)
  float refractScale = mix(0.00055, 0.0024, puddleMask) * strength;
  res.uvOffset = clamp(gradSum * refractScale * 3.2, vec2(-0.007), vec2(0.007));
  res.normalPerturb = vec3(gradSum.x * 0.28 * strength, 0.0, gradSum.y * 0.28 * strength);
  res.waveStrength = clamp(heightSum * strength, 0.0, 1.0);
  return res;
}
