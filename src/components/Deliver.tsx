import { useMemo, useState } from 'react';
import { bounds, isCovered } from '../engine.ts';
import { bitrateOf, outSize, renderSpan, type RenderSettings } from '../exporter.ts';
import { formatTimecode } from '../timecode.ts';
import { byStart, editOne, fileName, saveCover, seek, select, setUi, startRender, toast, useStore, type RenderJob } from '../store.ts';
import type { Project, TextClip } from '../types.ts';

const isReel = (p: Project) => p.w * 16 === p.h * 9;
const count = (n: number, thing: string) => `${n} ${thing}${n === 1 ? '' : 's'}`;

// Text that lands under Instagram's own caption, name or buttons.
function coveredText(p: Project) {
  const ctx = new OffscreenCanvas(p.w, p.h).getContext('2d')!, shown = new Set(p.tracks.filter(t => !t.muted).map(t => t.id));
  return p.clips.filter((c): c is TextClip => c.type === 'text' && !c.off && shown.has(c.track))
    .filter(c => { const b = bounds(ctx, c, c.start + c.dur / 2, new Map()); return b && isCovered(b, p.w, p.h); }).sort(byStart);
}

// Limits from Meta's Reel specifications (developers.facebook.com, IG User Media reference), read December 2026.
// Three minutes is what guides give for posting in the app; Meta's own page does not state it, hence "may".
const ReelCheck = ({ p, o, length }: { p: Project; o: RenderSettings; length: number }) => {
  const key = JSON.stringify([p.w, p.h, p.tracks, p.clips.filter(c => c.type === 'text')]), hidden = useMemo(() => coveredText(p), [key]);
  const [w] = outSize(p, o.short), rate = bitrateOf(p, o) / 1e6, size = (rate + 0.192) * length / 8;
  const checks: [ok: boolean, text: string][] = [
    [isReel(p), isReel(p) ? 'Fills the screen at 9:16' : 'Not 9:16, so Instagram will crop it or add bars'],
    length < 3 ? [false, 'Shorter than 3 seconds, which Instagram does not accept'] : length > 900 ? [false, 'Longer than 15 minutes, which Instagram does not accept']
      : length > 180 ? [false, 'Longer than 3 minutes. The Instagram app may refuse it'] : [true, 'Length is fine'],
    size > 300 ? [false, `About ${Math.round(size)} MB. The limit is 300 MB, so lower the quality`] : [true, `About ${Math.max(1, Math.round(size))} MB, under the 300 MB limit`],
    ...(w > 1920 ? [[false, 'Wider than 1920 pixels. Choose a lower resolution'] as [boolean, string]] : []),
    ...(rate > 25 ? [[false, 'Over 25 Mbps. Choose a lower quality or frame rate'] as [boolean, string]] : []),
  ];
  return (
    <ul className="checks" aria-label="Reels check">
      {checks.map(([ok, text]) => <li key={text} className={ok ? '' : 'bad'}><b>{ok ? '✓' : '!'}</b><span>{text}</span></li>)}
      {isReel(p) && (
        <li className={hidden.length ? 'bad' : ''}><b>{hidden.length ? '!' : '✓'}</b>
          <span>{hidden.length ? `${count(hidden.length, 'text clip')} partly under Instagram's caption or buttons` : 'No text under Instagram\'s caption or buttons'}</span>
          {hidden[0] && <button onClick={() => { const c = hidden[0]; seek(c.start + c.dur / 2); select([c.id]); setUi({ page: 'edit', safe: true }); }}>Show</button>}</li>
      )}
    </ul>
  );
};

const Deliver = () => {
  const S = useStore(), p = S.project, [name, setName] = useState<string | null>(null);
  const [o, setO] = useState<RenderSettings>({ short: 1080, fps: p.fps, quality: 0.14, wholeTimeline: !p.range, audio: true });
  const set = (patch: Partial<RenderSettings>) => setO({ ...o, ...patch }), [a, b] = renderSpan(p, o.wholeTimeline), full = renderSpan(p, true)[1];
  const busy = S.jobs.some(j => j.status === 'rendering'), tags = p.caption.match(/#[\p{L}\p{N}_]+/gu)?.length ?? 0;
  return (
    <aside id="left" className="panel">
      <div className="tabs"><h2>Render settings</h2></div>
      <div className="scroll pad">
        <label className="field"><span>File name</span><input type="text" value={name ?? fileName()} onChange={e => setName(e.target.value)} /></label>
        <label className="field"><span>Format</span><span className="fixed">{p.bg.none ? 'WebM, VP9 with transparency' : 'MP4, H.264 and AAC'}</span></label>
        <label className="field"><span>Background</span><select value={p.bg.none ? 'none' : 'fill'} onChange={e => { const none = e.target.value === 'none'; editOne(() => (p.bg.none = none)); }}><option value="fill">Normal, everything shown</option><option value="none">Transparent, text only</option></select></label>
        <label className="field"><span>Resolution</span><select value={o.short} onChange={e => set({ short: +e.target.value })}>
          {[720, 1080, 1440, 2160].map(s => <option key={s} value={s}>{outSize(p, s).join(' x ')}{s === 1080 && isReel(p) ? ' (Reels)' : ''}</option>)}</select></label>
        <label className="field"><span>Frame rate</span><select value={o.fps} onChange={e => set({ fps: +e.target.value })}>{[24, 25, 30, 60].map(f => <option key={f} value={f}>{f} fps</option>)}</select></label>
        <label className="field"><span>Quality</span><select value={o.quality} onChange={e => set({ quality: +e.target.value })}><option value={0.07}>Small file</option><option value={0.14}>High</option><option value={0.28}>Best</option></select></label>
        <label className="field"><span>Render</span><select value={o.wholeTimeline ? 'all' : 'range'} onChange={e => set({ wholeTimeline: e.target.value === 'all' })}><option value="all">Entire timeline</option><option value="range" disabled={!p.range}>In to out range</option></select></label>
        <label className="field"><span>Export audio</span><input type="checkbox" checked={o.audio} onChange={e => set({ audio: e.target.checked })} /></label>
        {b - a > full - 0.05 ? <p className="hint">Length {formatTimecode(b - a, o.fps)}</p>
          : <ul className="checks" role="status"><li className="bad"><b>!</b><span>Only {formatTimecode(b - a, o.fps)} of {formatTimecode(full, o.fps)}</span><button onClick={() => set({ wholeTimeline: true })}>Render all</button></li></ul>}
        {b > a && !p.bg.none && <ReelCheck p={p} o={o} length={b - a} />}
        {!p.bg.none && <button disabled={b <= a} onClick={() => void saveCover()} title="Move the playhead to the frame you want first">Save this frame as the cover</button>}
        <label id="caption"><span>Caption</span>
          <textarea rows={5} maxLength={2200} placeholder="Caption and hashtags to post with the reel" value={p.caption} onChange={e => { const v = e.target.value; editOne(() => (p.caption = v)); }} />
          <span className="hint" role="status">{p.caption.length} of 2200 characters, {tags} of 30 hashtags{tags > 30 ? '. Instagram will refuse this many' : ''}</span></label>
      </div>
      <div className="go"><button className="main big" disabled={busy || b <= a} onClick={() => void startRender(o, (name ?? fileName()).replace(/\.(mp4|webm)$/i, '').replace(/[\\/:*?"<>|]/g, '').trim() || 'reel')}>{busy ? 'Rendering…' : 'Render'}</button></div>
    </aside>
  );
};

// Handing the finished file over. The share sheet can AirDrop to a phone; the website takes an upload from this computer.
const Post = ({ job }: { job: RenderJob }) => {
  const { project } = useStore(), data = { files: [job.file!] };
  const copy = () => (project.caption ? navigator.clipboard.writeText(project.caption).then(() => toast('Caption copied. Paste it into Instagram.'), () => toast('The caption could not be copied. Copy it from the box on the left.')) : undefined);
  return (
    <div className="row wrap">
      {navigator.canShare?.(data) && <button onClick={() => { void copy(); navigator.share(data).catch((e: Error) => { if (e.name !== 'AbortError') toast('Sharing did not work. The file is in your downloads.'); }); }} title="Send the video to your phone with AirDrop, or to another app">Share</button>}
      <button onClick={() => { void copy(); window.open('https://www.instagram.com/', '_blank', 'noopener'); }} title="Copies the caption and opens Instagram. Choose Create there and pick the file from your downloads.">Open Instagram</button>
    </div>
  );
};

export const RenderQueue = () => {
  const { jobs } = useStore();
  return (
    <aside id="right" className="panel">
      <div className="tabs"><h2>Render queue</h2></div>
      <div className="scroll pad">
        {!jobs.length && <p className="hint">Renders appear here. You can go back to the Edit page and keep working while one runs.</p>}
        {jobs.map(j => (
          <div key={j.id} className={`job ${j.status}`}>
            <div className="row"><b className="grow">{j.name}</b>{j.status === 'rendering' && <button onClick={() => j.abort.abort()}>Cancel</button>}</div>
            <progress max={1} value={j.progress} />
            <p role="status">{{ rendering: `Rendering, ${Math.round(j.progress * 100)}%`, done: `Done. ${j.note}`, failed: `Failed. ${j.note}`, cancelled: 'Cancelled.' }[j.status]}</p>
            {j.file && <Post job={j} />}
          </div>
        ))}
      </div>
    </aside>
  );
};

export default Deliver;
