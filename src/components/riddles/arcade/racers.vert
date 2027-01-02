#version 300 es
in vec3 a_worldPos;
in vec3 a_color;
in vec2 a_effect; // (wireOrAlpha, emissive)

uniform vec2 resolution;
uniform vec4 motion;
uniform float horizon;

out vec3 v_bary;
out vec3 v_color;
out vec2 v_effect;
out float v_z;

void main() {
  float aspect = resolution.x / max(1.0, resolution.y);
  float camX = motion.y * 0.55;
  float worldZ = a_worldPos.z;

  float cx = 2.0 * (a_worldPos.x - camX) / (4.2 * aspect);
  float cy = (2.0 * horizon - 1.0) * worldZ + 2.0 * horizon * (a_worldPos.y - 1.0);
  float zNear = 0.35;
  float zFar = 220.0;
  float cz = ((zFar + zNear) * worldZ - 2.0 * zFar * zNear) / (zFar - zNear);

  gl_Position = vec4(cx, cy, cz, worldZ);

  int corner = gl_VertexID % 3;
  v_bary = vec3(corner == 0, corner == 1, corner == 2);
  v_color = a_color;
  v_effect = a_effect;
  v_z = worldZ;
}
