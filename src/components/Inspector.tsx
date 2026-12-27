import { useEffect, useReducer, useRef, useState } from 'react';
import { ANIMS, BLENDS, clipText, EASES, LOOPS, newClip, REVEALS, setClipText, span, spreadWords, TRANS, valueAt } from '../engine.ts';
import { nearestWeight, weightsOf } from '../fonts.ts';
import { RAMPS, TEXT_STYLES } from '../styles.ts';
import { applyLayout, applyStyle, deleteStyle, edit, editOne, fitFrame, hasCut, isLocked, isPicture, isVideo, keysHere, linked, localTime, markBeats, mediaDur, myStyles, normalize, onTick, read, replaceImage, saveStyle, selected, setEase, setRamp, setSpeed, setTiming, setUi, transitionEverywhere, twins, useStore } from '../store.ts';
import type { Animatable, AudioClip, Ease, ImageClip, Project, TextClip } from '../types.ts';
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
const SIZES = [['1080x1920', 'Reel 9:16'], ['1080x1350', 'Portrait 4:5'], ['1080x1080', 'Square 1:1'], ['1440x1080', 'Classic 4:3'], ['1920x1080', 'Wide 16:9']] as const;

const TimelinePanel = ({ p }: { p: Project }) => (
  <>
    <Section title="Timeline format">
      <Choice label="Size" value={`${p.w}x${p.h}`} options={[...SIZES]} set={v => editOne(() => { [p.w, p.h] = v.split('x').map(Number); })} />
      <Choice label="Frame rate" value={p.fps} options={[24, 25, 30, 60].map(f => [f, `${f} fps`])} set={v => editOne(() => (p.fps = +v))} />
      <div className="f"><span>Arrange all</span><div className="row wide"><button onClick={() => applyLayout('stack')}>Stacked</button><button onClick={() => applyLayout('side')}>Side by side</button></div></div>
    </Section>
    <Section title="Background">
      <Color label="From" value={p.bg.c1} set={v => editOne(() => (p.bg.c1 = v))} />
      <Color label="To" value={p.bg.c2} set={v => editOne(() => (p.bg.c2 = v))} />
      <Num label="Angle" value={p.bg.angle} def={180} min={0} max={360} set={v => editOne(() => (p.bg.angle = v))} />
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
  return <textarea rows={2} aria-label="Text" value={draft ?? clipText(c)} onBlur={() => setDraft(null)} onChange={e => { const text = e.target.value; setDraft(text); editOne(() => setClipText(c, text)); }} />;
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
        <Num label="Max width" min={10} max={100} unit="%" {...b.num('wrap', ...pct)} />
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
          <button onClick={() => editOne(() => c.words.forEach(w => { delete w.color; delete w.size; }))}>Clear word styles</button>
        </div>
      </Section>
      <Section title="Outline" reset={b.reset('border')} open={c.border.w > 0}>
        <Num label="Width" min={0} max={80} {...b.num('border.w')} />
        <Color label="Colour" {...b.str('border.color')} />
      </Section>
      <Section title="Background box" reset={b.reset('box')} open={c.box.a > 0}>
        <Num label="Opacity" min={0} max={100} unit="%" {...b.num('box.a', ...pct)} />
        <Color label="Colour" {...b.str('box.color')} />
        <Num label="Padding" min={0} max={150} {...b.num('box.pad')} />
        <Num label="Corner radius" min={0} max={150} {...b.num('box.radius')} />
      </Section>
      <Shadow c={c} />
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

const LookPanel = ({ c }: { c: ImageClip }) => {
  const b = binder(c), file = useRef<HTMLInputElement>(null);
  return (
    <>
      <Section title="Border" reset={b.reset('border', 'radius')}>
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
      <Section title="Effects" reset={b.reset('effects')}>
        <Num label="Glow" min={0} max={100} {...b.num('effects.glow')} />
        <Num label="Blur" min={0} max={100} {...b.num('effects.blur')} />
        <Num label="RGB split" min={0} max={100} {...b.num('effects.split')} />
        <Num label="Film grain" min={0} max={100} {...b.num('effects.grain')} />
        <Num label="Vignette" min={0} max={100} {...b.num('effects.vignette')} />
        <Num label="Warmth" min={-100} max={100} {...b.num('effects.warm')} />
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
          {perPart && <>
            <Choice label={c.reveal === 'letter' ? 'Each letter' : 'Each word'} {...b.str('unit.type')} options={names(ANIMS)} />
            <Num label="Duration" min={0.02} max={1.5} step={0.01} unit=" s" {...b.num('unit.dur')} />
          </>}
          {['word', 'letter'].includes(c.reveal) && <Check label="Re-centre" {...b.bool('flow')} />}
        </Section>
      )}
      {c.type === 'image' && !c.below && (
        <Section title="Transition from the clip before" reset={b.reset('trans')}>
          <Choice label="Transition" {...b.str('trans.type')} options={names(TRANS)} />
          {c.trans.type !== 'none' && <Num label="Duration" min={0.1} max={2} step={0.05} unit=" s" {...b.num('trans.dur')} />}
          {!hasCut(c) && c.trans.type !== 'none' && <p className="hint">No clip touches the start of this one, so it arrives over the layers below.</p>}
          <button onClick={() => transitionEverywhere(c)}>Use on every cut of this track</button>
        </Section>
      )}
      <Section title="Clip in and out" reset={b.reset('in', 'out')}>
        <Choice label="In" {...b.str('in.type')} options={names(ANIMS)} />
        {c.in.type !== 'none' && <Num label="In duration" min={0.02} max={2} step={0.01} unit=" s" {...b.num('in.dur')} />}
        <Choice label="Out" {...b.str('out.type')} options={names(ANIMS)} />
        {c.out.type !== 'none' && <Num label="Out duration" min={0.02} max={2} step={0.01} unit=" s" {...b.num('out.dur')} />}
      </Section>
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
    && <Num label={label} min={0} max={95} unit="%" value={c.crop[side]} def={0} set={v => editOne(() => (c.crop[side] = Math.min(v, 95 - c.crop[opposite])))} />;
  return (
    <>
      <Section title="Transform" reset={() => { for (const k of ['x', 'y', 'size', 'rot'] as const) { editOne(() => { delete c.keys[k]; }); edit(c, k, DEFAULTS[c.type][k]); } if (c.type === 'image' && !isPicture(c)) fitFrame(c, 'fill'); }}>
        <Num label={c.type === 'text' ? 'Size' : 'Zoom'} min={20} max={c.type === 'text' ? 600 : isPicture(c) ? 2500 : 6000} {...anim('size')} />
        <Num label="Position X" min={-p.w} max={p.w} {...anim('x', v => (v - 0.5) * p.w, v => v / p.w + 0.5)} />
        <Num label="Position Y" min={-p.h} max={p.h} {...anim('y', v => (0.5 - v) * p.h, v => 0.5 - v / p.h)} />
        <Num label="Rotation" min={-360} max={360} unit="°" {...anim('rot')} />
        {c.type === 'image' && <div className="f"><span>Frame</span><div className="row wide"><button onClick={() => fitFrame(c, 'fill')} title="Cover the whole frame, cutting off what does not fit">Fill</button><button onClick={() => fitFrame(c, 'fit')} title="Show the whole picture">Fit</button></div></div>}
        {c.type === 'image' && !c.below && <Check label="Backdrop" {...b.bool('backdrop')} />}
        {c.type === 'image' && <Check label="Flip" {...b.bool('flip')} />}
      </Section>
      {c.type === 'image' && <Section title="Cropping" open={false} reset={() => editOne(() => (c.crop = { l: 0, t: 0, r: 0, b: 0 }))}>{crop('Crop left', 'l', 'r')}{crop('Crop right', 'r', 'l')}{crop('Crop top', 't', 'b')}{crop('Crop bottom', 'b', 't')}</Section>}
      <Section title="Composite"><Choice label="Blend mode" {...b.str('blend')} options={names(BLENDS)} /><Num label="Opacity" min={0} max={100} unit="%" {...anim('opacity', ...pct)} /></Section>
    </>
  );
};

const TABS = { text: ['Title', 'Animation', 'Transform'], image: ['Transform', 'Look', 'Animation'], audio: ['Audio'], none: ['Timeline'] };

const Inspector = () => {
  const S = useStore(), sel = selected(), c = sel.find(o => o.id === S.sel[0]), [wanted, setTab] = useState(''), [, refresh] = useReducer((n: number) => n + 1, 0);
  const sound = c?.type === 'image' ? linked(c).find(o => o.type === 'audio') : undefined; // a video's own audio gets a tab next to its picture
  const tabs = [...TABS[c?.type ?? 'none'], ...(sound ? ['Audio'] : [])], tab = tabs.includes(wanted) ? wanted : tabs[0];
  const animated = !!c && Object.keys(c.keys).length > 0;
  useEffect(() => (animated ? onTick(() => { if (!S.playing) refresh(); }) : undefined), [animated]); // show the value under the playhead

  const lyric = c?.type === 'text' && c.lyric, scope = lyric ? 'allLyrics' : c && isPicture(c) ? 'allImages' : null;
  const asset = c && c.type !== 'text' ? (c.type === 'image' && c.below ? 'Adjustment, changes every layer under it' : S.assets.get(c.asset)?.name) : null, here = c ? keysHere(c) : [];
  return (
    <aside id="right" className="panel">
      <div className="tabs" role="tablist">{tabs.map(t => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t}</button>)}</div>
      {c && (
        <div className="scope">
          <b>{sel.length > linked(c).length ? `${sel.length} clips selected` : lyric ? 'Lyric' : asset ?? 'Title'}</b>
          {scope && <label className="row small"><input type="checkbox" checked={S[scope]} onChange={e => setUi({ [scope]: e.target.checked })} />Apply changes to all {lyric ? 'lyrics' : 'images'}</label>}
          <fieldset className="times" disabled={isLocked(c)}>
            <TimeField label="Start" value={c.start} set={t => setTiming(c, 'start', t)} />
            <TimeField label="End" value={c.start + c.dur} set={t => setTiming(c, 'end', t)} />
            <TimeField label="Duration" value={c.dur} set={t => setTiming(c, 'dur', t)} />
          </fieldset>
          {here.length > 0 && <Choice label="Keyframe" value={c.keys[here[0][0]]![here[0][1]].e ?? 'smooth'} options={names(EASES)} set={v => setEase(c, v as Ease)} />}
        </div>
      )}
      <fieldset className="scroll" key={`${c?.type}-${tab}`} disabled={!!c && isLocked(c)}>
        {!c ? <TimelinePanel p={S.project} /> : c.type === 'audio' ? <AudioPanel c={c} /> : tab === 'Audio' && sound?.type === 'audio' ? <AudioPanel c={sound} />
          : tab === 'Title' && c.type === 'text' ? <TitlePanel c={c} /> : tab === 'Look' && c.type === 'image' ? <LookPanel c={c} />
            : tab === 'Animation' ? <AnimationPanel c={c} /> : <TransformPanel c={c} p={S.project} />}
      </fieldset>
    </aside>
  );
};

export default Inspector;
