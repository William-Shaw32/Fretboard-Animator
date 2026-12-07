# Fretboard Animator JSON Specification

Version 1

See [version 2](json-specification-v2.md) for section markers and [version 3](json-specification-v3.md) for time signatures and tempo changes. This page defines the v1 format and the rules shared by later versions.

This is the interchange format for one playable passage. Use it for hand-authored files and files produced by Claude, Codex, or a score converter. **The file supplies the instrument, tuning, and note events. Fretboard Animator derives pitch and playback time from those events.**

When changing the format, follow the [JSON Specification Update Guide](json-specification-update-guide.md).

`MUST` marks a requirement for a valid interchange file. A producer MUST either emit a file that meets this guide or identify the source detail it cannot represent.

## Document grammar

- Write UTF-8 JSON with a single top-level object. Use standard JSON syntax with double-quoted keys and strings. Emit a plain file, beginning with `{` apart from optional whitespace. Omit a byte-order mark, comments, trailing commas, and Markdown fences.
- Each key that is present in an object MUST appear exactly once. Keys are case-sensitive. The tables below give the complete set of allowed keys. Object key order is immaterial. Array order is significant.
- Every required key MUST be present. Omit an optional key when its value is unknown. Every field takes its stated type, so strings such as `"130"` and values such as `null` fail numeric field validation.
- An **integer** is written as one or more base-10 digits in the syntax allowed by JSON, with no sign, fraction, or exponent. Its value MUST be at most `9007199254740991` (the largest safe JavaScript integer) and within the field-specific range.
- A **display string** MUST contain at least one character after JavaScript's `String.prototype.trim()` operation. The app preserves the original text.

### Passage object

| Key | Required | Value |
| --- | --- | --- |
| `schemaVersion` | Yes | Integer `1`. |
| `title` | Yes | Display string. Song or exercise title. |
| `artist` | Yes | Display string. Artist or recording credit. |
| `performer` | No | Display string. Musician who played the instrument being animated. |
| `instrument` | Yes | Display string, typically `"Bass"` or `"Guitar"`. The tuning defines the strings, and the fret count bounds the playable frets. |
| `section` | Yes | Display string, such as `"First solo chorus"`. |
| `recordingRange` | No | Display string for the location in the source recording, such as `"0:46–1:07"`. This is a label. Playback starts at zero and is timed entirely by the encoded measures. |
| `fretCount` | Yes | Integer from 1 through 36. The highest available numbered fret. The open string is fret 0. It bounds the valid frets and open-string pitches. It doesn't set the length of the displayed fretboard, which the player chooses. |
| `tuning` | Yes | Nonempty array of string objects in fretboard display order. |
| `bpm` | Yes | Finite positive JSON number giving beats per minute. Write it in decimal notation, such as `130` or `127.5`. The same tempo applies to the whole passage. |
| `beatsPerBar` | Yes | Positive integer. The number of tempo beats in every measure. |
| `ticksPerBeat` | Yes | Positive integer. The number of equal subdivisions in one tempo beat. |
| `bars` | Yes | Nonempty array of measures. A measure is an array of note tuples. An empty measure is written as `[]` and takes the full measure duration. |

### String object

| Key | Required | Value |
| --- | --- | --- |
| `name` | Yes | The display label for the open string's pitch class. Use the spelling from the pitch-class list below, with no octave suffix. |
| `midi` | Yes | Integer from 0 through `127 - fretCount`. The MIDI pitch of the open string, including octave. |

The order is **top row to bottom row** as the instrument should appear on the screen, conventionally the treble side to the bass side as in a standard tab. String index 0 always refers to the first object in `tuning`. For example, four-string bass standard tuning is `G2, D2, A1, E1` in display order. Six-string guitar standard tuning is `E4, B3, G3, D3, A2, E2`. Preserve physical string order in alternate tunings. Sorting the array by MIDI changes which string a note selects.

The MIDI value is the authority for pitch. For the string label, use the spelling at index `midi % 12` in the following list.

```text
Index   0   1   2   3   4   5   6   7   8   9  10  11
Label   C   C♯  D   E♭  E   F   F♯  G   A♭  A  B♭  B
```

### Note tuple

A note consists of exactly four integers in the following order.

```text
[onsetTick, durationTicks, stringIndex, fret]
```

| Position | Field | Allowed values |
| --- | --- | --- |
| 0 | `onsetTick` | 0 through `ticksPerBar - 1`. Count from the beginning of the **current measure**. |
| 1 | `durationTicks` | 1 through `ticksPerBar - onsetTick`. The note may end exactly at the measure boundary. |
| 2 | `stringIndex` | 0 through `tuning.length - 1`. |
| 3 | `fret` | 0 through `fretCount`. Use 0 for an open string. |

Within each measure, the first note may start at any valid onset. For each later note, its onset MUST be at least the previous note's onset plus duration. This rule applies across **all** strings. Preserve the note order and resolve overlaps before emitting the file. For every gap, including a gap before the first note or after the last one, simply leave those ticks unoccupied.

## Time and playback

A tempo beat is the time unit counted by `bpm`. For example, a 6/8 passage grouped as two dotted-quarter beats per measure uses `beatsPerBar: 2` and a BPM expressed in dotted-quarter beats per minute. The format has a uniform grid. All timing, including syncopation, triplets, and swing, comes from tuple positions and durations.

```text
ticksPerBar       = beatsPerBar × ticksPerBeat
totalTicks        = bars.length × ticksPerBar
secondsPerTick    = (60 / bpm) / ticksPerBeat
secondsPerBar     = ticksPerBar × secondsPerTick
absoluteStartTick = barIndex × ticksPerBar + onsetTick
absoluteEndTick   = absoluteStartTick + durationTicks
startSeconds      = absoluteStartTick × secondsPerTick
endSeconds        = absoluteEndTick × secondsPerTick
passageSeconds    = bars.length × secondsPerBar
```

`barIndex` is zero-based in the formula. The first element of `bars` is displayed as measure 1. Both `ticksPerBar` and `totalTicks` MUST be safe integers. The calculated passage duration MUST be finite and positive. Timing calculation uses JavaScript numbers. For audio, the renderer maps the time boundaries to sample indices at the playback device's sample rate.

- Each tuple produces **one fresh attack**. The note is active from its start inclusive to its end exclusive. Two adjacent tuples on the same pitch produce two attacks.
- Unoccupied ticks are silent and have no active fret. Playback ends at the end of the final measure, including any trailing silence.
- Expand repeats and alternate endings into their actual playback order in `bars`. For a pickup before the first downbeat, use a leading silent gap in a full measure when that matches the intended excerpt.
- Use `ticksPerBeat: 2` to encode straight eighths at two equally spaced positions. Use `ticksPerBeat: 3` for triplet eighths. For a long-short swung pair starting at a beat boundary on that three-tick grid, place the first attack at offset 0 with length 2 and the second at offset 2 with length 1. Those offsets are relative to the beat and must be added to that beat's tick within the measure.
- Use a common grid that represents all onsets and durations. A six-tick beat can represent straight halves and triplet thirds within one passage. If the chosen grid changes the source rhythm, identify the output as an approximation.

## Pitch

```text
playedMidi = tuning[stringIndex].midi + fret
frequencyHz = 440 × 2^((playedMidi - 69) / 12)
octave = floor(playedMidi / 12) - 1
```

Fret 0 plays the open-string MIDI value. Each additional fret raises the pitch by one semitone. MIDI 69 is A4 at 440 Hz and MIDI 60 is C4. The player derives the note name using `playedMidi % 12` and the pitch-class list above.

Version 1 describes **single, independently attacked notes on one uniform tempo and measure grid**. Chords, slides, bends, ties, tempo changes, and meter changes require a future format version. A sustain across a measure boundary needs tie support to preserve a single attack.

## Complete valid example

Save only the JSON inside this block when using it as an input file.

```json
{
  "schemaVersion": 1,
  "title": "Example",
  "artist": "Fretboard Animator",
  "instrument": "Bass",
  "section": "Two measures",
  "fretCount": 20,
  "tuning": [
    { "name": "G", "midi": 43 },
    { "name": "D", "midi": 38 },
    { "name": "A", "midi": 33 },
    { "name": "E", "midi": 28 }
  ],
  "bpm": 120,
  "beatsPerBar": 4,
  "ticksPerBeat": 3,
  "bars": [
    [[0, 2, 3, 0], [2, 1, 3, 2], [3, 3, 2, 2], [9, 3, 1, 2]],
    []
  ]
}
```

The example has 12 ticks per measure. The first attack plays the open E string for two ticks. The next attack plays fret 2 of the same string at tick 2. Ticks 6 through 8 in the first measure are silent. The empty second measure adds two seconds of silence. The complete passage lasts four seconds.

## Invalid examples

Assume the example's 12-tick measures, four strings, and 20 frets.

| Input | Reason to reject |
| --- | --- |
| `[12, 1, 0, 3]` | The onset is already at the next measure. |
| `[11, 2, 0, 3]` | The duration crosses the measure boundary. |
| `[[0, 3, 0, 2], [2, 1, 1, 4]]` | The two notes overlap even though they use different strings. |
| `[[6, 1, 0, 2], [3, 1, 0, 3]]` | The measure lists events out of order. |
| `[0, 0, 0, 0]` | A note needs at least one tick. Silence is a gap. |
| `[0, 3, 4, 2]` or `[0, 3, 0, 21]` | The string or fret is outside the instrument. |
| `[0, 3, 0, 2, "slide"]` | A tuple has exactly four integers. |
| `"bpm": "120"` | BPM is a number. |
| `"performer": null` | An optional credit is a nonblank string when present. |
| Two `bpm` keys in the same object | A key selects one value. Duplicate keys make the file invalid. |

## Authoring and validation

Validate files in the order given below.

1. Check JSON syntax and reject duplicate keys before normal JSON decoding can collapse them. Check the exact key sets, integer spellings, value types, and field ranges.
2. Check the tuning labels and MIDI values, derive the measure length, and check the safe-integer tick bounds and finite passage duration.
3. Walk the measures and tuples in array order. Check every string and fret against the tuning and neck, and every note interval against its measure and the previous note.
4. Only then derive timed notes or save the original JSON. Treat a file that fails a rule as invalid.

The local save command decodes UTF-8 bytes and passes the original text to [`readPassageJson`](../../src/renderer/score.ts). The Parser checks duplicate keys and numeric token spelling on the text, then validates the decoded fields and their musical relationships. The library stores the validated JSON text, and the desktop player reads it through the same Parser. An already decoded object has lost evidence of duplicate keys and numeric token spelling, so file inputs must enter through `readPassageJson`.
