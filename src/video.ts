// Reading video files. Preview and render share VideoFrames, so both show the same source frame.

import type { CanvasSink, InputAudioTrack, WrappedCanvas } from 'mediabunny';
import { isShown, leaving, sourceTime, tailOf } from './engine.ts';
import type { Assets, Frames, ImageClip, Project, VideoAsset } from './types.ts';

export const NO_PICTURE = 'no picture';

export async function openVideo(blob: Blob): Promise<Omit<VideoAsset, 'id' | 'name' | 'type' | 'blob' | 'peaks'>> {
  const { ALL_FORMATS, AudioBufferSink, BlobSource, CanvasSink, Input } = await import('mediabunny');

  // Every piece goes where its timestamp says, so sound that starts late or has gaps stays in sync.
  const readSound = async (track: InputAudioTrack) => {
    const dur = await track.computeDuration();
    let out: AudioBuffer | undefined, next = 0;
    for await (const { buffer: b, timestamp } of new AudioBufferSink(track).buffers()) {
      out ??= new AudioBuffer({ length: Math.max(1, Math.ceil(dur * b.sampleRate)), numberOfChannels: b.numberOfChannels, sampleRate: b.sampleRate });
      let at = Math.round(timestamp * b.sampleRate);
      if (Math.abs(at - next) < b.sampleRate * 0.02) at = next; // WebM rounds to milliseconds, which would click
      const skip = Math.max(0, -at);
      if (skip < b.length && at < out.length) for (let ch = 0; ch < out.numberOfChannels; ch++) out.copyToChannel(b.getChannelData(ch).subarray(skip), ch, at + skip);
      next = at + b.length;
    }
    return out;
  };

  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  const track = await input.getPrimaryVideoTrack(), audio = await input.getPrimaryAudioTrack();
  if (!track) throw new Error(NO_PICTURE);
  if (!(await track.canDecode())) throw new Error('This browser cannot decode the video.');
  const [w, h, dur, first, alpha] = await Promise.all([track.getDisplayWidth(), track.getDisplayHeight(), track.computeDuration(), track.getFirstTimestamp(), track.canBeTransparent()]);
  const sink = (maxSide: number) => {
    const k = maxSide / Math.max(w, h);
    return new CanvasSink(track, { alpha, poolSize: 3, ...(k < 1 && { width: Math.round(w * k) }) });
  };
  const poster = await sink(320).getCanvas(Math.max(first, Math.min(1, dur / 2)));
  if (!poster) throw new Error('The video has no frames.');
  const png = await new Promise<Blob | null>(ok => (poster.canvas as HTMLCanvasElement).toBlob(ok));
  const buffer = audio && await audio.canDecode() ? await readSound(audio).catch(() => undefined) : undefined;
  return { url: png ? URL.createObjectURL(png) : '', w, h, dur, sink, buffer, lostSound: !!audio && !buffer };
}

// next: undefined before the first read, null at the end of the file. from: earliest time `now` is right for.
interface Reader { asset: VideoAsset; sink: CanvasSink; it?: AsyncGenerator<WrappedCanvas, void>; now?: WrappedCanvas; next?: WrappedCanvas | null; from: number; want: number; job?: Promise<void>; closed: boolean }

// One decoder per clip on screen. Moving forwards reads on; jumping back or far ahead starts again from the nearest key frame.
export class VideoFrames implements Frames {
  #readers = new Map<string, Reader>();
  #maxSide: number;
  #onFrame: () => void;
  constructor(maxSide: number, onFrame = () => {}) { this.#maxSide = maxSide; this.#onFrame = onFrame; }

  get = (clip: string) => this.#readers.get(clip)?.now;

  // Bring every video clip visible at time t to its frame. Await it for exact frames, or do not and draw what is ready.
  // ahead: also open clips starting within this many seconds, so a cut does not flash.
  async load(p: Project, t: number, assets: Assets, fps: number, ahead = 0) {
    const shown = new Set(p.tracks.filter(k => !k.muted).map(k => k.id)), jobs = new Map<string, Promise<void>>(), next = leaving(p);
    for (const c of p.clips) {
      const tail = tailOf(next.get(c.id));
      if (c.type !== 'image' || !isShown(p, c) || !shown.has(c.track) || t < c.start - ahead || t >= c.start + c.dur + tail) continue;
      const a = assets.get(c.asset);
      if (a?.type === 'video') jobs.set(c.id, this.#seek(c, a, sourceTime(c, t, fps, tail)));
    }
    for (const id of this.#readers.keys()) if (!jobs.has(id)) this.#close(id);
    await Promise.all(jobs.values());
  }
  dispose() { for (const id of this.#readers.keys()) this.#close(id); }

  #close(id: string) {
    const r = this.#readers.get(id)!;
    r.closed = true; r.it?.return().catch(() => {});
    this.#readers.delete(id);
  }
  #seek(c: ImageClip, asset: VideoAsset, s: number) {
    if (this.#readers.has(c.id) && this.#readers.get(c.id)!.asset !== asset) this.#close(c.id);
    let r = this.#readers.get(c.id);
    if (!r) this.#readers.set(c.id, r = { asset, sink: asset.sink(this.#maxSide), from: 0, want: s, closed: false });
    const reader = r;
    reader.want = s; // a running job picks up the newest request and skips the ones in between
    return (reader.job ??= this.#run(reader).finally(() => { reader.job = undefined; }));
  }
  async #run(r: Reader) {
    const pull = async () => (await r.it!.next()).value ?? null;
    const show = (f: WrappedCanvas) => { r.now = f; this.#onFrame(); };
    try {
      while (!r.closed) {
        const s = r.want;
        if (!r.it || s < r.from || s > (r.next?.timestamp ?? s) + 1) {
          r.it?.return().catch(() => {});
          r.it = r.sink.canvases(s); r.from = s;
          const f = await pull();
          if (r.closed) return;
          if (f) { r.from = Math.min(s, f.timestamp); show(f); }
          r.next = f && await pull();
        } else if (r.next && s >= r.next.timestamp) {
          r.from = r.next.timestamp; show(r.next);
          r.next = await pull();
        } else return;
      }
    } catch (e) { r.it = undefined; if (!r.closed) throw e; }
  }
}
