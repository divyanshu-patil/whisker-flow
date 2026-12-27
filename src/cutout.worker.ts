import { AutoModel, env, SamModel, Tensor, type PreTrainedModel, type ProgressInfo } from '@huggingface/transformers';
import type { CutPoint } from './types.ts';

/* Cuts the subject out of a picture, on this computer. U-2-Netp (5 MB) finds the subject, SlimSAM (14 MB) finds what a + or - point is on. */

export interface CutJob { id: number; key: string; picture?: ImageData; auto: boolean; points: CutPoint[] }
export type CutReply = { id: number; alpha: Uint8ClampedArray<ArrayBuffer>; w: number; h: number } | { id: number; error: string } | { id: number; loaded: number };
interface Work { key: string; w: number; h: number; cv: OffscreenCanvas; grey: Float32Array; auto?: Float32Array; seen?: Record<string, Tensor> }

env.allowLocalModels = false;
const send = (r: CutReply) => (postMessage as (m: CutReply) => void)(r);
let current = 0, work: Work | undefined;
const progress = (p: ProgressInfo) => { if (p.status === 'progress') send({ id: current, loaded: p.progress / 100 }); };
const once = <T>(make: () => Promise<T>) => { let p: Promise<T> | undefined; return () => (p ??= make().catch(e => { p = undefined; throw e; })); };
// pinned, so what is downloaded never changes
const finder = once(() => AutoModel.from_pretrained('BritishWerewolf/U-2-Netp', { revision: '7112208dbac3a3642496c8d54e2f0f9bb3dc1dc8', dtype: 'fp32', device: 'wasm', progress_callback: progress }));
const segmenter = once(() => SamModel.from_pretrained('Xenova/slimsam-77-uniform', { revision: '5850ab45f587c112167512ffef949107115e26a0', dtype: 'q8', device: 'wasm', progress_callback: progress }) as Promise<PreTrainedModel & { get_image_embeddings: (o: { pixel_values: Tensor }) => Promise<Record<string, Tensor>> }>);

// The picture drawn w x h in the corner of a side x side input, with the colour scaling both models expect.
function input(cv: OffscreenCanvas, side: number, w: number, h: number) {
  const g = new OffscreenCanvas(w, h).getContext('2d')!; g.imageSmoothingQuality = 'high'; g.drawImage(cv, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data, out = new Float32Array(3 * side * side), mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) out[c * side * side + y * side + x] = (d[(y * w + x) * 4 + c] / 255 - mean[c]) / std[c];
  return new Tensor('float32', out, [1, 3, side, side]);
}
// Smoothly enlarge the sw x sh corner of a map to w x h.
function enlarge(src: ArrayLike<number>, stride: number, sw: number, sh: number, w: number, h: number) {
  const out = new Float32Array(w * h), mx = Math.ceil(sw) - 1, my = Math.ceil(sh) - 1;
  for (let y = 0; y < h; y++) {
    const fy = Math.min(my, Math.max(0, (y + 0.5) * sh / h - 0.5)), y0 = Math.floor(fy), y1 = Math.min(my, y0 + 1), v = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(mx, Math.max(0, (x + 0.5) * sw / w - 0.5)), x0 = Math.floor(fx), x1 = Math.min(mx, x0 + 1), u = fx - x0;
      out[y * w + x] = (src[y0 * stride + x0] * (1 - u) + src[y0 * stride + x1] * u) * (1 - v) + (src[y1 * stride + x0] * (1 - u) + src[y1 * stride + x1] * u) * v;
    }
  }
  return out;
}

async function find(k: Work) {
  const out = await (await finder())({ 'input.1': input(k.cv, 320, 320, 320) }) as Record<string, Tensor>;
  const m = (out['1959'] ?? out.mask).data as Float32Array; let low = Infinity, top = -Infinity; for (const v of m) { low = Math.min(low, v); top = Math.max(top, v); }
  return enlarge(Float32Array.from(m, v => (v - low) / (top - low || 1)), 320, 320, 320, k.w, k.h);
}

// Only the area connected to x, y: a click should not touch specks elsewhere.
function joined(m: Float32Array, side: number, x: number, y: number) {
  const out = new Float32Array(m.length).fill(-9), todo = [Math.min(side - 1, y) * side + Math.min(side - 1, x)];
  if (m[todo[0]] <= -1) return m; // the guess leaves out the point itself
  while (todo.length) {
    const i = todo.pop()!, c = i % side; if (out[i] !== -9 || m[i] <= -1) continue;
    out[i] = Math.max(m[i], -8); if (c) todo.push(i - 1); if (c < side - 1) todo.push(i + 1); if (i >= side) todo.push(i - side); if (i + side < m.length) todo.push(i + side);
  }
  return out;
}
// What the point is on: 0 to 1 for every pixel. Points of the other kind say what it must not include.
async function thingAt(k: Work, p: CutPoint, others: CutPoint[]) {
  const model = await segmenter(), z = 1024 / Math.max(k.w, k.h), w = Math.round(k.w * z), h = Math.round(k.h * z);
  k.seen ??= await model.get_image_embeddings({ pixel_values: input(k.cv, 1024, w, h) });
  const all = [p, ...others], n = all.length;
  const { iou_scores, pred_masks } = await model({
    ...k.seen, input_points: new Tensor('float32', Float32Array.from(all.flatMap(q => [q[0] * w, q[1] * h])), [1, 1, n, 2]), input_labels: new Tensor('int64', BigInt64Array.from(all, (_, i) => (i ? 0n : 1n)), [1, 1, n]),
  }) as Record<string, Tensor>;
  const side = pred_masks.dims.at(-1)!, maps = [0, 1, 2].map(i => (pred_masks.data as Float32Array).subarray(i * side * side, (i + 1) * side * side)), score = [...iou_scores.data as Float32Array];
  // Three guesses, from a detail to the whole thing. Adding wants the likeliest, removing the smallest likely one.
  const best = Math.max(...score), size = maps.map(m => m.reduce((a, v) => a + +(v > 0), 0)), sure = [0, 1, 2].filter(i => score[i] > best - 0.12);
  const pick = p[2] ? score.indexOf(best) : sure.reduce((a, b) => (size[b] < size[a] ? b : a));
  return enlarge(joined(maps[pick], side, Math.floor(p[0] * w / 1024 * side), Math.floor(p[1] * h / 1024 * side)), side, w / 1024 * side, h / 1024 * side, k.w, k.h).map(v => 1 / (1 + Math.exp(-v)));
}

// Average over a square around each pixel.
function blur(src: Float32Array, w: number, h: number, r: number) {
  const pass = (a: Float32Array, n: number, lines: number, step: number, line: number) => {
    const out = new Float32Array(a.length);
    for (let l = 0; l < lines; l++) {
      let sum = 0, count = 0;
      for (let i = 0; i < Math.min(n, r); i++) { sum += a[l * line + i * step]; count++; }
      for (let i = 0; i < n; i++) {
        if (i + r < n) { sum += a[l * line + (i + r) * step]; count++; }
        if (i - r - 1 >= 0) { sum -= a[l * line + (i - r - 1) * step]; count--; }
        out[l * line + i * step] = sum / count;
      }
    }
    return out;
  };
  return pass(pass(src, w, h, 1, w), h, w, w, 1);
}
// The models see a small picture, so their edge is vague. A guided filter moves it onto the edge in the real one.
function sharpen(a: Float32Array, { grey: g, w, h }: Work) {
  const r = Math.max(2, Math.round(Math.max(w, h) / 130)), box = (v: Float32Array) => blur(v, w, h, r), mg = box(g), ma = box(a), gg = box(g.map(v => v * v)), ga = box(g.map((v, i) => v * a[i]));
  const s = g.map((_, i) => (ga[i] - mg[i] * ma[i]) / (gg[i] - mg[i] * mg[i] + 4e-4)), o = ma.map((v, i) => v - s[i] * mg[i]), ms = box(s), mo = box(o);
  return Uint8ClampedArray.from(g, (v, i) => ((ms[i] * v + mo[i]) - 0.3) / 0.45 * 255);
}

async function run({ key, picture, auto, points }: CutJob) {
  if (picture) {
    const { width: w, height: h, data } = picture, cv = new OffscreenCanvas(w, h); cv.getContext('2d')!.putImageData(picture, 0, 0);
    work = { key, w, h, cv, grey: Float32Array.from({ length: w * h }, (_, i) => (data[i * 4] * 0.3 + data[i * 4 + 1] * 0.59 + data[i * 4 + 2] * 0.11) / 255) };
  }
  const k = work; if (k?.key !== key) throw new Error('no picture');
  let a: Float32Array = auto ? (k.auto ??= await find(k)) : new Float32Array(k.w * k.h);
  for (const p of points) {
    const m = await thingAt(k, p, points.filter(q => q[2] !== p[2]));
    a = a.map((v, i) => (p[2] ? Math.max(v, m[i]) : Math.min(v, 1 - m[i])));
  }
  return { alpha: sharpen(a, k), w: k.w, h: k.h };
}

let queue = Promise.resolve();
onmessage = (e: MessageEvent<CutJob>) => {
  queue = queue.then(async () => {
    current = e.data.id;
    try { send({ id: e.data.id, ...await run(e.data) }); } catch (err) { console.error(err); send({ id: e.data.id, error: String(err) }); }
  });
};
