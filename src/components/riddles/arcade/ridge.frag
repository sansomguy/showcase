#version 300 es
precision highp float;
in vec3 barycentric;
in float depth;
uniform float layer;
uniform vec2 resolution;
uniform vec4 motion;
out vec4 pixel;

void main() {
  vec3 distancePx = barycentric / max(fwidth(barycentric), vec3(.00001));
  float edge = min(min(distancePx.x, distancePx.y), distancePx.z);
  float x = gl_FragCoord.x / resolution.x;
  float ridge = pow(1. - depth, 4.);
  float brightness = .48 + ridge * .9 + motion.z * .29;
  vec3 tint = mix(vec3(.09,.49,1.),vec3(.93,.018,.71),smoothstep(.04,.93,x));
  vec3 face = vec3(.03,.013,.125) + vec3(.14,.018,.21) * ridge;
  float wire = .8 * exp(-edge * 1.6) + .14 * exp(-edge * .24);
  vec3 near = face + tint * wire * brightness;
  vec3 far = vec3(.15,.026,.24) + vec3(.50,.045,.28) * (ridge + wire * .17);
  pixel = vec4(mix(near, far, layer), 1.);
}
