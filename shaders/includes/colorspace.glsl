// Exact sRGB <-> Linear RGB transfer functions and invertible Reinhard HDR mapping (Section 09)

vec3 srgbToLinear(vec3 c) {
  vec3 lo = c / 12.92;
  vec3 hi = pow(max((c + 0.055) / 1.055, vec3(0.0)), vec3(2.4));
  return mix(hi, lo, lessThanEqual(c, vec3(0.04045)));
}

vec3 linearToSrgb(vec3 c) {
  c = max(c, vec3(0.0));
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055;
  return mix(hi, lo, lessThanEqual(c, vec3(0.0031308)));
}

float luminance(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

// Invertible Reinhard-style display-linear <-> HDR mapping:
// Preserves exact identity at delta == 0 (continuity across k_i == 1)
// while compressing added brightening cleanly without hard clipping.
const float HDR_SOFT_CAP = 0.985;

vec3 displayLinearToHDR(vec3 d) {
  vec3 clamped = clamp(d, vec3(0.0), vec3(HDR_SOFT_CAP));
  return clamped / max(vec3(1.0) - clamped, vec3(1.0 - HDR_SOFT_CAP));
}

vec3 hdrToDisplayLinear(vec3 h) {
  h = max(h, vec3(0.0));
  return h / (vec3(1.0) + h);
}
