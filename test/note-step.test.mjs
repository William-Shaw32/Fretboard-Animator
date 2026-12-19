import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { stepNote, stepSpan } from "../dist/renderer/note-step.js";
import { readPassageJson } from "../dist/renderer/score.js";

// Four notes with a rest between the second and third, and a chord of two notes at 3.
const notes = [
  { start: 0, end: 0.5 },
  { start: 0.5, end: 1 },
  { start: 2, end: 2.5 },
  { start: 3, end: 3.4 },
  { start: 3, end: 3.6 },
  { start: 4, end: 5 },
];

test("steps to the next and previous note starts, skipping rests", () => {
  assert.equal(stepNote(notes, 0, 1), 1);
  assert.equal(stepNote(notes, 0.5, 1), 2);
  assert.equal(stepNote(notes, 1.2, 1), 2);
  assert.equal(stepNote(notes, 2, -1), 1);
  assert.equal(stepNote(notes, 1.5, -1), 1);
});

test("stepping back from partway through a note goes to its own start", () => {
  assert.equal(stepNote(notes, 2.2, -1), 2);
  assert.equal(stepNote(notes, 2.2, 1), 3);
});

test("notes that start together are one step", () => {
  assert.equal(stepNote(notes, 2, 1), 3);
  assert.equal(stepNote(notes, 3, 1), 5);
  assert.equal(stepNote(notes, 4, -1), 3);
});

test("there's nothing to step to past either end", () => {
  assert.equal(stepNote(notes, 0, -1), undefined);
  assert.equal(stepNote(notes, 4, 1), undefined);
  assert.equal(stepNote(notes, 4.5, 1), undefined);
  assert.equal(stepNote([], 0, 1), undefined);
});

test("positions a rounding error away from a note start count as on it", () => {
  assert.equal(stepNote(notes, 0.5 - 1e-9, 1), 2);
  assert.equal(stepNote(notes, 2 + 1e-9, -1), 1);
});

test("inside a loop, stepping wraps among the notes that start in it", () => {
  const loop = { start: 1.5, end: 4 };
  assert.equal(stepNote(notes, 2, 1, loop), 3);
  assert.equal(stepNote(notes, 3, 1, loop), 2);
  assert.equal(stepNote(notes, 2, -1, loop), 3);
  assert.equal(stepNote(notes, 3.2, -1, loop), 3);
  // In the loop's rest before its first note.
  assert.equal(stepNote(notes, 1.6, 1, loop), 2);
  assert.equal(stepNote(notes, 1.6, -1, loop), 3);
});

test("outside the loop, stepping ignores it", () => {
  const loop = { start: 1.5, end: 4 };
  assert.equal(stepNote(notes, 0.5, 1, loop), 2);
  assert.equal(stepNote(notes, 4, -1, loop), 3);
  assert.equal(stepNote(notes, 4, 1, loop), undefined);
  assert.equal(stepNote(notes, 0, 1, { start: 6, end: 7 }), 1);
});

test("a loop with no notes starting in it has nothing to step to", () => {
  assert.equal(stepNote(notes, 1.2, 1, { start: 1.1, end: 1.9 }), undefined);
});

test("a step sounds its note for its written length, cut where the next note starts", () => {
  assert.deepEqual(stepSpan(notes, 0), { start: 0, end: 0.5 });
  assert.deepEqual(stepSpan(notes, 2), { start: 2, end: 2.5 });
  assert.deepEqual(stepSpan(notes, 3), { start: 3, end: 3.6 });
  assert.deepEqual(stepSpan(notes, 5), { start: 4, end: 5 });
  const overlapping = [{ start: 0, end: 2 }, { start: 1, end: 1.5 }];
  assert.deepEqual(stepSpan(overlapping, 0), { start: 0, end: 1 });
});

test("stepping walks every distinct note start of a real passage in order, then stops", () => {
  const passage = readPassageJson(readFileSync(new URL("./fixtures/t-bone-shuffle-v1.json", import.meta.url), "utf8"));
  const starts = [...new Set(passage.notes.map(note => note.start))];
  const visited = [];
  let position = 0;
  if (passage.notes[0].start === 0) visited.push(0);
  for (let index = stepNote(passage.notes, position, 1); index !== undefined; index = stepNote(passage.notes, position, 1)) {
    position = passage.notes[index].start;
    visited.push(position);
  }
  assert.deepEqual(visited, starts.filter(start => start > 0 || passage.notes[0].start === 0));
  for (let at = visited.length - 1; at > 0; at--) {
    assert.equal(passage.notes[stepNote(passage.notes, visited[at], -1)].start, visited[at - 1]);
  }
});
