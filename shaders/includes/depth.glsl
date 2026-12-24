// Calibrated logarithmic depth decoding and perspective back-projection (Section 07, 11)

// uCamParams = vec4(nearMeters, farMeters, tanHalfFovY, aspect)
// uCamHeight = camera height in meters (~1.6m)

float depth01ToMeters(float d01, vec4 camParams) {
  float nearM = camParams.x;
  float farM = camParams.y;
  return nearM * pow(farM / nearM, clamp(d01, 0.0, 1.0));
}

vec3 reconstructWorldPos(vec2 uv, float depthMeters, vec4 camParams, float camHeight) {
  float tanHalfY = camParams.z;
  float tanHalfX = tanHalfY * camParams.w;
  vec2 ndc = vec2(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  return vec3(
    ndc.x * tanHalfX * depthMeters,
    camHeight + ndc.y * tanHalfY * depthMeters,
    -depthMeters
  );
}

vec2 worldPosToUV(vec3 worldPos, vec4 camParams, float camHeight) {
  float zDist = max(0.2, -worldPos.z);
  float tanHalfY = camParams.z;
  float tanHalfX = tanHalfY * camParams.w;
  float ndcX = worldPos.x / (zDist * tanHalfX);
  float ndcY = (worldPos.y - camHeight) / (zDist * tanHalfY);
  return vec2(ndcX * 0.5 + 0.5, 0.5 - ndcY * 0.5);
}
