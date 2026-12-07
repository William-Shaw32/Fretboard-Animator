import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { noteAt, readPassageJson } from "../dist/renderer/score.js";

const spec = readFileSync(new URL("../docs/json-specification/json-specification-v1.md", import.meta.url), "utf8");
const example = spec.match(/```json\r?\n([\s\S]*?)\r?\n```/)[1];
const v2Spec = readFileSync(new URL("../docs/json-specification/json-specification-v2.md", import.meta.url), "utf8");
const v2Example = v2Spec.match(/```json\r?\n([\s\S]*?)\r?\n```/)[1];
const bundled = readFileSync(new URL("./fixtures/t-bone-shuffle-v1.json", import.meta.url), "utf8");
const command = fileURLToPath(new URL("../dist/library-command.cjs", import.meta.url));

test("spec example and v1 fixture keep their existing timing and pitches", () => {
  const passage = readPassageJson(example);
  assert.equal(passage.duration, 4);
  assert.deepEqual(passage.sections, []);
  assert.deepEqual(passage.notes.map(({ pitch, octave }) => `${pitch}${octave}`), ["E1", "F♯1", "B1", "E2"]);
  assert.equal(noteAt(passage, 0.5)?.pitch, "B");
  assert.equal(noteAt(passage, 1), undefined);
  assert.equal(noteAt(passage, 2), undefined);

  const sample = readPassageJson(bundled);
  assert.equal(sample.notes.length, 51);
  assert.deepEqual(sample.sections, []);
  assert.equal(sample.bars.length, 12);
  assert.ok(Math.abs(sample.duration - 22.153846153846153) < 1e-12);
  assert.equal(noteAt(sample, 0)?.pitch, "B");
});

test("Parser enforces the v1 text, shape, and timing rules", () => {
  assert.equal(readPassageJson(example.replace('"bpm": 120', '"bpm": 127.5')).bpm, 127.5);
  for (const [text, reason] of [
    [example.replace('"bpm": 120', '"bpm": 120, "b\\u0070m": 120'), /appears more than once/],
    [example.replace('"bpm": 120', '"bpm": 12e1'), /bpm.*decimal/],
    [example.replace('"fretCount": 20', '"fretCount": 20.0'), /fretCount.*integer/],
    [example.replace('[[0, 2, 3, 0]', '[[-0, 2, 3, 0]'), /bars.*integer/],
    [example.replace('"title":', '"extra": true, "title":'), /unknown key "extra"/],
    [example.replace('"name": "G"', '"name": "F"'), /tuning\[0\]\.name/],
    [example.replace('"schemaVersion": 1', '"schemaVersion": 4'), /schemaVersion/],
    [example.replace('"schemaVersion": 1,', ""), /schemaVersion/],
    [example.replace('"ticksPerBeat": 3', '"ticksPerBeat": 2000000000000000'), /total tick count/],
    [example.replace('[2, 1, 3, 2]', '[1, 1, 3, 2]'), /Measure 1, note 2.*overlaps/],
    [`\uFEFF${example}`, /Invalid animation JSON/],
  ]) {
    assert.throws(() => readPassageJson(text), reason);
  }
});

test("v2 example maps sections to note and rest times without changing v1 playback", () => {
  const { sections, ...passage } = readPassageJson(v2Example);
  const { sections: v1Sections, ...v1 } = readPassageJson(example);
  assert.deepEqual(v1Sections, []);
  assert.deepEqual(passage.bars, v1.bars);
  assert.deepEqual(passage.tuning, v1.tuning);
  assert.deepEqual(passage.notes, v1.notes);
  assert.equal(passage.duration, v1.duration);
  assert.deepEqual(sections, [
    { label: "Opening", startTick: 0, startSeconds: 0 },
    { label: "Phrase", startTick: 3, startSeconds: 0.5 },
    { label: "Break", startTick: 12, startSeconds: 2 },
  ]);
  assert.equal(noteAt(passage, sections[1].startSeconds)?.pitch, "B");
  assert.equal(noteAt(passage, sections[2].startSeconds), undefined);

  const v2 = JSON.parse(v2Example);
  const { sections: _, ...unmarked } = v2;
  assert.deepEqual(readPassageJson(JSON.stringify(unmarked)).sections, []);
  assert.deepEqual(readPassageJson(JSON.stringify({ ...v2, sections: [] })).sections, []);
  const lastTick = { label: " Opening ", startTick: 23 };
  const valid = readPassageJson(JSON.stringify({ ...v2, sections: [lastTick] }));
  assert.deepEqual(valid.sections, [{ ...lastTick, startSeconds: 23 * (1 / 6) }]);
});

test("Parser rejects malformed sections and sections declared in v1", () => {
  const v2 = JSON.parse(v2Example);
  assert.throws(() => readPassageJson(JSON.stringify({ ...v2, schemaVersion: 1 })), /unknown key "sections"/);
  const marker = { label: "Verse", startTick: 4 };
  for (const [sections, reason] of [
    [null, /sections must be an array/],
    [[null], /sections\[0\] must be a section marker object/],
    [[{ startTick: 4 }], /sections\[0\]\.label/],
    [[{ ...marker, label: " \t" }], /sections\[0\]\.label/],
    [[{ label: "Verse" }], /sections\[0\]\.startTick/],
    [[{ ...marker, startTick: "4" }], /sections\[0\]\.startTick/],
    [[{ ...marker, startTick: 24 }], /sections\[0\]\.startTick/],
    [[{ ...marker, endTick: 12 }], /unknown key "endTick"/],
    [[marker, { label: "Refrain", startTick: 3 }], /sections\[1\]\.startTick.*greater/],
    [[marker, { label: "Refrain", startTick: 4 }], /sections\[1\]\.startTick.*greater/],
  ]) {
    assert.throws(() => readPassageJson(JSON.stringify({ ...v2, sections })), reason);
  }
  for (const value of ["-0", "0.0", "0e0"]) {
    assert.throws(() => readPassageJson(v2Example.replace(/"startTick":\s*0/, `"startTick": ${value}`)), /startTick.*unsigned integer/);
  }
  const duplicate = v2Example.replace(/"startTick":\s*0/, '"startTick": 0, "start\\u0054ick": 1');
  assert.throws(() => readPassageJson(duplicate), /startTick.*appears more than once/);
});

function runCommand(directory, action, input = "") {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", command, ...[action].flat()], {
      env: { ...process.env, FRETBOARD_ANIMATOR_DATA_DIR: directory },
      stdio: ["pipe", "pipe", "pipe"],
    });
    child.once("error", reject);
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
    child.once("close", (status) => resolve({ status, stdout, stderr }));
    child.stdin.on("error", (error) => { if (error.code !== "EPIPE") reject(error); });
    child.stdin.end(input);
  });
}

function readOutput({ status, stderr, stdout }) {
  assert.equal(status, 0, stderr);
  assert.equal(stderr, "");
  return JSON.parse(stdout);
}

test("local command validates before writing, then persists and deduplicates concurrent saves", { timeout: 25_000 }, async () => {
  const tempRoot = resolve(tmpdir());
  const scratch = mkdtempSync(join(tempRoot, "fretboard-library-test-"));
  const directory = join(scratch, "data");
  try {
    const invalidBytes = await runCommand(directory, "save", Buffer.from([0xc3, 0x28]));
    assert.equal(invalidBytes.status, 1);
    assert.equal(invalidBytes.stdout, "");
    assert.match(invalidBytes.stderr, /valid UTF-8/);
    const invalidScore = await runCommand(directory, "save", example.replace('"schemaVersion": 1', '"schemaVersion": 99'));
    assert.equal(invalidScore.status, 1);
    assert.match(invalidScore.stderr, /schemaVersion/);
    assert.equal(existsSync(directory), false);

    const score = { ...JSON.parse(example), title: "Étude ♯", performer: "Zoë" };
    const reordered = Object.fromEntries(Object.entries(score).reverse());
    const results = (await Promise.all([
      runCommand(directory, "save", JSON.stringify(score, null, 2)),
      runCommand(directory, "save", JSON.stringify(reordered)),
    ])).map(readOutput);
    assert.deepEqual(results.map(({ status }) => status).sort(), ["already-saved", "saved"]);
    assert.deepEqual(results[0].animation, results[1].animation);

    const before = readOutput(await runCommand(directory, "list"));
    // A new library starts empty, so it holds only the score just saved.
    assert.deepEqual(before.map(({ title }) => title), [score.title]);
    assert.equal(before[0].performer, score.performer);

    const invalidUpdate = await runCommand(directory, "save", JSON.stringify({ ...score, fretCount: 0 }));
    assert.equal(invalidUpdate.status, 1);
    assert.match(invalidUpdate.stderr, /fretCount/);
    assert.deepEqual(readOutput(await runCommand(directory, "list")), before);

    const v2 = { ...score, schemaVersion: 2, sections: [{ label: "Opening", startTick: 0 }] };
    const invalidMarker = JSON.stringify({ ...v2, sections: [{ label: "End", startTick: 24 }] });
    const invalidV2 = await runCommand(directory, "save", invalidMarker);
    assert.equal(invalidV2.status, 1);
    assert.match(invalidV2.stderr, /sections\[0\]\.startTick/);
    assert.deepEqual(readOutput(await runCommand(directory, "list")), before);

    const v2Text = JSON.stringify(v2, null, 2);
    const revision = readOutput(await runCommand(directory, "save", v2Text));
    assert.equal(revision.status, "saved");
    assert.notEqual(revision.animation.id, results[0].animation.id);
    const after = readOutput(await runCommand(directory, "list"));
    assert.deepEqual(after.slice(1), before);
    assert.deepEqual(after[0], revision.animation);
    const reopened = await runCommand(directory, ["read", revision.animation.id]);
    assert.equal(reopened.status, 0, reopened.stderr);
    assert.equal(reopened.stdout, v2Text);
    assert.equal(readPassageJson(reopened.stdout).sections[0].startSeconds, 0);
  } finally {
    assert.equal(dirname(scratch), tempRoot);
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("local command reads and removes animations by ID", { timeout: 25_000 }, async () => {
  const tempRoot = resolve(tmpdir());
  const scratch = mkdtempSync(join(tempRoot, "fretboard-library-test-"));
  const directory = join(scratch, "data");
  try {
    const text = example.replace('"title": "Example"', '"title": "Étude ♯"');
    const { animation } = readOutput(await runCommand(directory, "save", text));

    const printed = await runCommand(directory, ["read", animation.id]);
    assert.equal(printed.status, 0, printed.stderr);
    assert.equal(printed.stdout, text);
    const file = join(scratch, "copy.json");
    const written = await runCommand(directory, ["read", animation.id, "--out", file]);
    assert.equal(written.status, 0, written.stderr);
    assert.equal(written.stdout, "");
    assert.equal(readFileSync(file, "utf8"), text);

    const missing = "0".repeat(64);
    for (const [args, reason] of [
      [["read", missing], /not found/],
      [["read", "abc"], /full animation ID/],
      [["read", animation.id, "--out"], /--out <file>/],
      [["remove"], /at least one/],
      [["remove", animation.id, animation.id], /more than once/],
      [["remove", animation.id, missing], /not found\. Nothing was removed/],
    ]) {
      const result = await runCommand(directory, args);
      assert.equal(result.status, 1);
      assert.equal(result.stdout, "");
      assert.match(result.stderr, reason);
    }
    assert.equal(readOutput(await runCommand(directory, "list")).length, 1);

    const removed = readOutput(await runCommand(directory, ["remove", animation.id]));
    assert.equal(removed.status, "removed");
    assert.deepEqual(removed.animations.map(({ id }) => id), [animation.id]);
    assert.deepEqual(readOutput(await runCommand(directory, "list")), []);

    // A removed score can be restored from its saved copy, with the same ID.
    const restored = readOutput(await runCommand(directory, "save", readFileSync(file)));
    assert.deepEqual(restored, { status: "saved", animation });
  } finally {
    assert.equal(dirname(scratch), tempRoot);
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("compact leaves no trace of removed animations in the database files", { timeout: 25_000 }, async () => {
  const tempRoot = resolve(tmpdir());
  const scratch = mkdtempSync(join(tempRoot, "fretboard-library-test-"));
  const directory = join(scratch, "data");
  const marker = "Removed passage marker 7f3a";
  const storedBytes = () => ["library.sqlite", "library.sqlite-wal"]
    .map((name) => join(directory, name))
    .filter((path) => existsSync(path))
    .map((path) => readFileSync(path).toString("latin1"))
    .join("");
  try {
    const { animation } = readOutput(await runCommand(directory, "save", example.replace('"title": "Example"', `"title": "${marker}"`)));
    readOutput(await runCommand(directory, ["remove", animation.id]));
    assert.ok(storedBytes().includes(marker), "removal alone should leave the old bytes, or this test proves nothing");

    assert.deepEqual(readOutput(await runCommand(directory, "compact")), { status: "compacted", animations: 0 });
    assert.equal(storedBytes().includes(marker), false);
    assert.deepEqual(readOutput(await runCommand(directory, "list")), []);

    const extra = await runCommand(directory, ["compact", "now"]);
    assert.equal(extra.status, 1);
    assert.match(extra.stderr, /Unrecognized command/);
  } finally {
    assert.equal(dirname(scratch), tempRoot);
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("replace revises an animation in its place in the list, so the order stays when it was added", { timeout: 25_000 }, async () => {
  const tempRoot = resolve(tmpdir());
  const scratch = mkdtempSync(join(tempRoot, "fretboard-library-test-"));
  const directory = join(scratch, "data");
  const titled = (title) => example.replace('"title": "Example"', `"title": "${title}"`);
  try {
    for (const title of ["Oldest", "Middle", "Newest"]) readOutput(await runCommand(directory, "save", titled(title)));
    const before = readOutput(await runCommand(directory, "list"));
    assert.deepEqual(before.map(({ title }) => title), ["Newest", "Middle", "Oldest"]);
    const middle = before[1];

    // An expansion that adds sections, saved long after the others, keeps the middle place.
    const expanded = JSON.stringify({ ...JSON.parse(titled("Middle")), schemaVersion: 2, sections: [{ label: "Verse", startTick: 0 }] }, null, 2);
    const replaced = readOutput(await runCommand(directory, ["replace", middle.id], expanded));
    assert.equal(replaced.status, "replaced");
    assert.deepEqual(replaced.previous, middle);
    assert.notEqual(replaced.animation.id, middle.id);
    const after = readOutput(await runCommand(directory, "list"));
    assert.deepEqual(after, [before[0], replaced.animation, before[2]]);
    assert.equal((await runCommand(directory, ["read", replaced.animation.id])).stdout, expanded);
    assert.equal((await runCommand(directory, ["read", middle.id])).status, 1);

    // The same content again changes nothing but the stored text.
    const same = readOutput(await runCommand(directory, ["replace", replaced.animation.id], expanded));
    assert.equal(same.status, "unchanged");
    assert.equal(same.animation.id, replaced.animation.id);

    // Failures change nothing.
    const missing = "0".repeat(64);
    for (const [args, input, reason] of [
      [["replace", missing], titled("Other"), /not found\. Nothing was replaced/],
      [["replace", "abc"], titled("Other"), /full animation ID/],
      [["replace", replaced.animation.id], titled("Newest"), /already saved as .*Nothing was replaced/],
      [["replace", replaced.animation.id], example.replace('"bpm": 120', '"bpm": 0'), /bpm/],
      [["replace"], titled("Other"), /Unrecognized command/],
    ]) {
      const result = await runCommand(directory, args, input);
      assert.equal(result.status, 1);
      assert.equal(result.stdout, "");
      assert.match(result.stderr, reason);
    }
    assert.deepEqual(readOutput(await runCommand(directory, "list")), after);
  } finally {
    assert.equal(dirname(scratch), tempRoot);
    rmSync(scratch, { recursive: true, force: true });
  }
});
