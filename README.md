# Fretboard Animator

I built Fretboard Animator to help me learn songs on bass. The tool shows how a song is played on a guitar or bass fretboard, with accompanying synthetic audio. Rather than creating the animations by hand, I use AI agents to research the music and generate the data needed to play it back.

![Fretboard Animator showing the notes on a bass fretboard during playback.](docs/images/moonage-daydream.png)

*The first chorus of "Moonage Daydream" by David Bowie, with Trevor Bolder on bass.*

## How AI is used

What interested me about this project was how AI agents could work alongside conventional software to automate a task. An LLM can search for information, compare sources and make decisions based on what it finds. A program can then take the results and do something with them.

I set up a workflow for agents such as Codex and Claude to create animations from a request for a song or a section of one:

1. The agent searches the internet for scores and tablature, compares the sources and works out the notes, rhythm and fingering. It records the evidence and notes any uncertainties.
2. It converts its findings into JSON using a specification that defines how music is represented in the player.
3. Scripts check the animation data against the evidence collected during research. The player also checks that the data conforms to the specification.
4. The agent saves the animation to a SQLite database, where it can be opened and played back. If something sounds wrong, I can ask the agent to revisit the sources and correct the animation.

The checks help catch errors in the conversion, but they cannot establish whether the agent read a score correctly in the first place. I still review the results when there is doubt about what was played.

## How the tool is built

The player is written in TypeScript using Electron. It reads the animation data and handles the fretboard display, timing and audio synthesis. Once an animation is saved, the player can run offline without an AI model.

The agent works separately from the player. I created skills, guides and command-line tools so it can follow the same process each time without needing to be told how to research a song, check its work or interact with the database.

The main documents are:

- [Research guide](docs/research-guide.md): how the agent finds and compares sources, and what to do when they disagree.
- [JSON specification](docs/json-specification/json-specification-v3.md): how notes, rhythm, tuning, tempo and other musical information are represented.
- [Database guide](docs/local-animation-database-guide.md): how the agent saves, retrieves and updates animations.
- [Agent skills](.agents/skills): instructions for creating and reviewing animations.

## Running the player

On Windows, install Node.js 24 and run these commands from the repository root:

```powershell
npm.cmd ci
npm.cmd start
```

The VS Code build task (Ctrl+Shift+B) also launches the player. Run `npm.cmd test` to build both TypeScript targets and run the tests.

The library starts empty. To try the included original [Lantern Steps](examples/lantern-steps-v1.json) study, build the project and run:

```powershell
Get-Content -Raw examples/lantern-steps-v1.json | npm.cmd run --silent library:save
```

Then select **Lantern Steps** in the player's library.
