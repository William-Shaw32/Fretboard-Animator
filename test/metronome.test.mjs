import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { metronomeClicks, writeClicks } from "../dist/renderer/audio.js";
import { readPassageJson } from "../dist/renderer/score.js";

const spec = readFileSync(new URL("../docs/json-specification/json-specification-v1.md", import.meta.url), "utf8");
const example = readPassageJson(spec.match(/```json\r?\n([\s\S]*?)\r?\n```/)[1]);
const bundled = readPassageJson(readFileSync(new URL("./fixtures/t-bone-shuffle-v1.json", import.meta.url), "utf8"));
const rate = 48_000;

test("metronome clicks once per tempo beat and accents each bar's first beat", () => {
  // 120 BPM, 4 beats per bar, 2 bars: a click every half second for four seconds.
  const clicks = metronomeClicks(example);
  assert.deepEqual(clicks.map(({ time }) => time), [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]);
  assert.deepEqual(clicks.map(({ downbeat }) => downbeat), [true, false, false, false, true, false, false, false]);

  // A 6/8 passage counted in two dotted-quarter beats clicks twice per bar, on the beat unit given by bpm.
  const compound = { ...example, bpm: 80, beatsPerBar: 2, ticksPerBeat: 3, bars: [[], []] };
  assert.deepEqual(metronomeClicks(compound).map(({ time, downbeat }) => [time, downbeat]),
    [[0, true], [0.75, false], [1.5, true], [2.25, false]]);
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
