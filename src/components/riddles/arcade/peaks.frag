#version 300 es
precision highp float;

in vec3 v_bary;
in float v_z;
in float v_oracleMix;
in float v_height;
in float v_kind;
in float v_highlight;

uniform vec4 motion;
out vec4 pixel;

void main() {
  if (v_z < 0.42 || v_z > 210.0) discard;

  float distFade = exp(-max(0.0, v_z - 12.0) * 0.011);
  float nearFade = smoothstep(0.45, 1.35, v_z);

  vec3 cyan = vec3(0.14, 0.90, 1.0);
  vec3 magenta = vec3(1.0, 0.22, 0.72);
  vec3 amber = vec3(1.0, 0.80, 0.28);
  vec3 statColor = mix(cyan, magenta, clamp(v_oracleMix, 0.0, 1.0));

  // Kind 2: median solve threshold gate across the road
  if (v_kind > 1.5) {
    float pulse = 0.72 + 0.28 * sin(motion.w * 3.5);
    vec3 col = amber * (1.05 + 0.25 * pulse);
    float alpha = 0.52 * distFade * nearFade;
    pixel = vec4(col, alpha);
    return;
  }

  // Kind 1: peak highway threshold line & floating summit diamond beacon
  if (v_kind > 0.5) {
    float pulse = 0.75 + 0.25 * sin(motion.w * 3.0 + v_z * 0.3);
    vec3 col = mix(statColor, vec3(1.0), v_highlight * 0.65);
    col *= (0.95 + v_height * 0.5 + v_highlight * 0.9) * pulse;
    float alpha = (0.48 + v_highlight * 0.42) * distFade * nearFade;
    pixel = vec4(col, alpha);
    return;
  }

  // Kind 0: 3D faceted crystalline level-stat mountain peaks
  vec3 distPx = v_bary / max(fwidth(v_bary), vec3(0.00001));
  float edge = min(min(distPx.x, distPx.y), distPx.z);
  float wire = 0.92 * exp(-edge * 1.45) + 0.18 * exp(-edge * 0.26);

  float summit = clamp(v_height, 0.0, 1.25);
  vec3 baseFace = vec3(0.025, 0.012, 0.115);
  vec3 litFace = baseFace + statColor * (0.09 + summit * 0.22 + v_highlight * 0.25);
  vec3 wireColor = mix(statColor, vec3(0.95, 0.98, 1.0), clamp(summit * 0.35 + v_highlight * 0.55, 0.0, 0.85));

  float brightness = 0.42 + summit * 1.15 + motion.z * 0.25 + v_highlight * 0.85;
  vec3 col = litFace + wireColor * wire * brightness;

  // Blend smoothly into twilight haze near the horizon
  vec3 horizonFog = vec3(0.22, 0.04, 0.34);
  col = mix(horizonFog, col, distFade);

  float alpha = (0.86 + summit * 0.12) * nearFade * (1.0 - smoothstep(135.0, 210.0, v_z));
  pixel = vec4(col, alpha);
}
