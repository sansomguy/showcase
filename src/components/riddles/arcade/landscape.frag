#version 300 es
precision highp float;
uniform vec2 resolution;
uniform vec4 motion;
uniform vec4 panel;
uniform float horizon;
out vec4 pixel;

float hash(vec2 p) {
  vec3 h = fract(p.xyx * vec3(.1031, .1030, .0973));
  h += dot(h, h.yzx + 33.33);
  return fract((h.x + h.y) * h.z);
}

vec3 stars(vec2 coord, float scale) {
  vec2 p = coord / scale;
  vec2 id = floor(p);
  float seed = hash(id);
  vec2 d = abs(fract(p) - .17 - .66 * vec2(hash(id + 9.), hash(id + 23.))) * scale;
  float radius = length(d);
  float light = exp(-radius * 1.8) * 1.9 + .12 * exp(-radius * .36);
  if (seed > .964) {
    light += .75 * exp(-min(d.x,d.y)*3. - radius*.24);
  }
  float twinkle = .76 + .24 * sin(motion.w * 1.7 + seed * 300.);
  return mix(vec3(.4,.7,1.),vec3(1.,.48,.84),seed) * twinkle * light * smoothstep(.18,.85,seed);
}

vec3 sky(vec2 uv, vec2 pos) {
  float above = uv.y - horizon;
  float ratio = resolution.x / resolution.y;
  float sideWidth = .5 * (1. - panel.z / resolution.x);
  float sunX = clamp(1. - sideWidth * .53, .805, .906);
  float radius = min(.148, max(.07, sideWidth * .43) * ratio);
  vec2 sun = vec2((uv.x - sunX) * ratio, above - .258) / radius;
  float dist = length(sun);
  vec3 color = vec3(.018, .009, .078);
  color += vec3(.19,.013,.41) * exp(-above * 5.);
  color += vec3(.53,.026,.26) * exp(-above * 11.);
  color += vec3(.35,.035,.35) * exp(-dist * .94);
  color += stars(pos + vec2(motion.y * 4.,0.), 38.) * .85;
  color += stars(pos * 1.5, 23.) * .32;
  float edge = 1. / (resolution.y * radius);
  float stripes = sun.y + .12;
  float gap = clamp(.25 - stripes*.41, 0., .75);
  float band = smoothstep(gap - edge * 6., gap + edge * 6., fract(stripes * 8.));
  float disc = (1. - smoothstep(1.-edge,1.+edge,dist)) * max(band,step(.49,stripes));
  vec3 sunset = mix(vec3(1.,.032,.48), vec3(1.,.38,.17),smoothstep(-.65,.7,sun.y));
  sunset = mix(sunset,vec3(1.,.82,.28),smoothstep(.05,1.,sun.y));
  color += vec3(.75,.10,.04) * exp(-abs(dist-1.)*4.) * .39;
  return mix(color,sunset,disc);
}

vec3 road(vec2 uv) {
  float depth = max(.001, (horizon - uv.y) / horizon);
  float x = (uv.x - .5) * resolution.x / resolution.y;
  float z = 1. / (.09 + depth);
  vec2 grid = vec2((x - motion.y * .014) * 4.6 * z, z * 2.85 + motion.x);
  vec2 widths = max(fwidth(grid),vec2(.0001));
  vec2 lines = abs(fract(grid - .5) - .5) / widths;
  float line = min(lines.x,lines.y);
  float intensity = .8 * exp(-line * line * 1.25) + .24 * exp(-line*.25);
  vec3 color = vec3(.022,.008,.089) + vec3(.17,.03,.38) * exp(-depth*6.);
  vec3 tint = mix(vec3(.21,.17,.95),vec3(.047,.58,1.), smoothstep(.18,.95,depth));
  tint = mix(tint,vec3(.88,.04,.47), smoothstep(.32,.8,abs(x))*.65);
  color += tint * intensity * (.83 - depth * .38 + motion.z * .35);
  // Twin luminous rails and a wave of reflected light through the grid.
  float rail = abs(abs(grid.x) - 3.) / widths.x;
  color += vec3(.035,.72,1.) * (exp(-rail*.9) + .25 * exp(-rail*.072));
  float reflection = 4. + .6 * sin(motion.w * .8);
  color += vec3(.75,.01,.43) * exp(-abs(z * 2.85 - reflection) * 1.2) * intensity;
  return color + vec3(.85,.11,.66) * exp(-depth * 105.);
}

void main() {
  vec2 p = gl_FragCoord.xy;
  vec2 uv = p / resolution;
  vec3 color = uv.y < horizon ? road(uv) : sky(uv,p);
  // Pulse along the cabinet outline in screen space, including when it scrolls.
  vec2 offset = p - panel.xy;
  vec2 q = abs(offset) - panel.zw * .5;
  float nearEdge = length(max(q,vec2(0.)));
  float pulse = pow(.5 + .5 * sin(offset.y*.014 + motion.w * 1.4), 6.);
  vec3 glow = mix(vec3(.015,.69,1.),vec3(1.,.022,.58),smoothstep(-.2,.2,uv.x-.5));
  color += glow * (.09 + .28*pulse + .18*motion.z) * exp(-nearEdge*.04);
  color *= 1. - .24 * dot(uv-.5,uv-.5);
  pixel = vec4(color,1.);
}
