# Fretboard Animator

ChatGPT/Codex uses the included workflow to search the web for scores and tablature, compare sources, and translate the evidence into versioned animation JSON. Open the result in Fretboard Animator, an offline guitar and bass player that synchronizes fretboard highlights and synthesized audio.

![Fretboard Animator highlights E at the seventh fret of the A string during playback.](docs/images/moonage-daydream.png)

*The first chorus of "Moonage Daydream" by David Bowie, with Trevor Bolder on bass.*

## From score evidence to playback

1. Use the included agent workflow with ChatGPT/Codex to search for and compare available scores and tablature. The agent records source evidence and reconciles differences in rhythm, pitch and fingering.
2. Convert the evidence into versioned animation JSON. The research tools compare the candidate animation with the evidence table, and the parser validates its structure. A reviewer still needs to resolve uncertain source readings.
3. Save the passage in the local SQLite library and preview it in the desktop player. Switch between the full neck and a fitted view, follow section boundaries, adjust tempo and practice with the metronome.

Source research happens in the agent session. The desktop player works offline. See the [research guide](docs/research-guide.md), [v3 JSON specification](docs/json-specification/json-specification-v3.md) and [local library guide](docs/local-animation-database-guide.md).

## Run and test

On Windows, install Node.js 24 and run these commands from the repository root:

```powershell
npm.cmd ci
npm.cmd start
```

The VS Code build task (Ctrl+Shift+B) also launches the app. Run `npm.cmd test` to build both TypeScript targets and execute the Node test suite. A fresh local library starts empty.

To try the original [Lantern Steps](examples/lantern-steps-v1.json) study, build the project, then run `Get-Content -Raw examples/lantern-steps-v1.json | npm.cmd run --silent library:save` in PowerShell. Select **Lantern Steps** in the player’s library.
