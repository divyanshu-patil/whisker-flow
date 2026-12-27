import data from './fonts.json'; // [family, category, "400,400i,700", supports Devanagari], most popular first
import { fontOf, clipText } from './engine.ts';
import type { Clip } from './types.ts';

type FontRow = [family: string, category: string, weights: string, hindi: 0 | 1];
export const FONTS = data as unknown as FontRow[];
const byName = new Map(FONTS.map(f => [f[0], f]));
export const weightsOf = (family: string) => [...new Set((byName.get(family)?.[2] ?? '400').split(',').map(w => parseInt(w)))];
export const nearestWeight = (family: string, w: number) => weightsOf(family).reduce((a, b) => (Math.abs(b - w) < Math.abs(a - w) ? b : a));

const API = 'https://fonts.googleapis.com/css2?family=';
const sheets = new Map<string, Promise<unknown>>();

function stylesheet(family: string) {
  const row = byName.get(family);
  if (!row) return Promise.resolve();
  if (!sheets.has(family)) {
    const w = row[2].split(','), up = w.filter(x => !x.endsWith('i')), it = w.filter(x => x.endsWith('i')).map(x => x.slice(0, -1));
    const axes = it.length ? `ital,wght@${[...up.map(x => `0,${x}`), ...it.map(x => `1,${x}`)].join(';')}` : `wght@${up.join(';')}`;
    sheets.set(family, new Promise((ok, fail) => {
      const el = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: `${API}${encodeURIComponent(family)}:${axes}`, onload: ok });
      el.onerror = () => { sheets.delete(family); el.remove(); fail(new Error(`Could not load ${family}. Check your internet connection.`)); };
      document.head.append(el);
    }));
  }
  return sheets.get(family);
}

// Canvas text silently falls back to another font unless the exact face and script subset are loaded first.
export const ensureFonts = (clips: Clip[]) => Promise.all(clips.filter(c => c.type === 'text').map(async c => {
  await stylesheet(c.font);
  await document.fonts.load(fontOf(c, 40), clipText(c) || 'a');
}));

// Picker rows download only the letters they show, under a different name so they never shadow the full font.
const previews = new Map<string, Promise<string | null>>();
let serial = 0;
export function previewFont(family: string, text: string) {
  const key = `${family}|${text}`;
  if (!previews.has(key)) previews.set(key, (async () => {
    const name = `preview-${serial++}`; // taken before any await, so parallel loads never share a name
    const css = await (await fetch(`${API}${encodeURIComponent(family)}:wght@${weightsOf(family).includes(400) ? 400 : weightsOf(family)[0]}&text=${encodeURIComponent(text)}`)).text();
    document.fonts.add(await new FontFace(name, `url(${css.match(/url\(([^)]+)\)/)![1]})`).load());
    return name;
  })().catch(() => null));
  return previews.get(key)!;
}
