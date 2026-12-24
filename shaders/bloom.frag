#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uTex;
uniform vec2 uTexelSize;
uniform int uPass;      // 0 = bright threshold extract, 1 = horizontal blur, 2 = vertical blur
uniform float uThreshold;
uniform float uSoftKnee;

void main() {
  if (uPass == 3) {
    // Direct fullscreen texture blit (avoids WebGL2 RGBA8 -> RGB8 default framebuffer blitFramebuffer issues)
    outColor = vec4(texture(uTex, vUv).rgb, 1.0);
    return;
  }

  if (uPass == 0) {
    // 4-tap box downsample + soft-knee threshold extraction
    vec2 o = uTexelSize * 0.5;
    vec3 c = 0.25 * (
      texture(uTex, vUv + vec2(-o.x, -o.y)).rgb +
      texture(uTex, vUv + vec2( o.x, -o.y)).rgb +
      texture(uTex, vUv + vec2(-o.x,  o.y)).rgb +
      texture(uTex, vUv + vec2( o.x,  o.y)).rgb
    );
    float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float knee = max(0.01, uThreshold * uSoftKnee);
    float soft = clamp(lum - uThreshold + knee, 0.0, 2.0 * knee);
    soft = (soft * soft) / (4.0 * knee + 1e-5);
    float contrib = max(soft, lum - uThreshold) / max(lum, 1e-5);
    outColor = vec4(max(c * contrib, vec3(0.0)), 1.0);
    return;
  }

  // 9-tap separable Gaussian blur
  vec2 dir = (uPass == 1) ? vec2(uTexelSize.x, 0.0) : vec2(0.0, uTexelSize.y);
  const float W[5] = float[5](0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);
  vec3 acc = texture(uTex, vUv).rgb * W[0];
  for (int i = 1; i < 5; i++) {
    vec2 off = dir * float(i) * 1.6;
    acc += (texture(uTex, vUv + off).rgb + texture(uTex, vUv - off).rgb) * W[i];
  }
  outColor = vec4(acc, 1.0);
}
