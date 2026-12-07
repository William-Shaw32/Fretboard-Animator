# Fretboard Animator JSON Specification

Version 2

Version 2 adds optional section markers to a playable passage. Use the [v1 specification](json-specification-v1.md) for the shared field grammar, tuning, note tuples, and timing rules. See [version 3](json-specification-v3.md) for written time signatures and tempo changes.

## Passage object

Use the v1 passage object with the following field definitions. The other fields keep their v1 types, requirements, and meanings. The set of allowed keys is the v1 set plus `sections`.

| Key | Required | Value |
| --- | --- | --- |
| `schemaVersion` | Yes | Integer `2`. |
| `sections` | No | Array of section marker objects in playback order. Omission and `[]` both give the passage zero markers. |

The reader selects the format from `schemaVersion`. A missing or unsupported version is invalid. A v1 passage with a `sections` key is invalid, even if the array is empty. The existing `section` string still labels the whole library entry, such as `"Full studio recording"` or `"First chorus"`.

### Section marker object

Each marker MUST contain exactly these two keys. The v1 rules for object keys and numeric token spelling apply.

| Key | Value |
| --- | --- |
| `label` | Display string. Its trimmed text MUST be nonempty. The original text is preserved. |
| `startTick` | Unsigned base-10 JSON integer with no fraction or exponent. Count from the start of the **animation**, with `0 <= startTick < totalTicks`. |

`startTick` values MUST increase strictly in array order. Labels may repeat. The first marker may start at any valid tick. A marker may fall at a measure boundary, inside a measure, during a note, or in silence.

## Time and playback

Use the v1 definitions of `totalTicks` and `secondsPerTick`. Derive a marker's seek time from the same clock as note starts.

```text
startSeconds = startTick × secondsPerTick
```

For example, in a passage with 24 ticks, markers may start at tick 0 or 23. Tick 24 is the playback endpoint and is outside the valid marker range. Markers provide named seek points. They have no duration and do not alter the notes, tempo, rests, or total playback time.

When adding a marker based on a source, first map the source landmark to a measure and offset in the animation's playback order. Compute `startTick = barIndex × ticksPerBar + offsetTick`, where `barIndex` is zero-based and `offsetTick` counts from the start of that bar. Account for repeats and for the start of the saved excerpt. Use the score grid for the position and keep any recording timestamp in the research evidence.

## Complete valid example

```json
{
  "schemaVersion": 2,
  "title": "Section marker example",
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
  ],
  "sections": [
    { "label": "Opening", "startTick": 0 },
    { "label": "Phrase", "startTick": 3 },
    { "label": "Break", "startTick": 12 }
  ]
}
```

The markers seek to 0, 0.5, and 2 seconds. The second marker lands on the B1 attack. The final marker lands at the start of the silent second measure. The score still plays for four seconds.

## Invalid examples

Apply each change separately to the complete example.

| Change | Reason to reject |
| --- | --- |
| Change `schemaVersion` to `1` and leave `sections` present. | Version 1 has a closed passage object without this key. |
| Set `sections` to `null`. | When present, the value must be an array. |
| Add `"endTick": 23` to the last marker. | Marker objects have exactly the two specified keys. |
| Set a label to `" "`. | A label must be nonblank after trimming. |
| Spell the first marker's tick as `0.0` or `0e0`. | Tick tokens must use unsigned integer spelling. |
| Set the last start tick to `3`. | Two markers would share a tick. |
| Set the last start tick to `2`. | The last two markers would be out of order. |
| Set the last start tick to `24`. | The final valid tick is `23`. |

## Validation and storage

The shared [Parser](../../src/renderer/score.ts) applies the v1 text checks to both versions. It validates marker shape, labels, tick bounds, and order before accepting a passage. The local save command validates the same score text and preserves it for later playback. A malformed marker invalidates the file.
