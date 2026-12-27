import { useLayoutEffect, useRef } from 'react';
import { editWords, joinWords, pickedWords, separatePicked, setUi, useStore } from '../store.ts';
import Icon from './Icon.tsx';

// What to do with the picked words. Opens where they were picked, on the preview or in the lyrics list.
const WordPop = () => {
  const { pop } = useStore(), picked = pickedWords(), ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !pop) return;
    el.style.left = `${Math.max(6, Math.min(pop.x - el.offsetWidth / 2, innerWidth - el.offsetWidth - 6))}px`; el.style.top = `${pop.y - el.offsetHeight - 14 > 6 ? pop.y - el.offsetHeight - 14 : Math.min(pop.y + 24, innerHeight - el.offsetHeight - 6)}px`;
  });
  if (!pop || !picked?.words.length) return null;
  const { c, words } = picked, first = c.words[words[0]], grow = (k: number) => editWords(w => { w.size = Math.min(6, Math.max(0.2, +((w.size ?? 1) * k).toFixed(3))); });
  return (
    <div id="wordpop" ref={ref} role="dialog" aria-label="Selected words">
      <b>{words.map(i => c.words[i].w).join(' ')}</b>
      <button className="main" title="Put these words on their own line and size the lines of this lyric to fill the lyric box" onClick={separatePicked}>Make separate</button>
      {c.words.some(w => w.br || w.size) && <button title="Back to one line at normal size" onClick={() => joinWords(c)}>Join again</button>}
      <button aria-label="Smaller" title="Smaller" onClick={() => grow(1 / 1.15)}>A−</button><button aria-label="Larger" title="Larger" onClick={() => grow(1.15)}>A+</button>
      <input type="color" aria-label="Word colour" value={first.color ?? c.color} onChange={e => { const v = e.target.value; editWords(w => (w.color = v)); }} />
      <button className="ghost" aria-label="Close" onClick={() => setUi({ pop: null, words: null })}><Icon n="clear" /></button>
    </div>
  );
};

export default WordPop;
