#version 300 es
precision highp float;
uniform vec2 resolution;
uniform vec4 motion;
uniform vec4 panel;
uniform vec4 race;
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
  float ratio = resolution.x / max(1., resolution.y);
  float sideWidth = .5 * (1. - panel.z / max(1., resolution.x));
  float sunX = clamp(1. - sideWidth * .53, .79, .90);
  float radius = min(.142, max(.068, sideWidth * .42) * ratio);
  vec2 sun = vec2((uv.x - sunX) * ratio, above - .215) / radius;
  float dist = length(sun);
  vec3 color = vec3(.018, .009, .078);
  color += vec3(.19,.013,.41) * exp(-above * 5.2);
  color += vec3(.53,.026,.26) * exp(-above * 11.5);
  color += vec3(.35,.035,.35) * exp(-dist * .94);
  color += stars(pos + vec2(motion.y * 5.,0.), 38.) * .85;
  color += stars(pos * 1.5, 23.) * .32;
  float edge = 1. / max(1., resolution.y * radius);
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
  float aspect = resolution.x / max(1., resolution.y);
  float depth = max(.008, (horizon - uv.y) / horizon);
  float z = 1. / depth;
  float camX = motion.y * .55;
  float worldX = (uv.x - .5) * aspect * 4.2 * z + camX;
  float gridFreq = 2.8;
  float scroll = race.y > 0. ? race.x * race.y * gridFreq : motion.x * 9.0;
  vec2 grid = vec2(worldX, z * gridFreq + scroll);
  vec2 widths = max(fwidth(grid), vec2(.0001));
  vec2 lines = abs(fract(grid - .5) - .5) / widths;
  float line = min(lines.x, lines.y);
  float fog = exp(-max(0., z - 3.0) * .018);
  float intensity = (.84 * exp(-line * line * 1.25) + .26 * exp(-line * .25)) * fog;

  vec3 color = vec3(.022,.008,.089) + vec3(.18,.03,.40) * exp(-depth * 5.8);
  vec3 tint = mix(vec3(.21,.17,.95), vec3(.047,.58,1.), smoothstep(.15,.92,depth));
  tint = mix(tint, vec3(.88,.04,.47), smoothstep(2.85, 9.5, abs(worldX)) * .68);
  color += tint * intensity * (.88 - depth * .28 + motion.z * .38);

  // High-speed dashed center lane guide so player chevron & overtaking lanes read clearly
  float centerGuide = abs(worldX) / max(widths.x, .001);
  float dash = smoothstep(.12, .38, fract(grid.y * .35));
  color += vec3(.20,.74,1.) * exp(-centerGuide * 1.5) * .30 * dash * fog;

  // Twin luminous highway rails flanking the racing corridor at worldX = +-2.85 with racing pulses
  float rail = abs(abs(worldX) - 2.85) / max(widths.x, .001);
  float railPulse = .72 + .28 * smoothstep(.2, .65, fract(grid.y * .22));
  vec3 railTint = mix(vec3(.04,.74,1.), vec3(1.,.74,.22), race.z * .45);
  color += railTint * railPulse * (exp(-rail * .95) + .26 * exp(-rail * .085)) * (.55 + .45 * fog);

  // Reflected neon wave sweeping rapidly down the highway
  float reflection = 10.0 + 4.5 * sin(motion.w * 2.1);
  color += vec3(.75,.02,.46) * exp(-abs(z - reflection) * .22) * intensity * .95;

  // Warm amber urgency glow near foreground when a solve racer is closing in behind you
  float approachGlow = race.z * smoothstep(.42, 1., depth) * exp(-abs(worldX) * .24);
  color += vec3(1.,.58,.12) * approachGlow * .34;

  // Celebratory cyan finish shimmer when solved
  color += vec3(.12,.92,.85) * race.w * exp(-depth * 7.0) * .24;

  return color + vec3(.88,.14,.68) * exp(-depth * 92.);
}

void main() {
  vec2 p = gl_FragCoord.xy;
  vec2 rawUv = p / resolution;
  float aspect = resolution.x / max(1., resolution.y);
  float roll = -motion.y * .048;
  vec2 rel = vec2((rawUv.x - .5) * aspect, rawUv.y - horizon);
  float cr = cos(-roll);
  float sr = sin(-roll);
  vec2 unrolled = vec2(rel.x * cr - rel.y * sr, rel.x * sr + rel.y * cr);
  vec2 uv = vec2(unrolled.x / aspect + .5, unrolled.y + horizon);
  vec2 skyPos = uv * resolution;

  vec3 color = uv.y < horizon ? road(uv) : sky(uv, skyPos);

  // Subtle high-speed radial warp streaks along the outer cockpit canopy edges
  float radialDist = length(rel);
  float angle = atan(rel.y, rel.x + 1e-5);
  float rayId = floor(angle * 34.);
  float raySeed = hash(vec2(rayId, 17.));
  float ra = abs(fract(angle * 34.) - .5) * 10.;
  float rayLine = exp(-(ra * ra));
  float streakPhase = fract(radialDist * 2.2 - motion.w * (2.6 + raySeed * 2.1) - raySeed);
  float streak = smoothstep(.56, .95, streakPhase) * (1. - smoothstep(.95, 1., streakPhase));
  float edgeMask = smoothstep(.38, .92, radialDist);
  vec3 warpColor = mix(vec3(.24, .88, 1.), vec3(1., .70, .24), race.z * .65);
  color += warpColor * rayLine * streak * edgeMask * (.11 + motion.z * .14 + race.z * .13) * step(.48, raySeed);

  // Subtle reactive pulse along the translucent cockpit perimeter
  vec2 offset = p - panel.xy;
  vec2 q = abs(offset) - panel.zw * .5;
  float nearEdge = length(max(q, vec2(0.)));
  float pulse = pow(.5 + .5 * sin(offset.y * .014 + motion.w * 1.4), 6.);
  vec3 glow = mix(vec3(.015,.69,1.), vec3(1.,.022,.58), smoothstep(-.2,.2,rawUv.x - .5));
  glow = mix(glow, vec3(1.,.76,.24), race.z * .35);
  color += glow * (.06 + .18 * pulse + .15 * motion.z) * exp(-nearEdge * .045);
  color *= 1. - .26 * dot(rawUv - .5, rawUv - .5);
  pixel = vec4(color, 1.);
}
