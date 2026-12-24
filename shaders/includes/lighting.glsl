// Real-time 7-light composition (Section 09), GGX dynamic light orb (Section 11),
// and optional Japanese traffic signal emissive (Section 16)

const float PI = 3.14159265359;

float D_GGX(float NoH, float roughness) {
  float a = roughness * roughness;
  float a2 = a * a;
  float denom = (NoH * NoH) * (a2 - 1.0) + 1.0;
  return a2 / max(PI * denom * denom, 0.0001);
}

float G_SchlickGGX(float NoV, float roughness) {
  float r = roughness + 1.0;
  float k = (r * r) / 8.0;
  return NoV / max(NoV * (1.0 - k) + k, 0.0001);
}

float G_Smith(float NoV, float NoL, float roughness) {
  return G_SchlickGGX(NoV, roughness) * G_SchlickGGX(NoL, roughness);
}

vec3 F_Schlick(float cosTheta, vec3 F0) {
  return F0 + (vec3(1.0) - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

/**
 * Section 09 Real-Time Light Composition:
 * - Dimming/extinguishing (k_i < 1): D = max(P + sum(min(k_i - 1, 0) * L_i), 0)
 * - Brightening (k_i > 1): map D to invertible Reinhard HDR space, add positive delta,
 *   map back to display-linear space (continuous at k_i == 1, no hard clipping).
 * - Preserves exact original photograph when all k_i == 1 and tint == vec3(1).
 */
vec3 composeSevenLights(
  vec3 origLinear,
  sampler2DArray lightArray,
  vec2 uv,
  float k[7],
  vec3 tints[7]
) {
  vec3 negDelta = vec3(0.0);
  vec3 posDelta = vec3(0.0);
  bool hasPos = false;

  for (int i = 0; i < 7; i++) {
    float ki = k[i];
    if (abs(ki - 1.0) < 0.0001 && all(lessThan(abs(tints[i] - vec3(1.0)), vec3(0.001)))) {
      continue;
    }
    vec3 Li = texture(lightArray, vec3(uv, float(i))).rgb;
    float dNeg = min(ki - 1.0, 0.0);
    float dPos = max(ki - 1.0, 0.0);

    // Subtle color-temperature shift during warm-up/dimming (e.g. street lamp ignition / tungsten dim)
    vec3 tintedLi = Li * tints[i];
    if (dNeg < 0.0) {
      negDelta += dNeg * Li;
      // Add subtle color shift while still partially lit
      if (ki > 0.01) {
        negDelta += ki * (tintedLi - Li);
      }
    } else if (dPos > 0.0) {
      posDelta += dPos * tintedLi;
      hasPos = true;
    } else {
      // ki == 1.0 with slight tint shift
      negDelta += (tintedLi - Li);
    }
  }

  vec3 D = max(origLinear + negDelta, vec3(0.0));
  if (!hasPos) {
    return D;
  }

  // Smooth invertible HDR brightening preserving highlight roll-off and continuity at k == 1
  vec3 hdr = displayLinearToHDR(D);
  hdr += posDelta * 1.45;
  return hdrToDisplayLinear(hdr);
}

/**
 * Section 11 Interactive Movable Dynamic Light Orb:
 * Lambertian diffuse + GGX specular + albedo modulation + contact shadows
 */
vec3 evaluateDynamicOrbLighting(
  vec3 worldPos,
  vec3 N,
  vec3 V,
  vec3 albedo,
  SurfaceMaterial mat,
  vec3 orbPos,
  vec3 orbColor,
  float orbIntensity,
  float shadow,
  float skyMask
) {
  if (orbIntensity <= 0.001 || skyMask > 0.75) return vec3(0.0);

  vec3 Lvec = orbPos - worldPos;
  float dist = length(Lvec);
  vec3 L = Lvec / max(dist, 0.001);

  float NoL = max(dot(N, L), 0.0);
  // Subtle wrap term for rough urban masonry & curbs so angled stone catches realistic graze
  float wrapNoL = clamp((dot(N, L) + 0.14) / 1.14, 0.0, 1.0);
  if (wrapNoL <= 0.001) return vec3(0.0);

  // Physically inspired inverse-square attenuation with smooth finite cutoff
  float atten = 1.0 / (1.0 + 0.11 * dist * dist);
  float rangeFade = 1.0 - smoothstep(12.0, 24.0, dist);
  vec3 radiance = orbColor * orbIntensity * atten * rangeFade * 3.4;

  vec3 H = normalize(V + L);
  float NoV = max(dot(N, V), 0.02);
  float NoH = max(dot(N, H), 0.0);
  float HoV = max(dot(H, V), 0.0);

  float D = D_GGX(NoH, mat.roughness);
  float G = G_Smith(NoV, max(NoL, 0.02), mat.roughness);
  vec3 F = F_Schlick(HoV, mat.f0);

  vec3 kS = F;
  vec3 kD = (vec3(1.0) - kS) * (1.0 - mat.metallic);
  vec3 diffuse = kD * albedo / PI;
  vec3 specular = (D * G * F) / max(4.0 * NoV * max(NoL, 0.02), 0.001);

  vec3 direct = (diffuse * wrapNoL + specular * NoL) * radiance * shadow;
  return direct * (1.0 - skyMask);
}

/**
 * Section 16 Optional Japanese Traffic Signal Emissive + Subtle Local Wet Reflection
 * uTrafficState = vec4(enabled, stateIdx (0=green, 1=yellow, 2=red), intensity, time)
 */
vec3 evaluateTrafficSignal(
  vec2 uv,
  vec4 trafficMask,
  float roadMask,
  float puddleMask,
  vec4 trafficState
) {
  if (trafficState.x < 0.5) return vec3(0.0);
  float stateIdx = trafficState.y;
  float strength = trafficState.z;

  vec3 redCol = vec3(1.0, 0.11, 0.07);
  vec3 yelCol = vec3(1.0, 0.68, 0.10);
  vec3 grnCol = vec3(0.08, 0.92, 0.56);

  float upMask = trafficMask.r;
  float loMask = trafficMask.g;

  vec3 activeCol = stateIdx < 0.5 ? grnCol : (stateIdx < 1.5 ? yelCol : redCol);
  float lensGlow = (stateIdx > 1.5) ? upMask : loMask;
  vec3 emit = activeCol * lensGlow * 1.15 * strength;

  // Subtle wet road reflection directly beneath the signal
  vec2 refCenter = vec2(0.356, 0.84);
  vec2 d = (uv - refCenter) / vec2(0.055, 0.11);
  float refFalloff = exp(-dot(d, d) * 1.4);
  float wet = clamp(roadMask * 0.45 + puddleMask * 0.85, 0.0, 1.0);
  emit += activeCol * refFalloff * wet * 0.045 * strength;

  return emit;
}
