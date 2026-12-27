import { useEffect, useRef, useState } from 'react';
import { formatTimecode, parseTimecode } from '../timecode.ts';
import { onTick, pause, seek, useStore } from '../store.ts';

// Playhead position. Click it and type to jump, as in Resolve.
const Timecode = () => {
  const S = useStore(), ref = useRef<HTMLButtonElement>(null), [typing, setTyping] = useState(false), { fps } = S.project;
  useEffect(() => {
    const show = () => { if (ref.current) ref.current.textContent = formatTimecode(S.time, S.project.fps); };
    show();
    return onTick(show);
  });
  if (!typing) return <button ref={ref} className="timecode" title="Click to type a timecode" onClick={() => { pause(); setTyping(true); }} />;
  return (
    <input className="timecode" type="text" autoFocus aria-label="Go to timecode" defaultValue={formatTimecode(S.time, fps)} onFocus={e => e.target.select()} onBlur={() => setTyping(false)}
      onKeyDown={e => {
        if (e.key === 'Enter') { const t = parseTimecode(e.currentTarget.value, fps); if (t !== null) seek(t); }
        if (e.key === 'Enter' || e.key === 'Escape') setTyping(false);
      }} />
  );
};

export default Timecode;
