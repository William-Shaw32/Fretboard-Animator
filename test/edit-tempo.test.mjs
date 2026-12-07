import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openLibrary, readTempoEdit, replaceAnimation, saveAnimation } from "../dist/library.cjs";
import { readPassageJson } from "../dist/renderer/score.js";
import { formatBpm, parseBpm, stepBpm } from "../dist/renderer/tempo-field.js";

const v3Spec = readFileSync(new URL("../docs/json-specification/json-specification-v3.md", import.meta.url), "utf8");
const example = [...v3Spec.matchAll(/```json\r?\n([\s\S]*?)\r?\n```/g)].map(match => match[1])
  .find(text => text.includes('"startTick": 6, "bpm": 60'));
const v1 = readFileSync(new URL("./fixtures/t-bone-shuffle-v1.json", import.meta.url), "utf8");

async function withLibrary(run) {
  const directory = mkdtempSync(join(tmpdir(), "fretboard-tempo-test-"));
  process.env.FRETBOARD_ANIMATOR_DATA_DIR = directory;
  try {
    await run();
  } finally {
    delete process.env.FRETBOARD_ANIMATOR_DATA_DIR;
    rmSync(directory, { recursive: true, force: true });
  }
}

test("editing a tempo changes only that BPM and keeps the entry's place", () => withLibrary(async () => {
  assert.ok(example, "The v3 specification has an example with a tempo change at tick 6.");
  const { animation: first } = await saveAnimation(example);
  await saveAnimation(v1);
  const library = await openLibrary();
  try {
    const before = library.list();
    const edited = library.setTempo(first.id, 6, 72.5);
    assert.notEqual(edited.id, first.id);
    assert.equal(library.read(first.id), null);
    assert.deepEqual(library.list(), [before[0], { ...before[1], id: edited.id }]);
    const text = library.read(edited.id);
    // Only the second tempo's number changed.
    assert.equal(text, example.replace('"startTick": 6, "bpm": 60', '"startTick": 6, "bpm": 72.5'));
    assert.deepEqual(readPassageJson(text).timing.tempos.map(({ bpm }) => bpm), [120, 72.5]);

    // Putting the old BPM back gives back the original entry.
    assert.equal(library.setTempo(edited.id, 6, 60).id, first.id);

    // Older formats have one tempo, at tick 0.
    const shuffle = before[0];
    const faster = library.setTempo(shuffle.id, 0, 140);
    assert.equal(readPassageJson(library.read(faster.id)).bpm, 140);
    assert.throws(() => library.setTempo(faster.id, 6, 100), /no tempo starting there/);
    assert.throws(() => library.setTempo(first.id, 3, 100), /no tempo starting there/);
    assert.throws(() => library.setTempo("0".repeat(64), 0, 100), /not found/);
  } finally {
    library.close();
  }
}));

test("tempo edits stay in range with at most two decimals", () => {
  assert.deepEqual(readTempoEdit(0, 81.4), { startTick: 0, bpm: "81.4" });
  assert.deepEqual(readTempoEdit(12, 120), { startTick: 12, bpm: "120" });
  assert.throws(() => readTempoEdit(0, 19.99), /between 20 and 300/);
  assert.throws(() => readTempoEdit(0, 300.01), /between 20 and 300/);
  assert.throws(() => readTempoEdit(0, "120"), /between 20 and 300/);
  assert.throws(() => readTempoEdit(0, 81.437), /two decimal places/);
  assert.throws(() => readTempoEdit(-1, 120), /invalid start/);
  assert.throws(() => readTempoEdit(1.5, 120), /invalid start/);
});

test("the tempo field steps onto whole numbers and reads typed values", () => {
  assert.equal(stepBpm(81.4, 1), 82);
  assert.equal(stepBpm(81.4, -1), 81);
  assert.equal(stepBpm(81, 1), 82);
  assert.equal(stepBpm(81, -3), 78);
  assert.equal(stepBpm(81.43, 1, true), 81.5);
  assert.equal(stepBpm(81.4, -1, true), 81.3);
  assert.equal(stepBpm(81.4, 0), 81.4);
  assert.equal(stepBpm(295, 10), 300);
  assert.equal(stepBpm(25, -10), 20);

  assert.equal(parseBpm("82"), 82);
  assert.equal(parseBpm(" 81.4 "), 81.4);
  assert.equal(parseBpm("120 bpm"), 120);
  assert.equal(parseBpm("81.437"), 81.44);
  assert.equal(parseBpm("12"), undefined);
  assert.equal(parseBpm("fast"), undefined);
  assert.equal(parseBpm(""), undefined);

  assert.equal(formatBpm(126), "126");
  assert.equal(formatBpm(81.4), "81.4");
  assert.equal(formatBpm(81.40000001), "81.4");
});

test("v3 scores state at most 300 BPM, checked on every save and replacement", () => withLibrary(async () => {
  const at = (bpm) => example.replace('"startTick": 6, "bpm": 60', `"startTick": 6, "bpm": ${bpm}`);
  assert.equal(readPassageJson(at(300)).timing.tempos[1].bpm, 300);
  assert.throws(() => readPassageJson(at(300.5)), /tempos\[1\]\.bpm must be at most 300/);
  assert.throws(() => readPassageJson(at(301)), /longer beatUnit/);
  // Older formats keep their original rule.
  assert.equal(readPassageJson(v1.replace(/"bpm": \d+/, '"bpm": 301')).bpm, 301);

  const { animation } = await saveAnimation(at(300));
  await assert.rejects(saveAnimation(at(300.5)), /must be at most 300/);
  await assert.rejects(replaceAnimation(animation.id, at(301)), /must be at most 300/);
  const library = await openLibrary();
  try {
    assert.deepEqual(library.list().map(({ id }) => id), [animation.id]);
  } finally {
    library.close();
  }
}));
