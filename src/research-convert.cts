// Convert resolved musical evidence into the app's existing score format.
import { readFileSync, writeFileSync } from "node:fs";
import type { Passage } from "./renderer/score.js" with { "resolution-mode": "import" };
import { compareEvidence } from "./research-check.cjs";
import { greatestCommonDivisor, metersByBar, readEvidence, safeEvidenceInteger, type EvidenceBeat } from "./research-evidence.cjs";

const generatedKeys = ["schemaVersion", "bpm", "beatsPerBar", "ticksPerBeat", "timeSignatures", "tempos", "bars", "sections", "keys"];

export async function convertEvidence(evidenceText: string, metadataText: string): Promise<string> {
  const { decodeScoreJson } = await import("./renderer/score-json.js");
  const { readPassageJson } = await import("./renderer/score.js");
  const metadata = decodeScoreJson(metadataText.replace(/^\uFEFF/, "")) as Record<string, unknown>;
  for (const key of generatedKeys) {
    if (Object.hasOwn(metadata, key)) throw new Error(`Remove ${key} from the metadata. The converter derives it from the evidence.`);
  }

  const evidence = readEvidence(evidenceText);
  if (!evidence.rows.length) throw new Error("The evidence needs at least one bar of notes or explicit rests.");

  // Use exact denominators, including changes and markers that can fall between note attacks.
  const longestBar = evidence.meters.reduce((maximum, meter) => Math.max(maximum, meter.beatsPerBar), 0);
  let grid = 1n;
  function includeInGrid(beat: EvidenceBeat, where: string): void {
    grid = (grid / greatestCommonDivisor(grid, beat.denominator)) * beat.denominator;
    safeEvidenceInteger(grid * BigInt(longestBar), `${where}: the exact tick grid per measure`);
  }
  for (const { where, onset, length } of evidence.rows) {
    includeInGrid(onset, where);
    includeInGrid(length, where);
  }
  for (const markers of [evidence.sections, evidence.tempos, evidence.keys]) {
    for (const { where, onset } of markers) includeInGrid(onset, where);
  }

  const ticksPerBeat = Number(grid);
  function ticks(beat: EvidenceBeat, where: string): number {
    return safeEvidenceInteger(beat.numerator * (grid / beat.denominator), `${where}: ${beat.text} beats in ticks`);
  }

  const bars: Passage["bars"] = [];
  for (const { where, bar, onset, length, position } of evidence.rows) {
    if (bar === bars.length + 1) bars.push([]);
    if (bar !== bars.length) {
      throw new Error(`${where}: evidence bars must start at 1 and proceed in order without gaps. Write a rest for an empty bar.`);
    }
    if (position) bars[bar - 1].push([ticks(onset, where), ticks(length, where), position.string, position.fret]);
  }
  const lastMeter = evidence.meters.at(-1)!;
  if (lastMeter.bar > bars.length) throw new Error(`${lastMeter.where}: the meter change must start inside one of the evidence bars.`);
  const meterByBar = metersByBar(evidence.meters, bars.length);
  let nextBarTick = 0n;
  const barStarts = meterByBar.map(({ beatsPerBar }) => {
    const startTick = Number(nextBarTick);
    nextBarTick += BigInt(beatsPerBar) * grid;
    safeEvidenceInteger(nextBarTick, "The total tick count on the exact grid");
    return startTick;
  });

  function eventTick(where: string, bar: number, onset: EvidenceBeat, event: string): number {
    const offset = ticks(onset, where);
    const meter = meterByBar[bar - 1];
    if (!meter || offset >= meter.beatsPerBar * ticksPerBeat) {
      throw new Error(`${where}: the ${event} must start inside one of the evidence bars.`);
    }
    return barStarts[bar - 1] + offset;
  }
  const sections = evidence.sections.map(({ where, bar, onset, label }) => ({ label, startTick: eventTick(where, bar, onset, "section") }));
  const keys = evidence.keys.map(({ where, bar, onset, label }) =>
    ({ startTick: eventTick(where, bar, onset, "key marker"), tonic: label?.tonic ?? null, ...(label?.mode ? { mode: label.mode } : {}) }));
  const timeSignatures = evidence.meters.map(({ bar, numerator, denominator, beatUnit }) => ({ bar, numerator, denominator, beatUnit }));
  // The score grammar requires decimal BPM notation, even where JSON.stringify would use an exponent.
  const tempos = evidence.tempos.map(({ where, bar, onset, bpmText, beatUnit }) =>
    `    { "startTick": ${eventTick(where, bar, onset, "tempo")}, "bpm": ${bpmText}, "beatUnit": ${JSON.stringify(beatUnit)} }`);

  const body = JSON.stringify({
    schemaVersion: 3,
    ...metadata,
    ticksPerBeat,
    timeSignatures,
    bars,
    ...(sections.length ? { sections } : {}),
    ...(keys.length ? { keys } : {}),
  }, null, 2);
  const candidate = `{\n  "tempos": [\n${tempos.join(",\n")}\n  ],${body.slice(1)}\n`;
  const passage = readPassageJson(candidate);
  const problems = compareEvidence(passage, evidence);
  if (problems.length) throw new Error(problems.join("\n"));
  return candidate;
}

async function main(): Promise<void> {
  const [evidenceFile, metadataFile, outputFile, ...extra] = process.argv.slice(2);
  if (!evidenceFile || !metadataFile || !outputFile || extra.length) {
    throw new Error("Expected: research:convert -- <evidence.txt> <metadata.json> <candidate.json>");
  }
  const candidate = await convertEvidence(readFileSync(evidenceFile, "utf8"), readFileSync(metadataFile, "utf8"));
  writeFileSync(outputFile, candidate, { encoding: "utf8", flag: "wx" });
  console.log(`Wrote ${outputFile}`);
}

if (require.main === module) {
  void main().catch((error: unknown) => {
    console.error(`Fretboard Animator: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
