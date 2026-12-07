# Fretboard Animator JSON Specification

Version 3

Version 3 records written time signatures, explicit tempo markings, and optional researched keys. It uses the [v1 grammar, tuning, and note tuples](json-specification-v1.md) and the [v2 section marker objects](json-specification-v2.md). The player and library also accept v1 and v2. Those versions retain their original playback and have no written time signature or beat-unit label.

## Passage object

Keep the v2 fields, with the following changes. The version uses `timeSignatures` and `tempos` in place of the top-level `beatsPerBar` and `bpm` keys. Extra keys remain invalid.

| Key | Required | Value |
| --- | --- | --- |
| `schemaVersion` | Yes | Integer `3`. |
| `ticksPerBeat` | Yes | Positive integer. The same number of ticks subdivides each metronome beat. The musical value of that beat comes from the active `timeSignatures` entry. |
| `timeSignatures` | Yes | Nonempty array of meter entries in strictly increasing bar order. |
| `tempos` | Yes | Nonempty array of tempo entries in strictly increasing tick order. |
| `keys` | No | Array of researched key or tonal-center markers in strictly increasing tick order. Omission and `[]` show no key. |

### Time signature entry

Each entry MUST contain exactly these four keys.

| Key | Value |
| --- | --- |
| `bar` | One-based index in `bars`. The first entry MUST start at bar `1`. |
| `numerator`, `denominator` | Positive safe integers. The written time signature, so `6` and `8` display as 6/8. |
| `beatUnit` | Fraction of a whole note counted as one metronome beat, such as `"1/4"` or `"3/8"`. |

A beat unit for either map is a string with two positive base-10 safe integers separated by `/`, with no spaces or leading zeros. The meter beat unit MUST divide the measure into a whole number of beats. For 6/8 counted in dotted quarters, `beatUnit` is `"3/8"` and the measure has two beats. The metronome accents the first beat of every bar and clicks on the other beats of the declared unit. A time signature entry applies from the start of its bar through the bar before the next entry.

### Tempo entry

Each entry MUST contain exactly these three keys.

| Key | Value |
| --- | --- |
| `startTick` | Unsigned safe integer from the start of the passage, with `0 <= startTick < totalTicks`. The first entry MUST start at tick `0`. A later change may start within a bar. |
| `bpm` | Finite positive JSON number written in decimal notation without an exponent, with `bpm <= 300`. |
| `beatUnit` | Fraction of a whole note counted by `bpm`. This can differ from the metronome beat unit. |

A tempo entry takes effect at its `startTick` and applies until the next entry. A meter change keeps the active tempo and its beat unit unless the score also specifies a new tempo. Encode explicit tempo changes that matter to the passage. Tempo entries describe steps. Each BPM applies at a constant rate up to the next entry.

The 300 BPM limit covers playable music in the stated beat unit. To encode a faster pulse, count it in a longer beat unit, such as 160 quarter notes per minute instead of 320 eighths.

### Key marker

Each entry MUST contain `startTick` and `tonic`, and MAY contain `mode`. Any other key is invalid.

| Key | Value |
| --- | --- |
| `startTick` | Unsigned safe integer from the start of the animation, with `0 <= startTick < totalTicks`. |
| `tonic` | The tonal center as a note name: a capital letter `A` to `G`, optionally followed by one `♯` (U+266F) or `♭` (U+266D), such as `"E"`, `"F♯"`, or `"B♭"`. Use the sounding pitch. `null` clears a previously established key where the tonal center is unknown. |
| `mode` | Optional. One of `"major"`, `"minor"`, `"dorian"`, `"phrygian"`, `"lydian"`, `"mixolydian"`, `"locrian"`, `"phrygian dominant"`, `"harmonic minor"`, `"melodic minor"`, or `"blues"`, spelled exactly. Omit it when the evidence supports the tonal center and leaves the mode open. A marker whose `tonic` is `null` MUST NOT have a `mode`. |

Use `"blues"` for a major or dominant blues and `"minor"` for a minor blues.

The player builds the displayed text from these fields: `{ "tonic": "E♭", "mode": "major" }` shows `E♭ major`, `"dorian"` shows `A Dorian`, `"blues"` shows `E (blues)`, and a marker without a mode shows the tonic alone. It displays the last marker at or before the playhead. Before the first marker or after a marker whose `tonic` is `null`, it shows no key. Markers are read-only in the player and affect only the display. Notes, timing, and sections retain their meanings. Earlier v3 files still load. App builds released before this optional field was added reject v3 files containing `keys`.

## Tick positions and playback time

```text
beatsInBar = (meterNumerator / meterDenominator) / meterBeatUnit
ticksInBar = beatsInBar × ticksPerBeat
barStartTick = sum of ticksInBar for all earlier bars
totalTicks = sum of ticksInBar for all bars
secondsPerTick = (60 / bpm) / ticksPerBeat × (meterBeatUnit / tempoBeatUnit)
```

Meter and tempo beat units are fractions of a whole note in these formulas. Measure and cumulative tick counts MUST be safe integers. Split the timing calculation at each meter or tempo change. The seconds at a tick are the sum of elapsed time in earlier intervals plus elapsed ticks at the rate of the active interval. Bar times MUST be finite and increase. A timing interval must preserve distinct tick boundaries at its start and end in JavaScript number arithmetic. A change affects time from its tick onward.

Note tuple onsets remain relative to their own bar. Notes MUST fit their bar and retain the v1 order and overlap rules. Add the bar's start tick to a note's onset and end offsets, then apply the timing map to each. A note can sustain through a tempo change within its bar with one attack. Section markers still use cumulative passage ticks, and their seek time comes from the same map. Silence takes the duration of its interval, including any tempo change in that silence.

Encode swing and shuffle in the note onsets and durations. On a 12-tick beat, a triplet-based long-short pair can start at ticks `0` and `8`, and straight sixteenths can start at `0`, `3`, `6`, and `9` on another beat in the same passage. The tempo map scales these positions in seconds, and the metronome follows the declared beat unit. Choose a grid that represents the sourced subdivision, including the duration of each note and rest.

## Complete valid example

```json
{
  "schemaVersion": 3,
  "title": "Meter and tempo example",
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
  "ticksPerBeat": 3,
  "timeSignatures": [
    { "bar": 1, "numerator": 4, "denominator": 4, "beatUnit": "1/4" },
    { "bar": 2, "numerator": 6, "denominator": 8, "beatUnit": "3/8" }
  ],
  "tempos": [
    { "startTick": 0, "bpm": 120, "beatUnit": "1/4" },
    { "startTick": 6, "bpm": 60, "beatUnit": "1/4" }
  ],
  "bars": [
    [[3, 6, 3, 0]],
    [[0, 3, 2, 2], [3, 3, 2, 3]]
  ],
  "sections": [
    { "label": "Opening", "startTick": 0 },
    { "label": "New meter", "startTick": 12 }
  ],
  "keys": [
    { "startTick": 0, "tonic": "E", "mode": "minor" },
    { "startTick": 12, "tonic": "A", "mode": "dorian" }
  ]
}
```

The first measure takes 3 seconds. Its note starts at 0.5 seconds, sustains through the tempo change at 1 second, and ends at 2 seconds. The second measure has 6 ticks and two dotted-quarter clicks at 3 and 4.5 seconds. The active tempo is still 60 quarter notes per minute. The second section seeks to 3 seconds, where the displayed key changes from `E minor` to `A Dorian`. Playback ends at 6 seconds.

## Invalid examples

Apply each change separately to the valid example.

| Change | Reason to reject |
| --- | --- |
| Move the first time signature to bar `2`. | The first bar must have a meter. |
| Set the second meter's `beatUnit` to `"1/2"`. | The measure would have one and a half metronome beats. |
| Add a second meter entry at bar `2`. | Meter entry bars must increase strictly. |
| Move the first tempo to tick `1`. | An initial tempo is required at tick zero. |
| Move the last tempo to tick `18`. | The endpoint is outside the valid tempo range. |
| Spell a BPM as `6e1`. | BPM requires decimal notation. |
| Set the second tempo's `bpm` to `300.5`. | A BPM may be at most `300`. |
| Move the second key marker to tick `0`. | Two key markers cannot share a tick. |
| Set the first key's `tonic` to `"Eb"`. | A flat is spelled `♭`. |
| Set the second key's `mode` to `"Dorian"`. | Modes are spelled in lowercase. |
| Set the second key's `tonic` to `null`. | A marker without a tonic cannot have a mode. |
| Put a note at `[5, 2, 2, 3]` in bar 2. | That note ends beyond the end of its six-tick bar. |

The shared [Parser](../../src/renderer/score.ts) validates this format for import, library storage, and playback.
