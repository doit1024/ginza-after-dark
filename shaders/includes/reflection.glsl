// Perspective-aware wet-road stretched reflections and glass speculars (Section 11, 13)

vec3 evaluateWetRoadReflection(
  vec3 worldPos,
  vec3 N,
  vec3 V,
  vec3 lightPos,
  vec3 lightColor,
  float lightIntensity,
  float roadMask,
  float puddleMask,
  float glassMask,
  float roughness,
  float shadow
) {
  vec3 total = vec3(0.0);

  // 1. Stretched perspective reflection on wet asphalt & puddles (ground plane Y ~ 0)
  float wetGround = clamp(roadMask * 0.72 + puddleMask * 0.95, 0.0, 1.0);
  if (wetGround > 0.02 && lightIntensity > 0.001) {
    // Mirror the dynamic light across ground plane Y = 0
    vec3 mirroredLight = vec3(lightPos.x, -abs(lightPos.y), lightPos.z);
    vec3 toMirror = mirroredLight - worldPos;
    float mDist = length(toMirror);
    vec3 Rdir = normalize(toMirror);

    // Compare view ray reflection against mirrored light direction
    // Anisotropic vertical stretch mimics micro-rippled wet Tokyo asphalt reflections
    vec3 reflView = reflect(-V, N);
    vec3 diff = reflView - Rdir;
    float roughEff = mix(max(0.05, roughness * 1.15), max(0.025, roughness * 0.65), puddleMask);

    // Narrow horizontally, elongated vertically along viewing perspective
    float horizSpread = roughEff * 0.55;
    float vertSpread = roughEff * 2.15;
    float anisoDist2 = (diff.x * diff.x) / max(0.0004, horizSpread * horizSpread)
                     + (diff.y * diff.y + diff.z * diff.z) / max(0.0016, vertSpread * vertSpread);

    float lobe = exp(-anisoDist2 * 0.5);
    float NoV = max(dot(N, V), 0.04);
    float fresnel = 0.03 + 0.97 * pow(1.0 - NoV, 4.2);
    float distAtten = 1.0 / (1.0 + 0.045 * mDist * mDist);

    total += lightColor * lightIntensity * lobe * fresnel * distAtten * wetGround * (0.45 + 0.55 * shadow) * 2.2;
  }

  // 2. Restrained specular gleam on storefront & upper glass windows
  if (glassMask > 0.05 && lightIntensity > 0.001) {
    vec3 L = lightPos - worldPos;
    float d = length(L);
    L /= max(d, 0.001);
    vec3 H = normalize(L + V);
    float NoH = max(dot(N, H), 0.0);
    float NoV = max(dot(N, V), 0.05);
    float fresnel = 0.04 + 0.96 * pow(1.0 - NoV, 5.0);
    float spec = pow(NoH, 64.0) * 0.75 + pow(NoH, 16.0) * 0.15;
    float atten = 1.0 / (1.0 + 0.07 * d * d);
    total += lightColor * lightIntensity * spec * fresnel * atten * glassMask * shadow * 1.1;
  }

  return total;
}
