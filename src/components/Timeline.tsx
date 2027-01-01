import { memo, useEffect, useLayoutEffect, useRef, useState, type DragEvent, type MouseEvent, type PointerEvent as ReactPointer } from 'react';
import { clamp, clipText, contentEnd, projectEnd, rate, songClips, soundOf, TRANS, trimClip } from '../engine.ts';
import { formatTimecode } from '../timecode.ts';
import {
  addAdjustment, addOverlay, addTitle, addTrack, addTransition, canPaste, commit, copies, copySelected, cutOnBeats, duplicateSelected, editOne, emit, fitToBeats, gapAt, insertAsset, isLocked, isVideo, linked, markBeats, markEnd, mediaDur, moveLayer, moveTrack, onTick, overwrite, paste, pasteAttributes, pause, placeEnd, play, removeSelected, removeTrack,
  S, seek, select, selectAll, selected, selectTrack, setRange, setUi, setZoom, showLyric, splitAt, splitAtPlayhead, syncToLyrics, timelineView, toast, toFrame, toggleEnabled, toggleLink, toggleMarker, trackLabel, trimGroup, useStore, zoomToFit,
} from '../store.ts';
import type { AudioClip, Clip, Track } from '../types.ts';
import Icon from './Icon.tsx';
import { ASSET_TYPE } from './LeftPanel.tsx';

const HEAD = 176; // track header width, also in styles.css as --head

const Wave = memo(({ c, peaks, width, volume }: { c: Clip; peaks: Float32Array; timing: string; width: number; volume: number }) => { // timing: changes when the clip's timing does
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current!, w = (cv.width = clamp(width, 1, 8000)), h = (cv.height = 40), g = cv.getContext('2d')!;
    g.fillStyle = '#a9e0bd';
    const step = c.dur / w;
    let at = c.offset; // place in the source, walked along pixel by pixel so ramps show their real sound
    for (let x = 0; x < w; x++) {
      const next = at + rate(c, (x + 0.5) * step) * step;
      const a = Math.floor(at * 100), b = Math.max(a + 1, Math.floor(next * 100));
      at = next;
      let m = 0;
      for (let i = a; i < b; i++) m = Math.max(m, peaks[i] ?? 0);
      const y = Math.max(1, Math.min(1, m * volume) * h);
      g.fillRect(x, (h - y) / 2, 1, y);
    }
  });
  return <canvas ref={ref} />;
});

// Follow the pointer until release. Listeners sit on window because a clip remounts when it changes track.
const follow = (move: (e: PointerEvent) => void, done?: () => void) => {
  const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); done?.(); };
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
};

const Timeline = ({ pick }: { pick: (accept: string, overlay?: boolean) => void }) => {
  useStore();
  const p = S.project, { pps } = S, [height, setHeight] = useState(330), [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null), [dropAt, setDropAt] = useState<number | null>(null), [newLayer, setNewLayer] = useState<Track['kind'] | null>(null);
  const scroll = useRef<HTMLDivElement>(null), lanes = useRef<HTMLDivElement>(null), head = useRef<HTMLDivElement>(null), top = useRef<SVGSVGElement>(null), last = useRef(pps);
  const held = useRef<number | null>(null); // the width during a drag: it may grow but not shrink, or the clip would run away from the pointer
  const end = Math.max(projectEnd(p), contentEnd(p)), width = Math.max((end + 4) * pps, timelineView.width, held.current ?? 0);
  if (held.current !== null) held.current = width;

  const tick = () => {
    const x = S.time * S.pps, el = scroll.current!, seen = el.clientWidth - HEAD;
    head.current!.style.left = `${HEAD + x}px`; top.current!.style.left = `${x}px`;
    if (S.playing && (x > el.scrollLeft + seen - 30 || x < el.scrollLeft)) el.scrollLeft = S.rate < 0 ? x - seen + 60 : x - 30;
  };
  useEffect(() => onTick(tick), []);
  useLayoutEffect(() => { // keep the playhead still on screen while zooming
    if (last.current !== pps) { const el = scroll.current!; el.scrollLeft += S.time * (pps - last.current); last.current = pps; }
    tick();
  });
  useEffect(() => {
    const el = scroll.current!, wheel = (e: WheelEvent) => { if (e.ctrlKey || e.metaKey || e.altKey) { e.preventDefault(); setZoom(S.pps * Math.exp(-e.deltaY / 200)); } };
    const ro = new ResizeObserver(() => { timelineView.width = el.clientWidth - HEAD; }); ro.observe(el);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => { ro.disconnect(); el.removeEventListener('wheel', wheel); };
  }, []);

  const timeAt = (clientX: number) => (clientX - lanes.current!.getBoundingClientRect().left - HEAD) / S.pps;
  // Smallest nudge that lands any of these times on the playhead, a marker or another clip's edge.
  const snapBy = (times: number[], skip: Clip[] = [], playhead = true) => {
    if (!S.snap) return 0;
    const marks = [0, ...(playhead ? [S.time] : []), ...(p.range ?? []), ...(p.end ? [p.end] : []), ...p.markers, ...p.clips.filter(c => !skip.includes(c)).flatMap(c => [c.start, c.start + c.dur])];
    let best = 0, gap = 8 / S.pps;
    for (const t of times) for (const m of marks) if (Math.abs(m - t) < gap) { gap = Math.abs(m - t); best = m - t; }
    return best;
  };

  // Follow a drag, and scroll while the pointer is held near the left or right end. Further out is faster.
  const pull = (e: ReactPointer, move: (e: PointerEvent) => void, done: () => void) => {
    const el = scroll.current!; let at: PointerEvent | null = null, lo = e.clientX, hi = lo, last = performance.now(), raf = 0;
    held.current = 0;
    const step = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000), r = el.getBoundingClientRect(); last = now; raf = requestAnimationFrame(step);
      if (!at) return;
      // a drag that starts near an end only scrolls once it heads that way
      const over = Math.max(0, at.clientX - Math.max(r.right - 40, lo + 4)) + Math.min(0, at.clientX - Math.min(r.left + HEAD + 40, hi - 4)), was = el.scrollLeft;
      if (!over) return;
      el.scrollLeft += Math.sign(over) * Math.max(1, Math.min(100, Math.abs(over)) * 15 * dt);
      if (el.scrollLeft !== was) move(at);
    };
    raf = requestAnimationFrame(step);
    follow(ev => { at = ev; lo = Math.min(lo, ev.clientX); hi = Math.max(hi, ev.clientX); move(ev); }, () => { cancelAnimationFrame(raf); held.current = null; done(); emit(); });
  };

  const scrub = (e: ReactPointer) => {
    if (e.button || S.tap) return;
    e.preventDefault();
    const was = S.playing, go = (ev: { clientX: number }) => { const t = Math.max(0, timeAt(ev.clientX)); seek(t + snapBy([t], [], false)); };
    if (was) pause();
    go(e); pull(e, go, () => { emit(); if (was) void play(); });
  };

  const dragEnd = (e: ReactPointer) => {
    if (e.button || S.tap) return;
    e.preventDefault(); e.stopPropagation();
    const off = timeAt(e.clientX) - p.end!, was = p.end!;
    pull(e, ev => {
      const t = timeAt(ev.clientX) - off;
      delete p.end; // or it would snap to itself
      p.end = Math.max(1 / p.fps, toFrame(t + snapBy([t]))); emit();
    }, () => { if (p.end !== was) placeEnd(p.end!); });
  };

  const grab = (e: ReactPointer, c: Clip) => {
    if (e.button || S.tap) return;
    e.stopPropagation(); e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur();
    if (isLocked(c)) return toast('This track is locked. Unlock it to edit its clips.');
    if (S.tool === 'blade') {
      const t = timeAt(e.clientX);
      if (splitAt(toFrame(t + snapBy([t], linked(c))), linked(c)).length) commit();
      return;
    }
    if (e.shiftKey || e.metaKey || e.ctrlKey) return select(S.sel.includes(c.id) ? S.sel.filter(i => !linked(c).some(o => o.id === i)) : [...S.sel, c.id]);
    const wasSelected = S.sel.includes(c.id);
    if (!wasSelected) select([c.id]);
    const { edge, fade } = (e.target as HTMLElement).dataset, x0 = e.clientX, y0 = e.clientY, s0 = scroll.current!.scrollLeft;
    const orig = new Map(selected().filter(k => !isLocked(k)).map((k): [Clip, Clip] => [k, structuredClone(k)])), me = orig.get(c)!, ends = edge === 'l' || edge === 'r' ? trimGroup(c, edge) : [], first = Math.min(...[...orig.values()].map(o => o.start));
    let moved = false, beyond = false;
    pull(e, ev => {
      const px = ev.clientX - x0 + scroll.current!.scrollLeft - s0;
      if (!moved && Math.abs(px) < 3 && Math.abs(ev.clientY - y0) < 8) return;
      if (!moved && ev.altKey && !edge && !fade) p.clips.push(...copies([...orig.values()])); // Option-drag leaves a copy behind
      moved = true;
      const d = px / S.pps;
      if (fade && c.type === 'audio' && me.type === 'audio') {
        if (fade === 'in') c.fadeIn = clamp(me.fadeIn + d, 0, c.dur - c.fadeOut); else c.fadeOut = clamp(me.fadeOut - d, 0, c.dur - c.fadeIn);
      } else if (edge === 'l' || edge === 'r') {
        const t = (edge === 'l' ? me.start : me.start + me.dur) + d;
        const to = t + snapBy([t], ends);
        for (const k of ends) Object.assign(k, trimClip(structuredClone(orig.get(k)!), edge, to, mediaDur(k)));
      } else {
        const by = Math.max(-first, d + snapBy([me.start + d, me.start + me.dur + d], [...orig.keys()]));
        for (const [k, o] of orig) k.start = o.start + by;
        const lane = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-track]')?.dataset.track, kind = c.type === 'audio' ? 'audio' : 'visual';
        const same = p.tracks.filter(t => t.kind === kind), at = (id?: string) => same.findIndex(t => t.id === id), hop = at(lane) - at(me.track);
        // every dragged clip of this kind hops the same number of tracks, or none do
        const peers = [...orig].filter(([k]) => (k.type === 'audio') === (kind === 'audio'));
        if (at(lane) >= 0 && peers.every(([, o]) => same[at(o.track) + hop]?.locked === false)) for (const [k, o] of peers) k.track = same[at(o.track) + hop].id;
        // past the outermost track: dropping here makes a new one
        const edges = lanes.current!.querySelectorAll(`.track.${kind}`), y = ev.clientY;
        beyond = peers.length === 1 && (kind === 'visual' ? y < edges[0].getBoundingClientRect().top - 2 : y > edges[edges.length - 1].getBoundingClientRect().bottom + 2);
        setNewLayer(beyond ? kind : null);
      }
      emit();
    }, () => { setNewLayer(null); if (beyond) c.track = addTrack(c.type === 'audio' ? 'audio' : 'visual').id; if (moved) { if (fade) commit(); else overwrite([...orig.keys()]); } else { if (wasSelected && S.sel.length > 1) select([c.id]); showLyric(c); } });
  };

  const lasso = (e: ReactPointer, track: string) => { // drag across empty timeline to select, click a gap to pick it
    if (e.button || S.tap) return;
    e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur();
    const keep = e.shiftKey ? S.sel : [], [x0, y0] = [e.clientX, e.clientY];
    const t0 = timeAt(e.clientX), s0 = scroll.current!.scrollLeft; let boxed = false;
    select(keep);
    pull(e, ev => {
      const from = x0 - scroll.current!.scrollLeft + s0, l = Math.min(from, ev.clientX), t = Math.min(y0, ev.clientY), r = Math.max(from, ev.clientX), b = Math.max(y0, ev.clientY), o = lanes.current!.getBoundingClientRect();
      if (r - l < 4 && b - t < 4) return;
      boxed = true;
      setMarquee({ x: l - o.left, y: t - o.top, w: r - l, h: b - t });
      const hit = [...lanes.current!.querySelectorAll<HTMLElement>('.clip')].filter(k => { const q = k.getBoundingClientRect(); return q.left < r && q.right > l && q.top < b && q.bottom > t; });
      select([...new Set([...keep, ...hit.map(k => k.dataset.clip!)])]);
    }, () => { setMarquee(null); if (!boxed && !keep.length) setUi({ gap: gapAt(track, t0) }); });
  };

  const clipMenu = (e: MouseEvent, c: Clip) => {
    e.preventDefault(); e.stopPropagation();
    if (!S.sel.includes(c.id)) select([c.id]);
    setUi({ menu: { x: e.clientX, y: e.clientY, items: [
      { label: 'Split at playhead', keys: 'mod+b', run: splitAtPlayhead }, null,
      { label: 'Cut', keys: 'mod+x', run: () => copySelected(true) }, { label: 'Copy', keys: 'mod+c', run: () => copySelected() },
      { label: 'Paste attributes', keys: 'alt+v', run: pasteAttributes, disabled: !canPaste() }, { label: 'Duplicate', keys: 'mod+d', run: duplicateSelected }, null,
      { label: linked(c).length > 1 ? 'Unlink' : 'Link clips', keys: 'mod+alt+l', run: toggleLink },
      { label: 'Move up a layer', keys: 'alt+up', run: () => moveLayer(1) }, { label: 'Move down a layer', keys: 'alt+down', run: () => moveLayer(-1) }, null,
      { label: c.off ? 'Enable clip' : 'Disable clip', keys: 'd', run: toggleEnabled },
      { label: 'Delete', keys: 'backspace', run: () => removeSelected() }, { label: 'Ripple delete', keys: 'shift+backspace', run: () => removeSelected(true) }] } });
  };
  const add = (kind: Track['kind']) => () => { addTrack(kind); commit(); };
  const laneMenu = (e: MouseEvent, t: Track) => {
    e.preventDefault();
    const gap = (e.target as HTMLElement).closest('.lane') ? gapAt(t.id, timeAt(e.clientX)) : null;
    if (gap) { select([]); S.gap = gap; }
    setUi({ menu: { x: e.clientX, y: e.clientY, items: [
      ...(gap ? [{ label: 'Close this gap', keys: 'shift+backspace', run: () => removeSelected(true) }, null] : []),
      { label: 'Paste at playhead', keys: 'mod+v', run: paste, disabled: !canPaste() }, { label: 'Select all', keys: 'mod+a', run: selectAll }, null,
      { label: 'Add video track', run: add('visual') }, { label: 'Add audio track', run: add('audio') }, null,
      { label: 'Move track up', run: () => moveTrack(t, -1) }, { label: 'Move track down', run: () => moveTrack(t, 1) }, { label: 'Delete track and its clips', run: () => removeTrack(t) }] } });
  };

  const beatMenu = (e: MouseEvent) => {
    const r = e.currentTarget.getBoundingClientRect(), song = songClips(p).sort((a, b) => b.dur - a.dur)[0], names = [[1, 'every beat'], [2, 'every 2nd beat'], [4, 'every 4th beat']] as const;
    setUi({ menu: { x: r.left, y: r.bottom + 4, items: [
      { label: 'Mark the beats of the song', run: () => markBeats(song), disabled: !song }, null,
      ...names.map(([n, name]) => ({ label: `Change clip on ${name}`, run: () => fitToBeats(n) })), null,
      ...names.map(([n, name]) => ({ label: `Cut selected clip on ${name}`, run: () => cutOnBeats(n), disabled: !S.sel.length }))] } });
  };

  const syncMenu = (e: MouseEvent) => {
    const r = e.currentTarget.getBoundingClientRect(), none = !p.clips.some(c => c.type === 'text' && c.lyric);
    setUi({ menu: { x: r.left, y: r.bottom + 4, items: ([['image', 'Fit images to the lyrics'], ['video', 'Fit videos to the lyrics'], ['both', 'Fit images and videos to the lyrics']] as const).map(([k, label]) => ({ label, run: () => syncToLyrics(k), disabled: none })) } });
  };

  const overlayMenu = (e: MouseEvent) => {
    const r = e.currentTarget.getBoundingClientRect(), own = p.media.flatMap(id => { const a = S.assets.get(id); return a && a.type !== 'audio' ? [a] : []; }).slice(-12);
    setUi({ menu: { x: r.left, y: r.bottom + 4, items: [{ label: 'Choose a file…', run: () => pick('video/*,image/*', true) }, ...(own.length ? [null] : []), ...own.map(a => ({ label: a.name, run: () => addOverlay(a.id) }))] } });
  };

  const isAsset = (e: DragEvent) => e.dataTransfer.types.includes(ASSET_TYPE);
  const dropTime = (e: DragEvent) => { const t = Math.max(0, timeAt(e.clientX)); return Math.max(0, toFrame(t + snapBy([t]))); };
  const toggle = (t: Track, k: 'muted' | 'locked' | 'solo') => () => { t[k] = !t[k]; if (k === 'locked') S.sel = S.sel.filter(id => p.clips.find(c => c.id === id)?.track !== t.id); commit(); };

  const step = [1 / p.fps, 5 / p.fps, 0.5, 1, 2, 5, 10, 30, 60].find(s => s * pps >= 86) ?? 120;
  return (
    <section id="timeline" aria-label="Timeline" style={{ height }}>
      <div id="grip" onPointerDown={e => { const y = e.clientY; e.preventDefault(); follow(ev => setHeight(clamp(height + y - ev.clientY, 170, innerHeight - 280))); }} />
      <div id="toolbar" role="toolbar" aria-label="Timeline tools">
        <button className={S.tool === 'select' ? 'ghost on' : 'ghost'} aria-pressed={S.tool === 'select'} title="Selection tool (A)" onClick={() => setUi({ tool: 'select' })}><Icon n="arrow" /></button>
        <button className={S.tool === 'blade' ? 'ghost on' : 'ghost'} aria-pressed={S.tool === 'blade'} title="Blade tool (B)" onClick={() => setUi({ tool: 'blade' })}><Icon n="blade" /></button>
        <i className="sep" />
        <button className={S.snap ? 'ghost on' : 'ghost'} aria-pressed={S.snap} title="Snapping (N)" onClick={() => setUi({ snap: !S.snap })}><Icon n="magnet" /></button>
        <button className="ghost" title="Add or remove marker (M)" onClick={toggleMarker}><Icon n="marker" /></button>
        <i className="sep" />
        <button className="ghost" title="Mark in (I)" onClick={() => setRange('in')}><Icon n="markIn" /></button>
        <button className="ghost" title="Mark out (O)" onClick={() => setRange('out')}><Icon n="markOut" /></button>
        {p.range && <button className="ghost" title="Clear in and out (Option or Alt X)" onClick={() => setRange('clear')}><Icon n="clear" /></button>}
        <button className={p.end ? 'ghost text on' : 'ghost text'} title="End the video at the playhead (E). Later clips stay, but are not played or rendered." onClick={() => markEnd()}><Icon n="end" />Mark end</button>
        {p.end && <button className="ghost" title="Clear the marked end" onClick={() => markEnd(true)}><Icon n="clear" /></button>}
        <i className="sep" />
        <button className="ghost text" title="Split at playhead" onClick={splitAtPlayhead}>Split</button>
        <button className="ghost text" title="Ripple delete: remove the selected clips or gap and close the space (Shift Backspace, or Delete)" disabled={!S.sel.length && !S.gap} onClick={() => removeSelected(true)}><Icon n="ripple" />Ripple delete</button>
        <button className="ghost text" title="Add title at playhead (T)" onClick={addTitle}><Icon n="title" />Title</button>
        <button className="ghost text" title="Add a transition at the nearest cut, or into the selected clips (Shift T)" onClick={addTransition}><Icon n="trans" />Transition</button>
        <button className="ghost text" aria-haspopup="menu" title="Lay a video or image over what is on screen at the playhead" onClick={overlayMenu}><Icon n="overlay" />Overlay</button>
        <button className="ghost text" aria-haspopup="menu" title="Mark, fit and cut to the beat of the song" onClick={beatMenu}><Icon n="music" />Beats</button>
        <button className="ghost text" aria-haspopup="menu" title="Give each image or video the length of a lyric line, up to the last line" onClick={syncMenu}><Icon n="title" />Sync to lyrics</button>
        <button className="ghost text" title="Add an adjustment clip: its looks and effects change every layer under it" onClick={addAdjustment}><Icon n="sliders" />Adjustment</button>
        <button className="ghost text" title="Add video track" onClick={add('visual')}>+ Video</button>
        <button className="ghost text" title="Add audio track" onClick={add('audio')}>+ Audio</button>
        <span className="grow" />
        <button className="ghost" title="Zoom to fit (Shift Z)" onClick={zoomToFit}><Icon n="fit" /></button>
        <input type="range" aria-label="Timeline zoom" min={Math.log(3)} max={Math.log(600)} step={0.01} value={Math.log(pps)} onChange={e => setZoom(Math.exp(+e.target.value))} />
      </div>
      <div id="scroll" ref={scroll}>
        <div id="lanes" ref={lanes} className={S.tool} style={{ width: HEAD + width }}>
          <div id="rulerrow"><div className="th" />
            <div id="ruler" onPointerDown={scrub}>
              {Array.from({ length: Math.ceil(width / pps / step) }, (_, i) => <span key={i} style={{ left: i * step * pps }}>{formatTimecode(i * step, p.fps)}</span>)}
              {p.range && <i id="range" style={{ left: p.range[0] * pps, width: (p.range[1] - p.range[0]) * pps }} />}
              {p.end && <b id="endmark" title="Drag to change where the video ends" onPointerDown={dragEnd} style={{ left: p.end * pps }}>End</b>}
              {p.markers.map(m => <button key={m} className="mark" aria-label={`Marker at ${formatTimecode(m, p.fps)}`} style={{ left: m * pps }} onPointerDown={e => { e.stopPropagation(); seek(m); emit(); }} />)}
              <svg id="playtop" ref={top} viewBox="0 0 14 16" aria-hidden="true"><path d="M1 1h12v8l-6 6-6-6z" /></svg>
            </div></div>
          {p.end && <div id="after" style={{ left: HEAD + p.end * pps }}><i onPointerDown={dragEnd} /></div>}
          {p.tracks.map((t, i) => (
            <div key={t.id} className={`track ${t.kind} ${t.muted ? 'off' : ''} ${t.locked ? 'locked' : ''} ${t.kind === 'audio' && p.tracks[i - 1]?.kind === 'visual' ? 'split' : ''}`}>
              <div className="th" title="Select everything on this track. Hold Shift or Command to add it to the selection." onContextMenu={e => laneMenu(e, t)}
                onClick={e => { const el = e.target as HTMLElement; if (!el.closest('button:not(.all), input[type=range]') && el !== document.activeElement || el.closest('.all')) selectTrack(t, e.shiftKey || e.metaKey || e.ctrlKey); }}>
                <button className="ghost all" aria-label={`Select everything on ${trackLabel(t)}`}><b>{trackLabel(t)}</b></button>
                <input type="text" aria-label={`${trackLabel(t)} name`} title="Double-click to rename" value={t.name}
                  onMouseDown={e => { if (e.target !== document.activeElement) { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur(); } }} onDoubleClick={e => { e.currentTarget.focus(); e.currentTarget.select(); }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                  onChange={e => { t.name = e.target.value; emit(); }} onBlur={commit} />
                <button className={t.locked ? 'ghost on' : 'ghost'} aria-pressed={t.locked} title={t.locked ? 'Unlock track' : 'Lock track'} onClick={toggle(t, 'locked')}><Icon n={t.locked ? 'lock' : 'unlock'} /></button>
                {t.kind === 'audio' ? <>
                  <button className={t.solo ? 'ghost ms solo' : 'ghost ms'} aria-pressed={t.solo} title="Solo" onClick={toggle(t, 'solo')}>S</button>
                  <button className={t.muted ? 'ghost ms mute' : 'ghost ms'} aria-pressed={t.muted} title={t.muted ? 'Unmute track' : 'Mute track'} onClick={toggle(t, 'muted')}>M</button>
                  <input type="range" aria-label={`${trackLabel(t)} volume`} title={`Track volume ${Math.round(t.volume * 100)}%. Double-click to reset.`} min={0} max={2} step={0.01} value={t.volume} onChange={e => { const v = +e.target.value; editOne(() => (t.volume = v)); }} onDoubleClick={() => editOne(() => (t.volume = 1))} />
                </> : <button className="ghost" aria-pressed={t.muted} title={t.muted ? 'Show track' : 'Hide track'} onClick={toggle(t, 'muted')}><Icon n={t.muted ? 'hidden' : 'eye'} /></button>}
              </div>
              <div className="lane" data-track={t.id} onPointerDown={e => lasso(e, t.id)} onContextMenu={e => laneMenu(e, t)}
                onDragOver={e => { if (isAsset(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setDropAt(dropTime(e)); } }} onDragLeave={() => setDropAt(null)}
                onDrop={e => { if (isAsset(e)) { e.preventDefault(); setDropAt(null); insertAsset(e.dataTransfer.getData(ASSET_TYPE), dropTime(e), t.id); } }}>
                {S.gap?.track === t.id && <i className="gap" style={{ left: S.gap.from * pps, width: (S.gap.to - S.gap.from) * pps }} />}
                {p.clips.filter(c => c.track === t.id).map(c => <ClipBlock key={c.id} c={c} grab={grab} menu={clipMenu} />)}
              </div>
            </div>
          ))}
          {newLayer && <div className={`newlayer ${newLayer}`}>Drop to add a new track</div>}
          {dropAt !== null && <div className="dropline" style={{ left: HEAD + dropAt * pps }} />}
          {marquee && <div id="marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} />}
          <div id="playhead" ref={head} />
        </div>
      </div>
    </section>
  );
};

const Fades = ({ c, w }: { c: AudioClip; w: number }) => {
  const a = c.fadeIn * S.pps, b = w - c.fadeOut * S.pps;
  return (
    <>
      <svg className="fades" viewBox={`0 0 ${w} 40`} preserveAspectRatio="none" aria-hidden="true"><path d={`M0 0H${a}L0 40zM${w} 0H${b}L${w} 40z`} /></svg>
      <i className="fade" data-fade="in" title="Drag to fade in" style={{ left: a }} /><i className="fade" data-fade="out" title="Drag to fade out" style={{ left: b }} />
    </>
  );
};

const ClipBlock = ({ c, grab, menu }: { c: Clip; grab: (e: ReactPointer, c: Clip) => void; menu: (e: MouseEvent, c: Clip) => void }) => {
  const a = c.type === 'text' ? undefined : S.assets.get(c.asset), w = Math.max(4, c.dur * S.pps), below = c.type === 'image' && !!c.below, label = c.type === 'text' ? clipText(c) : below ? 'Adjustment' : a?.name ?? 'Media missing', sound = c.type === 'audio' ? soundOf(a) : null;
  const keys = [...new Set(Object.values(c.keys).flat().map(k => k.t))].filter(t => t >= 0 && t <= c.dur);
  return (
    <div data-clip={c.id} className={`clip ${isVideo(c) ? 'image video' : below ? 'adjust' : c.type} ${S.sel.includes(c.id) ? 'sel' : ''} ${c.off ? 'off' : ''} ${c.type !== 'text' && !a && !below ? 'missing' : ''}`} style={{ left: c.start * S.pps, width: w }} title={label}
      onPointerDown={e => grab(e, c)} onContextMenu={e => menu(e, c)}>
      {c.type === 'image' && a && 'url' in a && <img src={a.url} alt="" draggable={false} />}
      {sound && <Wave c={c} peaks={sound.peaks} timing={JSON.stringify([c.id, c.offset, c.dur, c.speed, c.keys.speed])} width={Math.round(w)} volume={c.type === 'audio' ? c.volume : 1} />}
      <span style={c.type === 'text' ? { fontFamily: `"${c.font}"` } : undefined}>{label}{c.keys.speed ? ' ramp' : Math.abs(c.speed - 1) > 1e-3 && ` ${Math.round(c.speed * 100)}%`}</span>
      {c.type !== 'audio' && c.trans.type !== 'none' && <i className="trans" title={TRANS[c.trans.type][0]} style={{ width: Math.max(6, Math.min(c.trans.dur, c.dur) * S.pps) }} />}
      {c.type === 'audio' && <Fades c={c} w={w} />}
      {keys.map(t => <i key={t} className="kf" style={{ left: t * S.pps }} />)}
      <u data-edge="l" /><u data-edge="r" />
    </div>
  );
};

export default Timeline;
