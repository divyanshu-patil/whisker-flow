import Dialog from './Dialog.tsx';
import { prettyCombo, SHORTCUTS } from '../shortcuts.ts';

const ShortcutHelp = ({ close }: { close: () => void }) => (
  <Dialog id="keys" label="Keyboard shortcuts" close={close}>
    <div className="row"><h2 className="grow">Keyboard shortcuts</h2><button data-focus onClick={close}>Close</button></div>
    <p>These follow DaVinci Resolve. Hold Option or Alt while dragging a clip to copy it, and double-click a parameter name to reset it.</p>
    <p>Resizing a text: corners scale it and sides change the width its words wrap in.</p>
    <p>Resizing a picture: corners keep its shape and sides stretch it. Hold Shift to swap that, {prettyCombo('alt')} to resize around the middle, or {prettyCombo('mod')} to turn the magnet off while you drag.</p>
    <div className="keycols">
      {Object.entries(SHORTCUTS).map(([group, list]) => (
        <section key={group}><h3>{group}</h3>
          {list.map(s => <div key={s.label} className="keyrow"><span>{s.label}</span><kbd>{prettyCombo(s.combos[0])}</kbd></div>)}
        </section>
      ))}
    </div>
  </Dialog>
);

export default ShortcutHelp;
