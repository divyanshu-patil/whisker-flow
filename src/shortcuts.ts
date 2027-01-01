import { projectEnd } from './engine.ts';
import {
  S, addTitle, addTransition, copySelected, duplicateSelected, flush, jumpEdit, markEnd, moveLayer, nudge, paste, pasteAttributes, pause, removeSelected, saveCopy, seek, select, selectAll, toggleCrop, toggleFull,
  setRange, setUi, setZoom, shuttle, splitAtPlayhead, tapEnd, tapHit, toggleEnabled, toggleLink, toggleMarker, togglePlay, trimToPlayhead, undo, fitView, zoomToFit, zoomView,
} from './store.ts';

interface Shortcut { combos: string[]; label: string; run: () => void }
const frame = (n: number) => () => { pause(); seek(S.time + n / S.project.fps); };

// One table drives both the keyboard and the help window. Combos follow DaVinci Resolve where it has one.
export const SHORTCUTS: Record<string, Shortcut[]> = {
  Playback: [
    { combos: ['space'], label: 'Play or stop', run: togglePlay },
    { combos: ['j'], label: 'Play backwards, press again for faster', run: () => shuttle(-1) },
    { combos: ['k'], label: 'Stop', run: pause },
    { combos: ['l'], label: 'Play forwards, press again for faster', run: () => shuttle(1) },
    { combos: ['left'], label: 'Back one frame', run: frame(-1) },
    { combos: ['right'], label: 'Forward one frame', run: frame(1) },
    { combos: ['shift+left'], label: 'Back one second', run: () => seek(S.time - 1) },
    { combos: ['shift+right'], label: 'Forward one second', run: () => seek(S.time + 1) },
    { combos: ['up'], label: 'Previous edit', run: () => jumpEdit(-1) },
    { combos: ['down'], label: 'Next edit', run: () => jumpEdit(1) },
    { combos: ['home'], label: 'Go to start', run: () => seek(0) },
    { combos: ['end'], label: 'Go to end', run: () => seek(projectEnd(S.project)) },
    { combos: ['mod+/'], label: 'Loop', run: () => setUi({ loop: !S.loop }) },
  ],
  Tools: [
    { combos: ['a'], label: 'Selection tool', run: () => setUi({ tool: 'select' }) },
    { combos: ['b'], label: 'Blade tool', run: () => setUi({ tool: 'blade' }) },
    { combos: ['n'], label: 'Snapping on or off', run: () => setUi({ snap: !S.snap }) },
    { combos: ['m'], label: 'Add or remove marker', run: toggleMarker },
    { combos: ['i'], label: 'Mark in', run: () => setRange('in') },
    { combos: ['o'], label: 'Mark out', run: () => setRange('out') },
    { combos: ['e'], label: 'Mark end: the video ends at the playhead', run: () => markEnd() },
    { combos: ['alt+x'], label: 'Clear in and out', run: () => setRange('clear') },
  ],
  Editing: [
    { combos: ['mod+b', 'mod+\\'], label: 'Split clip at playhead', run: splitAtPlayhead },
    { combos: ['shift+['], label: 'Trim start to playhead', run: () => trimToPlayhead('l') },
    { combos: ['shift+]'], label: 'Trim end to playhead', run: () => trimToPlayhead('r') },
    { combos: ['backspace'], label: 'Delete and leave a gap', run: () => removeSelected() },
    { combos: ['shift+backspace', 'delete', 'shift+delete'], label: 'Ripple delete a clip or a picked gap', run: () => removeSelected(true) },
    { combos: ['d'], label: 'Enable or disable clip', run: toggleEnabled },
    { combos: ['mod+alt+l'], label: 'Link or unlink clips', run: toggleLink },
    { combos: [','], label: 'Nudge one frame left', run: () => nudge(-1) },
    { combos: ['.'], label: 'Nudge one frame right', run: () => nudge(1) },
    { combos: ['alt+up'], label: 'Move up a layer', run: () => moveLayer(1) },
    { combos: ['alt+down'], label: 'Move down a layer', run: () => moveLayer(-1) },
    { combos: ['mod+c'], label: 'Copy', run: () => copySelected() },
    { combos: ['mod+x'], label: 'Cut', run: () => copySelected(true) },
    { combos: ['mod+v'], label: 'Paste at playhead', run: paste },
    { combos: ['alt+v'], label: 'Paste attributes', run: pasteAttributes },
    { combos: ['mod+d'], label: 'Duplicate', run: duplicateSelected },
    { combos: ['mod+a'], label: 'Select all', run: selectAll },
    { combos: ['escape', 'mod+shift+a'], label: 'Deselect all', run: () => select([]) },
    { combos: ['c'], label: 'Crop with the mouse', run: toggleCrop },
    { combos: ['t'], label: 'Add title at playhead', run: addTitle },
    { combos: ['shift+t'], label: 'Add transition at the nearest cut', run: addTransition },
  ],
  'Project and view': [
    { combos: ['p'], label: 'Full screen preview', run: toggleFull },
    { combos: ['mod+z'], label: 'Undo', run: () => undo(-1) },
    { combos: ['mod+shift+z'], label: 'Redo', run: () => undo(1) },
    { combos: ['mod+s'], label: 'Save copy', run: () => void saveCopy() },
    { combos: ['shift+z'], label: 'Zoom timeline to fit', run: zoomToFit },
    { combos: ['mod+='], label: 'Zoom timeline in', run: () => setZoom(S.pps * 1.4) },
    { combos: ['mod+-'], label: 'Zoom timeline out', run: () => setZoom(S.pps / 1.4) },
    { combos: ['alt+='], label: 'Zoom preview in', run: () => zoomView(1.25) },
    { combos: ['alt+-'], label: 'Zoom preview out', run: () => zoomView(0.8) },
    { combos: ['alt+0'], label: 'Fit preview', run: fitView },
  ],
};
const byCombo = new Map(Object.values(SHORTCUTS).flat().flatMap(s => s.combos.map((c): [string, Shortcut] => [c, s])));

const NAMES: Record<string, string> = { BracketLeft: '[', BracketRight: ']', Comma: ',', Period: '.', Equal: '=', Minus: '-', Backslash: '\\', Slash: '/' };
// Read the physical key: Option on a Mac turns letters into symbols.
const keyName = (e: KeyboardEvent) => NAMES[e.code] ?? e.code.replace(/^(Key|Arrow|Digit)/, '').toLowerCase();
const isMac = /Mac/.test(navigator.platform);
export const prettyCombo = (c: string) => c.split('+').map(k => ({ mod: isMac ? '⌘' : 'Ctrl', alt: isMac ? '⌥' : 'Alt', shift: isMac ? '⇧' : 'Shift', backspace: isMac ? '⌫' : 'Backspace', left: '←', right: '→', up: '↑', down: '↓' }[k] ?? (k.length > 1 ? k[0].toUpperCase() + k.slice(1) : k.toUpperCase()))).join(isMac ? ' ' : '+');

export function onKeyDown(e: KeyboardEvent) {
  const el = e.target as HTMLElement, key = keyName(e);
  if (S.menu && key === 'escape') return setUi({ menu: null });
  // Space plays wherever the focus is, unless you are writing words. Enter presses the focused button.
  const writes = el.matches('textarea, input[type=text]:not(.num, .time input, .timecode), input[type=search]');
  if (key === 'space' && !writes && !S.tap && !e.metaKey && !e.ctrlKey && !e.altKey && !document.querySelector('dialog[open]')) { e.preventDefault(); if (!e.repeat) { flush(); if (S.menu) setUi({ menu: null }); togglePlay(); } return; }
  if (el.matches('input:not([type=range]):not([type=checkbox]):not([type=color]), textarea, select') || document.querySelector('dialog[open]')) return;
  if (S.crop && (key === 'enter' || key === 'escape')) { e.preventDefault(); return setUi({ crop: null }); }
  if (S.tap) {
    if (key === 'space' || key === 'escape') { e.preventDefault(); if (key === 'escape') tapEnd(false); else if (!e.repeat) tapHit(); }
    return;
  }
  if (/^(left|right|up|down|home|end)$/.test(key) && el.matches('input, .thumb')) return; // arrows belong to the focused control
  const s = byCombo.get(`${e.metaKey || e.ctrlKey ? 'mod+' : ''}${e.altKey ? 'alt+' : ''}${e.shiftKey ? 'shift+' : ''}${key}`);
  if (s) { e.preventDefault(); if (!e.repeat) flush(); s.run(); }
}
