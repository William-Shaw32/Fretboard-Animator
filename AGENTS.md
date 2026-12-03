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
- `src/preload.cts`: the renderer's read-only library bridge.
- `src/library.cts`: SQLite library used by the desktop app and command.
- `src/library-command.cts`: the local command for saving and listing animations.
- `src/renderer/score.ts`: the Parser. Its `readPassageJson` entry point validates score JSON text and converts it to timed notes.
- `src/renderer/audio.ts`: renders the whole passage into one AudioBuffer. The Web Audio clock is the single playback clock, and highlights read their position from it.
- `src/renderer/fretboard.ts`: Canvas 2D fretboard. The static neck is cached, and only the active note is redrawn. Two modes: `full` (whole neck) and `fit` (fret range used by the passage, with context, fixed for the whole passage).
- `src/renderer/renderer.ts`: library selection, transport controls, scrubbing, readouts.
- `src/renderer/t-bone-shuffle.json`: bundled sample (4-string bass).
- `verify-setup.cts`: smoke check for Electron's built-in `node:sqlite`.

The renderer runs sandboxed with `contextIsolation` and no Node integration. Anything that needs files or the database belongs in the main process, behind a narrow preload API.

## Passage JSON

Use the [Fretboard Animator JSON Specification](docs/json-specification-v1.md) when generating, reviewing, or interpreting score data. It defines the v1 field grammar, timing, tuning, and examples.

Always read the [JSON specification maintenance guide](docs/json-specification-maintenance.md) before editing any Fretboard Animator JSON specification or changing how the format is interpreted. Follow the guide, including its compatibility, cross-rule, and example-based verification checks.

Keep one shared validation pipeline for the player, importer, library, and future MCP save tool. Keep older format versions loadable when adding new musical features.

## Save a generated animation

When asked to save an animation to Fretboard Animator, use the local library command from this checkout. Generate JSON that conforms to the v1 specification and save it in the same turn. The command works whether the desktop app is open or closed. The open app refreshes its list automatically.

1. Run `npm.cmd run build` if `dist/` is missing or the source has changed.
2. Write the score as UTF-8 without a BOM. The command accepts one animation of up to 8 MiB. If a source file is needed, write it under `.verify/` as local scratch.
3. Send the original JSON to the command's standard input. On Windows from PowerShell, this example passes the file bytes directly and preserves pitch symbols and accented names.

   ```powershell
   cmd.exe /d /c 'npm.cmd run --silent library:save < .verify\animation.json'
   ```

4. A successful command returns JSON with `status` (`saved` or `already-saved`) and the saved animation's ID and display metadata. A validation or storage failure prints an error and exits nonzero. Use `npm.cmd run --silent library:list` to verify saved entries when needed. Report the actual save result to the user.

The desktop app and command share the gitignored `.library/library.sqlite` in this checkout. A different section or edited score adds a library entry. Resubmitting the same decoded score returns its existing ID, even if JSON indentation or object key order changed. `FRETBOARD_ANIMATOR_DATA_DIR` can point both processes to the same absolute directory, for example when testing with an isolated library. Always save through the command so the Parser validates the score before it enters the library.

## Design

Aim for a premium instrument app: black, charcoal, and white palette (`#0d0d0d` background, `#f5f5f5` text, greys for muted UI), Segoe UI typography, a detailed fretboard, and bright note highlights. Smooth playback, immediate controls, and clean resizing matter more than decorative animation. Respect `prefers-reduced-motion`.

## Roadmap

- Possible library additions include search, song grouping, and export for backup.
- A future local MCP tool can save through the same Parser and library code as the command.
- MusicXML or Guitar Pro import can be explored later.

## Git

- `main` tracks `origin/main` (private GitHub repo). Commit or push only when the user asks.
- Don't commit `node_modules/`, `dist/`, `.verify/`, or database files.
