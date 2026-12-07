import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { writeNotes } from "../dist/renderer/audio.js";
import { readPassageJson } from "../dist/renderer/score.js";

const rate = 48_000;
const fixture = readPassageJson(readFileSync(new URL("./fixtures/t-bone-shuffle-v1.json", import.meta.url), "utf8"));

/** The original synthesis, calling Math.sin and Math.exp for every sample. The fast version must sound the same. */
function writeNotesDirectly(samples, notes) {
  for (const note of notes) {
    const first = Math.round(note.start * rate);
    const last = Math.min(samples.length, Math.round(note.end * rate));
    const angularFrequency = 2 * Math.PI * note.frequency;
    const accent = note.downbeat ? 0.47 : 0.37;
    for (let sample = first; sample < last; sample++) {
      const time = (sample - first) / rate;
      const phase = angularFrequency * time;
      const attack = Math.min(1, time / 0.005);
      const release = Math.min(1, (last - sample) / (rate * 0.023));
      const fundamental = Math.sin(phase) * 0.72 * Math.exp(-3.7 * time);
      const harmonics = Math.sin(2 * phase) * 0.36 * Math.exp(-7 * time)
        + Math.sin(3 * phase) * 0.2 * Math.exp(-12 * time)
        + Math.sin(5 * phase) * 0.10 * Math.exp(-25 * time);
      samples[sample] = accent * attack * release * (fundamental + harmonics);
    }
  }
}

function largestDifference(notes, seconds) {
  const fast = new Float32Array(Math.ceil(seconds * rate));
  const direct = new Float32Array(fast.length);
  writeNotes(fast, rate, notes);
  writeNotesDirectly(direct, notes);
  let largest = 0;
  for (let index = 0; index < fast.length; index++) largest = Math.max(largest, Math.abs(fast[index] - direct[index]));
  return largest;
}

test("fast synthesis matches the direct formula to within a millionth", () => {
  // A whole score: every note, accent, attack, and release.
  assert.ok(largestDifference(fixture.notes, fixture.duration) < 1e-6);
  // A high note held 12 seconds runs through hundreds of resyncs, and fades below hearing before it ends.
  const held = [{ start: 0.25, end: 12.25, frequency: 392, downbeat: true }];
  assert.ok(largestDifference(held, 12.5) < 1e-6);
  // A later note replaces the overlapped part of an earlier one, including its silent tail.
  const overlapping = [
    { start: 0, end: 6, frequency: 41.2, downbeat: false },
    { start: 1, end: 2, frequency: 110, downbeat: true },
  ];
  assert.ok(largestDifference(overlapping, 6) < 1e-6);
});

test("a note that fades below hearing writes silence for the rest of its span", () => {
  const samples = new Float32Array(10 * rate).fill(0.5);
  writeNotes(samples, rate, [{ start: 0, end: 10, frequency: 55, downbeat: false }]);
  // exp(-3.7 t) × 0.72 falls below a millionth after about 3.6 seconds.
  assert.ok(samples.subarray(4 * rate).every(value => value === 0));
  assert.ok(samples.subarray(0, rate).some(value => Math.abs(value) > 0.1));
});
