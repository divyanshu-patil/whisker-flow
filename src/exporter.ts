import type { AudioEncodingConfig } from 'mediabunny';
import { render, scheduleAudio, projectEnd } from './engine.ts';
import { ensureFonts } from './fonts.ts';
import { VideoFrames } from './video.ts';
import type { Assets, Project } from './types.ts';

export interface RenderSettings { short: number; fps: number; quality: number; wholeTimeline: boolean; audio: boolean }

export const outSize = (p: Project, short: number) => {
  const k = short / Math.min(p.w, p.h), even = (v: number) => Math.round(v * k / 2) * 2;
  return [even(p.w), even(p.h)] as const;
};
export const renderSpan = (p: Project, whole: boolean): [number, number] => (whole || !p.range ? [0, projectEnd(p)] : p.range);

export const bitrateOf = (p: Project, o: RenderSettings) => { const [w, h] = outSize(p, o.short); return Math.round(w * h * o.fps * o.quality); };

// One frame as a JPEG, for the reel's cover.
export async function exportStill(p: Project, assets: Assets, t: number) {
  const [w, h] = outSize(p, 1080), canvas = new OffscreenCanvas(w, h), frames = new VideoFrames(Infinity);
  try {
    await Promise.all([ensureFonts(p.clips), frames.load(p, t, assets, p.fps)]);
    render(canvas.getContext('2d', { alpha: false })!, p, t, assets, frames);
    return await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
  } finally { frames.dispose(); }
}

// Encoders open with a little silence, which MP4 files normally hide with an edit list. Instagram asks for files without
// one, so find out how long the silence is and let it stand in for the first moments of sound (44 ms on a Mac).
async function leadIn(mb: typeof import('mediabunny'), config: AudioEncodingConfig) {
  let first = 0;
  const out = new mb.Output({ format: new mb.Mp4OutputFormat(), target: new mb.BufferTarget() });
  const probe = new mb.AudioBufferSource({ ...config, onEncodedPacket: p => { first = Math.min(first, p.timestamp); } });
  out.addAudioTrack(probe);
  await out.start(); await probe.add(new AudioBuffer({ length: 9600, numberOfChannels: 2, sampleRate: 48000 })); await out.finalize();
  return Math.round(-first * 48000);
}

// Frame by frame, not a screen recording: slow machines take longer but never drop frames.
export async function exportVideo(p: Project, assets: Assets, o: RenderSettings, signal: AbortSignal, onProgress: (v: number) => void) {
  if (!('VideoEncoder' in window)) throw new Error('This browser cannot export video. Use a current version of Chrome or Edge.');
  const mb = await import('mediabunny');
  const [from, to] = renderSpan(p, o.wholeTimeline), [w, h] = outSize(p, o.short), total = Math.ceil((to - from) * o.fps - 1e-6);
  await ensureFonts(p.clips);
  signal.throwIfAborted();

  const clear = !!p.bg.none, canvas = new OffscreenCanvas(w, h), ctx = canvas.getContext('2d', { alpha: clear })!;
  const bitrate = bitrateOf(p, o), frames = new VideoFrames(Infinity);
  const codec = await mb.getFirstEncodableVideoCodec(clear ? ['vp9', 'vp8'] : ['avc', 'hevc', 'vp9'], // MP4 has no transparency
    { width: w, height: h, bitrate });
  if (!codec) throw new Error('This computer cannot encode video at that size. Try a lower resolution.');
  const target = new mb.BufferTarget(), out = new mb.Output({ format: clear ? new mb.WebMOutputFormat() : new mb.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  const video = new mb.CanvasSource(canvas, { codec, bitrate, keyFrameInterval: 2, alpha: clear ? 'keep' : 'discard' });
  out.addVideoTrack(video, { frameRate: o.fps });

  const mix = new OfflineAudioContext(2, Math.ceil((to - from) * 48000), 48000);
  let sound = async () => {};
  if (o.audio && scheduleAudio(mix, mix.destination, p, assets, from).count) {
    const mixed = await mix.startRendering();
    const audioCodec = await mb.getFirstEncodableAudioCodec(clear ? ['opus'] : ['aac', 'opus'], { numberOfChannels: 2, sampleRate: 48000, bitrate: 192000 });
    if (!audioCodec) throw new Error('This browser cannot encode audio. Turn off Export audio to render without sound.');
    const config = { codec: audioCodec, bitrate: 192000 }, lead = Math.min(mixed.length - 1, await leadIn(mb, config));
    const rest = new AudioBuffer({ length: mixed.length - lead, numberOfChannels: 2, sampleRate: 48000 });
    for (const ch of [0, 1]) rest.copyToChannel(mixed.getChannelData(ch).subarray(lead), ch);
    const track = new mb.AudioSampleSource(config);
    out.addAudioTrack(track);
    sound = async () => {
      for (const s of mb.AudioSample.fromAudioBuffer(rest, lead / 48000)) { await track.add(s); s.close(); }
      track.close();
    };
  }
  try {
    await out.start();
    const audioDone = sound();
    audioDone.catch(() => {}); // reported by the await below
    for (let i = 0; i < total; i++) {
      signal.throwIfAborted();
      const t = from + i / o.fps;
      await frames.load(p, t, assets, o.fps);
      render(ctx, p, t, assets, frames);
      await video.add(i / o.fps, 1 / o.fps);
      if (i % 5 === 0) { onProgress(i / total); await new Promise(r => setTimeout(r)); }
    }
    video.close(); await audioDone; await out.finalize();
  } catch (e) { await out.cancel().catch(() => {}); throw e; } finally { frames.dispose(); }
  return new Blob([target.buffer!], { type: clear ? 'video/webm' : 'video/mp4' });
}
