#version 300 es
precision highp float;

in vec3 v_bary;
in vec3 v_color;
in vec2 v_effect; // (wireOrAlpha, emissive)
in float v_z;

uniform float additivePass;
out vec4 pixel;

void main() {
  if (v_z < 0.42 || v_z > 200.0) discard;

  float distFade = exp(-max(0.0, v_z - 14.0) * 0.011);
  float nearFade = smoothstep(0.46, 0.95, v_z);

  if (additivePass > 0.5) {
    // Glowing light-cycle trails, ground underglows, overtake shockwaves, player chevron
    float alpha = clamp(v_effect.x, 0.0, 1.0) * distFade * nearFade;
    vec3 col = v_color * (0.8 + v_effect.y * 0.55);
    pixel = vec4(col * alpha, alpha);
    return;
  }

  // Solid faceted 3D hull: cyan wireframe for player's nose canards, solar gold for overtaking solve racers
  vec3 distPx = v_bary / max(fwidth(v_bary), vec3(0.00001));
  float edge = min(min(distPx.x, distPx.y), distPx.z);
  float wire = 0.95 * exp(-edge * 1.45) + 0.22 * exp(-edge * 0.28);

  float isPlayerCanard = step(v_color.r + 0.05, v_color.b);
  vec3 edgeTint = mix(vec3(1.0, 0.84, 0.34), vec3(0.28, 0.95, 1.0), isPlayerCanard);
  vec3 body = v_color * (0.75 + v_effect.y * 0.65);
  vec3 col = body + edgeTint * wire * v_effect.x * (0.75 + v_effect.y * 0.65);

  vec3 horizonFog = vec3(0.24, 0.06, 0.32);
  col = mix(horizonFog, col, distFade);

  pixel = vec4(col, nearFade);
}
