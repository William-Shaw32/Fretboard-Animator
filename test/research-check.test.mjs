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
const edit = (from, to) => evidence.replace(from, to);

test("matching evidence passes", () => {
  assert.deepEqual(checkEvidence(passage, evidence), []);
  assert.deepEqual(checkEvidence(passage, evidence.replace(/\n/g, "\r\n")), []);
});

test("bars that don't add up are reported", () => {
  const problems = checkEvidence(passage, edit("1 1/2  1    - -\n", ""));
  assert.ok(problems.some((p) => p.includes("bar 1 is filled to beat 1.5, but this event starts on beat 2.5")), problems.join("\n"));
  assert.ok(checkEvidence(passage, edit("2 7/2  1/2", "2 7/2  1/4")).some((p) => p.includes("fills 3.75 of 4 beats")));
});

test("wrong onsets, lengths, positions, and pitches are reported", () => {
  // A note held through its rest has the right count and bar length, but the wrong rhythm.
  const held = checkEvidence(passage, edit("1 0    1/2  2 7  E2\n1 1/2  1    - -", "1 0    3/2  2 7  E2"));
  assert.deepEqual(held, ["evidence line 2: expected [0,6,2,7] in bar 1, JSON has [0,2,2,7]"]);
  assert.ok(checkEvidence(passage, edit("1 3/2  5/2  1 9  B2", "1 3/2  5/2  1 9  B3"))
    .includes("evidence line 4: string 1 fret 9 sounds B2, not B3"));
  assert.ok(checkEvidence(passage, edit("2 5/2  1/4  1 7", "2 5/2  1/4  2 12"))
    .some((p) => p.startsWith("evidence line 10: expected [10,1,2,12]")));
  assert.ok(checkEvidence(passage, edit("2 7/2  1/2  1 11 C#3", "2 7/2  1/2  - -"))
    .includes("bar 2: 6 attacks in the evidence, 7 in the JSON"));
});

test("off-grid values and stray bars are reported", () => {
  assert.ok(checkEvidence(passage, edit("1 1/2  1    - -", "1 1/2  2/3  - -"))
    .includes('evidence line 3: "2/3" beats is not on the 4-tick grid'));
  assert.ok(checkEvidence(passage, `${evidence}3 0 4 - -\n`)
    .includes("evidence rows for bars the JSON doesn't have: evidence line 15"));
});

test("the command prints the timeline and sets its exit code", () => {
  const dir = mkdtempSync(join(tmpdir(), "research-check-"));
  try {
    writeFileSync(join(dir, "score.json"), score);
    writeFileSync(join(dir, "evidence.txt"), evidence);
    writeFileSync(join(dir, "wrong.txt"), edit("1 3/2  5/2", "1 3/2  2"));
    const run = (...args) => spawnSync(process.execPath, [command, ...args], { encoding: "utf8" });

    const pass = run(join(dir, "score.json"), join(dir, "evidence.txt"));
    assert.equal(pass.status, 0, pass.stderr);
    assert.match(pass.stdout, /attacks: 9/);
    assert.match(pass.stdout, /'C#3'/);
    assert.match(pass.stdout, /PASS: every bar adds up/);

    const fail = run(join(dir, "score.json"), join(dir, "wrong.txt"));
    assert.equal(fail.status, 1);
    assert.match(fail.stdout, /MISMATCHES:\n.*bar 1: the evidence fills 3.5 of 4 beats/);

    const usage = run(join(dir, "score.json"));
    assert.equal(usage.status, 1);
    assert.match(usage.stderr, /Expected: research:check -- <animation\.json> <evidence\.txt>/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
