// Material properties derived from packed semantic masks (Section 11)
// maskA = (sky, road, puddles, sidewalk)
// maskB = (glass, metal, buildings, emissive)

struct SurfaceMaterial {
  float roughness;
  float metallic;
  vec3 f0;
  float wetness;
};

SurfaceMaterial evaluateMaterial(vec4 maskA, vec4 maskB, vec3 albedo) {
  float mRoad = maskA.g;
  float mPuddle = maskA.b;
  float mSidewalk = maskA.a;
  float mGlass = maskB.r;
  float mMetal = maskB.g;
  float mBuilding = maskB.b;

  // Start from stone/building default
  float rough = 0.58;
  float metal = 0.0;
  float wet = 0.15;

  // Sidewalk wet concrete/granite
  rough = mix(rough, 0.72, mSidewalk);
  wet = mix(wet, 0.35, mSidewalk);

  // Wet asphalt road
  rough = mix(rough, 0.14, mRoad);
  wet = mix(wet, 0.75, mRoad);

  // Standing rain puddles
  rough = mix(rough, 0.045, mPuddle);
  wet = mix(wet, 1.0, mPuddle);

  // Polished architectural metal / bollards / manhole
  rough = mix(rough, 0.18, mMetal);
  metal = mix(metal, 0.78, mMetal);

  // Glass storefront windows
  rough = mix(rough, 0.065, mGlass);
  metal = mix(metal, 0.04, mGlass);
  wet = mix(wet, 0.55, mGlass);

  // Keep stone roughness realistic on masonry
  rough = mix(rough, clamp(rough, 0.48, 0.72), mBuilding * (1.0 - max(mGlass, mMetal)));

  vec3 f0 = mix(vec3(0.04), max(albedo, vec3(0.28)), metal);
  f0 = mix(f0, vec3(0.055), mGlass);

  SurfaceMaterial mat;
  mat.roughness = clamp(rough, 0.03, 0.92);
  mat.metallic = clamp(metal, 0.0, 1.0);
  mat.f0 = f0;
  mat.wetness = clamp(wet, 0.0, 1.0);
  return mat;
}
