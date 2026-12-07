// Compares a candidate animation with the evidence table it was converted from. See docs/research-guide.md.
import { readFileSync } from "node:fs";
import type { Passage } from "./renderer/score.js" with { "resolution-mode": "import" };
import { equivalentBeatUnits, metersByBar, readEvidence, safeEvidenceInteger, type Evidence, type EvidenceBeat } from "./research-evidence.cjs";

const usage = "Expected: research:check -- <animation.json> <evidence.txt>";
const names = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const letters: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const accidentals: Record<string, number> = { "#": 1, b: -1, "": 0 };

/** Spells a MIDI note in ASCII, such as F#3, so the output reads correctly in any console. */
export function spell(midi: number): string {
  return names[midi % 12] + (Math.floor(midi / 12) - 1);
}

function toMidi(text: string): number {
  const match = /^([A-G])([#b]?)(-?\d+)$/.exec(text);
  return match ? 12 * (Number(match[3]) + 1) + letters[match[1]] + accidentals[match[2]] : NaN;
}

/**
 * Checks the evidenced meter, tempo, attacks, and section markers against the parsed score.
 * Returns the problems found; an empty list means the passage matches.
 */
export function checkEvidence(passage: Passage, evidenceText: string): string[] {
  try {
    return compareEvidence(passage, readEvidence(evidenceText));
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return [error.message];
  }
}

export function compareEvidence(passage: Passage, evidence: Evidence): string[] {
  const tpb = passage.ticksPerBeat;
  const { bars, tempos } = passage.timing;
  const problems: string[] = [];
  const toTicks = ({ text, numerator, denominator }: EvidenceBeat, where: string): number => {
    const scaled = numerator * BigInt(tpb);
    if (scaled % denominator !== 0n) problems.push(`${where}: "${text}" beats is not on the ${tpb}-tick grid`);
    const rounded = (scaled + denominator / 2n) / denominator;
    return safeEvidenceInteger(rounded, `${where}: ${text} beats in ticks`);
  };

  if (passage.schemaVersion < 3) {
    const [{ where, bpm, beatUnit: tempoBeatUnit }] = evidence.tempos;
    const [{ numerator, denominator, beatUnit, beatsPerBar }] = evidence.meters;
    const scoreBpm = tempos[0].bpm;
    const scoreBeats = bars[0].beatsPerBar;
    if (bpm !== scoreBpm) problems.push(`${where}: ${bpm} BPM from the evidence, JSON has ${scoreBpm} BPM.`);
    if (beatsPerBar !== scoreBeats) {
      problems.push(`${where}: ${numerator}/${denominator} and a ${beatUnit} beat imply ${beatsPerBar} beats per bar, JSON has ${scoreBeats}.`);
    }
    if (evidence.meters.length > 1 || evidence.tempos.length > 1 || !equivalentBeatUnits(tempoBeatUnit, beatUnit)) {
      problems.push(`${where}: use a v3 score for meter changes, tempo changes, or separate click and tempo beats.`);
    }
  } else {
    let previousMeterProblem: string | undefined;
    metersByBar(evidence.meters, bars.length).forEach((meter, index) => {
      const { numerator, denominator, beatUnit } = bars[index];
      const mismatch = meter.numerator !== numerator || meter.denominator !== denominator || !beatUnit || !equivalentBeatUnits(meter.beatUnit, beatUnit);
      const problem = mismatch ? `expected ${meter.numerator}/${meter.denominator} with a ${meter.beatUnit} click beat, JSON has ${numerator}/${denominator} with a ${beatUnit} click beat.` : undefined;
      if (problem && problem !== previousMeterProblem) problems.push(`${meter.where}: bar ${index + 1} ${problem}`);
      previousMeterProblem = problem;
    });
    for (const meter of evidence.meters) {
      if (meter.bar > bars.length) problems.push(`${meter.where}: meter change refers to a bar the JSON doesn't have.`);
    }
    for (let index = 0; index < Math.max(tempos.length, evidence.tempos.length); index++) {
      const want = evidence.tempos[index];
      const got = tempos[index];
      if (!want) {
        problems.push(`JSON tempo ${index + 1}: ${got.bpm} BPM at ${describeTick(passage, got.startTick)} has no matching tempo row in the evidence.`);
        continue;
      }
      const bar = bars[want.bar - 1];
      const offset = toTicks(want.onset, want.where);
      if (!bar || offset >= bar.endTick - bar.startTick) {
        problems.push(`${want.where}: the tempo change must start inside one of the score bars.`);
        continue;
      }
      const tick = bar.startTick + offset;
      if (!got || got.bpm !== want.bpm || got.startTick !== tick || !got.beatUnit || !equivalentBeatUnits(want.beatUnit, got.beatUnit)) {
        const gotText = got ? `${got.bpm} BPM (${got.beatUnit}) at ${describeTick(passage, got.startTick)}` : "nothing";
        problems.push(`${want.where}: expected ${want.bpm} BPM (${want.beatUnit}) at ${describeTick(passage, tick)}, JSON has ${gotText}.`);
      }
    }
  }

  const notes = evidence.rows.map(({ where, bar, onset, length, position }) => ({
    where, bar, onset: toTicks(onset, where), length: toTicks(length, where), position,
  }));
  const rowsByBar = new Map<number, typeof notes>();
  for (const row of notes) {
    const rows = rowsByBar.get(row.bar);
    if (rows) rows.push(row);
    else rowsByBar.set(row.bar, [row]);
  }

  passage.bars.forEach((tuples, index) => {
    const bar = index + 1;
    const { beatsPerBar } = bars[index];
    const rows = rowsByBar.get(bar) ?? [];
    let cursor = 0;
    for (const row of rows) {
      if (row.onset !== cursor) problems.push(`${row.where}: bar ${bar} is filled to beat ${1 + cursor / tpb}, but this event starts on beat ${1 + row.onset / tpb}`);
      cursor = row.onset + row.length;
    }
    if (cursor !== beatsPerBar * tpb) problems.push(`bar ${bar}: the evidence fills ${cursor / tpb} of ${beatsPerBar} beats`);
    const attacks = rows.flatMap(({ where, onset, length, position }) => position ? [{ where, onset, length, ...position }] : []);
    if (attacks.length !== tuples.length) problems.push(`bar ${bar}: ${attacks.length} attacks in the evidence, ${tuples.length} in the JSON`);
    attacks.forEach(({ where, onset, length, string, fret, pitch }, index) => {
      const want = [onset, length, string, fret];
      const got = tuples[index];
      if (!got || want.some((value, k) => value !== got[k])) problems.push(`${where}: expected [${want}] in bar ${bar}, JSON has ${got ? `[${got}]` : "nothing"}`);
      const open = passage.tuning[string]?.midi;
      if (pitch && (open === undefined || toMidi(pitch) !== open + fret)) {
        problems.push(`${where}: string ${string} fret ${fret} sounds ${open === undefined ? "nothing" : spell(open + fret)}, not ${pitch}`);
      }
    });
  });
  const strays = notes.filter((row) => row.bar > passage.bars.length);
  if (strays.length) problems.push(`evidence rows for bars the JSON doesn't have: ${strays.map((row) => row.where).join(", ")}`);

  // Section rows: `@section bar offset label`, in the same beat units as event rows. They must match the
  // JSON's markers one for one, in order, because the markers are stored as ticks that are easy to miscount.
  const sections = evidence.sections.map(({ where, bar, onset: offset, label }) => {
    const onset = toTicks(offset, where);
    const timing = bars[bar - 1];
    if (!timing) {
      problems.push(`${where}: @section needs a bar from 1 to ${passage.bars.length}, an offset in beats, and a label, for example @section 36 1/2 Guitar Solo`);
    } else if (onset >= timing.endTick - timing.startTick) {
      problems.push(`${where}: a section offset must be inside its bar, from 0 up to ${timing.beatsPerBar} beats`);
    }
    return { where, label, tick: timing && timing.startTick + onset };
  });
  if (passage.sections.length && !sections.length) {
    problems.push(`the JSON has ${passage.sections.length} section markers, but the evidence has no @section rows`);
  }
  const normalize = (label: string): string => label.trim().split(/\s+/).join(" ");
  for (let i = 0; sections.length && i < Math.max(sections.length, passage.sections.length); i++) {
    const want = sections[i];
    const got = passage.sections[i];
    const gotText = got ? `"${got.label}" at ${describeTick(passage, got.startTick)}` : "nothing";
    if (!want) problems.push(`JSON section ${i + 1}: ${gotText} has no @section row in the evidence`);
    else if (want.tick !== undefined && (!got || normalize(got.label) !== want.label || got.startTick !== want.tick)) {
      problems.push(`${want.where}: expected section "${want.label}" at ${describeTick(passage, want.tick)}, JSON has ${gotText}`);
    }
  }
  for (let index = 0; index < Math.max(evidence.keys.length, passage.keys.length); index++) {
    const want = evidence.keys[index];
    const got = passage.keys[index];
    if (!want) {
      problems.push(`JSON key marker ${index + 1} at ${describeTick(passage, got.startTick)} has no matching @key row in the evidence.`);
      continue;
    }
    const bar = bars[want.bar - 1];
    const offset = toTicks(want.onset, want.where);
    if (!bar || offset >= bar.endTick - bar.startTick) {
      problems.push(`${want.where}: the key marker must start inside one of the score bars.`);
      continue;
    }
    const tick = bar.startTick + offset;
    // Compare as the evidence writes a key: the tonic, then any mode, or "-" where it's unknown.
    const name = (key: { tonic: string | null; mode?: string } | null): string =>
      key?.tonic ? [key.tonic, key.mode].filter(Boolean).join(" ") : "-";
    if (!got || name(got) !== name(want.label) || got.startTick !== tick) {
      const gotText = got ? `"${name(got)}" at ${describeTick(passage, got.startTick)}` : "nothing";
      problems.push(`${want.where}: expected key "${name(want.label)}" at ${describeTick(passage, tick)}, JSON has ${gotText}.`);
    }
  }
  return problems;
}

function locateTick(passage: Passage, tick: number): { bar: number; beat: number } {
  const index = passage.timing.barIndexAtTick(tick);
  const offset = tick - passage.timing.bars[index].startTick;
  return { bar: index + 1, beat: 1 + offset / passage.ticksPerBeat };
}

function describeTick(passage: Passage, tick: number): string {
  const { bar, beat } = locateTick(passage, tick);
  return `bar ${bar} beat ${beat} (tick ${tick})`;
}

async function main(): Promise<void> {
  const [scoreFile, evidenceFile, ...extra] = process.argv.slice(2);
  if (!scoreFile || !evidenceFile || extra.length > 0) throw new Error(usage);
  const { readPassageJson } = await import("./renderer/score.js");
  const passage = readPassageJson(readFileSync(scoreFile, "utf8"));
  const problems = checkEvidence(passage, readFileSync(evidenceFile, "utf8"));
  const tpb = passage.ticksPerBeat;

  let n = 0;
  console.log({ bpm: passage.timing.tempos[0].bpm, beatsPerBar: passage.timing.bars[0].beatsPerBar, ticksPerBeat: tpb, bars: passage.bars.length,
    attacks: passage.notes.length, seconds: +passage.duration.toFixed(3) });
  if (passage.schemaVersion === 3) {
    const bars = passage.timing.bars;
    console.table(bars.flatMap(({ numerator, denominator, beatUnit }, index) => {
      const previous = bars[index - 1];
      if (previous?.numerator === numerator && previous?.denominator === denominator && previous?.beatUnit === beatUnit) return [];
      return [{ bar: index + 1, meter: `${numerator}/${denominator}`, clickBeat: beatUnit }];
    }));
    console.table(passage.timing.tempos.map(({ startTick, bpm, beatUnit }) => ({
      ...locateTick(passage, startTick), bpm, tempoBeat: beatUnit, start: +passage.timing.secondsAtTick(startTick).toFixed(3),
    })));
  }
  console.table(passage.bars.flatMap((tuples, index) => tuples.map(([tick, length, string, fret]) => {
    const { start, end } = passage.notes[n++];
    const open = passage.tuning[string].midi;
    return { bar: index + 1, beat: 1 + tick / tpb, tick, length, string: `${string} (${spell(open)})`,
      fret, pitch: spell(open + fret), start: +start.toFixed(3), end: +end.toFixed(3) };
  })));
  if (passage.sections.length) {
    console.table(passage.sections.map(({ label, startTick, startSeconds }) => ({ section: label,
      ...locateTick(passage, startTick), tick: startTick, start: +startSeconds.toFixed(3) })));
  }
  if (passage.keys.length) {
    console.table(passage.keys.map(({ label, startTick, startSeconds }) => ({ key: label,
      ...locateTick(passage, startTick), tick: startTick, start: +startSeconds.toFixed(3) })));
  }
  console.log(problems.length ? `MISMATCHES:\n${problems.join("\n")}` : "PASS: meter, tempo, attacks, sections, and key markers match the evidence.");
  process.exitCode = problems.length ? 1 : 0;
}

if (require.main === module) {
  void main().catch((error: unknown) => {
    console.error(`Fretboard Animator: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
