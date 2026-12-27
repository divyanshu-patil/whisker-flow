import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { applyCut, setUi, toast, useStore } from '../store.ts';
import { cutOut, findCut, type Cut } from '../cutout.ts';
import type { CutPoint, ImageAsset, ImageClip } from '../types.ts';
import Dialog from './Dialog.tsx';

// Pick what stays in a picture: points marked + are kept, points marked - are removed.
const CutDialog = ({ c }: { c: ImageClip }) => {
  const S = useStore(), a = S.assets.get(c.cut?.from ?? c.asset) as ImageAsset, view = useRef<HTMLCanvasElement>(null), turn = useRef(0);
  const [points, setPoints] = useState<CutPoint[]>(c.cut?.points ?? []), [auto, setAuto] = useState(c.cut?.auto ?? true), [keep, setKeep] = useState(true), [cut, setCut] = useState<Cut | null>(null), [note, setNote] = useState('');
  const close = () => setUi({ cut: null });

  useEffect(() => {
    const mine = ++turn.current; setNote('Looking at the picture…');
    findCut(a, auto, points, part => { if (mine === turn.current) setNote(part < 1 ? `Downloading the model, only this once… ${Math.round(part * 100)}%` : 'Looking at the picture…'); })
      .then(r => { if (mine === turn.current) { setCut(r); setNote(''); } })
      .catch(e => { console.error(e); if (mine === turn.current) setNote('The cutout could not be made. The first use needs an internet connection to download the model.'); });
    return () => { turn.current++; };
  }, [auto, points]);

  useEffect(() => { // removed parts are faded and red
    const cv = view.current!, g = cv.getContext('2d')!, z = Math.min(1, 1200 / Math.max(a.w, a.h));
    cv.width = Math.round(a.w * z); cv.height = Math.round(a.h * z);
    g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
    g.globalAlpha = cut ? 0.35 : 1; g.drawImage(a.img, 0, 0, cv.width, cv.height); g.globalAlpha = 1;
    if (cut) { g.fillStyle = '#f0523d55'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(cutOut(a, cut, 1200), 0, 0, cv.width, cv.height); }
  }, [cut]);

  const add = (e: MouseEvent, plus: boolean) => {
    e.preventDefault(); const r = view.current!.getBoundingClientRect();
    setPoints([...points, [(e.clientX - r.x) / r.width, (e.clientY - r.y) / r.height, plus ? 1 : 0]]);
  };
  const done = async () => { try { await applyCut(c, cut!, auto, points); close(); } catch (e) { console.error(e); toast('The cutout could not be saved.'); } };

  return (
    <Dialog id="cutout" label="Cut out" close={close}>
      <div className="row">
        <h2>Cut out</h2>
        <div className="seg" role="group" aria-label="What a click does">
          <button className={keep ? 'on' : ''} aria-pressed={keep} onClick={() => setKeep(true)}>+ Keep</button>
          <button className={keep ? '' : 'on'} aria-pressed={!keep} onClick={() => setKeep(false)}>− Remove</button>
        </div>
      </div>
      <p>Click a part of the picture to {keep ? 'keep it' : 'remove it'}. Right-click does the opposite. Click a point to delete it.</p>
      <div className="pic" aria-busy={!!note}>
        <canvas ref={view} aria-label={`${a.name}. The faded red parts will be removed.`} onClick={e => add(e, keep)} onContextMenu={e => add(e, !keep)} />
        {points.map((p, i) => <button key={i} className={p[2] ? 'pt' : 'pt minus'} style={{ left: `${p[0] * 100}%`, top: `${p[1] * 100}%` }} aria-label={`Delete the ${p[2] ? 'plus' : 'minus'} point ${i + 1}`} onClick={() => setPoints(points.filter((_, k) => k !== i))}>{p[2] ? '+' : '−'}</button>)}
      </div>
      <p className="note" role="status">{note || ' '}</p>
      <div className="row">
        <label className="row"><input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} />Find the subject by itself</label>
        <button disabled={!points.length} onClick={() => setPoints(points.slice(0, -1))}>Undo point</button>
        <button disabled={!points.length} onClick={() => setPoints([])}>Clear points</button>
        <span className="push" />
        <button onClick={close}>Cancel</button>
        <button className="main" disabled={!cut || !!note} onClick={() => void done()}>Cut out</button>
      </div>
    </Dialog>
  );
};

export default CutDialog;
