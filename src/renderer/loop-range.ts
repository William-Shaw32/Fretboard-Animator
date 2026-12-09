import type { Passage } from "./score.js";
import { snapTick } from "./timeline.js";

/**
 * A stretch of the song that playback repeats, like a DAW's loop or cycle range. It's kept in ticks, so it stays
 * on the same bars and beats when the tempo changes. Turning the loop off keeps the range for next time.
 */
export interface LoopRange {
  startTick: number;
  endTick: number;
  enabled: boolean;
}

// The loop the player set for each animation this session. Like the metronome options, it's a practice preference:
// nothing is saved, and every session starts without one. Keyed by the animation's identity, which tempo and
// section edits keep.
const sessionLoops = new Map<string, LoopRange>();

export function loadLoop(key: string): LoopRange | undefined {
  const loop = sessionLoops.get(key);
  return loop && { ...loop };
}

export function saveLoop(key: string, loop: LoopRange | undefined): void {
  if (loop) sessionLoops.set(key, { ...loop });
  else sessionLoops.delete(key);
}

/** The bar, or beat with `byBeat`, that contains a tick: its start and end. */
export function gridUnitAt(passage: Passage, tick: number, byBeat = false): [number, number] {
  const { timing, ticksPerBeat } = passage;
  const clamped = Math.max(0, Math.min(timing.totalTicks - 1e-6, tick));
  const bar = timing.bars[timing.barIndexAtTick(clamped)];
  if (!byBeat) return [bar.startTick, bar.endTick];
  const start = bar.startTick + Math.floor((clamped - bar.startTick) / ticksPerBeat + 1e-9) * ticksPerBeat;
  return [start, Math.min(bar.endTick, start + ticksPerBeat)];
}

/**
 * The range a drag on the loop band marks, from where it started to where the pointer is, each end on the nearest
 * barline (beat with `byBeat`). A drag shorter than one bar or beat loops the one it's in, so a loop is never empty.
 */
export function loopFromDrag(passage: Passage, fromSeconds: number, toSeconds: number, byBeat = false): [number, number] {
  const { timing } = passage;
  const a = snapTick(passage, fromSeconds, byBeat) ?? 0;
  const b = snapTick(passage, toSeconds, byBeat) ?? timing.totalTicks;
  if (a !== b) return [Math.min(a, b), Math.max(a, b)];
  // Both ends snapped to one line: take the bar or beat the pointer is over, on the side it moved toward.
  const pointer = timing.tickAtSeconds(Math.max(0, Math.min(passage.duration, toSeconds)));
  const probe = toSeconds >= fromSeconds ? Math.max(pointer, a) : Math.min(pointer, a - 1e-6);
  return gridUnitAt(passage, Math.min(timing.totalTicks - 1e-6, probe), byBeat);
}

/**
 * The range after dragging one edge to a pointer, snapped, and kept at least one bar (beat with `byBeat`) long
 * so the edges can't cross.
 */
export function resizeLoop(
  passage: Passage, range: readonly [number, number], edge: "start" | "end", seconds: number, byBeat = false,
): [number, number] {
  const { timing } = passage;
  const [start, end] = range;
  if (edge === "start") {
    const [lastStart] = gridUnitAt(passage, end - 1e-6, byBeat);
    return [snapTick(passage, seconds, byBeat, 0, lastStart) ?? start, end];
  }
  const [, firstEnd] = gridUnitAt(passage, start, byBeat);
  return [start, snapTick(passage, seconds, byBeat, firstEnd, timing.totalTicks) ?? end];
}

/**
 * The range moved so its start is on the grid line nearest `startSeconds`, keeping its length in elapsed bars or
 * beats where it can, and staying inside the song.
 */
export function moveLoop(passage: Passage, range: readonly [number, number], startSeconds: number, byBeat = false): [number, number] {
  const { timing } = passage;
  const [start, end] = range;
  const length = end - start;
  const latest = snapTick(passage, timing.secondsAtTick(timing.totalTicks - length), byBeat, 0, timing.totalTicks - length) ?? 0;
  const next = Math.min(latest, snapTick(passage, startSeconds, byBeat) ?? start);
  const nextEnd = Math.min(timing.totalTicks, next + length);
  // A move across a change of meter can leave the end mid-bar; settle it on the nearest line after the start.
  const [, firstEnd] = gridUnitAt(passage, next, byBeat);
  const snappedEnd = snapTick(passage, timing.secondsAtTick(nextEnd), byBeat, firstEnd, timing.totalTicks) ?? nextEnd;
  return [next, snappedEnd];
}

/** The ticks a loop of sections `first` through `last` covers. */
export function sectionsRange(passage: Passage, first: number, last: number): [number, number] {
  const { sections, timing } = passage;
  const from = Math.max(0, Math.min(first, last));
  const to = Math.min(sections.length - 1, Math.max(first, last));
  return [sections[from].startTick, sections[to + 1]?.startTick ?? timing.totalTicks];
}

/** "Bars 5–8", "Bar 5", or with beats, "Bar 5 beats 2–3" or "Bar 5 beat 3 to bar 6 beat 2", for a loop's range. */
export function describeLoop(passage: Passage, startTick: number, endTick: number): string {
  const { timing, ticksPerBeat } = passage;
  const at = (tick: number): { bar: number; beat: number } => {
    const index = timing.barIndexAtTick(tick);
    return { bar: index + 1, beat: 1 + Math.round((tick - timing.bars[index].startTick) / ticksPerBeat * 1000) / 1000 };
  };
  const first = at(startTick);
  // The loop ends where its last beat ends: name the bar and beat it ends in.
  const lastIndex = timing.barIndexAtTick(Math.max(startTick, endTick - 1e-6));
  const lastBar = timing.bars[lastIndex];
  const endsOnBarline = Math.abs(endTick - lastBar.endTick) < 1e-6;
  if (first.beat === 1 && endsOnBarline) {
    return first.bar === lastIndex + 1 ? `Bar ${first.bar}` : `Bars ${first.bar}–${lastIndex + 1}`;
  }
  const lastBeat = Math.ceil((endTick - lastBar.startTick) / ticksPerBeat - 1e-6);
  if (first.bar === lastIndex + 1) {
    return first.beat === lastBeat ? `Bar ${first.bar} beat ${first.beat}` : `Bar ${first.bar} beats ${first.beat}–${lastBeat}`;
  }
  return `Bar ${first.bar} beat ${first.beat} to bar ${lastIndex + 1} beat ${lastBeat}`;
}
