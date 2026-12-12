# Fretboard Animator

Fretboard Animator is an AI-driven tool that helps musicians learn songs by showing how they are played on guitar or bass, with accompanying synthetic audio. The animations are created by AI agents that research the music and generate the data needed for playback.

![Fretboard Animator showing the notes on a bass fretboard during playback.](docs/images/moonage-daydream.png)

*The first chorus of "Moonage Daydream" by David Bowie, with Trevor Bolder on bass.*

## How AI is used

Creating these animations by hand would involve finding a transcription of a song and entering the notes and timing into the player. The project uses AI agents to automate much of that work, while leaving animation and audio playback to conventional software.

The workflow allows agents such as Codex and Claude to create an animation from a request for a song or a section of one:

1. The agent searches the internet for scores and tablature, compares the sources and works out the notes, rhythm and fingering. It records the evidence and notes any uncertainties.
2. It converts its findings into JSON using a specification that defines how music is represented in the player.
3. Scripts check the animation data against the evidence collected during research. The player also checks that the data conforms to the specification.
4. The agent saves the animation to a SQLite database, where it can be opened and played back. If something sounds wrong, the user can ask the agent to revisit the sources and correct the animation.

## How the research process improves

Before researching a song, the agent consults a [research guide](docs/research-guide.md) that explains how to find scores, compare sources and verify the results. The guide is developed by the AI agents themselves through experimentation as they work on songs. When an agent discovers a better way to find or interpret a score, it can update the guide so future sessions can use what it learned. When an animation contains an error, the agent records what went wrong in the [research error log](docs/research-error-log.md) and updates the guide where needed.

For example, early attempts relied on tablature that showed which notes to play but not how long to hold them. The agents learned to look for sources that include rhythm and to compare the note lengths and rests across transcriptions. These steps became part of the research guide.

This allows the agents to build on the results of previous attempts instead of having to rediscover what works each time.

## How the tool is built

The player is written in TypeScript using Electron. It reads the animation data and handles the fretboard display, timing and audio synthesis. Once an animation is saved, the player can run offline without an AI model.

The agent works separately from the player. The repository includes skills, guides and command-line tools so the agent can follow the same process each time without needing to be told how to research a song, check its work or interact with the database.

The main documents are:

- [Research guide](docs/research-guide.md): how the agent finds and compares sources, and what to do when they disagree.
- [JSON specification](docs/json-specification/json-specification-v3.md): how notes, rhythm, tuning, tempo and other musical information are represented.
- [Database guide](docs/local-animation-database-guide.md): how the agent saves, retrieves and updates animations.
- [Agent skills](.agents/skills): instructions for creating and reviewing animations.
