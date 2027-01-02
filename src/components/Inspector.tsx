import { Fragment, useEffect, useReducer, useRef, useState } from 'react';
import { ANIMS, BLENDS, clipText, EASES, LOOPS, MASKS, newClip, REVEALS, setClipText, span, spreadWords, TEXT_ONLY, toOwn, TRANS, valueAt } from '../engine.ts';
import { EFFECT_NAMES, EFFECTS } from '../fx.ts';
import { nearestWeight, weightsOf } from '../fonts.ts';
import { EFFECT_SETS, RAMPS, TEXT_STYLES } from '../styles.ts';
import { applyLayout, applyStyle, canCut, copyMotion, cutAll, deleteStyle, edit, editOne, editWords, fitFrame, hasCut, isLocked, isPicture, isVideo, keysHere, limitOne, linked, localTime, lyricClips, markBeats, mediaDur, motions, myStyles, normalize, onTick, pickedWords, pivotTo, PLACES, placeIn, previewClip, read, replaceImage, saveStyle, select, selected, separatePicked, setCrop, targets, undoCut, setEase, setEffects, setPivot, setWordPivot, setRamp, setSpeed, setTiming, setUi, toAllLyrics, toggleCrop, transitionEverywhere, twins, useStore } from '../store.ts';
import type { Animatable, AudioClip, Ease, EffectName, ImageClip, Motion, Project, Shape, TextClip, TransName, VisualClip } from '../types.ts';
import { Check, Choice, Color, Num, Section, TimeField } from './controls.tsx';
import FontPicker from './FontPicker.tsx';

const names = (o: Record<string, string | readonly [string, unknown]>) => Object.entries(o).map(([k, v]): [string, string] => [k, typeof v === 'string' ? v : v[0]]);
const DEFAULTS = { text: newClip('text'), image: newClip('image'), audio: newClip('audio') };

const PLAIN: ImageClip['fx'] = { brightness: 100, contrast: 100, saturate: 100, hue: 0, grayscale: 0, sepia: 0 };
const LOOKS: Record<string, Partial<ImageClip['fx']>> = {
  Original: {}, 'Black and white': { grayscale: 100, contrast: 115 }, Warm: { sepia: 35, saturate: 130 }, Vivid: { saturate: 165, contrast: 112 },
  Faded: { contrast: 80, brightness: 112, saturate: 75 }, 'Deep fried': { saturate: 300, contrast: 180, brightness: 108 }, Cool: { hue: 18, saturate: 90, brightness: 104 },
};
const lookValues = (k: string) => Object.entries({ ...PLAIN, ...LOOKS[k] }) as [keyof ImageClip['fx'], number][];
export const SIZES = [['1080x1920', 'Reel 9:16'], ['1080x1350', 'Portrait 4:5'], ['1080x1080', 'Square 1:1'], ['1440x1080', 'Classic 4:3'], ['1920x1080', 'Wide 16:9']] as const;

const TimelinePanel = ({ p }: { p: Project }) => (
  <>
    <Section title="Timeline format">
      <Choice label="Size" value={`${p.w}x${p.h}`} options={[...SIZES]} set={v => editOne(() => { [p.w, p.h] = v.split('x').map(Number); })} />
      <Choice label="Frame rate" value={p.fps} options={[24, 25, 30, 60].map(f => [f, `${f} fps`])} set={v => editOne(() => (p.fps = +v))} />
      <div className="f"><span>Arrange all</span><div className="row wide"><button onClick={() => applyLayout('stack')}>Stacked</button><button onClick={() => applyLayout('side')}>Side by side</button></div></div>
    </Section>
    <Section title="Background">
      <Check label="Transparent, text only" value={!!p.bg.none} set={v => editOne(() => (p.bg.none = v))} />
      {p.bg.none ? <p className="hint">Pictures and videos are hidden, not removed. Renders as a WebM file with a see-through background.</p> : <>
      <Color label="From" value={p.bg.c1} set={v => editOne(() => (p.bg.c1 = v))} />
      <Color label="To" value={p.bg.c2} set={v => editOne(() => (p.bg.c2 = v))} />
      <Num label="Angle" value={p.bg.angle} def={180} min={0} max={360} set={v => editOne(() => (p.bg.angle = v))} /></>}
    </Section>
    <p className="hint pad">Select a clip to see its settings.</p>
  </>
);

// Connects controls to a clip parameter: current value, how to change it, and its default for the reset buttons.
const binder = (c: TextClip | ImageClip | AudioClip) => {
  const def = (path: string) => read(DEFAULTS[c.type], path);
  return {
    num: (path: string, to = (v: number) => v, from = (v: number) => v) => ({ value: to(read(c, path) as number), def: to(def(path) as number), set: (v: number) => edit(c, path, from(v)) }),
    str: (path: string) => ({ value: read(c, path) as string, set: (v: string) => edit(c, path, v) }),
    bool: (path: string) => ({ value: read(c, path) as boolean, set: (v: boolean) => edit(c, path, v) }),
    reset: (...paths: string[]) => () => paths.forEach(k => { const v = def(k); if (v && typeof v === 'object') Object.entries(v).forEach(([a, x]) => edit(c, `${k}.${a}`, x)); else edit(c, k, v); }),
  };
};
const pct = [(v: number) => v * 100, (v: number) => v / 100] as const;

const toDb = (v: number) => (v <= 0.001 ? -60 : 20 * Math.log10(v)), fromDb = (v: number) => (v <= -60 ? 0 : 10 ** (v / 20));

// Without keyframes a new speed changes the clip's length. With them it sets the speed at the playhead and the length stays.
const Speed = ({ c }: { c: AudioClip | ImageClip }) => {
  const ramped = !!c.keys.speed?.length, filmed = isVideo(c) || (c.type === 'audio' && !!c.link), v = valueAt(c, 'speed', localTime(c)) * 100;
  return (
    <>
      <Num label="Speed" min={ramped ? 5 : 25} max={ramped ? 1000 : 400} unit="%" value={v} def={ramped ? undefined : 100} set={v => (ramped ? edit(c, 'speed', v / 100) : setSpeed(c, v / 100))} keys={filmed ? { clip: c, param: 'speed' } : undefined} />
      {isVideo(c) && <Choice label="Speed ramp" value={ramped ? 'own' : ''} options={[['', 'None'], ...(ramped ? [['own', 'Set by keyframes'] as [string, string]] : []), ...Object.keys(RAMPS).map((k): [string, string] => [k, k])]}
        set={k => { if (c.type === 'image' && k !== 'own') setRamp(c, RAMPS[k] ?? null); }} />}
    </>
  );
};

// Show or play a different part of the file without moving the clip.
const Slip = ({ c }: { c: AudioClip | ImageClip }) => {
  const slack = Math.max(0, mediaDur(c) - span(c, c.dur));
  return <Num label="Slip" min={0} max={+Math.max(slack, 0.01).toFixed(2)} step={0.05} unit=" s" value={c.offset} set={v => editOne(() => twins(c).forEach(o => (o.offset = Math.min(v, slack))))} />;
};

const AudioPanel = ({ c }: { c: AudioClip }) => {
  const S = useStore(), b = binder(c);
  return (
    <>
      <Section title="Clip volume" reset={() => { editOne(() => { delete c.keys.volume; }); b.reset('volume', 'pan', 'fadeIn', 'fadeOut')(); }}>
        <Num label="Volume" min={-60} max={12} step={0.5} unit=" dB" {...b.num('volume', toDb, fromDb)} value={toDb(valueAt(c, 'volume', localTime(c)))} keys={{ clip: c, param: 'volume' }} />
        <Num label="Pan" min={-100} max={100} {...b.num('pan', ...pct)} />
        <Num label="Fade in" min={0} max={10} step={0.1} unit=" s" {...b.num('fadeIn')} />
        <Num label="Fade out" min={0} max={10} step={0.1} unit=" s" {...b.num('fadeOut')} />
        <button onClick={() => normalize(c)} title="Set the volume so the loudest moment is just below clipping">Normalize</button>
      </Section>
      <Section title="Speed and source">
        <Speed c={c} />
        {!c.link && <label className="row small"><input type="checkbox" checked={S.retime} onChange={e => setUi({ retime: e.target.checked })} />Lyrics, images and videos follow the speed</label>}
        <p className="hint">Pitch changes with speed, like slowed or sped-up edits.</p>
        <Slip c={c} />
        <button onClick={() => markBeats(c)} title="Put a marker on every strong beat, so clips snap to them">Mark beats</button>
      </Section>
      <Section title="Equalizer" reset={b.reset('low', 'mid', 'high')}>
        <Num label="Low" min={-24} max={24} step={0.5} unit=" dB" {...b.num('low')} />
        <Num label="Mid" min={-24} max={24} step={0.5} unit=" dB" {...b.num('mid')} />
        <Num label="High" min={-24} max={24} step={0.5} unit=" dB" {...b.num('high')} />
      </Section>
      <Section title="Reverb" reset={b.reset('reverb')}><Num label="Amount" min={0} max={100} unit="%" {...b.num('reverb', ...pct)} /></Section>
    </>
  );
};

const Words = ({ c }: { c: TextClip }) => {
  const [draft, setDraft] = useState<string | null>(null); // holds trailing spaces and blank lines that the clip itself drops
  return <textarea rows={2} aria-label="Text" value={draft ?? clipText(c)} onBlur={() => { if (draft !== null) limitOne(c.id); setDraft(null); }} onChange={e => { const text = e.target.value; setDraft(text); editOne(() => setClipText(c, text)); }} />;
};

const CURVES = names(EASES).filter(([k]) => k !== 'hold');
// One animation: pick a preset, tune it, or build one from scratch and keep it. set takes a setting like 'dur' or 'own.x', or '' for the whole animation.
const MotionFields = ({ label, m, set, gap, small }: { label: string; m: Motion; set: (path: string, v: unknown) => void; gap?: boolean; small?: boolean }) => {
  const [name, setName] = useState<string | null>(null), mine = motions.all(), same = Object.keys(mine).find(k => JSON.stringify(mine[k]) === JSON.stringify(m));
  const n = (path: string) => ({ value: read(m, path) as number, set: (v: number) => set(path, v) });
  const save = () => { if (name?.trim()) motions.save(name.trim(), m); setName(null); };
  return (
    <>
      <Choice label={label} value={same ? `my:${same}` : m.type} options={[...names(ANIMS).filter(([k]) => k !== 'own'), ['own', 'Custom'], ...Object.keys(mine).map((k): [string, string] => [`my:${k}`, `★ ${k}`])]}
        set={v => (v.startsWith('my:') ? set('', mine[v.slice(3)]) : v === 'own' ? set('', toOwn({ ...m, type: 'none' }, 1)) : set('type', v))} />
      {m.type !== 'none' && <>
        <Num label="Duration" min={0.02} max={2} step={0.01} unit=" s" {...n('dur')} />
        <Num label="Strength" min={0} max={300} unit="%" def={100} value={(m.amount ?? 1) * 100} set={v => set('amount', v / 100)} />
        <Choice label="Curve" value={m.ease ?? 'linear'} options={CURVES} set={v => set('ease', v)} />
        {gap && <Num label="Letter delay" min={0} max={0.3} step={0.005} unit=" s" def={0.05} {...n('gap')} />}
        {m.type === 'own' ? <>
          <p className="hint">Where it starts from, or goes to on the way out:</p>
          <Num label="Move X" min={-1000} max={1000} def={0} {...n('own.x')} />
          <Num label="Move Y" min={-1000} max={1000} def={0} {...n('own.y')} />
          <Num label="Own heights" min={-200} max={200} unit="%" def={0} value={m.own!.h * 100} set={v => set('own.h', v / 100)} />
          <Num label="Scale" min={0} max={500} unit="%" def={100} value={m.own!.s * 100} set={v => set('own.s', v / 100)} />
          <Num label="Stretch X" min={-300} max={300} unit="%" def={100} value={m.own!.sx * 100} set={v => set('own.sx', v / 100)} />
          <Num label="Stretch Y" min={-300} max={300} unit="%" def={100} value={m.own!.sy * 100} set={v => set('own.sy', v / 100)} />
          <Num label="Rotation" min={-360} max={360} unit="°" def={0} {...n('own.r')} />
          <Num label="Lean" min={-70} max={70} unit="°" def={0} {...n('own.skew')} />
          <Num label="Blur" min={0} max={80} def={0} {...n('own.b')} />
          <Num label="Opacity" min={0} max={100} unit="%" def={100} value={m.own!.a * 100} set={v => set('own.a', v / 100)} />
          <Check label="Hide outside" value={m.own!.cut} set={v => set('own.cut', v)} />
          {same ? <button onClick={() => motions.drop(same)}>Delete “{same}” from my animations</button> : name === null ? <button onClick={() => setName('')}>Save to my animations</button>
            : <div className="row"><input className="grow" type="text" autoFocus aria-label="Animation name" placeholder="Name" value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setName(null); }} /><button disabled={!name.trim()} onClick={save}>Save</button></div>}
        </> : <button title="Turn this preset into a custom animation, so you can change every part of it" onClick={() => set('', toOwn(m, small ? 0.12 : 1))}>Customise</button>}
      </>}
    </>
  );
};
const motionOf = (c: TextClip | ImageClip, path: string) => ({ m: read(c, path) as Motion, set: (k: string, v: unknown) => edit(c, k ? `${path}.${k}` : path, v) });

const PIVOTS: [string, string][] = [['', 'Choose a place'], ['0,0', 'Middle'], ['-0.5,0', 'Left'], ['0.5,0', 'Right'], ['0,-0.5', 'Top'], ['0,0.5', 'Bottom'], ['-0.5,-0.5', 'Top left'], ['0.5,-0.5', 'Top right'], ['-0.5,0.5', 'Bottom left'], ['0.5,0.5', 'Bottom right']];
// Width, height, lean and pivot, for a whole text or its picked words. em: pixels in one font size
const ShapeFields = ({ c, q, em, set, pivot }: { c: TextClip; q: Partial<Shape>; em: number; set: (k: 'sx' | 'sy' | 'skew', v: number) => void; pivot: (to: { px?: number; py?: number }) => void }) => (
  <>
    <Num label="Width" min={-400} max={400} unit="%" def={100} value={(q.sx ?? 1) * 100} set={v => set('sx', v / 100)} />
    <Num label="Height" min={-400} max={400} unit="%" def={100} value={(q.sy ?? 1) * 100} set={v => set('sy', v / 100)} />
    <Num label="Lean" min={-70} max={70} unit="°" def={0} value={-(q.skew ?? 0)} set={v => set('skew', -v)} />
    <Choice label="Pivot" value="" options={PIVOTS} set={k => { if (k) pivotTo(c, ...(k.split(',').map(Number) as [number, number])); }} />
    <Num label="Pivot X" min={-1500} max={1500} def={0} value={(q.px ?? 0) * em} set={v => pivot({ px: v / em })} />
    <Num label="Pivot Y" min={-1500} max={1500} def={0} value={-(q.py ?? 0) * em} set={v => pivot({ py: -v / em })} />
  </>
);
// Settings for the picked words only.
const WORD_SHAPE = ['x', 'y', 'r', 'sx', 'sy', 'skew', 'px', 'py'] as const;
const WordPanel = ({ c, words }: { c: TextClip; words: number[] }) => {
  const w = c.words[words[0]], on = (side: 'in' | 'out') => {
    const base = side === 'in' ? c.unit : c.leave;
    return { m: w[side] ?? base, set: (k: string, v: unknown) => editWords(o => { // a word starts from the animation of its line
      const m = structuredClone(o[side] ?? base) as unknown as Record<string, unknown>;
      if (!k) { o[side] = structuredClone(v) as Motion; return; }
      const [a, b] = k.split('.'); if (b) (m[a] as Record<string, unknown>)[b] = v; else m[a] = v;
      o[side] = m as unknown as Motion;
    }) };
  };
  return (
    <>
      <Section title="Words">
        <p className="hint">Press words to pick them. Changes here apply to the picked words only.</p>
        <div className="styles">{c.words.map((k, i) => <button key={i} aria-pressed={words.includes(i)} className={words.includes(i) ? 'on' : ''} onClick={() => { const next = words.includes(i) ? words.filter(j => j !== i) : [...words, i].sort((a, b) => a - b); if (next.length) setUi({ words: next }); }}>{k.w}</button>)}</div>
        <Color label="Colour" value={w.color ?? c.color} set={v => editWords(o => (o.color = v))} />
        <Num label="Size" min={20} max={600} unit="%" def={100} value={(w.size ?? 1) * 100} set={v => editWords(o => (o.size = v / 100))} />
        <button onClick={separatePicked} title="Turn these words into a lyric of their own, sized to fill the lyric box">Make separate</button>
      </Section>
      <Section title="Transform" reset={() => editWords(o => { for (const k of WORD_SHAPE) delete o[k]; })}>
        <Num label="Position X" min={-1500} max={1500} def={0} value={w.x ?? 0} set={v => editWords(o => (o.x = v))} />
        <Num label="Position Y" min={-1500} max={1500} def={0} value={-(w.y ?? 0)} set={v => editWords(o => (o.y = -v))} />
        <Num label="Rotation" min={-360} max={360} unit="°" def={0} value={w.r ?? 0} set={v => editWords(o => (o.r = v))} />
        <ShapeFields c={c} q={w} em={c.size * (w.size ?? 1)} set={(k, v) => editWords(o => (o[k] = v))} pivot={to => setWordPivot(() => to)} />
      </Section>
      <Section title="These words in"><MotionFields label="Animation" small gap={c.reveal === 'letter'} {...on('in')} /></Section>
      <Section title="These words out"><MotionFields label="Animation" small gap {...on('out')} /></Section>
      <div className="pad row wrap"><button onClick={() => previewClip(c)}>Play this line</button><button onClick={() => editWords(o => { delete o.in; delete o.out; delete o.color; delete o.size; for (const k of WORD_SHAPE) delete o[k]; })}>Clear word settings</button></div>
    </>
  );
};

const Styles = ({ c }: { c: TextClip }) => {
  const [name, setName] = useState<string | null>(null), mine = myStyles();
  const save = () => { if (name?.trim()) saveStyle(c, name.trim()); setName(null); };
  return (
    <Section title="Styles">
      <div className="styles">
        {Object.entries(TEXT_STYLES).map(([k, look]) => <button key={k} onClick={() => applyStyle(c, look)}>{k}</button>)}
        {Object.entries(mine).map(([k, look]) => <span key={k} className="mine"><button onClick={() => applyStyle(c, look)}>{k}</button><button aria-label={`Delete style ${k}`} title="Delete this style" onClick={() => deleteStyle(k)}>×</button></span>)}
      </div>
      {name === null ? <button onClick={() => setName('')}>Save this style</button>
        : <div className="row"><input className="grow" type="text" autoFocus aria-label="Style name" placeholder="Name" value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setName(null); }} /><button disabled={!name.trim()} onClick={save}>Save</button></div>}
    </Section>
  );
};

const TitlePanel = ({ c }: { c: TextClip }) => {
  const b = binder(c), [picking, setPicking] = useState(false);
  return (
    <>
      <Styles c={c} />
      <Section title="Text">
        <Words c={c} key={c.id} />
        <button id="fontbtn" style={{ fontFamily: `"${c.font}"` }} onClick={() => setPicking(true)} title="Choose a Google font">{c.font}</button>
        <Choice label="Weight" value={c.weight} set={v => edit(c, 'weight', +v)} options={weightsOf(c.font).map(w => [w, String(w)])} />
        <Check label="Italic" {...b.bool('italic')} />
        <Color label="Colour" {...b.str('color')} />
        <Check label="Gradient" {...b.bool('gradient')} />
        {c.gradient && <Color label="Fades to" {...b.str('color2')} />}
        {c.reveal === 'karaoke' && <Color label="Sung colour" {...b.str('accent')} />}
        <Choice label="Alignment" {...b.str('align')} options={[['left', 'Left'], ['center', 'Centre'], ['right', 'Right']]} />
        <Choice label="Case" {...b.str('caps')} options={[['none', 'As typed'], ['upper', 'UPPERCASE'], ['lower', 'lowercase']]} />
        <Num label="Tracking" min={-20} max={60} {...b.num('spacing')} />
        <Num label="Line spacing" min={0.6} max={2.5} step={0.05} {...b.num('leading')} />
        <Num label="Curve" min={-100} max={100} {...b.num('curve')} />
        <Num label="Text width" min={5} max={100} unit="%" {...b.num('wrap', ...pct)} />
      </Section>
      <Section title="Words" open={false}>
        <div className="wordrow head"><span>Word</span><span>Starts (s)</span><span>Size (%)</span><span>Colour</span></div>
        {c.words.map((w, i) => (
          <div key={i} className="wordrow">
            <span>{w.w}</span>
            <input type="number" step="0.05" min="0" max={c.dur.toFixed(2)} aria-label={`${w.w} starts after, in seconds`} value={+w.t.toFixed(2)} onChange={e => { const t = Math.min(c.dur, Math.max(0, +e.target.value || 0)); editOne(() => (w.t = t)); }} />
            <input type="number" step="10" min="20" max="400" aria-label={`${w.w} size in percent`} value={Math.round((w.size ?? 1) * 100)} onChange={e => { const v = +e.target.value; if (v >= 10 && v <= 400) editOne(() => (w.size = v / 100)); }} />
            <input type="color" aria-label={`${w.w} colour`} value={w.color ?? c.color} onChange={e => { const v = e.target.value; editOne(() => (w.color = v)); }} />
          </div>
        ))}
        <div className="row wrap">
          <button onClick={() => editOne(() => spreadWords(c.words, c.dur))}>Spread evenly</button>
          <button onClick={() => editOne(() => c.words.forEach(w => { delete w.color; delete w.size; delete w.in; delete w.out; }))}>Clear word styles</button>
        </div>
      </Section>
      <Section title="Outline" reset={b.reset('border')} open={c.border.w > 0}>
        <Num label="Width" min={0} max={80} {...b.num('border.w')} />
        <Color label="Colour" {...b.str('border.color')} />
      </Section>
      <Section title="Background box" reset={b.reset('box')} open={c.box.a > 0}>
        <Num label="Opacity" min={0} max={100} unit="%" {...b.num('box.a', ...pct)} />
        <Color label="Colour" {...b.str('box.color')} />
        {c.lyric && <Check label="Same for all" {...b.bool('box.same')} />}
        <Num label="Padding" min={0} max={150} {...b.num('box.pad')} />
        <Num label="Corner radius" min={0} max={150} {...b.num('box.radius')} />
      </Section>
      <Shadow c={c} />
      <Effects c={c} />
      {picking && <FontPicker clip={c} close={() => setPicking(false)} choose={f => { edit(c, 'weight', nearestWeight(f, c.weight)); edit(c, 'font', f); setPicking(false); }} />}
    </>
  );
};

const Shadow = ({ c }: { c: TextClip | ImageClip }) => {
  const b = binder(c);
  return (
    <Section title="Drop shadow" reset={b.reset('shadow')} open={c.type === 'image'}>
      <Num label="Strength" min={0} max={100} unit="%" {...b.num('shadow.a', ...pct)} />
      <Num label="Blur" min={0} max={150} {...b.num('shadow.blur')} />
      <Num label="Offset X" min={-100} max={100} {...b.num('shadow.x')} />
      <Num label="Offset Y" min={-100} max={100} {...b.num('shadow.y')} />
      <Color label="Colour" {...b.str('shadow.color')} />
    </Section>
  );
};

const GROUPS = [...new Set(EFFECT_NAMES.map(k => EFFECTS[k][1]))];
const Effects = ({ c }: { c: TextClip | ImageClip }) => {
  const b = binder(c), [q, setQ] = useState(''), [shown, setShown] = useState<EffectName[]>([]), on = EFFECT_NAMES.filter(k => c.effects[k] || shown.includes(k)); // one dragged to 0 stays until the panel closes
  const flip = (k: EffectName) => { const off = on.includes(k); setShown(off ? shown.filter(s => s !== k) : [...shown, k]); edit(c, `effects.${k}`, off ? 0 : ['invert', 'duotone', 'thermal', 'neon', 'sketch', 'film'].includes(k) ? 100 : 50); };
  // every word typed has to start a word of the name, the group or the short name in the code (bulge, strobe)
  const hit = (s: string) => q.toLowerCase().replace('color', 'colour').split(/\s+/).every(w => ` ${s}`.toLowerCase().includes(` ${w}`));
  const looks = Object.entries(EFFECT_SETS).filter(([k]) => hit(`${k} looks`)), groups = GROUPS.map(g => [g, EFFECT_NAMES.filter(k => EFFECTS[k][1] === g && hit(`${k} ${EFFECTS[k][0]} ${g}`))] as const).filter(([, ks]) => ks.length);
  return (
    <Section title="Effects" reset={() => { setShown([]); setEffects(c, {}); }}>
      <input type="search" placeholder="Search effects" aria-label="Search effects" value={q} onChange={e => setQ(e.target.value)} />
      {on.length > 0 && <h4>In use</h4>}
      {on.map(k => <Num key={k} label={EFFECTS[k][0]} min={k === 'warm' ? -100 : 0} max={100} {...b.num(`effects.${k}`)} />)}
      {on.includes('duotone') && <><Color label="Dark parts" {...b.str('tone.dark')} /><Color label="Light parts" {...b.str('tone.light')} /></>}
      {on.length > 0 && <Choice label="Strength" value={c.fxMove} set={v => edit(c, 'fxMove', v as VisualClip['fxMove'])} options={[['steady', 'Steady'], ['beat', 'Hits on the beat'], ['up', 'Builds up'], ['down', 'Fades away']]} />}
      {looks.length > 0 && <><h4>Looks</h4><div className="styles fx">{looks.map(([k, [set, move]]) => <button key={k} title="Replaces the effects in use" onClick={() => { setShown([]); setEffects(c, set, move); }}>{k}</button>)}</div></>}
      {groups.map(([g, ks]) => <Fragment key={g}><h4>{g}</h4><div className="styles fx">{ks.map(k => <button key={k} aria-pressed={on.includes(k)} className={on.includes(k) ? 'on' : ''} onClick={() => flip(k)}>{EFFECTS[k][0]}</button>)}</div></Fragment>)}
      {!looks.length && !groups.length && <p className="hint">No effect matches “{q}”.</p>}
    </Section>
  );
};

const STICKER: [string, number | string][] = [['border.w', 18], ['border.color', '#ffffff'], ['radius', 0], ['shadow.a', 0.4], ['shadow.color', '#000000'], ['shadow.blur', 16], ['shadow.x', 0], ['shadow.y', 5]];
const LookPanel = ({ c }: { c: ImageClip }) => {
  const b = binder(c), file = useRef<HTMLInputElement>(null);
  return (
    <>
      <Section title="Border" reset={b.reset('border', 'radius')}>
        <button className="big" title="A white border and a soft drop shadow around the shape of the picture. Remove the background first." onClick={() => { for (const [k, v] of STICKER) edit(c, k, v); }}>Sticker border and shadow</button>
        <Num label="Width" min={0} max={80} {...b.num('border.w')} />
        <Color label="Colour" {...b.str('border.color')} />
        <Num label="Corner radius" min={0} max={50} {...b.num('radius')} />
      </Section>
      <Shadow c={c} />
      <Section title="Filters" reset={b.reset('fx')}>
        <Choice label="Look" value={Object.keys(LOOKS).find(k => lookValues(k).every(([a, v]) => c.fx[a] === v)) ?? ''} options={[['', 'Custom'], ...Object.keys(LOOKS).map((k): [string, string] => [k, k])]}
          set={k => { if (k) lookValues(k).forEach(([a, v]) => edit(c, `fx.${a}`, v)); }} />
        <Num label="Brightness" min={0} max={250} {...b.num('fx.brightness')} />
        <Num label="Contrast" min={0} max={250} {...b.num('fx.contrast')} />
        <Num label="Saturation" min={0} max={400} {...b.num('fx.saturate')} />
        <Num label="Hue" min={-180} max={180} {...b.num('fx.hue')} />
        <Num label="Greyscale" min={0} max={100} {...b.num('fx.grayscale')} />
        <Num label="Sepia" min={0} max={100} {...b.num('fx.sepia')} />
      </Section>
      <Effects c={c} />
      <Section title="Mask" reset={b.reset('mask')} open={c.mask.type !== 'none'}>
        <Choice label="Shape" {...b.str('mask.type')} options={names(MASKS)} />
        {c.mask.type !== 'none' && <>
          <Num label="Size" min={1} max={300} unit="%" {...b.num('mask.size')} />
          <Num label="Position X" min={-100} max={100} {...b.num('mask.x')} />
          <Num label="Position Y" min={-100} max={100} {...b.num('mask.y')} />
          <Num label="Rotation" min={-180} max={180} unit="°" {...b.num('mask.turn')} />
          <Num label="Soft edge" min={0} max={100} {...b.num('mask.soft')} />
          <Check label="Invert" {...b.bool('mask.flip')} />
        </>}
      </Section>
      {!c.below && <Section title="Green screen" reset={b.reset('key')} open={c.key.on}>
        <Check label="Remove" {...b.bool('key.on')} />
        <Color label="Screen colour" {...b.str('key.color')} />
        <Num label="Range" min={0} max={100} {...b.num('key.range')} />
        <Num label="Softness" min={0} max={100} {...b.num('key.soft')} />
      </Section>}
      {!c.below && <Section title="Source">
        <Speed c={c} />
        {isVideo(c) ? <Slip c={c} /> : <button onClick={() => file.current!.click()}>Replace image</button>}
        <input ref={file} type="file" accept="image/*" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void replaceImage(c, f); e.target.value = ''; }} />
      </Section>}
    </>
  );
};

const AnimationPanel = ({ c }: { c: TextClip | ImageClip }) => {
  const b = binder(c), perPart = c.type === 'text' && ['word', 'letter', 'single'].includes(c.reveal);
  return (
    <>
      {c.type === 'text' && (
        <Section title="Lyric reveal" reset={b.reset('reveal', 'unit', 'flow')}>
          <Choice label="Reveal" {...b.str('reveal')} options={names(REVEALS)} />
          {['word', 'letter'].includes(c.reveal) && <Check label="Re-centre" {...b.bool('flow')} />}
          <div className="row wrap"><button onClick={() => previewClip(c)}>Play this line</button><button title="Give every other text in the project this animation" onClick={() => copyMotion(c)}>Copy to all text</button></div>
        </Section>
      )}
      {c.type === 'text' && perPart && <Section title={c.reveal === 'letter' ? 'Each letter in' : 'Each word in'} reset={b.reset('unit')}><MotionFields label="Animation" small gap={c.reveal === 'letter'} {...motionOf(c, 'unit')} /></Section>}
      {c.type === 'text' && <Section title="Text out" reset={b.reset('out')}><MotionFields label="Animation" {...motionOf(c, 'out')} /></Section>}
      {c.type === 'text' && <Section title={c.reveal === 'letter' ? 'Each letter out' : 'Each word out'} reset={b.reset('leave')} open={c.leave.type !== 'none'}><MotionFields label="Animation" small gap {...motionOf(c, 'leave')} /></Section>}
      {!(c.type === 'image' && c.below) && (
        <Section title={c.type === 'text' ? 'Transition from the text before' : 'Transition from the clip before'} reset={b.reset('trans', ...(c.type === 'text' ? ['keep'] : []))}>
          <Choice label="Transition" {...b.str('trans.type')} options={names(TRANS).filter(([k]) => !TEXT_ONLY.includes(k as TransName) || c.type === 'text')} />
          {c.trans.type !== 'none' && <Num label="Duration" min={0.1} max={2} step={0.05} unit=" s" {...b.num('trans.dur')} />}
          {c.type === 'text' && c.trans.type === 'smooth' && <>
            <p className="hint">The letters of the text before melt into the letters of this one. It then shows all at once, instead of by its own reveal.</p>
            <Choice label="Morph curve" {...b.str('keep.ease')} options={CURVES} />
            <Num label="Blur" min={0} max={60} {...b.num('keep.blur')} />
            <Num label="Warp" min={0} max={100} {...b.num('keep.warp')} />
            <Num label="Springiness" min={0} max={100} {...b.num('keep.spring')} />
          </>}
          {c.type === 'text' && c.trans.type === 'letters' && <>
            <p className="hint">Letters in both texts move to their new place. This text then shows all at once, instead of by its own reveal.</p>
            <Choice label="Slide curve" {...b.str('keep.ease')} options={CURVES} />
            <MotionFields label="New letters" small gap {...motionOf(c, 'keep.in')} />
            <MotionFields label="Old letters" small gap {...motionOf(c, 'keep.out')} />
          </>}
          {!hasCut(c) && c.trans.type !== 'none' && <p className="hint">No clip touches the start of this one, so it arrives over the layers below.</p>}
          <button onClick={() => transitionEverywhere(c)}>Use on every cut of this track</button>
        </Section>
      )}
      {c.type === 'text' ? <Section title="Text in" reset={b.reset('in')}><MotionFields label="Animation" {...motionOf(c, 'in')} /></Section> : <Section title="Clip in and out" reset={b.reset('in', 'out')}>
        <MotionFields label="In" {...motionOf(c, 'in')} />
        <MotionFields label="Out" {...motionOf(c, 'out')} />
      </Section>}
      <Section title="Continuous motion" reset={b.reset('loop', 'mblur')}>
        <Choice label="Movement" {...b.str('loop.type')} options={names(LOOPS)} />
        {c.loop.type !== 'none' && <>
          <Num label="Amount" min={0} max={5} step={0.1} {...b.num('loop.amount')} />
          <Num label="Speed" min={0.1} max={5} step={0.1} {...b.num('loop.speed')} />
        </>}
        <Num label="Motion blur" min={0} max={300} unit="%" {...b.num('mblur', ...pct)} />
      </Section>
    </>
  );
};

const TransformPanel = ({ c, p }: { c: TextClip | ImageClip; p: Project }) => {
  const b = binder(c), same = (v: number) => v;
  const anim = (k: Animatable, to = same, from = same) => ({ ...b.num(k, to, from), value: to(valueAt(c, k, localTime(c))), keys: { clip: c, param: k } });
  const crop = (label: string, side: keyof ImageClip['crop'], opposite: keyof ImageClip['crop']) => c.type === 'image'
    && <Num label={label} min={0} max={95} unit="%" value={c.crop[side]} def={0} set={v => setCrop(c, { ...c.crop, [side]: Math.min(v, 95 - c.crop[opposite]) })} />;
  return (
    <>
      <Section title="Transform" reset={() => { for (const k of ['x', 'y', 'size', 'rot'] as const) { editOne(() => { delete c.keys[k]; }); edit(c, k, DEFAULTS[c.type][k]); } if (c.type === 'text') for (const k of ['sx', 'sy', 'skew', 'px', 'py'] as const) edit(c, k, DEFAULTS.text[k]); if (c.type === 'image') for (const k of ['sx', 'sy'] as const) edit(c, k, 1); if (c.type === 'image' && !isPicture(c)) fitFrame(c, 'fill'); }}>
        <Num label={c.type === 'text' ? 'Size' : 'Zoom'} min={20} max={c.type === 'text' ? 600 : isPicture(c) ? 2500 : 6000} {...anim('size')} />
        <Num label="Position X" min={-p.w} max={p.w} {...anim('x', v => (v - 0.5) * p.w, v => v / p.w + 0.5)} />
        <Num label="Position Y" min={-p.h} max={p.h} {...anim('y', v => (0.5 - v) * p.h, v => 0.5 - v / p.h)} />
        <Num label="Rotation" min={-360} max={360} unit="°" {...anim('rot')} />
        {c.type === 'text' && <ShapeFields c={c} q={c} em={c.size} set={(k, v) => edit(c, k, v)} pivot={to => setPivot(c, to)} />}
        {c.type === 'image' && <><Num label="Width" min={5} max={400} unit="%" {...b.num('sx', ...pct)} /><Num label="Height" min={5} max={400} unit="%" {...b.num('sy', ...pct)} /></>}
        {c.type === 'image' && <div className="f"><span>Frame</span><div className="row wide"><button onClick={() => fitFrame(c, 'fill')} title="Cover the whole frame, cutting off what does not fit">Fill</button><button onClick={() => fitFrame(c, 'fit')} title="Show the whole picture">Fit</button></div></div>}
        {c.type === 'image' && !c.below && <Choice label="Place" value="" options={[['', 'Choose a place'], ...Object.keys(PLACES).map((k): [string, string] => [k, k])]} set={k => { if (k) placeIn(c, k); }} />}
        {c.type === 'image' && <div className="f"><span>Crop</span><div className="row wide"><button onClick={toggleCrop}>Crop with the mouse</button></div></div>}
        {c.type === 'image' && canCut(c) && <div className="f"><span>Cut out</span><div className="row wide wrap">
          <button title="Keep only the subject, on this computer" onClick={() => void cutAll(targets(c) as ImageClip[])}>Remove background</button>
          <button title="Mark what to keep and what to remove" onClick={() => setUi({ cut: c.id })}>+ / − points</button>
          {c.cut && <button title="Bring the background back" onClick={() => undoCut(targets(c) as ImageClip[])}>Undo cut</button>}
        </div></div>}
        {c.type === 'image' && !c.below && <Check label="Backdrop" {...b.bool('backdrop')} />}
        {c.type === 'image' && <Check label="Flip" {...b.bool('flip')} />}
      </Section>
      {c.type === 'image' && <Section title="Cropping" open={false} reset={() => setCrop(c, { l: 0, t: 0, r: 0, b: 0 })}>{crop('Crop left', 'l', 'r')}{crop('Crop right', 'r', 'l')}{crop('Crop top', 't', 'b')}{crop('Crop bottom', 'b', 't')}</Section>}
      <Section title="Composite"><Choice label="Blend mode" {...b.str('blend')} options={names(BLENDS)} /><Num label="Opacity" min={0} max={100} unit="%" {...anim('opacity', ...pct)} /></Section>
    </>
  );
};

const TABS = { text: ['Title', 'Animation', 'Transform'], image: ['Transform', 'Look', 'Animation'], audio: ['Audio'], none: ['Timeline'] };

const Inspector = () => {
  const S = useStore(), sel = selected(), picked = pickedWords(), c = picked?.c ?? sel.find(o => o.id === S.sel[0]), [wanted, setTab] = useState(''), [, refresh] = useReducer((n: number) => n + 1, 0);
  const sound = c?.type === 'image' ? linked(c).find(o => o.type === 'audio') : undefined; // a video's own audio gets a tab next to its picture
  const tabs = picked ? ['Words'] : [...TABS[c?.type ?? 'none'], ...(sound ? ['Audio'] : [])], tab = tabs.includes(wanted) ? wanted : tabs[0];
  const animated = !!c && Object.keys(c.keys).length > 0;
  useEffect(() => (animated ? onTick(() => { if (!S.playing) refresh(); }) : undefined), [animated]); // show the value under the playhead

  const lyric = c?.type === 'text' && c.lyric, lines = sel.filter(o => o.type === 'text').length, all = lyric && toAllLyrics();
  const asset = c && c.type !== 'text' ? (c.type === 'image' && c.below ? 'Adjustment, changes every layer under it' : S.assets.get(c.asset)?.name) : null, here = c ? keysHere(c) : [];
  return (
    <aside id="right" className="panel">
      <div className="tabs" role="tablist">{tabs.map(t => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t}</button>)}</div>
      {c && (
        <div className="scope">
          <b>{sel.length > linked(c).length ? `${sel.length} clips selected` : lyric ? 'Lyric' : asset ?? 'Title'}</b>
          {c && isPicture(c) && <label className="row small"><input type="checkbox" checked={S.allImages} onChange={e => setUi({ allImages: e.target.checked })} />Apply changes to all images</label>}
          {c.type === 'text' && (
            <div className="seg" role="group" aria-label="Apply changes to">
              {lyric && <button aria-pressed={all && !picked} className={all && !picked ? 'on' : ''} onClick={() => { if (lines > 1) select(lyricClips().map(o => o.id)); setUi({ allLyrics: true, words: null, pop: null }); }}>All lyrics</button>}
              <button aria-pressed={!all && !picked} className={!all && !picked ? 'on' : ''} onClick={() => setUi({ allLyrics: lyric ? false : S.allLyrics, words: null, pop: null })}>{lines > 1 ? `${lines} selected` : lyric ? 'This line' : 'This title'}</button>
              <button aria-pressed={!!picked} className={picked ? 'on' : ''} onClick={() => { if (!picked) { select([c.id]); setUi({ words: [0] }); } }}>Words</button>
            </div>
          )}
          <fieldset className="times" disabled={isLocked(c)}>
            <TimeField label="Start" value={c.start} set={t => setTiming(c, 'start', t)} />
            <TimeField label="End" value={c.start + c.dur} set={t => setTiming(c, 'end', t)} />
            <TimeField label="Duration" value={c.dur} set={t => setTiming(c, 'dur', t)} />
          </fieldset>
          {here.length > 0 && <Choice label="Keyframe" value={c.keys[here[0][0]]![here[0][1]].e ?? 'smooth'} options={names(EASES)} set={v => setEase(c, v as Ease)} />}
        </div>
      )}
      <fieldset className="scroll" key={`${c?.type}-${tab}`} disabled={!!c && isLocked(c)}>
        {!c ? <TimelinePanel p={S.project} /> : picked ? <WordPanel c={picked.c} words={picked.words} /> : c.type === 'audio' ? <AudioPanel c={c} /> : tab === 'Audio' && sound?.type === 'audio' ? <AudioPanel c={sound} />
          : tab === 'Title' && c.type === 'text' ? <TitlePanel c={c} /> : tab === 'Look' && c.type === 'image' ? <LookPanel c={c} />
            : tab === 'Animation' ? <AnimationPanel c={c} /> : <TransformPanel c={c} p={S.project} />}
      </fieldset>
    </aside>
  );
};

export default Inspector;
