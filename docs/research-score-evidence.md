# Score evidence file

The evidence file supplies the decided beats, notes, rests, and section markers to `research:convert` and `research:check`. Keep the independent source record and measure locators from the [Research Guide](research-guide.md) alongside it.

## Timing rows

The first line besides blanks and `#` comments must be `@tempo <BPM> <tempo-beat> <time-signature> [<click-beat>]`. Enter the meter as written and the tempo beat as a fraction of a whole note. The optional click beat defaults to the tempo beat. It defines both metronome clicks and the units of offsets and lengths in the evidence. It must divide the bar into a whole number of beats.

- `@tempo 80 3/8 6/8` gives 6/8 with a dotted-quarter tempo and two dotted-quarter clicks per bar.
- `@tempo 120 1/4 6/8 3/8` gives 6/8 with quarter-note BPM and two dotted-quarter clicks per bar.
- `@meter <bar> <time-signature> <click-beat>` changes the time signature or click beat from the start of a later bar. `@meter 5 6/8 3/8` gives 6/8 with two pulses starting at bar 5. The active BPM and its tempo beat continue unless a tempo change is supplied.
- `@tempo-change <bar> <offset> <BPM> <tempo-beat>` places an explicit tempo change. Count the offset in the active click beat from the beginning of that bar. `@tempo-change 5 1/2 80 3/8` sets dotted-quarter = 80 halfway through the first click beat of bar 5. Use decimal BPM without an exponent. The change applies at that point and continues up to the next tempo change.

Number animation bars from 1 and offsets from 0. Meter entries and tempo entries must each advance strictly in playback order. Place each after the opening row, either together or alongside the affected note rows. Encode meaningful, source-supported tempo changes. Small performance fluctuations can remain in the description of the recording's feel.

## Note, rest, and section rows

Use `<bar> <offset> <length> <string> <fret> [<pitch>]` for each attack. Use `- -` instead of string and fret for a rest. Write rows in order and cover every bar, including silent bars and rests. Express offsets and lengths in the click unit for the row's bar, as integers, fractions, or exact decimals. The string is the zero-based display index. A supplied sounding pitch must use ASCII accidentals, such as `F#3` or `Bb2`.

Use `@section <bar> <offset> <label>` for each section marker in playback order. Its offset is also in the click unit for that bar. For example, `@section 5 1/2 Guitar Solo` starts the section half a click beat into bar 5.

Use `@key <bar> <offset> <tonic> [<mode>]` for the opening key and each supported change, with the same bar and click-beat offset. Write the tonic and mode as the [score JSON](json-specification/json-specification-v3.md#key-marker) does: `@key 1 0 A blues` opens in A blues, `@key 9 0 F♯ phrygian dominant` changes key at bar 9, and `@key 1 0 E` names the center without a mode. The key continues until the next key marker. Use `-` in place of the tonic to clear it when a later tonal center is unknown. Omit key rows when the evidence supports no key.

```text
# A 4/4 bar followed by a 6/8 bar
@tempo 120 1/4 4/4
1 0 4 3 0 E1
@meter 2 6/8 3/8
@tempo-change 2 1/2 80 3/8
@section 2 0 Break
2 0 2 - -
```

The converter produces [v3 score JSON](json-specification/json-specification-v3.md) with the smallest grid that fits the note lengths and positions, section markers, and tempo changes. It computes absolute marker and tempo ticks by summing the ticks of earlier measures and adding the offset within the target bar. The checker also accepts old evidence files paired with v1 or v2 scores, for which the written meter and beat unit are not stored.
