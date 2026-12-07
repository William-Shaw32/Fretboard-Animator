---
name: create-animation
description: Research, create, validate, and save a Fretboard Animator guitar or bass animation for a song or passage. Use for every submitted animation request form and for ordinary prompts asking to create an animation or redo the whole transcription of a saved animation.
---

# Create a Fretboard Animator animation

Work from the Fretboard Animator checkout in the current chat. Use the song, artist, instrument, section description, timestamps, and special instructions supplied by the form or conversation. Apply the passage rules in AGENTS.md to plain-language requests as well. If the user asks only to open the form, use the show-animation-form skill.

1. **Research.** Read the whole Research Guide (docs/research-guide.md) and Research Error Log (docs/research-error-log.md) before looking for sources. Follow the guide’s quick procedure and reread the relevant section before each step. Research the written time signature, BPM and its beat unit, section markers, and [key or tonal center](../../../docs/research-guide.md#research-the-key-or-tonal-center) alongside the notes. Use sources for the exact passage and record its sounding key as a tonic and mode, or the tonic alone when the mode is uncertain. Map key changes independently of named song sections. Follow the [meter and pulse procedure](../../../docs/research-guide.md#research-the-time-signature-and-pulse) to establish the written meter, click beat, BPM beat unit, and changes in the requested passage. Use whole BPM for researched tempos and identify any tempo fitted to the runtime as an estimate. Encode meaningful changes supported by the sources and preserve each repeat pass of a whole song.
2. **Convert.** Finish the sourced evidence table and resolve the musical decisions before writing JSON. Follow the v3 specification (docs/json-specification/json-specification-v3.md) for new animations. Use the score evidence format (docs/research-score-evidence.md) and the Research Guide’s conversion step to prepare the evidence and score metadata in an ignored workspace directory. Build with npm.cmd run build if needed, then run:
   ~~~powershell
   npm.cmd run --silent research:convert -- <evidence.txt> <metadata.json> <candidate.json>
   ~~~
   Resolve timing or representation issues from the evidence and document approximations.
3. **Verify.** Run npm.cmd run --silent research:check -- <candidate.json> <evidence.txt> and inspect the parsed timeline. Independently reread the decisive source measures as described in the Research Guide. When the player is available, check playback at the passage boundaries and any decisive landmarks. Before saving, confirm the guide’s rules one by one.
4. **Save and report.** Follow the Local Animation Database Guide (docs/local-animation-database-guide.md). Save a new animation or replace the exact entry the user asked to redo. Verify the returned ID by listing the library and reading the saved score back. Honor any request to use a temporary library or skip saving. Report the coverage, time signature, tempo and its beat unit, any timing changes, the researched key and changes, source decisions, approximations, checks performed, and the verified library result using the Research Guide’s reporting section.
