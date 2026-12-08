import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createNoteSpeller } from "../dist/renderer/note-spelling.js";
import { keyAt, keyLabel, keyMarkerAt, noteAt, readPassageJson } from "../dist/renderer/score.js";
import { checkEvidence } from "../dist/research-check.cjs";
import { convertEvidence } from "../dist/research-convert.cjs";

const example = readFileSync(new URL("../docs/json-specification/json-specification-v3.md", import.meta.url), "utf8")
  .match(/```json\r?\n([\s\S]*?)\r?\n```/)[1];
const { keys, ...withoutKeys } = JSON.parse(example);

test("keys follow playback time and leave the existing performance intact", () => {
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
    { startTick: 6, tonic: "A", mode: "phrygian dominant" }, { startTick: 12, tonic: null },
  ] }));
  assert.equal(keyAt(gaps, 0), undefined);
  assert.equal(keyAt(gaps, 1), "A Phrygian dominant");
  assert.equal(keyAt(gaps, 3), undefined);
  assert.deepEqual(gaps.keys.map(({ tonic, mode }) => [tonic, mode]), [["A", "phrygian dominant"], [null, undefined]]);
});

test("the player names a key from its tonic and mode", () => {
  const label = (key) => readPassageJson(JSON.stringify({ ...withoutKeys, keys: [{ startTick: 0, ...key }] })).keys[0].label;
  assert.equal(label({ tonic: "E♭", mode: "blues" }), "E♭ (blues)");
  assert.equal(label({ tonic: "E♭", mode: "major" }), "E♭ major");
  assert.equal(label({ tonic: "F♯", mode: "minor" }), "F♯ minor");
  assert.equal(label({ tonic: "A", mode: "mixolydian" }), "A Mixolydian");
  assert.equal(label({ tonic: "D", mode: "harmonic minor" }), "D harmonic minor");
  assert.equal(label({ tonic: "E" }), "E");
  assert.equal(keyLabel("B", "blues"), "B (blues)");
});

function spelledLine(midi, keys, spacing = 1) {
  const passage = readPassageJson(JSON.stringify({ ...withoutKeys,
    ticksPerBeat: 6,
    bars: [midi.map((pitch, index) => [index * spacing, 1, 3, pitch - 28]), []],
    keys,
  }));
  const spell = createNoteSpeller(passage);
  return passage.notes.map(note => spell(note, keyMarkerAt(passage, note.start)));
}

function scaleNames(tonic, mode, pitches) {
  return spelledLine(pitches.map(pitch => 28 + (pitch + 8) % 12), [{ startTick: 0, tonic, mode }], 2);
}

test("scale pitches use their own letters in sharp keys, flat keys, and modes", () => {
  assert.deepEqual(scaleNames("A", "major", [9, 11, 1, 2, 4, 6, 8]), ["A", "B", "C♯", "D", "E", "F♯", "G♯"]);
  assert.deepEqual(scaleNames("B", "mixolydian", [11, 1, 3, 4, 6, 8, 9]), ["B", "C♯", "D♯", "E", "F♯", "G♯", "A"]);
  assert.deepEqual(scaleNames("A♭", "major", [8, 10, 0, 1, 3, 5, 7]), ["A♭", "B♭", "C", "D♭", "E♭", "F", "G"]);
  assert.deepEqual(scaleNames("D", "minor", [10]), ["B♭"]);
  assert.deepEqual(scaleNames("D", "harmonic minor", [1]), ["C♯"]);
  assert.deepEqual(scaleNames("E", "phrygian dominant", [8]), ["G♯"]);
  assert.deepEqual(scaleNames("G♯", undefined, [8]), ["G♯"]);
  assert.deepEqual(scaleNames(null, undefined, [8]), ["A♭"]);
});

test("the fretboard prefers natural labels and simplifies other double accidentals", () => {
  assert.deepEqual(scaleNames("F♯", "major", [5]), ["F"]); // E sharp
  assert.deepEqual(scaleNames("C♯", "major", [0]), ["C"]); // B sharp
  assert.deepEqual(scaleNames("C♭", "major", [11, 4]), ["B", "E"]); // C flat and F flat
  assert.deepEqual(scaleNames("G♯", "major", [7]), ["G"]); // F double sharp
  assert.deepEqual(scaleNames("B♯", "lydian", [6]), ["F♯"]); // E double sharp
  assert.deepEqual(scaleNames("F♭", "locrian", [10]), ["B♭"]); // C double flat
});

test("a key change can respell a held pitch at the playhead", () => {
  const passage = readPassageJson(JSON.stringify({ ...withoutKeys,
    bars: [[[0, 12, 3, 4]], []],
    keys: [
      { startTick: 0, tonic: "A♭", mode: "major" },
      { startTick: 3, tonic: "B", mode: "mixolydian" },
      { startTick: 6, tonic: null },
    ],
  }));
  const spell = createNoteSpeller(passage);
  const held = noteAt(passage, 0);
  const labelAt = position => {
    const key = keyMarkerAt(passage, position);
    const note = noteAt(passage, position);
    assert.equal(note, held);
    return spell(note, key);
  };
  assert.equal(labelAt(0.499), "A♭");
  assert.equal(labelAt(0.5), "G♯");
  assert.equal(labelAt(1), "A♭");
});

test("a tonal center spells both thirds even when no mode is given", () => {
  assert.deepEqual(scaleNames("E", undefined, [2, 4, 7, 8, 9]), ["D", "E", "G", "G♯", "A"]);
  assert.deepEqual(scaleNames("A♭", undefined, [8, 11, 0]), ["A♭", "B", "C"]);
});

test("connected passing notes follow the line while known key spellings take precedence", () => {
  const e = [{ startTick: 0, tonic: "E" }];
  const a = [{ startTick: 0, tonic: "A", mode: "major" }];
  assert.deepEqual(spelledLine([38, 39, 40], a), ["D", "D♯", "E"]);
  assert.deepEqual(spelledLine([38, 39, 33, 40], a), ["D", "D♯", "A", "E"]);
  assert.deepEqual(spelledLine([40, 39, 38], e), ["E", "E♭", "D"]);
  assert.deepEqual(spelledLine([43, 42, 41, 40], e), ["G", "F♯", "F", "E"]);
  assert.deepEqual(spelledLine([35, 34, 33], a), ["B", "B♭", "A"]);
  assert.deepEqual(spelledLine([38, 39, 40], a, 2), ["D", "D♯", "E"]);
  assert.deepEqual(spelledLine([38, 39, 40], a, 3), ["D", "E♭", "E"]);
  assert.deepEqual(spelledLine([33, 34, 35], [
    { startTick: 0, tonic: "A", mode: "mixolydian" }, { startTick: 2, tonic: "B", mode: "mixolydian" },
  ]), ["A", "A♯", "B"]);
  assert.deepEqual(spelledLine([42, 43, 44], [{ startTick: 0, tonic: "E", mode: "blues" }]), ["F♯", "G", "G♯"]);
});

test("blues spelling follows repeated passing tones and lines between pedal notes", () => {
  const eFlat = [{ startTick: 0, tonic: "E♭", mode: "blues" }];
  const b = [{ startTick: 0, tonic: "B", mode: "blues" }];
  assert.deepEqual(spelledLine([44, 45, 45, 45, 46], eFlat), ["A♭", "A", "A", "A", "B♭"]);
  assert.deepEqual(spelledLine([46, 45, 45, 44], eFlat), ["B♭", "A", "A", "A♭"]);
  assert.deepEqual(spelledLine([48, 39, 47, 39, 46], eFlat), ["C", "E♭", "B", "E♭", "B♭"]);
  assert.deepEqual(spelledLine([40, 41, 42], b, 2), ["E", "F", "F♯"]);
  assert.deepEqual(spelledLine([42, 41, 40], b), ["F♯", "F", "E"]);
  assert.deepEqual(spelledLine([40, 41], b), ["E", "F"]);
});

test("rising approaches lead into the tonic even after a leap or at the end of a clip", () => {
  const keys = [{ startTick: 0, tonic: "E", mode: "blues" }];
  assert.deepEqual(spelledLine([33, 39, 40, 38], keys), ["A", "D♯", "E", "D"]);
  assert.deepEqual(spelledLine([40, 39, 38], keys), ["E", "E♭", "D"]);

  const passage = readPassageJson(JSON.stringify({ ...withoutKeys,
    bars: [[], [[4, 1, 3, 10], [5, 1, 3, 11]]],
    keys,
  }));
  const spell = createNoteSpeller(passage);
  assert.deepEqual(passage.notes.map(note => spell(note, keyMarkerAt(passage, note.start))), ["D", "D♯"]);
});

test("rejects invalid ticks, labels, and ordering in the shared parser", () => {
  for (const [bad, reason] of [
    [null, /array of key markers/],
    [[{ startTick: 18, tonic: "A" }], /startTick/],
    [[{ startTick: 0 }], /tonic must be a note name/],
    [[{ startTick: 0, tonic: "Eb" }], /tonic must be a note name/],
    [[{ startTick: 0, tonic: "e" }], /tonic must be a note name/],
    [[{ startTick: 0, tonic: "E♭♭" }], /tonic must be a note name/],
    [[{ startTick: 0, tonic: "A", mode: "Dorian" }], /mode must be one of/],
    [[{ startTick: 0, tonic: "A", mode: "" }], /mode must be one of/],
    [[{ startTick: 0, tonic: null, mode: "minor" }], /can't have a mode/],
    [[{ startTick: 0, label: "E minor" }], /unknown key "label"/],
    [[keys[0], keys[0]], /greater than/],
    [[{ ...keys[0], endTick: 9 }], /unknown key/],
  ]) {
    assert.throws(() => readPassageJson(JSON.stringify({ ...withoutKeys, keys: bad })), reason);
  }
  assert.throws(() => readPassageJson(example.replace('{ "startTick": 0, "tonic": "E"', '{ "startTick": 0.0, "tonic": "E"')), /startTick.*integer/);
});

test("converts and checks an evidenced key change between clicks", async () => {
  const { schemaVersion, ticksPerBeat, timeSignatures, tempos, bars, sections, ...metadata } = withoutKeys;
  const evidence = `@tempo 120 1/4 4/4
1 0 4 3 0 E1
@key 1 0 E
@key 1 3/2 A dorian
@key 1 3 -
`;
  const candidate = readPassageJson(await convertEvidence(evidence, JSON.stringify(metadata)));
  assert.deepEqual(candidate.keys, [
    { tonic: "E", label: "E", startTick: 0, startSeconds: 0 },
    { tonic: "A", mode: "dorian", label: "A Dorian", startTick: 3, startSeconds: 0.75 },
    { tonic: null, label: null, startTick: 6, startSeconds: 1.5 },
  ]);
  assert.deepEqual(checkEvidence(candidate, evidence), []);
  assert.match(checkEvidence(candidate, evidence.replace("A dorian", "A minor")).join("\n"), /expected key "A minor"/);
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
    assert.equal(run(["set-keys", id], '[{"startTick":18,"tonic":"E"}]').status, 1);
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
