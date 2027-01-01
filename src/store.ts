import { useSyncExternalStore } from 'react';
import { beatTimes, bounds, carve, clamp, contentEnd, dragCrop, fitBox, frameSize, isActive, keyNear, linear, lyricBox, limitLyrics, lyricSlots, newClip, parseLyrics, projectEnd, recrop, render, removeKey, scheduleAudio, setKey, soundOf, span, splitClip, splitWords, spreadWords, trimClip, uid, valueAt, wordBoxes } from './engine.ts';
import { cutOut, findCut, type Cut } from './cutout.ts';
import { NO_EFFECTS, type Amounts } from './fx.ts';
import { exportStill, exportVideo, type RenderSettings } from './exporter.ts';
import { NO_PICTURE, openVideo } from './video.ts';
import type { Animatable, Asset, Assets, AudioClip, Clip, CutPoint, Ease, ImageAsset, ImageClip, Motion, Project, StoredAsset, TextClip, Track, TrackKind, VideoAsset, VisualClip, Word } from './types.ts';

/* The project is one mutable, JSON-safe object. Change it, then call emit() (redraw) or commit() (redraw + undo step + autosave). */

const newTrack = (name: string, kind: TrackKind): Track => ({ id: uid(), name, kind, muted: false, locked: false, solo: false, volume: 1 });
const newProject = (): Project => ({
  v: 1, name: 'Untitled reel', w: 1080, h: 1920, fps: 30, bg: { c1: '#f8fbff', c2: '#e6e8ee', angle: 180 }, range: null, markers: [], media: [],
  tracks: [newTrack('Lyrics', 'visual'), newTrack('Images', 'visual'), newTrack('Song', 'audio')], clips: [], caption: '',
});

export interface MenuItem { label: string; run: () => void; keys?: string; disabled?: boolean }
export interface RenderJob { id: string; name: string; progress: number; status: 'rendering' | 'done' | 'failed' | 'cancelled'; note: string; abort: AbortController; file?: File }
interface TapState { units: [clip: string, word: number][]; i: number; byWord: boolean }
interface State {
  id: string | null; opening: boolean; // the open project, as in the address /project/<id>. null: the list of projects
  project: Project; assets: Assets; sel: string[]; time: number;
  playing: boolean; rate: number; loop: boolean; muted: boolean;
  tool: 'select' | 'blade'; snap: boolean; safe: boolean; // safe: show what Instagram covers
  view: { z: number; x: number; y: number }; // preview zoom, 1 fits the panel, and how far it is moved, in screen pixels
  page: 'edit' | 'deliver'; pps: number; // pps: timeline pixels per second
  allLyrics: boolean; allImages: boolean; autoPlace: boolean; retime: boolean; // retime: lyrics and images follow a change of song speed
  tap: TapState | null; menu: { x: number; y: number; items: (MenuItem | null)[] } | null;
  jobs: RenderJob[]; toast: string; busy: boolean;
  cut: string | null; // the clip whose cutout is being edited
  crop: string | null; cropShape: number; // the clip being cropped by mouse, and the width / height to keep (0 is free)
  words: number[] | null; pop: { x: number; y: number } | null; // words picked in the selected text, and where their popover is
  left: 'media' | 'lyrics' | 'order'; leftOpen: boolean; // the left panel's tab, and whether it shows
  gap: { track: string; from: number; to: number } | null; // empty stretch of a track picked in the timeline
}
export const S: State = {
  id: null, opening: false, view: { z: 1, x: 0, y: 0 },
  project: newProject(), assets: new Map(), sel: [], time: 0, playing: false, rate: 1, loop: false, muted: false,
  tool: 'select', snap: true, safe: false, page: 'edit', pps: 90, allLyrics: true, allImages: false, autoPlace: true, retime: true,
  tap: null, menu: null, jobs: [], toast: '', busy: false,
  cut: null, crop: null, cropShape: 0, words: null, pop: null, gap: null, left: 'media', leftOpen: true,
};

let version = 0;
const subs = new Set<() => void>(), ticks = new Set<() => void>();
export const emit = () => { version++; subs.forEach(f => f()); };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const useStore = () => { useSyncExternalStore(subscribe, () => version); return S; };
export const onTick = (f: () => void) => { ticks.add(f); return () => { ticks.delete(f); }; }; // playhead moved, no React render
export const setTime = (t: number) => { S.time = Math.max(0, t); ticks.forEach(f => f()); };
export const setUi = (patch: Partial<Pick<State, 'tool' | 'snap' | 'safe' | 'page' | 'view' | 'loop' | 'menu' | 'allLyrics' | 'allImages' | 'autoPlace' | 'retime' | 'cut' | 'crop' | 'cropShape' | 'words' | 'pop' | 'gap' | 'left' | 'leftOpen'>>) => { Object.assign(S, patch); emit(); };

let toastTimer = 0;
export function toast(msg: string) {
  S.toast = S.busy && S.toast ? `${S.toast} ${msg}` : msg; emit(); // one import can have several things to say
  clearTimeout(toastTimer); toastTimer = window.setTimeout(() => { S.toast = ''; emit(); }, 2500 + S.toast.length * 45);
}

export const byStart = (a: Clip, b: Clip) => a.start - b.start;
const isLyric = (c: Clip): c is TextClip => c.type === 'text' && c.lyric;
export const lyricClips = () => S.project.clips.filter(isLyric).sort(byStart);
export const imageClips = () => S.project.clips.filter(isPicture).sort(byStart);
// A still or GIF, as opposed to a video or an adjustment clip.
export const isPicture = (c: Clip): c is ImageClip => c.type === 'image' && !c.below && !isVideo(c);
export const isVideo = (c: Clip) => c.type === 'image' && S.assets.get(c.asset)?.type === 'video';
// Clips tied to this one, itself included. twins: only those cut from the same file, like a video's picture and sound.
export const linked = (c: Clip) => (c.link ? S.project.clips.filter(o => o.link === c.link) : [c]);
export const twins = (c: AudioClip | ImageClip) => linked(c).filter((o): o is AudioClip | ImageClip => o.type !== 'text' && o.asset === c.asset);
export const trackOf = (c: Clip) => S.project.tracks.find(t => t.id === c.track);
export const isLocked = (c: Clip) => !!trackOf(c)?.locked;
export const selected = () => S.project.clips.filter(c => S.sel.includes(c.id));
const editable = () => selected().filter(c => !isLocked(c));
export const mediaDur = (c: Clip) => { const a = c.type === 'text' ? null : S.assets.get(c.asset); return a && a.type !== 'image' ? a.dur : Infinity; };
export const toFrame = (t: number) => Math.round(t * S.project.fps) / S.project.fps;

/* ---------- undo ---------- */

let hist = [JSON.stringify(S.project)], at = 0, pending = 0;
const autosave = (json: string) => { if (S.id && !store(S.id, json)) toast('Autosave failed because the browser storage is full. Use Save copy to keep your work, then delete a project you no longer need.'); };

export function commit() {
  clearTimeout(pending); pending = 0;
  const json = JSON.stringify(S.project);
  if (json !== hist[at]) {
    hist = [...hist.slice(Math.max(0, at - 199), at + 1), json]; at = hist.length - 1;
    autosave(json);
  }
  S.gap = null; resyncAudio(); emit();
}
const commitSoon = () => { clearTimeout(pending); pending = window.setTimeout(commit, 350); };
export const flush = () => { if (pending) commit(); }; // close the current undo step before a new gesture starts
export const canUndo = () => at > 0 || !!pending;
export const canRedo = () => at < hist.length - 1;
export function undo(step: 1 | -1 = -1) {
  if (S.tap) return;
  if (pending) commit();
  if (!hist[at + step]) return;
  at += step;
  S.project = JSON.parse(hist[at]);
  S.sel = S.sel.filter(id => S.project.clips.some(c => c.id === id));
  autosave(hist[at]);
  resyncAudio(); emit();
}
function reset(project: Project) {
  pause();
  S.project = project; S.sel = []; hist = [JSON.stringify(project)]; at = 0;
  setTime(0);
}

/* ---------- parameters ---------- */

type Bag = Record<string, unknown>;
export const read = (o: object, path: string) => path.split('.').reduce<unknown>((a, k) => (a as Bag)[k], o);
const put = (o: object, path: string, v: unknown) => { const k = path.split('.'), last = k.pop()!; (k.reduce<unknown>((a, b) => (a as Bag)[b], o) as Bag)[last] = v; };

// Picking some of the lyrics means just those, whatever the scope says.
export const toAllLyrics = () => { const n = selected().filter(isLyric).length; return S.allLyrics && (n < 2 || n === lyricClips().length); };
// Clips a style change applies to: the selection, widened to every lyric or image when that scope is on.
export function targets<C extends Clip>(c: C, path = ''): C[] {
  if (path === 'speed' && c.type !== 'text') return twins(c) as Clip[] as C[]; // picture and sound keep one speed
  const all: Clip[] = isLyric(c) && toAllLyrics() ? lyricClips() : isPicture(c) && S.allImages ? imageClips() : editable().filter(o => o.type === c.type);
  return all as C[];
}
export const localTime = (c: Clip) => clamp(S.time - c.start, 0, c.dur);

export function edit(c: Clip, path: string, v: unknown) {
  const animated = !!c.keys[path as Animatable]?.length;
  for (const o of targets(c, path)) {
    if (animated) setKey(o, path as Animatable, localTime(c), v as number);
    else put(o, path, structuredClone(v));
  }
  emit(); commitSoon();
}
export function editOne(fn: () => void) { fn(); emit(); commitSoon(); }

export function toggleKey(c: Clip, k: Animatable) {
  const t = localTime(c), on = keyNear(c, k, t) >= 0;
  for (const o of targets(c, k)) on ? removeKey(o, k, t) : setKey(o, k, t, valueAt(o, k, t));
  commit();
}
// The keyframes under the playhead, across every parameter, and the curve they share.
export const keysHere = (c: Clip) => (Object.keys(c.keys) as Animatable[]).flatMap(k => { const i = keyNear(c, k, localTime(c)); return i < 0 ? [] : [[k, i] as const]; });
export function setEase(c: Clip, e: Ease) {
  for (const [k, i] of keysHere(c)) { const t = c.keys[k]![i].t; for (const o of targets(c, k)) { const j = keyNear(o, k, t); if (j >= 0) o.keys[k]![j].e = e; } }
  commit();
}
export function jumpKey(c: Clip, k: Animatable, dir: 1 | -1) {
  const ts = (c.keys[k] ?? []).map(q => q.t + c.start), next = dir > 0 ? ts.find(t => t > S.time + 0.005) : ts.findLast(t => t < S.time - 0.005);
  if (next !== undefined) { pause(); setTime(next); emit(); }
}

/* ---------- timeline edits ---------- */

export function select(ids: string[]) {
  S.sel = [...new Set(ids.flatMap(id => { const c = S.project.clips.find(c => c.id === id); return c ? [id, ...linked(c).map(o => o.id)] : []; }))]; S.crop = S.words = S.pop = S.gap = null; emit();
}
// Bring a tapped lyric up in the lyrics list.
export function showLyric(c: Clip) {
  if (!isLyric(c)) return;
  const show = () => {
    if (!S.sel.includes(c.id)) return;
    setUi({ left: 'lyrics', leftOpen: true });
    requestAnimationFrame(() => document.querySelector(`[data-lyric="${c.id}"]`)?.scrollIntoView({ block: 'nearest' }));
  };
  if (S.leftOpen) show(); else setTimeout(() => { if (!S.words) show(); }, 350); // opening the panel moves the preview, so first see whether this becomes a double-click on a word
}
// Every clip on a track. add: along with what is selected already, or without them if they all are.
export function selectTrack(t: Track, add = false) {
  if (t.locked) return toast('This track is locked. Unlock it to edit its clips.');
  const own = S.project.clips.filter(c => c.track === t.id).map(c => c.id), all = own.every(id => S.sel.includes(id));
  select(add ? [...S.sel.filter(id => !own.includes(id)), ...(all ? [] : own)] : own);
}
export const selectAll = () => select(S.project.clips.filter(c => !isLocked(c)).map(c => c.id));

const drop = (gone: Clip[]) => { S.project.clips = S.project.clips.filter(c => !gone.includes(c)); };
// Close up a track after clips or a gap are gone. Clips linked to a moved one come along, so sound stays with its picture.
function closeUp(holes: { track: string; from: number; dur: number }[]) {
  const by = (c: Clip) => holes.reduce((n, h) => n + (h.track === c.track && c.start >= h.from + h.dur - 1e-3 ? h.dur : 0), 0);
  const moves = S.project.clips.map(c => [c, Math.max(...linked(c).map(by))] as const);
  for (const [c, d] of moves) if (d && !isLocked(c)) c.start = Math.max(0, c.start - d);
}
// The empty stretch around a time on a track, if a clip follows it.
export function gapAt(track: string, t: number) {
  const on = S.project.clips.filter(c => c.track === track), to = Math.min(...on.filter(c => c.start > t).map(c => c.start)), from = Math.max(0, ...on.filter(c => c.start <= t).map(c => c.start + c.dur));
  return to < Infinity && from <= t && to - from > 1e-3 && !S.project.tracks.find(k => k.id === track)?.locked ? { track, from, to } : null;
}
export function removeSelected(ripple = false) {
  if (S.gap && !S.sel.length) { closeUp([{ track: S.gap.track, from: S.gap.from, dur: S.gap.to - S.gap.from }]); S.gap = null; return commit(); }
  const gone = editable().sort((a, b) => b.start - a.start);
  if (!gone.length) return;
  drop(gone);
  if (ripple) closeUp(gone.map(g => ({ track: g.track, from: g.start, dur: g.dur })));
  S.sel = []; commit();
}
export function splitAt(time: number, clips: Clip[]) {
  const made = clips.filter(c => !isLocked(c)).map(c => splitClip(c, time)).filter(c => c !== null);
  S.project.clips.push(...made);
  return made;
}
export function splitAtPlayhead() {
  const under = S.project.clips.filter(c => isActive(c, S.time)), pick = under.filter(c => S.sel.includes(c.id));
  const made = splitAt(S.time, pick.length ? pick : under);
  if (!made.length) return toast('Move the playhead over an unlocked clip to split it.');
  if (pick.length) S.sel = made.map(c => c.id);
  commit();
}
export function trimToPlayhead(edge: 'l' | 'r') {
  const under = S.project.clips.filter(c => isActive(c, S.time) && !isLocked(c)), pick = under.filter(c => S.sel.includes(c.id));
  (pick.length ? pick : under).forEach(c => trimClip(c, edge, S.time, mediaDur(c))); commit();
}
// Settle clips after a move, trim or paste: whatever they landed on gives way.
export function overwrite(placed: Clip[]) { S.project.clips = carve(S.project.clips, placed); commit(); }

// Copies are linked to each other, not to the clips they came from.
export const copies = (cs: Clip[]) => { const tag = uid(); return structuredClone(cs).map(c => ({ ...c, id: uid(), ...(c.link && { link: c.link + tag }), ...('line' in c && { line: undefined }) })); }; // a copy is never joined to what it was copied from

let clipboard: Clip[] = [];
export function copySelected(cut = false) {
  if (!S.sel.length) return;
  clipboard = structuredClone(selected()).sort(byStart);
  if (cut) removeSelected();
}
export const canPaste = () => clipboard.length > 0;
export function paste() {
  if (!clipboard.length) return;
  const shift = S.time - clipboard[0].start, tracks = S.project.tracks;
  const made = copies(clipboard).map(c => {
    const t = tracks.find(t => t.id === c.track && !t.locked) ?? tracks.find(t => t.kind === kindOfClip(c) && !t.locked) ?? addTrack(kindOfClip(c));
    return { ...c, start: c.start + shift, track: t.id };
  });
  S.project.clips.push(...made); S.sel = made.map(c => c.id);
  overwrite(made); seek(Math.max(...made.map(c => c.start + c.dur)));
}
export function duplicateSelected() {
  const src = selected();
  if (!src.length) return;
  const shift = Math.max(...src.map(c => c.start + c.dur)) - Math.min(...src.map(c => c.start));
  const made = copies(src).map(c => ({ ...c, start: c.start + shift }));
  S.project.clips.push(...made); S.sel = made.map(c => c.id); overwrite(made);
}
const OWN = ['again', 'cut', 'id', 'type', 'start', 'dur', 'offset', 'speed', 'off', 'track', 'asset', 'words', 'lyric', 'line', 'crop', 'flip', 'keys', 'link', 'below', 'key', 'mask'];
const styleOf = (c?: Clip): object => (c ? structuredClone(Object.fromEntries(Object.entries(c).filter(([k]) => !OWN.includes(k)))) : {});
export function pasteAttributes() {
  const from = clipboard[0], to = editable().filter(c => c.type === from?.type);
  if (!to.length) return toast('Copy a clip, then select clips of the same kind to receive its attributes.');
  to.forEach(c => Object.assign(c, styleOf(from))); commit();
}
export function toggleEnabled() {
  const cs = editable(), off = cs.some(c => !c.off);
  cs.forEach(c => (c.off = off)); commit();
}
export function toggleLink() {
  const cs = editable(), id = cs.some(c => c.link) ? undefined : uid();
  if (id && cs.length < 2) return toast('Select two or more clips to link them.');
  cs.forEach(c => { if (id) c.link = id; else delete c.link; }); commit();
}
export function nudge(frames: number) {
  const cs = editable(), d = Math.max(frames / S.project.fps, -Math.min(...cs.map(c => c.start)));
  if (cs.length) { cs.forEach(c => (c.start += d)); emit(); commitSoon(); }
}
export function jumpEdit(dir: 1 | -1) {
  const ts = [...new Set([0, ...S.project.markers, ...S.project.clips.flatMap(c => [c.start, c.start + c.dur])])].sort((a, b) => a - b);
  const t = dir > 0 ? ts.find(t => t > S.time + 0.005) : ts.findLast(t => t < S.time - 0.005);
  if (t !== undefined) { setTime(t); if (S.playing) play(S.rate); }
}
export function toggleMarker() {
  const p = S.project, i = p.markers.findIndex(m => Math.abs(m - S.time) < 0.5 / p.fps);
  i >= 0 ? p.markers.splice(i, 1) : p.markers.push(S.time);
  commit();
}
export function setRange(edge: 'in' | 'out' | 'clear') {
  const p = S.project, end = p.end ?? Math.max(projectEnd(p), S.time + 1), [a, b] = p.range ?? [0, end], t = Math.min(S.time, end);
  if (edge === 'in' && t > end - 0.05) return toast('The video has already ended here.');
  if (edge === 'out' && t < 0.1) return toast('Move the playhead to where the range should end first.');
  p.range = edge === 'clear' ? null : edge === 'in' ? [t, b > t + 0.05 ? b : end] : [a < t - 0.05 ? a : 0, t];
  commit();
}

// End the video at the playhead. Clips after it stay on the timeline but are not played or rendered.
export function markEnd(clear = false) {
  const p = S.project, t = toFrame(S.time);
  if (clear) { delete p.end; commit(); return toast('The video ends with the last clip again.'); }
  if (t <= 0) return toast('Move the playhead to where the video should end first.');
  placeEnd(t); toast('The video now ends at the playhead.');
}
export function placeEnd(t: number) {
  const p = S.project; p.end = t;
  if (p.range) p.range = p.range[0] > t - 0.05 ? null : [p.range[0], Math.min(p.range[1], t)];
  commit();
}

/* ---------- time ---------- */

// Linked clips that share this edge, so they trim as one.
export const trimGroup = (c: Clip, edge: 'l' | 'r') => {
  const at = (o: Clip) => (edge === 'l' ? o.start : o.start + o.dur);
  return linked(c).filter(o => o === c || (!isLocked(o) && Math.abs(at(o) - at(c)) < 1e-3));
};
export function setTiming(c: Clip, field: 'start' | 'end' | 'dur', t: number) {
  if (field === 'start') {
    const cs = editable(), d = Math.max(t - c.start, -Math.min(...cs.map(o => o.start)));
    cs.forEach(o => (o.start += d)); return overwrite(cs);
  }
  const cs = trimGroup(c, 'r');
  cs.forEach(o => trimClip(o, 'r', field === 'end' ? t : c.start + t, mediaDur(o))); overwrite(cs);
}
export function shiftLyrics(frames: number) {
  const ls = lyricClips(), d = Math.max(frames / S.project.fps, -(ls[0]?.start ?? 0));
  ls.forEach(c => (c.start += d)); commit();
}
// Play the same piece of source faster or slower. The clip gets shorter or longer to match.
export function setSpeed(c: AudioClip | ImageClip, speed: number) {
  const k = c.speed / speed, s0 = c.start, end = c.start + c.dur;
  if (!Number.isFinite(k) || k === 1) return;
  const inside = (t: number) => t >= s0 - 1e-3 && t < end, move = (t: number) => s0 + (t - s0) * k;
  if (isPicture(c)) c.speed = speed; // a GIF keeps its place on the timeline
  else {
    for (const o of twins(c)) { o.speed = speed; o.dur *= k; for (const ks of Object.values(o.keys)) ks.forEach(q => (q.t *= k)); }
    if (S.retime && c.type === 'audio' && !c.link) {
      for (const o of S.project.clips) {
        if ((o.type === 'audio' && !o.link) || !inside(o.start)) continue;
        o.start = move(o.start); o.dur *= k;
        if (o.type === 'audio' || isVideo(o)) { o.speed /= k; o.keys.speed?.forEach(q => (q.v /= k)); } // videos keep showing the same moments
        if (o.type === 'text') o.words.forEach(w => (w.t *= k));
        for (const ks of Object.values(o.keys)) ks.forEach(q => (q.t *= k));
      }
      S.project.markers = S.project.markers.map(m => (inside(m) ? move(m) : m));
      if (S.project.range) S.project.range = S.project.range.map(m => (inside(m - 1e-3) ? move(m) : m)) as [number, number];
      if (S.project.end && inside(S.project.end - 1e-3)) S.project.end = move(S.project.end);
    }
  }
  emit(); commitSoon();
}
const heard = (c: AudioClip) => { const a = S.assets.get(c.asset); return soundOf(a)?.peaks.subarray(Math.floor(c.offset * 100), Math.ceil((c.offset + span(c, c.dur)) * 100)) ?? new Float32Array(); };
export function normalize(c: AudioClip) {
  const top = heard(c).reduce((m, v) => Math.max(m, v), 0);
  if (top < 0.001) return toast('This clip is silent, so there is nothing to normalize.');
  delete c.keys.volume; c.volume = Math.min(4, 0.95 / top); commit();
}
export function markBeats(c: AudioClip) {
  const p = S.project, end = c.start + c.dur, beats = beatTimes({ ...p, clips: [c], tracks: [] }, S.assets);
  if (!beats.length) return toast('No clear beats found. Add markers by hand with M while the song plays.');
  p.markers = [...p.markers.filter(m => m < c.start || m > end), ...beats]; commit();
  toast(`${beats.length} beat markers added. Clips snap to them.`);
}

// The beats to work with: markers if there are any, or else what can be heard in the song.
function beatGrid(every: number) {
  const p = S.project, all = p.markers.length > 1 ? [...p.markers].sort((a, b) => a - b) : beatTimes(p, S.assets);
  if (all.length < 2) toast('No clear beats found. Add markers by hand with M while the song plays, then try again.');
  return all.length < 2 ? null : all.filter((_, i) => i % every === 0);
}
// Line up pictures and videos so each one starts on a beat: the selected ones, or the fullest track.
export function fitToBeats(every: number) {
  const grid = beatGrid(every), isPic = (c: Clip): c is ImageClip => c.type === 'image' && !c.below && !isLocked(c), chosen = selected().filter(isPic);
  if (!grid) return;
  const rows = S.project.tracks.map(t => S.project.clips.filter(isPic).filter(c => c.track === t.id)), row = (chosen.length > 1 ? chosen : rows.reduce((a, b) => (b.length > a.length ? b : a), [])).sort(byStart);
  if (!row.length) return toast('Put some images or videos on the timeline first.');
  const from = Math.max(0, grid.findIndex(b => b >= row[0].start - 0.05)), fits = row.slice(0, grid.length - from - 1), all = new Set(fits.flatMap(c => twins(c)));
  fits.forEach((c, i) => {
    const group = twins(c), a = toFrame(grid[from + i]), b = toFrame(grid[from + i + 1]);
    for (const o of group) { o.start = a; trimClip(o, 'r', b, mediaDur(o)); }
  });
  let after = toFrame(grid[from + fits.length]);
  for (const c of row.slice(fits.length)) { for (const o of twins(c)) { o.start = after; all.add(o); } after += c.dur; } // the rest follow on, uncut
  S.sel = []; overwrite([...all]);
  toast(fits.length < row.length ? `${fits.length} of ${row.length} clips fitted. The song has no beats left for the rest.` : `${fits.length} clips now change on the beat.`);
}
export function cutOnBeats(every: number) {
  const grid = beatGrid(every), pick = selected().filter(c => c.type !== 'text');
  if (!grid) return;
  if (!pick.length) return toast('Select the clip to cut first.');
  let n = 0;
  for (const b of grid.toReversed()) n += splitAt(toFrame(b), pick).filter(c => c.type === pick[0].type).length; // from the end, so each cut still lands in the first half
  if (!n) return toast('No beats fall inside this clip.');
  commit(); toast(`Cut in ${n} ${n === 1 ? 'place' : 'places'}.`);
}

export const timelineView = { width: 800 }; // visible lane width, kept current by the timeline
export function setZoom(pps: number) { S.pps = clamp(pps, 3, 600); emit(); }
// Zoom the preview around a point, measured from the middle of its panel.
export function zoomView(by: number, x = 0, y = 0) {
  const { view } = S, z = clamp(view.z * by, 0.25, 8), k = z / view.z;
  setUi({ view: { z, x: x - (x - view.x) * k, y: y - (y - view.y) * k } });
}
export const fitView = () => setUi({ view: { z: 1, x: 0, y: 0 } });
export const zoomToFit = () => setZoom((timelineView.width - 40) / Math.max(1, projectEnd(S.project), contentEnd(S.project)));

/* ---------- tracks ---------- */

const kindOfClip = (c: Clip): TrackKind => (c.type === 'audio' ? 'audio' : 'visual');
export function addTrack(kind: TrackKind) {
  const t = newTrack(`${kind === 'audio' ? 'Audio' : 'Video'} ${S.project.tracks.filter(t => t.kind === kind).length + 1}`, kind);
  if (kind === 'audio') S.project.tracks.push(t); else S.project.tracks.unshift(t);
  return t;
}
export function removeTrack(t: Track) {
  S.project.clips = S.project.clips.filter(c => c.track !== t.id); S.project.tracks = S.project.tracks.filter(k => k !== t);
  S.sel = []; commit();
}
export function moveTrack(t: Track, by: 1 | -1) {
  const ts = S.project.tracks, i = ts.indexOf(t);
  if (ts[i + by]?.kind === t.kind) { ts.splice(i, 1); ts.splice(i + by, 0, t); commit(); }
}
// Send clips to the nearest layer above or below that has room, adding one at the very top or bottom if none does.
export function moveLayer(dir: 1 | -1) {
  const cs = editable(), pics = cs.filter(c => c.type !== 'audio');
  for (const c of pics.length ? pics : cs) { // a video changes layer, its sound stays
    const ts = S.project.tracks, kind = kindOfClip(c), from = ts.findIndex(t => t.id === c.track);
    const free = (t: Track) => t.kind === kind && !t.locked && !S.project.clips.some(o => o !== c && o.track === t.id && o.start < c.start + c.dur - 1e-3 && o.start + o.dur > c.start + 1e-3);
    let to = dir > 0 ? ts.findLast((t, i) => i < from && free(t)) : ts.find((t, i) => i > from && free(t));
    if (!to) { to = newTrack(`${kind === 'audio' ? 'Audio' : 'Video'} ${ts.filter(t => t.kind === kind).length + 1}`, kind); ts.splice(dir > 0 ? ts.findIndex(t => t.kind === kind) : ts.findLastIndex(t => t.kind === kind) + 1, 0, to); }
    c.track = to.id;
  }
  commit();
}
export const trackLabel = (t: Track) => {
  const same = S.project.tracks.filter(k => k.kind === t.kind), i = same.indexOf(t);
  return t.kind === 'audio' ? `A${i + 1}` : `V${same.length - i}`;
};
// First unlocked track with room for the clip, preferring ones that already hold the same type.
type Role = Clip['type'] | 'video' | 'sound' | 'effect';
const roleOf = (c: Clip): Role => (c.type === 'image' && c.below ? 'effect' : isVideo(c) ? 'video' : c.type === 'audio' && c.link ? 'sound' : c.type);
function trackFor(role: Role, start: number, dur: number) {
  const { tracks, clips } = S.project, kind = role === 'audio' || role === 'sound' ? 'audio' : 'visual';
  const holds = (t: Track, r: Role) => clips.some(c => c.track === t.id && roleOf(c) === r);
  const free = tracks.filter(t => t.kind === kind && !t.locked && !clips.some(c => c.track === t.id && (roleOf(c) !== role || (c.start < start + dur - 1e-3 && c.start + c.dur > start + 1e-3))));
  const home = { text: 'Lyrics', image: 'Images', audio: 'Song', video: 'Video', sound: 'Video sound', effect: 'Effects' }[role];
  const found = free.find(t => holds(t, role)) ?? free.find(t => t.name === home);
  if (found) return found.id;
  if (role === 'effect') { const t = newTrack(home, kind); tracks.unshift(t); return t.id; } // on top, so it changes everything
  if (role !== 'video' && role !== 'sound') return (free[0] ?? addTrack(kind)).id;
  // Videos go behind lyrics and images. A second one at the same time goes just above the first.
  const t = newTrack(home, kind), above = tracks.findIndex(k => holds(k, 'video'));
  if (role === 'sound') {
    tracks.push(t);
    if (clips.some(c => roleOf(c) === 'audio')) { t.muted = true; toast('Your song is on the timeline, so the video\'s own sound starts muted. Press M on its track to hear it.'); }
  } else tracks.splice(above < 0 ? tracks.findLastIndex(k => k.kind === 'visual') + 1 : above, 0, t);
  return t.id;
}

/* ---------- titles, lyrics, images ---------- */

// On a tall frame both stay above the caption and buttons Instagram draws over the bottom of a reel.
const portrait = () => S.project.h > S.project.w;
const textSpot = () => (portrait() ? { x: 0.5, y: 0.505, size: 190 } : { x: 0.72, y: 0.5, size: 170, wrap: 0.48 });
// Dark ink suits the plain background but vanishes over footage.
const onVideo = () => ({ color: '#ffffff', shadow: { color: '#000000', a: 0.6, blur: 24, x: 0, y: 4 } });
const textLook = () => (S.project.clips.some(isVideo) ? onVideo() : {});
// A new picture takes the full width or height of the frame, whichever it reaches first, without cutting anything off.
// at: where it was dropped, which only counts in the direction that has room left.
function imageSpot(a: Asset, at = { x: 0.5, y: 0.5 }) {
  if (a.type === 'audio') return at;
  const { w: W, h: H } = S.project, k = Math.min(W / a.w, H / a.h), inside = (v: number, part: number) => clamp(v, Math.min(0.5, part / 2), Math.max(0.5, 1 - part / 2));
  return { x: inside(at.x, a.w * k / W), y: inside(at.y, a.h * k / H), size: frameSize(a, WHOLE, S.project, 'fit') };
}

export const pictureOf = (c: ImageClip) => { if (c.below) return { w: S.project.w, h: S.project.h }; const a = S.assets.get(c.asset); return a && a.type !== 'audio' ? a : null; };
const WHOLE = { l: 0, t: 0, r: 0, b: 0 };
export function setCrop(c: ImageClip, crop: ImageClip['crop']) { const a = pictureOf(c); if (a) editOne(() => recrop(c, a, S.project, crop, localTime(c))); }
// Full screen preview. Esc also leaves it; the browser handles that.
export const toggleFull = () => {
  if (document.fullscreenElement) return void document.exitFullscreen();
  setUi({ crop: null, pop: null });
  document.getElementById('viewer')?.requestFullscreen().catch(() => toast('The browser did not allow full screen.'));
};
export function toggleCrop() {
  const c = selected().find(c => c.type === 'image');
  if (S.crop || !c) { if (!S.crop) toast('Select an image or video to crop first.'); return setUi({ crop: null }); }
  if (isLocked(c)) return toast('This track is locked. Unlock it to edit its clips.');
  pause(); if (!isActive(c, S.time)) seek(c.start);
  setUi({ crop: c.id, cropShape: 0 });
}
export function setCropShape(c: ImageClip, shape: number) {
  const a = pictureOf(c); S.cropShape = shape;
  if (a && shape) setCrop(c, dragCrop(c.crop, '', 0, 0, shape * a.h * c.sy / (a.w * c.sx))); else emit();
}
// Parts of the frame a picture can fill, as shares of it: left, top, width, height.
export const PLACES: Record<string, [x: number, y: number, w: number, h: number]> = {
  'Full frame': [0, 0, 1, 1], 'Top half': [0, 0, 1, 0.5], 'Bottom half': [0, 0.5, 1, 0.5], 'Left half': [0, 0, 0.5, 1], 'Right half': [0.5, 0, 0.5, 1], 'Middle third': [0, 1 / 3, 1, 1 / 3],
  'Small, top left': [0.05, 0.15, 0.38, 0], 'Small, top right': [0.57, 0.15, 0.38, 0], 'Small, bottom left': [0.05, 0.64, 0.38, 0], 'Small, bottom right': [0.57, 0.64, 0.38, 0], // height 0: whole picture, clear of what Instagram covers
};
export function placeIn(c: ImageClip, name: string) {
  const a = pictureOf(c), { w: W, h: H } = S.project, u = Math.min(W, H) / 1080, [x, y, w, h] = PLACES[name];
  if (!a) return;
  delete c.keys.size; delete c.keys.x; delete c.keys.y; c.rot = 0; delete c.keys.rot; c.sx = c.sy = 1;
  if (h) { const k = (w * W) / (h * H) / (a.w / a.h), cx = k < 1 ? (1 - k) * 50 : 0, cy = k > 1 ? (1 - 1 / k) * 50 : 0; Object.assign(c, { crop: { l: cx, r: cx, t: cy, b: cy }, x: x + w / 2, y: y + h / 2, size: Math.ceil(Math.max(w * W, h * H) / u) + 1 }); }
  else {
    const k = Math.min(w * W / a.w, 0.36 * H / a.h), pw = a.w * k / W, ph = a.h * k / H;
    Object.assign(c, { crop: { ...WHOLE }, x: x < 0.5 ? x + pw / 2 : x + w - pw / 2, y: y < 0.5 ? y + ph / 2 : y - ph / 2, size: Math.round(Math.max(a.w, a.h) * k / u) });
  }
  commit();
}

export function applyLayout(kind: 'stack' | 'side') {
  const tall = portrait(), pos = kind === 'stack'
    ? { image: { x: 0.5, y: tall ? 0.29 : 0.36, size: tall ? 580 : 520 }, text: { x: 0.5, y: tall ? 0.505 : 0.82, wrap: 0.86, size: 190, px: 0, py: 0 } }
    : { image: { x: 0.27, y: 0.5, size: tall ? 470 : 680 }, text: { x: 0.73, y: 0.5, wrap: 0.48, size: tall ? 125 : 170, px: 0, py: 0 } };
  for (const c of S.project.clips) if (isPicture(c) || isLyric(c)) Object.assign(c, pos[c.type]);
  commit();
}
export function fitFrame(c: ImageClip, mode: 'fill' | 'fit') {
  const a = pictureOf(c);
  if (!a) return;
  delete c.keys.size; delete c.keys.x; delete c.keys.y;
  Object.assign(c, { x: 0.5, y: 0.5, size: frameSize(a, c.crop, S.project, mode), sx: 1, sy: 1 }); commit();
}

export function addTitle() {
  const c = newClip('text', { ...textSpot(), ...textLook(), ...styleOf(lyricClips()[0]), x: 0.5, y: 0.2, start: S.time, dur: 2, words: [{ w: 'Your', t: 0 }, { w: 'title', t: 0.3 }] });
  c.track = trackFor('text', c.start, c.dur);
  S.project.clips.push(c); S.sel = [c.id]; commit();
}

// An empty clip whose looks and effects apply to every layer under it. Covers the whole reel until it is trimmed.
export function addAdjustment() {
  const dur = projectEnd(S.project);
  if (!dur) return toast('Add something to the timeline first.');
  const c = newClip('image', { below: true, start: 0, dur, size: frameSize(S.project, { l: 0, t: 0, r: 0, b: 0 }, S.project, 'fill') });
  c.track = trackFor('effect', 0, dur);
  S.project.clips.push(c); S.sel = [c.id]; commit();
}

// Clips that touch the end of another one on their track, so a transition has something to leave.
const cuts = () => { const pics = S.project.clips.filter((c): c is TextClip | ImageClip => c.type !== 'audio' && !isLocked(c)); return pics.filter(c => pics.some(o => o !== c && o.track === c.track && Math.abs(o.start + o.dur - c.start) < 2e-3)); };
export const hasCut = (c: TextClip | ImageClip) => cuts().includes(c);
export function addTransition() {
  const all = cuts(), near = all.toSorted((a, b) => Math.abs(a.start - S.time) - Math.abs(b.start - S.time)), pick = all.filter(c => S.sel.includes(c.id)), to = pick.length ? pick : near.slice(0, 1);
  if (!to.length) return toast('A transition goes where two images, videos or lyrics touch on the same track.');
  to.forEach(c => { if (c.trans.type === 'none') c.trans.type = 'dissolve'; });
  select(to.map(c => c.id)); commit();
}
export function transitionEverywhere(from: TextClip | ImageClip) {
  const to = cuts().filter(c => c.track === from.track);
  to.forEach(c => { c.trans = { ...from.trans }; if (c.type === 'text' && from.type === 'text') c.keep = structuredClone(from.keep); }); commit(); toast(`Used on ${to.length} ${to.length === 1 ? 'cut' : 'cuts'}.`);
}

export function setRamp(c: ImageClip, points: [at: number, speed: number][] | null) {
  for (const o of twins(c)) {
    const plays = span(o, o.dur);
    delete o.keys.speed; o.speed = plays / o.dur;
    if (!points) continue;
    o.keys.speed = points.map(([at, v]) => ({ t: at * o.dur, v }));
    const k = plays / span(o, o.dur); o.keys.speed.forEach(q => (q.v *= k));
  }
  commit();
}

/* ---------- text styles ---------- */

// Things saved under a name in this browser, for every project.
function shelf<T>(key: string) {
  const all = (): Record<string, T> => { try { return JSON.parse(localStorage.getItem(key) ?? '{}'); } catch { return {}; } };
  const put = (next: Record<string, T>) => { try { localStorage.setItem(key, JSON.stringify(next)); } catch { toast('This could not be saved. The browser has no room left.'); } emit(); };
  return { all, save: (name: string, v: T) => put({ ...all(), [name]: v }), drop: (name: string) => { const { [name]: _, ...rest } = all(); put(rest); } };
}
const styles = shelf<object>('lyric-reel-styles');
export const motions = shelf<Motion>('lyric-reel-motions');
export const myStyles = styles.all, deleteStyle = styles.drop;
export const saveStyle = (c: TextClip, name: string) => { const { x, y, rot, trans, ...look } = styleOf(c) as Partial<TextClip>; styles.save(name, look); };
export function applyStyle(c: TextClip, look: object) { // starts from the defaults, so nothing is left over from the last style
  const { x, y, rot, wrap, opacity, blend, size, trans, ...plain } = styleOf(newClip('text')) as Partial<TextClip>;
  targets(c).forEach(o => Object.assign(o, newClip('text', structuredClone({ ...o, ...plain, ...look })))); commit();
}
export function setEffects(c: TextClip | ImageClip, set: Partial<Amounts>, fxMove: VisualClip['fxMove'] = 'steady') { targets(c).forEach(o => Object.assign(o, { effects: { ...NO_EFFECTS, ...set }, fxMove })); commit(); }

/* ---------- text animation ---------- */

// Everything about how a text moves, given to every other text in the project.
export function copyMotion(from: TextClip) {
  const { reveal, unit, leave, flow, in: into, out, loop, mblur, trans, keep } = from, to = S.project.clips.filter((c): c is TextClip => c.type === 'text' && c !== from && !isLocked(c));
  to.forEach(c => Object.assign(c, structuredClone({ reveal, unit, leave, flow, in: into, out, loop, mblur, trans, keep }))); commit(); toast(`Animation copied to ${to.length} other ${to.length === 1 ? 'text' : 'texts'}.`);
}
export function previewClip(c: Clip) { const back = stopAt?.[1] ?? S.time; setTime(Math.max(0, c.start - 0.3)); stopAt = [Math.min(c.start + c.dur + 0.3, contentEnd(S.project) - 0.05), back]; void play(1, true); }

export const pickedWords = () => { const c = selected().find((c): c is TextClip => c.type === 'text'); return c && S.words ? { c, words: S.words.filter(i => c.words[i]) } : null; };
export function editWords(fn: (w: Word, c: TextClip) => void) { const p = pickedWords(); if (p && !isLocked(p.c)) editOne(() => p.words.forEach(i => fn(p.c.words[i], p.c))); }
// Move the pivot and leave the text where it is.
export function setPivot(c: TextClip, to: { px?: number; py?: number }) {
  const { w, h } = S.project, u = Math.min(w, h) / 1080, t = localTime(c);
  for (const o of targets(c)) {
    const px = to.px ?? o.px, py = to.py ?? o.py, [dx, dy] = linear(valueAt(o, 'rot', t), o, valueAt(o, 'size', t) * u)(px - o.px, py - o.py);
    o.x += dx / w; o.y += dy / h; o.keys.x?.forEach(k => (k.v += dx / w)); o.keys.y?.forEach(k => (k.v += dy / h)); o.px = px; o.py = py;
  }
  emit(); commitSoon();
}
export function setWordPivot(at: (w: Word, i: number) => { px?: number; py?: number }) {
  editWords((o, c) => {
    const to = at(o, c.words.indexOf(o)), px = to.px ?? o.px ?? 0, py = to.py ?? o.py ?? 0, [dx, dy] = linear(o.r ?? 0, o, c.size * (o.size ?? 1))(px - (o.px ?? 0), py - (o.py ?? 0));
    o.x = (o.x ?? 0) + dx; o.y = (o.y ?? 0) + dy; o.px = px; o.py = py;
  });
}
// To the middle, an edge or a corner: fx and fy run from -0.5 to 0.5 across the box.
export function pivotTo(c: TextClip, fx: number, fy: number) {
  const { w, h } = S.project, ctx = new OffscreenCanvas(w, h).getContext('2d')!, u = Math.min(w, h) / 1080;
  if (S.words) {
    const all = wordBoxes(ctx, { ...c, reveal: 'all' }, c.start + c.dur / 2);
    return setWordPivot((q, i) => { const b = all.find(o => o.i === i), em = c.size * u * (q.size ?? 1); return b ? { px: fx * b.full.w / em, py: fy * b.full.h / em } : {}; });
  }
  const b = bounds(ctx, c, c.start + localTime(c), S.assets, S.project.clips);
  if (b) setPivot(c, { px: fx * b.full.w / (c.size * u), py: fy * b.full.h / (c.size * u) });
}
export function separatePicked() {
  const p = pickedWords(), { w, h } = S.project;
  if (!p?.words.length || isLocked(p.c)) return;
  const ctx = new OffscreenCanvas(w, h).getContext('2d')!;
  const box = p.c.lyric ? lyricBox(ctx, S.project.clips) : { w: p.c.wrap * w, h: 0 }, parts = splitWords(p.c, p.words);
  fitBox(ctx, parts, box.w, box.h);
  const own = parts[p.words[0] ? 1 : 0]; // the part with the picked words
  S.project.clips = S.project.clips.flatMap(c => (c === p.c ? parts : [c]));
  S.sel = [own.id]; S.words = null; S.pop = null; commit(); seek(own.start + own.dur * 0.7);
}
export function joinWords(c: TextClip) { c.words.forEach(w => { delete w.br; delete w.size; }); S.pop = null; commit(); }

// Keep lyrics within the project's limit of characters at a time. only: just this one, after its words changed.
function limit(only?: string) {
  const p = S.project, had = new Set(S.sel);
  p.clips = limitLyrics(p.clips, p.maxChars ?? 0, c => !isLocked(c) && (!only || c.id === only));
  S.sel = S.sel.filter(id => p.clips.some(c => c.id === id));
  if (had.size !== S.sel.length || S.words) { S.words = null; S.pop = null; }
}
export const setMaxChars = (n: number) => editOne(() => { S.project.maxChars = Math.round(n); limit(); });
export function limitOne(id: string) { if (S.project.maxChars) { limit(id); commit(); } }

export function importLyrics(text: string, name = 'lyrics') {
  const p = S.project, heard = p.clips.filter(c => c.type === 'audio'), songs = heard.filter(c => !c.link);
  const song = (songs.length ? songs : heard).reduce((m, c) => Math.max(m, c.start + c.dur), 0);
  const timed = /-->|\[\d+:\d+/.test(text), window = !timed && p.range;
  const lines = parseLyrics(text, window ? window[1] - window[0] : song);
  if (!lines.length) return toast(`No lyrics found in ${name}. Use an LRC, SRT, VTT or plain text file.`);
  const old = lyricClips(), style = styleOf(old[0]);
  p.clips = p.clips.filter(c => !isLyric(c));
  const track = old[0]?.track ?? trackFor('text', 0, 1e6);
  p.clips.push(...lines.map(l => newClip('text', { ...textSpot(), ...textLook(), ...style, ...l, start: l.start + (window ? window[0] : 0), track, lyric: true })));
  S.sel = []; limit(); commit();
  toast(`${lines.length} lyric lines ${old.length ? 'replaced the old ones' : 'added'}.${timed ? '' : ' Use tap sync to match them to the song.'}`);
}

// Every image or video, also those still only in the media pool, takes the time of a lyric line, in order, up to the last line.
export function syncToLyrics(kind: 'image' | 'video' | 'both') {
  const p = S.project, end = contentEnd(p), wants = (type?: string) => type === kind || (kind === 'both' && (type === 'image' || type === 'video'));
  const lines = lyricClips(), have = p.clips.filter((c): c is ImageClip => c.type === 'image' && !c.below && !isLocked(c) && wants(S.assets.get(c.asset)?.type)).sort(byStart);
  const fresh = have.filter(c => !c.again || !have.some(o => o.asset === c.asset && !o.again));
  const used = new Set(p.clips.map(c => (c.type === 'text' ? '' : sourceOf(c)))), pool = p.media.flatMap(id => { const a = S.assets.get(id); return a && !used.has(id) && wants(a.type) ? [a] : []; });
  if (!lines.length || !(fresh.length + pool.length)) return toast(`Add lyrics and at least one ${kind === 'both' ? 'image or video' : kind} first.`);
  const src: Clip[][] = structuredClone([...fresh.map(c => twins(c) as Clip[]), ...pool.map(a => (a.type === 'video' ? videoClips(a, end)
    : [newClip('image', { ...imageSpot(a), asset: a.id, start: end, track: trackFor('image', end, 1) })]))]);
  drop(have.flatMap(c => twins(c)));
  const from = new Map<number, number>(); // where a video that comes back carries on
  const made = lyricSlots(lines, src.length).flatMap(({ i, start, dur }) => {
    const again = from.has(i), group = again ? copies(src[i]) : structuredClone(src[i]);
    for (const o of group) {
      if (o.type === 'image') { if (again) o.again = true; else delete o.again; }
      if (o.type === 'text') continue;
      const media = mediaDur(o); let need = span(o, dur);
      o.start = start;
      if (media < Infinity) {
        if (need > media) { delete o.keys.speed; o.speed = Math.max(0.25, media / dur); need = dur * o.speed; } // too short for the line: slow it down
        const next = from.get(i) ?? o.offset;
        o.offset = next + need <= media + 1e-3 ? next : Math.min(o.offset, Math.max(0, media - need));
      }
      trimClip(o, 'r', start + dur, media);
    }
    const c = group[0]; from.set(i, c.type === 'text' ? 0 : c.offset + span(c, c.dur));
    return group;
  });
  p.clips.push(...made); S.sel = []; overwrite(made);
  toast(`${src.length} ${src.length === 1 ? 'file or clip' : 'files and clips'} fitted to ${lines.length} lyric ${lines.length === 1 ? 'line' : 'lines'}.`);
}

// Pictures move, time slots stay put.
export function reorderImages(from: number, to: number) {
  const list = imageClips(), slots = list.map(({ start, dur, track }) => ({ start, dur, track }));
  if (from === to || !list[from] || !list[to]) return;
  list.splice(to, 0, ...list.splice(from, 1));
  list.forEach((c, i) => Object.assign(c, slots[i]));
  commit();
}

/* ---------- media ---------- */

const EXT = { audio: /\.(mp3|m4a|aac|wav|ogg|opus|flac)$/i, video: /\.(mp4|m4v|mov|webm|mkv)$/i, image: /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i, lyrics: /\.(lrc|srt|vtt|txt)$/i, project: /\.(reel|json)$/i };
type FileKind = keyof typeof EXT;
const kindOf = (f: File): FileKind | null => (Object.keys(EXT) as FileKind[]).find(k => EXT[k].test(f.name)) ?? (['image', 'audio', 'video'] as const).find(k => f.type.startsWith(k)) ?? null;

// Loudest sample in each hundredth of a second.
function peaksOf(buffer: AudioBuffer) {
  const d = buffer.getChannelData(0), n = Math.ceil(buffer.duration * 100), step = d.length / n;
  return Float32Array.from({ length: n }, (_, i) => { let m = 0; for (let j = Math.floor(i * step); j < (i + 1) * step; j += 4) m = Math.max(m, Math.abs(d[j] ?? 0)); return m; });
}

async function decode({ id, name, type, blob }: StoredAsset): Promise<Asset> {
  if (type === 'audio') {
    const buffer = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(await blob.arrayBuffer());
    return { id, name, type, blob, buffer, peaks: peaksOf(buffer), dur: buffer.duration };
  }
  if (type === 'video') { const v = await openVideo(blob); return { id, name, type, blob, ...v, peaks: v.buffer && peaksOf(v.buffer) }; }
  const url = URL.createObjectURL(blob), img = Object.assign(new Image(), { src: url });
  await img.decode();
  const a: Asset = { id, name, type, blob, url, img, w: img.naturalWidth || 512, h: img.naturalHeight || 512, loop: 0 };
  if (/gif|webp|png|avif/.test(blob.type) && 'ImageDecoder' in window) {
    const dec = new ImageDecoder({ data: await blob.arrayBuffer(), type: blob.type });
    await dec.tracks.ready;
    // ponytail: every frame is held in memory, capped at 240; decode on demand if long GIFs matter
    const n = Math.min(240, dec.tracks.selectedTrack?.frameCount ?? 1);
    if (n > 1) {
      await dec.completed;
      a.frames = [];
      for (let i = 0; i < n; i++) {
        const { image } = await dec.decode({ frameIndex: i });
        a.loop += (image.duration || 100000) / 1e6;
        a.frames.push({ img: await createImageBitmap(image), end: a.loop }); image.close();
      }
    }
    dec.close();
  }
  return a;
}

const LEFT = 'the project was closed meanwhile';
async function addAsset(file: File, type: Asset['type']) {
  const project = S.id!, rec: StoredAsset = { project, id: uid(), name: file.name, type, blob: file }, a = await decode(rec);
  if (S.id !== project) throw new Error(LEFT);
  S.assets.set(a.id, a); S.project.media.push(a.id);
  db('readwrite', s => s.put(rec, `asset:${a.id}`)).catch(() => toast('There is no room to autosave this file. Use Save copy to keep your work.'));
  return a;
}

// overlay: put them on a layer above the picture at the playhead.
export async function importFiles(list: Iterable<File>, place = S.autoPlace, overlay = false) {
  const project = S.id;
  const files = [...list], of = (k: FileKind) => files.filter(f => kindOf(f) === k), failed = files.filter(f => !kindOf(f)).map(f => f.name);
  const load = async (f: File, type: Asset['type']): Promise<Asset | null> => {
    try { return await addAsset(f, type); } catch (e) {
      if (type === 'video' && (e as Error).message === NO_PICTURE) return load(f, 'audio'); // a video container with only sound in it
      if ((e as Error).message !== LEFT) { console.error(e); failed.push(f.name); }
      return null;
    }
  };
  S.busy = true; S.toast = ''; emit();
  try {
    if (of('project')[0]) return await openProject(of('project')[0]);
    for (const f of of('audio')) {
      const a = await load(f, 'audio');
      if (a && place && !S.project.clips.some(c => c.type === 'audio' && !c.link)) insertAsset(a.id, 0);
    }
    for (const f of of('video')) { // one after another, following any videos already there
      const a = await load(f, 'video');
      if (a && overlay) addOverlay(a.id);
      else if (a && place) insertAsset(a.id, a.type === 'video' ? Math.max(0, ...S.project.clips.filter(isVideo).map(c => c.start + c.dur)) : 0);
      if (a?.type === 'video' && a.lostSound) toast(`The picture of ${f.name} was imported, but this browser cannot read its sound.`);
    }
    for (const f of of('lyrics')) { const text = await f.text(); if (S.id === project) importLyrics(text, f.name); }
    const pics = (await Promise.all(of('image').map(f => load(f, 'image')))).filter(a => a !== null), ids = pics.map(a => a.id);
    if (S.id !== project) return;
    S.project.media = [...S.project.media.filter(id => !ids.includes(id)), ...ids]; // in the order picked, not the order they finished loading
    if (overlay) pics.forEach(a => addOverlay(a.id)); else if (pics.length && place) placeImages(pics);
    commit();
  } finally { S.busy = false; emit(); }
  if (failed.length) toast(`Could not read ${failed.join(', ')}. The format is not supported by this browser.`);
}

// A video's picture fills the frame and its sound goes on an audio track, linked to it.
function videoClips(a: VideoAsset, start: number, track?: Track, soundOnly = false, look: Partial<ImageClip> = {}) {
  const made: Clip[] = [], base = { asset: a.id, start, dur: a.dur, ...(a.buffer && !soundOnly && { link: uid() }) };
  if (!soundOnly) made.push(newClip('image', { ...base, size: frameSize(a, { l: 0, t: 0, r: 0, b: 0 }, S.project, 'fill'), track: track?.id ?? trackFor('video', start, a.dur), ...look }));
  if (a.buffer) made.push(newClip('audio', { ...base, track: soundOnly && track ? track.id : trackFor(soundOnly ? 'audio' : 'sound', start, a.dur) }));
  return made;
}
function insertVideo(a: VideoAsset, start: number, track?: Track, soundOnly = track?.kind === 'audio', look: Partial<ImageClip> = {}) {
  if (soundOnly && !a.buffer) return toast(`${a.name} has no sound.`);
  const made = videoClips(a, start, track, soundOnly, look);
  if (!soundOnly && !S.project.clips.some(isVideo)) { // the first video: recolour text nobody has styled yet
    const ink = newClip('text').color;
    for (const c of S.project.clips) if (c.type === 'text' && c.color === ink && !c.shadow.a && !c.box.a) Object.assign(c, onVideo());
  }
  S.project.clips.push(...made); S.sel = made.map(c => c.id); overwrite(made);
}
// Put a media pool item on the timeline, on a given track if it accepts it.
export function insertAsset(id: string, start: number, trackId?: string, soundOnly?: boolean) {
  const a = S.assets.get(id), lane = S.project.tracks.find(t => t.id === trackId && !t.locked);
  if (!a) return;
  if (a.type === 'video') return insertVideo(a, start, lane, soundOnly);
  const t = lane?.kind === (a.type === 'audio' ? 'audio' : 'visual') ? lane : undefined;
  const c = a.type === 'audio' ? newClip('audio', { asset: id, start, dur: a.dur }) : newClip('image', { ...imageSpot(a), asset: id, start, dur: 2 });
  c.track = t?.id ?? trackFor(c.type, start, c.dur);
  S.project.clips.push(c); S.sel = [c.id]; overwrite([c]);
}
// A smaller picture or video over whatever is on screen at the playhead, under the lyrics. at: where it was dropped; pictures are then as large as fits.
export function addOverlay(id: string, at?: { x: number; y: number }) {
  const a = S.assets.get(id), { tracks, clips } = S.project;
  if (!a) return;
  if (a.type === 'audio') return insertAsset(id, S.time);
  const start = S.time, dur = a.type === 'video' ? a.dur : 3, on = (t: Track) => clips.filter(c => c.track === t.id), meets = (c: Clip) => c.start < start + dur - 1e-3 && c.start + c.dur > start + 1e-3;
  const top = tracks.findIndex(t => on(t).some(c => c.type === 'image' && !c.below && meets(c))), at0 = top < 0 ? tracks.findLastIndex(t => t.kind === 'visual') + 1 : top;
  let t = tracks.slice(0, at0).findLast(t => t.kind === 'visual' && !t.locked && t.name !== 'Lyrics' && !on(t).some(c => meets(c) || c.type === 'text' || c.type === 'image' && c.below));
  if (!t) { t = newTrack('Overlay', 'visual'); tracks.splice(at0, 0, t); }
  const look: Partial<ImageClip> = at && a.type === 'image' ? imageSpot(a, at) : { ...(at ?? { x: 0.5, y: 0.3 }), size: Math.round(frameSize(a, WHOLE, S.project, 'fit') * 0.55) };
  if (a.type === 'video') return insertVideo(a, start, t, false, look);
  const c = newClip('image', { ...look, asset: id, start, dur, track: t.id });
  clips.push(c); S.sel = [c.id]; commit();
}
const sourceOf = (c: AudioClip | ImageClip) => (c.type === 'image' && c.cut ? c.cut.from : c.asset); // the item in the media pool

export const canCut = (c: Clip): c is ImageClip => { if (!isPicture(c)) return false; const a = S.assets.get(sourceOf(c)); return a?.type === 'image' && !a.frames; }; // ponytail: stills only, GIFs and video would need every frame cut
// Swap a clip's picture for its cutout. The original stays, so the points can be changed later.
export async function applyCut(c: ImageClip, cut: Cut, auto: boolean, points: CutPoint[]) {
  const project = S.id!, from = sourceOf(c), src = S.assets.get(from) as ImageAsset, blob = await cutOut(src, cut).convertToBlob();
  const rec: StoredAsset = { project, id: uid(), name: src.name, type: 'image', blob }, a = await decode(rec);
  await db('readwrite', s => s.put(rec, `asset:${a.id}`));
  const now = S.project.clips.find(o => o.id === c.id); // undo replaces the clips
  if (S.id !== project || now?.type !== 'image') return;
  S.assets.set(a.id, a); now.asset = a.id; now.cut = { from, auto, points }; commit();
}
export async function cutAll(clips: ImageClip[]) {
  const project = S.id, list = clips.filter(c => canCut(c) && !c.cut && !isLocked(c)); let bad = 0;
  if (!list.length) return toast(clips.some(c => c.cut) ? 'These pictures are already cut out.' : 'Only still pictures can be cut out.');
  for (const [i, c] of list.entries()) {
    const say = (more = '') => { S.toast = `Cutting out ${i + 1} of ${list.length}…${more}`; clearTimeout(toastTimer); emit(); }; say();
    try { await applyCut(c, await findCut(S.assets.get(c.asset) as ImageAsset, true, [], p => say(p < 1 ? ` Downloading the model ${Math.round(p * 100)}%` : '')), true, []); } catch (e) { console.error(e); bad++; }
    if (S.id !== project) return toast('');
  }
  toast(bad ? `${bad} of ${list.length} pictures could not be cut out. The first use needs an internet connection to download the model.` : `Cut out ${list.length} ${list.length === 1 ? 'picture' : 'pictures'}.`);
}
export function undoCut(clips: ImageClip[]) { for (const c of clips) if (c.cut && !isLocked(c)) { c.asset = c.cut.from; delete c.cut; } commit(); }
export function removeAsset(id: string) {
  S.project.media = S.project.media.filter(m => m !== id);
  S.project.clips = S.project.clips.filter(c => c.type === 'text' || sourceOf(c) !== id); commit();
}

// New images take the lyric lines that have none yet, then follow on at 1.5 s each.
export function placeImages(pics: Asset[]) {
  const have = imageClips();
  const open = lyricClips().filter(l => !have.some(c => c.start < l.start + l.dur - 0.05 && c.start + c.dur > l.start + 0.05));
  let t = Math.max(0, ...have.map(c => c.start + c.dur), ...open.slice(0, pics.length).map(l => l.start + l.dur));
  const track = have[0]?.track ?? trackFor('image', 0, 1e6);
  const made = pics.map((a, i) => {
    const slot = open[i] ?? { start: t, dur: 1.5 };
    if (!open[i]) t += 1.5;
    return newClip('image', { ...imageSpot(a), asset: a.id, start: slot.start, dur: slot.dur, track });
  });
  S.project.clips.push(...made); S.sel = [made[0].id]; commit();
}

export async function replaceImage(c: ImageClip, file: File) {
  try { c.asset = (await addAsset(file, 'image')).id; delete c.cut; commit(); } catch { toast(`Could not read ${file.name}.`); }
}

/* ---------- project files ---------- */

export function download(blob: Blob, name: string) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
export const fileName = () => S.project.name.replace(/[^\p{L}\p{N}\p{M} _-]/gu, '').trim() || 'reel';

const usedAssets = (p: Project) => new Set([...p.media, ...p.clips.flatMap(c => (c.type === 'text' ? [] : c.type === 'image' && c.cut ? [c.asset, c.cut.from] : [c.asset]))]);

// One line of JSON, then the media files end to end. Text encodings would hit the browser's string limit with video.
export async function saveCopy() {
  const used = usedAssets(S.project), files = [...S.assets.values()].filter(a => used.has(a.id));
  const head = JSON.stringify({ project: S.project, assets: files.map(({ id, name, type, blob }) => ({ id, name, type, mime: blob.type, size: blob.size })) });
  download(new Blob([head, '\n', ...files.map(a => a.blob)]), `${fileName()}.reel`);
}
// Fill in settings that did not exist when a project was saved.
const upgrade = (p: Project): Project => ({ ...newProject(), ...p, tracks: p.tracks.map(t => ({ ...newTrack(t.name, t.kind), ...t })), clips: p.clips.map(c => {
  const next = newClip(c.type, c), cut = p.clips.some(o => o.type === 'text' && o.track === c.track && o.in.type === 'none' && Math.abs(o.start - c.start - c.dur) < 1e-3); // cut in two: the words stay on screen
  if (next.type === 'text' && c.type === 'text' && !c.leave && c.out.type === 'none' && !cut) next.out = newClip('text').out; // text used to vanish at its end
  if (next.type === 'image' && next.in.type === 'blur' && next.in.dur === 0.15 && next.mblur === 1) { next.in.type = 'none'; next.mblur = 0; } // pictures used to start out with this blur, without anyone choosing it
  return next;
}) });
// A project saved as a file becomes a new project here.
export async function openProject(file: File) {
  try {
    const cut = new Uint8Array(await file.slice(0, 2 ** 25).arrayBuffer()).indexOf(10); // no line break: a copy from before video, media inside the JSON
    const { project, assets } = JSON.parse(await (cut < 0 ? file : file.slice(0, cut)).text()) as { project: Project; assets: (StoredAsset & { data: string; mime: string; size: number })[] };
    if (!Array.isArray(project?.clips) || !Array.isArray(project.tracks) || !Array.isArray(assets)) throw new Error('not a project');
    let at = cut + 1;
    const recs = await Promise.all(assets.map(async (a): Promise<StoredAsset> => {
      if (cut >= 0) { const blob = file.slice(at, at += a.size, a.mime); if (blob.size !== a.size) throw new Error('file is cut short'); return { id: a.id, name: a.name, type: a.type, blob }; }
      if (!a.data.startsWith('data:')) throw new Error('unexpected media link'); // never fetch remote addresses from a file
      return { id: a.id, name: a.name, type: a.type, blob: await (await fetch(a.data)).blob() };
    }));
    await Promise.all(recs.map(decode)); // throws if a file is damaged
    const next = upgrade(project), id = uid();
    for (const r of recs) await db('readwrite', s => s.put({ ...r, project: id }, `asset:${r.id}`));
    if (!store(id, JSON.stringify(next))) return toast(FULL);
    go(id);
  } catch { toast(`${file.name} is not a reel project, or it is damaged.`); }
}

/* ---------- media files (IndexedDB, as localStorage holds only about 5 MB of text) ---------- */

let opening: Promise<IDBDatabase> | undefined;
const openDb = () => (opening ??= new Promise((ok, no) => {
  const r = indexedDB.open('lyric-reel', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
}));
async function db<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) {
  const tx = (await openDb()).transaction('kv', mode), req = fn(tx.objectStore('kv'));
  return new Promise<T>((ok, no) => { tx.oncomplete = () => ok(req.result); tx.onerror = tx.onabort = () => no(tx.error); });
}

/* ---------- projects (localStorage) ---------- */

const KEY = 'whiskerflow:project:', THUMB = 'whiskerflow:thumb:', FULL = 'The browser storage is full. Delete a project you no longer need, then try again.';
function store(id: string, json: string) { try { localStorage.setItem(KEY + id, `{"saved":${Date.now()},"project":${json}}`); return true; } catch { return false; } }
function stored(id: string): { saved: number; project: Project } | null {
  try { const s = JSON.parse(localStorage.getItem(KEY + id) ?? 'null'); return Array.isArray(s?.project?.clips) && Array.isArray(s.project.tracks) && Array.isArray(s.project.media) ? s : null; } catch { return null; }
}
const projectIds = () => Object.keys(localStorage).filter(k => k.startsWith(KEY)).map(k => k.slice(KEY.length));
export const savedProjects = () => projectIds().flatMap(id => { const s = stored(id); return s ? [{ id, saved: s.saved, name: s.project.name, w: s.project.w, h: s.project.h, dur: contentEnd(s.project), thumb: localStorage.getItem(THUMB + id) }] : []; }).sort((a, b) => b.saved - a.saved);

export function createProject(name: string, w: number, h: number) {
  const id = uid();
  if (store(id, JSON.stringify({ ...newProject(), ...(name.trim() && { name: name.trim() }), w, h }))) go(id); else toast(FULL);
}
export function duplicateProject(id: string) {
  const s = stored(id), copy = uid(), thumb = localStorage.getItem(THUMB + id);
  if (!s) return;
  if (!store(copy, JSON.stringify({ ...s.project, name: `${s.project.name} copy` }))) return toast(FULL);
  try { if (thumb) localStorage.setItem(THUMB + copy, thumb); } catch { /* it just has no picture */ }
  emit();
}
export async function deleteProject(id: string) {
  const s = stored(id);
  localStorage.removeItem(KEY + id); localStorage.removeItem(THUMB + id); emit();
  await dropUnused(id, s ? usedAssets(s.project) : []).catch(console.error);
}
// Delete media that came with a project and that no project uses any more.
async function dropUnused(id: string, also: Iterable<string> = []) {
  const all = projectIds().map(stored), extra = new Set(also);
  if (all.some(s => !s)) return; // a project that cannot be read may still need its media
  const used = new Set(all.flatMap(s => [...usedAssets(s!.project)]));
  for (const k of (await db('readonly', s => s.getAllKeys())).map(String)) {
    const a = k.slice(6);
    if (!k.startsWith('asset:') || used.has(a)) continue;
    const rec: StoredAsset | undefined = await db('readonly', s => s.get(k));
    if (extra.has(a) || rec?.project === id) await db('readwrite', s => s.delete(k));
  }
}

function keepThumb() {
  const { w, h, clips } = S.project, first = clips.filter(c => c.type !== 'audio' && !c.off).sort(byStart)[0];
  try {
    const cv = Object.assign(document.createElement('canvas'), { width: Math.round(w / 4), height: Math.round(h / 4) });
    render(cv.getContext('2d')!, S.project, first ? first.start + first.dur / 2 : 0, S.assets);
    localStorage.setItem(THUMB + S.id, cv.toDataURL('image/jpeg', 0.7));
  } catch (e) { console.warn(e); } // only a picture for the list
}
function leave(save = true) {
  if (S.id && save) { flush(); keepThumb(); }
  clearTimeout(pending); pending = 0; stopAt = null;
  Object.assign(S, { id: null, opening: false, view: { z: 1, x: 0, y: 0 }, assets: new Map(), page: 'edit', tap: null, menu: null, cut: null, crop: null, words: null, pop: null, gap: null });
  reset(newProject());
}

let going = 0;
// Show what the address asks for.
async function route() {
  const id = location.pathname.match(/^\/project\/([\w-]+)\/?$/)?.[1] ?? null, turn = ++going;
  if (id && id === S.id) return;
  leave();
  const s = id ? stored(id) : null;
  if (!id || !s) {
    if (location.pathname !== '/') { history.replaceState(null, '', '/'); toast('That project is not saved in this browser.'); }
    return emit();
  }
  S.opening = true; emit();
  await dropUnused(id).catch(console.error); // removed from the pool last time
  const project = upgrade(s.project), assets: Assets = new Map(); let lost = 0;
  await Promise.all([...usedAssets(project)].map(async a => {
    try { assets.set(a, await decode(await db('readonly', s => s.get(`asset:${a}`)))); } catch (e) { console.error(e); lost++; }
  }));
  if (turn !== going) return;
  Object.assign(S, { id, opening: false, assets }); reset(project); emit();
  if (lost) toast(`${lost} media ${lost === 1 ? 'file' : 'files'} of this project could not be loaded.`);
}
export function go(id: string | null) { history.pushState(null, '', id ? `/project/${id}` : '/'); void route(); }

export async function start() {
  addEventListener('popstate', () => void route());
  addEventListener('pagehide', () => { if (S.id) { flush(); keepThumb(); } });
  addEventListener('storage', e => { // another tab saved or deleted something
    if (!S.id) return emit();
    if (e.key !== KEY + S.id) return;
    if (e.newValue) return toast('This project is also open in another tab. Close one of them, or they will overwrite each other.');
    leave(false); history.replaceState(null, '', '/'); toast('This project was deleted in another tab.');
  });
  try { // the one project from before there was a list
    const old: string | undefined = await db('readonly', s => s.get('project')), id = uid();
    if (old && store(id, old)) {
      for (const a of usedAssets(JSON.parse(old))) { const rec: StoredAsset | undefined = await db('readonly', s => s.get(`asset:${a}`)); if (rec) await db('readwrite', s => s.put({ ...rec, project: id }, `asset:${a}`)); }
      await db('readwrite', s => s.delete('project'));
    }
  } catch (e) { console.error(e); }
  await route();
}

/* ---------- playback ---------- */

let ac: AudioContext | undefined, master: GainNode, sound: ReturnType<typeof scheduleAudio> | undefined, origin = 0, clock0 = 0, raf = 0, audioKey = '';
// At normal speed the audio hardware is the clock. Shuttling (J and L) runs silently off the wall clock.
const now = () => (S.rate === 1 ? ac!.currentTime - (ac!.outputLatency || 0) - origin : origin + (performance.now() - clock0) / 1000 * S.rate);
const audioState = () => JSON.stringify([S.project.clips.filter(c => c.type === 'audio'), S.project.tracks.filter(t => t.kind === 'audio')]);
const stopAudio = () => { sound?.stop(); sound = undefined; };

function startClock(from: number) {
  stopAudio(); audioKey = audioState();
  if (S.rate !== 1) { origin = from; clock0 = performance.now(); return; }
  const when = ac!.currentTime + 0.06;
  origin = when - from;
  sound = scheduleAudio(ac!, master, S.project, S.assets, from, when);
}
function resyncAudio() { if (S.playing && S.rate === 1 && audioKey !== audioState()) startClock(Math.max(0, now())); }
const playSpan = (): [number, number] => (S.loop && S.project.range && !S.tap && !stopAt ? S.project.range : [0, S.tap || stopAt ? contentEnd(S.project) : projectEnd(S.project)]);

let stopAt: [end: number, back: number] | null = null; // playing only one clip: where to stop, and where to return to
export async function play(rate = 1, once = false) {
  if (!once) stopAt = null;
  const [a, b] = playSpan();
  if (b <= a) return toast('Add a song, images or a title first.');
  if (!ac) { ac = new AudioContext(); master = ac.createGain(); master.connect(ac.destination); }
  master.gain.value = S.muted ? 0 : 1;
  cancelAnimationFrame(raf);
  S.playing = true; S.rate = rate; emit();
  await ac.resume();
  if (!S.playing) return;
  if (rate > 0 && (S.time >= b - 0.02 || S.time < a)) setTime(a);
  startClock(S.time);
  const frame = () => {
    if (!S.playing) return;
    const t = now(), end = playSpan()[1];
    if (stopAt && t >= stopAt[0]) { const [, back] = stopAt; pause(); return seek(back); }
    if (S.rate > 0 && t >= end) {
      if (S.tap) return tapEnd();
      if (S.loop) { setTime(playSpan()[0]); startClock(S.time); } else { setTime(end); return pause(); }
    } else if (S.rate < 0 && t <= 0) { setTime(0); return pause(); }
    else if (S.rate < 0 || t >= S.time) setTime(t);
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
}
export function pause() {
  if (!S.playing) return;
  stopAt = null; S.playing = false; S.rate = 1; cancelAnimationFrame(raf); stopAudio();
  setTime(toFrame(S.time)); emit();
}
export const togglePlay = () => (S.playing ? pause() : void play());
export function shuttle(dir: 1 | -1) { // J and L: each press doubles the speed
  if (S.tap) return;
  void play(S.playing && Math.sign(S.rate) === dir ? clamp(S.rate * 2, -8, 8) : dir);
}
export function seek(t: number) { setTime(toFrame(t)); if (S.playing) startClock(S.time); }
export function toggleMute() { S.muted = !S.muted; if (ac) master.gain.value = S.muted ? 0 : 1; emit(); }

/* ---------- tap sync ---------- */

const UNTAPPED = 1e3; // word time that keeps a word hidden until it is tapped
export function tapStart(byWord: boolean) {
  const lines = lyricClips();
  if (!lines.length) return toast('Import or paste lyrics first.');
  pause();
  if (pending) commit();
  const first = Math.max(0, lines.findIndex(c => S.sel.includes(c.id)));
  S.tap = { units: lines.slice(first).flatMap(c => (byWord ? c.words.map((_, i): [string, number] => [c.id, i]) : [[c.id, 0] as [string, number]])), i: 0, byWord };
  S.sel = [];
  setTime(first ? Math.max(0, lines[first].start - 2) : S.project.range?.[0] ?? 0);
  void play();
}
export function tapHit() {
  if (!S.tap) return;
  const { units, i, byWord } = S.tap, t = S.time;
  if (!units[i]) return;
  const [id, word] = units[i], lines = lyricClips(), k = lines.findIndex(c => c.id === id), c = lines[k];
  if (word === 0) {
    const shift = t - c.start, prev = i > 0 ? lines[k - 1] : null;
    lines.slice(k).forEach(l => (l.start += shift)); // later lines keep their order until they get their own tap
    if (prev) {
      prev.dur = clamp(t - prev.start, 0.1, 8);
      if (!byWord) spreadWords(prev.words, prev.dur);
    }
    if (byWord) c.words.forEach(w => (w.t = UNTAPPED));
  }
  if (byWord) { c.words[word].t = t - c.start; c.dur = Math.max(c.dur, t - c.start + 0.6); }
  S.tap.i++;
  if (S.tap.i >= units.length) tapEnd(); else emit();
}
export function tapEnd(keep = true) {
  S.tap = null;
  pause();
  if (!keep) S.project = JSON.parse(hist[at]);
  for (const c of lyricClips()) { // a line left half tapped gets its remaining words spaced out evenly
    const n = c.words.findIndex(w => w.t >= UNTAPPED);
    if (n <= 0) continue;
    c.words.slice(n).forEach((w, i) => (w.t = c.words[n - 1].t + 0.3 * (i + 1)));
    c.dur = Math.max(c.dur, c.words.at(-1)!.t + 0.5);
  }
  commit();
}

/* ---------- deliver ---------- */

export async function saveCover() {
  try {
    const jpg = await exportStill(structuredClone(S.project), new Map(S.assets), S.time);
    download(jpg, `${fileName()} cover.jpg`); toast('Cover saved to your downloads.');
  } catch (e) { console.error(e); toast('The cover could not be saved.'); }
}
export async function startRender(o: RenderSettings, name: string) {
  const job: RenderJob = { id: uid(), name: `${name}.${S.project.bg.none ? 'webm' : 'mp4'}`, progress: 0, status: 'rendering', note: '', abort: new AbortController() };
  S.jobs.unshift(job); pause(); emit();
  const { signal } = job.abort, t0 = performance.now();
  const cancelled = new Promise<never>((_, no) => signal.addEventListener('abort', () => no(signal.reason)));
  try {
    const blob = await Promise.race([cancelled, exportVideo(structuredClone(S.project), new Map(S.assets), o, signal, v => { job.progress = v; emit(); })]);
    download(blob, job.name);
    job.file = new File([blob], job.name, { type: blob.type });
    job.status = 'done'; job.progress = 1; job.note = `${(blob.size / 1e6).toFixed(1)} MB in ${((performance.now() - t0) / 1000).toFixed(1)} s. Saved to your downloads.`;
  } catch (e) {
    job.status = signal.aborted ? 'cancelled' : 'failed';
    if (!signal.aborted) { console.error(e); job.note = !(e instanceof Error) ? String(e) : /dynamically imported/.test(e.message) ? 'The video encoder could not be loaded. Check that the app is still running, reload this page and render again. Your project is saved.' : e.message; }
  }
  emit();
}
