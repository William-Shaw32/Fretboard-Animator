import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { canClickEveryOtherBeat, metronomeClicks, writeClicks } from "../dist/renderer/audio.js";
import { readPassageJson } from "../dist/renderer/score.js";
import { describePosition, snapTick } from "../dist/renderer/timeline.js";

const spec = readFileSync(new URL("../docs/json-specification/json-specification-v1.md", import.meta.url), "utf8");
const exampleJson = spec.match(/```json\r?\n([\s\S]*?)\r?\n```/)[1];
const example = readPassageJson(exampleJson);
const bundled = readPassageJson(readFileSync(new URL("./fixtures/t-bone-shuffle-v1.json", import.meta.url), "utf8"));
const rate = 48_000;

test("metronome clicks once per tempo beat and accents each bar's first beat", () => {
  // 120 BPM, 4 beats per bar, 2 bars: a click every half second for four seconds.
  const clicks = metronomeClicks(example);
  assert.deepEqual(clicks.map(({ time }) => time), [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]);
  assert.deepEqual(clicks.map(({ downbeat }) => downbeat), [true, false, false, false, true, false, false, false]);

  // A 6/8 passage counted in two dotted-quarter beats clicks twice per bar, on the beat unit given by bpm.
  const compound = readPassageJson(JSON.stringify({ ...JSON.parse(exampleJson), bpm: 80, beatsPerBar: 2, bars: [[], []] }));
  assert.deepEqual(metronomeClicks(compound).map(({ time, downbeat }) => [time, downbeat]),
    [[0, true], [0.75, false], [1.5, true], [2.25, false]]);
});

test("metronome and ruler share beat and bar times through a mid-beat tempo change and a new meter", () => {
  const specV3 = readFileSync(new URL("../docs/json-specification/json-specification-v3.md", import.meta.url), "utf8");
  const score = JSON.parse(specV3.match(/```json\r?\n([\s\S]*?)\r?\n```/)[1]);
  score.tempos[1].startTick = 5;
  const passage = readPassageJson(JSON.stringify(score));
  const clicks = metronomeClicks(passage);
  const expectedClicks = [0, 0.5, 7 / 6, 13 / 6, 19 / 6, 14 / 3];
  assert.equal(clicks.length, expectedClicks.length);
  assert.deepEqual(clicks.map(({ downbeat }) => downbeat), [true, false, false, false, true, false]);
  const expectedPositions = [[1, 1], [1, 2], [1, 3], [1, 4], [2, 1], [2, 2]];
  for (const [index, { time }] of clicks.entries()) {
    assert.ok(Math.abs(time - expectedClicks[index]) < 1e-12, `click ${index + 1} at ${time}s`);
    const [bar, beat] = expectedPositions[index];
    assert.deepEqual(describePosition(passage, time), { bar, beat });
  }
  assert.equal(clicks[4].time, passage.sections[1].startSeconds);
  assert.equal(Math.round(clicks[4].time * rate), Math.round(passage.notes[1].start * rate));
  assert.equal(Math.round(clicks[5].time * rate), Math.round(passage.notes[2].start * rate));
  assert.deepEqual(describePosition(passage, passage.duration), { bar: 2, beat: 2 });

  // Between beats with different rates, snap by distance in elapsed time.
  assert.equal(snapTick(passage, 0.8, true), 3);
  assert.equal(snapTick(passage, 0.9, true), 6);
  assert.equal(snapTick(passage, 1.5), 0);
  assert.equal(snapTick(passage, 1.7), 12);
  // While moving a section boundary, snapping stays inside its neighbors.
  assert.equal(snapTick(passage, 0.5, true, 4, 11), 6);
  assert.equal(snapTick(passage, 0.5, true, 4, 5), undefined);
});

test("each click starts on the same sample as a note attacked on that beat", () => {
  for (const passage of [example, bundled]) {
    const clicks = metronomeClicks(passage);
    const beatTicks = passage.ticksPerBeat;
    const ticksPerBar = passage.beatsPerBar * beatTicks;
    let checked = 0;
    passage.bars.forEach((bar, barIndex) => bar.forEach(([onset], noteIndex) => {
      if (onset % beatTicks !== 0) return;
      const note = passage.notes.find(({ start }) => Math.abs(start - (barIndex * ticksPerBar + onset) / beatTicks * 60 / passage.bpm) < 1e-9);
      const click = clicks[barIndex * passage.beatsPerBar + onset / beatTicks];
      assert.ok(note, `bar ${barIndex + 1} note ${noteIndex + 1}`);
      assert.equal(Math.round(click.time * rate), Math.round(note.start * rate), `bar ${barIndex + 1} note ${noteIndex + 1}`);
      checked++;
    }));
    assert.ok(checked > 0);
  }
});

test("rendered clicks sound only near their beats, with louder downbeats", () => {
  const clicks = metronomeClicks(example);
  const samples = new Float32Array(Math.ceil(example.duration * rate));
  writeClicks(samples, rate, clicks);

  const peak = (from, to) => samples.subarray(from, to).reduce((max, value) => Math.max(max, Math.abs(value)), 0);
  const clickLength = Math.round(0.045 * rate);
  for (const [index, { time, downbeat }] of clicks.entries()) {
    const first = Math.round(time * rate);
    // Nothing sounds in the gap before a click, and each click begins exactly on its sample.
    assert.equal(peak(first - 100, first), 0, `silence before click ${index + 1}`);
    assert.ok(Math.abs(samples[first + 1]) > 0, `click ${index + 1} starts on its beat`);
    assert.ok(peak(first, first + clickLength) > (downbeat ? 0.3 : 0.2), `click ${index + 1} is audible`);
    assert.ok(peak(first + clickLength, first + clickLength + 100) === 0, `click ${index + 1} ends`);
  }
  assert.ok(peak(0, clickLength) > peak(rate / 2, rate / 2 + clickLength), "the downbeat is louder");
  assert.ok(peak(0, samples.length) < 0.35, "clicks leave headroom for the notes");
});

test("click spacing and accent settings change only the clicks", () => {
  // The example: 120 BPM, 4 beats per bar, 2 bars, so a beat every half second.
  const pattern = (settings) => metronomeClicks(example, settings)
    .map(({ time, downbeat, soft }) => `${time}${downbeat ? "!" : soft ? "~" : ""}`).join(" ");
  assert.equal(pattern({ clicks: "beat", accent: "bar" }), "0! 0.5 1 1.5 2! 2.5 3 3.5");
  // Accent every 3 runs across the barlines from the first beat, like a riff in 3 over bars of 4.
  assert.equal(pattern({ clicks: "beat", accent: 3 }), "0! 0.5 1 1.5! 2 2.5 3! 3.5");
  assert.equal(pattern({ clicks: "beat", accent: "none" }), "0 0.5 1 1.5 2 2.5 3 3.5");
  // Half beats add quieter clicks between the beats.
  assert.equal(pattern({ clicks: "half", accent: "bar" }), "0! 0.25~ 0.5 0.75~ 1 1.25~ 1.5 1.75~ 2! 2.25~ 2.5 2.75~ 3 3.25~ 3.5 3.75~");
  // "Every N clicks" counts every click you hear, the quiet ones included, and an accented one sounds in full.
  assert.equal(pattern({ clicks: "half", accent: 3 }), "0! 0.25~ 0.5 0.75! 1 1.25~ 1.5! 1.75~ 2 2.25! 2.5 2.75~ 3! 3.25~ 3.5 3.75!");
  // Every other beat, with the accent counted in clicks.
  assert.equal(pattern({ clicks: "double", accent: "bar" }), "0! 1 2! 3");
  assert.equal(pattern({ clicks: "double", accent: 3 }), "0! 1 2 3!");

  // A bar with an odd number of beats can't click every other beat evenly, so it clicks every beat instead.
  const waltz = readPassageJson(JSON.stringify({ ...JSON.parse(exampleJson), beatsPerBar: 3, bars: [[], []] }));
  assert.equal(canClickEveryOtherBeat(example), true);
  assert.equal(canClickEveryOtherBeat(waltz), false);
  assert.equal(metronomeClicks(waltz, { clicks: "double", accent: "bar" }).length, 6);

  // Soft clicks are quieter than beats.
  const samples = new Float32Array(Math.ceil(example.duration * rate));
  writeClicks(samples, rate, metronomeClicks(example, { clicks: "half", accent: "none" }));
  const peak = (time) => samples.subarray(Math.round(time * rate), Math.round((time + 0.045) * rate)).reduce((max, value) => Math.max(max, Math.abs(value)), 0);
  assert.ok(peak(0.25) < peak(0.5) / 2);
});
