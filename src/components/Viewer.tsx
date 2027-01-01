import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';
import { asShown, bounds, clamp, clipText, dragCrop, isActive, linear, newClip, projectEnd, recrop, render, resizeBox, SAFE, stack, textBox, undoLinear, valueAt, wordBoxes } from '../engine.ts';
import { ensureFonts } from '../fonts.ts';
import { formatTimecode } from '../timecode.ts';
import { addOverlay, commit, edit, fitView, isLocked, jumpEdit, onTick, pause, pictureOf, read, seek, select, selected, setCrop, setCropShape, setPivot, setWordPivot, setUi, showLyric, shuttle, targets, tapEnd, tapHit, toast, zoomView, toggleCrop, toggleFull, S, toggleMute, togglePlay, useStore } from '../store.ts';
import type { ImageClip, TextClip } from '../types.ts';
import { VideoFrames } from '../video.ts';
import Icon from './Icon.tsx';
import { ASSET_TYPE } from './LeftPanel.tsx';
import Timecode from './Timecode.tsx';

type Box = NonNullable<ReturnType<typeof bounds>>;
const inside = (b: Box, x: number, y: number) => { // is the point in the rotated box?
  const r = -b.r * Math.PI / 180, dx = x - b.x, dy = y - b.y;
  return Math.abs(dx * Math.cos(r) - dy * Math.sin(r)) <= b.w / 2 && Math.abs(dx * Math.sin(r) + dy * Math.cos(r)) <= b.h / 2;
};

const SHAPES: [string, number][] = [['Free', 0], ['9:16', 9 / 16], ['4:5', 4 / 5], ['1:1', 1], ['4:3', 4 / 3], ['16:9', 16 / 9]];
// The clip as it would look without its crop, in the same place, and still: what you see while cropping.
function uncropped(c: ImageClip, pic: { w: number; h: number }, p: { w: number; h: number }, t: number) {
  const { trans, border, shadow, mask, effects, loop, radius, backdrop } = newClip('image'), k: ImageClip = { ...structuredClone(c), trans, border, shadow, mask, effects, loop, radius, backdrop, mblur: 0, in: { type: 'none', dur: 0 }, out: { type: 'none', dur: 0 } };
  recrop(k, pic, p, { l: 0, t: 0, r: 0, b: 0 }, t);
  return k;
}

// What dragging a pivot needs: where it was, the box it snaps to, and the way from the canvas back into the text or word.
function pivotGrip(ctx: CanvasRenderingContext2D, c: TextClip, t: number) {
  const u = Math.min(ctx.canvas.width, ctx.canvas.height) / 1080, i = S.words?.[0], out = undoLinear(linear(valueAt(c, 'rot', t), c, valueAt(c, 'size', t) / c.size)), w = i === undefined ? null : c.words[i];
  const box = w ? wordBoxes(ctx, asShown(S.project, c), c.start + t).find(b => b.i === i) : bounds(ctx, c, c.start + t, S.assets, S.project.clips), em = c.size * u * (w?.size ?? 1);
  if (!box) return null;
  const into = w ? undoLinear(linear(w.r ?? 0, w, em)) : (x: number, y: number) => [x / em, y / em];
  return { box, em, px: (w ?? c).px ?? 0, py: (w ?? c).py ?? 0, words: w && c.words.map(o => ({ px: o.px ?? 0, py: o.py ?? 0 })), back: (x: number, y: number) => into(...out(x, y)) };
}

// Only shown in full screen, where there is no timeline to drag on.
const SeekBar = () => {
  const ref = useRef<HTMLInputElement>(null), { fps } = S.project;
  useEffect(() => { const show = () => { if (ref.current) ref.current.value = String(S.time); }; show(); return onTick(show); });
  return <input id="seek" ref={ref} type="range" aria-label="Seek" min={0} max={Math.max(1 / fps, projectEnd(S.project))} step={1 / fps} defaultValue={0} onChange={e => seek(+e.target.value)} />;
};

const Viewer = ({ pick }: { pick: (accept: string) => void }) => {
  useStore();
  const p = S.project;
  const host = useRef<HTMLDivElement>(null), view = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null), cropBox = useRef<HTMLDivElement>(null), words = useRef<HTMLDivElement>(null), pivot = useRef<HTMLDivElement>(null), queued = useRef(0);
  const [fitted, setSize] = useState([270, 480]), eye = document.fullscreenElement ? { z: 1, x: 0, y: 0 } : S.view, size = fitted.map(v => Math.round(v * eye.z)), [guides, setGuides] = useState<(number | null)[]>([null, null]); // where snap lines show, as parts of the frame
  const current = () => selected().find((c): c is TextClip | ImageClip => c.type !== 'audio' && !c.off && isActive(c, S.time));

  const cropping = () => { const c = S.crop && !S.playing && S.page === 'edit' ? current() : undefined; return c?.type === 'image' && c.id === S.crop ? c : undefined; };
  // Lay an element over a box on the canvas.
  const cover = (el: HTMLElement, b: Box, k: number) => Object.assign(el.style, { width: `${b.w * k}px`, height: `${b.h * k}px`, transform: `translate(${(b.x - b.w / 2) * k}px, ${(b.y - b.h / 2) * k}px) rotate(${b.r}deg) skewX(${b.skew}deg)` });

  // video pictures arrive a moment after they are asked for, then trigger another paint
  const [frames] = useState(() => new VideoFrames(1920, () => repaint()));

  const paint = () => {
    queued.current = 0;
    const cv = view.current, ctx = cv?.getContext('2d');
    if (!cv || !ctx || !box.current) return;
    frames.load(S.project, S.time, S.assets, S.project.fps, S.playing ? 1 : 0).catch(console.error);
    const cut = cropping(), pic = cut && pictureOf(cut), full = cut && pic ? uncropped(cut, pic, S.project, S.time - cut.start) : null;
    render(ctx, full ? { ...S.project, clips: S.project.clips.map(k => (k === cut ? full : k)) } : S.project, S.time, S.assets, frames);
    if (cropBox.current) { const f = full && bounds(ctx, full, S.time, S.assets); cropBox.current.hidden = !f; if (f) cover(cropBox.current, f, cv.clientWidth / cv.width); }
    const c = S.playing || S.page !== 'edit' || full ? undefined : current(), b = c && (c.type === 'text' ? textBox(ctx, c, S.time, S.project.clips) : bounds(ctx, c, S.time, S.assets, S.project.clips));
    let pin = c?.type === 'text' && b ? [valueAt(c, 'x', S.time - c.start) * cv.width, valueAt(c, 'y', S.time - c.start) * cv.height] : null;
    if (words.current) {
      const at = c?.type === 'text' && S.words ? wordBoxes(ctx, asShown(S.project, c), S.time) : [];
      if (S.words) pin = at.find(w => w.i === S.words![0])?.pin ?? null;
      [...words.current.children].forEach((el, i) => { const w = at.find(w => w.i === i); (el as HTMLElement).hidden = !w; if (w) cover(el as HTMLElement, w, cv.clientWidth / cv.width); });
    }
    box.current.hidden = !b;
    pivot.current!.hidden = !pin;
    if (pin) Object.assign(pivot.current!.style, { left: `${pin[0] / cv.width * 100}%`, top: `${pin[1] / cv.height * 100}%` });
    if (b) {
      box.current.dataset.kind = c!.type;
      const k = cv.clientWidth / cv.width;
      cover(box.current, b, k);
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
      const { width, height } = host.current!.getBoundingClientRect(), edge = document.fullscreenElement ? 0 : 32, k = Math.min((width - edge) / p.w, (height - edge) / p.h);
      setSize([Math.max(40, Math.round(p.w * k)), Math.max(40, Math.round(p.h * k))]);
    };
    const ro = new ResizeObserver(fit); ro.observe(host.current!);
    return () => ro.disconnect();
  }, [p.w, p.h]);

  // Pinch, or scroll with Command, zooms around the pointer like on the timeline. Scrolling moves a zoomed preview.
  useEffect(() => {
    const el = host.current!, wheel = (e: WheelEvent) => {
      const r = el.getBoundingClientRect(), { view: v } = S;
      if (document.fullscreenElement) return;
      if (e.ctrlKey || e.metaKey || e.altKey) { e.preventDefault(); zoomView(Math.exp(-e.deltaY / (e.ctrlKey ? 100 : 200)), e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2); }
      else if (v.z !== 1 || v.x || v.y) { e.preventDefault(); const f = view.current!; setUi({ view: { z: v.z, x: clamp(v.x - e.deltaX, -f.clientWidth / 2, f.clientWidth / 2), y: clamp(v.y - e.deltaY, -f.clientHeight / 2, f.clientHeight / 2) } }); } // never out of sight
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  const [resting, setResting] = useState(false), rest = useRef(0); // the pointer has not moved for a while
  const wake = () => { clearTimeout(rest.current); setResting(false); rest.current = window.setTimeout(() => setResting(true), 2500); };
  useEffect(() => { addEventListener('keydown', wake); document.addEventListener('fullscreenchange', wake); return () => { removeEventListener('keydown', wake); document.removeEventListener('fullscreenchange', wake); clearTimeout(rest.current); }; }, []);

  const fontKey = JSON.stringify(p.clips.flatMap(c => (c.type === 'text' ? [[c.font, c.weight, c.italic, clipText(c)]] : [])));
  useEffect(() => { ensureFonts(S.project.clips).catch((e: Error) => toast(e.message)).finally(repaint); }, [fontKey]);

  // preview resolution follows the screen, up to 1080 on the short side
  const k = Math.min(devicePixelRatio, 2, 1080 / Math.min(...size));

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button || S.playing || S.tap || S.page !== 'edit') return;
    if (S.crop) return setUi({ crop: null }); // pressing outside the crop finishes it
    const cv = view.current!, ctx = cv.getContext('2d')!, rect = cv.getBoundingClientRect(), z = cv.width / rect.width;
    const at = (ev: { clientX: number; clientY: number }) => [(ev.clientX - rect.left) * z, (ev.clientY - rect.top) * z];
    const [x0, y0] = at(e), handle = (e.target as HTMLElement).dataset.h;
    let c = handle ? current() : undefined;
    if (!c) {
      c = stack(p, S.time).reverse().find(c => { const b = !isLocked(c) && !(c.type === 'image' && c.below) && isActive(c, S.time) && bounds(ctx, c, S.time, S.assets, p.clips); return b && inside(b, x0, y0); });
      if (!c) return select([]);
      if (!S.sel.includes(c.id)) select([c.id]); else if (S.words) setUi({ words: null, pop: null });
    }
    if (isLocked(c)) return;
    e.preventDefault(); // no text selection while dragging
    (document.activeElement as HTMLElement | null)?.blur();
    const clip = c, b = bounds(ctx, clip, S.time, S.assets)!, t = S.time - clip.start;
    const o = { x: valueAt(clip, 'x', t), y: valueAt(clip, 'y', t), size: valueAt(clip, 'size', t), rot: valueAt(clip, 'rot', t) };
    // scaling and turning go around the pivot, unless the handle sits right on it
    const pin = { x: o.x * cv.width, y: o.y * cv.height }, mid = Math.hypot(x0 - pin.x, y0 - pin.y) < Math.hypot(b.w, b.h) * 0.1 ? b : pin, r0 = Math.hypot(x0 - mid.x, y0 - mid.y), a0 = Math.atan2(y0 - mid.y, x0 - mid.x);
    const off = [(b.x - pin.x) / cv.width, (b.y - pin.y) / cv.height]; // from the pivot to the middle, which is what snaps to the centre
    const grip = handle === 'piv' && clip.type === 'text' ? pivotGrip(ctx, clip, t) : null;
    const set = (k: 'x' | 'y' | 'size' | 'sx' | 'sy' | 'wrap', v: number) => { if (Math.abs((k === 'x' || k === 'y' || k === 'size' ? valueAt(clip, k, t) : read(clip, k) as number) - v) > 1e-6) edit(clip, k, v); }; // no keyframes for what did not change
    const shape = clip.type === 'image' ? [clip.sx, clip.sy] : [1, 1];
    const wide = clip.type === 'text' ? { b: textBox(ctx, clip, S.time), wrap: clip.wrap, most: Math.max(1, clip.wrap) } : null; // the box a text wraps in
    type Held = Pick<globalThis.PointerEvent, 'clientX' | 'clientY' | 'shiftKey' | 'altKey' | 'metaKey' | 'ctrlKey'>;
    let last: Held = e;
    const move = (ev: Held) => {
      last = ev;
      const [x, y] = at(ev), snap = S.snap && !ev.metaKey && !ev.ctrlKey; // Command lets go of the magnet
      if (handle === 'piv') {
        if (clip.type !== 'text' || !grip) return;
        const [dx, dy] = grip.back(x - x0, y - y0), near = (v: number, side: number, px: number) => { const f = v * grip.em / side, q = Math.round(f * 2) / 2; return snap && Math.abs(q) <= 0.5 && Math.abs(f - q) * px < 8 * z ? q * side / grip.em : v; }; // edges and middle of the box
        const px = near(grip.px + dx, grip.box.full.w, grip.box.w), py = near(grip.py + dy, grip.box.full.h, grip.box.h);
        if (grip.words) setWordPivot((_, i) => ({ px: grip.words![i].px + px - grip.px, py: grip.words![i].py + py - grip.py })); else setPivot(clip, { px, py });
      } else if (handle === 'rot') {
        const d = o.rot + (Math.atan2(y - mid.y, x - mid.x) - a0) * 180 / Math.PI, n = ((d % 360) + 540) % 360 - 180, near = Math.round(n / 45) * 45;
        edit(clip, 'rot', ev.shiftKey ? Math.round(n / 15) * 15 : snap && Math.abs(n - near) < 3 ? near : Math.round(n));
      } else if (handle && clip.type === 'image') { // like other apps: corners keep the shape, sides stretch. Shift swaps that, Option goes around the middle
        const keep = (handle.length === 2) !== ev.shiftKey, W = cv.width, H = cv.height;
        const q = resizeBox(b, handle, x - x0, y - y0, { keep, middle: ev.altKey || targets(clip).length > 1, min: Math.min(1, 20 / o.size), lines: snap ? [[0, W / 2, W], [0, H / 2, H]] : undefined, near: 8 * z }); // several pictures at once each stay in place
        setGuides([q.snap[0] === null ? null : q.snap[0] / W, q.snap[1] === null ? null : q.snap[1] / H]);
        set('size', keep ? o.size * q.kx : o.size); set('sx', keep ? shape[0] : shape[0] * q.kx); set('sy', keep ? shape[1] : shape[1] * q.ky);
        set('x', o.x + (q.x - b.x) / W); set('y', o.y + (q.y - b.y) / H);
      } else if (clip.type === 'text' && wide && (handle === 'e' || handle === 'w')) { // the words wrap anew: the other side and the top stay where they are
        const many = targets(clip).length > 1, W = cv.width, q = resizeBox(wide.b, handle, x - x0, y - y0, { keep: false, middle: many || ev.altKey, min: 0.02, lines: snap ? [[0, W / 2, W], []] : undefined, near: 8 * z });
        setGuides([q.snap[0] === null ? null : q.snap[0] / W, null]);
        set('wrap', clamp(wide.b.full.w * q.kx / W, 0.05, wide.most));
        if (many) return; // several lyrics at once each stay in place
        set('x', o.x); set('y', o.y);
        const side = ev.altKey ? 0 : handle === 'e' ? -1 : 1, from = wide.b.top(side), to = textBox(ctx, clip, S.time).top(side);
        set('x', o.x + (from[0] - to[0]) / W); set('y', o.y + (from[1] - to[1]) / cv.height);
      } else if (handle) {
        const size = Math.round(clamp(o.size * Math.hypot(x - mid.x, y - mid.y) / r0, 20, 6000));
        edit(clip, 'size', size);
        if (wide && !clip.keys.size?.length) set('wrap', Math.min(wide.most, wide.wrap * size / o.size)); // the box grows with its words, so the lines stay as they are
      }
      else {
        let nx = o.x + (x - x0) / cv.width, ny = o.y + (y - y0) / cv.height;
        if (ev.shiftKey) { if (Math.abs(x - x0) > Math.abs(y - y0)) ny = o.y; else nx = o.x; } // Shift keeps to one axis
        const sx = snap && Math.abs(nx + off[0] - 0.5) < 0.012, sy = snap && Math.abs(ny + off[1] - 0.5) < 0.012;
        setGuides([sx ? 0.5 : null, sy ? 0.5 : null]);
        edit(clip, 'x', sx ? 0.5 - off[0] : nx); edit(clip, 'y', sy ? 0.5 - off[1] : ny);
      }
    };
    const held = ({ shiftKey, altKey, metaKey, ctrlKey }: KeyboardEvent) => { if (last !== e) move({ clientX: last.clientX, clientY: last.clientY, shiftKey, altKey, metaKey, ctrlKey }); }; // pressing a modifier counts without moving
    const up = (ev: globalThis.PointerEvent) => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); removeEventListener('keydown', held); removeEventListener('keyup', held); setGuides([null, null]); commit(); if ((!handle || handle === 'piv') && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) showLyric(clip); };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up); addEventListener('keydown', held); addEventListener('keyup', held);
  };

  // Double-click: pick a word of a text, or crop a picture.
  const twice = (e: MouseEvent) => {
    const c = S.playing || S.tap || S.crop || S.page !== 'edit' ? undefined : current(), cv = view.current!, rect = cv.getBoundingClientRect(), z = cv.width / rect.width;
    if (!c || isLocked(c)) return;
    if (c.type === 'image') return toggleCrop();
    const x = (e.clientX - rect.left) * z, y = (e.clientY - rect.top) * z, hit = wordBoxes(cv.getContext('2d')!, asShown(S.project, c), S.time).find(b => inside(b, x, y));
    if (hit) setUi({ words: [hit.i], pop: { x: e.clientX, y: rect.top + (hit.y - hit.h / 2) / z } });
  };
  const text = S.words && !S.playing ? selected().find((c): c is TextClip => c.type === 'text') : undefined;
  // Press a word to add or drop it, or drag across several.
  const pickWord = (i: number, e: PointerEvent) => {
    e.stopPropagation(); e.preventDefault();
    const now = S.words ?? [], next = now.includes(i) ? now.filter(k => k !== i) : [...now, i].sort((a, b) => a - b), at = { x: e.clientX, y: S.pop?.y ?? e.clientY - 20 };
    if (next.length) setUi({ words: next, pop: at });
    const over = (ev: globalThis.PointerEvent) => { const j = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.dataset.word; if (j !== undefined && +j !== i) setUi({ words: text!.words.map((_, k) => k).filter(k => k >= Math.min(i, +j) && k <= Math.max(i, +j)), pop: at }); };
    const up = () => { removeEventListener('pointermove', over); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); };
    addEventListener('pointermove', over); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  };

  const cut = cropping(), side = (c: ImageClip) => (c.flip ? { ...c.crop, l: c.crop.r, r: c.crop.l } : c.crop); // as seen on screen
  const cropDown = (e: PointerEvent<HTMLDivElement>) => {
    e.stopPropagation(); e.preventDefault();
    const h = (e.target as HTMLElement).dataset.crop, pic = cut && pictureOf(cut), el = cropBox.current!, w = el.clientWidth, t = el.clientHeight, r = -valueAt(cut!, 'rot', S.time - cut!.start) * Math.PI / 180;
    if (e.button || !cut || !pic) return;
    if (!h) return setUi({ crop: null });
    const from = side(cut), move = (ev: globalThis.PointerEvent) => {
      const dx = ev.clientX - e.clientX, dy = ev.clientY - e.clientY;
      const next = dragCrop(from, h, (dx * Math.cos(r) - dy * Math.sin(r)) / w * 100, (dx * Math.sin(r) + dy * Math.cos(r)) / t * 100, S.cropShape * pic.h * cut.sy / (pic.w * cut.sx));
      setCrop(cut, cut.flip ? { ...next, l: next.r, r: next.l } : next);
    };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); commit(); };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  };

  const tap = S.tap, tapWord = (i: number) => {
    const u = tap?.units[i], c = p.clips.find(c => c.id === u?.[0]);
    return u && c?.type === 'text' ? (tap.byWord ? c.words[u[1]].w : clipText(c)) : '';
  };
  return (
    <main id="viewer" className={resting && S.playing ? 'resting' : ''} onPointerMove={wake} onPointerDown={wake}>
      <div id="stage" ref={host} onClick={e => { if (document.fullscreenElement && e.target === host.current) togglePlay(); }}>
        <div id="frame" style={{ width: size[0], height: size[1], translate: `${eye.x}px ${eye.y}px` }} onPointerDown={down} onDoubleClick={twice}
          onDragOver={e => { if (e.dataTransfer.types.includes(ASSET_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }}
          onDrop={e => { const id = e.dataTransfer.getData(ASSET_TYPE), r = e.currentTarget.getBoundingClientRect(); if (id) { e.preventDefault(); addOverlay(id, { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }); } }}>
          <canvas ref={view} className={p.bg.none ? 'clear' : ''} role="img" aria-label="Video preview" width={Math.round(size[0] * k)} height={Math.round(size[1] * k)} />
          {S.safe && (
            <div id="safe" aria-hidden="true" style={{ '--top': `${SAFE.top * 100}%`, '--bottom': `${SAFE.bottom * 100}%`, '--side': `${SAFE.side * 100}%`, '--rail': `${SAFE.rail * 100}%`, '--railtop': `${SAFE.railTop * 100}%` } as CSSProperties}>
              <i className="t">Name and audio</i><i className="b">Caption</i><i className="r">Buttons</i><i className="sl" /><i className="sr" />
            </div>
          )}
          {guides[0] !== null && <div className="guide gx" style={{ left: `${guides[0] * 100}%` }} />}{guides[1] !== null && <div className="guide gy" style={{ top: `${guides[1] * 100}%` }} />}
          <div id="box" ref={box} hidden>{['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se', 'rot'].map(h => <i key={h} data-h={h} className={h} />)}</div>
          {text && <div ref={words}>{text.words.map((w, i) => <i key={i} data-word={i} title={w.w} className={S.words!.includes(i) ? 'word on' : 'word'} onPointerDown={e => pickWord(i, e)} />)}</div>}
          <div id="pivot" ref={pivot} data-h="piv" title="Pivot: drag to choose the point this text scales and turns around" hidden />
          {cut && (
            <div id="crop" ref={cropBox} hidden onPointerDown={cropDown} onDoubleClick={e => { e.stopPropagation(); setUi({ crop: null }); }}>
              <div className="shade"><i style={{ left: `${side(cut).l}%`, right: `${side(cut).r}%`, top: `${cut.crop.t}%`, bottom: `${cut.crop.b}%` }} /></div>
              <div className="window" data-crop="move" style={{ left: `${side(cut).l}%`, right: `${side(cut).r}%`, top: `${cut.crop.t}%`, bottom: `${cut.crop.b}%` }}>{['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'].map(h => <b key={h} data-crop={h} className={h} />)}</div>
            </div>
          )}
          {!p.clips.length && (
            <div id="empty"><b>drop your song here</b><p>Add a lyrics file, videos and images too. You can drop them all at once.</p>
              <button className="main" onClick={() => pick('')}>Import media</button></div>
          )}
        </div>
        <div id="zoom" role="group" aria-label="Preview zoom">
          <button className="ghost" aria-label="Zoom out" title="Zoom out (Option -). You can also pinch, or hold Command and scroll." onClick={() => zoomView(0.8)}>−</button>
          <button className="ghost" title="Fit the preview (Option 0)" onClick={fitView}>{S.view.z === 1 ? 'Fit' : `${Math.round(S.view.z * 100)}%`}</button>
          <button className="ghost" aria-label="Zoom in" title="Zoom in (Option +). You can also pinch, or hold Command and scroll." onClick={() => zoomView(1.25)}>+</button>
        </div>
        {cut && (
          <div id="cropbar" role="toolbar" aria-label="Crop">
            {SHAPES.map(([name, v]) => <button key={name} className={S.cropShape === v ? 'on' : ''} aria-pressed={S.cropShape === v} onClick={() => setCropShape(cut, v)}>{name}</button>)}
            <button onClick={() => { setUi({ cropShape: 0 }); setCrop(cut, { l: 0, t: 0, r: 0, b: 0 }); }}>Reset</button><button className="main" onClick={() => setUi({ crop: null })}>Done</button>
          </div>
        )}
        {tap && (
          <div id="tap" role="group" aria-label="Tap sync">
            <p>Press Space as each {tap.byWord ? 'word' : 'line'} is sung</p>
            <b>{tapWord(tap.i)}</b><p className="next">{tapWord(tap.i + 1)}&nbsp;</p>
            <div className="row"><button className="main" onPointerDown={tapHit}>Tap</button><button onClick={() => tapEnd()}>Finish</button><button onClick={() => tapEnd(false)}>Cancel</button></div>
          </div>
        )}
      </div>
      <div id="transport">
        <SeekBar />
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
          <button className={S.crop ? 'ghost on' : 'ghost'} aria-pressed={!!S.crop} title="Crop the selected image or video with the mouse (C)" onClick={toggleCrop}><Icon n="crop" /></button>
          <button className={S.safe ? 'ghost on' : 'ghost'} aria-pressed={S.safe} aria-label="Reels safe area" title="Show what Instagram covers. This is never in the render." onClick={() => setUi({ safe: !S.safe })}><Icon n="phone" /></button>
          <button className={S.muted ? 'ghost on' : 'ghost'} aria-pressed={S.muted} aria-label="Mute preview" title="Mute the preview. Renders keep their sound." onClick={toggleMute}><Icon n={S.muted ? 'muted' : 'sound'} /></button>
          <button className="ghost" title="Full screen on or off (P)" onClick={toggleFull}><Icon n="full" /></button>
        </div>
        <span className="tc" title="Timeline length">{S.playing && S.rate !== 1 ? `${S.rate}x` : formatTimecode(projectEnd(p), p.fps)}</span>
      </div>
    </main>
  );
};

export default Viewer;
