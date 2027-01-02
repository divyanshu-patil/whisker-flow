import assert from 'node:assert/strict';
import { asShown, cutWords, keptLetters, limitLyrics, parseLyrics, newClip, splitClip, trimClip, setClipText, clipText, layoutWords, tokenize, carve, findBeats, setKey, removeKey, valueAt, frameSize, isCovered, sourceTime, span, reach, rate, stack, leaving, recrop, dragCrop, resizeBox, swing, motionPose, toOwn, lyricSlots, projectEnd, splitWords } from './engine.ts';
import { partners, trace } from './morph.ts';
import { formatTimecode, parseTimecode } from './timecode.ts';
import type { Clip, Project } from './types.ts';

// plain LRC: end of a line is the start of the next, offset tag, repeated stamps, blank line as an end marker
let l = parseLyrics('[ti:x]\n[offset:500]\n[00:01.50][00:10.50]hello there\n[00:03.50]\n[00:12.50]bye');
assert.deepEqual(l.map(x => [x.start, x.dur, x.words.map(w => w.w).join(' ')]), [[1, 2, 'hello there'], [10, 2, 'hello there'], [12, 3, 'bye']]);
// word-timed LRC, including the [mm:ss:xx] variant
l = parseLyrics('[00:01:00]<00:01.00>angel <00:01.60>baby\n[00:03.00]x');
assert.deepEqual(l[0].words.map(w => [w.w, +w.t.toFixed(2)]), [['angel', 0], ['baby', 0.6]]);
// srt with CRLF, commas, tags and two rows
l = parseLyrics('1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>that makes</i>\r\nme go\r\n\r\n2\r\n00:01:00,000 --> 00:01:01,000\r\nhazy');
assert.equal(l.length, 2); assert.equal(l[0].dur, 1.5); assert.equal(l[0].words[1].br, true); assert.equal(l[1].start, 60);
// txt fills the song and drops section headers
l = parseLyrics('[Chorus]\none two\n\nthree', 10);
assert.equal(l.length, 2); assert.ok(Math.abs(l[1].start + l[1].dur - 10) < 1e-9);

// splitting lyrics divides the words; splitting audio keeps it continuous
const words = () => ['a', 'b', 'c', 'd'].map((w, i) => ({ w, t: i * 0.5 }));
const text = newClip('text', { start: 1, dur: 2, words: words() }), rest = splitClip(text, 2.2)!;
assert.deepEqual([clipText(text), clipText(rest), rest.words[0].t], ['a b c', 'd', 0]);
assert.ok(Math.abs(text.dur + rest.dur - 2) < 1e-9);
const song = newClip('audio', { start: 1, dur: 10, offset: 3 }), song2 = splitClip(song, 5)!;
assert.deepEqual([song.dur, song2.start, song2.offset, song2.dur], [4, 5, 7, 6]);
assert.equal(splitClip(song, 99), null);

// trimming stops at the ends of the audio file and never hides words
let c: Clip = trimClip(newClip('audio', { start: 5, dur: 5, offset: 1 }), 'l', 0); assert.deepEqual([c.start, c.offset, c.dur], [4, 0, 6]);
c = trimClip(newClip('audio', { start: 0, dur: 5, offset: 1 }), 'r', 99, 8); assert.equal(c.dur, 7);
const short = newClip('text', { dur: 2, words: words() }); trimClip(short, 'r', 1); assert.ok(short.words.at(-1)!.t <= 0.9 + 1e-9);

// editing a typo keeps word timing
const typo = newClip('text', { dur: 2, words: words() }); setClipText(typo, 'a b X d'); assert.equal(typo.words[2].t, 1);

// overwrite: a clip dropped in the middle leaves both ends, other tracks are untouched
const bed = newClip('audio', { track: 'A', start: 0, dur: 10 }), other = newClip('audio', { track: 'B', start: 0, dur: 10 }), drop = newClip('audio', { track: 'A', start: 4, dur: 2 });
assert.deepEqual(carve([bed, other, drop], [drop]).map(k => [k.track, k.start, k.dur, k.offset]), [['A', 0, 4, 0], ['A', 6, 4, 6], ['B', 0, 10, 0], ['A', 4, 2, 0]]);
assert.equal(carve([newClip('image', { track: 'A', start: 4.5, dur: 1 }), drop], [drop]).length, 1);

// keyframes interpolate, hold at the ends, survive a split, and leave their value when removed
const img = newClip('image', { start: 10, dur: 4 }); setKey(img, 'x', 0, 0); setKey(img, 'x', 2, 1);
assert.deepEqual([valueAt(img, 'x', -1), valueAt(img, 'x', 1), valueAt(img, 'x', 3)], [0, 0.5, 1]);
const img2 = splitClip(img, 11)!; assert.equal(valueAt(img2, 'x', 0), 0.5);
removeKey(img, 'x', 0); removeKey(img, 'x', 2); assert.deepEqual([img.x, img.keys], [1, {}]);

// a clip at double speed uses twice as much source, whichever way it is cut
const fast = newClip('audio', { start: 0, dur: 4, offset: 1, speed: 2 }), fast2 = splitClip(fast, 1)!;
assert.deepEqual([fast2.offset, fast2.dur], [3, 3]); trimClip(fast2, 'r', 99, 10); assert.equal(fast2.dur, 3.5);
trimClip(fast2, 'l', -5); assert.deepEqual([fast2.offset, fast2.start], [1, 0]);

// video: stops at both ends of its file, and picture and sound cut together stay a pair with a new link
const pic = newClip('image', { track: 'V', start: 5, dur: 5, offset: 1, link: 'a' }), snd = newClip('audio', { track: 'A', start: 5, dur: 5, offset: 1, link: 'a' });
const [pic2, snd2] = [splitClip(pic, 7)!, splitClip(snd, 7)!]; assert.ok(pic2.link === snd2.link && pic2.link !== pic.link && pic.link === snd.link);
trimClip(pic, 'l', 0, 8); assert.deepEqual([pic.start, pic.offset], [4, 0]); trimClip(pic2, 'r', 99, 8); assert.equal(pic2.dur, 5);
// every output frame of a 30 fps clip maps to its own source frame, even when the times do not add up exactly
const v = newClip('image', { start: 0.7, dur: 9 }); for (let i = 0; i < 270; i++) {
  assert.equal(Math.floor(sourceTime(v, 0.7 + i / 30, 30) * 30), i);
  for (const rate of [24, 25, 30, 60, 120]) { const at = sourceTime(v, 0.7 + i / 30, 30) * rate; assert.ok(Math.abs(at - Math.round(at)) > 0.03, `${rate} fps source, frame ${i}`); } // clear of every frame change
}
const none = { l: 0, t: 0, r: 0, b: 0 }, reel = { w: 1080, h: 1920 };
assert.deepEqual([frameSize({ w: 1080, h: 1920 }, none, reel, 'fill'), frameSize({ w: 1920, h: 1080 }, none, reel, 'fill'), frameSize({ w: 1920, h: 1080 }, none, reel, 'fit')], [1920, 3414, 1080]);
// the default lyric spot is clear of Instagram's caption, the old one was not
assert.deepEqual([0.505, 0.7].map(y => isCovered({ x: 540, y: y * 1920, w: 920, h: 180, r: 0 }, 1080, 1920)), [false, true]);

// speed ramps: span and reach undo each other, and cutting a ramp loses no source
const ramp = newClip('image', { start: 0, dur: 4, offset: 1, keys: { speed: [{ t: 0, v: 3 }, { t: 2, v: 0.5 }, { t: 4, v: 3 }] } });
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 2e-3, `${a} is not ${b}`);
near(span(ramp, 4), 7); near(reach(ramp, span(ramp, 1.3)), 1.3); near(rate(ramp, 2), 0.5);
const ramp2 = splitClip(ramp, 1.5)!; near(ramp2.offset + span(ramp2, ramp2.dur), 8); near(rate(ramp2, 0.5), 0.5);
trimClip(ramp2, 'r', 99, 9); near(ramp2.offset + span(ramp2, ramp2.dur), 9); // stops where the file does
// keyframe curves
const held = newClip('image', { keys: { x: [{ t: 0, v: 0, e: 'hold' }, { t: 1, v: 1, e: 'linear' }, { t: 2, v: 2 }] } });
assert.deepEqual([valueAt(held, 'x', 0.9), valueAt(held, 'x', 1.25)], [0, 1.25]);
// a transition keeps the clip before it on screen while it runs, and only where the two touch
const A = newClip('image', { track: 'V', start: 0, dur: 2 }), B = newClip('image', { track: 'V', start: 2, dur: 2, trans: { type: 'dissolve', dur: 0.5 } }), C = newClip('image', { track: 'V', start: 5, dur: 1, trans: { type: 'push', dur: 0.5 } });
const reelOf = { tracks: [{ id: 'V', kind: 'visual' }], clips: [A, B, C] } as unknown as Project, on = (t: number) => stack(reelOf, t).map(c => [A, B, C].indexOf(c as typeof A)).join();
assert.deepEqual([on(1.9), on(2.2), on(2.6), on(5.1)], ['0', '0,1', '1', '2']); assert.equal(leaving(reelOf).size, 1);
const lyric = newClip('text', { track: 'V', start: 0, dur: 5 }), clear = { tracks: reelOf.tracks, clips: [A, lyric, B], bg: { none: true } } as unknown as Project;
assert.deepEqual(stack(clear, 2.2), [lyric]); assert.equal(leaving(clear).size, 0); // a transparent project shows only its text
assert.equal(splitClip(B, 3)!.trans.type, 'none'); // cutting a clip does not repeat its transition

// cropping: what stays visible stays put, whatever the rotation or flip
const photo = { w: 1600, h: 900 }, cr = newClip('image', { x: 0.4, y: 0.6, size: 800, rot: 30, flip: true, crop: { l: 10, r: 0, t: 0, b: 20 } });
const spot = (k: typeof cr, sx: number, sy: number) => { // where a point of the photo (0 to 1) lands on a 1080 x 1920 frame
  const w = 1600 * (100 - k.crop.l - k.crop.r) / 100, h = 900 * (100 - k.crop.t - k.crop.b) / 100, s = k.size / Math.max(w, h), dx = (sx * 1600 - k.crop.l * 16 - w / 2) * s * (k.flip ? -1 : 1), dy = (sy * 900 - k.crop.t * 9 - h / 2) * s, a = k.rot * Math.PI / 180;
  return [k.x * 1080 + dx * Math.cos(a) - dy * Math.sin(a), k.y * 1920 + dx * Math.sin(a) + dy * Math.cos(a)];
};
const was = [spot(cr, 0.5, 0.5), spot(cr, 0.3, 0.2)]; recrop(cr, photo, { w: 1080, h: 1920 }, { l: 25, r: 40, t: 5, b: 30 }, 0);
[spot(cr, 0.5, 0.5), spot(cr, 0.3, 0.2)].forEach((q, i) => q.forEach((n, j) => near(n, was[i][j])));
assert.deepEqual(dragCrop(none, 'se', -30, -20), { l: 0, r: 30, t: 0, b: 20 });
assert.deepEqual(dragCrop({ l: 20, r: 20, t: 0, b: 0 }, 'move', 50, 9), { l: 40, r: 0, t: 0, b: 0 }); // stops at the edge
for (const h of ['', 'n', 'e', 's', 'w', 'nw', 'ne', 'sw', 'se']) for (const d of [-70, -5, 5, 70]) { const q = dragCrop({ l: 20, r: 30, t: 10, b: 15 }, h, d, d / 2, 0.75), w = 100 - q.l - q.r, hh = 100 - q.t - q.b; near(w / hh, 0.75); assert.ok(Math.min(q.l, q.r, q.t, q.b) > -1e-9 && w > 0, `${h} ${d}`); }

// resizing: the opposite side stays put unless it grows around its middle, and edges jump to lines
const rb = { x: 100, y: 100, w: 80, h: 40, r: 0 }, rz = (h: string, dx: number, dy: number, o: object = {}, b = rb) => { const q = resizeBox(b, h, dx, dy, { keep: false, middle: false, min: 0.1, near: 5, ...o }); return [q.x, q.y, q.kx, q.ky].map(v => +v.toFixed(4)); };
assert.deepEqual(rz('se', 80, 40, { keep: true }), [140, 120, 2, 2]); assert.deepEqual(rz('nw', 40, 20, { keep: true }), [120, 110, 0.5, 0.5]);
assert.deepEqual(rz('se', 40, 40, { keep: true, middle: true }), [100, 100, 2.2, 2.2]); assert.deepEqual(rz('se', 40, 0), [120, 100, 1.5, 1]); assert.deepEqual(rz('e', 40, 99), [120, 100, 1.5, 1]);
assert.deepEqual(rz('e', 0, 40, {}, { ...rb, r: 90 }), [100, 120, 1.5, 1]); // along its own side when turned
assert.deepEqual(rz('e', 57, 0, { lines: [[200], []] }), [130, 100, 1.75, 1]); assert.deepEqual(rz('e', 50, 0, { lines: [[200], []] }), [125, 100, 1.625, 1]);
assert.deepEqual(rz('se', 58, 29, { keep: true, lines: [[200], [300]] }), [130, 115, 1.75, 1.75]); assert.deepEqual(rz('e', -500, 0), [64, 100, 0.1, 1]);

// animations: settled at the end, and a preset turned into a custom one starts from the same place
for (const type of ['maskUp', 'slam', 'skew', 'glitch'] as const) { assert.deepEqual(motionPose({ type, dur: 1 }, 1, 1), {}); const a = motionPose({ type, dur: 1 }, 0, 1), b = motionPose(toOwn({ type, dur: 1 }, 1), 0, 1); for (const k of ['x', 'h', 's', 'a'] as const) near(b[k] ?? 0, a[k] ?? (k === 's' || k === 'a' ? 1 : 0)); }
assert.deepEqual([newClip('image').in.type, newClip('image').mblur], ['none', 0]); // a picture is left alone until someone picks an effect
assert.equal(newClip('image', { effects: { glow: 40 } } as object).effects.vhs, 0); // clips from before an effect existed

// beats: a decaying thump every half second
assert.deepEqual(findBeats(Array.from({ length: 300 }, (_, i) => Math.exp(-(i % 50) / 12))), [0, 0.5, 1, 1.5, 2, 2.5]);

// layout: centred, wraps, obeys manual breaks
const o = { space: 10, lineH: 20, maxW: 100, align: 'center' as const };
assert.deepEqual(layoutWords(tokenize('a b'), [40, 40], 2, o).pos.map(p => p.x), [-25, 25]);
assert.equal(layoutWords(tokenize('a b c'), [40, 40, 40], 3, o).h, 40);
assert.equal(layoutWords(tokenize('a\nb'), [10, 10], 2, o).h, 40);
assert.equal(layoutWords([{ w: 'a', t: 0, br: true }, { w: 'b', t: 0, size: 3 }], [10, 30], 2, o).h, 80); // a line is as tall as its largest word
assert.equal(formatTimecode(65.5, 30), '00:01:05:15');
assert.deepEqual([parseTimecode('512', 30), parseTimecode('00:01:05:15', 30), parseTimecode('x', 30)], [5.4, 65.5, 0]);

assert.deepEqual(lyricSlots([{ start: 1, dur: 1 }, { start: 5, dur: 2 }], 2), [{ i: 0, start: 1, dur: 4 }, { i: 1, start: 5, dur: 2 }]); // pauses are filled
// words made separate become texts of their own, in time with the song
const line = newClip('text', { start: 10, dur: 4, words: [{ w: 'a', t: 0.2 }, { w: 'b', t: 1 }, { w: 'c', t: 2 }, { w: 'd', t: 3 }] });
assert.deepEqual(splitWords(line, [1]).map(c => [c.start, c.dur, c.words.map(w => [w.w, w.t])]), [[10, 1, [['a', 0.2]]], [11, 1, [['b', 0]]], [12, 2, [['c', 0], ['d', 1]]]]);
assert.deepEqual(splitWords({ ...line, words: line.words.map(w => ({ ...w, t: 0 })) }, [0, 1]).map(c => [c.start, c.dur]), [[10, 2], [12, 2]]); // no times
assert.equal(new Set(splitWords(line, [1, 2]).map(c => c.id)).size, 3); assert.equal(splitWords(line, [0, 1, 2, 3]).length, 1);
// a limit on characters: parts are about equal, keep the song's times, and go back together when it is raised
const cutAt = (s: string, n: number) => cutWords(tokenize(s), n).join();
assert.deepEqual([cutAt('I love you so much', 0), cutAt('I love you so much', 15), cutAt('I love you so much', 10), cutAt('a extraordinary b', 5), cutAt('मैं तुम से', 4)], ['0', '0,3', '0,3', '0,1,2', '0,2']);
const song3 = [newClip('text', { lyric: true, start: 10, dur: 5, words: tokenize('one two three four five').map((w, i) => ({ ...w, t: i })) }), newClip('text', { start: 0, words: tokenize('a title that is never split') })];
const texts = (l: Clip[]) => l.map(c => [clipText(c as typeof line), c.start, c.dur]), cut9 = limitLyrics(song3, 9), cut5 = limitLyrics(cut9, 5);
assert.deepEqual(texts(cut9), [['one two', 10, 2], ['three', 12, 1], ['four five', 13, 2], ['a title that is never split', 0, 2]]);
assert.equal(cut5.length, 6); assert.deepEqual(texts(limitLyrics(cut5, 0)), texts(song3)); assert.deepEqual((limitLyrics(cut5, 0)[0] as typeof line).words.map(w => w.t), [0, 1, 2, 3, 4]);
assert.ok(limitLyrics(cut9, 9).every((c, i) => c === cut9[i])); // nothing to do leaves every clip alone
(cut9[1] as typeof line).color = '#123456'; assert.equal(limitLyrics(cut9, 0).length, 4); // styled on its own: not swallowed
// letters kept from one text to the next: whole words first, then the nearest of the same letter, none used twice
const row = (s: string) => s.split(' ').flatMap((w, i) => [...w].map((s, j) => ({ i, s, x: i * 100 + j * 10, y: 0 })));
const kept2 = (a: string, b: string) => { const A = row(a), B = row(b), m = keptLetters(A, B); assert.equal(new Set(m.values()).size, m.size); return [...m].sort(([p], [q]) => p - q).map(([j, i]) => `${B[j].s}${A[i].i}>${B[j].i}`).join(' '); };
assert.equal(kept2('hey', 'been'), 'e0>0'); assert.equal(kept2('ab', 'cd'), ''); assert.equal(kept2('eel the', 'the'), 't1>0 h1>0 e1>0');
const t1 = newClip('text', { id: 'k1', track: 'V', start: 0, dur: 2, words: tokenize('old'), leave: { type: 'pop', dur: 0.2 } }), t2 = newClip('text', { id: 'k2', track: 'V', start: 2, dur: 2, words: tokenize('new'), trans: { type: 'letters', dur: 0.5 } }), far = { ...t2, start: 2.5 };
const two2 = (b: typeof t2) => ({ tracks: reelOf.tracks, clips: [t1, b] }) as unknown as Project;
assert.deepEqual([asShown(two2(t2), t2).reveal, asShown(two2(t2), t1).leave.type, asShown(two2(far), far).reveal, asShown(two2(far), t1).leave.type], ['all', 'none', 'word', 'pop']); // only between texts that touch
// morphing: a ring has an outline and a hole that runs the other way, and every letter on both sides gets a partner, in order
const ring = Array.from({ length: 400 }, (_, i) => { const r = Math.hypot(i % 20 - 9.5, Math.floor(i / 20) - 9.5); return r < 8 && r > 3 ? 255 : 0; }), loops = trace(ring, 20, 20);
assert.equal(loops.length, 2); assert.ok(loops[0].area > 150 && loops[1].area < -15 && loops[1].area > -45);
const mates = (a: string, b: string) => partners(row(a), row(b), 400).map(([i, j]) => row(a)[i].s + row(b)[j].s).join(' ');
assert.equal(mates('cat', 'cut'), 'cc au tt'); assert.equal(mates('a', 'xyz'), 'ax ay az'); assert.equal(mates('xyz', 'a'), 'xa ya za'); assert.equal(mates('', 'abc'), '');
const sway = (s: number) => swing(s, 0.4, 0.6); // the spring: bends, lands, swings back less far, and is still at the end
assert.ok(sway(0) === 0 && sway(0.2) === 1 && Math.abs(sway(0.3999) - sway(0.4001)) < 0.01 && sway(0.5) < -0.3 && sway(0.5) > -1 && Math.abs(sway(0.9999)) < 1e-3 && sway(1) === 0);
// pictures fitted to lyric lines: repeated when too few, shared when too many, always up to the last line's end
const two = [{ start: 1, dur: 2 }, { start: 3, dur: 4 }];
assert.deepEqual(lyricSlots(two, 1), [{ i: 0, start: 1, dur: 2 }, { i: 0, start: 3, dur: 4 }]);
assert.deepEqual(lyricSlots(two, 3), [{ i: 0, start: 1, dur: 2 }, { i: 1, start: 3, dur: 2 }, { i: 2, start: 5, dur: 2 }]);
assert.deepEqual([projectEnd({ clips: [{ start: 1, dur: 2 }] } as unknown as Project), projectEnd({ end: 2, clips: [{ start: 1, dur: 2 }] } as unknown as Project)], [3, 2]);
console.log('ok');
