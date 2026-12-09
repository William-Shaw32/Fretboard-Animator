import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { loopedPosition, loopWrapTimes } from "../dist/renderer/audio.js";
import {
  describeLoop, gridUnitAt, loadLoop, loopFromDrag, moveLoop, resizeLoop, saveLoop, sectionsRange,
} from "../dist/renderer/loop-range.js";
import { readPassageJson } from "../dist/renderer/score.js";

const spec = readFileSync(new URL("../docs/json-specification/json-specification-v1.md", import.meta.url), "utf8");
// 120 BPM in 4/4, three ticks per beat: each bar is 12 ticks and two seconds, and the song is two bars.
const example = readPassageJson(spec.match(/```json\r?\n([\s\S]*?)\r?\n```/)[1]);
// Twelve bars of 4/4, 12 ticks each.
const bundled = readPassageJson(readFileSync(new URL("./fixtures/t-bone-shuffle-v1.json", import.meta.url), "utf8"));
/** Seconds into the bundled song after this many bars. */
const bars = count => bundled.timing.secondsAtTick(count * 12);

test("playback wraps at the loop's end, and plays into it from before its start", () => {
  const loop = { start: 2, end: 4 };
  assert.equal(loopedPosition(2.5, 1, loop), 3.5);
  assert.equal(loopedPosition(2.5, 1.5, loop), 2);
  assert.equal(loopedPosition(2.5, 3.75, loop), 2.25);
  // A lead-in from bar 1 reaches the loop, then repeats it.
  assert.equal(loopedPosition(0, 3, loop), 3);
  assert.equal(loopedPosition(0, 5, loop), 3);
  // Without a loop, or from past its end, playback runs on.
  assert.equal(loopedPosition(1, 5), 6);
  assert.equal(loopedPosition(4, 1, loop), 5);
});

test("each pass's jump back is timed on the context clock", () => {
  const loop = { start: 2, end: 4 };
  // Started at context time 10 from 3 seconds in: the first jump comes a second later, then every two seconds.
  assert.deepEqual(loopWrapTimes(10, 3, loop, 10, 16), [11, 13, 15]);
  // Scheduling picks up where it left off, without repeating a jump.
  assert.deepEqual(loopWrapTimes(10, 3, loop, 15.5, 20), [17, 19]);
  assert.deepEqual(loopWrapTimes(10, 0, loop, 10, 15), [14]);
});

test("a drag on the loop band snaps to barlines, or beats with Shift", () => {
  assert.deepEqual(loopFromDrag(bundled, bars(1.2), bars(5.8)), [12, 72]);
  // Dragging right to left marks the same range.
  assert.deepEqual(loopFromDrag(bundled, bars(5.8), bars(1.2)), [12, 72]);
  assert.deepEqual(loopFromDrag(example, 0.4, 1.6, true), [3, 9]);
  // Too short to reach another line, a drag loops the bar or beat it's in.
  assert.deepEqual(loopFromDrag(example, 0.5, 0.7), [0, 12]);
  assert.deepEqual(loopFromDrag(example, 2.6, 2.7, true), [15, 18]);
  assert.deepEqual(gridUnitAt(example, 13), [12, 24]);
  assert.deepEqual(gridUnitAt(example, 24), [12, 24]);
});

test("resizing keeps at least one bar or beat, and moving keeps the length inside the song", () => {
  assert.deepEqual(resizeLoop(bundled, [12, 48], "end", bars(6.9)), [12, 84]);
  // An edge can't cross the other: the loop keeps its last bar.
  assert.deepEqual(resizeLoop(bundled, [12, 48], "start", bars(10)), [36, 48]);
  assert.deepEqual(resizeLoop(bundled, [12, 48], "end", 0), [12, 24]);
  assert.deepEqual(resizeLoop(example, [0, 12], "end", 0.2, true), [0, 3]);
  assert.deepEqual(moveLoop(bundled, [12, 36], bars(4.1)), [48, 72]);
  // Dragged past the end, it stops at the last bars.
  assert.deepEqual(moveLoop(bundled, [12, 36], 100), [120, 144]);
  assert.deepEqual(moveLoop(bundled, [12, 36], -3), [0, 24]);
});

test("a loop is named by its bars, or bars and beats", () => {
  assert.equal(describeLoop(bundled, 12, 48), "Bars 2–4");
  assert.equal(describeLoop(bundled, 12, 24), "Bar 2");
  assert.equal(describeLoop(example, 6, 15), "Bar 1 beat 3 to bar 2 beat 1");
  assert.equal(describeLoop(example, 3, 6), "Bar 1 beat 2");
  assert.equal(describeLoop(example, 3, 9), "Bar 1 beats 2–3");
});

test("a section loop runs to the next section's start, or the end of the song", () => {
  const passage = readPassageJson(readFileSync(new URL("./fixtures/t-bone-shuffle-v1.json", import.meta.url), "utf8"));
  passage.sections = [
    { label: "Intro", startTick: 0, startSeconds: 0 },
    { label: "Verse", startTick: 48, startSeconds: passage.timing.secondsAtTick(48) },
    { label: "Turnaround", startTick: 120, startSeconds: passage.timing.secondsAtTick(120) },
  ];
  assert.deepEqual(sectionsRange(passage, 1, 1), [48, 120]);
  assert.deepEqual(sectionsRange(passage, 2, 0), [0, 144]);
});

test("loops are remembered per animation for the session only", () => {
  assert.equal(loadLoop("song"), undefined);
  saveLoop("song", { startTick: 12, endTick: 24, enabled: true });
  const loop = loadLoop("song");
  assert.deepEqual(loop, { startTick: 12, endTick: 24, enabled: true });
  loop.enabled = false;
  assert.equal(loadLoop("song").enabled, true);
  saveLoop("song", undefined);
  assert.equal(loadLoop("song"), undefined);
});
