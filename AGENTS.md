# Fretboard Animator — agent guide

This repo is developed by both Claude Code and ChatGPT/Codex. Either assistant may have made the last change, so read this guide, then check `git status` and `git log` before editing. Never discard or overwrite uncommitted work you didn't make.

## What it is

An offline Windows desktop app (Electron + TypeScript) that stores guitar and bass passages in a local library and plays them as synchronized fretboard animations with synthesized audio. Codex and Claude Code generate the animation JSON and save it through the same local command. Personal use first.

## Run and build

- Launch: Ctrl+Shift+B in VS Code, or `npm.cmd start` (build + launch).
- Build only: `npm.cmd run build`. This runs two `tsc` passes (main, renderer) and then `scripts/copy-renderer.mjs`, which copies the non-TS renderer files (HTML, CSS, JSON) into `dist/`.
- Run the Parser and library tests with `npm.cmd test`.
- Use Node.js 24 for the local library command and tests. In PowerShell, invoke npm as `npm.cmd`.
- `.verify/` holds local scratch: verification scripts, screenshots, and test profiles. It is gitignored. Don't commit it, and don't rely on it existing.

## Layout

- `src/main.cts`: Electron main process. It serves the renderer from a custom `app://fretboard/` protocol with a strict CSP, cancels all http/https requests, and denies all permissions. Keep it offline: no CDNs, remote fonts, or network calls.
- `src/research-check.cts`: the `research:check` command, which compares a candidate animation with its evidence table (see the Research Guide).
- `src/preload.cts`: the renderer's narrow library bridge: list, read, replace a saved animation's sections, set the BPMs of its tempos in one save (20 to 300, at most two decimals, or back to the researched BPM), and read its researched tempos and sections. The main process rewrites only that array or those numbers and validates the result with the Parser before saving it.
- `src/library.cts`: SQLite library used by the desktop app and command. Each entry also keeps a researched copy of its score, as `library:save` or `library:replace` last wrote it. Edits in the app never change it, so the app can reset tempos and sections to it.
- `src/library-command.cts`: the local commands for saving, replacing, listing, reading, removing, and compacting animations, and for setting the researched copy the app's resets go back to (`npm.cmd run --silent library:<command>`). `replace` revises an animation in its place, so the list keeps the order animations were first added in.
- `src/renderer/score.ts`: the Parser. Its `readPassageJson` entry point validates score JSON text and converts it to timed notes.
- `src/renderer/audio.ts`: renders the whole passage into one AudioBuffer. The Web Audio clock is the single playback clock, and highlights read their position from it. The metronome is a second buffer with one click per beat, accented on each bar's first beat by default. Its options can click every half beat (with quieter in-between clicks) or every other beat, and accent every 2 to 12 audible clicks from the start, the quieter in-between ones included, (for a part that cycles against the barlines, like Kashmir's riff in 3 over 4) or not at all. It starts with the notes at the same time and position, so it stays sample-aligned. Toggling it only changes its gain, and changing its options swaps in a new click track at the same position. The notes pass through one more gain stage, the instrument volume, and the clicks through their own, the metronome volume. A loop repeats with Web Audio's own looping on both buffers at the same points, so the clicks stay on the notes' samples through every pass, and the notes fade for a few milliseconds around each jump back so a ringing note doesn't click. Playback from before the loop plays into it; from past its end it plays on to the end, as in a DAW, and Play from there starts at the loop's start.
- `src/renderer/fretboard.ts`: Canvas 2D fretboard. The static neck is cached, and only the active note is redrawn. Two modes: `full` (the player's whole neck: 20 frets, set in `renderer.ts`, not by the animation's `fretCount`. If a passage goes higher, the neck is longer for the whole animation, with the frets the player doesn't have drawn faded) and `fit` (range of fretted notes in the passage, with context, fixed for the whole passage). Columns start at fret 1, with no open column. An open note lights its whole visible string, with a flash that sweeps away from the nut on the attack, and doesn't affect the fit range. Note badges draw a double sharp or flat as its single symbol, 𝄪 or 𝄫.
- `src/renderer/renderer.ts`: the empty start (no animation open: a full 20-fret neck in standard 4-string bass tuning, with Fit, Play, and Go to start disabled, the metronome and its volume settable (its options open, with Clicks and Accent disabled until an animation is open), and the blank fields keeping their space so nothing moves when an animation opens), library selection, the fretboard view (Full at launch, then whatever the player last chose for the session), transport controls (Space only ever plays and pauses: outside text fields it never presses the focused button, opens a menu, or scrolls), readouts (Key, then the rhythm readouts Tempo, Time Sig, and Measure, left to right. The section under the playhead shows in the section strip, so it has no readout. Time Sig shows the researched time signature at the playhead, read-only: if it's wrong, the research is reconsidered rather than edited in the app. The Measure readout shows bar.beat, like a DAW position display), tempo edits (which reload the animation at the same bar and beat, so audio, ruler, and sections follow the new timing), Ctrl+Z and Ctrl+Y undo across section and tempo edits (`edit-history.ts`, kept across that reload and cleared when another animation opens), mounting the section strip, the tuning control, the volume control (a speaker button right of the readouts that opens a vertical fader, see `volume.ts`), the Loop button (or L key, see `loop-range.ts`), and the metronome toggle (button or M key), whose setting persists across animations for the session. The arrow beside it, or a right-click, opens the metronome options: a horizontal volume slider, then Clicks and Accent. They're a listening preference, not part of the music: `metronome-settings.ts` remembers them per animation in memory for the session only, so each session starts with the defaults, and nothing is written to the score or saved anywhere.
- `src/renderer/tuning-shift.ts`: retuning every string by the same number of semitones (up to 6 either way), for playing an animation in another tuning, such as E standard for a song recorded in E♭. Strings and frets stay as researched, so the shapes are unchanged, even in drop D or DADGAD. The note names, the sound, the tuning readout, and the Key readout follow the tuning. A shifted key's tonic is spelled with the fewest sharps or flats for its mode (D♭ major, C♯ minor). A tie, as between C♯ and D♭ Mixolydian, goes to the spelling whose notes read more plainly on the fretboard, ranked by `spellingEffort`. Tunings are shown as players name them, all sharps or all flats (E♭ A♭ D♭ G♭, D A D F♯ A D), by `spellTuning` in `note-spelling.ts`. That's display only: scores keep the Parser's fixed spelling. The string names left of the nut are the control: they light up on hover, a click opens a stepper with a reset, the arrow keys step it while it has focus, and a right-click offers the reset. Like the metronome options, it's a playing preference, remembered per animation in memory for the session only, and never written to the score or the library.
- `src/renderer/volume.ts`: the instrument volume, 0 to 100% of the fader's travel, with gain in proportion up to 2 at the top: 50% plays the notes as synthesized, and 100% is 6 dB louder. The loudest notes peak near −7 dBFS and only one sounds at a time, so the top stays unclipped with no limiter (which would delay the notes behind the highlights). It sets the notes only. The metronome volume slider uses the same scale but starts at 50%, the clicks as synthesized, and it too lasts the session across animations. The instrument volume starts at 70% (about 3 dB over the synthesized level) each launch and keeps whatever the player sets for the rest of the session, across animations. Nothing is saved. The fader takes drags, the mouse wheel, arrow keys, Page Up and Page Down, Home and End, and a double-click to reset to 70%; the button's right-click offers the reset too.
- `src/renderer/loop-range.ts` and `loop-band.ts`: practice looping, like a DAW's loop or cycle range. The loop band is a thin strip above the bar ruler: drag across it to set a loop and turn it on (snapping to barlines, beats with Shift), drag the loop's middle to move it or an edge to resize it (which keeps it on or off, as it was), and right-click for options, among them Create loop, which loops the bar right-clicked, replacing any loop there was. A click on the band does nothing, so it never turns the loop on or off by accident. The Loop button and the L key turn it on or off, keeping the range, or loop the section under the playhead when there's no loop yet. In the section strip, Shift-click a section to loop it or widen the loop to take it in, and the right-click menu has Loop this section and Add to loop. Turning a loop on while stopped outside it moves the playhead to its start. The range is kept in ticks, so it stays on its bars through tempo changes. Like the metronome options, it's a practice preference, remembered per animation in memory for the session only, and never written to the score or the library.
- `src/renderer/library-view.ts`: the library panel. Four controls shape one tree: grouping sets the nesting (Artist → Song, Song, Instrument → Song, or none), search filters on every word across title, artist, performer, instrument, section, and range (Ctrl+F), the instrument switch filters, and sort orders each level (A–Z, recently added, recently opened). A song with one animation shows as a single row. While searching, groups open to show matches unless the search matched the groups above them, and clearing it restores the tree. Each session starts grouped by artist with every artist closed, sorted by recently added, with all instruments and an empty search. Only opening times persist (renderer `localStorage`), for the "Recently opened" sort. Nothing opens by itself. The tree itself is built by the pure `library-tree.ts`.
- `src/renderer/timeline.ts`: the DAW-style timeline in place of a media scrubber: the loop band, a bar ruler with bar numbers, and a thin playhead line that runs down through the section strip. Clicking or dragging on the ruler moves the playhead to the nearest barline (nearest beat with Shift, exact point with Alt). With the ruler focused, arrow keys step a bar (a beat with Shift), and Home and End go to the start and the last bar.
- `src/renderer/tempo-field.ts`: the Tempo readout, a DAW-style tempo field for the tempo under the playhead: drag up or down (tenths with Shift), click to type, arrow keys to nudge (Page Up and Page Down for 10). Steps land on whole numbers, typed values keep up to two decimals, and each change saves to the library at once. Right-click resets the tempo under the playhead to its researched BPM, and, when more than one tempo has been changed, offers to reset them all in one undoable step.
- `src/renderer/section-strip.ts`: the section strip under the scrubber. Sections cover the song with no gaps. Click to jump, Shift-click to loop, double-click to rename. Right-click for Rename (or F2), Split at playhead (at the nearest barline), and Delete (or the Delete key), which merges the section into the one before it, or into the next one for the first section, then the loop options. Below a line, the same menu offers Reset song sections to researched default, which puts back every section, not just the one clicked. (The tempo field's right-click menu uses the same `context-menu.ts`.) Drag a boundary to move it, snapping to bars (beats with Shift). Every edit saves to the library at once and goes in the shared undo history. The section under the playhead is highlighted. A name too long for its section is cut from the middle, keeping a short ending that tells similar sections apart ("Cho… 3").
- `test/fixtures/t-bone-shuffle-v1.json`: the reference v1 score for tests (4-string bass). The app doesn't load it, and a new library starts empty.
- `verify-setup.cts`: smoke check for Electron's built-in `node:sqlite`.

The renderer runs sandboxed with `contextIsolation` and no Node integration. Anything that needs files or the database belongs in the main process, behind a narrow preload API.

## Research a passage

The user studies these animations to learn how great players play, so every note, rhythm, and position must come from a source. The [Research Guide](docs/research-guide.md) is the required process for every animation, at every effort level.

- Before researching any song or passage, read the whole Research Guide and the [Research Error Log](docs/research-error-log.md).
- Keep referring back to the guide throughout the research. Before starting each step of its quick procedure, reread that step's section. Don't work from memory of the guide.
- Before saving, go through the guide's rules for every animation again, one by one, and confirm each is met.
- Don't ask the user to review sheet music, tabs, or candidate readings. Resolve conflicts with your best judgment and disclose each judgment call in the report. The one exception is a key choice that stays materially ambiguous after cross-checking: ask how the user hears that passage, as the Research Guide's [key procedure](docs/research-guide.md#research-the-key-or-tonal-center) describes, and keep working on the rest meanwhile. Save when the user asks for an animation or a correction.
- When the user finds a research error, add it to the log.

## Animation requests in chat

The shared skills live in `.agents/skills/`. Claude Code loads skills only from `.claude/skills/`, so each one there is a short pointer to its `.agents/skills/` counterpart, which also gives Claude Code the `/create-animation`, `/review-animation`, and `/show-animation-form` commands. Edit the shared skill, not the pointer. A new shared skill needs a matching pointer.

For every submitted form or request to create or fully redo a Fretboard Animator animation, read and follow the [`create-animation` skill](.agents/skills/create-animation/SKILL.md) before starting work. This applies to `$create-animation` and ordinary requests such as “do the bass line from the first verse through the chorus.” Use the song and passage details already in the conversation when the user refers to them. If the skill was not loaded automatically, open its file directly.

For a request to review a saved animation or correct a specific part of it, read and follow the [`review-animation` skill](.agents/skills/review-animation/SKILL.md). This applies to `$review-animation` and ordinary requests such as “check the bass around 0:42” when the conversation refers to a saved entry. A review alone reports findings. Replace the saved entry when the user asks for a correction.

In this project, a request to open the form, interface, or animation request form means the [saved animation request form](.agents/skills/show-animation-form/assets/animation-request-form.html) unless the user names a different form. Match the intent in ordinary language. For example, “bring up the form,” “show me the form,” “open the animation form,” “pull up the interface,” and “let me fill out an animation request” all work.

Read the saved file from the repository before selecting any visual from the current chat. Render that exact file inline using the Visualize skill, copying it unchanged to the current chat's visualization directory if needed. Use the saved file even if the chat most recently showed a different visual. Show all seven fields together. If the inline form is unavailable, explain the limitation before offering another format.

The form shows these fields in order:

1. Song Name
2. Artist / Band
3. Instrument, with Guitar and Bass as the choices
4. Section Description (optional)
5. Start Timestamp (optional)
6. End Timestamp (optional)
7. Special Instructions (optional)

Song Name, Artist / Band, and Instrument are required. Accept timestamps in minutes and seconds, such as 0:30 or 4:10. Use any supplied description and timestamps together to locate the passage. When the description and both timestamps are empty, treat it as a whole-song request. A single timestamp without a description sets one boundary, with the other at the beginning or end of the recording. With a description, use it to locate any missing boundary. Include any Special Instructions in the submitted request.

## Passage JSON

Use the [Fretboard Animator JSON Specification](docs/json-specification/json-specification-v1.md) for the shared field grammar, timing, tuning, and examples. [Version 2](docs/json-specification/json-specification-v2.md) defines section markers. Use [version 3](docs/json-specification/json-specification-v3.md) for new animations. Research the written time signature, the BPM and its beat unit, the key or tonal center, any meaningful changes to those properties, and section boundaries alongside the notes. The player displays the key at the playhead as read-only text beside Time Sig.

Always read the [JSON Specification Update Guide](docs/json-specification/json-specification-update-guide.md) before editing any Fretboard Animator JSON specification or adding a feature that changes what scores can express or how the app interprets them. Follow the guide, including its compatibility, cross-rule, and example-based verification checks.

Keep one shared validation pipeline for the player, importer, library, and future MCP save tool. Keep older format versions loadable when adding new musical features.

## Work with the animation library

Read the [Local Animation Database Guide](docs/local-animation-database-guide.md) before adding, combining, replacing, or removing an animation. Carry out authorized library changes from this checkout and verify the result in the same turn.

## Design

Aim for a premium instrument app: black, charcoal, and white palette (`#0d0d0d` background, `#f5f5f5` text, greys for muted UI), Segoe UI typography, a detailed fretboard, and bright note highlights. Smooth playback, immediate controls, and clean resizing matter more than decorative animation. Respect `prefers-reduced-motion`.

## Roadmap

- Possible library additions include export for backup, favourites, and playlists.
- A future local MCP tool can save through the same Parser and library code as the command.
- MusicXML or Guitar Pro import can be explored later.

## Git

- `main` tracks `origin/main` (private GitHub repo). Commit or push only when the user asks.
- Don't commit `node_modules/`, `dist/`, `.verify/`, or database files.
