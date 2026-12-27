// One-click looks for text, and speed ramps for video.

import type { TextClip } from './types.ts';

type Style = Partial<Pick<TextClip, 'font' | 'weight' | 'italic' | 'color' | 'accent' | 'gradient' | 'color2' | 'caps' | 'align' | 'spacing' | 'leading' | 'reveal' | 'unit' | 'flow' | 'size' | 'border' | 'box' | 'shadow' | 'loop' | 'in' | 'out'>>;
const soft = (a = 0.6) => ({ color: '#000000', a, blur: 24, x: 0, y: 4 });

export const TEXT_STYLES: Record<string, Style> = {
  Handwritten: { font: 'Italianno', size: 190, color: '#ffffff', shadow: soft() },
  Bold: { font: 'Anton', size: 150, caps: 'upper', color: '#ffffff', shadow: soft(), unit: { type: 'pop', dur: 0.18 } },
  Neon: { font: 'Tilt Neon', size: 130, color: '#fff2fb', shadow: { color: '#ff2ea6', a: 1, blur: 46, x: 0, y: 0 }, loop: { type: 'beat', amount: 1, speed: 1 } },
  Karaoke: { font: 'Montserrat', weight: 800, size: 96, color: '#ffffff', accent: '#ffd83d', reveal: 'karaoke', border: { w: 5, color: '#000000' } },
  Subtitle: { font: 'Poppins', weight: 600, size: 72, color: '#ffffff', reveal: 'all', box: { a: 0.72, color: '#000000', pad: 26, radius: 18 }, in: { type: 'fade', dur: 0.12 } },
  Typewriter: { font: 'Special Elite', size: 92, color: '#ffffff', shadow: soft(), reveal: 'letter', unit: { type: 'none', dur: 0.05 }, flow: false, in: { type: 'none', dur: 0.15 } },
  Cinema: { font: 'Cormorant Garamond', weight: 500, italic: true, size: 120, color: '#fff6e4', shadow: soft(0.7), reveal: 'word', unit: { type: 'fade', dur: 0.4 } },
  'One word': { font: 'Bebas Neue', size: 260, caps: 'upper', color: '#ffe14a', border: { w: 8, color: '#000000' }, reveal: 'single', unit: { type: 'zoom', dur: 0.14 } },
};

// Points as [share of the clip, speed]. Speeds are scaled so the clip still shows the same piece of video in the same time.
export const RAMPS: Record<string, [at: number, speed: number][]> = {
  'Fast, slow, fast': [[0, 2.5], [0.4, 0.45], [0.6, 0.45], [1, 2.5]],
  'Slow in the middle': [[0, 1.6], [0.3, 1.6], [0.4, 0.35], [0.65, 0.35], [0.75, 1.6], [1, 1.6]],
  'Rush in': [[0, 3.5], [0.45, 0.7], [1, 0.7]],
  'Rush out': [[0, 0.7], [0.55, 0.7], [1, 3.5]],
};
