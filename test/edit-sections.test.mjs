import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openLibrary, readSectionEdits, saveAnimation, setResearch } from "../dist/library.cjs";
import { readPassageJson } from "../dist/renderer/score.js";

const v2Spec = readFileSync(new URL("../docs/json-specification/json-specification-v2.md", import.meta.url), "utf8");
const example = v2Spec.match(/```json\r?\n([\s\S]*?)\r?\n```/)[1];
const sectionsText = (text) => text.slice(text.indexOf('"sections"'), text.lastIndexOf("]") + 1);
const notesText = (text) => text.slice(0, text.indexOf('"sections"'));

async function withLibrary(run) {
  const directory = mkdtempSync(join(tmpdir(), "fretboard-sections-test-"));
  process.env.FRETBOARD_ANIMATOR_DATA_DIR = directory;
  try {
    await run();
  } finally {
    delete process.env.FRETBOARD_ANIMATOR_DATA_DIR;
    rmSync(directory, { recursive: true, force: true });
  }
}

test("editing sections replaces the entry in place and keeps the rest of the stored text", () => withLibrary(async () => {
  const { animation: first } = await saveAnimation(example);
  await saveAnimation(example.replace('"title": "Section marker example"', '"title": "Another"'));
  const library = await openLibrary();
  try {
    const before = library.list();
    assert.deepEqual(before.map(({ title }) => title), ["Another", "Section marker example"]);

    // Rename, split, and move a boundary in one edit.
    const edited = library.setSections(first.id, [
      { label: "Opening", startTick: 0 },
      { label: '  Riff "A" ♯ ', startTick: 3 },
      { label: "Riff B", startTick: 6 },
      { label: "Break", startTick: 12 },
    ]);
    assert.notEqual(edited.id, first.id);
    assert.equal(library.read(first.id), null);
    // Same place in the list, same metadata, new ID.
    assert.deepEqual(library.list(), [before[0], { ...before[1], id: edited.id }]);
    const text = library.read(edited.id);
    assert.equal(notesText(text), notesText(example));
    assert.equal(sectionsText(text), `"sections": [
    { "label": "Opening", "startTick": 0 },
    { "label": "Riff \\"A\\" ♯", "startTick": 3 },
    { "label": "Riff B", "startTick": 6 },
    { "label": "Break", "startTick": 12 }
  ]`);
    assert.deepEqual(readPassageJson(text).sections.map(({ label }) => label), ["Opening", 'Riff "A" ♯', "Riff B", "Break"]);

    // Undoing back to the original sections gives back the original entry's ID.
    const original = readPassageJson(example).sections.map(({ label, startTick }) => ({ label, startTick }));
    assert.equal(library.setSections(edited.id, original).id, first.id);
  } finally {
    library.close();
  }
}));

test("a bad edit changes nothing, and an edit that duplicates another entry keeps both", () => withLibrary(async () => {
  const { animation } = await saveAnimation(example);
  const { animation: copy } = await saveAnimation(example.replace('"label": "Break"', '"label": "Ending"'));
  const library = await openLibrary();
  try {
    const before = library.list();
    const valid = [{ label: "Opening", startTick: 0 }, { label: "Break", startTick: 12 }];
    for (const [sections, reason] of [
      [[], /at least one/],
      [null, /at least one/],
      [[{ label: " \t", startTick: 0 }], /needs a name/],
      [[{ label: "x".repeat(81), startTick: 0 }], /at most 80/],
      [[{ label: "Opening", startTick: -1 }], /invalid start/],
      [[{ label: "Opening", startTick: "0" }], /invalid start/],
      [[valid[1], valid[0]], /greater than the previous/],
      [[{ label: "End", startTick: 24 }], /startTick/],
    ]) {
      assert.throws(() => library.setSections(animation.id, sections), reason);
    }
    assert.throws(() => library.setSections("0".repeat(64), valid), /not found/);
    assert.deepEqual(library.list(), before);

    // Renaming the last section to "Ending" makes this score the same as the copy.
    const sections = readPassageJson(example).sections.map(({ label, startTick }) => ({ label, startTick }));
    sections[2].label = "Ending";
    const edited = library.setSections(animation.id, sections);
    assert.notEqual(edited.id, copy.id);
    // Both entries stay, now with the same sections.
    assert.deepEqual(readPassageJson(library.read(edited.id)).sections, readPassageJson(library.read(copy.id)).sections);
    assert.deepEqual(library.list().map(({ id }) => id), before.map(({ id }) => id === animation.id ? edited.id : id));
  } finally {
    library.close();
  }
}));

test("an animation without sections can't be given any by the player", () => withLibrary(async () => {
  const v1 = readFileSync(new URL("../docs/json-specification/json-specification-v1.md", import.meta.url), "utf8").match(/```json\r?\n([\s\S]*?)\r?\n```/)[1];
  const { animation } = await saveAnimation(v1);
  const library = await openLibrary();
  try {
    assert.throws(() => library.setSections(animation.id, [{ label: "Verse", startTick: 0 }]), /no sections to edit/);
  } finally {
    library.close();
  }
}));

test("section edits from the player are trimmed and checked before they reach the score", () => {
  assert.deepEqual(readSectionEdits([{ label: "  Verse ", startTick: 0, extra: true }]), [{ label: "Verse", startTick: 0 }]);
  assert.throws(() => readSectionEdits([{ label: 3, startTick: 0 }]), /needs a name/);
  assert.throws(() => readSectionEdits([{ label: "Verse", startTick: 1.5 }]), /invalid start/);
});

test("the researched sections stay as saved while the player edits them", () => withLibrary(async () => {
  const { animation } = await saveAnimation(example);
  const original = readPassageJson(example).sections.map(({ label, startTick }) => ({ label, startTick }));
  const library = await openLibrary();
  try {
    assert.deepEqual(library.researched(animation.id).sections, original);
    const edited = library.setSections(animation.id, [{ label: "Everything", startTick: 0 }]);
    assert.deepEqual(library.researched(edited.id).sections, original);
    // Resetting to them gives back the original entry.
    assert.equal(library.setSections(edited.id, library.researched(edited.id).sections).id, animation.id);
  } finally {
    library.close();
  }
}));

test("set-research changes what resets go back to, and nothing else", () => withLibrary(async () => {
  const { animation } = await saveAnimation(example);
  const original = readPassageJson(example).sections.map(({ label, startTick }) => ({ label, startTick }));
  const research = example.replace(`"label": "${original[0].label}"`, '"label": "Researched name"');
  assert.notEqual(research, example);
  assert.deepEqual(await setResearch(animation.id, research), { status: "updated", animation: JSON.parse(JSON.stringify(animation)) });
  assert.equal((await setResearch(animation.id, research)).status, "unchanged");
  const library = await openLibrary();
  try {
    assert.equal(library.researched(animation.id).sections[0].label, "Researched name");
    // What plays is unchanged.
    assert.equal(library.read(animation.id), example);
    assert.deepEqual(library.list().map(({ id }) => id), [animation.id]);
  } finally {
    library.close();
  }
  // Anything besides sections and tempo BPMs must match the saved score.
  await assert.rejects(setResearch(animation.id, example.replace('"title": "Section marker example"', '"title": "Other"')),
    /must match the saved one/);
  await assert.rejects(setResearch("0".repeat(64), example), /not found/);
}));
