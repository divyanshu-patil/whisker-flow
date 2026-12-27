// Everything that decides what a frame looks like. Preview and export both call render(),
// so they cannot drift apart. No DOM access outside of canvas creation.

import { needsShader, shadePixels } from './fx.ts';
import type { Animatable, AnimName, Asset, Assets, AudioClip, Blend, Clip, ClipOf, Ease, Frames, ImageAsset, ImageClip, LoopName, Pose, Project, Reveal, TextClip, TransName, VisualClip, Word } from './types.ts';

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
};

// The clip leaving and the clip arriving, p from 0 to 1 across the transition. w and h: the frame in design units.
const smooth = (p: number) => p * p * (3 - 2 * p);
const half = (p: number) => (p < 0.5 ? 0 : 1);
export const TRANS: Record<TransName, [name: string, poses: (p: number, w: number, h: number) => [out: Pose, into: Pose]]> = {
  none: ['None', () => [{}, {}]],
  dissolve: ['Cross dissolve', p => [{}, { a: p }]],
  flash: ['Flash', p => [{}, { a: half(p) }]],
  black: ['Dip to black', p => [{}, { a: half(p) }]],
  push: ['Push left', (p, w) => [{ x: -w * smooth(p) }, { x: w * (1 - smooth(p)) }]],
  pushUp: ['Push up', (p, _, h) => [{ y: -h * smooth(p) }, { y: h * (1 - smooth(p)) }]],
  zoom: ['Zoom through', p => [{ s: 1 + 2 * p ** 2 }, { s: 0.4 + 0.6 * out3(p), a: clamp(p * 3 - 0.7) }]],
  spin: ['Spin', p => [{ r: 120 * p ** 2, s: 1 + 1.7 * p }, { r: -120 * (1 - p) ** 2, s: 2.7 - 1.7 * p, a: half(p) }]],
  blur: ['Blur', p => [{ b: 60 * p }, { b: 60 * (1 - p), a: smooth(clamp(p * 2 - 0.5)) }]],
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
};

export const BLENDS: Record<Blend, string> = {
  'source-over': 'Normal', multiply: 'Multiply', screen: 'Screen', overlay: 'Overlay', 'soft-light': 'Soft light', darken: 'Darken', lighten: 'Lighten', 'color-dodge': 'Colour dodge', difference: 'Difference',
};

export const REVEALS: Record<Reveal, string> = {
  word: 'Word by word', letter: 'Letter by letter', single: 'One word at a time', karaoke: 'Karaoke highlight', all: 'Whole line',
};

/* ---------- clips ---------- */

const visual = (): Omit<VisualClip, 'id' | 'track' | 'start' | 'dur' | 'offset' | 'speed' | 'keys' | 'off' | 'size'> => ({
  x: 0.5, y: 0.5, rot: 0, opacity: 1, blend: 'source-over',
  in: { type: 'blur', dur: 0.15 }, out: { type: 'none', dur: 0.15 },
  loop: { type: 'none', amount: 1, speed: 1 },
  mblur: 1,
  shadow: { color: '#000000', a: 0, blur: 24, x: 0, y: 12 },
  border: { w: 0, color: '#ffffff' },
});

const NO_EFFECTS: ImageClip['effects'] = { blur: 0, glow: 0, split: 0, grain: 0, vignette: 0, warm: 0 };
export function newClip<T extends Clip['type']>(type: T, props: Partial<ClipOf<T>> = {}): ClipOf<T> {
  const base = { id: uid(), type, track: '', start: 0, dur: 2, offset: 0, speed: 1, keys: {}, off: false };
  const own = {
    image: () => ({ ...visual(), asset: '', trans: { type: 'none' as const, dur: 0.4 }, backdrop: false, effects: { ...NO_EFFECTS }, key: { on: false, color: '#00c800', range: 35, soft: 20 }, size: 640, flip: false, radius: 0, crop: { l: 0, t: 0, r: 0, b: 0 },
      fx: { brightness: 100, contrast: 100, saturate: 100, hue: 0, grayscale: 0, sepia: 0 } }),
    text: () => ({ ...visual(), lyric: false, size: 170, font: 'Italianno', weight: 400, italic: false, color: '#121318', accent: '#ff2e4d', gradient: false, color2: '#ff2e4d', caps: 'none', box: { a: 0, color: '#ffffff', pad: 28, radius: 24 },
      align: 'center', spacing: 0, leading: 0.95, wrap: 0.86,
      reveal: 'word', unit: { type: 'blur', dur: 0.12 }, flow: true, words: [] }),
    audio: () => ({ asset: '', volume: 1, pan: 0, fadeIn: 0, fadeOut: 0, low: 0, mid: 0, high: 0, reverb: 0 }),
  }[type]();
  return { ...base, ...own, ...props } as ClipOf<T>;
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
  if (next.length === c.words.length) next.forEach((w, i) => { const { t, color, size } = c.words[i]; Object.assign(w, { t, color, size }); });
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
  if (b.type === 'image') b.trans.type = 'none';
  if (b.type !== 'audio') b.in.type = 'none'; // the picture is already on screen at the cut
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
  smooth: ['Smooth', smooth], linear: ['Linear', p => p], in: ['Ease in', p => p ** 3], out: ['Ease out', out3], back: ['Overshoot', back], hold: ['Hold, then jump', () => 0],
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

export const projectEnd = (p: Project) => p.clips.reduce((m, c) => Math.max(m, c.start + c.dur), 0);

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
  const lines: number[][] = [[]];
  let w = 0;
  for (let i = 0; i < n; i++) {
    const add = (w ? space : 0) + widths[i];
    if (w && w + add > maxW) { lines.push([]); w = widths[i]; } else w += add;
    lines.at(-1)!.push(i);
    if (words[i].br && i < n - 1) { lines.push([]); w = 0; }
  }
  const lineW = lines.map(l => l.reduce((s, i) => s + widths[i], 0) + space * Math.max(0, l.length - 1));
  const W = Math.max(0, ...lineW), pos: Layout['pos'] = [];
  lines.forEach((l, k) => {
    let x = align === 'left' ? -W / 2 : align === 'right' ? W / 2 - lineW[k] : -lineW[k] / 2;
    for (const i of l) { pos[i] = { x: x + widths[i] / 2, y: (k - (lines.length - 1) / 2) * lineH }; x += widths[i] + space; }
  });
  return { pos, w: W, h: lines.length * lineH };
}

type Prepared = ReturnType<typeof prepText>;
const cased = (c: TextClip, s: string) => (c.caps === 'upper' ? s.toUpperCase() : c.caps === 'lower' ? s.toLowerCase() : s);
function prepText(ctx: Ctx, c: TextClip, W: number, u: number) {
  const px = c.size * u;
  ctx.font = fontOf(c, px);
  ctx.letterSpacing = `${c.spacing * u}px`;
  const widths = c.words.map(w => ctx.measureText(cased(c, w.w)).width * (w.size ?? 1));
  const o: LayoutOptions = { space: ctx.measureText(' ').width, lineH: px * c.leading, maxW: c.wrap * W, align: c.align };
  const n = c.words.length, flows = c.flow && (c.reveal === 'word' || c.reveal === 'letter');
  const steps = flows ? Array.from({ length: n }, (_, i) => layoutWords(c.words, widths, i + 1, o)) : [];
  const full = steps.at(-1) ?? layoutWords(c.words, widths, n, o);
  const letters = c.reveal !== 'letter' ? null : c.words.map((w, i) => {
    let s = '';
    return graphemes(cased(c, w.w)).map(g => { const x0 = ctx.measureText(s).width; s += g; return { g, x: (x0 + ctx.measureText(s).width) / 2 * (w.size ?? 1) - widths[i] / 2 }; });
  });
  return { px, widths, steps, full, letters };
}

// The visible pieces of a text clip at local time t.
interface Unit { s: string; x: number; y: number; k: number; color: string; an: Pose } // k: size of this word
function textUnits(c: TextClip, m: Prepared, t: number) {
  const units: Unit[] = [], n = c.words.length;
  const D = Math.max(0.001, c.unit.dur);
  const anim = (at: number) => ANIMS[c.unit.type][1](clamp((t - at) / D), 0.12);
  for (let i = 0; i < n; i++) {
    const w = c.words[i], s = cased(c, w.w), k = w.size ?? 1, color = w.color ?? c.color, next = i < n - 1 ? c.words[i + 1].t : Infinity;
    if (c.reveal === 'all' || c.reveal === 'karaoke') {
      units.push({ s, k, ...m.full.pos[i], color: c.reveal === 'karaoke' && t >= w.t ? c.accent : color, an: {} });
      continue;
    }
    if (t < w.t) break;
    if (c.reveal === 'single') {
      if (t < next) units.push({ s, k, x: 0, y: 0, color, an: anim(w.t) });
      continue;
    }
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
    if (m.letters) {
      const step = Math.min(0.05, (Math.min(next, c.dur) - w.t) / m.letters[i].length);
      m.letters[i].forEach((l, j) => { const at = w.t + j * step; if (t >= at) units.push({ s: l.g, k, x: x + l.x, y, color, an: anim(at) }); });
    } else units.push({ s, k, x, y, color, an: anim(w.t) });
  }
  return units;
}

// Size of the background box: it grows with the line as words arrive.
function boxSize(c: TextClip, m: Prepared, t: number) {
  if (c.reveal === 'all' || c.reveal === 'karaoke') return m.full;
  const shown = c.words.filter(w => t >= w.t).length;
  if (!shown) return null;
  if (c.reveal === 'single') return { w: m.widths[shown - 1], h: m.full.h / Math.max(1, Math.round(m.full.h / (m.px * c.leading))) };
  if (!m.steps.length) return m.full;
  let { w, h } = m.steps[0];
  for (let j = 1; j < shown; j++) { const p = out3(clamp((t - c.words[j].t) / Math.max(0.001, c.unit.dur))); w += (m.steps[j].w - m.steps[j - 1].w) * p; h += (m.steps[j].h - m.steps[j - 1].h) * p; }
  return { w, h };
}

/* ---------- images ---------- */

interface Baked { img: OffscreenCanvas | HTMLCanvasElement; pic?: OffscreenCanvas; w: number; h: number; pad: number }
const baked = new Map<string, Baked>(), live = new WeakMap<object, { key: string; b: Baked }>(); // live: video, one entry per decoder canvas
const canvas = (w: number, h: number) => new OffscreenCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));

function frameAt(asset: ImageAsset, t: number): [CanvasImageSource, number] {
  if (!asset.frames) return [asset.img, 0];
  const at = t % asset.loop, i = asset.frames.findIndex(f => at < f.end);
  return [asset.frames[Math.max(0, i)].img, i];
}

// Crop, rounding, colour filters and the die-cut outline, cached until one of them changes.
type Frame = ReturnType<Frames['get']>;
function bake(asset: ImageAsset | undefined, c: ImageClip, t: number, frame: Frame): Baked | null {
  if (!asset && !frame) return null; // missing, or still decoding
  const [img, fi] = frame ? [frame.canvas, frame.timestamp] : frameAt(asset!, t);
  const { w: iw, h: ih } = frame ? { w: frame.canvas.width, h: frame.canvas.height } : asset!;
  const e = c.effects, seed = e.grain ? Math.floor((frame ? frame.timestamp : t) * 12) % 6 : 0; // six grain patterns, so pictures stay cached
  const key = JSON.stringify([asset?.id, fi, c.crop, c.radius, c.fx, c.border, c.border.w && c.size, e, c.key, seed]);
  const last = frame && live.get(frame.canvas), hit = last?.key === key ? last.b : baked.get(key);
  if (hit) return hit;
  if (frame && !c.border.w && !c.radius && !Object.values(c.crop).some(Boolean) && Object.values(c.fx).join() === '100,100,100,0,0,0' && !c.key.on && !Object.values(e).some(Boolean)) return { img: frame.canvas, w: iw, h: ih, pad: 0 };
  const sx = iw * c.crop.l / 100, sy = ih * c.crop.t / 100;
  const sw = Math.max(1, iw * (100 - c.crop.l - c.crop.r) / 100), sh = Math.max(1, ih * (100 - c.crop.t - c.crop.b) / 100);
  const k = Math.min(1, (frame ? 3840 : 1600) / Math.max(sw, sh)), w = sw * k, h = sh * k;
  const bw = c.border.w / c.size * Math.max(w, h), glow = e.glow / 100 * 0.05 * Math.max(w, h), pad = Math.ceil(bw + glow * 2) + 2;
  // video bakes anew for every frame, so it reuses its canvases; setting the size clears them
  const sheet = (old?: OffscreenCanvas) => { const n = old ?? canvas(1, 1); n.width = Math.round(w + pad * 2); n.height = Math.round(h + pad * 2); return n; };
  const pic = sheet(last?.b.pic), p = pic.getContext('2d')!;
  p.save(); p.beginPath(); p.roundRect(pad, pad, w, h, c.radius / 100 * Math.min(w, h)); p.clip();
  const f = c.fx;
  p.filter = `brightness(${f.brightness}%) contrast(${f.contrast}%) saturate(${f.saturate}%) hue-rotate(${f.hue}deg) grayscale(${f.grayscale}%) sepia(${f.sepia}%)`;
  p.drawImage(img, sx, sy, sw, sh, pad, pad, w, h);
  if (needsShader(c)) shadePixels(p, c, seed, pad);
  if (e.blur) { // drawn slightly larger, so the soft edge falls outside and a full-frame picture stays solid
    const r = e.blur / 100 * 0.05 * Math.max(w, h), g = r * 2.5;
    p.filter = `blur(${r}px)`; p.globalCompositeOperation = 'copy'; p.drawImage(pic, -g, -g, pic.width + g * 2, pic.height + g * 2);
  }
  p.restore(); // glow spreads past the edge of the picture, everything else stays inside it
  if (e.glow) { p.filter = `blur(${glow}px) brightness(130%)`; p.globalCompositeOperation = 'screen'; p.globalAlpha = Math.min(1, e.glow / 60); p.drawImage(pic, 0, 0); }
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
  if (frame) { live.set(frame.canvas, { key, b: { ...b, pic } }); return b; }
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

// Place in a video file to show at project time t. Aims a little way into the output frame, so rounding never picks
// a neighbouring source frame. Not halfway: that is exactly where a 60 fps source changes frame in a 30 fps reel.
// tail: time it stays on screen after its end, under a transition.
export const sourceTime = (c: Clip, t: number, fps: number, tail = 0) => c.offset + span(c, clamp(t - c.start + 0.3 / fps, 0, c.dur + tail - 1e-3));

/* ---------- frame ---------- */

// The clip that takes over from each clip through a transition, by the id of the one leaving.
export function leaving(p: Project) {
  const next = new Map<string, ImageClip>(), pics = p.clips.filter((c): c is ImageClip => c.type === 'image' && !c.off);
  for (const c of pics) {
    const o = c.trans.type !== 'none' && pics.find(o => o.track === c.track && o !== c && Math.abs(o.start + o.dur - c.start) < 2e-3);
    if (o) next.set(o.id, c);
  }
  return next;
}
const transDur = (c: ImageClip) => Math.max(0.001, Math.min(c.trans.dur, c.dur));
export const tailOf = (next?: ImageClip) => (next ? transDur(next) : 0);

// What moves a clip besides its own settings: transitions on either side, and the song's beat at a time in the clip.
interface Drive { into?: (t: number) => Pose; out?: (t: number) => Pose; tail: number; beat: (t: number) => number }

function place(c: VisualClip, t: number, W: number, H: number, u: number, d: Drive) {
  const i = d.into?.(t) ?? ANIMS[c.in.type][1](clamp(t / Math.max(0.001, c.in.dur)), 1);
  const o = d.out?.(t) ?? ANIMS[c.out.type][1](clamp((c.dur - t) / Math.max(0.001, c.out.dur)), 1);
  const l = LOOPS[c.loop.type][1](t * c.loop.speed, c.loop.amount, d.beat(t));
  const sum = (k: 'x' | 'y' | 'r') => (i[k] ?? 0) + (o[k] ?? 0) + (l[k] ?? 0);
  return {
    x: valueAt(c, 'x', t) * W + sum('x') * u, y: valueAt(c, 'y', t) * H + sum('y') * u,
    s: (i.s ?? 1) * (o.s ?? 1) * (l.s ?? 1) * valueAt(c, 'size', t) / c.size,
    r: valueAt(c, 'rot', t) + sum('r'),
    a: valueAt(c, 'opacity', t) * (i.a ?? 1) * (o.a ?? 1), b: (i.b ?? 0) + (o.b ?? 0),
  };
}

const scratch: Record<string, OffscreenCanvasRenderingContext2D> = {};
function layer(name: string, W: number, H: number) {
  let c = scratch[name];
  if (!c || c.canvas.width !== W || c.canvas.height !== H) c = scratch[name] = canvas(W, H).getContext('2d', name === 'sum' ? { colorType: 'float16' } as CanvasRenderingContext2DSettings : {})!; // float: averaging many samples in 8 bits shifts colours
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

let snapshots = 0;
function drawClip(ctx: Ctx, c: TextClip | ImageClip, time: number, W: number, H: number, drive: Drive, asset?: Asset, frames?: Frames) {
  const u = Math.min(W, H) / 1080, local = time - c.start;
  const text = c.type === 'text' ? prepText(ctx, c, W, u) : null;
  const state = (t: number) => ({ p: place(c, t, W, H, u, drive), units: c.type === 'text' ? textUnits(c, text!, t) : [] });
  let frame: Frame;
  if (c.type === 'image' && c.below) { const g = layer('below', W, H); g.drawImage(ctx.canvas, 0, 0); frame = { canvas: g.canvas, timestamp: ++snapshots }; }
  else if (asset?.type === 'video') frame = frames?.get(c.id);
  const still = asset?.type === 'image' ? asset : undefined;
  const back = c.type === 'image' && c.backdrop && (frame ? backdrop(frame.canvas, frame.canvas.width, frame.canvas.height, W, H) : still && backdrop(frameAt(still, local * c.speed + c.offset)[0], still.w, still.h, W, H));
  const paint = (g: Ctx, t: number, st: ReturnType<typeof state>) => {
    const { p, units } = st;
    if (back) g.drawImage(back, p.x - valueAt(c, 'x', t) * W, p.y - valueAt(c, 'y', t) * H, W, H); // moves with a transition, not with the clip's own position
    g.save();
    g.translate(p.x, p.y); g.rotate(p.r * Math.PI / 180); g.scale(p.s, p.s);
    if (c.type === 'text') {
      g.font = fontOf(c, text!.px); g.letterSpacing = `${c.spacing * u}px`;
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
      const box = c.box.a > 0 ? boxSize(c, text!, t) : null;
      if (box) {
        const pad = c.box.pad * u, w = box.w + pad * 2, h = box.h + pad;
        g.globalAlpha = c.box.a; g.fillStyle = c.box.color;
        g.beginPath(); g.roundRect(-w / 2, -h / 2, w, h, Math.min(c.box.radius * u, h / 2)); g.fill();
      }
      for (const pass of c.border.w ? ['stroke', 'fill'] : ['fill']) for (const n of units) {
        g.save();
        g.translate(n.x + (n.an.x ?? 0) * u, n.y + (n.an.y ?? 0) * u);
        g.rotate((n.an.r ?? 0) * Math.PI / 180); g.scale((n.an.s ?? 1) * n.k, (n.an.s ?? 1) * n.k);
        g.globalAlpha = n.an.a ?? 1;
        if ((n.an.b ?? 0) > 0.3) g.filter = `blur(${n.an.b! * u}px)`;
        if (pass === 'stroke') { g.strokeStyle = c.border.color; g.lineWidth = c.border.w * 2 * u / n.k; g.strokeText(n.s, 0, 0); }
        else { g.fillStyle = c.gradient ? shade(g, text!.px, n.color, c.color2) : n.color; g.fillText(n.s, 0, 0); }
        g.restore();
      }
    } else {
      const b = bake(still, c, t * c.speed + c.offset, frame);
      if (b) {
        const k = c.size * u / Math.max(b.w, b.h);
        if (c.flip) g.scale(-1, 1);
        g.drawImage(b.img, -(b.w / 2 + b.pad) * k, -(b.h / 2 + b.pad) * k, b.img.width * k, b.img.height * k);
      }
    }
    g.restore();
  };

  // Motion blur: average the frame over the time a camera shutter would stay open.
  const a = state(local), shut = Math.min(c.dur + drive.tail - 1e-4, local + c.mblur / 40), z = c.mblur ? state(shut) : a;
  const moved = Math.hypot(a.p.x - z.p.x, a.p.y - z.p.y) > 1 || Math.abs(a.p.s - z.p.s) * c.size * u > 2 || Math.abs(a.p.r - z.p.r) > 0.4
    || a.units.some((n, i) => { const m = z.units[i]; return m && m.s === n.s && Math.hypot(n.x + (n.an.x ?? 0) * u - m.x - (m.an.x ?? 0) * u, n.y + (n.an.y ?? 0) * u - m.y - (m.an.y ?? 0) * u) > 1; });
  let src = layer('one', W, H);
  if (!moved) paint(src, local, a);
  else {
    const acc = layer('sum', W, H);
    acc.globalCompositeOperation = 'lighter'; acc.globalAlpha = 1 / BLUR_STEPS;
    for (let i = 0; i < BLUR_STEPS; i++) {
      const t = lerp(local, shut, i / (BLUR_STEPS - 1));
      if (i) src = layer('one', W, H);
      paint(src, t, state(t));
      acc.drawImage(src.canvas, 0, 0);
    }
    src = acc;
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
  .flatMap(k => p.clips.filter((c): c is TextClip | ImageClip => c.type !== 'audio' && !c.off && c.track === k.id && t >= c.start && t < c.start + c.dur + tailOf(next.get(c.id))).sort((a, b) => a.start - b.start));

export function render(ctx: Ctx, p: Project, t: number, assets: Assets, frames?: Frames) {
  const { width: W, height: H } = ctx.canvas, { c1, c2, angle } = p.bg;
  const r = (angle - 90) * Math.PI / 180, L = (Math.abs(W * Math.cos(r)) + Math.abs(H * Math.sin(r))) / 2;
  const g = ctx.createLinearGradient(W / 2 - Math.cos(r) * L, H / 2 - Math.sin(r) * L, W / 2 + Math.cos(r) * L, H / 2 + Math.sin(r) * L);
  g.addColorStop(0, c1); g.addColorStop(1, c2);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  const next = leaving(p), beat = beatPulse(p, assets), u = Math.min(W, H) / 1080;
  const pose = (c: ImageClip, q: number) => TRANS[c.trans.type][1](clamp(q / transDur(c)), W / u, H / u);
  for (const c of stack(p, t, next)) {
    const n = next.get(c.id), arrives = c.type === 'image' && c.trans.type !== 'none' ? c : null;
    drawClip(ctx, c, t, W, H, {
      into: arrives ? s => pose(arrives, s)[1] : undefined, out: n && (s => pose(n, s - c.dur)[0]), tail: tailOf(n), beat: s => beat(c.start + s),
    }, c.type === 'image' ? assets.get(c.asset) : undefined, frames);
    const q = arrives ? (t - c.start) / transDur(arrives) : 1, veil = arrives && VEIL[arrives.trans.type];
    if (veil && q < 1) { ctx.save(); ctx.globalAlpha = 1 - Math.abs(2 * q - 1); ctx.fillStyle = veil; ctx.fillRect(0, 0, W, H); ctx.restore(); }
  }
}

// Resting box of a clip in canvas pixels, for selection handles and hit tests.
export function bounds(ctx: Ctx, c: TextClip | ImageClip, time: number, assets: Assets) {
  const { width: W, height: H } = ctx.canvas, u = Math.min(W, H) / 1080, t = time - c.start;
  let w: number, h: number;
  if (c.type === 'text') ({ w, h } = prepText(ctx, c, W, u).full);
  else {
    const a = c.below ? { type: 'below' as const, w: W, h: H } : assets.get(c.asset);
    if (!a || a.type === 'audio') return null;
    [w, h] = imageSize(a, c).map(v => v * u);
  }
  const s = valueAt(c, 'size', t) / c.size;
  return { x: valueAt(c, 'x', t) * W, y: valueAt(c, 'y', t) * H, w: w * s, h: h * s, r: valueAt(c, 'rot', t) };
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
  if (!p.clips.some(c => c.type !== 'audio' && c.loop.type === 'beat')) return () => 0;
  const beats = beatTimes(p, assets);
  return (t: number) => { const last = beats.findLast(b => b <= t); return last === undefined ? 0 : Math.exp(-(t - last) * 8); };
}
