import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { noteAt, readPassageJson } from "../dist/renderer/score.js";

const input = readFileSync(new URL("../docs/json-specification/json-specification-v3.md", import.meta.url), "utf8")
  .match(/```json\r?\n([\s\S]*?)\r?\n```/)[1];
const spec = JSON.parse(input);
const parse = mutation => {
  const score = structuredClone(spec);
  mutation(score);
  return readPassageJson(JSON.stringify(score));
};

test("v3 example integrates written meter and tempo into one timing map", () => {
  const passage = readPassageJson(input);
  const { timing } = passage;
  assert.deepEqual(timing.bars, [
    { startTick: 0, endTick: 12, startSeconds: 0, endSeconds: 3, beatsPerBar: 4, numerator: 4, denominator: 4, beatUnit: "1/4" },
    { startTick: 12, endTick: 18, startSeconds: 3, endSeconds: 6, beatsPerBar: 2, numerator: 6, denominator: 8, beatUnit: "3/8" },
  ]);
  assert.deepEqual(passage.notes.map(({ start, end, downbeat }) => [start, end, downbeat]),
    [[0.5, 2, false], [3, 4.5, true], [4.5, 6, false]]);
  assert.equal(noteAt(passage, 0.99), noteAt(passage, 1.01));
  assert.equal(noteAt(passage, 2), undefined);
  assert.equal(passage.sections[1].startSeconds, 3);
  assert.equal(timing.bpmAtTick(12).bpm, 60);
  assert.equal(timing.bpmAtTick(12).beatUnit, "1/4");
  assert.equal(timing.barIndexAtTick(timing.tickAtSeconds(3)), 1);
  assert.equal(timing.secondsAtTick(timing.totalTicks), passage.duration);
  assert.equal(timing.tickAtSeconds(passage.duration), timing.totalTicks);
});

test("same-bar and simultaneous meter/tempo changes keep exact seek boundaries", () => {
  const passage = parse(score => {
    score.tempos[1] = { startTick: 5, bpm: 60, beatUnit: "1/4" };
    score.tempos.push({ startTick: 12, bpm: 72.5, beatUnit: "3/8" });
  });
  const { timing } = passage;
  assert.equal(timing.bpmAtTick(4.99).bpm, 120);
  assert.equal(timing.bpmAtTick(5).bpm, 60);
  assert.equal(timing.bpmAtTick(12).bpm, 72.5);
  assert.equal(timing.bpmAtTick(12).beatUnit, "3/8");
  assert.ok(Math.abs(timing.bars[1].startSeconds - (5 / 6 + 7 / 3)) < 1e-12);
  assert.ok(Math.abs(timing.bars[1].endSeconds - timing.bars[1].startSeconds - (2 * 60 / 72.5)) < 1e-12);
  for (let tick = 0; tick <= timing.totalTicks; tick++) assert.equal(timing.tickAtSeconds(timing.secondsAtTick(tick)), tick);
});

test("one grid preserves swung eighths and straight sixteenths through a tempo change", () => {
  const passage = parse(score => {
    score.ticksPerBeat = 12;
    score.timeSignatures.length = 1;
    score.tempos[1] = { startTick: 12, bpm: 90, beatUnit: "1/4" };
    score.bars = [[[0, 8, 3, 0], [8, 4, 3, 2], [12, 3, 2, 2], [15, 3, 2, 3], [18, 3, 2, 4], [21, 3, 2, 5]]];
    delete score.sections;
  });
  const starts = passage.notes.map(({ start }) => start);
  const expected = [0, 1 / 3, 1 / 2, 2 / 3, 5 / 6, 1];
  for (const [index, time] of expected.entries()) assert.ok(Math.abs(starts[index] - time) < 1e-12);
  assert.equal(passage.notes[1].end, passage.timing.secondsAtTick(12));
  assert.ok(Math.abs(passage.notes.at(-1).end - 7 / 6) < 1e-12);
});

test("malformed maps, out-of-bar notes, and raw tempo tokens are rejected", () => {
  const invalid = [
    [score => { score.timeSignatures[0].bar = 2; }, /first time signature/],
    [score => { score.timeSignatures[1].beatUnit = "1/2"; }, /whole beats/],
    [score => { score.timeSignatures.push(score.timeSignatures[1]); }, /greater than/],
    [score => { score.tempos[0].startTick = 1; }, /first tempo/],
    [score => { score.tempos[1].startTick = 18; }, /inside the passage/],
    [score => { score.bars[1] = [[5, 2, 2, 3]]; }, /duration outside its measure/],
    [score => { score.sections[1].startTick = 18; }, /startTick must be an integer/],
    [score => { score.bpm = 120; }, /unknown key "bpm"/],
  ];
  for (const [mutation, error] of invalid) assert.throws(() => parse(mutation), error);
  assert.throws(() => readPassageJson(input.replace('"bpm": 60', '"bpm": 6e1')), /decimal notation/);
});
