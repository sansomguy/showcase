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
  float hy = 2.0 * horizon - 1.0;
  float cy = hy * worldZ + 2.0 * horizon * (a_worldPos.y - 1.0);
  float zNear = 0.35;
  float zFar = 220.0;
  float cz = ((zFar + zNear) * worldZ - 2.0 * zFar * zNear) / (zFar - zNear);

  vec2 relW = vec2(cx * aspect, cy - hy * worldZ);
  float roll = -motion.y * 0.048;
  float cr = cos(roll);
  float sr = sin(roll);
  vec2 rotW = vec2(relW.x * cr - relW.y * sr, relW.x * sr + relW.y * cr);
  gl_Position = vec4(rotW.x / aspect, rotW.y + hy * worldZ, cz, worldZ);

  int corner = gl_VertexID % 3;
  v_bary = vec3(corner == 0, corner == 1, corner == 2);
  v_color = a_color;
  v_effect = a_effect;
  v_z = worldZ;
}
