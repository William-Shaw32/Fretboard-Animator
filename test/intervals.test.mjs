import assert from "node:assert/strict";
import { test } from "node:test";
import { intervalName } from "../dist/renderer/note-spelling.js";

test("the notes of a major scale read as the root, major, and perfect intervals", () => {
  assert.deepEqual(["C", "D", "E", "F", "G", "A", "B"].map(note => intervalName(note, "C")), ["R", "M2", "M3", "P4", "P5", "M6", "M7"]);
  assert.deepEqual(["F", "G", "A", "B♭", "C", "D", "E"].map(note => intervalName(note, "F")), ["R", "M2", "M3", "P4", "P5", "M6", "M7"]);
});

test("minor and modal scales read with minor intervals where they're lowered", () => {
  assert.deepEqual(["D", "E", "F", "G", "A", "B", "C"].map(note => intervalName(note, "D")), ["R", "M2", "m3", "P4", "P5", "M6", "m7"]);
  assert.deepEqual(["E", "F", "G", "A", "B", "C", "D"].map(note => intervalName(note, "E")), ["R", "m2", "m3", "P4", "P5", "m6", "m7"]);
  assert.deepEqual(["E♭", "F", "G♭", "A♭", "B♭", "C♭", "D♭"].map(note => intervalName(note, "E♭")), ["R", "M2", "m3", "P4", "P5", "m6", "m7"]);
});

test("the quality follows the spelling, so the same pitch can read two ways", () => {
  assert.equal(intervalName("F♯", "C"), "A4");
  assert.equal(intervalName("G♭", "C"), "d5");
  assert.equal(intervalName("D♯", "C"), "A2");
  assert.equal(intervalName("E♭", "C"), "m3");
  assert.equal(intervalName("G♯", "C"), "A5");
  assert.equal(intervalName("A♭", "C"), "m6");
  assert.equal(intervalName("B♭♭", "C"), "d7");
  assert.equal(intervalName("C♯", "C"), "A1");
});

test("intervals are counted within one octave, across the C to B letter wrap", () => {
  assert.equal(intervalName("C", "A"), "m3");
  assert.equal(intervalName("C♯", "A"), "M3");
  assert.equal(intervalName("G♯", "A"), "M7");
  assert.equal(intervalName("B", "B♭"), "A1");
  assert.equal(intervalName("A", "B♭"), "M7");
  assert.equal(intervalName("F♭", "D♭"), "m3");
});

test("doubly altered and double-symbol spellings name their qualities", () => {
  assert.equal(intervalName("F𝄪", "E"), "A2");
  assert.equal(intervalName("F♯♯", "E"), "A2");
  assert.equal(intervalName("F𝄪", "C"), "AA4");
  assert.equal(intervalName("G𝄫", "C"), "dd5");
  assert.equal(intervalName("E𝄫", "C"), "d3");
});
