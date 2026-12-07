# Fretboard Animator JSON Specification Update Guide

Treat the score format as a versioned language. For a given version, a file has a defined validity and, if valid, a defined meaning. Every conforming reader MUST derive the same note events, tuning, pitches, timing, rests, and end position from the same file. Claude, Codex, hand authors, and importers all target the same format.

Read this guide before adding a feature that changes what scores can express or how the app interprets them. Use it when editing a Fretboard Animator JSON specification ([v1](json-specification-v1.md) or [v2](json-specification-v2.md)), changing the [Parser](../../src/renderer/score.ts), or adding a new way to produce or import a score. Apply the checks relevant to the change. The specification defines the contract, the Parser implements it, and the examples show the intended result.

## 1. Establish the current contract

Before editing, read the entire specification for the affected version. Follow the rules into the Parser and the consuming code. For a timing change, trace the conversion in the Parser, sampling in the [audio engine](../../src/renderer/audio.ts), and highlight lookup in the [renderer](../../src/renderer/renderer.ts). For a tuning change, also check how the [fretboard](../../src/renderer/fretboard.ts) maps string indices to display rows.

Write down the intended change in concrete terms. Identify which input or behavior should change, which previously valid examples are affected, and how to observe the difference. Save the current result for a small affected fixture before editing. Record any relevant gap between the written rules and what the current Parser accepts. A permissive implementation alone is evidence of current behavior, and the specification determines whether that behavior is part of the format.

Use one authoritative rule for each property. If a rule already lives in a field table or timing definition, edit it there and update or link the dependent text. Search the rest of the specification for the field name, its unit or index, and any formulas, examples, or exceptions that depend on it.

## 2. Decide compatibility before writing the rule

A format version is a promise about both **which files are valid** and **what a valid file means**. Check acceptance and interpretation separately.

| Change | Treatment |
| --- | --- |
| Clarify prose, fix a spelling error, or add an example that demonstrates an existing rule | Keep the version. Check affected examples against the existing contract. |
| Correct the implementation so that it follows an existing rule | Keep the version. Add a regression case for the discrepancy and check existing files that may have relied on it. |
| Change the valid file grammar, a field's meaning, units, indexing, default, layout, or playback semantics | Ask the user whether to update the current version in place or define a new `schemaVersion` (see below). Adding a key to a closed object shape is a grammar change. |

### Ask the user before changing what a version accepts or means

Before changing which files a version accepts or what they mean, ask the user whether to update the current version in place or define a new version. Don't decide this yourself, and don't change the specification or the Parser until the user answers. In the question, describe the change, which saved animations and fixtures it affects, and what each option would involve.

The user wants new versions only for major changes, such as a new musical feature or a change to how existing scores are interpreted. Expect smaller changes, such as tightening a bound that no saved animation exceeds, to update the current version in place. When updating in place, check every saved animation in the library and every fixture against the new rule first, and report any that would stop loading.

For a new version, state how the app recognizes it, what each supported version accepts, and how unrecognized or missing versions fail. Keep older valid files loadable with their original interpretation. When tightening checks exposes older files that relied on permissive handling, establish how those files will be handled before changing the importer. Treat repair or conversion as a separate, explicit operation with a preserved original and a defined outcome for values that cannot be converted faithfully.

For an old valid fixture, compare specific outputs across the change. A file that still opens can still regress if the string mapping, attack count, note lengths, or total duration changes.

## 3. Define the rule in executable terms

Write requirements so a developer can implement them and turn each one into a test. Use `MUST` for a condition of validity. State what a reader does when a condition fails. Put recommendations for score authors in separate prose so acceptance stays predictable.

For a new or changed field, tuple slot, or event, specify the following where applicable.

- Exact key or positional index, JSON type, allowed shape, and whether it is required. Define what omission means and whether `null` is a valid value. Make the handling of extra keys or tuple entries explicit.
- Unit, origin, precision, and inclusive or exclusive bounds. State whether a number is a raw JSON token, a decoded value, an integer tick count, a rate, or a derived time. Define any default and its trigger.
- Order and identity. State which arrays preserve order, what indices refer to, and how simultaneous events or equal positions are resolved when supported. For fretboard data, distinguish physical string order from pitch order.
- Dependencies. State which fields supply the limits, what combination is invalid, and which field is authoritative when another field is a label or a derived value. Define which inputs affect playback and which are display metadata.
- Derived result and failure. Give the formula or a short procedure with defined inputs and outputs. Specify the behavior for malformed, unsupported, or out-of-range data and identify the validation stage that handles it.

Use an explicit predicate or worked boundary example where wording could support two interpretations. For example, `onsetTick + durationTicks <= ticksPerBar` defines the measure boundary directly. State the active interval separately. For v1 it is `[start, end)`, so adjacency is legal and only the new note is active at a shared boundary.

## 4. Check the surrounding rules together

Trace a concrete file from its JSON text through validation, timed notes, audio, and the fretboard. Then change one value to the nearest failing case and trace where it is rejected. Reconcile every affected table, formula, example, and implementation path before considering the change ready.

| Area | Questions to resolve |
| --- | --- |
| Grammar and version | Do the required and optional keys, allowed nesting, and tuple lengths agree across the tables and examples? Is version selection explicit? Can a duplicate key, a missing field, or a default change which interpretation wins? |
| Time and events | Do the tempo unit, tick grid, measure capacity, legal order, and overlap rules still fit together? Is it clear what happens at the start, a note boundary, a bar line, a rest, and the final tick? Check repeats, attacks, and silent measures when relevant. |
| Tuning and pitch | Does the string index select the same physical string in the JSON, audio, and view? Do fret 0, the highest valid fret, and alternate tunings still produce the intended MIDI pitch and label? Do all derived pitches fit their stated range? |
| Arithmetic and playback | Are the intermediate products and sums safe at the stated bounds? Can conversion to seconds or sample indices collapse or move a boundary? Do audio and highlight code use the same timed events and agree on the end position? |
| Import and storage | Does every affected entry point give the same accepted score the same meaning? Are errors actionable, and is a file fully validated before it replaces the current score or gets saved? If original JSON is kept, can it be reopened with the same version and meaning? |

Distinguish **file validity** from a particular application's playback or resource limits. A buffer allocation failure is an implementation limit unless the version's contract explicitly defines that limit. For wider ranges or longer scores, check bounded file size and structure, safe tick arithmetic, finite duration, and the size of audio buffers before allocation. The current engine renders the complete passage into a buffer. Estimate its sample count from duration and sample rate and account for channels, sample size, and temporary copies when choosing consumer limits.

## 5. Enforce each rule where it can actually be checked

Raw-text checks precede ordinary JSON decoding when decoding would discard the evidence. Duplicate keys, including equivalent escaped spellings such as `"bpm"` and `"b\u0070m"`, are a text-level example. Numeric token rules are another. A decoded object cannot tell whether an integer originally had a decimal point or exponent. Test these rules with the original text. Check decoded structure and musical relationships at the object and score stages. If a tool hands over an already decoded object, document which rules are checked on that path or how it produces conforming JSON for storage.

Keep one shared validation pipeline for the player, file import, library, and future MCP tools. A structural schema, if introduced, and the executable checks must agree on the wire format. Put calculations and cross-field rules at the layer that can enforce them. Return a useful error that identifies the version, field, measure, or event when available. Treat metadata from imported JSON as text and route the document only through data parsing and score handling.

The local save command and desktop player both validate score text through `readPassageJson`. The command additionally validates UTF-8 bytes before handing text to the Parser. Exercise the real entry points when verifying checks. If a change leaves a gap between an authoring rule and runtime enforcement, describe the gap in the specification and the change summary.

## 6. Test with real example JSON

For a format or behavior change, add or update a reproducible example that isolates the rule. Use a complete, small JSON file when exercising loading or playback. An invalid fixture should violate one rule at a time so a rejection proves the intended check. For a clarification, re-run the affected examples and confirm that their interpretation stays the same.

| Fixture | Result to verify |
| --- | --- |
| Smallest valid case for the change | The intended version is selected. Assert the accepted values and exact derived tick, string, fret, or MIDI values that the rule affects. |
| Closest invalid case | The correct stage rejects it for the intended reason. The import leaves the prior playable score and saved data intact. |
| Both sides of a changed boundary | Pair first and last valid values with the closest invalid values. For playback intervals, check just before the end, at the end, and after it where those are meaningful. |
| A case combining the rule with an existing rule | Exercise an interaction likely to break, such as an open string at an exact bar boundary, a silent last measure, or a repeated pitch with separate attacks. |
| Existing supported-version files | Re-run the complete v1 example and the [`T-Bone Shuffle` fixture](../../test/fixtures/t-bone-shuffle-v1.json). Preserve their interpreted event counts, pitches, timing, and total duration. Keep a representative fixture for each supported version when adding versions. |
| Version selection and malformed input | For changes to dispatch or loading, check supported, missing, and unsupported versions, plus relevant malformed text. Use raw files for text-only rules. |

A useful v1 boundary pair starts with the complete example from the specification at 120 BPM and three ticks per beat. Replace its first measure with `[[0, 3, 3, 0], [3, 3, 2, 2]]`. The open E1 ends at 0.5 seconds and B1 starts at 0.5 seconds. At that instant only B1 is active. Moving the second onset from tick 3 to tick 2 makes the measure invalid even though the notes use different strings.

Assert integers and identity exactly. For derived seconds or frequencies, choose an explicit tolerance small enough to detect a boundary or pitch error and state it in the test. When testing playback, verify the sample or event boundary and the corresponding highlight using the playback clock. For an audio or rendering change, also check the actual local player with an affected score.

Use `npm.cmd run build` to compile the project. Run the relevant automated tests when available. Otherwise, execute a reproducible check that loads the actual fixtures through the applicable entry point, and retain the fixture or command when it will matter to future changes. Record enough detail for another contributor to repeat the check.

## 7. Review before handing off

- The intended change and version decision are stated, including the effect on previously valid and previously tolerated files where relevant.
- The edited requirements define exact inputs, outcomes, and boundaries, and agree with their examples, formulas, and adjacent rules.
- The Parser, applicable consumers, and documentation agree on the verified behavior. Any current enforcement or coverage gap is identified precisely.
- Positive, negative, boundary, interaction, and historical fixtures relevant to the change were run at the appropriate layer, with actual results recorded. Include playback evidence when the change affects sound or highlighting.
- The handoff names the files or rules that changed, the compatibility impact, and any follow-up needed to enforce the contract. Preserve unrelated work.
