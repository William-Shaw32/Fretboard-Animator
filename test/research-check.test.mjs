import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkEvidence } from "../dist/research-check.cjs";
import { readPassageJson } from "../dist/renderer/score.js";

const command = fileURLToPath(new URL("../dist/research-check.cjs", import.meta.url));

// Ramble On, bass entry, bars 1 and 4, as saved and as read from the published transcriptions.
const score = JSON.stringify({
  schemaVersion: 1, title: "Ramble On", artist: "Led Zeppelin", instrument: "Bass", section: "Bass entry, bars 1 and 4", fretCount: 20,
  tuning: [{ name: "G", midi: 43 }, { name: "D", midi: 38 }, { name: "A", midi: 33 }, { name: "E", midi: 28 }],
  bpm: 98, beatsPerBar: 4, ticksPerBeat: 4,
  bars: [
    [[0, 2, 2, 7], [6, 10, 1, 9]],
    [[2, 2, 1, 11], [6, 2, 1, 9], [10, 1, 1, 7], [11, 1, 1, 9], [12, 1, 1, 11], [13, 1, 0, 9], [14, 2, 1, 11]],
  ],
});
const evidence = `# bar offset length string fret pitch
@tempo 98 1/4 4/4
1 0    1/2  2 7  E2
1 1/2  1    - -
1 3/2  5/2  1 9  B2
2 0    1/2  - -
2 1/2  1/2  1 11 C#3
2 1    1/2  - -
2 3/2  1/2  1 9  B2
2 2    1/2  - -
2 5/2  1/4  1 7  A2
2 11/4 1/4  1 9  B2
2 3    1/4  1 11 C#3
2 13/4 1/4  0 9  E3
2 7/2  1/2  1 11 C#3
`;
const passage = readPassageJson(score);
const wrongTempoScore = JSON.stringify({ ...JSON.parse(score), bpm: 102 });
const edit = (from, to) => evidence.replace(from, to);

test("matching evidence passes", () => {
  assert.deepEqual(checkEvidence(passage, evidence), []);
  assert.deepEqual(checkEvidence(passage, evidence.replace(/\n/g, "\r\n")), []);
  assert.deepEqual(checkEvidence(passage, `\n${evidence}`), []);
});

test("sourced tempo catches a wrong playback speed with matching beat-space events", () => {
  const problems = checkEvidence(readPassageJson(wrongTempoScore), evidence);
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.match(problems[0], /\b98\b.*BPM.*\b102\b/i);
});

test("the tempo beat and meter determine beats per bar", () => {
  const compoundScore = readPassageJson(JSON.stringify({
    ...JSON.parse(score), bpm: 80.5, beatsPerBar: 2, ticksPerBeat: 3,
    bars: [[[0, 1, 3, 0], [5, 1, 3, 3]]],
  }));
  const compoundEvidence = `@tempo 80.5 3/8 6/8
1 0   1/3 3 0 E1
1 1/3 4/3 - -
1 5/3 1/3 3 3 G1
`;
  assert.deepEqual(checkEvidence(compoundScore, compoundEvidence), []);
  for (const meterAndBeat of ["1/4 6/8", "3/8 9/8", "1/2 6/8"]) {
    const problems = checkEvidence(compoundScore, compoundEvidence.replace("3/8 6/8", meterAndBeat));
    assert.ok(problems.some(problem => /beat|meter/i.test(problem)), problems.join("\n"));
  }
});

test("evidence requires one valid tempo header before its event rows", () => {
  const header = "@tempo 98 1/4 4/4\n";
  for (const invalid of [
    evidence.replace(header, ""),
    evidence.replace(header, header.repeat(2)),
    evidence.replace(header, "") + header,
    evidence.replace(header, "@tempo 0 1/4 4/4\n"),
    evidence.replace(header, "@tempo 9.8e1 1/4 4/4\n"),
    evidence.replace(header, "@tempo 98 1/0 4/4\n"),
    evidence.replace(header, "@tempo 98 1/4 0/4\n"),
    evidence.replace(header, "@tempo 98 1/4\n"),
  ]) {
    const problems = checkEvidence(passage, invalid);
    assert.ok(problems.some(problem => /@tempo|tempo header/i.test(problem)), problems.join("\n"));
  }
});

test("bars that don't add up are reported", () => {
  const problems = checkEvidence(passage, edit("1 1/2  1    - -\n", ""));
  assert.ok(problems.some((p) => p.includes("bar 1 is filled to beat 1.5, but this event starts on beat 2.5")), problems.join("\n"));
  assert.ok(checkEvidence(passage, edit("2 7/2  1/2", "2 7/2  1/4")).some((p) => p.includes("fills 3.75 of 4 beats")));
});

test("wrong onsets, lengths, positions, and pitches are reported", () => {
  // A note held through its rest has the right count and bar length, but the wrong rhythm.
  const held = checkEvidence(passage, edit("1 0    1/2  2 7  E2\n1 1/2  1    - -", "1 0    3/2  2 7  E2"));
  assert.deepEqual(held, ["evidence line 3: expected [0,6,2,7] in bar 1, JSON has [0,2,2,7]"]);
  assert.ok(checkEvidence(passage, edit("1 3/2  5/2  1 9  B2", "1 3/2  5/2  1 9  B3"))
    .includes("evidence line 5: string 1 fret 9 sounds B2, not B3"));
  assert.ok(checkEvidence(passage, edit("2 5/2  1/4  1 7", "2 5/2  1/4  2 12"))
    .some((p) => p.startsWith("evidence line 11: expected [10,1,2,12]")));
  assert.ok(checkEvidence(passage, edit("2 7/2  1/2  1 11 C#3", "2 7/2  1/2  - -"))
    .includes("bar 2: 6 attacks in the evidence, 7 in the JSON"));
});

test("off-grid values and stray bars are reported", () => {
  assert.ok(checkEvidence(passage, edit("1 1/2  1    - -", "1 1/2  2/3  - -"))
    .includes('evidence line 4: "2/3" beats is not on the 4-tick grid'));
  assert.ok(checkEvidence(passage, `${evidence}3 0 4 - -\n`)
    .includes("evidence rows for bars the JSON doesn't have: evidence line 16"));
});

// The same bars with two section markers: one on the first downbeat, one an eighth into bar 2 (tick 16 + 2).
const sectionedScore = JSON.stringify({ ...JSON.parse(score), schemaVersion: 2,
  sections: [{ label: "Bass Entry", startTick: 0 }, { label: "Fill  Answer", startTick: 18 }] });
const sectioned = readPassageJson(sectionedScore);
const sectionEvidence = `${evidence}@section 1 0 Bass Entry\n@section 2 1/2 Fill Answer\n`;

test("section rows match the JSON markers", () => {
  assert.deepEqual(checkEvidence(sectioned, sectionEvidence), []);
  // Sections may sit anywhere after the header, and a v1 score with no sections needs no rows.
  assert.deepEqual(checkEvidence(sectioned, evidence.replace("1 0 ", "@section 1 0 Bass Entry\n@section 2 1/2 Fill Answer\n1 0 ")), []);
  assert.deepEqual(checkEvidence(passage, evidence), []);
});

test("misplaced, mislabelled, missing, and extra sections are reported", () => {
  assert.deepEqual(checkEvidence(sectioned, sectionEvidence.replace("@section 2 1/2", "@section 2 1")),
    ['evidence line 17: expected section "Fill Answer" at bar 2 beat 2 (tick 20), JSON has "Fill  Answer" at bar 2 beat 1.5 (tick 18)']);
  assert.ok(checkEvidence(sectioned, sectionEvidence.replace("Fill Answer", "Fill"))
    .some((p) => p.includes('expected section "Fill" at bar 2 beat 1.5')));
  assert.deepEqual(checkEvidence(sectioned, evidence), ["the JSON has 2 section markers, but the evidence has no @section rows"]);
  assert.ok(checkEvidence(sectioned, sectionEvidence.replace("@section 2 1/2 Fill Answer\n", ""))
    .includes('JSON section 2: "Fill  Answer" at bar 2 beat 1.5 (tick 18) has no @section row in the evidence'));
  assert.ok(checkEvidence(passage, sectionEvidence).some((p) => p.includes("JSON has nothing")));
  assert.ok(checkEvidence(sectioned, sectionEvidence.replace("@section 2 1/2", "@section 3 0")).some((p) => p.includes("@section needs a bar")));
  assert.ok(checkEvidence(sectioned, sectionEvidence.replace("@section 2 1/2", "@section 2 4")).some((p) => p.includes("inside its bar")));
  assert.ok(checkEvidence(sectioned, sectionEvidence.replace("@section 2 1/2 Fill Answer", "@section 2 1/2")).some((p) => p.includes("@section needs")));
});

test("v3 checks the written meter and explicit tempo changes on a variable bar grid", () => {
  const { bpm, beatsPerBar, ...oldScore } = JSON.parse(score);
  const versionThree = {
    ...oldScore, schemaVersion: 3, ticksPerBeat: 2, bars: [[], [], []],
    timeSignatures: [
      { bar: 1, numerator: 4, denominator: 4, beatUnit: "1/4" },
      { bar: 2, numerator: 3, denominator: 4, beatUnit: "1/4" },
      { bar: 3, numerator: 6, denominator: 8, beatUnit: "3/8" },
    ],
    tempos: [{ startTick: 0, bpm: 120, beatUnit: "1/4" }, { startTick: 15, bpm: 90, beatUnit: "1/8" }],
    sections: [{ label: "Final", startTick: 16 }],
  };
  const v3 = readPassageJson(JSON.stringify(versionThree));
  const timedEvidence = `@tempo 120 1/4 4/4
@meter 2 3/4 1/4
@meter 3 6/8 3/8
@tempo-change 3 1/2 90 1/8
@section 3 1 Final
1 0 4 - -
2 0 3 - -
3 0 2 - -
`;
  assert.deepEqual(checkEvidence(v3, timedEvidence), []);
  assert.deepEqual(checkEvidence(v3, timedEvidence.replace("90 1/8", "90 2/16")), []);
  assert.match(checkEvidence(v3, timedEvidence.replace("3/4 1/4", "6/8 1/4"))[0], /expected 6\/8.*JSON has 3\/4/);
  assert.match(checkEvidence(v3, timedEvidence.replace("90 1/8", "90 1/4"))[0], /expected 90 BPM \(1\/4\)/);
  assert.match(checkEvidence(v3, timedEvidence.replace("3 1/2 90", "3 1 90"))[0], /expected .*tick 16.*JSON has .*tick 15/);
  assert.match(checkEvidence(v3, timedEvidence.replace("@tempo-change 3 1/2 90 1/8\n", ""))[0], /no matching tempo row/);
});

test("the command prints the timeline and sets its exit code", () => {
  const dir = mkdtempSync(join(tmpdir(), "research-check-"));
  try {
    writeFileSync(join(dir, "score.json"), score);
    writeFileSync(join(dir, "wrong-tempo.json"), wrongTempoScore);
    writeFileSync(join(dir, "evidence.txt"), evidence);
    writeFileSync(join(dir, "wrong.txt"), edit("1 3/2  5/2", "1 3/2  2"));
    const run = (...args) => spawnSync(process.execPath, [command, ...args], { encoding: "utf8" });

    const pass = run(join(dir, "score.json"), join(dir, "evidence.txt"));
    assert.equal(pass.status, 0, pass.stderr);
    assert.match(pass.stdout, /attacks: 9/);
    assert.match(pass.stdout, /'C#3'/);
    assert.match(pass.stdout, /PASS:/);

    const fail = run(join(dir, "score.json"), join(dir, "wrong.txt"));
    assert.equal(fail.status, 1);
    assert.match(fail.stdout, /MISMATCHES:\n.*bar 1: the evidence fills 3.5 of 4 beats/);

    const wrongTempo = run(join(dir, "wrong-tempo.json"), join(dir, "evidence.txt"));
    assert.equal(wrongTempo.status, 1, wrongTempo.stderr);
    assert.match(wrongTempo.stdout, /MISMATCHES:\n.*\b98\b.*BPM.*\b102\b/i);

    const usage = run(join(dir, "score.json"));
    assert.equal(usage.status, 1);
    assert.match(usage.stderr, /Expected: research:check -- <animation\.json> <evidence\.txt>/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
