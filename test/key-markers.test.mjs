import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { keyAt, readPassageJson } from "../dist/renderer/score.js";
import { checkEvidence } from "../dist/research-check.cjs";
import { convertEvidence } from "../dist/research-convert.cjs";

const example = readFileSync(new URL("../docs/json-specification/json-specification-v3.md", import.meta.url), "utf8")
  .match(/```json\r?\n([\s\S]*?)\r?\n```/)[1];
const { keys, ...withoutKeys } = JSON.parse(example);

test("key labels follow playback time and leave the existing performance intact", () => {
  const original = readPassageJson(JSON.stringify(withoutKeys));
  const passage = readPassageJson(example);
  assert.deepEqual(passage.notes, original.notes);
  assert.deepEqual(passage.sections, original.sections);
  assert.equal(passage.duration, original.duration);
  assert.equal(keyAt(original, 0), undefined);
  assert.equal(keyAt(passage, 2.999), "E minor");
  assert.equal(keyAt(passage, 3), "A Dorian");
  assert.equal(keyAt(passage, passage.duration), "A Dorian");

  const gaps = readPassageJson(JSON.stringify({ ...withoutKeys, keys: [
    { startTick: 6, label: "A Phrygian dominant" }, { startTick: 12, label: null },
  ] }));
  assert.equal(keyAt(gaps, 0), undefined);
  assert.equal(keyAt(gaps, 1), "A Phrygian dominant");
  assert.equal(keyAt(gaps, 3), undefined);
});

test("rejects invalid ticks, labels, and ordering in the shared parser", () => {
  for (const [bad, reason] of [
    [null, /array of key markers/],
    [[{ startTick: 18, label: "A" }], /startTick/],
    [[{ startTick: 0, label: " " }], /nonblank/],
    [[{ startTick: 0 }], /nonblank/],
    [[keys[0], keys[0]], /greater than/],
    [[{ ...keys[0], endTick: 9 }], /unknown key/],
  ]) {
    assert.throws(() => readPassageJson(JSON.stringify({ ...withoutKeys, keys: bad })), reason);
  }
  assert.throws(() => readPassageJson(example.replace('"label": "E minor", "startTick": 0', '"label": "E minor", "startTick": 0.0')), /startTick.*integer/);
});

test("converts and checks an evidenced key change between clicks", async () => {
  const { schemaVersion, ticksPerBeat, timeSignatures, tempos, bars, sections, ...metadata } = withoutKeys;
  const evidence = `@tempo 120 1/4 4/4
1 0 4 3 0 E1
@key 1 0 E
@key 1 3/2 A Dorian
@key 1 3 -
`;
  const candidate = readPassageJson(await convertEvidence(evidence, JSON.stringify(metadata)));
  assert.deepEqual(candidate.keys, [
    { startTick: 0, startSeconds: 0, label: "E" },
    { startTick: 3, startSeconds: 0.75, label: "A Dorian" },
    { startTick: 6, startSeconds: 1.5, label: null },
  ]);
  assert.deepEqual(checkEvidence(candidate, evidence), []);
  assert.match(checkEvidence(candidate, evidence.replace("A Dorian", "A minor")).join("\n"), /expected key "A minor"/);
  assert.match(checkEvidence(candidate, evidence.replace("@key 1 3 -\n", "")).join("\n"), /has no matching @key row/);
});

test("library:set-keys preserves the playable and researched variants", () => {
  const directory = mkdtempSync(join(tmpdir(), "fretboard-keys-"));
  const command = fileURLToPath(new URL("../dist/library-command.cjs", import.meta.url));
  const run = (args, input) => spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", command, ...args], {
    env: { ...process.env, FRETBOARD_ANIMATOR_DATA_DIR: directory }, input, encoding: "utf8",
  });
  const checked = (args, input) => {
    const result = run(args, input);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  try {
    const original = JSON.stringify(withoutKeys);
    const researched = {
      ...withoutKeys,
      tempos: withoutKeys.tempos.map(tempo => ({ ...tempo, bpm: tempo.bpm + 1 })),
      sections: [{ startTick: 0, label: "Researched section" }],
    };
    const { animation: { id } } = checked(["save"], original);
    const neighbor = checked(["save"], JSON.stringify({ ...withoutKeys, title: "Another score" })).animation;
    assert.equal(checked(["set-research", id], JSON.stringify(researched)).status, "updated");
    assert.equal(run(["set-keys", id], '[{"startTick":18,"label":"E"}]').status, 1);
    assert.deepEqual(checked(["read", id]), withoutKeys);

    const changed = checked(["set-keys", id], JSON.stringify(keys));
    const newId = changed.animation.id;
    assert.equal(changed.status, "replaced");
    assert.deepEqual(checked(["list"]).map(entry => entry.id), [neighbor.id, newId]);
    assert.deepEqual(checked(["read", newId]), { ...withoutKeys, keys });
    assert.equal(checked(["set-research", newId], JSON.stringify({ ...researched, keys })).status, "unchanged");
    assert.equal(checked(["set-keys", newId], JSON.stringify(keys)).status, "unchanged");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
