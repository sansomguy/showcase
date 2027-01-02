#version 300 es
in vec3 a_pos;   // (worldX, worldY, tSec)
in vec3 a_meta;  // (oracleMix, heightNorm, kind)

uniform vec2 resolution;
uniform vec4 motion;
uniform vec4 race; // (raceSec, zPerSec, imminentOvertake, isSolved)
uniform float horizon;
uniform float highlightSec;

out vec3 v_bary;
out float v_z;
out float v_oracleMix;
out float v_height;
out float v_kind;
out float v_highlight;

void main() {
  float aspect = resolution.x / max(1.0, resolution.y);
  float camX = motion.y * 0.55;
  float zPlayer = 2.4;
  float worldZ = zPlayer + (a_pos.z - race.x) * race.y;

  float cx = 2.0 * (a_pos.x - camX) / (4.2 * aspect);
  float hy = 2.0 * horizon - 1.0;
  float cy = hy * worldZ + 2.0 * horizon * (a_pos.y - 1.0);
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
  v_z = worldZ;
  v_oracleMix = a_meta.x;
  v_height = a_meta.y;
  v_kind = a_meta.z;
  float hd = (a_pos.z - highlightSec) / 3.2;
  v_highlight = highlightSec >= 0.0 ? exp(-(hd * hd)) : 0.0;
}
