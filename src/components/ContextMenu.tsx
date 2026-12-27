import { useEffect, useLayoutEffect, useRef } from 'react';
import { setUi, useStore } from '../store.ts';
import { prettyCombo } from '../shortcuts.ts';

const ContextMenu = () => {
  const { menu } = useStore(), ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { // keep it on screen near the edges
    const el = ref.current;
    if (!el || !menu) return;
    el.style.left = `${Math.min(menu.x, innerWidth - el.offsetWidth - 6)}px`; el.style.top = `${Math.min(menu.y, innerHeight - el.offsetHeight - 6)}px`;
    el.querySelector<HTMLElement>('button:enabled')?.focus({ preventScroll: true });
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setUi({ menu: null }); };
    addEventListener('pointerdown', away, true);
    return () => removeEventListener('pointerdown', away, true);
  }, [menu]);
  if (!menu) return null;
  return (
    <div id="menu" ref={ref} role="menu" onContextMenu={e => e.preventDefault()}>
      {menu.items.map((m, i) => (m
        ? <button key={i} role="menuitem" disabled={m.disabled} onClick={() => { setUi({ menu: null }); m.run(); }}>{m.label}{m.keys && <kbd>{prettyCombo(m.keys)}</kbd>}</button>
        : <hr key={i} />))}
    </div>
  );
};

export default ContextMenu;
