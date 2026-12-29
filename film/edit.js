// The edit. Times are seconds in a take (see takes/NAME.json for what happened when). Signing always plays at its real speed:
// a shot is a straight piece of a take, and where time was taken out between two pieces the second one is marked `cut`.
// say: [line key, part, seconds into the shot]. The captions are the words that are spoken, at the same moment.
const RIGHT = { z: 4 / 3, ax: 1, ay: 0 }, FULL = { z: 1, ax: 1, ay: 0 };
export const SHOTS = [
  { id: 'hook', dur: 2.8 },
  { id: 'open', dur: 7.1, say: [['open', 0, .5], ['open', 1, 4.6]] },
  { id: 'first', dur: 6.1, say: [['first', 0, .4], ['first', 1, 4.3]] },
  { id: 'line', dur: 6.7, say: [['line', 0, .4], ['line', 1, 3.1]] },
  { take: 'main', from: 1.3, to: 14.2, say: [['ask', 0, .3], ['sign', 0, 5.1], ['sign', 1, 7.15], ['sign', 2, 10.05]] },
  { take: 'main', from: 16.5, to: 23.0, cut: 1, say: [['back', 0, 1.3]] },
  { take: 'main', from: 24.2, to: 27.9, cut: 1, say: [['back', 1, .2]] },
  { take: 'friday', from: 51.0, to: 61.3, cam: [[0, FULL], [4.6, FULL], [5.8, RIGHT]], say: [['day', 0, .3], ['day', 1, 2.6], ['friday', 0, 5.9]], note: [[5.5, 'told']] },
  { take: 'friday', from: 64.4, to: 72.4, cut: 1, cam: [[0, RIGHT]], say: [['wednesday', 0, 1.5], ['wednesday', 1, 5.1]], note: [[0, 'told'], [1.4, 'read']] },
  { id: 'replay', dur: 9.8, say: [['wednesday', 2, .3], ['which', 0, 3.1], ['which', 1, 6.2]] },
  { take: 'friday', from: 72.4, to: 75.7, cam: [[0, RIGHT]], say: [['no', 0, .3]], note: [[0, 'told'], [0, 'read'], [.9, 'no']] },
  { take: 'friday', from: 80.8, to: 85.4, cut: 1, cam: [[0, RIGHT]], say: [['again', 0, .5]], note: [[0, 'told2']] },
  { take: 'friday', from: 88.7, to: 98.1, cut: 1, cam: [[0, RIGHT]], say: [['right', 0, 1.0]], note: [[0, 'told2'], [.5, 'read2'], [7.4, 'yes']] },
  { take: 'friday', from: 101.5, to: 104.25, cut: 1, cam: [[0, RIGHT], [.9, FULL]], say: [['right', 1, .3]] },
  { take: 'contact', from: 8.4, to: 13.0, cut: 1, say: [['choice', 0, .3]] },
  { take: 'contact', from: 16.7, to: 19.7, cut: 1, say: [['choice', 1, .1]] },
  { take: 'contact', from: 20.9, to: 23.4, cut: 1 },
  { take: 'error', from: 1.1, to: 4.9, say: [['error', 0, 1.1]] },
  { take: 'error', from: 41.7, to: 45.3, cut: 1 },
  { id: 'phone', dur: 4.4, say: [['phone', 0, .5]] },
  { take: 'library', from: .2, to: 6.9, hold: 1.6, cam: [[0, { z: 1.3, ax: 0, ay: 0 }], [6.0, { z: 1.3, ax: 0, ay: 0 }], [7.2, { z: 1, ax: 0, ay: 0 }]], say: [['old', 0, .3], ['old', 1, 4.1]] },
  { take: 'library', from: 28.8, to: 32.4, cut: 1 },
  { id: 'how', dur: 11.0, say: [['how', 0, .5], ['how', 1, 3.2], ['how', 2, 5.95]] },
  { id: 'honest', dur: 10.4, say: [['honest', 0, .5], ['honest', 1, 3.3], ['honest', 2, 6.3]] },
  { id: 'end', dur: 6.4, say: [['end', 0, .6], ['end', 1, 3.6]] },
];
let t = 0;
for (const s of SHOTS) { s.start = t; s.dur ??= s.to - s.from + (s.hold || 0); s.dur = Math.round(s.dur * 30) / 30; t += s.dur; }
export const TOTAL = t;
const guess = (parts) => { let s = 0; const at = []; for (const p of parts) { at.push(s); s += .4 + p.length * .058; } return { s, at }; }; // before the voice is made
export const cues = (lines, times) => SHOTS.flatMap((s) => (s.say || []).map(([key, part, at]) => {
  const line = lines.find((l) => l[0] === key), v = times[key] || guess(line[1]), from = v.at[part], to = v.at[part + 1] ?? v.s;
  return { key, part, text: line[1][part], start: +(s.start + at).toFixed(3), voice: +(to - from).toFixed(3), from, to, shot: s };
}));
/** How long a caption stays: past its voice, but never into the next one, and never past the picture it belongs to by much. */
export function hold(list) {
  list.forEach((c, i) => { const next = list[i + 1]?.start ?? TOTAL; c.end = Math.min(next, c.shot.id ? c.shot.start + c.shot.dur : TOTAL, c.start + Math.max(c.voice + .7, 1.4 + c.text.length * .045)); });
  return list;
}
