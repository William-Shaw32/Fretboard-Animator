// The decided evidence table is shared by the converter and the independent score check.
const tempoHeader = /^@tempo (\d+(?:\.\d+)?) ([1-9]\d*)\/([1-9]\d*) ([1-9]\d*)\/([1-9]\d*)$/;
const tempoExample = "@tempo 98 1/4 4/4";

export interface EvidenceBeat {
  text: string;
  numerator: bigint;
  denominator: bigint;
}

interface EvidenceRow {
  where: string;
  bar: number;
  onset: EvidenceBeat;
  length: EvidenceBeat;
  position: { string: number; fret: number; pitch?: string } | null;
}

interface EvidenceSection {
  where: string;
  bar: number;
  onset: EvidenceBeat;
  label: string;
}

export interface Evidence {
  where: string;
  bpm: number;
  bpmText: string;
  beatUnit: string;
  meter: string;
  beatsPerBar: number;
  rows: EvidenceRow[];
  sections: EvidenceSection[];
}

export function greatestCommonDivisor(left: bigint, right: bigint): bigint {
  while (right !== 0n) [left, right] = [right, left % right];
  return left;
}

export function safeEvidenceInteger(value: bigint, field: string): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(`${field} exceeds the safe integer range.`);
  return Number(value);
}

function readBeat(text: string, where: string): EvidenceBeat {
  const fraction = /^(\d+)(?:\/(\d+))?$/.exec(text);
  const decimal = /^(\d*)\.(\d+)$/.exec(text);
  let numerator: bigint;
  let denominator: bigint;
  if (fraction) {
    numerator = BigInt(fraction[1]);
    denominator = BigInt(fraction[2] ?? 1);
  } else if (decimal) {
    numerator = BigInt(decimal[1] + decimal[2]);
    denominator = 10n ** BigInt(decimal[2].length);
  } else {
    throw new Error(`${where}: "${text}" must be a nonnegative beat value.`);
  }
  if (denominator === 0n) throw new Error(`${where}: "${text}" has a zero denominator.`);
  const divisor = greatestCommonDivisor(numerator, denominator);
  return { text, numerator: numerator / divisor, denominator: denominator / divisor };
}

function readInteger(text: string, field: string, minimum: number): number {
  if (!/^\d+$/.test(text) || Number(text) < minimum) {
    throw new Error(`${field} must be an integer of at least ${minimum}.`);
  }
  return safeEvidenceInteger(BigInt(text), field);
}

export function readEvidence(source: string): Evidence {
  const [header, ...lines] = source.split(/\r?\n/)
    .map((text, index) => ({ line: index + 1, cols: text.trim().split(/\s+/) }))
    .filter(({ cols }) => cols[0] && !cols[0].startsWith("#"));
  if (header?.cols[0] !== "@tempo") {
    throw new Error(`Start the evidence file with an @tempo header, for example ${tempoExample}.`);
  }

  const where = `evidence line ${header.line}`;
  const tempo = tempoHeader.exec(header.cols.join(" "));
  const bpm = Number(tempo?.[1]);
  if (!tempo || !Number.isFinite(bpm) || bpm <= 0) {
    throw new Error(`${where}: @tempo requires a positive decimal BPM, a beat-unit fraction, and a meter, for example ${tempoExample}.`);
  }
  const [, bpmText, beatNumerator, beatDenominator, meterNumerator, meterDenominator] = tempo;
  const barLength = BigInt(meterNumerator) * BigInt(beatDenominator);
  const beatLength = BigInt(meterDenominator) * BigInt(beatNumerator);
  const meter = `${meterNumerator}/${meterDenominator}`;
  const beatUnit = `${beatNumerator}/${beatDenominator}`;
  if (barLength % beatLength !== 0n) {
    throw new Error(`${where}: ${meter} does not contain a whole number of ${beatUnit} tempo beats per bar. Choose a beat unit that divides the bar and convert the BPM to that unit.`);
  }
  const beatsPerBar = safeEvidenceInteger(barLength / beatLength, `${where}: beats per bar`);
  const rows: EvidenceRow[] = [];
  const sections: EvidenceSection[] = [];

  for (const { line, cols } of lines) {
    const where = `evidence line ${line}`;
    if (cols[0] === "@tempo") throw new Error(`${where}: only one @tempo header is allowed.`);
    if (cols[0] === "@section") {
      const [, bar, onset, ...label] = cols;
      if (!bar || !onset || !label.length) throw new Error(`${where}: @section needs a bar, an offset in beats, and a label.`);
      sections.push({ where, bar: readInteger(bar, `${where}: section bar`, 1), onset: readBeat(onset, where), label: label.join(" ") });
      continue;
    }

    const [bar, offset, duration, string, fret, pitch] = cols;
    if (cols.length < 5 || cols.length > 6 || (string === "-" && (fret !== "-" || pitch))) {
      throw new Error(`${where}: use bar, offset, length, string, fret, and optional pitch. For a rest, write - - in place of string and fret.`);
    }
    const length = readBeat(duration, where);
    if (length.numerator === 0n) throw new Error(`${where}: an event must have a positive length.`);
    const position = string === "-" ? null : {
      string: readInteger(string, `${where}: string`, 0),
      fret: readInteger(fret, `${where}: fret`, 0),
      pitch,
    };
    rows.push({ where, bar: readInteger(bar, `${where}: bar`, 1), onset: readBeat(offset, where), length, position });
  }

  return { where, bpm, bpmText: bpmText.replace(/^0+(?=\d)/, ""), beatUnit, meter, beatsPerBar, rows, sections };
}
