import { useRef, useState, type ReactNode } from 'react';
import { keyNear } from '../engine.ts';
import { formatTimecode, parseTimecode } from '../timecode.ts';
import { jumpKey, localTime, S, toggleKey } from '../store.ts';
import type { Animatable, Clip } from '../types.ts';
import Icon from './Icon.tsx';

const tidy = (v: number) => +v.toFixed(2);

export interface NumProps {
  label: string; value: number; set: (v: number) => void; def?: number; min: number; max: number; step?: number; unit?: string;
  keys?: { clip: Clip; param: Animatable };
}
export const Num = ({ label, value, set, def, min, max, step = 1, unit, keys }: NumProps) => {
  const [draft, setDraft] = useState<string | null>(null), box = useRef<HTMLInputElement>(null);
  const send = (v: number) => { if (Number.isFinite(v)) set(Math.min(max, Math.max(min, v))); };
  const animated = !!keys?.clip.keys[keys.param]?.length;

  // Drag sideways on the number to change it, click to type. Shift is finer.
  const scrub = (e: React.PointerEvent<HTMLInputElement>) => {
    const el = box.current!;
    if (e.button || document.activeElement === el) return;
    e.preventDefault();
    let v = value, x = e.clientX, moved = 0;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - x; x = ev.clientX; moved += Math.abs(dx);
      if (moved > 3) { v = Math.min(max, Math.max(min, v + dx * step * (ev.shiftKey ? 0.1 : 1))); send(tidy(v)); }
    };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); if (moved <= 3) el.focus(); };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  };
  return (
    <div className="f">
      <span title="Double-click to reset" onDoubleClick={() => def !== undefined && set(def)}>{label}</span>
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={e => send(+e.target.value)} />
      <input ref={box} type="text" inputMode="decimal" className="num" aria-label={`${label} value`} value={draft ?? `${tidy(value)}${unit ?? ''}`} onPointerDown={scrub}
        onFocus={e => { const el = e.currentTarget; setDraft(String(tidy(value))); requestAnimationFrame(() => el.select()); }} onChange={e => setDraft(e.target.value)} onBlur={() => { if (draft?.trim()) send(parseFloat(draft)); setDraft(null); }}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const v = tidy(value + (e.key === 'ArrowUp' ? step : -step)); send(v); setDraft(String(v)); } }} />
      {keys ? (
        <span className="keys">
          {animated && <button className="ghost" aria-label={`Previous ${label} keyframe`} onClick={() => jumpKey(keys.clip, keys.param, -1)}>‹</button>}
          <button className={`ghost dia ${animated ? 'has' : ''} ${keyNear(keys.clip, keys.param, localTime(keys.clip)) >= 0 ? 'on' : ''}`} aria-label={`${label} keyframe`} title="Add or remove a keyframe at the playhead" onClick={() => toggleKey(keys.clip, keys.param)}><Icon n="key" /></button>
          {animated && <button className="ghost" aria-label={`Next ${label} keyframe`} onClick={() => jumpKey(keys.clip, keys.param, 1)}>›</button>}
        </span>
      ) : <span />}
      {def !== undefined && Math.abs(value - def) > 0.005 ? <button className="ghost reset" aria-label={`Reset ${label}`} title="Reset" onClick={() => set(def)}><Icon n="reset" /></button> : <span />}
    </div>
  );
};

// A time you can type: 00:00:05:12, or just 512.
export const TimeField = ({ label, value, set }: { label: string; value: number; set: (t: number) => void }) => {
  const [draft, setDraft] = useState<string | null>(null), { fps } = S.project;
  const done = () => { const t = draft === null ? null : parseTimecode(draft, fps); if (t !== null && draft !== formatTimecode(value, fps)) set(t); setDraft(null); };
  return (
    <label className="time"><span>{label}</span>
      <input type="text" value={draft ?? formatTimecode(value, fps)} onFocus={e => { const el = e.currentTarget; setDraft(formatTimecode(value, fps)); requestAnimationFrame(() => el.select()); }}
        onChange={e => setDraft(e.target.value)} onBlur={done} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setDraft(null); }} />
    </label>
  );
};

export const Color = ({ label, value, set }: { label: string; value: string; set: (v: string) => void }) => <label className="f"><span>{label}</span><input type="color" value={value} onChange={e => set(e.target.value)} /></label>;
export const Check = ({ label, value, set }: { label: string; value: boolean; set: (v: boolean) => void }) => <label className="f"><span>{label}</span><input type="checkbox" checked={value} onChange={e => set(e.target.checked)} /></label>;
export const Choice = ({ label, value, set, options }: { label: string; value: string | number; set: (v: string) => void; options: (readonly [string | number, string])[] }) => (
  <label className="f"><span>{label}</span><select className="wide" value={value} onChange={e => set(e.target.value)}>{options.map(([v, name]) => <option key={v} value={v}>{name}</option>)}</select></label>
);
export const Section = ({ title, open = true, reset, children }: { title: string; open?: boolean; reset?: () => void; children: ReactNode }) => (
  <details open={open}>
    <summary><span className="grow">{title}</span>{reset && <button className="ghost reset" aria-label={`Reset ${title}`} title={`Reset ${title}`} onClick={e => { e.preventDefault(); reset(); }}><Icon n="reset" /></button>}</summary>
    <div className="body">{children}</div>
  </details>
);
