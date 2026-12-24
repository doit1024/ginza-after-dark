#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uDepth;
uniform vec4 uCamParams;
uniform float uCamHeight;
uniform vec3 uOrbPos;
uniform float uOrbIntensity;
uniform int uShadowSteps;

#include "includes/depth.glsl"
#include "includes/shadow.glsl"

void main() {
  if (uOrbIntensity <= 0.001 || uShadowSteps <= 0) {
    outColor = vec4(1.0);
    return;
  }
  float d01 = texture(uDepth, vUv).r;
  float depthM = depth01ToMeters(d01, uCamParams);
  vec3 worldPos = reconstructWorldPos(vUv, depthM, uCamParams, uCamHeight);
  float sh = computeContactShadow(uDepth, worldPos, uOrbPos, uCamParams, uCamHeight, uShadowSteps);
  outColor = vec4(sh, sh, sh, 1.0);
}
