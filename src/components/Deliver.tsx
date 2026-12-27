import { useState } from 'react';
import { outSize, renderSpan, type RenderSettings } from '../exporter.ts';
import { formatTimecode } from '../timecode.ts';
import { fileName, startRender, useStore } from '../store.ts';

const Deliver = () => {
  const S = useStore(), p = S.project, [name, setName] = useState<string | null>(null);
  const [o, setO] = useState<RenderSettings>({ short: 1080, fps: p.fps, quality: 0.14, wholeTimeline: !p.range, audio: true });
  const set = (patch: Partial<RenderSettings>) => setO({ ...o, ...patch }), [a, b] = renderSpan(p, o.wholeTimeline);
  const busy = S.jobs.some(j => j.status === 'rendering');
  return (
    <aside id="left" className="panel">
      <div className="tabs"><h2>Render settings</h2></div>
      <div className="scroll pad">
        <label className="field"><span>File name</span><input type="text" value={name ?? fileName()} onChange={e => setName(e.target.value)} /></label>
        <label className="field"><span>Format</span><span className="fixed">MP4, H.264 and AAC</span></label>
        <label className="field"><span>Resolution</span><select value={o.short} onChange={e => set({ short: +e.target.value })}>
          {[720, 1080, 1440, 2160].map(s => <option key={s} value={s}>{outSize(p, s).join(' x ')}{s === 1080 && p.w * 16 === p.h * 9 ? ' (Reels, Shorts, TikTok)' : ''}</option>)}</select></label>
        <label className="field"><span>Frame rate</span><select value={o.fps} onChange={e => set({ fps: +e.target.value })}>{[24, 25, 30, 60].map(f => <option key={f} value={f}>{f} fps</option>)}</select></label>
        <label className="field"><span>Quality</span><select value={o.quality} onChange={e => set({ quality: +e.target.value })}><option value={0.07}>Small file</option><option value={0.14}>High</option><option value={0.28}>Best</option></select></label>
        <label className="field"><span>Render</span><select value={o.wholeTimeline ? 'all' : 'range'} onChange={e => set({ wholeTimeline: e.target.value === 'all' })}><option value="all">Entire timeline</option><option value="range" disabled={!p.range}>In to out range</option></select></label>
        <label className="field"><span>Export audio</span><input type="checkbox" checked={o.audio} onChange={e => set({ audio: e.target.checked })} /></label>
        <p className="hint">Length {formatTimecode(b - a, o.fps)}</p>
        <button className="main big" disabled={busy || b <= a} onClick={() => void startRender(o, (name ?? fileName()).replace(/\.mp4$/i, '').replace(/[\\/:*?"<>|]/g, '').trim() || 'reel')}>{busy ? 'Rendering…' : 'Render'}</button>
      </div>
    </aside>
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
          </div>
        ))}
      </div>
    </aside>
  );
};

export default Deliver;
