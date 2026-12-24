// Screen-space depth-map contact shadows for the dynamic light orb (Section 11)

float computeContactShadow(
  sampler2D depthTex,
  vec3 worldPos,
  vec3 lightPos,
  vec4 camParams,
  float camHeight,
  int maxSteps
) {
  if (maxSteps <= 0) return 1.0;

  vec3 toLight = lightPos - worldPos;
  float lightDist = length(toLight);
  if (lightDist < 0.15) return 1.0;

  // Trace a bounded screen-space ray toward the light source
  float traceDist = min(lightDist, 9.5);
  vec3 rayEnd = worldPos + (toLight / lightDist) * traceDist;

  float shadow = 1.0;
  float stepCount = float(maxSteps);

  for (int i = 1; i <= 24; i++) {
    if (i > maxSteps) break;
    float t = (float(i) - 0.35) / stepCount;
    // Quadratic progression samples denser near contact point
    float frac = t * t * 0.75 + t * 0.25;
    vec3 sampleWorld = mix(worldPos, rayEnd, frac);
    vec2 sampleUV = worldPosToUV(sampleWorld, camParams, camHeight);
    if (sampleUV.x < 0.0 || sampleUV.x > 1.0 || sampleUV.y < 0.0 || sampleUV.y > 1.0) {
      break;
    }

    float rayDepth = -sampleWorld.z;
    float sceneD01 = texture(depthTex, sampleUV).r;
    float sceneDepth = depth01ToMeters(sceneD01, camParams);

    // Adaptive depth bias + finite thickness so thin poles/bollards cast believable shadows
    float bias = 0.09 + 0.016 * rayDepth;
    float thickness = 0.55 + 0.09 * rayDepth;
    float depthDiff = rayDepth - sceneDepth;

    if (depthDiff > bias && depthDiff < thickness) {
      float penumbra = smoothstep(bias, bias + 0.22, depthDiff) *
                       (1.0 - smoothstep(thickness * 0.55, thickness, depthDiff));
      // Fade shadow slightly near end of ray for smooth boundary
      float edgeFade = 1.0 - smoothstep(0.75, 1.0, frac);
      shadow = min(shadow, 1.0 - 0.82 * penumbra * edgeFade);
    }
  }

  return clamp(shadow, 0.16, 1.0);
}
