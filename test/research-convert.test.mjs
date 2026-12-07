import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { convertEvidence } from "../dist/research-convert.cjs";
import { readPassageJson } from "../dist/renderer/score.js";

const metadata = JSON.stringify({
  title: "Compound meter example", artist: "Fretboard Animator", instrument: "Bass",
  section: "Two bars", fretCount: 20,
  tuning: [{ name: "G", midi: 43 }, { name: "D", midi: 38 }, { name: "A", midi: 33 }, { name: "E", midi: 28 }],
});
const rows = `@tempo 80.5 3/8 6/8
1 0    2/6   3 0 E1
1 1/3  2/3   - -
1 1    0.25  2 2 B1
1 5/4  3/4   - -
2 0    2     - -
`;

test("converts mixed subdivisions and an off-grid section, preserving a silent bar", async () => {
  const evidence = `${rows}@section 1 0 Start\n@section 2 1/5 Silent break\n`;
  const candidate = await convertEvidence(evidence, metadata);
  assert.equal(await convertEvidence(evidence, metadata), candidate);
  const { schemaVersion, timeSignatures, tempos, ticksPerBeat, bars, sections } = JSON.parse(candidate);
  assert.equal(schemaVersion, 3);
  assert.deepEqual(timeSignatures, [{ bar: 1, numerator: 6, denominator: 8, beatUnit: "3/8" }]);
  assert.deepEqual(tempos, [{ startTick: 0, bpm: 80.5, beatUnit: "3/8" }]);
  assert.equal(ticksPerBeat, 60);
  assert.deepEqual(bars, [[[0, 20, 3, 0], [60, 15, 2, 2]], []]);
  assert.deepEqual(sections, [{ label: "Start", startTick: 0 }, { label: "Silent break", startTick: 132 }]);
  const passage = readPassageJson(candidate);
  assert.ok(Math.abs(passage.sections[1].startSeconds - 132 * (60 / 80.5 / 60)) < 1e-12);
});

test("preserves the time signature and smallest exact grid without sections", async () => {
  const candidate = await convertEvidence(rows.replace("80.5", "0.0000001"), metadata);
  assert.match(candidate, /"bpm": 0\.0000001,/);
  assert.equal(JSON.parse(candidate).schemaVersion, 3);
  assert.equal(Object.hasOwn(JSON.parse(candidate), "sections"), false);
  const passage = readPassageJson(candidate);
  assert.equal(passage.ticksPerBeat, 12);
  assert.deepEqual(passage.bars, [[[0, 4, 3, 0], [12, 3, 2, 2]], []]);
  assert.deepEqual(passage.sections, []);
});

test("converts meter, tempo, and sections on the cumulative grid", async () => {
  const evidence = `@tempo 120 1/4 4/4
1 0 4 3 0 E1
@meter 2 6/8 3/8
2 0 1 2 2 B1
2 1 1 - -
@tempo-change 2 1/2 60 3/8
@section 2 1 Compound section
@meter 3 3/4 1/4
3 0 3 - -
`;
  const candidate = await convertEvidence(evidence, metadata);
  const { timeSignatures, tempos, ticksPerBeat, sections } = JSON.parse(candidate);
  assert.equal(ticksPerBeat, 2);
  assert.deepEqual(timeSignatures, [
    { bar: 1, numerator: 4, denominator: 4, beatUnit: "1/4" },
    { bar: 2, numerator: 6, denominator: 8, beatUnit: "3/8" },
    { bar: 3, numerator: 3, denominator: 4, beatUnit: "1/4" },
  ]);
  assert.deepEqual(tempos, [{ startTick: 0, bpm: 120, beatUnit: "1/4" }, { startTick: 9, bpm: 60, beatUnit: "3/8" }]);
  assert.deepEqual(sections, [{ label: "Compound section", startTick: 10 }]);
  const passage = readPassageJson(candidate);
  assert.equal(passage.notes[1].start, 2);
  assert.equal(passage.notes[1].end, 2.875);
  assert.equal(passage.sections[0].startSeconds, 2.875);
  assert.ok(Math.abs(passage.duration - 5.875) < 1e-12);
});

test("a compound click beat may differ from the opening tempo beat", async () => {
  const candidate = await convertEvidence(rows.replace("80.5 3/8 6/8", "120 1/4 6/8 3/8"), metadata);
  assert.equal(readPassageJson(candidate).duration, 3);
});

test("rejects ambiguous or unrepresentable evidence without adjusting the notes", async () => {
  await assert.rejects(convertEvidence(rows.replace("3 0 E1", "3 0 F1"), metadata), /sounds E1, not F1/);
  await assert.rejects(convertEvidence(rows.replace("1 1/3  2/3   - -\n", ""), metadata), /filled to beat/);
  await assert.rejects(convertEvidence(rows.replace("2 0    2", "3 0    2"), metadata), /in order without gaps/);
  await assert.rejects(convertEvidence(`${rows}@section 2 2 End\n`, metadata), /inside one of the evidence bars/);
  await assert.rejects(convertEvidence(`${rows}@section 1 1/9007199254740992 Too fine\n`, metadata), /exact tick grid/);
  await assert.rejects(convertEvidence(`${rows}@tempo-change 2 2 100 1/4\n`, metadata), /tempo must start inside/);
  await assert.rejects(convertEvidence(`${rows}@tempo-change 1 0 100 1/4\n`, metadata), /later position/);
  await assert.rejects(convertEvidence(`${rows}@meter 3 3/4 1/4\n`, metadata), /meter change must start inside/);
  await assert.rejects(convertEvidence(`${rows}@meter 1 3/4 1/4\n`, metadata), /later bar/);
  await assert.rejects(convertEvidence(rows, metadata.replace(/^\{/, '{"bpm": 100,')), /Remove bpm from the metadata/);
});

test("the CLI only writes a validated candidate and preserves an existing file", () => {
  const directory = mkdtempSync(join(tmpdir(), "research-convert-"));
  try {
    const evidenceFile = join(directory, "evidence.txt");
    const metadataFile = join(directory, "metadata.json");
    const candidateFile = join(directory, "candidate.json");
    const command = fileURLToPath(new URL("../dist/research-convert.cjs", import.meta.url));
    const run = () => spawnSync(process.execPath, [command, evidenceFile, metadataFile, candidateFile], { encoding: "utf8" });

    writeFileSync(metadataFile, metadata);
    writeFileSync(evidenceFile, rows.replace("3 0 E1", "3 0 F1"));
    const invalid = run();
    assert.equal(invalid.status, 1, invalid.stderr);
    assert.match(invalid.stderr, /sounds E1, not F1/);
    assert.equal(existsSync(candidateFile), false);

    writeFileSync(evidenceFile, rows);
    const valid = run();
    assert.equal(valid.status, 0, valid.stderr);
    const candidate = readFileSync(candidateFile, "utf8");
    assert.equal(readPassageJson(candidate).notes.length, 2);
    assert.equal(run().status, 1);
    assert.equal(readFileSync(candidateFile, "utf8"), candidate);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
