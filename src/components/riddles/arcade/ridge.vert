#version 300 es
in vec3 vertex;
uniform vec4 motion;
uniform float horizon;
uniform float layer;
out vec3 barycentric;
out float depth;

void main() {
  float x = vertex.x + .008 * motion.y * (1. + layer);
  float valley = smoothstep(.14,.94,abs(x));
  float h = vertex.y * (.08 + .18 * valley);
  float y = horizon + h * (1. + layer * .24);
  gl_Position = vec4(x, y * 2. - 1., 0., 1.);
  depth = vertex.z;
  int corner = gl_VertexID % 3;
  barycentric = vec3(corner == 0, corner == 1, corner == 2);
}
