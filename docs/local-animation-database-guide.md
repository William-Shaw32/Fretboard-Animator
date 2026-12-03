# Local Animation Database Guide

Codex and Claude Code use this workflow when the user asks them to work with the Fretboard Animator library. Each library entry is one animation. A song can have several entries for different sections, instruments, or recordings. Use the full title, artist, and section to identify an entry, then use its ID for operations on that entry.

## Use the same library as the app

Run commands from the Fretboard Animator checkout that launches the user's app. The default database is `.library/library.sqlite` in that checkout. If the app was launched with `FRETBOARD_ANIMATOR_DATA_DIR`, use the same absolute data directory for the commands. Use a separate directory through this variable for tests. The database and its SQLite sidecar files stay local and are ignored by Git.

Use Node.js 24 and `npm.cmd` on Windows. Run `npm.cmd run build` if `dist/` is missing or the source has changed. The app can stay open during library changes. It refreshes the list about every 1.5 seconds and keeps the current animation loaded while the list updates.

## Add an animation

1. If the user asks to reuse an animation already made in chat, recover the actual event data from the saved visualization or its source files. When several drafts exist, compare with the version the user saw. Preserve note order, onset, duration, string, fret, and tuning. Report any playback detail the [JSON Specification](json-specification-v1.md) cannot represent, such as per-note attack volume.
2. Produce one valid score as UTF-8 JSON without a BOM, up to 8 MiB. If a scratch file helps, write it under `.verify/`, creating that ignored directory if needed. Keep the source recording range as a label. The score's bars and tempo determine playback duration.
3. Pass the JSON to the validated save command on standard input. On Windows this PowerShell example lets `cmd.exe` forward the original file bytes, including pitch symbols and accented names.

   ```powershell
   cmd.exe /d /c 'npm.cmd run --silent library:save < .verify\animation.json'
   ```

4. Check the exit code and parse the result. `saved` means a new entry was added. `already-saved` means the same decoded score already exists. Both results include its ID and display metadata. A nonzero exit code means the save failed. Read the diagnostic and correct the score if the intended values are known. Use `npm.cmd run --silent library:list` to verify the ID appears in the intended library.

Always use the save command for additions and edits. It validates the score before writing and keeps the original JSON text. Whitespace and object key order alone leave the ID unchanged. Changes to the decoded score, including metadata, create a separate entry. Tell the user the title and section that were saved, or that the entry was already present.

## Find and read a saved animation

Run `npm.cmd run --silent library:list`. It returns a JSON array, newest first, with the ID, title, artist, instrument, section, and optional performer and recording range. Match enough metadata to distinguish the requested recording or section. If multiple entries still match, ask which one the user means before removing or replacing any of them.

For the full score, use the library module's `read(id)` method. It returns the stored JSON text or `null` if the ID is absent. Use the raw score for playback checks, combinations, and restores.

```powershell
$animationId = '<ID from library:list>'
@'
import { openLibrary } from './dist/library.cjs';

const library = await openLibrary();
try {
  const text = library.read(process.argv[2]);
  if (text === null) throw new Error('Animation ID was not found.');
  process.stdout.write(text);
} finally {
  library.close();
}
'@ | node --disable-warning=ExperimentalWarning --input-type=module - $animationId
```

## Combine or replace animations

For consecutive sections, read the saved scores and confirm their order. Check that the format version, recording, instrument, tuning and physical string order, fret count, tempo, and timing grid agree before concatenating their `bars` arrays. If a difference affects interpretation, resolve it from the source or ask the user before proceeding. Version 1 uses one tempo and meter for the combined animation.

Give the combined entry a section label and approximate recording range that describe the whole excerpt. Verify the joined measure and note counts, and that the second section begins at the first section's end without introducing extra time. Save and verify the combined entry first. Keep the originals unless the user asks to remove them.

For a correction, save and verify the revised score first. If the user asked for a replacement, remove the exact old entry after checking that the new and old IDs differ. If the save resolves to the old ID, the existing entry already contains the requested score.

## Remove an animation

The current CLI has `save` and `list`. For an explicitly requested removal, use a targeted SQLite transaction. Resolve the exact ID with `library:list` and check the title, artist, and section. The operation below is for database schema version 1 and one confirmed ID. For a group of confirmed IDs, check that every requested row exists and that the deletion count matches the number of IDs before committing the transaction.

```powershell
$animationId = '<confirmed ID from library:list>'
@'
import { existsSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const id = process.argv[2];
if (!/^[0-9a-f]{64}$/.test(id ?? '')) throw new Error('Expected a full animation ID.');
const directory = process.env.FRETBOARD_ANIMATOR_DATA_DIR ?? resolve('.library');
if (!isAbsolute(directory)) throw new Error('Expected an absolute data directory.');
const file = join(directory, 'library.sqlite');
if (!existsSync(file)) throw new Error('The existing library was not found.');

const db = new DatabaseSync(file, { timeout: 5_000 });
try {
  if (db.prepare('PRAGMA user_version').get().user_version !== 1) {
    throw new Error('Unsupported library database version for this procedure.');
  }
  db.exec('BEGIN IMMEDIATE');
  const row = db.prepare('SELECT summary FROM animations WHERE id = ?').get(id);
  if (!row) throw new Error('Animation ID was not found.');
  const { changes } = db.prepare('DELETE FROM animations WHERE id = ?').run(id);
  if (Number(changes) !== 1) throw new Error('Expected to remove exactly one animation.');
  db.exec('COMMIT');
  console.log(JSON.stringify({ status: 'removed', animation: JSON.parse(row.summary) }));
} catch (error) {
  if (db.isTransaction) db.exec('ROLLBACK');
  throw error;
} finally {
  db.close();
}
'@ | node --disable-warning=ExperimentalWarning --input-type=module - $animationId
```

Run `npm.cmd run --silent library:list` again to confirm the ID is gone. After a combination or replacement, verify that the new ID is still present. If the user might want to restore a score, retain its original JSON in local scratch before removal and restore it through `library:save`. Opening an existing library does not re-add the bundled sample after it has been removed.
