// One-click looks for text and pictures, and speed ramps for video.

import type { Amounts } from './fx.ts';
import type { TextClip, VisualClip } from './types.ts';

type Style = Partial<Pick<TextClip, 'font' | 'weight' | 'italic' | 'color' | 'accent' | 'gradient' | 'color2' | 'caps' | 'align' | 'spacing' | 'leading' | 'reveal' | 'unit' | 'flow' | 'size' | 'border' | 'box' | 'shadow' | 'loop' | 'in' | 'out' | 'leave' | 'curve'>> & { effects?: Partial<Amounts> };
const soft = (a = 0.6) => ({ color: '#000000', a, blur: 24, x: 0, y: 4 });

export const TEXT_STYLES: Record<string, Style> = {
  Handwritten: { font: 'Italianno', size: 190, color: '#ffffff', shadow: soft() },
  Bold: { font: 'Anton', size: 150, caps: 'upper', color: '#ffffff', shadow: soft(), unit: { type: 'pop', dur: 0.18 } },
  Neon: { font: 'Tilt Neon', size: 130, color: '#fff2fb', shadow: { color: '#ff2ea6', a: 1, blur: 46, x: 0, y: 0 }, loop: { type: 'beat', amount: 1, speed: 1 } },
  Karaoke: { font: 'Montserrat', weight: 800, size: 96, color: '#ffffff', accent: '#ffd83d', reveal: 'karaoke', border: { w: 5, color: '#000000' } },
  Subtitle: { font: 'Poppins', weight: 600, size: 72, color: '#ffffff', reveal: 'all', box: { a: 0.72, color: '#000000', pad: 26, radius: 18, same: false }, in: { type: 'fade', dur: 0.12 } },
  Typewriter: { font: 'Special Elite', size: 92, color: '#ffffff', shadow: soft(), reveal: 'letter', unit: { type: 'none', dur: 0.05 }, flow: false, in: { type: 'none', dur: 0.15 } },
  Cinema: { font: 'Cormorant Garamond', weight: 500, italic: true, size: 120, color: '#fff6e4', shadow: soft(0.7), reveal: 'word', unit: { type: 'fade', dur: 0.4 } },
  'One word': { font: 'Bebas Neue', size: 260, caps: 'upper', color: '#ffe14a', border: { w: 8, color: '#000000' }, reveal: 'single', unit: { type: 'zoom', dur: 0.14 } },
  Rise: { font: 'Montserrat', weight: 800, size: 104, color: '#ffffff', shadow: soft(), reveal: 'letter', unit: { type: 'maskUp', dur: 0.35, gap: 0.03 }, leave: { type: 'maskDown', dur: 0.25, gap: 0.015 }, in: { type: 'none', dur: 0.15 }, out: { type: 'none', dur: 0.2 }, flow: false },
  Glitch: { font: 'Rubik Mono One', size: 84, caps: 'upper', color: '#ffffff', unit: { type: 'glitch', dur: 0.3 }, effects: { glitch: 28, split: 22 }, out: { type: 'glitch', dur: 0.25 } },
  Wavy: { font: 'Pacifico', size: 110, color: '#fff3b0', shadow: soft(), loop: { type: 'wave', amount: 1, speed: 1 }, unit: { type: 'elastic', dur: 0.5 } },
  Slam: { font: 'Anton', size: 190, caps: 'upper', color: '#ffffff', shadow: soft(), unit: { type: 'slam', dur: 0.22 } },
  'VHS tape': { font: 'Courier Prime', weight: 700, size: 92, caps: 'upper', color: '#f4f4ff', effects: { vhs: 60, scan: 30, glow: 25 }, reveal: 'letter', unit: { type: 'none', dur: 0.05 }, flow: false },
  Arch: { font: 'Righteous', size: 104, color: '#ffb3d1', border: { w: 5, color: '#3b1030' }, curve: 45, unit: { type: 'swing', dur: 0.6 }, flow: false },
  Fisheye: { font: 'Inter', weight: 800, size: 130, color: '#ffffff', shadow: soft(), leading: 0.9, effects: { bulge: 70 }, unit: { type: 'grow', dur: 0.2 } },
};

// Several effects at once.
export const EFFECT_SETS: Record<string, [set: Partial<Amounts>, move?: VisualClip['fxMove']]> = {
  VHS: [{ vhs: 65, scan: 35, grain: 30 }], 'Old film': [{ film: 85, grain: 45, vignette: 55 }], Dream: [{ glow: 40, bokeh: 55, warm: 15 }], 'Golden hour': [{ leak: 65, warm: 45, glow: 15 }],
  'Glitch out': [{ glitch: 65, split: 25 }], 'Neon city': [{ neon: 85, glow: 45 }], Comic: [{ poster: 55, dots: 55, sharpen: 40 }], 'Rainy day': [{ rain: 70, warm: -40, vignette: 40 }],
  'Bass hit': [{ zoomblur: 55, split: 55, shake: 45 }, 'beat'], 'Flash beat': [{ rays: 80, glow: 60 }, 'beat'], Trippy: [{ kaleido: 45, wave: 40 }], Poster: [{ duotone: 100, grain: 25 }],
};

// Points as [share of the clip, speed]. Speeds are scaled so the clip still shows the same piece of video in the same time.
export const RAMPS: Record<string, [at: number, speed: number][]> = {
  'Fast, slow, fast': [[0, 2.5], [0.4, 0.45], [0.6, 0.45], [1, 2.5]],
  'Slow in the middle': [[0, 1.6], [0.3, 1.6], [0.4, 0.35], [0.65, 0.35], [0.75, 1.6], [1, 1.6]],
  'Rush in': [[0, 3.5], [0.45, 0.7], [1, 0.7]],
  'Rush out': [[0, 0.7], [0.55, 0.7], [1, 3.5]],
};
