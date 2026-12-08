import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { readPassageJson } from "../dist/renderer/score.js";
import {
  describeShift, shiftLimits, shiftPassage, shiftPitchName, tuningNames,
} from "../dist/renderer/tuning-shift.js";
import { spellingEffort, spellTuning } from "../dist/renderer/note-spelling.js";

const example = readFileSync(new URL("../docs/json-specification/json-specification-v3.md", import.meta.url), "utf8")
  .match(/```json\r?\n([\s\S]*?)\r?\n```/)[1];

/** The example score retuned to E♭ standard, as Say It Ain't So or Pride and Joy are recorded. */
function halfStepDown() {
  const score = JSON.parse(example);
  score.tuning = score.tuning.map(({ midi }) => {
    const names = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
    return { name: names[(midi - 1) % 12], midi: midi - 1 };
  });
  score.keys = [{ startTick: 0, tonic: "E♭", mode: "blues" }];
  return readPassageJson(JSON.stringify(score));
}

test("retuning moves every string and note by the same amount and keeps the fingering", () => {
  const recorded = halfStepDown();
  const passage = shiftPassage(recorded, 1);
  assert.deepEqual(passage.tuning.map(({ midi }, string) => midi - recorded.tuning[string].midi), recorded.tuning.map(() => 1));
  assert.equal(tuningNames(recorded.tuning).startsWith("E♭"), true);
  assert.equal(tuningNames(passage.tuning).startsWith("E "), true);
  passage.notes.forEach((note, index) => {
    const before = recorded.notes[index];
    assert.equal(note.string, before.string);
    assert.equal(note.fret, before.fret);
    assert.equal(note.start, before.start);
    assert.ok(Math.abs(note.frequency / before.frequency - 2 ** (1 / 12)) < 1e-12);
  });
  assert.equal(passage.keys[0].label, "E (blues)");
  assert.equal(passage.timing, recorded.timing);
  assert.equal(passage.sections, recorded.sections);
});

test("an unusual tuning keeps its shape when retuned", () => {
  const score = JSON.parse(example);
  // Drop D: the lowest string a whole step down.
  const low = score.tuning.length - 1;
  score.tuning[low] = { name: "D", midi: score.tuning[low].midi - 2 };
  const recorded = readPassageJson(JSON.stringify(score));
  const passage = shiftPassage(recorded, -2);
  const intervals = tuning => tuning.slice(1).map(({ midi }, index) => tuning[index].midi - midi);
  assert.deepEqual(intervals(passage.tuning), intervals(recorded.tuning));
  assert.equal(passage.tuning[low].name, "C");
});

test("shifting back returns the recorded notes, and no shift leaves the passage alone", () => {
  const recorded = halfStepDown();
  assert.equal(shiftPassage(recorded, 0), recorded);
  const there = shiftPassage(shiftPassage(recorded, 3), -3);
  assert.deepEqual(there.tuning, recorded.tuning);
  assert.deepEqual(there.notes, recorded.notes);
  assert.deepEqual(there.keys, recorded.keys);
});

test("note names, limits, and descriptions", () => {
  assert.equal(shiftPitchName("E♭", 1), "E");
  assert.equal(shiftPitchName("B", 1), "C");
  assert.equal(shiftPitchName("C", -1), "B");
  assert.equal(shiftPitchName("F♯", -6), "C");
  assert.equal(shiftPitchName("D♯", 0), "E♭");
  assert.deepEqual(shiftLimits(halfStepDown()), [-6, 6]);
  assert.equal(describeShift(0), "Recorded tuning");
  assert.equal(describeShift(1), "+1 semitone");
  assert.equal(describeShift(-2), "−2 semitones");
});

test("tunings are named all in sharps or all in flats, as players name them", () => {
  const names = midis => spellTuning(midis.map(midi => ({ name: "", midi }))).map(({ name }) => name).join(" ");
  // Listed from the highest string, as scores list them.
  assert.equal(names([42, 37, 32, 27]), "G♭ D♭ A♭ E♭");
  assert.equal(names([63, 58, 54, 49, 44, 39]), "E♭ B♭ G♭ D♭ A♭ E♭");
  assert.equal(names([62, 57, 54, 50, 45, 38]), "D A F♯ D A D");
  assert.equal(names([64, 59, 56, 52, 47, 40]), "E B G♯ E B E");
  // Down a whole and a half step: C♯ F♯ B E G♯ C♯ needs no C♭ or F♭.
  assert.equal(names([61, 56, 52, 47, 42, 37]), "C♯ G♯ E B F♯ C♯");
  assert.equal(names([43, 38, 33, 28]), "G D A E");
  assert.equal(tuningNames(halfStepDown().tuning), "E♭ A♭ D♭ G♭");
});

test("a shifted key is spelled with the fewest sharps or flats for its mode", () => {
  assert.equal(shiftPitchName("C", 1, "major"), "D♭");
  assert.equal(shiftPitchName("C", 1, "minor"), "C♯");
  assert.equal(shiftPitchName("E", -1, "blues"), "E♭");
  assert.equal(shiftPitchName("G", 1, "minor"), "G♯");
  assert.equal(shiftPitchName("G", 1, "major"), "A♭");
  assert.equal(shiftPitchName("E", 2, "major"), "F♯");
  assert.equal(shiftPitchName("E", -3, "dorian"), "C♯");
  // A tie, as with C♯ or D♭ Mixolydian (six sharps or six flats), keeps the fretboard's usual name.
  assert.equal(shiftPassage(halfStepDown(), -2).keys[0].label, "C♯ (blues)");
  assert.equal(shiftPassage(halfStepDown(), -1).keys[0].label, "D (blues)");
});

test("a shifted tonic with two names tied on its key signature takes the one its notes read more plainly in", () => {
  // E♭ blues with its third, G, on every downbeat. Two semitones down, C♯ blues would spell that third E♯.
  const score = JSON.parse(example);
  const low = score.tuning.length - 1;
  score.tuning = score.tuning.map(({ midi }) => {
    const names = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
    return { name: names[(midi - 1) % 12], midi: midi - 1 };
  });
  score.bars = score.bars.map(() => [[0, 1, low, 4]]);
  score.keys = [{ startTick: 0, tonic: "E♭", mode: "blues" }];
  delete score.sections;
  const recorded = readPassageJson(JSON.stringify(score));
  assert.equal(recorded.notes[0].pitch, "G");
  assert.equal(shiftPassage(recorded, -2).keys[0].label, "D♭ (blues)");
});

test("spelling effort ranks plain names first", () => {
  assert.deepEqual(["E", "F♯", "E♯", "C♭", "F♯♯", "B♭♭"].map(spellingEffort), [0, 1, 2, 2, 3, 3]);
});
