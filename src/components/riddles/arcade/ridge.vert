#version 300 es
in vec3 vertex;
uniform vec2 resolution;
uniform vec4 motion;
uniform float horizon;
uniform float layer;
out vec3 barycentric;
out float depth;

void main() {
  float aspect = resolution.x / max(1.0, resolution.y);
  float x = vertex.x + .008 * motion.y * (1. + layer);
  float valley = smoothstep(.14,.94,abs(x));
  float h = vertex.y * (.08 + .18 * valley);
  float y = horizon + h * (1. + layer * .24);
  float hy = 2.0 * horizon - 1.0;
  vec2 rel = vec2(x * aspect, (y * 2.0 - 1.0) - hy);
  float roll = -motion.y * 0.048;
  float cr = cos(roll);
  float sr = sin(roll);
  vec2 rot = vec2(rel.x * cr - rel.y * sr, rel.x * sr + rel.y * cr);
  gl_Position = vec4(rot.x / aspect, rot.y + hy, 0., 1.);
  depth = vertex.z;
  int corner = gl_VertexID % 3;
  barycentric = vec3(corner == 0, corner == 1, corner == 2);
}
