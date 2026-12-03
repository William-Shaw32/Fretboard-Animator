# Fretboard Animator — agent guide

This repo is developed by both Claude Code and ChatGPT/Codex. Either assistant may have made the last change, so read this guide, then check `git status` and `git log` before editing. Never discard or overwrite uncommitted work you didn't make.

## What it is

An offline Windows desktop app (Electron + TypeScript) that plays guitar and bass passages as synchronized fretboard animations with synthesized audio. An LLM researches a passage and writes it as JSON. The app validates, plays, and (soon) stores it in a searchable local library. Personal use first.

## Run and build

- Launch: Ctrl+Shift+B in VS Code, or `npm.cmd start` (build + launch).
- Build only: `npm.cmd run build`. This runs two `tsc` passes (main, renderer) and then `scripts/copy-renderer.mjs`, which copies the non-TS renderer files (HTML, CSS, JSON) into `dist/`.
- Use `npm.cmd`, not `npm`, in PowerShell.
- There is no test suite yet. Verify by building and running the app.
- `.verify/` holds local scratch: verification scripts, screenshots, and test profiles. It is gitignored. Don't commit it, and don't rely on it existing.

## Layout

- `src/main.cts`: Electron main process. It serves the renderer from a custom `app://fretboard/` protocol with a strict CSP, cancels all http/https requests, and denies all permissions. Keep it offline: no CDNs, remote fonts, or network calls.
- `src/renderer/score.ts`: JSON validation (`readPassage`) and conversion to timed notes.
- `src/renderer/audio.ts`: renders the whole passage into one AudioBuffer. The Web Audio clock is the single playback clock, and highlights read their position from it.
- `src/renderer/fretboard.ts`: Canvas 2D fretboard. The static neck is cached, and only the active note is redrawn. Two modes: `full` (whole neck) and `fit` (fret range used by the passage, with context, fixed for the whole passage).
- `src/renderer/renderer.ts`: transport controls, scrubbing, readouts.
- `src/renderer/t-bone-shuffle.json`: bundled sample (4-string bass).
- `verify-setup.cts`: smoke check that Electron's built-in `node:sqlite` works. The library will use `node:sqlite`, so no native database package is needed.

The renderer runs sandboxed with `contextIsolation` and no Node integration. Anything that needs files or the database belongs in the main process, behind a narrow preload API.

## Passage JSON (schemaVersion 1)

- Top-level fields: `title`, `artist`, optional `performer`, `instrument`, `section`, optional `recordingRange`, `fretCount`, `tuning`, `bpm`, `beatsPerBar`, `ticksPerBeat`, `bars`.
- `tuning` is ordered **high string to low**, each `{ "name", "midi" }`. String index 0 is the highest string.
- Each bar is an array of notes `[onsetTick, durationTicks, stringIndex, fret]`. Within a bar, notes must be in order, must not overlap, and must fit inside the bar.
- v1 is monophonic. Chords and articulations need a new schema version. Keep older versions loadable when the format changes.
- The string count, tuning, and fret count come from the data. Guitar and bass use the same player, so don't hard-code a 4-string or 6-string assumption.

Keep **one** validator for passages and use it everywhere: player, importer, library, and the future MCP save tool. When the format changes, change it in that one place.

## Design

Aim for a premium instrument app: black, charcoal, and white palette (`#0d0d0d` background, `#f5f5f5` text, greys for muted UI), Segoe UI typography, a detailed fretboard, and bright note highlights. Smooth playback, immediate controls, and clean resizing matter more than decorative animation. Respect `prefers-reduced-motion`.

## Roadmap

1. **Next:** JSON import and a searchable SQLite library in the main process. Store song, artist, recording, section, timestamps, and source. Group passages by song. Support JSON export for backup. Live `*.sqlite` files stay local and are gitignored.
2. **Later:** a local MCP tool (e.g. `save_bass_animation`) that saves through the same validation and save code as the manual importer.
3. **Maybe:** importing MusicXML or Guitar Pro files.

## Git

- `main` tracks `origin/main` (private GitHub repo). Commit or push only when the user asks.
- Don't commit `node_modules/`, `dist/`, `.verify/`, or database files.
