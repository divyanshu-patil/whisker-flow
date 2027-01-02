import type { CanvasSink } from 'mediabunny';

export type AnimName = 'none' | 'blur' | 'fade' | 'pop' | 'zoom' | 'rise' | 'whipL' | 'whipR' | 'drop' | 'bounce' | 'spin'
  | 'maskUp' | 'maskDown' | 'wipe' | 'flip' | 'turn' | 'stretch' | 'elastic' | 'swing' | 'skew' | 'slam' | 'grow' | 'flicker' | 'glitch' | 'puff' | 'own'; // own: made by hand, see Motion
export type LoopName = 'none' | 'float' | 'pulse' | 'wiggle' | 'sway' | 'jitter' | 'shake' | 'spin' | 'beat' | 'wave' | 'drift' | 'heartbeat' | 'flicker';
export type TransName = 'none' | 'dissolve' | 'flash' | 'black' | 'push' | 'pushUp' | 'zoom' | 'spin' | 'blur'
  | 'pushRight' | 'pushDown' | 'wipe' | 'iris' | 'rush' | 'glitch' | 'pixels' | 'swirl' | 'ripple' | 'leak' | 'shake' | 'letters' | 'smooth';
export type Ease = 'smooth' | 'linear' | 'in' | 'out' | 'back' | 'elastic' | 'bounce' | 'hold';
export type EffectName = 'glow' | 'rays' | 'leak' | 'bokeh' | 'sparkle' | 'strobe' | 'blur' | 'zoomblur' | 'shake' | 'split' | 'sharpen' | 'vignette' | 'vhs' | 'glitch' | 'scan' | 'film' | 'grain'
  | 'wave' | 'ripple' | 'swirl' | 'bulge' | 'mirror' | 'tiles' | 'kaleido' | 'pixels' | 'warm' | 'duotone' | 'poster' | 'thermal' | 'invert' | 'neon' | 'sketch' | 'dots' | 'snow' | 'rain';
export type MaskName = 'none' | 'circle' | 'box' | 'heart' | 'star' | 'strip' | 'half';
export type Reveal = 'word' | 'letter' | 'single' | 'karaoke' | 'all';
// x, y: offset. h: offset in heights of the thing itself. s, sx, sy: scale. r: rotation. a: alpha. b: blur.
// wipe: how much of it shows, from its left. sweep, iris: the same for the whole frame, from the left or as a circle.
export interface Pose extends Partial<Record<'x' | 'y' | 'h' | 's' | 'sx' | 'sy' | 'r' | 'skew' | 'a' | 'b' | 'wipe' | 'sweep' | 'iris', number>> {
  cut?: boolean; // only show it inside the place where it comes to rest
  fx?: Partial<Record<EffectName, number>>;
}
// An animation in or out. amount: strength, 1 is as designed. ease: curve it runs along. gap: seconds between one letter and the next.
export interface Motion { type: AnimName; dur: number; amount?: number; ease?: Ease; gap?: number; own?: OwnPose }
export type OwnPose = Record<'x' | 'y' | 'h' | 's' | 'sx' | 'sy' | 'r' | 'skew' | 'a' | 'b', number> & { cut: boolean }; // where a hand-made animation starts from

// sx, sy: width and height. skew: lean in degrees. px, py: the pivot it scales and turns around, from its middle, in font sizes.
export interface Shape { sx: number; sy: number; skew: number; px: number; py: number }
// x, y, r: moved and turned from its place in the line
export interface Word extends Partial<Shape> { w: string; t: number; br?: boolean; color?: string; size?: number; in?: Motion; out?: Motion; x?: number; y?: number; r?: number } // t: seconds after the clip starts; br: line break follows; size: 1 is normal; in, out: its own animation instead of the clip's
export interface Keyframe { t: number; v: number; e?: Ease } // e: curve from here to the next one, smooth if missing
export type Animatable = 'x' | 'y' | 'size' | 'rot' | 'opacity' | 'volume' | 'speed';
export type Blend = 'source-over' | 'multiply' | 'screen' | 'overlay' | 'soft-light' | 'darken' | 'lighten' | 'color-dodge' | 'difference'
  | 'lighter' | 'hard-light' | 'color-burn' | 'exclusion' | 'hue' | 'saturation' | 'color' | 'luminosity';

interface BaseClip { id: string; track: string; start: number; dur: number; off: boolean;
  offset: number; speed: number; // where in the source the clip starts, and how fast it runs (audio, video and GIFs)
  link?: string; // clips with the same link are selected, moved, trimmed and split together
  keys: Partial<Record<Animatable, Keyframe[]>>;
}
export interface VisualClip extends BaseClip {
  x: number; y: number; size: number; rot: number; opacity: number; blend: Blend;
  in: Motion; out: Motion;
  trans: { type: TransName; dur: number }; // how it takes over from the clip before it on the track
  effects: Record<EffectName, number>; fxMove: 'steady' | 'beat' | 'up' | 'down'; // up, down: effects grow or fade over the clip
  tone: { dark: string; light: string }; // for the two-colour effect
  loop: { type: LoopName; amount: number; speed: number };
  mblur: number;
  shadow: { color: string; a: number; blur: number; x: number; y: number };
  border: { w: number; color: string };
}
export type CutPoint = [x: number, y: number, keep: 0 | 1]; // x and y as parts of the picture
export interface ImageClip extends VisualClip {
  cut?: { from: string; auto: boolean; points: CutPoint[] }; // its asset is a cutout of the picture `from`
  again?: boolean; // put here by Sync to lyrics because there were too few pictures; the next sync replaces it
  type: 'image'; asset: string; // a picture or a video
  sx: number; sy: number; // stretched width and height
  below?: boolean; // adjustment clip: its picture is everything on the layers under it
  backdrop: boolean; // fill the frame behind it with a blurred copy
  mask: { type: MaskName; size: number; x: number; y: number; turn: number; soft: number; flip: boolean };
  key: { on: boolean; color: string; range: number; soft: number }; // green screen
  flip: boolean; radius: number;
  crop: { l: number; t: number; r: number; b: number };
  fx: { brightness: number; contrast: number; saturate: number; hue: number; grayscale: number; sepia: number };
}
export interface TextClip extends VisualClip, Shape { // its x and y say where the pivot is
  type: 'text'; lyric: boolean; words: Word[];
  line?: string; // the lyric was too long and got split: parts of one line share this
  font: string; weight: number; italic: boolean; color: string; accent: string;
  gradient: boolean; color2: string; caps: 'none' | 'upper' | 'lower';
  box: { a: number; color: string; pad: number; radius: number; same: boolean }; // same: as large as the largest lyric needs
  align: 'left' | 'center' | 'right'; spacing: number; leading: number; wrap: number;
  reveal: Reveal; unit: Motion; leave: Motion; flow: boolean; // unit, leave: each word or letter coming in and going out
  curve: number; // bends the line: 100 is half a circle
  keep: { ease: Ease; in: Motion; out: Motion; blur: number; warp: number; spring: number }; // for the transition that keeps letters: how those travel, how new ones arrive, and how the old text's other ones leave. blur, warp: how much halfway through a morph. spring: how far it swings back after
}
export interface AudioClip extends BaseClip { type: 'audio'; asset: string; volume: number; pan: number; fadeIn: number; fadeOut: number; low: number; mid: number; high: number; reverb: number }
export type Clip = ImageClip | TextClip | AudioClip;
export type ClipOf<T extends Clip['type']> = Extract<Clip, { type: T }>;

export type TrackKind = 'visual' | 'audio';
export interface Track { id: string; name: string; kind: TrackKind; muted: boolean; locked: boolean; solo: boolean; volume: number }

export interface Project {
  v: 1; name: string; w: number; h: number; fps: number;
  bg: { c1: string; c2: string; angle: number; none?: boolean }; // none: transparent, and only text is shown
  range: [number, number] | null; markers: number[];
  end?: number; // where the video ends, if marked by hand. Otherwise it ends with the last clip
  media: string[]; // asset ids in the media pool
  tracks: Track[]; // top layer first
  clips: Clip[];
  caption: string; // text to post with the reel
  maxChars?: number; // longest lyric to show at a time, in characters. 0 or missing: no limit
}

export interface StoredAsset { project?: string; id: string; // project: the one it was imported into
  name: string; type: 'audio' | 'image' | 'video'; blob: Blob }
export interface AudioAsset extends StoredAsset { type: 'audio'; buffer: AudioBuffer; peaks: Float32Array; dur: number }
export interface ImageAsset extends StoredAsset {
  type: 'image'; url: string; img: HTMLImageElement; w: number; h: number;
  frames?: { img: ImageBitmap; end: number }[]; loop: number;
}
export interface VideoAsset extends StoredAsset {
  type: 'video'; url: string; w: number; h: number; dur: number; // url: poster picture
  sink: (maxSide: number) => CanvasSink; // opens a decoder
  buffer?: AudioBuffer; peaks?: Float32Array; lostSound: boolean; // lostSound: it has sound this browser cannot decode
}
export type Asset = AudioAsset | ImageAsset | VideoAsset;
// The decoded picture each video clip is showing, by clip id.
export interface Frames { get: (clip: string) => { canvas: HTMLCanvasElement | OffscreenCanvas; timestamp: number } | undefined }
export type Assets = Map<string, Asset>;
