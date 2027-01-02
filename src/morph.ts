// Turning one letter into another: letters are traced into outlines, and the outlines are bent from one to the other.

type Point = [x: number, y: number];
type Loop = { at: Point[]; area: number }; // area is negative for holes
const POINTS = 160, SIZE = 128; // points around each outline, and how large letters are traced

const areaOf = (at: Point[]) => at.reduce((sum, [x, y], i) => { const [a, b] = at[(i + 1) % at.length]; return sum + (x * b - a * y) / 2; }, 0);
// Stretched to fill a square of 1 by 1.
const fit = (at: Point[]): Point[] => { const [x, y] = [0, 1].map(k => { const v = at.map(q => q[k]), low = Math.min(...v); return [low, Math.max(...v) - low || 1]; }); return at.map(q => [(q[0] - x[0]) / x[1], (q[1] - y[0]) / y[1]]); };
const middle = (at: Point[]): Point => [at.reduce((s, q) => s + q[0], 0) / at.length, at.reduce((s, q) => s + q[1], 0) / at.length];

// The outlines in a picture of w by h alphas, by marching squares. Ink always lies on the same side, so holes run the other way round.
export function trace(alpha: ArrayLike<number>, w: number, h: number): Loop[] {
  const from = new Map<number, [to: number, x: number, y: number]>(), corners = [[0, 0], [1, 0], [1, 1], [0, 1]], v = [0, 0, 0, 0];
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
    const i = y * w + x; v[0] = alpha[i]; v[1] = alpha[i + 1]; v[2] = alpha[i + w + 1]; v[3] = alpha[i + w];
    const ink = +(v[0] > 127) + +(v[1] > 127) + +(v[2] > 127) + +(v[3] > 127);
    if (!ink || ink === 4) continue;
    const edge = [i * 2, i * 2 + 3, (i + w) * 2, i * 2 + 1]; // top, right, bottom, left: even ones lie flat, odd ones stand
    for (let k = 0; k < 4; k++) {
      const n = (k + 1) % 4;
      if (v[k] <= 127 || v[n] > 127) continue;
      let j = n; while (v[(j + 1) % 4] <= 127) j = (j + 1) % 4; // the next place where ink starts again
      const p = (v[k] - 127.5) / (v[k] - v[n]), [ax, ay] = corners[k], [bx, by] = corners[n];
      from.set(edge[k], [edge[j], x + ax + (bx - ax) * p, y + ay + (by - ay) * p]);
    }
  }
  const loops: Loop[] = [];
  for (const start of from.keys()) {
    const at: Point[] = [];
    for (let k = start, q = from.get(k); q; q = from.get(k)) { at.push([q[1], q[2]]); from.delete(k); k = q[0]; }
    const area = areaOf(at);
    if (Math.abs(area) > 2) loops.push({ at, area });
  }
  return loops;
}

// The same outline as a fixed number of points, evenly spaced along it.
function even(at: Point[]): Point[] {
  const far = at.map(([x, y], i) => Math.hypot(at[(i + 1) % at.length][0] - x, at[(i + 1) % at.length][1] - y)), step = far.reduce((a, b) => a + b, 0) / POINTS, out: Point[] = [];
  for (let i = 0, gone = 0; out.length < POINTS; i = (i + 1) % at.length) {
    const [x, y] = at[i], [a, b] = at[(i + 1) % at.length];
    for (; out.length < POINTS && out.length * step <= gone + far[i]; ) { const p = far[i] ? (out.length * step - gone) / far[i] : 0; out.push([x + (a - x) * p, y + (b - y) * p]); }
    gone += far[i];
  }
  return out;
}

// The cheapest way to walk two rows side by side, from both starts to both ends, leaving nothing out (dynamic time warping).
function inOrder(n: number, m: number, cost: (i: number, j: number) => number): [number, number][] {
  const best = new Float64Array((n + 1) * (m + 1)).fill(Infinity), W = m + 1, out: [number, number][] = [];
  best[0] = 0;
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) best[i * W + j] = cost(i - 1, j - 1) + Math.min(best[(i - 1) * W + j - 1], best[(i - 1) * W + j], best[i * W + j - 1]);
  for (let i = n, j = m; i > 0 && j > 0;) {
    out.push([i - 1, j - 1]);
    const both = best[(i - 1) * W + j - 1], up = best[(i - 1) * W + j], left = best[i * W + j - 1];
    if (both <= up && both <= left) { i--; j--; } else if (up <= left) i--; else j--;
  }
  return out.reverse();
}

const keep = <T>(make: (...k: string[]) => T) => { const made = new Map<string, T>(); return (...k: string[]) => { const id = k.join('\n'); let v = made.get(id); if (!v) { if (made.size > 800) made.clear(); made.set(id, (v = make(...k))); } return v; }; };
let pad: OffscreenCanvasRenderingContext2D | undefined;
const pen = (font: string, spacing: string) => { pad ??= new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!; pad.font = font; pad.letterSpacing = spacing; pad.textAlign = 'center'; pad.textBaseline = 'middle'; return pad; };
// Measured in letter sizes from where the letter is drawn. The width is there to trace again once the font has arrived.
const outline = keep((s, font, spacing, _width) => {
  const m = pen(font, spacing).measureText(s), l = Math.ceil(m.actualBoundingBoxLeft) + 3, t = Math.ceil(m.actualBoundingBoxAscent) + 3;
  const w = pad!.canvas.width = Math.max(1, l + Math.ceil(m.actualBoundingBoxRight) + 3), h = pad!.canvas.height = Math.max(1, t + Math.ceil(m.actualBoundingBoxDescent) + 3);
  pen(font, spacing).fillText(s, l, t);
  const data = pad!.getImageData(0, 0, w, h).data, alpha = new Uint8Array(w * h);
  for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3];
  return trace(alpha, w, h).map(o => ({ area: o.area, at: even(o.at).map(([x, y]): Point => [(x + 0.5 - l) / SIZE, (y + 0.5 - t) / SIZE]) }));
});
export interface Glyph { s: string; font: (px: number) => string; spacing: number } // spacing in letter sizes
const outlineOf = (g: Glyph) => { const font = g.font(SIZE), gap = `${g.spacing * SIZE}px`; return [g.s, font, gap, String(pen(font, gap).measureText(g.s).width)]; };

// Outlines of both letters side by side: largest with largest, and holes with holes. One without a partner shrinks into the nearest edge of the other letter.
const pairs = keep((...k) => {
  const a = outline(...k.slice(0, 4)), b = outline(...k.slice(4)), out: [Point[], Point[]][] = [];
  const into = (o: Loop, other: Loop[]) => { const [x, y] = middle(o.at), all = other.filter(l => l.area > 0).flatMap(l => l.at), p = all.reduce((best, q) => (Math.hypot(q[0] - x, q[1] - y) < Math.hypot(best[0] - x, best[1] - y) ? q : best), all[0] ?? [x, y]); return o.at.map(() => p); };
  for (const sign of [1, -1]) {
    const [A, B] = [a, b].map(g => g.filter(l => l.area * sign > 0).sort((p, q) => sign * (q.area - p.area)));
    for (let i = 0; i < Math.max(A.length, B.length); i++) {
      if (!A[i]) out.push([into(B[i], a), B[i].at]);
      else if (!B[i]) out.push([A[i].at, into(A[i], b)]);
      else { // start both at points that lie closest, then pair the points that lie alike when one letter is laid over the other. The small extra keeps the steps even, or edges get notches
        const p = A[i].at, q = B[i].at, P = fit(p), Q = fit(q), far = (i: number, j: number) => (P[i][0] - Q[j][0]) ** 2 + (P[i][1] - Q[j][1]) ** 2; let turn = 0, least = Infinity;
        for (let s = 0; s < POINTS; s += 2) { let d = 0; for (let j = 0; j < POINTS; j += 5) d += far(j, (j + s) % POINTS); if (d < least) { least = d; turn = s; } }
        const both = inOrder(POINTS, POINTS, (i, j) => far(i, (j + turn) % POINTS) + 4e-3);
        out.push([both.map(([i]) => p[i]), both.map(([, j]) => q[(j + turn) % POINTS])]);
      }
    }
  }
  return out;
});
// The shape p of the way from letter a to letter b, drawn px tall.
export function between(a: Glyph, b: Glyph, p: number, px: number) {
  const path = new Path2D();
  for (const [from, to] of pairs(...outlineOf(a), ...outlineOf(b))) {
    from.forEach(([x, y], i) => path[i ? 'lineTo' : 'moveTo']((x + (to[i][0] - x) * p) * px, (y + (to[i][1] - y) * p) * px));
    path.closePath();
  }
  return path;
}

// Which old letter turns into which new one, in reading order so they do not cross. All take part: with more on one side, several share a partner.
export const partners = (a: { s: string; x: number; y: number }[], b: { s: string; x: number; y: number }[], reach: number) => inOrder(a.length, b.length, (i, j) => (a[i].s === b[j].s ? 0 : 0.7) + Math.hypot(a[i].x - b[j].x, a[i].y - b[j].y) / reach + 1e-3);
