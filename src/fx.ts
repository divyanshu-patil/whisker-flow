// Picture effects that need every pixel: green screen, RGB split, warmth, vignette and grain, in one pass on the graphics card.

import type { ImageClip } from './types.ts';

const VERT = `#version 300 es
out vec2 uv;
void main() { uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(uv * 2. - 1., 0, 1); }`;
const FRAG = `#version 300 es
precision highp float;
uniform sampler2D img; uniform vec2 size; uniform vec3 key; uniform bool keyed;
uniform vec2 inset; uniform float range, soft, split, warm, vignette, grain, seed;
in vec2 uv; out vec4 result;
vec2 chroma(vec3 c) { return vec2(-.169 * c.r - .331 * c.g + .5 * c.b, .5 * c.r - .419 * c.g - .081 * c.b); }
vec4 at(vec2 p) { // straight colour, with the key colour made transparent
  vec4 c = texture(img, clamp(p, inset, 1. - inset));
  if (c.a > 0.) c.rgb /= c.a;
  if (keyed) {
    c.a *= smoothstep(range, range + soft, distance(chroma(c.rgb), chroma(key)));
    // light bouncing off the screen tints edges, so hold its channel down to the level of the others
    if (key.g > key.r && key.g > key.b) c.g = min(c.g, max(c.r, c.b)); else if (key.b > key.r) c.b = min(c.b, max(c.r, c.g));
  }
  return c;
}
float noise(vec2 p) { p = fract(p * vec2(.1031, .1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 7.13); }
void main() {
  vec4 c = at(uv);
  if (split > 0.) { vec4 l = at(uv - vec2(split, 0)), r = at(uv + vec2(split, 0)); c = vec4(l.r * l.a, c.g * c.a, r.b * r.a, max(c.a, max(l.a, r.a))); if (c.a > 0.) c.rgb /= c.a; }
  c.rgb *= vec3(1. + .3 * warm, 1., 1. - .3 * warm);
  c.rgb *= 1. - vignette * smoothstep(.25, .75, length(uv - .5));
  c.rgb += (noise(floor(uv * size * min(1., 1080. / min(size.x, size.y))) + seed * 97.) - .5) * grain;
  c.rgb = clamp(c.rgb, 0., 1.);
  result = vec4(c.rgb * c.a, c.a);
}`;

let made: { gl: WebGL2RenderingContext; at: (name: string) => WebGLUniformLocation | null } | null = null;
function start() {
  if (made && !made.gl.isContextLost()) return made;
  const gl = new OffscreenCanvas(1, 1).getContext('webgl2');
  if (!gl) throw new Error('Effects need WebGL 2, which this browser has turned off.');
  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(prog, s); }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`Effects could not start: ${gl.getProgramInfoLog(prog)}`);
  gl.useProgram(prog); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  return (made = { gl, at: name => gl.getUniformLocation(prog, name) });
}

export const needsShader = ({ effects: e, key }: ImageClip) => key.on || !!(e.split || e.warm || e.vignette || e.grain);

// Runs the effects on a canvas, in place. seed picks the grain pattern, pad is the empty margin around the picture.
export function shadePixels(ctx: OffscreenCanvasRenderingContext2D, { effects: e, key }: ImageClip, seed: number, pad: number) {
  const { gl, at } = start(), { width: w, height: h } = ctx.canvas, hex = parseInt(key.color.slice(1), 16);
  gl.canvas.width = w; gl.canvas.height = h; gl.viewport(0, 0, w, h);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, ctx.canvas);
  gl.uniform2f(at('size'), w, h); gl.uniform2f(at('inset'), (pad + 1) / w, (pad + 1) / h);
  gl.uniform1i(at('keyed'), +key.on); gl.uniform3f(at('key'), (hex >> 16) / 255, (hex >> 8 & 255) / 255, (hex & 255) / 255);
  const set = { range: key.range / 200, soft: Math.max(0.001, key.soft / 200), split: e.split / 100 * 0.03, warm: e.warm / 100, vignette: e.vignette / 100, grain: e.grain / 100 * 0.5, seed };
  for (const [name, v] of Object.entries(set)) gl.uniform1f(at(name), v);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  ctx.save(); ctx.resetTransform(); ctx.globalCompositeOperation = 'copy'; ctx.drawImage(gl.canvas, 0, 0); ctx.restore();
}
