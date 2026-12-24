#version 300 es
precision highp float;

uniform int uFlipY;
out vec2 vUv;

void main() {
  // Fullscreen triangle without VBO
  float x = float((gl_VertexID & 1) << 2) - 1.0;
  float y = float((gl_VertexID & 2) << 1) - 1.0;
  float u = x * 0.5 + 0.5;
  float v = y * 0.5 + 0.5;
  vUv = vec2(u, uFlipY == 1 ? (1.0 - v) : v);
  gl_Position = vec4(x, y, 0.0, 1.0);
}
