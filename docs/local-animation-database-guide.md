# Local Animation Database Guide

Codex and Claude Code use this workflow when the user asks them to work with the Fretboard Animator library. Each library entry is one animation. A song can have several entries for different sections, instruments, or recordings. Use the full title, artist, and section to identify an entry, then use its ID for operations on that entry.

## Use the same library as the app

Run commands from the Fretboard Animator checkout that launches the user's app. The default database is `.library/library.sqlite` in that checkout. If the app was launched with `FRETBOARD_ANIMATOR_DATA_DIR`, use the same absolute data directory for the commands. Use a separate directory through this variable for tests. The database and its SQLite sidecar files stay local and are ignored by Git.

Use Node.js 24 and `npm.cmd` on Windows. Run `npm.cmd run build` if `dist/` is missing or the source has changed. The app can stay open during library changes. It refreshes the list about every 1.5 seconds and keeps the current animation loaded while the list updates.

## Add an animation

Research the passage by following the [Research Guide](research-guide.md) before encoding it, and keep referring back to it at each step. Don't save an animation whose pitches, rhythm, or tempo aren't backed by a source.

1. If the user asks to reuse an animation already made in chat, recover the actual event data from the saved visualization or its source files. When several drafts exist, compare with the version the user saw. Preserve note order, onset, duration, string, fret, and tuning. Report any playback detail the [JSON Specification](json-specification/json-specification-v1.md) cannot represent, such as per-note attack volume.
2. Produce one valid score as UTF-8 JSON without a BOM, up to 8 MiB. If a scratch file helps, write it under `.verify/`, creating that ignored directory if needed. Keep the source recording range as a label. The score's bars and tempo determine playback duration.
3. Pass the JSON to the validated save command on standard input. On Windows this PowerShell example lets `cmd.exe` forward the original file bytes, including pitch symbols and accented names.

   ```powershell
   cmd.exe /d /c 'npm.cmd run --silent library:save < .verify\animation.json'
   ```

4. Check the exit code and parse the result. `saved` means a new entry was added. `already-saved` means the same decoded score already exists. Both results include its ID and display metadata. A nonzero exit code means the save failed. Read the diagnostic and correct the score if the intended values are known. Use `npm.cmd run --silent library:list` to verify the ID appears in the intended library.

Use the library commands for every database operation: `library:save`, `library:replace`, `library:set-research`, `library:set-keys`, `library:list`, `library:read`, `library:remove`, and `library:compact`. Don't open the SQLite file directly. If an operation has no command yet, add one to `src/library-command.cts` with a test rather than running a one-off script.

Use the save command only for a new animation. It validates the score before writing and keeps the original JSON text. Whitespace and object key order alone leave the ID unchanged. Changes to the decoded score, including metadata, create a separate entry. Tell the user the title and section that were saved, or that the entry was already present.

## Revise an animation in place

The library lists animations in the order they were first added, and the app's "Recently added" sort follows that order. Saving a revision as a new entry and removing the old one moves the animation to the top, as if it were new. So for every change to an existing animation, such as a correction, an expansion, more sections, or a format upgrade, use the replace command. It validates the revised score the same way as save and writes it into the old entry's place:

```powershell
cmd.exe /d /c 'npm.cmd run --silent library:replace -- <ID> < .verify\animation.json'
```

On success it prints `{"status":"replaced","previous":{...},"animation":{...}}`. The animation gets the ID of its new content, so list the library again rather than reusing the old ID. The status is `unchanged` when the revision decodes to the same score. The command fails and changes nothing if the old ID isn't in the library, the revised score is invalid, or the revised score is already saved as another entry. Save a copy with `library:read <ID> --out` first if the old version might be wanted back.

The user can rename, split, delete, and move an animation's [section markers](json-specification/json-specification-v2.md) in the app, and change the BPM of any of its tempos. An edit rewrites only the `sections` array or that one BPM in the stored text and replaces the entry in place, so the entry's ID changes. A saved tempo may therefore be the user's choice rather than the researched one. The library also keeps each entry's researched score, as `library:save` or `library:replace` last wrote it, and the app can reset tempos and sections to it. An edit that makes an entry the same as another entry keeps both, each with its own researched copy, and gives the edited one an ID derived from its content's. A replacement becomes the new researched score. List the library again rather than reusing an ID from before an edit.

To change only what the app's resets go back to, without changing what the animation plays, pipe a score to `library:set-research`:

```powershell
cmd.exe /d /c 'npm.cmd run --silent library:set-research -- <ID> < .verify\research.json'
```

The score must match the saved one apart from its section markers and tempo BPMs. The entry keeps its ID and place in the list. It prints `{"status":"updated","animation":{...}}`, or `unchanged` when the researched copy already matched. Use it when the stored score holds the user's edits but the researched values were lost, such as edits made before the library kept a researched copy.

To update only the researched key markers on a v3 animation, use `library:set-keys`. Pipe a JSON array of [key markers](json-specification/json-specification-v3.md#key-marker) to it. The command validates and updates the playable and researched copies together, preserving their tempos, sections, and notes and keeping the entry in place. Verify the resulting ID and score the same way as a replacement.

```powershell
cmd.exe /d /c 'npm.cmd run --silent library:set-keys -- <ID> < .verify\keys.json'
```

## Find and read a saved animation

Run `npm.cmd run --silent library:list`. It returns a JSON array, newest first, with the ID, title, artist, instrument, section, and optional performer and recording range. Match enough metadata to distinguish the requested recording or section. If multiple entries still match, ask which one the user means before removing or replacing any of them.

For the full score, use `library:read` with the full ID. Write it to a file with `--out`. PowerShell's own `>` redirection re-encodes text, so don't use it to capture a score.

```powershell
npm.cmd run --silent library:read -- <ID> --out .verify\animation.json
```

Without `--out`, the command prints the stored JSON text unchanged. A missing ID exits with a nonzero code. Use the raw score for playback checks, combinations, and restores.

## Combine or replace animations

For consecutive sections, read the saved scores and confirm their order. Check the format version, recording, instrument, tuning and physical string order, fret count, and timing grid before concatenating their `bars` arrays. Resolve differences that affect interpretation from the source and report any judgment calls. The v1 and v2 formats keep one tempo and measure length through the combined animation. For [v3](json-specification/json-specification-v3.md), preserve each excerpt's active meter, tempo, and tonal center at its join. Add the preceding bar count to its meter entries and the preceding cumulative tick count to its tempo, section, and key entries. If an excerpt opens with an unknown key after a known one, clear the key at the join. For [v2 section markers](json-specification/json-specification-v2.md), add the preceding tick count to each marker's `startTick`. Preserve playback order.

Give the combined entry a section label and approximate recording range that describe the whole excerpt. Verify the joined measure and note counts, and that the second section begins at the first section's end without introducing extra time. Save and verify the combined entry first. Keep the originals unless the user asks to remove them. If the user asks for the combination to take the originals' place, replace the earliest-added original with the combined score, so it keeps that place, and then remove the other originals.

For a correction or replacement, use the replace command with the exact old ID, then list the library and verify the revised entry. If it reports `unchanged`, the existing entry already contains the requested score.

## Remove an animation

Remove only when the user asks. Resolve the exact ID with `library:list` and check the title, artist, and section. If the user might want the score back, save a copy first with `library:read <ID> --out`. Then pass one or more confirmed IDs to `library:remove`.

```powershell
npm.cmd run --silent library:remove -- <ID> [<ID> ...]
```

The removal is all or nothing. If any ID is malformed, repeated, or not in the library, the command exits with a nonzero code and removes nothing. On success it prints `{"status":"removed","animations":[...]}` with the summary of each removed entry. Run `library:list` again to confirm the IDs are gone. After a combination or replacement, verify that the new ID is still present. To restore a removed score, pass its saved copy to `library:save`; it gets the same ID as before. A new library starts empty.

Removal hides an animation from the app and the commands, but SQLite keeps its old bytes in the file's free space and log until they are overwritten. When the user wants a removed animation erased completely, run the compact command afterwards. It rebuilds the database file and empties its log, then prints `{"status":"compacted","animations":<count kept>}`. If the app holds the library open, the command fails and asks you to close the app and run it again.

```powershell
npm.cmd run --silent library:compact
```
