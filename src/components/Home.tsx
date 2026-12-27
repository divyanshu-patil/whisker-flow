import { useState, type MouseEvent } from 'react';
import { createProject, deleteProject, duplicateProject, go, openProject, savedProjects, useStore } from '../store.ts';
import Dialog from './Dialog.tsx';
import { SIZES } from './Inspector.tsx';

const ago = (t: number) => {
  const m = Math.round((t - Date.now()) / 60000), f = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  return m > -1 ? 'just now' : m > -60 ? f.format(m, 'minute') : m > -1440 ? f.format(Math.round(m / 60), 'hour') : m > -43200 ? f.format(Math.round(m / 1440), 'day') : new Date(t).toLocaleDateString();
};

// The first screen: start a project or pick up a saved one.
const Home = () => {
  useStore();
  const [name, setName] = useState(''), [size, setSize] = useState<string>(SIZES[0][0]), [doomed, setDoomed] = useState<{ id: string; name: string } | null>(null), all = savedProjects();
  const open = (e: MouseEvent, id: string) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go(id); };
  return (
    <div id="home" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) void openProject(f); }}>
      <form onSubmit={e => { e.preventDefault(); const [w, h] = size.split('x').map(Number); createProject(name, w, h); }}>
        <h1>WhiskerFlow</h1>
        <h2>New project</h2>
        <label className="name">Name<input type="text" value={name} maxLength={80} placeholder="Untitled reel" autoFocus onChange={e => setName(e.target.value)} /></label>
        <fieldset>
          <legend>Shape</legend>
          {SIZES.map(([v, label]) => {
            const [w, h] = v.split('x').map(Number), k = 40 / Math.max(w, h);
            return <label key={v} className="shape"><input type="radio" name="shape" value={v} checked={size === v} onChange={() => setSize(v)} /><i style={{ width: w * k, height: h * k }} />{label}</label>;
          })}
        </fieldset>
        <button className="main">Create project</button>
        <label className="open">
          <input type="file" id="openfile" accept=".reel,.json" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void openProject(f); }} />
          <button type="button" className="big" onClick={e => (e.currentTarget.previousElementSibling as HTMLInputElement).click()}>Open a .reel file</button>
        </label>
      </form>
      <main>
        <h2>Your projects</h2>
        {!all.length && <p>Projects you create show up here. They are saved in this browser, on this computer.</p>}
        <ul id="reels">
          {all.map(p => (
            <li key={p.id}>
              <a href={`/project/${p.id}`} onClick={e => open(e, p.id)}>
                <div className="poster">{p.thumb && <img src={p.thumb} alt="" />}</div>
                <b title={p.name}>{p.name || 'Untitled reel'}</b>
                <small>{p.dur ? `${p.dur.toFixed(0)} s, ` : ''}edited {ago(p.saved)}</small>
              </a>
              <div className="row">
                <button className="ghost" aria-label={`Duplicate ${p.name}`} onClick={() => duplicateProject(p.id)}>Duplicate</button>
                <button className="ghost" aria-label={`Delete ${p.name}`} onClick={() => setDoomed(p)}>Delete</button>
              </div>
            </li>
          ))}
        </ul>
      </main>
      {doomed && (
        <Dialog label="Delete project" close={() => setDoomed(null)}>
          <h2>Delete “{doomed.name}”?</h2>
          <p>The project and its media are removed from this browser. This cannot be undone.</p>
          <div className="row end">
            <button data-focus onClick={() => setDoomed(null)}>Cancel</button>
            <button className="main" onClick={() => { void deleteProject(doomed.id); setDoomed(null); }}>Delete</button>
          </div>
        </Dialog>
      )}
    </div>
  );
};

export default Home;
