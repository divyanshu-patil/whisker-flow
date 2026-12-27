import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { bounds, clamp, clipText, isActive, projectEnd, render, SAFE, stack, valueAt } from '../engine.ts';
import { ensureFonts } from '../fonts.ts';
import { formatTimecode } from '../timecode.ts';
import { commit, edit, isLocked, jumpEdit, onTick, pause, seek, select, selected, setUi, shuttle, tapEnd, tapHit, toast, toggleMute, togglePlay, useStore } from '../store.ts';
import type { ImageClip, TextClip } from '../types.ts';
import { VideoFrames } from '../video.ts';
import Icon from './Icon.tsx';
import Timecode from './Timecode.tsx';

type Box = NonNullable<ReturnType<typeof bounds>>;
const inside = (b: Box, x: number, y: number) => { // is the point in the rotated box?
  const r = -b.r * Math.PI / 180, dx = x - b.x, dy = y - b.y;
  return Math.abs(dx * Math.cos(r) - dy * Math.sin(r)) <= b.w / 2 && Math.abs(dx * Math.sin(r) + dy * Math.cos(r)) <= b.h / 2;
};

const Viewer = ({ pick }: { pick: (accept: string) => void }) => {
  const S = useStore(), p = S.project;
  const host = useRef<HTMLDivElement>(null), view = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null), queued = useRef(0);
  const [size, setSize] = useState([270, 480]), [guides, setGuides] = useState([false, false]);
  const current = () => selected().find((c): c is TextClip | ImageClip => c.type !== 'audio' && !c.off && isActive(c, S.time));

  // video pictures arrive a moment after they are asked for, then trigger another paint
  const [frames] = useState(() => new VideoFrames(1920, () => repaint()));

  const paint = () => {
    queued.current = 0;
    const cv = view.current, ctx = cv?.getContext('2d', { alpha: false });
    if (!cv || !ctx || !box.current) return;
    frames.load(S.project, S.time, S.assets, S.project.fps, S.playing ? 1 : 0).catch(console.error);
    render(ctx, S.project, S.time, S.assets, frames);
    const c = S.playing || S.page !== 'edit' ? undefined : current(), b = c && bounds(ctx, c, S.time, S.assets);
    box.current.hidden = !b;
    if (b) {
      const k = cv.clientWidth / cv.width;
      Object.assign(box.current.style, { width: `${b.w * k}px`, height: `${b.h * k}px`, transform: `translate(${(b.x - b.w / 2) * k}px, ${(b.y - b.h / 2) * k}px) rotate(${b.r}deg)` });
      // keep the rotate handle reachable when the clip is larger than the viewer
      const f = cv.getBoundingClientRect(), s = host.current!.getBoundingClientRect(), r = b.r * Math.PI / 180, d = b.h * k / 2 + 22;
      const seen = (sign: number) => { const x = f.left + b.x * k + Math.sin(r) * d * sign, y = f.top + b.y * k - Math.cos(r) * d * sign; return x > s.left + 6 && x < s.right - 6 && y > s.top + 6 && y < s.bottom - 6; };
      box.current.dataset.rot = seen(1) ? 'above' : seen(-1) ? 'below' : 'middle';
    }
  };
  const repaint = () => { queued.current ||= requestAnimationFrame(paint); };

  useEffect(() => { const off = onTick(repaint); return () => { off(); frames.dispose(); cancelAnimationFrame(queued.current); queued.current = 0; }; }, []);
  useLayoutEffect(paint); // any store change

  useEffect(() => {
    const fit = () => {
      const { width, height } = host.current!.getBoundingClientRect(), k = Math.min((width - 32) / p.w, (height - 32) / p.h);
      setSize([Math.max(40, Math.round(p.w * k)), Math.max(40, Math.round(p.h * k))]);
    };
    const ro = new ResizeObserver(fit); ro.observe(host.current!);
    return () => ro.disconnect();
  }, [p.w, p.h]);

  const fontKey = JSON.stringify(p.clips.flatMap(c => (c.type === 'text' ? [[c.font, c.weight, c.italic, clipText(c)]] : [])));
  useEffect(() => { ensureFonts(S.project.clips).catch((e: Error) => toast(e.message)).finally(repaint); }, [fontKey]);

  // preview resolution follows the screen, up to 1080 on the short side
  const k = Math.min(devicePixelRatio, 2, 1080 / Math.min(...size));

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button || S.playing || S.tap || S.page !== 'edit') return;
    const cv = view.current!, ctx = cv.getContext('2d')!, rect = cv.getBoundingClientRect(), z = cv.width / rect.width;
    const at = (ev: { clientX: number; clientY: number }) => [(ev.clientX - rect.left) * z, (ev.clientY - rect.top) * z];
    const [x0, y0] = at(e), handle = (e.target as HTMLElement).dataset.h;
    let c = handle ? current() : undefined;
    if (!c) {
      c = stack(p, S.time).reverse().find(c => { const b = !isLocked(c) && !(c.type === 'image' && c.below) && isActive(c, S.time) && bounds(ctx, c, S.time, S.assets); return b && inside(b, x0, y0); });
      if (!c) return select([]);
      if (!S.sel.includes(c.id)) select([c.id]);
    }
    if (isLocked(c)) return;
    e.preventDefault(); // no text selection while dragging
    (document.activeElement as HTMLElement | null)?.blur();
    const clip = c, b = bounds(ctx, clip, S.time, S.assets)!, t = S.time - clip.start;
    const o = { x: valueAt(clip, 'x', t), y: valueAt(clip, 'y', t), size: valueAt(clip, 'size', t), rot: valueAt(clip, 'rot', t) };
    const r0 = Math.hypot(x0 - b.x, y0 - b.y), a0 = Math.atan2(y0 - b.y, x0 - b.x);
    const move = (ev: globalThis.PointerEvent) => {
      const [x, y] = at(ev);
      if (handle === 'rot') {
        const d = o.rot + (Math.atan2(y - b.y, x - b.x) - a0) * 180 / Math.PI, n = ((d % 360) + 540) % 360 - 180, near = Math.round(n / 45) * 45;
        edit(clip, 'rot', Math.abs(n - near) < 3 ? near : Math.round(n));
      } else if (handle) edit(clip, 'size', Math.round(clamp(o.size * Math.hypot(x - b.x, y - b.y) / r0, 20, 6000)));
      else {
        let nx = o.x + (x - x0) / cv.width, ny = o.y + (y - y0) / cv.height;
        if (ev.shiftKey) { if (Math.abs(x - x0) > Math.abs(y - y0)) ny = o.y; else nx = o.x; } // Shift keeps to one axis
        const sx = S.snap && Math.abs(nx - 0.5) < 0.012, sy = S.snap && Math.abs(ny - 0.5) < 0.012;
        setGuides([sx, sy]);
        edit(clip, 'x', sx ? 0.5 : nx); edit(clip, 'y', sy ? 0.5 : ny);
      }
    };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); setGuides([false, false]); commit(); };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  };

  const tap = S.tap, tapWord = (i: number) => {
    const u = tap?.units[i], c = p.clips.find(c => c.id === u?.[0]);
    return u && c?.type === 'text' ? (tap.byWord ? c.words[u[1]].w : clipText(c)) : '';
  };
  return (
    <main id="viewer">
      <div id="stage" ref={host}>
        <div id="frame" style={{ width: size[0], height: size[1] }} onPointerDown={down}>
          <canvas ref={view} role="img" aria-label="Video preview" width={Math.round(size[0] * k)} height={Math.round(size[1] * k)} />
          {S.safe && (
            <div id="safe" aria-hidden="true" style={{ '--top': `${SAFE.top * 100}%`, '--bottom': `${SAFE.bottom * 100}%`, '--side': `${SAFE.side * 100}%`, '--rail': `${SAFE.rail * 100}%`, '--railtop': `${SAFE.railTop * 100}%` } as CSSProperties}>
              <i className="t">Name and audio</i><i className="b">Caption</i><i className="r">Buttons</i><i className="sl" /><i className="sr" />
            </div>
          )}
          {guides[0] && <div className="guide gx" />}{guides[1] && <div className="guide gy" />}
          <div id="box" ref={box} hidden>{['nw', 'ne', 'sw', 'se', 'rot'].map(h => <i key={h} data-h={h} className={h} />)}</div>
          {!p.clips.length && (
            <div id="empty"><b>drop your song here</b><p>Add a lyrics file, videos and images too. You can drop them all at once.</p>
              <button className="main" onClick={() => pick('')}>Import media</button></div>
          )}
        </div>
        {tap && (
          <div id="tap" role="group" aria-label="Tap sync">
            <p>Press Space as each {tap.byWord ? 'word' : 'line'} is sung</p>
            <b>{tapWord(tap.i)}</b><p className="next">{tapWord(tap.i + 1)}&nbsp;</p>
            <div className="row"><button className="main" onPointerDown={tapHit}>Tap</button><button onClick={() => tapEnd()}>Finish</button><button onClick={() => tapEnd(false)}>Cancel</button></div>
          </div>
        )}
      </div>
      <div id="transport">
        <Timecode />
        <div className="row">
          <button className="ghost" title="Go to start (Home)" onClick={() => seek(0)}><Icon n="start" /></button>
          <button className="ghost" title="Previous edit (Up)" onClick={() => jumpEdit(-1)}><Icon n="prev" /></button>
          <button className={S.playing && S.rate < 0 ? 'ghost on' : 'ghost'} title="Play backwards (J)" onClick={() => shuttle(-1)}><Icon n="reverse" /></button>
          <button className="ghost" title="Stop (K)" disabled={!S.playing} onClick={pause}><Icon n="stop" /></button>
          <button className={S.playing && S.rate > 0 ? 'ghost on' : 'ghost'} aria-label="Play" title="Play (Space)" onClick={togglePlay}><Icon n="play" /></button>
          <button className="ghost" title="Next edit (Down)" onClick={() => jumpEdit(1)}><Icon n="next" /></button>
          <button className="ghost" title="Go to end (End)" onClick={() => seek(projectEnd(p))}><Icon n="end" /></button>
          <button className={S.loop ? 'ghost on' : 'ghost'} aria-pressed={S.loop} title="Loop. Uses the in and out points if you set them." onClick={() => setUi({ loop: !S.loop })}><Icon n="loop" /></button>
          <button className={S.safe ? 'ghost on' : 'ghost'} aria-pressed={S.safe} aria-label="Reels safe area" title="Show what Instagram covers. This is never in the render." onClick={() => setUi({ safe: !S.safe })}><Icon n="phone" /></button>
          <button className={S.muted ? 'ghost on' : 'ghost'} aria-pressed={S.muted} aria-label="Mute preview" title="Mute the preview. Renders keep their sound." onClick={toggleMute}><Icon n={S.muted ? 'muted' : 'sound'} /></button>
        </div>
        <span className="tc" title="Timeline length">{S.playing && S.rate !== 1 ? `${S.rate}x` : formatTimecode(projectEnd(p), p.fps)}</span>
      </div>
    </main>
  );
};

export default Viewer;
