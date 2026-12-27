import type { CanvasSink } from 'mediabunny';

export type AnimName = 'none' | 'blur' | 'fade' | 'pop' | 'zoom' | 'rise' | 'whipL' | 'whipR' | 'drop' | 'bounce' | 'spin';
export type LoopName = 'none' | 'float' | 'pulse' | 'wiggle' | 'sway' | 'jitter' | 'shake' | 'spin' | 'beat';
export type TransName = 'none' | 'dissolve' | 'flash' | 'black' | 'push' | 'pushUp' | 'zoom' | 'spin' | 'blur';
export type Ease = 'smooth' | 'linear' | 'in' | 'out' | 'back' | 'hold';
export type Reveal = 'word' | 'letter' | 'single' | 'karaoke' | 'all';
export type Pose = Partial<Record<'x' | 'y' | 's' | 'r' | 'a' | 'b', number>>; // offset, scale, rotation, alpha, blur

export interface Word { w: string; t: number; br?: boolean; color?: string; size?: number } // t: seconds after the clip starts; br: line break follows; size: 1 is normal
export interface Keyframe { t: number; v: number; e?: Ease } // e: curve from here to the next one, smooth if missing
export type Animatable = 'x' | 'y' | 'size' | 'rot' | 'opacity' | 'volume' | 'speed';
export type Blend = 'source-over' | 'multiply' | 'screen' | 'overlay' | 'soft-light' | 'darken' | 'lighten' | 'color-dodge' | 'difference';

interface BaseClip { id: string; track: string; start: number; dur: number; off: boolean;
  offset: number; speed: number; // where in the source the clip starts, and how fast it runs (audio, video and GIFs)
  link?: string; // clips with the same link are selected, moved, trimmed and split together
  keys: Partial<Record<Animatable, Keyframe[]>>;
}
export interface VisualClip extends BaseClip {
  x: number; y: number; size: number; rot: number; opacity: number; blend: Blend;
  in: { type: AnimName; dur: number }; out: { type: AnimName; dur: number };
  loop: { type: LoopName; amount: number; speed: number };
  mblur: number;
  shadow: { color: string; a: number; blur: number; x: number; y: number };
  border: { w: number; color: string };
}
export interface ImageClip extends VisualClip {
  type: 'image'; asset: string; // a picture or a video
  below?: boolean; // adjustment clip: its picture is everything on the layers under it
  trans: { type: TransName; dur: number }; // how it takes over from the clip before it on the track
  backdrop: boolean; // fill the frame behind it with a blurred copy
  effects: { blur: number; glow: number; split: number; grain: number; vignette: number; warm: number };
  key: { on: boolean; color: string; range: number; soft: number }; // green screen
  flip: boolean; radius: number;
  crop: { l: number; t: number; r: number; b: number };
  fx: { brightness: number; contrast: number; saturate: number; hue: number; grayscale: number; sepia: number };
}
export interface TextClip extends VisualClip {
  type: 'text'; lyric: boolean; words: Word[];
  font: string; weight: number; italic: boolean; color: string; accent: string;
  gradient: boolean; color2: string; caps: 'none' | 'upper' | 'lower';
  box: { a: number; color: string; pad: number; radius: number };
  align: 'left' | 'center' | 'right'; spacing: number; leading: number; wrap: number;
  reveal: Reveal; unit: { type: AnimName; dur: number }; flow: boolean;
}
export interface AudioClip extends BaseClip { type: 'audio'; asset: string; volume: number; pan: number; fadeIn: number; fadeOut: number; low: number; mid: number; high: number; reverb: number }
export type Clip = ImageClip | TextClip | AudioClip;
export type ClipOf<T extends Clip['type']> = Extract<Clip, { type: T }>;

export type TrackKind = 'visual' | 'audio';
export interface Track { id: string; name: string; kind: TrackKind; muted: boolean; locked: boolean; solo: boolean; volume: number }

export interface Project {
  v: 1; name: string; w: number; h: number; fps: number;
  bg: { c1: string; c2: string; angle: number };
  range: [number, number] | null; markers: number[];
  media: string[]; // asset ids in the media pool
  tracks: Track[]; // top layer first
  clips: Clip[];
  caption: string; // text to post with the reel
}

export interface StoredAsset { id: string; name: string; type: 'audio' | 'image' | 'video'; blob: Blob }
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
