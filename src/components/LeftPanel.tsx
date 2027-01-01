import { useEffect, useRef, useState } from 'react';
import { Num } from './controls.tsx';
import Dialog from './Dialog.tsx';
import Icon from './Icon.tsx';
import { clipText, isActive, setClipText } from '../engine.ts';
import { formatTimecode } from '../timecode.ts';
import {
  addOverlay, addTitle, editOne, imageClips, importLyrics, insertAsset, limitOne, lyricClips, onTick, placeImages, removeAsset, reorderImages, seek, select, setMaxChars, setUi, shiftLyrics, syncToLyrics, tapStart, useStore,
} from '../store.ts';

type Pick = (accept: string) => void;
export const ASSET_TYPE = 'application/x-reel-asset';

const MediaPool = ({ pick }: { pick: Pick }) => {
  const S = useStore(), items = S.project.media.map(id => S.assets.get(id)).filter(a => a !== undefined);
  const used = new Set(S.project.clips.flatMap(c => (c.type === 'text' ? [] : [c.asset])));
  return (
    <>
      <div className="row wrap">
        <button className="main" onClick={() => pick('')}>Import media</button>
        <label className="row small"><input type="checkbox" checked={S.autoPlace} onChange={e => setUi({ autoPlace: e.target.checked })} />Place on timeline</label>
      </div>
      {!items.length && <p className="hint">Import a song, a lyrics file, videos and images. You can also drop them anywhere in this window. Transparent PNGs and GIFs work best as stickers.</p>}
      {items.some(a => a.type !== 'audio') && <p className="hint">Drag a video or image onto the preview to lay it over what is there.</p>}
      <div className="pool">
        {items.map(a => (
          <div key={a.id} className="asset" draggable tabIndex={0} role="button" title={`${a.name}. Drag to the timeline, or double-click to insert at the playhead.`}
            onDragStart={e => { e.dataTransfer.setData(ASSET_TYPE, a.id); e.dataTransfer.effectAllowed = 'copy'; }}
            onDoubleClick={() => insertAsset(a.id, S.time)} onKeyDown={e => { if (e.key === 'Enter') insertAsset(a.id, S.time); }}
            onContextMenu={e => {
              e.preventDefault();
              setUi({ menu: { x: e.clientX, y: e.clientY, items: [
                { label: 'Insert at playhead', run: () => insertAsset(a.id, S.time) },
                { label: 'Add as overlay at playhead', run: () => addOverlay(a.id), disabled: a.type === 'audio' },
                { label: 'Place on next free lyric', run: () => placeImages([a]), disabled: a.type !== 'image' },
                { label: 'Insert sound only', run: () => insertAsset(a.id, S.time, undefined, true), disabled: a.type !== 'video' || !a.buffer }, null,
                { label: 'Remove from project', run: () => removeAsset(a.id) }] } });
            }}>
            <span className="thumbbox">{a.type === 'audio' ? <Icon n="music" /> : <img src={a.url} alt="" draggable={false} />}{a.type === 'video' && <small>{formatTimecode(a.dur, S.project.fps).slice(3, 8)}</small>}</span>
            <span className={used.has(a.id) ? 'name used' : 'name'}>{a.name}</span>
          </div>
        ))}
      </div>
    </>
  );
};

const LyricsPanel = ({ pick }: { pick: Pick }) => {
  const S = useStore(), lines = lyricClips(), [paste, setPaste] = useState<string | null>(null), [draft, setDraft] = useState<{ id: string; text: string } | null>(null), list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const mark = () => lyricClips().forEach((c, i) => list.current?.children[i]?.classList.toggle('now', isActive(c, S.time)));
    mark();
    return onTick(mark);
  });
  return (
    <>
      <div className="row wrap">
        <button className="main" onClick={() => pick('.lrc,.srt,.vtt,.txt')}>Import lyrics</button>
        <button onClick={() => setPaste('')}>Paste</button>
        <button onClick={addTitle}>Add title</button>
      </div>
      {lines.length ? (
        <div className="row wrap">
          <button onClick={() => tapStart(true)} title="Play the song and press Space on every word">Tap sync words</button>
          <button onClick={() => tapStart(false)} title="Play the song and press Space on every line">Tap sync lines</button>
          <span className="row shift"><span>Move all lyrics</span>
            {([[-5, 'Five frames earlier'], [-1, 'One frame earlier'], [1, 'One frame later'], [5, 'Five frames later']] as const).map(([n, name]) => <button key={n} aria-label={name} title={name} onClick={() => shiftLyrics(n)}>{n > 0 ? `+${n}` : n}</button>)}</span>
        </div>
      ) : <p className="hint">LRC, SRT and VTT files keep their timing. For plain text, tap along to the song to time it.</p>}
      <Num label="Max characters" min={0} max={80} def={0} value={S.project.maxChars ?? 0} set={setMaxChars} />
      <p className="hint">{S.project.maxChars ? `Lyrics show at most ${S.project.maxChars} characters at a time. Longer lines are split in time with the song. Raise it to join them again.` : 'Set this to split long lyrics, so only a few words show at a time. 0 is no limit.'}</p>
      <div className="lines" ref={list}>
        {lines.map(c => (
          <div key={c.id} data-lyric={c.id} className={S.sel.includes(c.id) ? 'line sel' : 'line'} onPointerDown={e => { if (!e.button) { select([c.id]); seek(c.start); } }}>
            <button className="ghost tc" title="Go to this line" onClick={() => { select([c.id]); seek(c.start); }}>{formatTimecode(c.start, S.project.fps).slice(3)}</button>
            <textarea rows={1} aria-label="Lyric line" value={draft?.id === c.id ? draft.text : clipText(c).replace(/\n/g, ' ')} title="Double-click a word, or select a few, to style them on their own" onFocus={() => { if (!S.sel.includes(c.id)) { select([c.id]); seek(c.start); } }} onBlur={() => { if (draft) limitOne(c.id); setDraft(null); }}
              onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.blur(); } }}
              onSelect={e => { // words touched by the text selection
                const el = e.currentTarget, [a, b] = [el.selectionStart ?? 0, el.selectionEnd ?? 0], box = el.getBoundingClientRect();
                let at = 0; const words = c.words.flatMap((w, i) => { const from = at; at += w.w.length + 1; return b > from && a < at - 1 ? [i] : []; });
                if (b > a && words.length && words.length < c.words.length) setUi({ words, pop: { x: box.left + box.width / 2, y: box.top } }); else if (S.words) setUi({ words: null, pop: null });
              }}
              onChange={e => { const text = e.target.value.replace(/\n/g, ' '); setDraft({ id: c.id, text }); editOne(() => setClipText(c, text)); }} />
          </div>
        ))}
      </div>
      {paste !== null && (
        <Dialog label="Paste lyrics" close={() => setPaste(null)}>
          <h2>Paste lyrics</h2>
          <textarea rows={12} data-focus aria-label="Lyrics" placeholder="One line per lyric. LRC timing works too." value={paste} onChange={e => setPaste(e.target.value)} />
          <div className="row end">
            <button onClick={() => setPaste(null)}>Cancel</button>
            <button className="main" disabled={!paste.trim()} onClick={() => { importLyrics(paste, 'the pasted text'); setPaste(null); }}>Add lyrics</button>
          </div>
        </Dialog>
      )}
    </>
  );
};

const ImageOrder = () => {
  const S = useStore(), imgs = imageClips(), [drag, setDrag] = useState<number | null>(null), [over, setOver] = useState<number | null>(null);
  const url = (id: string) => { const a = S.assets.get(id); return a?.type === 'image' ? a.url : ''; };
  return (
    <>
      <div className="row wrap"><button className="main" disabled={!lyricClips().length} onClick={() => syncToLyrics('image')}>Sync images to lyrics</button></div>
      <p className="hint">{imgs.length ? 'Drag an image to a new place in the running order. The timing of each slot stays the same. Sync gives each image the length of a lyric line. Images repeat if there are too few, and share lines if there are too many.' : 'Images on the timeline appear here in the order they play.'}</p>
      <div className="strip">
        {imgs.map((c, i) => (
          <button key={c.id} draggable aria-label={`Image ${i + 1} of ${imgs.length}. Left and right arrows change the order.`}
            className={`thumb ${S.sel.includes(c.id) ? 'sel' : ''} ${over === i && drag !== null && drag !== i ? 'over' : ''}`} style={{ backgroundImage: `url("${c.type === 'image' ? url(c.asset) : ''}")` }}
            onClick={() => { select([c.id]); seek(c.start + Math.min(c.dur / 2, 0.3)); }}
            onKeyDown={e => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { reorderImages(i, i + d); (e.currentTarget.parentElement?.children[i + d] as HTMLElement | undefined)?.focus(); } }}
            onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', ''); setDrag(i); }}
            onDragOver={e => { if (drag !== null) { e.preventDefault(); setOver(i); } }}
            onDrop={() => { if (drag !== null) reorderImages(drag, i); }} onDragEnd={() => { setDrag(null); setOver(null); }}><span>{i + 1}</span></button>
        ))}
      </div>
    </>
  );
};

const LeftPanel = ({ pick }: { pick: Pick }) => {
  const tab = useStore().left;
  return (
    <aside id="left" className="panel">
      <div className="tabs" role="tablist">
        {([['media', 'Media'], ['lyrics', 'Lyrics'], ['order', 'Image order']] as const).map(([k, name]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setUi({ left: k })}>{name}</button>)}
      </div>
      <div className="scroll pad">{tab === 'media' ? <MediaPool pick={pick} /> : tab === 'lyrics' ? <LyricsPanel pick={pick} /> : <ImageOrder />}</div>
    </aside>
  );
};

export default LeftPanel;
