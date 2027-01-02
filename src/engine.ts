// Everything that decides what a frame looks like. Preview and export both call render(),
// so they cannot drift apart. No DOM access outside of canvas creation.

import { EFFECT_NAMES, EFFECTS, needsShader, NO_EFFECTS, shadePixels, type Amounts } from './fx.ts';
import { between, partners } from './morph.ts';
import type { Animatable, AnimName, Asset, Assets, AudioClip, Blend, Clip, ClipOf, Ease, Frames, ImageAsset, ImageClip, LoopName, MaskName, Motion, OwnPose, Pose, Project, Reveal, Shape, TextClip, TransName, VisualClip, Word } from './types.ts';

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const uid = () => Math.random().toString(36).slice(2, 10);
const lerp = (a: number, b: number, p: number) => a + (b - a) * p;
const out3 = (p: number) => 1 - (1 - p) ** 3;
const back = (p: number) => 1 + 2.7 * (p - 1) ** 3 + 1.7 * (p - 1) ** 2;
const bounce = (p: number) => {
  const n = 7.5625, d = 2.75;
  if (p < 1 / d) return n * p * p;
  if (p < 2 / d) return n * (p -= 1.5 / d) * p + 0.75;
  if (p < 2.5 / d) return n * (p -= 2.25 / d) * p + 0.9375;
  return n * (p -= 2.625 / d) * p + 0.984375;
};

const elastic = (p: number) => (p <= 0 ? 0 : p >= 1 ? 1 : 2 ** (-9 * p) * Math.sin((p * 9 - 0.75) * 2 * Math.PI / 3) + 1);
const flick = (p: number, n: number) => Math.abs(Math.sin(Math.floor(p * n) * 12.9898) * 43758.5453) % 1; // a steady value that jumps n times on the way

/* ---------- animation presets ---------- */

// p: 0 = off, 1 = settled. d scales travel distance (words travel less than whole clips).
// Distances are in design units: the canvas short side is always 1080.
export const ANIMS: Record<AnimName, [name: string, pose: (p: number, d: number) => Pose]> = {
  none: ['None', () => ({})],
  blur: ['Blur', (p, d) => ({ a: Math.min(1, 0.45 + p * 2), b: 26 * (1 - p) * Math.max(d, 0.5), s: 1 + 0.06 * (1 - out3(p)) })],
  fade: ['Fade', p => ({ a: p })],
  pop: ['Pop', p => ({ s: Math.max(0.001, back(p)), a: Math.min(1, p * 4) })],
  zoom: ['Zoom out', p => ({ s: 1 + 0.9 * (1 - out3(p)), a: Math.min(1, p * 2) })],
  rise: ['Rise', (p, d) => ({ y: 220 * Math.max(d, 0.25) * (1 - out3(p)), a: Math.min(1, p * 2) })],
  whipL: ['Whip from left', (p, d) => ({ x: -500 * d * (1 - out3(p)), a: Math.min(1, p * 3) })],
  whipR: ['Whip from right', (p, d) => ({ x: 500 * d * (1 - out3(p)), a: Math.min(1, p * 3) })],
  drop: ['Drop from top', (p, d) => ({ y: -1700 * d * (1 - out3(p)) })],
  bounce: ['Drop and bounce', (p, d) => ({ y: -1700 * d * (1 - bounce(p)) })],
  spin: ['Spin in', p => ({ r: -200 * (1 - out3(p)), s: Math.max(0.001, out3(p)), a: Math.min(1, p * 3) })],
  maskUp: ['Rise from behind', p => ({ h: 1 - out3(p), cut: true })],
  maskDown: ['Drop from behind', p => ({ h: out3(p) - 1, cut: true })],
  wipe: ['Wipe', p => ({ wipe: smooth(p) })],
  flip: ['Flip up', p => ({ sy: Math.max(0.001, back(p)), a: Math.min(1, p * 4) })],
  turn: ['Turn around', p => ({ sx: Math.cos((1 - out3(p)) * Math.PI * 1.5) || 0.001, a: Math.min(1, p * 4) })],
  stretch: ['Stretch', p => ({ sx: 1 + 3 * (1 - out3(p)), sy: 0.4 + 0.6 * out3(p), a: Math.min(1, p * 2) })],
  elastic: ['Elastic', p => ({ s: Math.max(0.001, elastic(p)), a: Math.min(1, p * 5) })],
  swing: ['Swing', p => ({ r: 60 * (1 - elastic(p)), a: Math.min(1, p * 4) })],
  skew: ['Slide and lean', (p, d) => ({ x: -700 * d * (1 - out3(p)), skew: 45 * (1 - back(p)), a: Math.min(1, p * 3) })],
  slam: ['Slam', p => ({ s: 1 + 3.5 * (1 - p) ** 2, b: 10 * (1 - p), a: Math.min(1, p * 1.5) })],
  grow: ['Grow', p => ({ s: Math.max(0.001, smooth(p)), a: Math.min(1, p * 2) })],
  flicker: ['Neon flicker', p => ({ a: flick(p, 11) < p + 0.15 ? 1 : 0.12 })],
  glitch: ['Glitch', (p, d) => ({ x: (flick(p, 9) - 0.5) * 420 * Math.max(d, 0.2) * (1 - p), skew: (flick(p + 0.3, 7) - 0.5) * 50 * (1 - p), sx: 1 + (flick(p + 0.6, 8) - 0.5) * (1 - p), a: flick(p, 13) < p + 0.35 ? 1 : 0.2, fx: { glitch: 80 * (1 - p), split: 60 * (1 - p) } })],
  puff: ['Scale and blur', p => ({ s: 1 + 0.5 * (1 - p) ** 2, b: 22 * (1 - p), a: Math.min(1, p * 1.5) })],
  own: ['My own', () => ({})],
};

export const OWN_START: OwnPose = { x: 0, y: 90, h: 0, s: 1, sx: 1, sy: 1, r: 0, skew: 0, a: 0, b: 0, cut: false };
const fill = (m: Motion): Motion => ({ amount: 1, ease: 'linear', gap: 0.05, ...m, own: { ...OWN_START, ...m.own } });

const SUMS = ['x', 'y', 'h', 'r', 'skew', 'b'] as const, SCALES = ['s', 'sx', 'sy'] as const;
// An animation at p, from 0 (away) to 1 (in place). d as in ANIMS.
export function motionPose(m: Motion, p: number, d: number): Pose {
  if (p >= 1 || m.type === 'none') return {};
  const e = EASES[m.ease ?? 'linear'][1](p), k = m.amount ?? 1, o = m.own ?? OWN_START, q: Pose = m.type === 'own' ? { a: lerp(o.a, 1, clamp(e)), cut: o.cut } : ANIMS[m.type][1](e, d);
  if (m.type === 'own') { for (const n of SUMS) q[n] = o[n] * (1 - e); for (const n of SCALES) q[n] = lerp(o[n], 1, e); }
  for (const n of SUMS) if (q[n]) q[n]! *= k;
  for (const n of SCALES) if (q[n] !== undefined) q[n] = 1 + (q[n]! - 1) * k || 0.001;
  return q;
}
// A preset turned into a hand-made animation that starts from the same place, ready to be changed.
export function toOwn(m: Motion, d: number): Motion {
  const { fx, wipe, sweep, iris, ...q } = motionPose({ ...m, ease: 'linear' }, 0, d), round = Object.fromEntries(Object.entries(q).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(2) : v]));
  return { ...m, type: 'own', amount: 1, ease: ({ pop: 'back', flip: 'back', elastic: 'elastic', swing: 'elastic', bounce: 'bounce' } as Partial<Record<AnimName, Ease>>)[m.type] ?? 'out', own: m.type === 'none' ? { ...OWN_START } : { ...OWN_START, y: 0, a: 1, ...round } };
}
// Several poses at once: offsets add up, scales and alphas multiply.
function mix(...ps: Pose[]) {
  const q = { x: 0, y: 0, h: 0, r: 0, skew: 0, b: 0, s: 1, sx: 1, sy: 1, a: 1, wipe: 1, sweep: 1, iris: 1, cut: false, fx: undefined as Pose['fx'] };
  for (const p of ps) {
    for (const n of SUMS) q[n] += p[n] ?? 0;
    for (const n of [...SCALES, 'a'] as const) q[n] *= p[n] ?? 1;
    for (const n of ['wipe', 'sweep', 'iris'] as const) q[n] = Math.min(q[n], p[n] ?? 1);
    q.cut ||= !!p.cut;
    if (p.fx) q.fx = { ...q.fx, ...p.fx };
  }
  return q;
}

// The clip leaving and the clip arriving, p from 0 to 1 across the transition. w and h: the frame in design units.
const smooth = (p: number) => p * p * (3 - 2 * p);
const half = (p: number) => (p < 0.5 ? 0 : 1);
const hump = (p: number) => Math.sin(Math.PI * p);
// Changes clips halfway, while an effect is at its strongest. zoom: how far it moves in meanwhile.
const swap = (p: number, peak: Partial<Amounts>, zoom = 0): [Pose, Pose] => {
  const fx = Object.fromEntries(Object.entries(peak).map(([k, v]) => [k, v * hump(p)]));
  return [{ fx, s: 1 + zoom * 2 * p ** 2, a: 1 - half(p) }, { fx, s: 1 + zoom * 2 * (1 - p) ** 2, a: half(p) }];
};
export const TRANS: Record<TransName, [name: string, poses: (p: number, w: number, h: number) => [out: Pose, into: Pose]]> = {
  none: ['None', () => [{}, {}]],
  dissolve: ['Cross dissolve', p => [{}, { a: p }]],
  flash: ['Flash', p => [{ a: 1 - half(p) }, { a: half(p) }]],
  black: ['Dip to black', p => [{ a: 1 - half(p) }, { a: half(p) }]],
  push: ['Push left', (p, w) => [{ x: -w * smooth(p) }, { x: w * (1 - smooth(p)) }]],
  pushUp: ['Push up', (p, _, h) => [{ y: -h * smooth(p) }, { y: h * (1 - smooth(p)) }]],
  zoom: ['Zoom through', p => [{ s: 1 + 2 * p ** 2 }, { s: 0.4 + 0.6 * out3(p), a: clamp(p * 3 - 0.7) }]],
  spin: ['Spin', p => [{ r: 120 * p ** 2, s: 1 + 1.7 * p }, { r: -120 * (1 - p) ** 2, s: 2.7 - 1.7 * p, a: half(p) }]],
  blur: ['Blur', p => [{ b: 60 * p }, { b: 60 * (1 - p), a: smooth(clamp(p * 2 - 0.5)) }]],
  pushRight: ['Push right', (p, w) => [{ x: w * smooth(p) }, { x: -w * (1 - smooth(p)) }]],
  pushDown: ['Push down', (p, _, h) => [{ y: h * smooth(p) }, { y: -h * (1 - smooth(p)) }]],
  wipe: ['Wipe', p => [{}, { sweep: smooth(p) }]],
  iris: ['Circle open', p => [{}, { iris: smooth(p) }]],
  rush: ['Rush in', p => swap(p, { zoomblur: 100 }, 0.5)],
  glitch: ['Glitch', p => swap(p, { glitch: 100, split: 60 })],
  pixels: ['Pixelate', p => swap(p, { pixels: 90 })],
  swirl: ['Swirl', p => swap(p, { swirl: 100 }, 0.2)],
  ripple: ['Ripple', p => [{ fx: { ripple: 100 * hump(p) } }, { fx: { ripple: 100 * hump(p) }, a: smooth(p) }]],
  leak: ['Light leak', p => [{ fx: { leak: 100 * hump(p), glow: 60 * hump(p) } }, { fx: { leak: 100 * hump(p), glow: 60 * hump(p) }, a: smooth(p) }]],
  shake: ['Shake', p => swap(p, { shake: 100, split: 40, blur: 15 }, 0.15)],
  letters: ['Keep letters', () => [{}, {}]], // these two go between two texts, see handOver
  smooth: ['Smooth (morph)', () => [{}, {}]],
};
const VEIL: Partial<Record<TransName, string>> = { flash: '#ffffff', black: '#000000' };

// t in seconds, k = amount (1 is normal), beat: 1 as a beat hits, fading to 0
export const LOOPS: Record<LoopName, [name: string, pose: (t: number, k: number, beat: number) => Pose]> = {
  none: ['None', () => ({})],
  float: ['Float', (t, k) => ({ y: Math.sin(t * 3) * 14 * k })],
  pulse: ['Pulse', (t, k) => ({ s: 1 + Math.abs(Math.sin(t * Math.PI)) * 0.06 * k })],
  wiggle: ['Wiggle', (t, k) => ({ r: Math.sin(t * 7) * 4 * k })],
  sway: ['Sway', (t, k) => ({ x: Math.sin(t * 3) * 20 * k, r: Math.sin(t * 3) * 2 * k })],
  jitter: ['Stop-motion', (t, k) => { const n = Math.floor(t * 8); return { r: Math.sin(n * 12.9) * 3 * k, x: Math.sin(n * 78.2) * 5 * k }; }],
  shake: ['Shake', (t, k) => ({ x: Math.sin(t * 61) * 7 * k, y: Math.sin(t * 47 + 1) * 7 * k })],
  spin: ['Spin', (t, k) => ({ r: t * 90 * k })],
  beat: ['Pulse to the beat', (_, k, beat) => ({ s: 1 + 0.08 * k * beat })],
  wave: ['Wave', (t, k) => ({ y: Math.sin(t * 4) * 16 * k })], // in text it runs through the letters, see textUnits
  drift: ['Slow zoom', (t, k) => ({ s: 1 + 0.04 * k * t })],
  heartbeat: ['Heartbeat', (t, k) => { const q = t % 1; return { s: 1 + 0.1 * k * (Math.exp(-((q - 0.1) ** 2) * 300) + 0.7 * Math.exp(-((q - 0.32) ** 2) * 300)) }; }],
  flicker: ['Flicker', (t, k) => ({ a: flick(t, 14) < 0.12 * k ? 0.35 : 1 })],
};

export const BLENDS: Record<Blend, string> = {
  'source-over': 'Normal', multiply: 'Multiply', screen: 'Screen', overlay: 'Overlay', 'soft-light': 'Soft light', darken: 'Darken', lighten: 'Lighten', 'color-dodge': 'Colour dodge', difference: 'Difference',
  lighter: 'Add', 'hard-light': 'Hard light', 'color-burn': 'Colour burn', exclusion: 'Exclusion', hue: 'Hue', saturation: 'Saturation', color: 'Colour', luminosity: 'Luminosity',
};

export const REVEALS: Record<Reveal, string> = {
  word: 'Word by word', letter: 'Letter by letter', single: 'One word at a time', karaoke: 'Karaoke highlight', all: 'Whole line',
};

/* ---------- clips ---------- */

const visual = (): Omit<VisualClip, 'id' | 'track' | 'start' | 'dur' | 'offset' | 'speed' | 'keys' | 'off' | 'size'> => ({
  x: 0.5, y: 0.5, rot: 0, opacity: 1, blend: 'source-over',
  in: { type: 'blur', dur: 0.15 }, out: { type: 'none', dur: 0.15 },
  loop: { type: 'none', amount: 1, speed: 1 },
  mblur: 1, trans: { type: 'none', dur: 0.4 }, effects: { ...NO_EFFECTS }, fxMove: 'steady', tone: { dark: '#1b1464', light: '#ff8fab' },
  shadow: { color: '#000000', a: 0, blur: 24, x: 0, y: 12 },
  border: { w: 0, color: '#ffffff' },
});

// Missing settings are filled in here, so clips saved by older versions work too.
export function newClip<T extends Clip['type']>(type: T, props: Partial<ClipOf<T>> = {}): ClipOf<T> {
  const base = { id: uid(), type, track: '', start: 0, dur: 2, offset: 0, speed: 1, keys: {}, off: false };
  const own = {
    image: () => ({ ...visual(), in: { type: 'none' as const, dur: 0.15 }, mblur: 0, asset: '', // pictures stay as they are until an effect is chosen
      backdrop: false, mask: { type: 'none' as const, size: 80, x: 0, y: 0, turn: 0, soft: 0, flip: false }, key: { on: false, color: '#00c800', range: 35, soft: 20 }, size: 640, sx: 1, sy: 1, flip: false, radius: 0, crop: { l: 0, t: 0, r: 0, b: 0 },
      fx: { brightness: 100, contrast: 100, saturate: 100, hue: 0, grayscale: 0, sepia: 0 } }),
    text: () => ({ ...visual(), out: { type: 'puff' as const, dur: 0.2 }, lyric: false, size: 170, font: 'Italianno', weight: 400, italic: false, color: '#121318', accent: '#ff2e4d', gradient: false, color2: '#ff2e4d', caps: 'none', box: { a: 0, color: '#ffffff', pad: 28, radius: 24, same: false },
      align: 'center', spacing: 0, leading: 0.95, wrap: 0.86, sx: 1, sy: 1, skew: 0, px: 0, py: 0,
      reveal: 'word', unit: { type: 'blur', dur: 0.12 }, leave: { type: 'none', dur: 0.2 }, flow: true, curve: 0, words: [],
      keep: { blur: 8, warp: 25, spring: 40, ease: 'smooth' as const, in: { type: 'grow' as const, dur: 0.3, gap: 0.02 }, out: { type: 'grow' as const, dur: 0.25, gap: 0 } } }),
    audio: () => ({ asset: '', volume: 1, pan: 0, fadeIn: 0, fadeOut: 0, low: 0, mid: 0, high: 0, reverb: 0 }),
  }[type]();
  const c = { ...base, ...own, ...props } as Clip;
  if (c.type !== 'audio') { c.effects = { ...NO_EFFECTS, ...c.effects }; c.in = fill(c.in); c.out = fill(c.out); }
  if (c.type === 'text') { c.unit = fill(c.unit); c.leave = fill(c.leave); c.keep = { ...c.keep, blur: c.keep.blur ?? 8, warp: c.keep.warp ?? 25, spring: c.keep.spring ?? 40, in: fill(c.keep.in), out: fill(c.keep.out) }; c.box = { ...c.box, same: !!c.box.same }; }
  return c as ClipOf<T>;
}

export const tokenize = (text: string): Word[] => text.split('\n').flatMap((line, i, all) => {
  const ws = line.trim().split(/\s+/).filter(Boolean).map((w): Word => ({ w, t: 0 }));
  if (ws.length && i < all.length - 1) ws.at(-1)!.br = true;
  return ws;
});
export const clipText = (c: TextClip) => c.words.map((w, i, a) => w.w + (i === a.length - 1 ? '' : w.br ? '\n' : ' ')).join('');

// Guess word times when the file has none: longer words take longer, and the line finishes before the clip does.
export function spreadWords(words: Word[], dur: number) {
  const weight = (w: Word) => w.w.length + 2;
  const total = words.reduce((s, w) => s + weight(w), 0) || 1;
  const span = Math.min(dur * 0.8, words.length * 0.45);
  let acc = 0;
  for (const w of words) { w.t = +(acc / total * span).toFixed(3); acc += weight(w); }
  return words;
}

export function setClipText(c: TextClip, text: string) {
  const next = tokenize(text);
  if (next.length === c.words.length) next.forEach((w, i) => { const { w: _, br, ...look } = c.words[i]; Object.assign(w, look); });
  else spreadWords(next, c.dur);
  c.words = next;
}

const shiftKeys = (c: Clip, by: number) => { for (const ks of Object.values(c.keys)) for (const k of ks) k.t += by; };

export function trimClip(c: Clip, edge: 'l' | 'r', time: number, mediaDur = Infinity) {
  const end = c.start + c.dur, MIN = 0.05;
  if (edge === 'l') {
    let s = clamp(time, 0, end - MIN);
    if (c.type === 'audio' || mediaDur < Infinity) s = Math.max(s, c.start - c.offset / rate(c, 0));
    const d = s - c.start;
    c.start = s; c.dur = end - s;
    c.offset = Math.max(0, c.offset + span(c, d));
    shiftKeys(c, -d);
    if (c.type === 'text') c.words.forEach(w => (w.t = Math.max(0, w.t - d)));
  } else {
    c.dur = Math.min(Math.max(MIN, time - c.start), reach(c, mediaDur - c.offset));
  }
  if (c.type === 'text') { // keep every word on screen for at least the tail of a shortened clip
    const last = c.words.at(-1)?.t ?? 0, max = c.dur * 0.9;
    if (last > max) c.words.forEach(w => (w.t *= max / last));
  }
  return c;
}

// Shortens c to end at `time` and returns the second half, or null if the time is not inside the clip.
export function splitClip<C extends Clip>(c: C, time: number): C | null {
  const cut = time - c.start;
  if (cut <= 0.02 || cut >= c.dur - 0.02) return null;
  const b = structuredClone(c);
  b.id = uid(); b.start = time; b.dur = c.dur - cut; b.offset = c.offset + span(c, cut);
  if (c.link) b.link = `${c.link}/${time.toFixed(4)}`; // picture and sound cut at the same moment stay a pair
  c.dur = cut;
  shiftKeys(b, -cut);
  if (c.type === 'audio' && b.type === 'audio') { c.fadeOut = 0; b.fadeIn = 0; return b; }
  if (c.type !== 'audio' && b.type !== 'audio') c.out.type = 'none';
  if (c.type === 'text' && b.type === 'text') {
    delete b.line; // cut by hand, so it stays cut
    const n = c.words.filter(w => w.t < cut).length;
    if (n < c.words.length) {
      const first = b.words[n].t;
      b.words = b.words.slice(n).map(w => ({ ...w, t: w.t - first })); // second half starts on its first word
      c.words = c.words.slice(0, n);
      return b;
    }
    b.words.forEach(w => (w.t = 0));
    b.unit.type = 'none';
  }
  if (b.type !== 'audio') b.in.type = b.trans.type = 'none'; // the picture is already on screen at the cut
  return b;
}

// Overwrite edit: placed clips win, whatever they cover on the same track is trimmed, split or removed.
export function carve(clips: Clip[], placed: Clip[]): Clip[] {
  const E = 1e-3;
  return placed.reduce((all, m) => all.flatMap(o => {
    const a = m.start, b = a + m.dur, end = o.start + o.dur;
    if (o.track !== m.track || placed.includes(o) || end <= a + E || o.start >= b - E) return [o];
    const left = o.start < a - E, right = end > b + E;
    if (left) {
      const tail = right ? splitClip(o, b) : null;
      trimClip(o, 'r', a);
      return tail ? [o, tail] : [o];
    }
    return right ? [trimClip(o, 'l', b)] : [];
  }), clips);
}

/* ---------- keyframes ---------- */

export const EASES: Record<Ease, [name: string, curve: (p: number) => number]> = {
  smooth: ['Smooth', smooth], linear: ['Linear', p => p], in: ['Ease in', p => p ** 3], out: ['Ease out', out3], back: ['Overshoot', back], elastic: ['Elastic', elastic], bounce: ['Bounce', bounce], hold: ['Hold, then jump', () => 0],
};

// Value of an animatable parameter at local time t, following each keyframe's curve to the next.
const fixed = (c: Clip | VisualClip, k: Animatable) => (c as unknown as Record<Animatable, number>)[k];
export function valueAt(c: Clip | VisualClip, k: Animatable, t: number) {
  const ks = c.keys[k];
  if (!ks?.length) return fixed(c, k);
  const i = ks.findIndex(q => q.t > t);
  if (i === 0) return ks[0].v;
  if (i < 0) return ks.at(-1)!.v;
  const p = (t - ks[i - 1].t) / (ks[i].t - ks[i - 1].t);
  return lerp(ks[i - 1].v, ks[i].v, EASES[ks[i - 1].e ?? 'smooth'][1](p));
}

// Speed ramps. rate: playing speed at local time t. span: how much of the source plays in the first t seconds.
// reach: the opposite, how long it takes to play s seconds of source.
export const RAMP_STEP = 1 / 100;
export const rate = (c: Clip, t: number) => (c.keys.speed?.length ? Math.max(0.05, valueAt(c, 'speed', t)) : c.speed);
export function span(c: Clip, t: number) {
  if (!c.keys.speed?.length || t <= 0) return t * rate(c, 0);
  let s = 0;
  for (let i = 0; i < t; i += RAMP_STEP) { const d = Math.min(RAMP_STEP, t - i); s += rate(c, i + d / 2) * d; }
  return s;
}
export function reach(c: Clip, s: number) {
  if (!c.keys.speed?.length || s === Infinity) return s / c.speed;
  let t = 0;
  for (let left = s; left > 0;) { const r = rate(c, t + RAMP_STEP / 2), d = Math.min(RAMP_STEP, left / r); left -= r * d; t += d; if (d < RAMP_STEP) break; }
  return t;
}
export const keyNear = (c: Clip, k: Animatable, t: number) => c.keys[k]?.findIndex(q => Math.abs(q.t - t) < 0.012) ?? -1;
export function setKey(c: Clip, k: Animatable, t: number, v: number) {
  const ks = (c.keys[k] ??= []), i = keyNear(c, k, t);
  if (i >= 0) ks[i].v = v;
  else { ks.push({ t, v }); ks.sort((a, b) => a.t - b.t); }
}
export function removeKey(c: Clip, k: Animatable, t: number) {
  const i = keyNear(c, k, t);
  if (i < 0) return;
  const [gone] = c.keys[k]!.splice(i, 1);
  if (!c.keys[k]!.length) { (c as unknown as Record<Animatable, number>)[k] = gone.v; delete c.keys[k]; } // the last one leaves its value behind
}

export const contentEnd = (p: Project) => p.clips.reduce((m, c) => Math.max(m, c.start + c.dur), 0);
export const projectEnd = (p: Project) => p.end ?? contentEnd(p);

// Which of n pictures shows when, so that each fits a lyric line and stays through the pause after it. Too few start over, too many share the lines evenly.
export function lyricSlots(lines: { start: number; dur: number }[], n: number) {
  const slots = lines.map((l, i) => ({ start: l.start, dur: lines[i + 1] ? lines[i + 1].start - l.start : l.dur })).filter(l => l.dur > 0.05);
  return slots.flatMap(({ start, dur }, j) => {
    if (n <= slots.length) return [{ i: j % n, start, dur }];
    const a = Math.floor(j * n / slots.length), k = Math.floor((j + 1) * n / slots.length) - a;
    return Array.from({ length: k }, (_, q) => ({ i: a + q, start: start + dur * q / k, dur: dur / k }));
  });
}

/* ---------- lyrics files: .lrc (plain and word-timed), .srt, .vtt, .txt ---------- */

export interface LyricLine { start: number; dur: number; words: Word[] }

const secs = (s: string) => s.replace(',', '.').split(':').reduce((a, n) => a * 60 + parseFloat(n), 0);

export function parseLyrics(raw: string, total = 0): LyricLine[] {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines: LyricLine[] = [];

  if (text.includes('-->')) {
    for (const block of text.split(/\n\s*\n/)) {
      const rows = block.split('\n'), i = rows.findIndex(r => r.includes('-->'));
      if (i < 0) continue;
      const [a, b] = rows[i].split('-->').map(s => secs(s.trim().split(/\s/)[0]));
      const words = tokenize(rows.slice(i + 1).join('\n').replace(/<[^>]*>/g, ''));
      if (words.length && b > a) lines.push({ start: a, dur: b - a, words: spreadWords(words, b - a) });
    }
    return lines;
  }

  const stamp = /\[(\d+:\d+(?:[.:]\d+)?)\]/g;
  if (text.search(stamp) >= 0) { // not .test(): it would leave lastIndex set for matchAll
    const shift = (+(text.match(/\[offset:\s*([+-]?\d+)\]/i)?.[1] ?? 0)) / 1000;
    const time = (s: string) => Math.max(0, secs(s.replace(/^(\d+:\d+):/, '$1.')) - shift);
    const rows: { t: number; body: string; first: number }[] = [];
    for (const row of text.split('\n')) {
      const at = [...row.matchAll(stamp)].map(m => time(m[1]));
      if (at.length) at.forEach(t => rows.push({ t, body: row.replace(stamp, '').trim(), first: at[0] }));
    }
    rows.sort((a, b) => a.t - b.t);
    rows.forEach((r, i) => {
      const end = rows.slice(i + 1).find(n => n.t > r.t)?.t ?? Math.max(r.t + 3, Math.min(total, r.t + 5));
      const dur = Math.min(end - r.t, 8);
      const timed = [...r.body.matchAll(/<(\d+:\d+(?:[.:]\d+)?)>\s*([^<]*)/g)];
      const words = timed.length
        ? timed.flatMap(m => tokenize(m[2]).map(w => ({ ...w, t: clamp(time(m[1]) - r.first, 0, dur) })))
        : spreadWords(tokenize(r.body), dur);
      if (words.length) lines.push({ start: r.t, dur, words });
    });
    return lines;
  }

  const rows = text.split('\n').map(s => s.trim()).filter(s => s && !/^\[.*\]$/.test(s)); // drops [Chorus] headers
  const size = (s: string) => s.length + 6, sum = rows.reduce((a, s) => a + size(s), 0);
  const span = total || rows.length * 2;
  let t = 0;
  for (const s of rows) {
    const dur = size(s) / sum * span;
    lines.push({ start: t, dur, words: spreadWords(tokenize(s), dur) });
    t += dur;
  }
  return lines;
}

/* ---------- text layout ---------- */

export const fontOf = (c: TextClip, px: number) => `${c.italic ? 'italic ' : ''}${c.weight} ${px}px "${c.font}", sans-serif`;
const graphemes = (s: string) => [...new Intl.Segmenter().segment(s)].map(g => g.segment);

// Word centres for the first n words, relative to the block centre.
type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
interface LayoutOptions { space: number; lineH: number; maxW: number; align: TextClip['align'] }
interface Layout { pos: { x: number; y: number }[]; w: number; h: number }

export function layoutWords(words: Word[], widths: number[], n: number, { space, lineH, maxW, align }: LayoutOptions): Layout {
  const lines: number[][] = [[]], big = (i: number) => words[i].size ?? 1, gap = (i: number) => space * (big(i - 1) + big(i)) / 2; // spaces grow with the words beside them
  let w = 0;
  for (let i = 0; i < n; i++) {
    const add = (w ? gap(i) : 0) + widths[i];
    if (w && w + add > maxW) { lines.push([]); w = widths[i]; } else w += add;
    lines.at(-1)!.push(i);
    if (words[i].br && i < n - 1) { lines.push([]); w = 0; }
  }
  const lineW = lines.map(l => l.reduce((s, i, k) => s + widths[i] + (k ? gap(i) : 0), 0));
  const W = Math.max(0, ...lineW), pos: Layout['pos'] = [], tall = lines.map(l => lineH * Math.max(...(l.length ? l.map(big) : [1]))), h = tall.reduce((a, b) => a + b, 0);
  let top = -h / 2;
  lines.forEach((l, k) => {
    let x = align === 'left' ? -W / 2 : align === 'right' ? W / 2 - lineW[k] : -lineW[k] / 2;
    l.forEach((i, j) => { if (j) x += gap(i); pos[i] = { x: x + widths[i] / 2, y: top + tall[k] / 2 }; x += widths[i]; });
    top += tall[k];
  });
  return { pos, w: W, h };
}

type Prepared = ReturnType<typeof prepText>;
const cased = (c: TextClip, s: string) => (c.caps === 'upper' ? s.toUpperCase() : c.caps === 'lower' ? s.toLowerCase() : s);
function prepText(ctx: Ctx, c: TextClip, W: number, u: number, split = false) { // split: into letters, whatever the clip's own settings need
  const px = c.size * u;
  ctx.font = fontOf(c, px);
  ctx.letterSpacing = `${c.spacing * u}px`;
  const widths = c.words.map(w => ctx.measureText(cased(c, w.w)).width * (w.size ?? 1));
  const o: LayoutOptions = { space: ctx.measureText(' ').width, lineH: px * c.leading, maxW: c.wrap * W, align: c.align };
  const n = c.words.length, flows = c.flow && (c.reveal === 'word' || c.reveal === 'letter');
  const steps = flows ? Array.from({ length: n }, (_, i) => layoutWords(c.words, widths, i + 1, o)) : [];
  const full = steps.at(-1) ?? layoutWords(c.words, widths, n, o);
  const letters = !split && c.reveal !== 'letter' && c.loop.type !== 'wave' && !c.curve ? null : c.words.map((w, i) => {
    let s = '';
    return graphemes(cased(c, w.w)).map(g => { const x0 = ctx.measureText(s).width; s += g; const x1 = ctx.measureText(s).width, k = w.size ?? 1; return { g, x: (x0 + x1) / 2 * k - widths[i] / 2, w: (x1 - x0) * k }; });
  });
  return { px, widths, steps, full, letters };
}

// Scale, lean, then turn: what a text's own settings do to a point measured from its pivot. And the way back.
type Linear = (x: number, y: number) => [number, number];
export const linear = (r: number, { sx = 1, sy = 1, skew = 0 }: Partial<Shape>, s = 1): Linear => {
  const f = r * Math.PI / 180, cos = Math.cos(f), sin = Math.sin(f), k = Math.tan(skew * Math.PI / 180);
  return (x, y) => { const a = (x * sx + y * k) * s, b = y * sy * s; return [a * cos - b * sin, a * sin + b * cos]; };
};
export const undoLinear = (l: Linear): Linear => { const [a, b] = l(1, 0), [c, d] = l(0, 1), det = a * d - b * c || 1e-6; return (x, y) => [(d * x - c * y) / det, (a * y - b * x) / det]; };
// From a point in a clip, measured from its middle, to the canvas.
const shapeOf = (c: TextClip | ImageClip): Shape => (c.type === 'text' ? c : { sx: c.sx, sy: c.sy, skew: 0, px: 0, py: 0 });
function onCanvas(c: TextClip | ImageClip, t: number, W: number, H: number): Linear {
  const q = shapeOf(c), em = c.size * Math.min(W, H) / 1080, l = linear(valueAt(c, 'rot', t), q, valueAt(c, 'size', t) / c.size), X = valueAt(c, 'x', t) * W, Y = valueAt(c, 'y', t) * H;
  return (x, y) => { const [a, b] = l(x - q.px * em, y - q.py * em); return [X + a, Y + b]; };
}
const reshaped = (w: Word) => !!(w.x || w.y || w.r || w.skew || w.px || w.py || (w.sx ?? 1) !== 1 || (w.sy ?? 1) !== 1);

// The visible pieces of a text clip at local time t.
interface Unit { i: number; s: string; x: number; y: number; w: number; r: number; k: number; color: string; an: ReturnType<typeof mix>; cx: number; cy: number; path?: Path2D } // k: size of this word. cx, cy: its middle. path: drawn instead of s
function textUnits(c: TextClip, m: Prepared, t: number) {
  const units: Unit[] = [], n = c.words.length, D = Math.max(0.001, c.unit.dur);
  // from: when the word comes in, or null if it is simply there
  const put = (i: number, x: number, y: number, color: string, from: number | null, end = c.dur) => {
    const w = c.words[i], move = w.in ?? c.unit, away = w.out ?? c.leave, k = w.size ?? 1, step = c.reveal === 'letter' ? Math.min(move.gap ?? 0.05, (Math.min(c.words[i + 1]?.t ?? Infinity, c.dur) - w.t) / (m.letters?.[i].length || 1)) : 0;
    (m.letters?.[i] ?? [{ g: cased(c, w.w), x: 0, w: m.widths[i] }]).forEach((l, j) => {
      const at = from === null ? w.in ? 0 : null : from + j * step;
      if (at !== null && t < at) return;
      units.push({ i, s: l.g, k, x: x + l.x, y, w: l.w, r: 0, color, cx: x, cy: y, an: mix(at === null ? {} : motionPose(move, clamp((t - at) / Math.max(0.001, move.dur)), 0.12)) });
      leaving.push(away); ends.push(end);
    });
  };
  const leaving: Motion[] = [], ends: number[] = [];
  for (let i = 0; i < n; i++) {
    const w = c.words[i], color = w.color ?? c.color, next = c.words[i + 1]?.t ?? Infinity;
    if (c.reveal === 'all' || c.reveal === 'karaoke') { put(i, m.full.pos[i].x, m.full.pos[i].y, c.reveal === 'karaoke' && t >= w.t ? c.accent : color, null); continue; }
    if (t < w.t) break;
    if (c.reveal === 'single') { if (t < next) put(i, 0, 0, color, w.t, Math.min(next, c.dur)); continue; }
    let { x, y } = m.full.pos[i];
    if (m.steps.length) {
      // start where the word first landed, then glide a little each time a later word pushes the line over
      ({ x, y } = m.steps[i].pos[i]);
      if (i && m.steps[i].pos[i - 1].y === y) x += (m.steps[i - 1].pos[i - 1].x - m.steps[i].pos[i - 1].x) * (1 - out3(clamp((t - w.t) / D))); // slides in with the line, so words never overlap
      for (let j = i + 1; j < n && t >= c.words[j].t; j++) {
        const p = out3(clamp((t - c.words[j].t) / D)), a = m.steps[j - 1].pos[i], b = m.steps[j].pos[i];
        x += (b.x - a.x) * p; y += (b.y - a.y) * p;
      }
    }
    put(i, x, y, color, w.t);
  }
  // Going out: one after another, the last one gone as the clip ends.
  const all = units.length, bend = c.curve / 100 * Math.PI, R = bend ? (m.full.w || 1) / bend : 0;
  units.forEach((q, j) => {
    const away = leaving[j], dur = Math.max(0.001, away.dur), gap = Math.min(away.gap ?? 0.05, c.dur * 0.5 / all);
    if (away.type !== 'none') q.an = mix(q.an, motionPose(away, 1 - clamp((t - (ends[j] - dur - (all - 1 - j) * gap)) / dur), 0.12));
    if (c.loop.type === 'wave') q.y += Math.sin(t * 4 * c.loop.speed - q.x / m.px * 1.6) * m.px * 0.12 * c.loop.amount;
    if (bend) { const f = q.x / R, r = R - q.y; q.x = r * Math.sin(f); q.y = R - r * Math.cos(f) - R * (1 - Math.cos(bend / 2)) / 2; q.r = f; const g = q.cx / R, z = R - q.cy; q.cx = z * Math.sin(g); q.cy = R - z * Math.cos(g) - R * (1 - Math.cos(bend / 2)) / 2; } // along a circle, centred on where the straight line was
  });
  return units;
}

/* ---------- keeping letters from one text to the next ---------- */

// Which letters stay: for each one in b that a has too, its index in a. Words found in both stay whole, then single letters, each from the nearest place.
type Piece = Pick<Unit, 'i' | 's' | 'x' | 'y'>;
export function keptLetters(a: Piece[], b: Piece[]): Map<number, number> {
  const kept = new Map<number, number>(), used = new Set<number>();
  const words = (u: Piece[]) => { const m = new Map<number, number[]>(); u.forEach((q, j) => m.set(q.i, [...(m.get(q.i) ?? []), j])); return [...m.values()]; }, single = (u: Piece[]) => u.map((_, j) => [j]), text = (u: Piece[], g: number[]) => g.map(j => u[j].s).join('');
  for (const [from, to] of [[words(a), words(b)], [single(a), single(b)]]) {
    const pairs = to.flatMap(t => from.filter(f => text(a, f) === text(b, t)).map(f => ({ f, t, far: Math.hypot(a[f[0]].x - b[t[0]].x, a[f[0]].y - b[t[0]].y) }))).sort((p, q) => p.far - q.far);
    for (const { f, t } of pairs) if (!f.some(j => used.has(j)) && !t.some(j => kept.has(j))) t.forEach((j, n) => { kept.set(j, f[n]); used.add(f[n]); });
  }
  return kept;
}
const blend = (a: string, b: string, p: number) => `#${[1, 3, 5].map(i => Math.round(clamp(lerp(parseInt(a.slice(i, i + 2), 16), parseInt(b.slice(i, i + 2), 16), p), 0, 255)).toString(16).padStart(2, '0')).join('')}`;
export const TEXT_ONLY: TransName[] = ['letters', 'smooth'];
const keeps = (a?: Clip, b?: Clip): boolean => a?.type === 'text' && b?.type === 'text' && TEXT_ONLY.includes(b.trans.type);
const textBefore = (p: Project, c: Clip, next: ReturnType<typeof leaving>) => p.clips.find((o): o is TextClip => o.type === 'text' && next.get(o.id) === c && keeps(o, c));
// A text whose letters come from the one before is there as a whole from the start, and one that hands them on does not take them out itself.
export function asShown(p: Project, c: TextClip, next = leaving(p)): TextClip {
  const came = textBefore(p, c, next), goes = keeps(c, next.get(c.id));
  return !came && !goes ? c : { ...c, ...(came && c.reveal !== 'karaoke' && { reveal: 'all' as const }), ...(goes && { leave: { ...c.leave, type: 'none' as const } }), words: c.words.map(w => ({ ...w, ...(came && { in: undefined }), ...(goes && { out: undefined }) })) };
}
// How far a morph of D seconds is bent at s: up to 1 halfway and back to 0, then past it the other way like a spring, still again after another T seconds.
export const swing = (s: number, D: number, T: number) => (s < D ? Math.sin(Math.PI * clamp(s / D)) : s < D + T ? -Math.sin((s - D) * 16) * Math.exp((D - s) * 4) * (1 - (s - D) / T) : 0);
const ringing = (c: TextClip) => (c.keep.spring ? Math.min(0.6, c.dur - transDur(c)) : 0);
// The letters of a (the old text) and b (the new one) while one turns into the other, s seconds after b started. p: how far along, eased.
// ponytail: a kept letter takes the new text's font at once. Fade between two glyphs if texts with different fonts ever need it.
function handOver(ctx: Ctx, a: TextClip, b: TextClip, W: number, H: number, u: number, beat: (time: number) => number) {
  const D = transDur(b), ready = [prepText(ctx, a, W, u, true), prepText(ctx, b, W, u, true)] as const, still = () => ({});
  const look = (c: TextClip, m: Prepared, s: number) => {
    const t = b.start + s - c.start, p = place(c, t, W, H, u, { into: still, out: still, tail: 0, beat: q => beat(c.start + q) }), em = c.size * u, l = linear(p.r, { sx: p.sx * c.sx, sy: p.sy * c.sy, skew: p.skew + c.skew }, p.s), un = undoLinear(l);
    const word = (n: Unit) => { const w = c.words[n.i]; return { w, l: linear(w.r ?? 0, w), at: [n.cx + (w.x ?? 0) * u, n.cy + (w.y ?? 0) * u], pin: [n.cx + (w.px ?? 0) * em * n.k, n.cy + (w.py ?? 0) * em * n.k] }; };
    return {
      units: textUnits(c, m, t), lens: lensOf(c, m, p, u),
      out: (n: Unit) => { const q = word(n), [x, y] = q.l(n.x - q.pin[0], n.y - q.pin[1]), [X, Y] = l(x + q.at[0] - c.px * em, y + q.at[1] - c.py * em); return [p.x + X, p.y + Y]; }, // to the canvas
      back: (n: Unit, X: number, Y: number) => { const q = word(n), [x, y] = un(X - p.x, Y - p.y), [dx, dy] = undoLinear(q.l)(x + c.px * em - q.at[0], y + c.py * em - q.at[1]); return [dx + q.pin[0], dy + q.pin[1]]; },
      size: (n: Unit) => { const w = c.words[n.i], k = m.px * n.k * p.s; return [k * p.sx * c.sx * (w.sx ?? 1), k * p.sy * c.sy * (w.sy ?? 1)]; },
      turn: (n: Unit) => p.r + (c.words[n.i].r ?? 0) + n.r * 180 / Math.PI,
    };
  };
  const first = [look(a, ready[0], 0), look(b, ready[1], 0)].map(q => q.units.map(n => { const [x, y] = q.out(n); return { i: n.i, s: n.s, x, y }; })), morphs = b.trans.type === 'smooth', turned = morphs ? partners(first[0], first[1], 4 * ready[1].px) : [], kept = morphs ? new Map<number, number>() : keptLetters(first[0], first[1]), gone = new Set(kept.values()); // matched once, at the cut, so a moving text does not change partners
  const shapes = new Map<string, Path2D>(); // to the nearest hundredth, as motion blur asks for almost the same one many times
  const travel = (s: number) => EASES[b.keep.ease][1](clamp(s / D));
  return {
    travel,
    lens: (s: number) => { const A = look(a, ready[0], s).lens, B = look(b, ready[1], s).lens, q = clamp(travel(s)); return A.map((v, i) => lerp(v, B[i], q)); }, // both texts share one lens on the way
    old: (s: number) => {
      if (morphs) return []; // the new text draws them all
      const m = b.keep.out, rest = look(a, ready[0], s).units.filter((_, j) => !gone.has(j)), dur = Math.max(0.001, Math.min(m.dur, D)), gap = Math.min(m.gap ?? 0, (D - dur) / Math.max(1, rest.length - 1)); // all gone when the transition ends
      return rest.map((n, j) => ({ ...n, an: mix(n.an, m.type === 'none' ? { a: s < D / 2 ? 1 : 0 } : motionPose(m, 1 - clamp((s - j * gap) / dur), 0.12)) }));
    },
    new: (s: number) => {
      const A = look(a, ready[0], s), B = look(b, ready[1], s), p = travel(s), m = b.keep.in; let fresh = 0;
      const onWay = (n: Unit, o: Unit): Unit => {
        const [x, y] = B.back(n, ...(A.out(o) as [number, number])), [aw, ah] = A.size(o), [bw, bh] = B.size(n), turn = ((A.turn(o) - B.turn(n)) % 360 + 540) % 360 - 180;
        return { ...n, x: lerp(x, n.x, p), y: lerp(y, n.y, p), r: n.r + turn * (1 - p) * Math.PI / 180, color: blend(o.color, n.color, p), an: mix(n.an, { sx: lerp(aw / (bw || 1), 1, p), sy: lerp(ah / (bh || 1), 1, p) }) };
      };
      if (morphs) return s >= D || !A.units.length ? B.units : turned.map(([i, j]) => {
        const o = A.units[i], n = B.units[j], q = onWay(n, o), glyph = (c: TextClip, m: Prepared, s: string) => ({ s, font: (px: number) => fontOf(c, px), spacing: c.spacing * u / m.px });
        if (/\p{Extended_Pictographic}/u.test(o.s + n.s)) return o.s === n.s ? q : { ...q, s: p < 0.5 ? o.s : n.s, an: mix(q.an, { s: Math.abs(1 - 2 * p) }) }; // emoji have no outline: one shrinks away, the other grows
        const at = Math.round(p * 100) / 100, id = `${o.s} ${n.s} ${at}`; let path = shapes.get(id);
        if (!path) shapes.set(id, (path = between(glyph(a, ready[0], o.s), glyph(b, ready[1], n.s), at, ready[1].px)));
        return { ...q, path };
      });
      return B.units.map((n, j) => {
        const o = A.units[kept.get(j) ?? -1];
        if (!o) return { ...n, an: mix(n.an, m.type === 'none' ? { a: s < D / 2 ? 0 : 1 } : motionPose(m, clamp((s - fresh++ * (m.gap ?? 0)) / Math.max(0.001, m.dur)), 0.12)) };
        if (s >= D) return n;
        return onWay(n, o);
      });
    },
  };
}

// Size of the background box: it grows with the line as words arrive.
function boxSize(c: TextClip, m: Prepared, t: number) {
  if (c.reveal === 'all' || c.reveal === 'karaoke') return m.full;
  const shown = c.words.filter(w => t >= w.t).length;
  if (!shown) return null;
  if (c.reveal === 'single') return { w: m.widths[shown - 1], h: m.px * c.leading * (c.words[shown - 1].size ?? 1) };
  if (!m.steps.length) return m.full;
  let { w, h } = m.steps[0];
  for (let j = 1; j < shown; j++) { const p = out3(clamp((t - c.words[j].t) / Math.max(0.001, c.unit.dur))); w += (m.steps[j].w - m.steps[j - 1].w) * p; h += (m.steps[j].h - m.steps[j - 1].h) * p; }
  return { w, h };
}

/* ---------- images ---------- */

interface Baked { img: OffscreenCanvas | HTMLCanvasElement; pic?: OffscreenCanvas; w: number; h: number; pad: number }
const baked = new Map<string, Baked>(), live = new WeakMap<object, { key: string; b: Baked }>(); // live: pictures that change on every frame, one entry per decoder canvas or image
const canvas = (w: number, h: number) => new OffscreenCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));

function frameAt(asset: ImageAsset, t: number): [CanvasImageSource, number] {
  if (!asset.frames) return [asset.img, 0];
  const at = t % asset.loop, i = asset.frames.findIndex(f => at < f.end);
  return [asset.frames[Math.max(0, i)].img, i];
}

// How strong each effect is right now. moving: different on every frame, so not worth keeping.
interface Strengths { v: Amounts; any: boolean; moving: boolean }
function strengths(c: VisualClip, t: number, beat: number, extra?: Pose['fx']): Strengths {
  const k = c.fxMove === 'beat' ? beat : c.fxMove === 'up' ? clamp(t / c.dur) : c.fxMove === 'down' ? 1 - clamp(t / c.dur) : 1, v = { ...NO_EFFECTS };
  let any = false, moving = !!extra;
  for (const n of EFFECT_NAMES) {
    v[n] = clamp((c.effects[n] || 0) * k + (extra?.[n] ?? 0), n === 'warm' ? -100 : 0, 100);
    if (v[n]) { any = true; moving ||= c.fxMove !== 'steady' || !!EFFECTS[n][2]; }
  }
  return { v, any, moving };
}
// Effects on what p holds. base: the size blurs are measured against. solid: a picture to its edges, which a blur must not soften.
function applyEffects(p: OffscreenCanvasRenderingContext2D, c: TextClip | ImageClip, v: Amounts, time: number, base: number, pad: number, solid: boolean, lens?: number[]) {
  const key = c.type === 'image' ? c.key : undefined;
  if (needsShader(v, key)) shadePixels(p, v, c.tone, key, time, pad, lens);
  if (v.blur) {
    const r = v.blur / 100 * 0.05 * base, g = solid ? r * 2.5 : 0;
    p.save(); p.filter = `blur(${r}px)`; p.globalCompositeOperation = 'copy'; p.drawImage(p.canvas, -g, -g, p.canvas.width + g * 2, p.canvas.height + g * 2); p.restore();
  }
}
function applyGlow(p: OffscreenCanvasRenderingContext2D, amount: number, base: number) {
  if (!amount) return;
  p.save(); p.filter = `blur(${amount / 100 * 0.05 * base}px) brightness(130%)`; p.globalCompositeOperation = 'screen'; p.globalAlpha = Math.min(1, amount / 60); p.drawImage(p.canvas, 0, 0); p.restore();
}

// Shapes in a square one unit wide, centred on 0, 0.
export const MASKS: Record<MaskName, [name: string, draw: (g: Ctx) => void]> = {
  none: ['None', () => {}],
  circle: ['Circle', g => g.arc(0, 0, 0.5, 0, 7)],
  box: ['Rectangle', g => g.roundRect(-0.5, -0.5, 1, 1, 0.04)],
  heart: ['Heart', g => { g.moveTo(0, 0.46); g.bezierCurveTo(-0.85, -0.1, -0.42, -0.72, 0, -0.27); g.bezierCurveTo(0.42, -0.72, 0.85, -0.1, 0, 0.46); }],
  star: ['Star', g => { for (let i = 0; i < 10; i++) { const r = i % 2 ? 0.21 : 0.5, f = i * Math.PI / 5; g.lineTo(Math.sin(f) * r, -Math.cos(f) * r); } }],
  strip: ['Strip', g => g.rect(-9, -0.25, 18, 0.5)],
  half: ['Half', g => g.rect(-9, 0, 18, 9)],
};
function applyMask(p: Ctx, { type, size, x, y, turn, soft, flip }: ImageClip['mask'], w: number, h: number, pad: number) {
  if (type === 'none') return;
  const k = Math.min(w, h) * size / 100;
  p.save(); p.globalCompositeOperation = flip ? 'destination-out' : 'destination-in';
  if (soft) p.filter = `blur(${soft / 100 * 0.12 * Math.min(w, h)}px)`;
  p.translate(pad + w * (0.5 + x / 100), pad + h * (0.5 + y / 100)); p.rotate(turn * Math.PI / 180); p.scale(k, k);
  p.beginPath(); MASKS[type][1](p); p.closePath(); p.fillStyle = '#000'; p.fill(); p.restore();
}

// Crop, rounding, colour filters, effects, mask and the die-cut outline, cached until one of them changes.
type Frame = ReturnType<Frames['get']>;
function bake(asset: ImageAsset | undefined, c: ImageClip, t: number, frame: Frame, { v, any, moving }: Strengths, time: number): Baked | null {
  if (!asset && !frame) return null; // missing, or still decoding
  const [img, fi] = frame ? [frame.canvas, frame.timestamp] : frameAt(asset!, t);
  const { w: iw, h: ih } = frame ? { w: frame.canvas.width, h: frame.canvas.height } : asset!;
  const key = JSON.stringify([asset?.id, fi, c.crop, c.radius, c.fx, c.border, c.border.w && c.size, Object.values(v), any && c.tone, c.key, c.mask, moving ? time : v.grain && Math.floor(time * 12) % 6]);
  const own = frame?.canvas ?? (moving ? asset : undefined), last = own && live.get(own), hit = last?.key === key ? last.b : baked.get(key); // own: what its reusable canvases are kept under
  if (hit) return hit;
  if (frame && !any && c.mask.type === 'none' && !c.border.w && !c.radius && !Object.values(c.crop).some(Boolean) && Object.values(c.fx).join() === '100,100,100,0,0,0' && !c.key.on) return { img: frame.canvas, w: iw, h: ih, pad: 0 };
  const sx = iw * c.crop.l / 100, sy = ih * c.crop.t / 100;
  const sw = Math.max(1, iw * (100 - c.crop.l - c.crop.r) / 100), sh = Math.max(1, ih * (100 - c.crop.t - c.crop.b) / 100);
  const k = Math.min(1, (frame ? 3840 : 1600) / Math.max(sw, sh)), w = sw * k, h = sh * k, side = Math.max(w, h);
  const bw = c.border.w / c.size * side, pad = Math.ceil(bw + v.glow / 100 * 0.1 * side) + 2;
  // pictures that change on every frame reuse their canvases; setting the size clears them
  const sheet = (old?: OffscreenCanvas) => { const n = old ?? canvas(1, 1); n.width = Math.round(w + pad * 2); n.height = Math.round(h + pad * 2); return n; };
  const pic = sheet(last?.b.pic), p = pic.getContext('2d')!;
  p.save(); p.beginPath(); p.roundRect(pad, pad, w, h, c.radius / 100 * Math.min(w, h)); p.clip();
  const f = c.fx;
  p.filter = `brightness(${f.brightness}%) contrast(${f.contrast}%) saturate(${f.saturate}%) hue-rotate(${f.hue}deg) grayscale(${f.grayscale}%) sepia(${f.sepia}%)`;
  p.drawImage(img, sx, sy, sw, sh, pad, pad, w, h);
  p.filter = 'none';
  applyEffects(p, c, v, time, side, pad, true);
  p.restore(); // glow spreads past the edge of the picture, everything else stays inside it
  applyMask(p, c.mask, w, h, pad);
  applyGlow(p, v.glow, side);
  let out = pic;
  if (bw > 0) {
    out = sheet(last && last.b.img !== last.b.pic ? last.b.img as OffscreenCanvas : undefined);
    const o = out.getContext('2d')!;
    for (let i = 0; i < 40; i++) o.drawImage(pic, Math.cos(i * Math.PI / 20) * bw, Math.sin(i * Math.PI / 20) * bw);
    o.globalCompositeOperation = 'source-in';
    o.fillStyle = c.border.color; o.fillRect(0, 0, out.width, out.height);
    o.globalCompositeOperation = 'source-over';
    o.drawImage(pic, 0, 0);
  }
  const b: Baked = { img: out, w, h, pad };
  if (own) { live.set(own, { key, b: { ...b, pic } }); return b; }
  baked.set(key, b);
  if (baked.size > 150) baked.delete(baked.keys().next().value!);
  return b;
}

const imageSize = (asset: { w: number; h: number }, c: Pick<ImageClip, 'crop' | 'size'>) => {
  const w = asset.w * Math.max(1, 100 - c.crop.l - c.crop.r), h = asset.h * Math.max(1, 100 - c.crop.t - c.crop.b), k = c.size / Math.max(w, h);
  return [w * k, h * k];
};
// Clip size that makes a picture cover the whole frame, or fit inside it.
export function frameSize(asset: { w: number; h: number }, crop: ImageClip['crop'], p: Pick<Project, 'w' | 'h'>, mode: 'fill' | 'fit') {
  const u = Math.min(p.w, p.h) / 1080, [w, h] = imageSize(asset, { crop, size: 1 });
  return Math.ceil((mode === 'fill' ? Math.max : Math.min)(p.w / u / w, p.h / u / h));
}

// Change a crop without moving what stays visible: the size and position settings make up for the new shape and centre.
// ponytail: with keyframes on size or rotation the picture only stays put at local time t
export function recrop(c: ImageClip, pic: { w: number; h: number }, p: Pick<Project, 'w' | 'h'>, crop: ImageClip['crop'], t: number) {
  const long = (k: ImageClip['crop']) => Math.max(pic.w * (100 - k.l - k.r), pic.h * (100 - k.t - k.b)) / 100, u = Math.min(p.w, p.h) / 1080;
  const old = c.crop, scale = valueAt(c, 'size', t) / long(old) * u, grown = long(crop) / long(old), r = valueAt(c, 'rot', t) * Math.PI / 180;
  const dx = (crop.l - crop.r - old.l + old.r) / 200 * pic.w * scale * c.sx * (c.flip ? -1 : 1), dy = (crop.t - crop.b - old.t + old.b) / 200 * pic.h * scale * c.sy;
  const by = { x: (dx * Math.cos(r) - dy * Math.sin(r)) / p.w, y: (dx * Math.sin(r) + dy * Math.cos(r)) / p.h };
  for (const k of ['x', 'y'] as const) { c[k] += by[k]; c.keys[k]?.forEach(q => (q.v += by[k])); }
  c.size *= grown; c.keys.size?.forEach(q => (q.v *= grown));
  c.crop = crop;
}
// The crop after dragging a handle (n, s, e, w or two of them, 'move', or '' to only apply the shape) by dx, dy.
// All in percent of the picture. shape: width / height to keep, 0 for any.
export function dragCrop(c: ImageClip['crop'], handle: string, dx: number, dy: number, shape = 0): ImageClip['crop'] {
  const MIN = 4;
  if (handle === 'move') { const x = clamp(dx, -c.l, c.r), y = clamp(dy, -c.t, c.b); return { l: c.l + x, r: c.r - x, t: c.t + y, b: c.b - y }; }
  const has = (k: string) => handle.includes(k);
  const l = has('w') ? clamp(c.l + dx, 0, 100 - c.r - MIN) : c.l, r = has('e') ? clamp(c.r - dx, 0, 100 - c.l - MIN) : c.r, t = has('n') ? clamp(c.t + dy, 0, 100 - c.b - MIN) : c.t, b = has('s') ? clamp(c.b - dy, 0, 100 - c.t - MIN) : c.b;
  if (!shape) return { l, r, t, b };
  // the side opposite the handle stays; with no handle on an axis, its middle does
  const cx = (100 + l - r) / 2, cy = (100 + t - b) / 2, roomX = has('w') ? 100 - r : has('e') ? 100 - l : 2 * Math.min(cx, 100 - cx), roomY = has('n') ? 100 - b : has('s') ? 100 - t : 2 * Math.min(cy, 100 - cy);
  const w0 = 100 - l - r, h0 = 100 - t - b, want = has('e') || has('w') ? (has('n') || has('s') ? Math.max(w0, h0 * shape) : w0) : handle ? h0 * shape : Math.max(w0, h0 * shape);
  const w = Math.min(want, roomX, roomY * shape), h = w / shape, left = has('w') ? 100 - r - w : has('e') ? l : cx - w / 2, top = has('n') ? 100 - b - h : has('s') ? t : cy - h / 2;
  return { l: left, r: 100 - left - w, t: top, b: 100 - top - h };
}

// A box after dragging one of its handles (n, s, e, w or two of them) by dx, dy. kx, ky: how much wider and higher it became.
// keep: in proportion. middle: around its middle, otherwise the opposite side stays where it is.
// lines: places on x and y that an edge jumps to from `near` away. Only for boxes that are not turned.
export function resizeBox(b: { x: number; y: number; w: number; h: number; r: number }, handle: string, dx: number, dy: number, o: { keep: boolean; middle: boolean; min: number; lines?: [number[], number[]]; near?: number }) {
  const side = [handle.includes('e') ? 1 : handle.includes('w') ? -1 : 0, handle.includes('s') ? 1 : handle.includes('n') ? -1 : 0], size = [b.w, b.h], at = [b.x, b.y];
  const r = b.r * Math.PI / 180, cos = Math.cos(r), sin = Math.sin(r), by = [dx * cos + dy * sin, dy * cos - dx * sin], reach = o.middle ? 0.5 : 1; // reach: from the point that stays to the edge that moves
  let k = [0, 1].map(i => 1 + side[i] * by[i] / (reach * size[i]));
  if (o.keep) k.fill(side[0] && side[1] ? (k[0] * b.w ** 2 + k[1] * b.h ** 2) / (b.w ** 2 + b.h ** 2) : side[0] ? k[0] : k[1]);
  const snap: (number | null)[] = [null, null];
  if (o.lines && !(b.r % 360)) {
    const hits = [0, 1].flatMap(i => (side[i] ? o.lines![i].map(line => {
      const from = at[i] - side[i] * size[i] * (reach - 0.5), to = (line - from) / (side[i] * reach * size[i]);
      return { i, line, to, off: Math.abs(to - k[i]) * reach * size[i] };
    }) : [])).filter(q => q.off < (o.near ?? 0) && q.to >= o.min).sort((p, q) => p.off - q.off);
    for (const q of hits) if (o.keep ? snap.every(v => v === null) : snap[q.i] === null) { snap[q.i] = q.line; if (o.keep) k.fill(q.to); else k[q.i] = q.to; }
  }
  k = k.map(v => Math.max(v, o.min));
  const [mx, my] = [0, 1].map(i => (o.middle ? 0 : side[i] * size[i] * (k[i] - 1) / 2));
  return { x: b.x + mx * cos - my * sin, y: b.y + mx * sin + my * cos, kx: k[0], ky: k[1], snap };
}

// Place in a video file to show at project time t. Aims a little way into the output frame, so rounding never picks
// a neighbouring source frame. Not halfway: that is exactly where a 60 fps source changes frame in a 30 fps reel.
// tail: time it stays on screen after its end, under a transition.
export const sourceTime = (c: Clip, t: number, fps: number, tail = 0) => c.offset + span(c, clamp(t - c.start + 0.3 / fps, 0, c.dur + tail - 1e-3));

/* ---------- frame ---------- */

// Pictures and text that can be on screen. A transparent project shows only its text.
export const isShown = (p: Project, c: Clip): c is TextClip | ImageClip => !c.off && (c.type === 'text' || (c.type === 'image' && !p.bg?.none));

// The clip that takes over from each clip through a transition, by the id of the one leaving.
export function leaving(p: Project) {
  const next = new Map<string, TextClip | ImageClip>(), pics = p.clips.filter(c => isShown(p, c));
  for (const c of pics) {
    const o = c.trans.type !== 'none' && pics.find(o => o.track === c.track && o !== c && Math.abs(o.start + o.dur - c.start) < 2e-3);
    if (o) next.set(o.id, c);
  }
  return next;
}
const transDur = (c: VisualClip) => Math.max(0.001, Math.min(c.trans.dur, c.dur));
export const tailOf = (next?: VisualClip) => (next ? transDur(next) : 0);

// What moves a clip besides its own settings: transitions on either side, and the song's beat at a time in the clip.
interface Drive { into?: (t: number) => Pose; out?: (t: number) => Pose; tail: number; beat: (t: number) => number; widest?: () => { w: number; h: number }; solid?: boolean;
  came?: TextClip; goes?: TextClip } // the texts it takes letters from and hands them on to

function place(c: VisualClip, t: number, W: number, H: number, u: number, d: Drive) {
  const i = d.into?.(t) ?? motionPose(c.in, clamp(t / Math.max(0.001, c.in.dur)), 1);
  const o = d.out?.(t) ?? motionPose(c.out, clamp((c.dur - t) / Math.max(0.001, c.out.dur)), 1);
  const q = mix(i, o, 'words' in c && c.loop.type === 'wave' ? {} : LOOPS[c.loop.type][1](t * c.loop.speed, c.loop.amount, d.beat(t)));
  const x = valueAt(c, 'x', t) * W, y = valueAt(c, 'y', t) * H, size = valueAt(c, 'size', t) / c.size, rot = valueAt(c, 'rot', t);
  return { ...q, x: x + q.x * u, y: y + q.y * u, s: q.s * size, r: rot + q.r, a: valueAt(c, 'opacity', t) * q.a, rest: { x, y, s: size, r: rot } };
}

const scratch: Record<string, OffscreenCanvasRenderingContext2D> = {};
let tier = ''; // layers for drawing at a higher resolution are kept apart, or both would be made anew on every frame
function layer(name: string, W: number, H: number) {
  name += tier;
  let c = scratch[name];
  if (!c || c.canvas.width !== W || c.canvas.height !== H) c = scratch[name] = canvas(W, H).getContext('2d', name.startsWith('sum') ? { colorType: 'float16' } as CanvasRenderingContext2DSettings : {})!; // float: averaging many samples in 8 bits shifts colours
  c.reset();
  return c;
}

const shade = (g: Ctx, px: number, from: string, to: string) => { const f = g.createLinearGradient(0, -px * 0.4, 0, px * 0.4); f.addColorStop(0, from); f.addColorStop(1, to); return f; };

const BLUR_STEPS = 15; // 255 divides by 15 exactly, so white stays white even where float canvases are unsupported

// The picture again, covering the frame and blurred. Shrinking it first does most of the blurring for free.
function backdrop(img: CanvasImageSource, w: number, h: number, W: number, H: number) {
  const g = layer('back', Math.round(W / 8), Math.round(H / 8)), { width: bw, height: bh } = g.canvas, k = Math.max(bw / w, bh / h) * 1.15;
  g.filter = `blur(${Math.min(bw, bh) / 28}px) brightness(65%)`;
  g.drawImage(img, (bw - w * k) / 2, (bh - h * k) / 2, w * k, h * k);
  return g.canvas;
}

// The circle a text fills: its middle and radius on the canvas. The fisheye on a text works inside it.
function lensOf(c: TextClip, m: Prepared, p: ReturnType<typeof place>, u: number) {
  const em = c.size * u, pad = c.box.a > 0 ? c.box.pad * u : 0, l = linear(p.r, { sx: p.sx * c.sx, sy: p.sy * c.sy, skew: p.skew + c.skew }, p.s), [x, y] = l(-c.px * em, -c.py * em);
  return [p.x + x, p.y + y, Math.max(1, Math.hypot((m.full.w / 2 + pad) * p.sx * c.sx, (m.full.h / 2 + pad / 2) * p.sy * c.sy) * p.s * 1.04)];
}

let snapshots = 0;
function drawClip(ctx: Ctx, c: TextClip | ImageClip, time: number, W: number, H: number, drive: Drive, asset?: Asset, frames?: Frames) {
  const u = Math.min(W, H) / 1080, local = time - c.start, fine = Math.min(2, 4096 / Math.max(W, H));
  if (c.type === 'text' && c.effects.bulge && !tier && fine > 1.1) { // the fisheye magnifies, so draw larger first and keep the letters sharp
    tier = ' fine';
    try {
      const big = layer('big', Math.round(W * fine), Math.round(H * fine)), widest = drive.widest;
      drawClip(big, { ...c, blend: 'source-over' }, time, big.canvas.width, big.canvas.height, { ...drive, widest: widest && (() => { const b = widest(); return { w: b.w * fine, h: b.h * fine }; }) });
      ctx.save(); ctx.globalCompositeOperation = c.blend; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(big.canvas, 0, 0, W, H); ctx.restore();
    } finally { tier = ''; }
    return;
  }
  const { came } = drive, goes = local >= c.dur ? drive.goes : undefined, busy = c.type === 'text' && came && local < (c.trans.type === 'smooth' ? transDur(c) + ringing(c) : Math.max(transDur(c), c.keep.in.dur + (c.keep.in.gap ?? 0) * graphemes(clipText(c)).length)); // letters still on their way
  const hand = c.type !== 'text' ? null : goes ? handOver(ctx, c, goes, W, H, u, t => drive.beat(t - c.start)) : busy ? handOver(ctx, came, c, W, H, u, t => drive.beat(t - c.start)) : null;
  const text = c.type === 'text' ? prepText(ctx, c, W, u, !!came || !!goes) : null;
  const state = (t: number) => ({ p: place(c, t, W, H, u, drive), units: c.type !== 'text' ? [] : !hand ? textUnits(c, text!, t) : goes ? hand.old(t - c.dur) : hand.new(t) });
  const fx = strengths(c, local, drive.beat(local), mix(drive.into?.(local) ?? motionPose(c.in, clamp(local / Math.max(0.001, c.in.dur)), 1), drive.out?.(local) ?? motionPose(c.out, clamp((c.dur - local) / Math.max(0.001, c.out.dur)), 1)).fx);
  let frame: Frame;
  if (c.type === 'image' && c.below) { const g = layer('below', W, H); g.drawImage(ctx.canvas, 0, 0); frame = { canvas: g.canvas, timestamp: ++snapshots }; }
  else if (asset?.type === 'video') frame = frames?.get(c.id);
  const still = asset?.type === 'image' ? asset : undefined;
  const back = c.type === 'image' && c.backdrop && (frame ? backdrop(frame.canvas, frame.canvas.width, frame.canvas.height, W, H) : still && backdrop(frameAt(still, local * c.speed + c.offset)[0], still.w, still.h, W, H));
  const melts = c.type === 'text' && !goes && hand && c.trans.type === 'smooth';
  const paint = (g: Ctx, t: number, st: ReturnType<typeof state>, part = melts ? 'ink' : 'all') => {
    const { p, units } = st, b = c.type === 'image' ? bake(still, c, t * c.speed + c.offset, frame, fx, time) : null, k = c.size * u / Math.max(b?.w ?? 1, b?.h ?? 1);
    const [bw, bh] = c.type === 'text' ? [text!.full.w + text!.px * 0.5, text!.full.h + text!.px * 0.3] : b ? [b.w * k, b.h * k] : [0, 0]; // room for swashes around text
    const own = shapeOf(c), em = c.size * u, turn = (deg: number, s: number, sx: number, sy: number, skew: number) => { g.rotate(deg * Math.PI / 180); g.transform(s * sx, 0, Math.tan(skew * Math.PI / 180) * s, s * sy, 0, 0); };
    g.save();
    if (p.sweep < 1) { g.beginPath(); g.rect(0, 0, W * p.sweep, H); g.clip(); }
    if (p.iris < 1) { g.beginPath(); g.arc(W / 2, H / 2, p.iris * Math.hypot(W, H) / 2, 0, 7); g.clip(); }
    if (back) g.drawImage(back, p.x - valueAt(c, 'x', t) * W, p.y - valueAt(c, 'y', t) * H, W, H); // moves with a transition, not with the clip's own position
    if (p.cut || p.wipe < 1) {
      g.translate(p.rest.x, p.rest.y); turn(p.rest.r, p.rest.s, own.sx, own.sy, own.skew); g.translate(-own.px * em, -own.py * em);
      g.beginPath(); g.rect(-bw / 2, -bh / 2, bw * p.wipe, bh); g.clip(); g.resetTransform();
    }
    g.translate(p.x, p.y); turn(p.r, p.s, p.sx * own.sx, p.sy * own.sy, p.skew + own.skew); g.translate(-own.px * em, p.h * bh - own.py * em);
    if (c.type === 'text') {
      g.font = fontOf(c, text!.px); g.letterSpacing = `${c.spacing * u}px`;
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
      let box = c.box.a > 0 ? drive.widest?.() ?? boxSize(c, text!, t) : null, see = 1;
      if (box && goes) { if (goes.box.a > 0) box = null; else see = 1 - clamp(hand!.travel(t - c.dur)); } // the box goes over to the new text with the letters
      else if (box && came && hand && t < transDur(c)) { const q = hand.travel(t); if (came.box.a > 0 && !drive.widest) { const o = prepText(g, came, W, u).full; box = { w: lerp(o.w, box.w, q), h: lerp(o.h, box.h, q) }; g.font = fontOf(c, text!.px); g.letterSpacing = `${c.spacing * u}px`; } else if (!(came.box.a > 0)) see = clamp(q); }
      if (box && part !== 'ink') {
        const pad = c.box.pad * u, w = box.w + pad * 2, h = box.h + pad;
        g.globalAlpha = c.box.a * see; g.fillStyle = c.box.color;
        g.beginPath(); g.roundRect(-w / 2, -h / 2, w, h, Math.min(c.box.radius * u, h / 2)); g.fill();
      }
      for (const pass of c.border.w ? ['stroke', 'fill'] : ['fill']) for (const n of part === 'box' ? [] : units) {
        g.save();
        const w = c.words[n.i];
        if (reshaped(w)) { g.translate(n.cx + (w.x ?? 0) * u, n.cy + (w.y ?? 0) * u); turn(w.r ?? 0, 1, w.sx ?? 1, w.sy ?? 1, w.skew ?? 0); g.translate(-n.cx - (w.px ?? 0) * em * n.k, -n.cy - (w.py ?? 0) * em * n.k); }
        const q = n.an, s = q.s * n.k, tall = text!.px * n.k * 1.25;
        g.translate(n.x, n.y); g.rotate(n.r);
        if (q.cut || q.wipe < 1) { const wide = q.cut ? W : n.w + tall * 0.4; g.beginPath(); g.rect(-wide / 2, -tall / 2, wide * q.wipe, tall); g.clip(); }
        g.translate(q.x * u, q.y * u + q.h * tall); g.rotate(q.r * Math.PI / 180); g.transform(s * q.sx, 0, Math.tan(q.skew * Math.PI / 180) * s, s * q.sy, 0, 0);
        g.globalAlpha = clamp(q.a);
        if (q.b > 0.3) g.filter = `blur(${q.b * u}px)`;
        if (pass === 'stroke') { g.strokeStyle = c.border.color; g.lineWidth = c.border.w * 2 * u / n.k; n.path ? g.stroke(n.path) : g.strokeText(n.s, 0, 0); }
        else { g.fillStyle = c.gradient ? shade(g, text!.px, n.color, c.color2) : n.color; n.path ? g.fill(n.path) : g.fillText(n.s, 0, 0); }
        g.restore();
      }
    } else if (b) {
      if (c.flip) g.scale(-1, 1);
      g.drawImage(b.img, -(b.w / 2 + b.pad) * k, -(b.h / 2 + b.pad) * k, b.img.width * k, b.img.height * k);
    }
    g.restore();
  };

  // Motion blur: average the frame over the time a camera shutter would stay open.
  const a = state(local), shut = Math.min(c.dur + drive.tail - 1e-4, local + c.mblur / 40), z = c.mblur ? state(shut) : a;
  const moved = Math.hypot(a.p.x - z.p.x, a.p.y - z.p.y) > 1 || Math.abs(a.p.s - z.p.s) * c.size * u > 2 || Math.abs(a.p.r - z.p.r) > 0.4
    || a.units.some((n, i) => { const m = z.units[i]; return m && m.s === n.s && Math.hypot(n.x + n.an.x * u - m.x - m.an.x * u, n.y + n.an.y * u - m.y - m.an.y * u) > 1; });
  let src = layer('one', W, H);
  if (!moved) paint(src, local, a);
  else {
    const acc = layer('sum', W, H);
    acc.globalCompositeOperation = 'lighter'; acc.globalAlpha = 1 / BLUR_STEPS;
    for (let i = 0; i < BLUR_STEPS; i++) {
      const t = lerp(local, shut, i / (BLUR_STEPS - 1));
      if (i) src = layer('one', W, H);
      paint(src, t, state(t));
      if (!i && drive.solid) ctx.drawImage(src.canvas, 0, 0); // sharp underneath, or the background shows through where two blurred edges meet
      acc.drawImage(src.canvas, 0, 0);
    }
    src = acc;
  }
  if (melts) { // a morph is softest and most bent halfway. All letters at once, as blurring each one is slow and leaves dark spots where they overlap
    const D = transDur(c), bend = swing(local, D, ringing(c)), spring = c.keep.spring / 100, soft = local < D ? bend * c.keep.blur * u : 0, wave = bend * c.keep.warp * (local < D ? 1 : spring), ink = layer('ink', W, H), g = layer('morph', W, H);
    ink.drawImage(src.canvas, 0, 0);
    if (Math.abs(wave) > 0.1) shadePixels(ink, { ...NO_EFFECTS, wave }, c.tone, undefined, time, 0);
    paint(g, local, a, 'box'); // stays sharp
    if (soft > 0.1) g.filter = `blur(${soft}px)`;
    const [x, y] = lensOf(c, text!, a.p, u), pull = bend * spring * 0.1; // wider and flatter, then narrower and taller
    g.translate(x, y); g.scale(1 + pull, 1 - pull); g.drawImage(ink.canvas, -x, -y); src = g;
  }
  if (c.type === 'text' && fx.any) { // pictures get theirs in bake()
    const g = layer('fx', W, H); g.drawImage(src.canvas, 0, 0);
    applyEffects(g, c, fx.v, time, Math.max(W, H), 0, false, hand ? hand.lens(goes ? local - c.dur : local) : lensOf(c, text!, a.p, u)); applyGlow(g, fx.v.glow, Math.max(W, H)); src = g;
  }

  ctx.save();
  ctx.globalAlpha = clamp(a.p.a);
  ctx.globalCompositeOperation = c.blend;
  if (a.p.b > 0.3) ctx.filter = `blur(${a.p.b * u}px)`;
  const s = c.shadow;
  if (s.a > 0) {
    ctx.shadowColor = s.color + Math.round(clamp(s.a) * 255).toString(16).padStart(2, '0');
    ctx.shadowBlur = s.blur * u; ctx.shadowOffsetX = s.x * u; ctx.shadowOffsetY = s.y * u;
  }
  // a blurred frame fades out at its edges, so a blur transition draws it larger and keeps them out of view
  const grow = ((drive.into?.(local).b ?? 0) + (drive.out?.(local).b ?? 0)) * u * 2.5;
  ctx.drawImage(src.canvas, -grow, -grow, W + grow * 2, H + grow * 2);
  ctx.restore();
}

export const isActive = (c: Clip, t: number) => t >= c.start && t < c.start + c.dur;

// Visible clips at time t, bottom layer first. tracks[0] is the top layer. A clip leaving through a transition is still there.
export const stack = (p: Project, t: number, next = leaving(p)) => p.tracks.filter(k => k.kind === 'visual' && !k.muted).reverse()
  .flatMap(k => p.clips.filter((c): c is TextClip | ImageClip => isShown(p, c) && c.track === k.id && t >= c.start && t < c.start + c.dur + tailOf(next.get(c.id))).sort((a, b) => a.start - b.start));

export function render(ctx: Ctx, p: Project, t: number, assets: Assets, frames?: Frames) {
  const { width: W, height: H } = ctx.canvas, { c1, c2, angle } = p.bg;
  const r = (angle - 90) * Math.PI / 180, L = (Math.abs(W * Math.cos(r)) + Math.abs(H * Math.sin(r))) / 2;
  const g = ctx.createLinearGradient(W / 2 - Math.cos(r) * L, H / 2 - Math.sin(r) * L, W / 2 + Math.cos(r) * L, H / 2 + Math.sin(r) * L);
  g.addColorStop(0, c1); g.addColorStop(1, c2);
  if (p.bg.none) ctx.clearRect(0, 0, W, H); else { ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); }
  const next = leaving(p), beat = beatPulse(p, assets), u = Math.min(W, H) / 1080;
  const pose = (c: VisualClip, q: number) => TRANS[c.trans.type][1](clamp(q / transDur(c)), W / u, H / u);
  const list = stack(p, t, next);
  list.forEach((c, i) => { if (list[i + 1] && next.get(c.id) === list[i + 1] && keeps(c, list[i + 1]) && list[i + 1].trans.type === 'letters') [list[i], list[i + 1]] = [list[i + 1], c]; }); // letters that leave go over the new text's box
  for (const c of list) {
    const n = next.get(c.id), came = c.type === 'text' ? textBefore(p, c, next) : undefined, goes = keeps(c, n) ? n as TextClip : undefined, arrives = c.trans.type !== 'none' && (!TEXT_ONLY.includes(c.trans.type) || came) ? c : null;
    // The clip leaving stays solid under one that covers the frame. Under text or a sticker it would show, so it fades.
    const b = n?.type === 'image' && !n.key.on && n.mask.type === 'none' && bounds(ctx, n, t, assets), covered = !!b && ((n as ImageClip).backdrop || (!b.r && b.w >= W - 1 && b.h >= H - 1));
    const leave = (s: number) => { if (goes) return {}; const q = pose(n!, s - c.dur)[0]; return covered || q.a !== undefined ? q : { ...q, a: 1 - smooth(clamp((s - c.dur) / transDur(n!))) }; };
    drawClip(ctx, c.type === 'text' ? asShown(p, c, next) : c, t, W, H, {
      came: came && asShown(p, came, next), goes: goes && asShown(p, goes, next),
      into: arrives ? s => pose(arrives, s)[1] : undefined, out: n && leave, tail: tailOf(n), solid: !!n && covered && c.type === 'image' && c.blend === 'source-over' && valueAt(c, 'opacity', t - c.start) === 1 && pose(n, t - c.start - c.dur)[0].a === undefined && t >= c.start + c.dur, beat: s => beat(c.start + s), widest: c.type === 'text' && c.lyric && c.box.same ? () => lyricBox(ctx, p.clips) : undefined,
    }, c.type === 'image' ? assets.get(c.asset) : undefined, frames);
    const q = arrives ? (t - c.start) / transDur(arrives) : 1, veil = arrives && VEIL[arrives.trans.type];
    if (veil && q < 1) { ctx.save(); ctx.globalCompositeOperation = 'source-atop'; /* on a transparent frame only the text flashes */ ctx.globalAlpha = 1 - Math.abs(2 * q - 1); ctx.fillStyle = veil; ctx.fillRect(0, 0, W, H); ctx.restore(); }
  }
}

// The space the largest lyric on the timeline takes up. Measured again when a lyric changes or one of their fonts arrives.
let largest = { key: '', w: 0, h: 0 };
export function lyricBox(ctx: Ctx, clips: Clip[]) {
  const { width: W, height: H } = ctx.canvas, u = Math.min(W, H) / 1080, all = clips.filter((c): c is TextClip => c.type === 'text' && c.lyric && !c.off);
  const probe = [...new Set(all.map(c => fontOf(c, 40)))].map(f => { ctx.font = f; ctx.letterSpacing = '0px'; return ctx.measureText('Hamburg').width; });
  const key = JSON.stringify([W, H, probe, all.map(c => [c.words, c.font, c.weight, c.italic, c.size, c.caps, c.spacing, c.leading, c.wrap])]);
  if (key !== largest.key) { const s = all.map(c => prepText(ctx, c, W, u).full); largest = { key, w: Math.max(0, ...s.map(b => b.w)), h: Math.max(0, ...s.map(b => b.h)) }; }
  return largest;
}
// Where each word on screen is, as boxes like bounds() gives.
export function wordBoxes(ctx: Ctx, c: TextClip, time: number) {
  const { width: W, height: H } = ctx.canvas, u = Math.min(W, H) / 1080, t = time - c.start, m = prepText(ctx, c, W, u), s = valueAt(c, 'size', t) / c.size, rot = valueAt(c, 'rot', t), out = onCanvas(c, t, W, H);
  const at = new Map<number, { l: number; r: number; t: number; b: number; cx: number; cy: number }>();
  for (const q of textUnits(c, m, t)) {
    const o = at.get(q.i) ?? { l: Infinity, r: -Infinity, t: Infinity, b: -Infinity, cx: q.cx, cy: q.cy }, h = m.px * q.k * 0.5;
    at.set(q.i, { ...o, l: Math.min(o.l, q.x - q.w / 2), r: Math.max(o.r, q.x + q.w / 2), t: Math.min(o.t, q.y - h), b: Math.max(o.b, q.y + h) });
  }
  return [...at].map(([i, o]) => {
    const q = c.words[i], em = m.px * (q.size ?? 1), full = { w: o.r - o.l, h: o.b - o.t };
    let x = (o.l + o.r) / 2, y = (o.t + o.b) / 2;
    if (reshaped(q)) { const [a, b] = linear(q.r ?? 0, q)(x - o.cx - (q.px ?? 0) * em, y - o.cy - (q.py ?? 0) * em); x = o.cx + (q.x ?? 0) * u + a; y = o.cy + (q.y ?? 0) * u + b; }
    [x, y] = out(x, y);
    return { i, x, y, pin: out(o.cx + (q.x ?? 0) * u, o.cy + (q.y ?? 0) * u), // pin: its pivot
      w: full.w * s * Math.abs((q.sx ?? 1) * c.sx), h: full.h * s * Math.abs((q.sy ?? 1) * c.sy), r: rot + (q.r ?? 0), skew: 0, full };
  });
}
// Cut a text so the picked words become a text of their own, each part starting when its first word is sung.
export function splitWords(c: TextClip, picked: number[]): TextClip[] {
  const at = c.words.flatMap((_, i) => (!i || picked.includes(i) !== picked.includes(i - 1) ? [i] : [])), n = c.words.length;
  let from = at.map((i, k) => (k ? c.words[i].t : 0));
  if (from.some((t, k) => (from[k + 1] ?? c.dur) - t < 0.1)) from = at.map(i => c.dur * i / n); // words without usable times share the line evenly
  return at.map((i, k) => {
    const b = structuredClone(c), words = b.words.slice(i, at[k + 1] ?? n), first = k ? words[0].t : 0;
    b.start = c.start + from[k]; b.dur = (from[k + 1] ?? c.dur) - from[k];
    b.words = words.map(w => ({ ...w, t: clamp(w.t - first, 0, b.dur * 0.9) }));
    delete b.words.at(-1)!.br; delete b.line;
    if (k) { b.id = uid(); if (b.link) b.link += `/${k}`; shiftKeys(b, -from[k]); }
    return b;
  });
}
// Where to cut words so no part is longer than max characters, as the first word of each part. Parts come out about equally long.
// A single word longer than that stays whole.
export function cutWords(words: Word[], max: number): number[] {
  if (!max) return [0];
  const size = words.map(w => graphemes(w.w).length), cut = (most: number) => { let n = 0; return size.flatMap((s, i) => { const fits = i && n + 1 + s <= most; n = fits ? n + 1 + s : s; return fits ? [] : [i]; }); };
  const few = cut(max); let m = 1;
  while (cut(m).length > few.length) m++;
  return cut(m);
}
// Split every lyric that is longer than max characters. Parts of a line split before are put together again first, so any limit can be tried.
// Parts that were moved, trimmed or styled on their own since then are left as they are.
export function limitLyrics(clips: Clip[], max: number, free: (c: Clip) => boolean = () => true): Clip[] {
  const look = ({ id, start, dur, words, keys, link, ...rest }: TextClip) => JSON.stringify([rest, Object.entries(keys).map(([k, v]) => [k, v.map(q => ({ ...q, t: Math.round((q.t + start) * 1000) }))])]);
  const lines: TextClip[][] = [], now = new Map<Clip, Clip[]>();
  for (const c of clips.filter((c): c is TextClip => c.type === 'text' && c.lyric && c.words.length > 0 && free(c)).sort((a, b) => a.start - b.start)) {
    const l = c.line && lines.findLast(([o]) => o.line === c.line), o = l && l.at(-1)!;
    if (o && Math.abs(o.start + o.dur - c.start) < 2e-3 && look(o) === look(c)) l.push(c); else lines.push([c]);
  }
  for (const l of lines) {
    const [a] = l, end = l.at(-1)!, whole: TextClip = { ...structuredClone(a), dur: end.start + end.dur - a.start, words: l.flatMap(c => c.words.map(w => ({ ...w, t: w.t + c.start - a.start }))) };
    const cuts = cutWords(whole.words, max);
    let n = 0; if (cuts.join() === l.map(c => (n += c.words.length) - c.words.length).join()) continue; // as it is already
    const parts = splitWords(whole, whole.words.flatMap((_, i) => (cuts.filter(k => k <= i).length % 2 ? [] : [i]))), line = a.line ?? uid();
    for (const q of parts) if (parts.length > 1) q.line = line; else delete q.line;
    l.forEach((c, i) => now.set(c, i ? [] : parts));
  }
  return clips.flatMap(c => now.get(c) ?? [c]);
}
// Size every line of a text to fill the width.
export function fitWords(ctx: Ctx, c: TextClip, width: number) {
  const { width: W, height: H } = ctx.canvas, u = Math.min(W, H) / 1080, last = c.words.length - 1;
  c.words.forEach(w => { delete w.size; });
  const m = prepText(ctx, { ...c, wrap: 99 }, W, u), lines: number[][] = [[]];
  c.words.forEach((w, i) => { lines.at(-1)!.push(i); if (w.br && i < last) lines.push([]); });
  for (const l of lines) {
    const [a, b] = [m.full.pos[l[0]], m.full.pos[l.at(-1)!]], natural = b.x + m.widths[l.at(-1)!] / 2 - a.x + m.widths[l[0]] / 2;
    const k = Math.min(Math.min(width, c.wrap * W) * 0.995 / natural, H * 0.5 / m.px); // only one or two letters stop short of the full width, or they would cover the whole frame
    for (const i of l) c.words[i].size = Math.floor(k * 1000) / 1000;
  }
}

// Fill the same box with each of these texts: break them into the number of lines that covers most of it.
export function fitBox(ctx: Ctx, parts: TextClip[], width: number, height: number) {
  const { width: W, height: H } = ctx.canvas, u = Math.min(W, H) / 1080, size = (c: TextClip) => prepText(ctx, c, W, u).full;
  const oneLine = (c: TextClip) => { c.words.forEach(w => { delete w.br; }); fitWords(ctx, c, width); return size(c).h; };
  const high = Math.max(height, ...parts.map(oneLine)); // a short word on one line may be taller than the box was
  for (const c of parts) {
    let best = c.words, most = 0;
    const ends = c.words.map((_, i) => c.words.slice(0, i + 1).reduce((n, w) => n + w.w.length + 1, 0)), all = ends.at(-1)!;
    for (let n = 1; n <= Math.min(6, c.words.length); n++) {
      const cuts = new Set(Array.from({ length: n - 1 }, (_, j) => { const want = all * (j + 1) / n; return ends.reduce((a, e, i) => (Math.abs(e - want) < Math.abs(ends[a] - want) ? i : a), 0); })); // lines of about equal length
      const o = { ...c, words: c.words.map((w, i) => ({ ...w, br: cuts.has(i) && i < c.words.length - 1 ? true : undefined })) };
      fitWords(ctx, o, width);
      const { w, h } = size(o), k = Math.min(1, high / h), area = w * h * k * k * (w * k > width * 0.8 ? 1.5 : 1); // rather wide than tall
      if (area > most * 1.01) { most = area; best = o.words.map(q => ({ ...q, size: Math.floor(q.size! * k * 1000) / 1000 })); }
    }
    c.words = best;
  }
}

// Resting box of a clip in canvas pixels, for selection handles and hit tests. With clips given, lyrics all get the box of the largest one.
export function bounds(ctx: Ctx, c: TextClip | ImageClip, time: number, assets: Assets, clips?: Clip[]) {
  const { width: W, height: H } = ctx.canvas, u = Math.min(W, H) / 1080, t = time - c.start;
  let w: number, h: number;
  if (c.type === 'text') ({ w, h } = clips && c.lyric ? lyricBox(ctx, clips) : prepText(ctx, c, W, u).full);
  else {
    const a = c.below ? { type: 'below' as const, w: W, h: H } : assets.get(c.asset);
    if (!a || a.type === 'audio') return null;
    [w, h] = imageSize(a, c).map(v => v * u);
  }
  const s = valueAt(c, 'size', t) / c.size, q = shapeOf(c), [x, y] = onCanvas(c, t, W, H)(0, 0);
  // full: its size before scaling. skew: as CSS wants it, applied after the height
  return { x, y, w: w * s * Math.abs(q.sx), h: h * s * Math.abs(q.sy), r: valueAt(c, 'rot', t), skew: Math.atan(Math.tan(q.skew * Math.PI / 180) / (q.sy || 1)) * 180 / Math.PI, full: { w, h } };
}

// The box a text wraps in, which is wider than its words when they leave room. top: where a point of its upper edge is, from -1 (left) to 1 (right).
// With clips given, a lyric's box is as high as the largest one needs, like in bounds().
export function textBox(ctx: Ctx, c: TextClip, time: number, clips?: Clip[]) {
  const { width: W, height: H } = ctx.canvas, t = time - c.start, own = prepText(ctx, c, W, Math.min(W, H) / 1080).full, b = bounds(ctx, c, time, new Map(), clips)!;
  const w = Math.max(own.w, c.wrap * W), spare = (w - own.w) / 2, off = c.align === 'left' ? spare : c.align === 'right' ? -spare : 0, out = onCanvas(c, t, W, H), [x, y] = out(off, 0);
  return { ...b, x, y, w: b.w / b.full.w * w || w, full: { w, h: b.full.h }, top: (side: number) => out(off + side * w / 2, -own.h / 2) };
}

// What Instagram covers on a 9:16 reel, as shares of the frame: name on top, caption at the bottom, buttons down the right side.
export const SAFE = { top: 0.14, bottom: 0.35, side: 0.06, rail: 0.21, railTop: 0.6 };
export function isCovered(b: { x: number; y: number; w: number; h: number; r: number }, W: number, H: number) {
  const r = b.r * Math.PI / 180, cos = Math.abs(Math.cos(r)), sin = Math.abs(Math.sin(r)), w = b.w * cos + b.h * sin, h = b.w * sin + b.h * cos;
  const left = (b.x - w / 2) / W, right = (b.x + w / 2) / W, top = (b.y - h / 2) / H, bottom = (b.y + h / 2) / H;
  return top < SAFE.top || bottom > 1 - SAFE.bottom || left < SAFE.side || right > 1 - SAFE.side || (bottom > SAFE.railTop && right > 1 - SAFE.rail);
}

/* ---------- audio ---------- */

// The sound in a file, if it has any: a song, or a video's own audio.
export const soundOf = (a?: Asset) => (a && a.type !== 'image' && a.buffer && a.peaks ? { buffer: a.buffer, peaks: a.peaks } : null);

// A small synthetic room: decaying stereo noise, the same on every run so preview and render match.
function room(ac: BaseAudioContext) {
  const n = Math.floor(ac.sampleRate * 2.6), b = ac.createBuffer(2, n, ac.sampleRate);
  let seed = 7;
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    for (let i = 0; i < n; i++) { seed = (seed * 16807) % 2147483647; d[i] = (seed / 1073741824 - 1) * (1 - i / n) ** 3; }
  }
  return b;
}

// Schedules every audible clip from project time `from`. Used live and in the offline render mix.
export function scheduleAudio(ac: BaseAudioContext, dest: AudioNode, p: Project, assets: Assets, from: number, when = 0) {
  const tracks = p.tracks.filter(k => k.kind === 'audio'), solo = tracks.some(k => k.solo), out = ac.createGain(), sources: AudioBufferSourceNode[] = [];
  const buses = new Map(tracks.filter(k => (solo ? k.solo : !k.muted)).map(k => { const g = ac.createGain(); g.gain.value = k.volume; g.connect(out); return [k.id, g]; }));
  out.connect(dest);
  let space: AudioBuffer | undefined;
  for (const c of p.clips.filter((c): c is AudioClip => c.type === 'audio' && !c.off && buses.has(c.track) && c.start + c.dur > from)) {
    const asset = soundOf(assets.get(c.asset));
    if (!asset) continue;
    const skip = Math.max(0, from - c.start), at = when + Math.max(0, c.start - from), src = ac.createBufferSource(), gain = ac.createGain();
    src.buffer = asset.buffer; src.playbackRate.value = rate(c, skip);
    if (c.keys.speed?.length) for (let t = skip; t < c.dur; t += RAMP_STEP) src.playbackRate.setValueAtTime(rate(c, t + RAMP_STEP / 2), at + t - skip);
    let node: AudioNode = src;
    const chain = (next: AudioNode) => { node.connect(next); node = next; };
    for (const [type, frequency, db] of [['lowshelf', 200, c.low], ['peaking', 1200, c.mid], ['highshelf', 5000, c.high]] as const) if (db) chain(new BiquadFilterNode(ac, { type, frequency, gain: db, Q: 0.8 }));
    if (c.pan) chain(new StereoPannerNode(ac, { pan: c.pan }));
    chain(gain);
    gain.connect(buses.get(c.track)!);
    if (c.reverb) {
      const wet = new GainNode(ac, { gain: c.reverb * 2.2 });
      gain.connect(new ConvolverNode(ac, { buffer: (space ??= room(ac)) })).connect(wet).connect(buses.get(c.track)!);
    }
    const level = (t: number) => Math.max(0, valueAt(c, 'volume', t) * Math.min(1, c.fadeIn ? t / c.fadeIn : 1, c.fadeOut ? (c.dur - t) / c.fadeOut : 1));
    const points = [c.fadeIn, c.dur - c.fadeOut, c.dur];
    if (c.keys.volume) for (let t = 0; t < c.dur; t += 0.05) points.push(t);
    gain.gain.setValueAtTime(level(skip), at);
    for (const t of points.filter(t => t > skip).sort((a, b) => a - b)) gain.gain.linearRampToValueAtTime(level(t), at + t - skip);
    src.start(at, c.offset + span(c, skip), span(c, c.dur) - span(c, skip));
    sources.push(src);
  }
  return { count: sources.length, stop: () => { sources.forEach(s => s.stop()); out.disconnect(); } };
}

/* ---------- beats ---------- */

// Source times where loudness jumps well above its recent average. peaks holds 100 values a second.
// ponytail: loudness only, so it follows drums and misses soft beats; use spectral flux if that falls short
export function findBeats(peaks: ArrayLike<number>) {
  const beats: number[] = [];
  let avg = 0;
  for (let i = 0; i < peaks.length; i++) {
    const rise = peaks[i] - (peaks[i - 2] ?? 0);
    if (peaks[i] > 0.05 && rise > 0.12 * Math.max(0.2, avg) && peaks[i] > avg * 1.25 && i / 100 - (beats.at(-1) ?? -1) > 0.24) beats.push(i / 100);
    avg += (peaks[i] - avg) * 0.04;
  }
  return beats;
}

// The audio that counts as the song: clips that are not a video's own sound, or any sound if there is no song.
export function songClips(p: Project) {
  const muted = new Set(p.tracks.filter(k => k.muted).map(k => k.id)), all = p.clips.filter((c): c is AudioClip => c.type === 'audio' && !c.off && !muted.has(c.track)), songs = all.filter(c => !c.link);
  return songs.length ? songs : all;
}
const found = new WeakMap<object, number[]>();
const beatsOf = (peaks: Float32Array) => { let b = found.get(peaks); if (!b) found.set(peaks, b = findBeats(peaks)); return b; };
export const beatTimes = (p: Project, assets: Assets) => songClips(p).flatMap(c => {
  const a = soundOf(assets.get(c.asset)), end = c.offset + span(c, c.dur);
  return a ? beatsOf(a.peaks).filter(b => b >= c.offset && b < end).map(b => c.start + reach(c, b - c.offset)) : [];
}).sort((a, b) => a - b);
// How hard the last beat is still felt at a time in the project: 1 as it hits, fading over about a third of a second.
function beatPulse(p: Project, assets: Assets) {
  if (!p.clips.some(c => c.type !== 'audio' && (c.loop.type === 'beat' || c.fxMove === 'beat'))) return () => 0;
  const beats = beatTimes(p, assets);
  return (t: number) => { const last = beats.findLast(b => b <= t); return last === undefined ? 0 : Math.exp(-(t - last) * 8); };
}
