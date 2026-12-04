import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openLibrary, saveAnimation } from "../dist/library.cjs";
import { readPassageJson } from "../dist/renderer/score.js";

const v2Spec = readFileSync(new URL("../docs/json-specification-v2.md", import.meta.url), "utf8");
const example = v2Spec.match(/```json\r?\n([\s\S]*?)\r?\n```/)[1];

test("renaming a section replaces the entry in place and keeps the rest of the stored text", async () => {
  const directory = mkdtempSync(join(tmpdir(), "fretboard-rename-test-"));
  process.env.FRETBOARD_ANIMATOR_DATA_DIR = directory;
  try {
    const { animation: first } = await saveAnimation(example);
    const other = example.replace('"title": "Section marker example"', '"title": "Another"');
    await saveAnimation(other);
    const library = await openLibrary();
    try {
      const before = library.list();
      assert.deepEqual(before.map(({ title }) => title), ["Another", "Section marker example", "T-Bone Shuffle"]);

      const renamed = library.renameSection(first.id, 1, '  Riff "A" ♯ ');
      assert.notEqual(renamed.id, first.id);
      assert.equal(library.read(first.id), null);
      // Same place in the list, same metadata, new ID.
      assert.deepEqual(library.list(), [before[0], { ...before[1], id: renamed.id }, before[2]]);
      // Only the label's text changed, and the stored score still parses.
      const text = library.read(renamed.id);
      assert.equal(text, example.replace('"label": "Phrase"', '"label": "Riff \\"A\\" ♯"'));
      assert.deepEqual(readPassageJson(text).sections.map(({ label }) => label), ["Opening", 'Riff "A" ♯', "Break"]);

      // Renaming back gives back the original entry's ID.
      assert.equal(library.renameSection(renamed.id, 1, "Phrase").id, first.id);
      assert.equal(library.read(first.id), example);
    } finally {
      library.close();
    }
  } finally {
    delete process.env.FRETBOARD_ANIMATOR_DATA_DIR;
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a bad rename changes nothing, and a rename that duplicates another entry removes the old one", async () => {
  const directory = mkdtempSync(join(tmpdir(), "fretboard-rename-test-"));
  process.env.FRETBOARD_ANIMATOR_DATA_DIR = directory;
  try {
    const { animation } = await saveAnimation(example);
    const { animation: copy } = await saveAnimation(example.replace('"label": "Break"', '"label": "Ending"'));
    const library = await openLibrary();
    try {
      const before = library.list();
      for (const [index, label, reason] of [
        [0, " \t", /blank/],
        [0, "x".repeat(81), /at most 80/],
        [3, "Coda", /no section 4/],
      ]) {
        assert.throws(() => library.renameSection(animation.id, index, label), reason);
      }
      assert.throws(() => library.renameSection("0".repeat(64), 0, "Coda"), /not found/);
      assert.deepEqual(library.list(), before);

      // Renaming the last section to "Ending" makes this score identical to the copy.
      assert.equal(library.renameSection(animation.id, 2, "Ending").id, copy.id);
      assert.deepEqual(library.list().map(({ id }) => id), before.filter(({ id }) => id !== animation.id).map(({ id }) => id));
    } finally {
      library.close();
    }
  } finally {
    delete process.env.FRETBOARD_ANIMATOR_DATA_DIR;
    rmSync(directory, { recursive: true, force: true });
  }
});
