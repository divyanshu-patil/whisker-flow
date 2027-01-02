// Picture effects that need every pixel, in one pass on the graphics card. Glow and blur are drawn by the engine.

import type { EffectName, ImageClip, VisualClip } from './types.ts';

// moves: changes from frame to frame even when nothing else does
export const EFFECTS: Record<EffectName, [name: string, group: string, moves?: true]> = {
  glow: ['Glow', 'Light'], rays: ['Light rays', 'Light'], leak: ['Light leak', 'Light', true], bokeh: ['Bokeh', 'Light', true], sparkle: ['Sparkles', 'Light', true], strobe: ['Flash', 'Light', true],
  blur: ['Blur', 'Camera'], zoomblur: ['Zoom blur', 'Camera'], shake: ['Camera shake', 'Camera', true], split: ['RGB split', 'Camera'], sharpen: ['Sharpen', 'Camera'], vignette: ['Vignette', 'Camera'],
  vhs: ['VHS', 'Retro', true], glitch: ['Glitch', 'Retro', true], scan: ['Scan lines', 'Retro'], film: ['Old film', 'Retro', true], grain: ['Film grain', 'Retro'],
  wave: ['Wave', 'Warp', true], ripple: ['Ripple', 'Warp', true], swirl: ['Swirl', 'Warp'], bulge: ['Fisheye', 'Warp'], mirror: ['Mirror', 'Warp'], tiles: ['Tiles', 'Warp'], kaleido: ['Kaleidoscope', 'Warp', true], pixels: ['Pixelate', 'Warp'],
  warm: ['Warmth', 'Colour'], duotone: ['Two colours', 'Colour'], poster: ['Posterize', 'Colour'], thermal: ['Heat map', 'Colour'], invert: ['Invert', 'Colour'],
  neon: ['Neon edges', 'Art', true], sketch: ['Pencil sketch', 'Art'], dots: ['Comic dots', 'Art'],
  snow: ['Snow', 'Weather', true], rain: ['Rain', 'Weather', true],
};
export const EFFECT_NAMES = Object.keys(EFFECTS) as EffectName[];
export type Amounts = Record<EffectName, number>;
export const NO_EFFECTS = Object.fromEntries(EFFECT_NAMES.map(k => [k, 0])) as Amounts;

const VERT = `#version 300 es
out vec2 uv;
void main() { uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(uv * 2. - 1., 0, 1); }`;
// Places in the picture are q: 0,0 top left to 1,1 bottom right. a: its sides, the short one being 1. Each f_name is an amount from 0 to 1.
const FRAG = `#version 300 es
precision highp float;
${EFFECT_NAMES.map((k, i) => `#define f_${k} fx[${i}]`).join('\n')}
uniform float fx[${EFFECT_NAMES.length}];
uniform sampler2D img; uniform vec2 size, edge; uniform vec3 key, dark, light; uniform bool keyed;
uniform float range, soft, seed, time; uniform vec3 lens; // lens: middle and radius of the fisheye on a text, in the units of a
in vec2 uv; out vec4 result;
vec2 a; float spread;
float h1(float p) { p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }
float h2(vec2 p) { vec3 v = fract(p.xyx * .1031); v += dot(v, v.yzx + 33.33); return fract((v.x + v.y) * v.z); }
float drift(float x) { float i = floor(x), f = fract(x); return mix(h1(i), h1(i + 1.), f * f * (3. - 2. * f)) * 2. - 1.; }
float luma(vec3 c) { return dot(c, vec3(.299, .587, .114)); }
vec3 rainbow(float h) { return clamp(abs(mod(h * 6. + vec3(0, 4, 2), 6.) - 3.) - 1., 0., 1.); }
vec2 chroma(vec3 c) { return vec2(-.169 * c.r - .331 * c.g + .5 * c.b, .5 * c.r - .419 * c.g - .081 * c.b); }
vec4 at(vec2 q) { // straight colour, with the key colour made transparent. Past an edge the picture is mirrored.
  q = 1. - abs(mod(q, 2.) - 1.);
  vec2 p = edge + q * (1. - 2. * edge), rim = edge + 1. / size; p.y = 1. - p.y;
  vec4 c = texture(img, clamp(p, rim, 1. - rim));
  if (c.a > 0.) c.rgb /= c.a;
  if (keyed) {
    c.a *= smoothstep(range, range + soft, distance(chroma(c.rgb), chroma(key)));
    // light bouncing off the screen tints edges, so hold its channel down to the level of the others
    if (key.g > key.r && key.g > key.b) c.g = min(c.g, max(c.r, c.b)); else if (key.b > key.r) c.b = min(c.b, max(c.r, c.g));
  }
  return c;
}
vec4 look(vec2 q) { // at(), with the red and blue pulled apart
  vec4 c = at(q);
  if (spread > 0.) { vec4 l = at(q - vec2(spread, 0)), r = at(q + vec2(spread, 0)); c = vec4(l.r * l.a, c.g * c.a, r.b * r.a, max(c.a, max(l.a, r.a))); if (c.a > 0.) c.rgb /= c.a; }
  return c;
}
float gray(vec2 q) { vec4 c = at(q); return luma(c.rgb) * c.a; }
vec2 warp(vec2 q) {
  if (f_shake > 0.) q = (q - .5) * (1. - .1 * f_shake) + .5 + .045 * f_shake * vec2(drift(time * 11.), drift(time * 11. + 70.));
  if (f_tiles > 0.) q = fract(q * (1. + ceil(f_tiles * 4.)));
  if (f_mirror > 0.) q.x = abs(q.x - .5) + .5 * (1. - f_mirror);
  vec2 c = (q - .5) * a; float r = length(c), R = length(a) * .5;
  if (f_kaleido > 0.) { float n = 6.28318 / (3. + floor(f_kaleido * 9.)), t = mod(atan(c.y, c.x) + time * .25, n); t = abs(t - n * .5); c = r * vec2(cos(t), sin(t)); }
  if (f_swirl > 0.) { float t = 7. * f_swirl * pow(max(0., 1. - r / R), 2.); c = mat2(cos(t), sin(t), -sin(t), cos(t)) * c; }
  if (f_bulge > 0. && lens.z > 0.) { vec2 m = lens.xy - a * .5, k = c - m; float n = length(k) / lens.z; if (n < 1.) c = m + k * mix(1. - .65 * f_bulge, 1., n * n); } // the rim stays where it is, so the text keeps its width
  else if (f_bulge > 0.) c *= pow(max(r, 1e-4) / R, f_bulge * .9);
  if (f_ripple > 0.) c += c / max(r, 1e-3) * sin(r * 38. - time * 9.) * .022 * f_ripple;
  if (f_pixels > 0.) { float n = mix(160., 9., sqrt(f_pixels)); c = (floor(c * n) + .5) / n; }
  q = c / a + .5;
  if (f_wave != 0.) q += f_wave * vec2(sin(q.y * 17. + time * 4.) * .035, cos(q.x * 12. + time * 3.) * .016);
  if (f_vhs > 0.) {
    float line = floor(q.y * 240.), tick = floor(time * 24.), band = abs(q.y - fract(time * .17));
    q.x += f_vhs * ((h2(vec2(line, tick)) - .5) * .008 + drift(q.y * 9. + time * 5.) * .004 + exp(-band * band * 1400.) * (h2(vec2(line, tick + 9.)) - .3) * .09);
  }
  if (f_glitch > 0.) {
    float tick = floor(time * 11.);
    for (float i = 0.; i < 2.; i++) { float row = floor(q.y * mix(5., 26., h1(tick + i * 31.))) + i * 50.; if (h2(vec2(row, tick)) < .12 + .3 * f_glitch) q.x += (h2(vec2(row, tick + 5.)) - .5) * .4 * f_glitch; }
  }
  return q;
}
void main() {
  vec2 q = (vec2(uv.x, 1. - uv.y) - edge) / (1. - 2. * edge), d = size * (1. - 2. * edge);
  float m = min(d.x, d.y); a = d / m;
  vec2 p = warp(q), s = q * a, o = max(1.6 / 1080., 1. / m) / a; // o: a step to the next pixel
  float tick12 = floor(time * 12.);
  spread = f_split * .03 + f_vhs * .005 + f_glitch * .02 * h1(floor(time * 11.) + 3.);
  vec4 c = look(p);
  if (f_zoomblur > 0.) {
    vec4 sum = vec4(0); float shift = h2(gl_FragCoord.xy); // the shift hides the steps
    for (float i = 0.; i < 18.; i++) { vec4 k = look(mix(p, vec2(.5), (i + shift) / 18. * .4 * f_zoomblur)); sum += vec4(k.rgb * k.a, k.a); }
    c = sum / 18.; if (c.a > 0.) c.rgb /= c.a;
  }
  if (f_sharpen > 0.) c.rgb += (c.rgb * 4. - at(p + vec2(o.x, 0)).rgb - at(p - vec2(o.x, 0)).rgb - at(p + vec2(0, o.y)).rgb - at(p - vec2(0, o.y)).rgb) * f_sharpen * .9;
  if (f_neon + f_sketch > 0.) {
    float tl = gray(p - o), tr = gray(p + vec2(o.x, -o.y)), bl = gray(p + vec2(-o.x, o.y)), br = gray(p + o), t = gray(p - vec2(0, o.y)), b = gray(p + vec2(0, o.y)), l = gray(p - vec2(o.x, 0)), r = gray(p + vec2(o.x, 0));
    float line = clamp(length(vec2(tr + 2. * r + br - tl - 2. * l - bl, bl + 2. * b + br - tl - 2. * t - tr)) * 1.4, 0., 1.);
    c.rgb = mix(c.rgb, line * (rainbow(q.y * .6 + q.x * .3 + time * .12) * 1.3 + .25) + c.rgb * .08, f_neon);
    c.rgb = mix(c.rgb, vec3(.97, .96, .93) * (1. - line) * mix(.82, 1., smoothstep(.1, .5, luma(c.rgb) + .12 * sin((s.x + s.y) * 420.))), f_sketch);
  }
  c.rgb *= vec3(1. + .3 * f_warm, 1., 1. - .3 * f_warm);
  c.rgb = clamp(c.rgb, 0., 1.);
  if (f_duotone > 0.) c.rgb = mix(c.rgb, mix(dark, light, smoothstep(.05, .95, luma(c.rgb))), f_duotone);
  if (f_thermal > 0.) { float h = luma(c.rgb); c.rgb = mix(c.rgb, clamp(vec3(h * 3. - .9, 1.6 - abs(h - .62) * 4., h < .5 ? .35 + sin(h * 6.28318) * .65 : h * 4. - 3.), 0., 1.), f_thermal); }
  if (f_poster > 0.) { float n = floor(mix(14., 2., sqrt(f_poster)) + .5); c.rgb = floor(c.rgb * n + .5) / n; }
  c.rgb = mix(c.rgb, 1. - c.rgb, f_invert);
  if (f_dots > 0.) { vec2 g = mat2(.7071, .7071, -.7071, .7071) * s * 78.; float ink = smoothstep(-.12, .12, sqrt(1. - luma(c.rgb)) * .72 - length(fract(g) - .5)); c.rgb = mix(c.rgb, mix(min(c.rgb * 1.5 + .15, 1.), c.rgb * .25, ink), f_dots); }

  vec3 add = vec3(0);
  if (f_rays > 0.) { float n = 0.; for (float i = 0.; i < 26.; i++) n += smoothstep(.55, 1., gray(mix(p, vec2(.5, .08), i / 26. * .75))) * (1. - i / 26.); add += vec3(1., .93, .78) * n / 9. * f_rays; }
  if (f_leak > 0.) for (float i = 0.; i < 3.; i++) {
    vec2 k = vec2(i == 1. ? -.05 : 1.05, .5 + .55 * drift(time * .45 + i * 20.)) * a; float g = exp(-dot(s - k, s - k) * mix(5., 2., .5 + .5 * drift(time * .7 + i * 9.)));
    add += g * f_leak * (i == 0. ? vec3(1., .42, .1) : i == 1. ? vec3(1., .2, .35) : vec3(1., .75, .3));
  }
  if (f_bokeh > 0.) for (float i = 0.; i < 2.; i++) {
    vec2 g = s * (2.6 + i * 1.7) + vec2(i * 3.3, time * (.12 + .06 * i)), n = floor(g); float k = h2(n + i * 40.);
    float r = length(fract(g) - .5 - (vec2(h2(n + 3.), h2(n + 8.)) - .5) * .4), w = .12 + .16 * k;
    if (k < .25 + .5 * f_bokeh) add += smoothstep(w, w - .035, r) * (.55 + .45 * smoothstep(w * .5, w, r)) * (.35 + .3 * sin(time * (1. + k) + k * 40.)) * f_bokeh * mix(vec3(1., .72, .4), vec3(1., .55, .75), h2(n + 5.));
  }
  if (f_sparkle > 0.) for (float i = 0.; i < 2.; i++) {
    vec2 g = s * (5. + i * 3.) + i * 7.7, n = floor(g), v = fract(g) - .5 - (vec2(h2(n + 2.), h2(n + 6.)) - .5) * .5; float k = h2(n + i * 60.);
    if (k < .3 + .6 * f_sparkle) add += pow(max(0., sin(time * (1.5 + 2.5 * k) + k * 50.)), 10.) * smoothstep(.32, 0., length(v)) * (exp(-abs(v.x * v.y) * 2200.) + smoothstep(.05, 0., length(v))) * (.5 + f_sparkle) * vec3(1., .97, .86);
  }
  if (f_snow > 0.) for (float i = 0.; i < 4.; i++) {
    vec2 g = s * (12. - i * 2.4) + vec2(sin(time * .5 + i * 2.) * .5 + i * 5., -time * (1.5 + i * .25)), n = floor(g); float k = h2(n + i * 30.), w = .07 + .09 * k;
    if (k < .2 + .7 * f_snow) add += smoothstep(w, w * .35, length(fract(g) - .5 - (vec2(h2(n + 1.), h2(n + 4.)) - .5) * .6)) * .9;
  }
  if (f_rain > 0.) for (float i = 0.; i < 2.; i++) {
    float x = s.x * (34. + i * 22.) + s.y * 5., col = floor(x), y = s.y * (1.7 + i * .6) - time * (5.5 + h1(col + i * 90.) * 2.) + h1(col * 1.7 + i) * 20., k = fract(y);
    if (h2(vec2(col, floor(y))) < .12 + .4 * f_rain) add += smoothstep(.16, 0., abs(fract(x) - .5)) * smoothstep(.45, .93, k) * smoothstep(1., .95, k) * .5 * vec3(.8, .9, 1.);
  }
  c.rgb = 1. - (1. - c.rgb) * (1. - clamp(add, 0., 1.)); // light adds like a second exposure

  if (f_film > 0.) {
    vec3 old = vec3(luma(c.rgb)) * vec3(1.06, .98, .84) * (1. + (h1(tick12) - .5) * .22);
    for (float i = 0.; i < 3.; i++) if (h1(tick12 + i * 13.) < .55) old += smoothstep(.0016, .0004, abs(q.x - h1(floor(time * 4.) + i * 7.) - .002 * drift(q.y * 6. + tick12))) * .35;
    vec2 g = s * 9., n = floor(g); if (h2(n + tick12 * 3.) < .02) old = mix(old, vec3(step(.5, h2(n + 4.))), smoothstep(.09, .04, length(fract(g) - .5 + .2 * vec2(drift(g.y * 5.), drift(g.x * 5.)))) * .8);
    c.rgb = mix(c.rgb, old, f_film);
  }
  if (f_vhs > 0.) c.rgb = mix(c.rgb, vec3(luma(c.rgb)), f_vhs * .3) + (h2(vec2(floor(q.y * 240.), floor(q.x * 90.)) + floor(time * 24.)) - .5) * .12 * f_vhs;
  if (f_scan > 0.) c.rgb *= 1. - f_scan * .55 * (.5 + .5 * sin(s.y * 848.2)); // a line every 8 units
  c.rgb = mix(c.rgb, vec3(1), f_strobe * exp(-fract(time * 2.5) * 8.)); // under three flashes a second, the limit that is safe for people with photosensitive epilepsy
  c.rgb *= 1. - f_vignette * smoothstep(.25, .75, length(q - .5));
  c.rgb += (h2(floor(uv * size * min(1., 1080. / min(size.x, size.y))) + seed * 97.) - .5) * f_grain * .5;
  c.rgb = clamp(c.rgb, 0., 1.);
  result = vec4(c.rgb * c.a, c.a);
}`;

let made: { gl: WebGL2RenderingContext; at: (name: string) => WebGLUniformLocation | null } | null = null;
function start() {
  if (made && !made.gl.isContextLost()) return made;
  const gl = new OffscreenCanvas(1, 1).getContext('webgl2');
  if (!gl) throw new Error('Effects need WebGL 2, which this browser has turned off.');
  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s)); gl.attachShader(prog, s); }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`Effects could not start: ${gl.getProgramInfoLog(prog)}`);
  gl.useProgram(prog); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  const known = new Map<string, WebGLUniformLocation | null>();
  return (made = { gl, at: name => { if (!known.has(name)) known.set(name, gl.getUniformLocation(prog, name)); return known.get(name)!; } });
}

export const needsShader = (v: Amounts, key?: ImageClip['key']) => !!key?.on || EFFECT_NAMES.some(k => v[k] && k !== 'glow' && k !== 'blur');

// Runs the effects on a canvas, in place. time drives the moving ones, pad is the empty margin around the picture.
// lens: x, y and radius of the fisheye in pixels. Without it the fisheye fills the picture.
export function shadePixels(ctx: OffscreenCanvasRenderingContext2D, v: Amounts, tone: VisualClip['tone'], key: ImageClip['key'] | undefined, time: number, pad: number, lens?: number[]) {
  const { gl, at } = start(), { width: w, height: h } = ctx.canvas;
  const colour = (name: string, css: string) => { const n = parseInt(css.slice(1), 16); gl.uniform3f(at(name), (n >> 16) / 255, (n >> 8 & 255) / 255, (n & 255) / 255); };
  if (gl.canvas.width !== w || gl.canvas.height !== h) { gl.canvas.width = w; gl.canvas.height = h; gl.viewport(0, 0, w, h); }
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, ctx.canvas);
  gl.uniform2f(at('size'), w, h); gl.uniform2f(at('edge'), pad / w, pad / h);
  gl.uniform1i(at('keyed'), +!!key?.on); colour('key', key?.color ?? '#00ff00'); colour('dark', tone.dark); colour('light', tone.light);
  gl.uniform1fv(at('fx'), EFFECT_NAMES.map(k => v[k] / 100));
  gl.uniform1f(at('range'), (key?.range ?? 0) / 200); gl.uniform1f(at('soft'), Math.max(0.001, (key?.soft ?? 0) / 200));
  const short = Math.min(w, h) - pad * 2; gl.uniform3f(at('lens'), ...(lens ? [(lens[0] - pad) / short, (lens[1] - pad) / short, lens[2] / short] : [0, 0, 0]) as [number, number, number]);
  gl.uniform1f(at('time'), time); gl.uniform1f(at('seed'), Math.floor(time * 12) % 6); // six grain patterns, so still pictures stay cached
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  ctx.save(); ctx.resetTransform(); ctx.globalCompositeOperation = 'copy'; ctx.drawImage(gl.canvas, 0, 0); ctx.restore();
}
