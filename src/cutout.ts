import type { CutJob, CutReply } from './cutout.worker.ts';
import type { CutPoint, ImageAsset } from './types.ts';

export interface Cut { alpha: Uint8ClampedArray<ArrayBuffer>; w: number; h: number }
let worker: Worker | undefined, count = 0, sent = '';
const waiting = new Map<number, { ok: (c: Cut) => void; no: (e: Error) => void; loading?: (part: number) => void }>();

const draw = (a: ImageAsset, side: number) => {
  const z = Math.min(1, side / Math.max(a.w, a.h)), cv = new OffscreenCanvas(Math.max(1, Math.round(a.w * z)), Math.max(1, Math.round(a.h * z))), g = cv.getContext('2d')!;
  g.imageSmoothingQuality = 'high'; g.drawImage(a.img, 0, 0, cv.width, cv.height); return { cv, g };
};

// Which parts of a picture to keep. auto: look for the subject first, then follow the points in order.
export function findCut(a: ImageAsset, auto: boolean, points: CutPoint[], loading?: (part: number) => void) {
  if (!worker) {
    worker = new Worker(new URL('./cutout.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<CutReply>) => {
      const r = e.data, w = waiting.get(r.id); if (!w) return;
      if ('loaded' in r) return w.loading?.(r.loaded);
      waiting.delete(r.id); if ('error' in r) w.no(new Error(r.error)); else w.ok(r);
    };
    worker.onerror = e => { waiting.forEach(w => w.no(new Error(e.message))); waiting.clear(); worker?.terminate(); worker = undefined; sent = ''; };
  }
  const id = ++count, job: CutJob = { id, key: a.id, auto, points };
  if (sent !== a.id) { const { cv, g } = draw(a, 1024); job.picture = g.getImageData(0, 0, cv.width, cv.height); sent = a.id; }
  worker.postMessage(job);
  return new Promise<Cut>((ok, no) => waiting.set(id, { ok, no, loading }));
}

const maskOf = ({ alpha, w, h }: Cut) => { const cv = new OffscreenCanvas(w, h), d = new ImageData(w, h); for (let i = 0; i < alpha.length; i++) d.data[i * 4 + 3] = alpha[i]; cv.getContext('2d')!.putImageData(d, 0, 0); return cv; };
// The picture with only the kept parts, no larger than an HD frame needs.
export function cutOut(a: ImageAsset, cut: Cut, side = 2160) {
  const { cv, g } = draw(a, side);
  g.globalCompositeOperation = 'destination-in'; g.drawImage(maskOf(cut), 0, 0, cv.width, cv.height); return cv;
}
