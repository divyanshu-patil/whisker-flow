import { render, scheduleAudio, projectEnd } from './engine.ts';
import { ensureFonts } from './fonts.ts';
import type { Assets, Project } from './types.ts';

export interface RenderSettings { short: number; fps: number; quality: number; wholeTimeline: boolean; audio: boolean }

export const outSize = (p: Project, short: number) => {
  const k = short / Math.min(p.w, p.h), even = (v: number) => Math.round(v * k / 2) * 2;
  return [even(p.w), even(p.h)] as const;
};
export const renderSpan = (p: Project, whole: boolean): [number, number] => (whole || !p.range ? [0, projectEnd(p)] : p.range);

// Frame by frame, not a screen recording: slow machines take longer but never drop frames.
export async function exportVideo(p: Project, assets: Assets, o: RenderSettings, signal: AbortSignal, onProgress: (v: number) => void) {
  if (!('VideoEncoder' in window)) throw new Error('This browser cannot export video. Use a current version of Chrome or Edge.');
  const mb = await import('mediabunny');
  const [from, to] = renderSpan(p, o.wholeTimeline), [w, h] = outSize(p, o.short), total = Math.ceil((to - from) * o.fps - 1e-6);
  await ensureFonts(p.clips);
  signal.throwIfAborted();

  const canvas = new OffscreenCanvas(w, h), ctx = canvas.getContext('2d', { alpha: false })!;
  const bitrate = Math.round(w * h * o.fps * o.quality);
  const codec = await mb.getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9'], { width: w, height: h, bitrate });
  if (!codec) throw new Error('This computer cannot encode video at that size. Try a lower resolution.');
  const target = new mb.BufferTarget(), out = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  const video = new mb.CanvasSource(canvas, { codec, bitrate, keyFrameInterval: 2 });
  out.addVideoTrack(video, { frameRate: o.fps });

  const mix = new OfflineAudioContext(2, Math.ceil((to - from) * 48000), 48000);
  let sound = async () => {};
  if (o.audio && scheduleAudio(mix, mix.destination, p, assets, from).count) {
    const mixed = await mix.startRendering();
    const audioCodec = await mb.getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: 2, sampleRate: 48000, bitrate: 192000 });
    if (!audioCodec) throw new Error('This browser cannot encode audio. Turn off Export audio to render without sound.');
    const track = new mb.AudioBufferSource({ codec: audioCodec, bitrate: 192000 });
    out.addAudioTrack(track);
    sound = async () => { await track.add(mixed); track.close(); };
  }
  try {
    await out.start();
    const audioDone = sound();
    audioDone.catch(() => {}); // reported by the await below
    for (let i = 0; i < total; i++) {
      signal.throwIfAborted();
      render(ctx, p, from + i / o.fps, assets);
      await video.add(i / o.fps, 1 / o.fps);
      if (i % 5 === 0) { onProgress(i / total); await new Promise(r => setTimeout(r)); }
    }
    video.close(); await audioDone; await out.finalize();
  } catch (e) { await out.cancel().catch(() => {}); throw e; }
  return new Blob([target.buffer!], { type: 'video/mp4' });
}
