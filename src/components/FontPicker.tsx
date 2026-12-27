import { useEffect, useRef, useState } from 'react';
import Dialog from './Dialog.tsx';
import { clipText } from '../engine.ts';
import { FONTS, previewFont } from '../fonts.ts';
import type { TextClip } from '../types.ts';

const Row = ({ family, sample, on, choose }: { family: string; sample: string; on: boolean; choose: (f: string) => void }) => {
  const ref = useRef<HTMLButtonElement>(null), [face, setFace] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const io = new IntersectionObserver(es => {
      if (!es.some(e => e.isIntersecting)) return;
      io.disconnect(); void previewFont(family, sample).then(f => { if (live) setFace(f); });
    }, { rootMargin: '150px' });
    io.observe(ref.current!);
    return () => { live = false; io.disconnect(); };
  }, [family, sample]);
  return <button ref={ref} className={on ? 'sel' : ''} onClick={() => choose(family)}><b style={{ fontFamily: face ?? 'inherit', opacity: face ? 1 : 0.25 }}>{sample}</b><small>{family}</small></button>;
};

const FontPicker = ({ clip, choose, close }: { clip: TextClip; choose: (f: string) => void; close: () => void }) => {
  const [q, setQ] = useState(''), [cat, setCat] = useState('');
  const sample = clipText(clip).replace(/\n/g, ' ').slice(0, 28) || 'Your lyrics', find = q.trim().toLowerCase(), exact = (f: string) => +(f.toLowerCase() === find);
  const list = FONTS.filter(f => f[0].toLowerCase().includes(find) && (!cat || (cat === 'hi' ? f[3] : f[1] === cat))).sort((a, b) => exact(b[0]) - exact(a[0]));
  return (
    <Dialog id="fonts" label="Choose a font" close={close}>
      <div className="row"><h2 className="grow">Google Fonts</h2><button onClick={close}>Close</button></div>
      <div className="row">
        <input type="search" className="grow" data-focus placeholder="Search by name" aria-label="Search fonts" value={q} onChange={e => setQ(e.target.value)} />
        <select aria-label="Font style" value={cat} onChange={e => setCat(e.target.value)}>
          <option value="">All styles</option>{['Handwriting', 'Display', 'Serif', 'Sans Serif', 'Monospace'].map(k => <option key={k}>{k}</option>)}
          <option value="hi">Hindi and Marathi</option></select>
      </div>
      <div id="fontlist">
        {list.map(f => <Row key={f[0]} family={f[0]} sample={sample} on={f[0] === clip.font} choose={choose} />)}
        {!list.length && <p>No font matches "{q}". Try a shorter name or another style.</p>}
      </div>
    </Dialog>
  );
};

export default FontPicker;
