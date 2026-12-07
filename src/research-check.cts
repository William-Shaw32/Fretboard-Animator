// Compares a candidate animation with the evidence table it was converted from. See docs/research-guide.md.
import { readFileSync } from "node:fs";
import type { Passage } from "./renderer/score.js" with { "resolution-mode": "import" };
import { readEvidence, safeEvidenceInteger, type Evidence, type EvidenceBeat } from "./research-evidence.cjs";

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
 * Checks the evidenced tempo and bar length, then compares the evidence rows with the passage's attacks.
 * The first meaningful line is `@tempo BPM beat-unit meter`. Event rows are in units of that tempo beat.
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
  const { where, bpm, meter, beatUnit, beatsPerBar } = evidence;
  const tpb = passage.ticksPerBeat;
  const problems: string[] = [];
  if (bpm !== passage.bpm) problems.push(`${where}: ${bpm} BPM from the evidence, JSON has ${passage.bpm} BPM.`);
  if (beatsPerBar !== passage.beatsPerBar) {
    problems.push(`${where}: ${meter} and a ${beatUnit} beat imply ${beatsPerBar} beats per bar, JSON has ${passage.beatsPerBar}.`);
  }
  const toTicks = ({ text, numerator, denominator }: EvidenceBeat, where: string): number => {
    const scaled = numerator * BigInt(tpb);
    if (scaled % denominator !== 0n) problems.push(`${where}: "${text}" beats is not on the ${tpb}-tick grid`);
    const rounded = (scaled + denominator / 2n) / denominator;
    return safeEvidenceInteger(rounded, `${where}: ${text} beats in ticks`);
  };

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
    const rows = rowsByBar.get(bar) ?? [];
    let cursor = 0;
    for (const row of rows) {
      if (row.onset !== cursor) problems.push(`${row.where}: bar ${bar} is filled to beat ${1 + cursor / tpb}, but this event starts on beat ${1 + row.onset / tpb}`);
      cursor = row.onset + row.length;
    }
    if (cursor !== passage.beatsPerBar * tpb) problems.push(`bar ${bar}: the evidence fills ${cursor / tpb} of ${passage.beatsPerBar} beats`);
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
  const ticksPerBar = passage.beatsPerBar * tpb;
  const sections = evidence.sections.map(({ where, bar, onset: offset, label }) => {
    const onset = toTicks(offset, where);
    if (bar > passage.bars.length) {
      problems.push(`${where}: @section needs a bar from 1 to ${passage.bars.length}, an offset in beats, and a label, for example @section 36 1/2 Guitar Solo`);
    } else if (!(onset >= 0 && onset < ticksPerBar)) {
      problems.push(`${where}: a section offset must be inside its bar, from 0 up to ${passage.beatsPerBar} beats`);
    }
    return { where, label, tick: (bar - 1) * ticksPerBar + onset };
  });
  if (passage.sections.length && !sections.length) {
    problems.push(`the JSON has ${passage.sections.length} section markers, but the evidence has no @section rows`);
  }
  const normalize = (label: string): string => label.trim().split(/\s+/).join(" ");
  for (let i = 0; sections.length && i < Math.max(sections.length, passage.sections.length); i++) {
    const want = sections[i];
    const got = passage.sections[i];
    const gotText = got ? `"${got.label}" at ${describeTick(got.startTick, ticksPerBar, tpb)}` : "nothing";
    if (!want) problems.push(`JSON section ${i + 1}: ${gotText} has no @section row in the evidence`);
    else if (!got || normalize(got.label) !== want.label || got.startTick !== want.tick) {
      problems.push(`${want.where}: expected section "${want.label}" at ${describeTick(want.tick, ticksPerBar, tpb)}, JSON has ${gotText}`);
    }
  }
  return problems;
}

function describeTick(tick: number, ticksPerBar: number, ticksPerBeat: number): string {
  return `bar ${Math.floor(tick / ticksPerBar) + 1} beat ${1 + (tick % ticksPerBar) / ticksPerBeat} (tick ${tick})`;
}

async function main(): Promise<void> {
  const [scoreFile, evidenceFile, ...extra] = process.argv.slice(2);
  if (!scoreFile || !evidenceFile || extra.length > 0) throw new Error(usage);
  const { readPassageJson } = await import("./renderer/score.js");
  const passage = readPassageJson(readFileSync(scoreFile, "utf8"));
  const problems = checkEvidence(passage, readFileSync(evidenceFile, "utf8"));
  const tpb = passage.ticksPerBeat;

  let n = 0;
  console.log({ bpm: passage.bpm, beatsPerBar: passage.beatsPerBar, ticksPerBeat: tpb, bars: passage.bars.length,
    attacks: passage.notes.length, seconds: +passage.duration.toFixed(3) });
  console.table(passage.bars.flatMap((tuples, index) => tuples.map(([tick, length, string, fret]) => {
    const { start, end } = passage.notes[n++];
    const open = passage.tuning[string].midi;
    return { bar: index + 1, beat: 1 + tick / tpb, tick, length, string: `${string} (${spell(open)})`,
      fret, pitch: spell(open + fret), start: +start.toFixed(3), end: +end.toFixed(3) };
  })));
  if (passage.sections.length) {
    const ticksPerBar = passage.beatsPerBar * tpb;
    console.table(passage.sections.map(({ label, startTick, startSeconds }) => ({ section: label,
      bar: Math.floor(startTick / ticksPerBar) + 1, beat: 1 + (startTick % ticksPerBar) / tpb, tick: startTick, start: +startSeconds.toFixed(3) })));
  }
  console.log(problems.length ? `MISMATCHES:\n${problems.join("\n")}` : "PASS: tempo, beats per bar, attacks, and sections match the evidence.");
  process.exitCode = problems.length ? 1 : 0;
}

if (require.main === module) {
  void main().catch((error: unknown) => {
    console.error(`Fretboard Animator: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
