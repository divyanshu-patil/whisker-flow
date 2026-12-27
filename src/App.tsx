import { useEffect, useRef, useState, type DragEvent } from 'react';
import { canRedo, canUndo, editOne, flush, importFiles, S as state, saveCopy, select, setUi, startNew, undo, useStore } from './store.ts';
import { onKeyDown } from './shortcuts.ts';
import LeftPanel from './components/LeftPanel.tsx';
import Viewer from './components/Viewer.tsx';
import Inspector from './components/Inspector.tsx';
import Timeline from './components/Timeline.tsx';
import Deliver, { RenderQueue } from './components/Deliver.tsx';
import Dialog from './components/Dialog.tsx';
import ContextMenu from './components/ContextMenu.tsx';
import WordPop from './components/WordPop.tsx';
import ShortcutHelp from './components/ShortcutHelp.tsx';
import Icon from './components/Icon.tsx';

const App = () => {
  const S = useStore(), picker = useRef<HTMLInputElement>(null), overlay = useRef(false);
  const [dialog, setDialog] = useState<'new' | 'keys' | null>(null), [dropping, setDropping] = useState(false);
  const [left, setLeft] = useState(true), [right, setRight] = useState(true), deliver = S.page === 'deliver';

  useEffect(() => {
    // a clicked button should not swallow the next press of Space
    const onClick = (e: MouseEvent) => { if (e.detail) (e.target as HTMLElement).closest<HTMLElement>('button, summary')?.blur(); };
    // pressing on anything that is not a control or a clip lets go of the selection. The inspector and ruler work on it, so they keep it.
    const away = (e: PointerEvent) => {
      const el = e.target as HTMLElement;
      if (e.button || state.tap || !(state.sel.length || state.gap) || el.closest('#right, #ruler, #menu, #wordpop, #crop, #cropbar, #frame, #grip, .lane, .asset, .line, dialog, button, input, select, textarea, summary, label')) return;
      if (e.offsetX > el.clientWidth || e.offsetY > el.clientHeight) return; // a scrollbar
      select([]);
    };
    addEventListener('keydown', onKeyDown); addEventListener('click', onClick); addEventListener('pointerdown', flush, true); addEventListener('pointerdown', away, true);
    return () => { removeEventListener('pointerdown', away, true); removeEventListener('keydown', onKeyDown); removeEventListener('click', onClick); removeEventListener('pointerdown', flush, true); };
  }, []);

  const pick = (accept: string, over = false) => { const el = picker.current!; overlay.current = over; el.accept = accept; el.value = ''; el.click(); };
  const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files');

  return (
    <div id="app" className={`${dropping ? 'dropping' : ''} ${left || deliver ? '' : 'noleft'} ${right || deliver ? '' : 'noright'}`}
      onDragOver={e => { if (hasFiles(e)) { e.preventDefault(); setDropping(true); } }}
      onDragLeave={e => { if (!e.relatedTarget) setDropping(false); }}
      onDrop={e => { if (hasFiles(e)) { e.preventDefault(); setDropping(false); void importFiles(e.dataTransfer.files); } }}>
      <header>
        <div className="row">
          <button className={left ? 'tab on' : 'tab'} aria-pressed={left} onClick={() => setLeft(!left)}><Icon n="media" />Media pool</button>
          <button className="ghost" disabled={!canUndo()} title="Undo" onClick={() => undo()}><Icon n="undo" /></button>
          <button className="ghost" disabled={!canRedo()} title="Redo" onClick={() => undo(1)}><Icon n="redo" /></button>
          {S.busy && <span role="status">Importing…</span>}
        </div>
        <input className="title" type="text" aria-label="Project name" value={S.project.name} onChange={e => editOne(() => (S.project.name = e.target.value))} />
        <div className="row end">
          <button className="ghost" onClick={() => (S.project.media.length || S.project.clips.length ? setDialog('new') : void startNew())}>New</button>
          <button className="ghost" onClick={() => pick('.reel,.json')}>Open</button>
          <button className="ghost" onClick={() => void saveCopy()} title="Save the project and all its media as one file">Save copy</button>
          <button className="ghost" onClick={() => setDialog('keys')}>Shortcuts</button>
          <button className={right ? 'tab on' : 'tab'} aria-pressed={right} onClick={() => setRight(!right)}><Icon n="sliders" />Inspector</button>
        </div>
      </header>

      {deliver ? <Deliver /> : left && <LeftPanel pick={pick} />}
      <Viewer pick={pick} />
      {deliver ? <RenderQueue /> : right && <Inspector />}
      <Timeline pick={pick} />

      <footer role="tablist" aria-label="Pages">
        {(['edit', 'deliver'] as const).map(p => (
          <button key={p} role="tab" aria-selected={S.page === p} className={S.page === p ? 'on' : ''} onClick={() => setUi({ page: p })}><Icon n={p} />{p === 'edit' ? 'Edit' : 'Deliver'}</button>
        ))}
      </footer>

      <input id="picker" ref={picker} type="file" multiple hidden onChange={e => void importFiles(e.target.files ?? [], undefined, overlay.current)} />
      {dialog === 'keys' && <ShortcutHelp close={() => setDialog(null)} />}
      {dialog === 'new' && (
        <Dialog label="Start a new project" close={() => setDialog(null)}>
          <h2>Start a new project?</h2>
          <p>This clears the current project from the browser. Save a copy first if you want to come back to it.</p>
          <div className="row end">
            <button onClick={() => setDialog(null)}>Cancel</button>
            <button onClick={() => void saveCopy()}>Save copy</button>
            <button className="main" onClick={() => { void startNew(); setDialog(null); }}>Start new</button>
          </div>
        </Dialog>
      )}
      <ContextMenu />
      <WordPop />
      {S.toast && <div id="toast" role="status">{S.toast}</div>}
    </div>
  );
};

export default App;
