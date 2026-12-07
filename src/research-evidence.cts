// The decided evidence table is shared by the converter and the independent score check.
const tempoExample = "@tempo 98 1/4 4/4";
const decimalBpm = /^\d+(?:\.\d+)?$/;
const positiveFraction = /^([1-9]\d*)\/([1-9]\d*)$/;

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

/** A key named by an @key row: a tonic and an optional mode, written as in the score JSON. */
export interface EvidenceKey {
  tonic: string;
  mode?: string;
}

interface EvidenceMarker<Label = string> {
  where: string;
  bar: number;
  onset: EvidenceBeat;
  label: Label;
}

export interface Evidence {
  meters: EvidenceMeter[];
  tempos: EvidenceTempo[];
  rows: EvidenceRow[];
  sections: EvidenceMarker[];
  keys: EvidenceMarker<EvidenceKey | null>[];
}

interface EvidenceMeter {
  where: string;
  bar: number;
  numerator: number;
  denominator: number;
  beatUnit: string;
  beatsPerBar: number;
}

interface EvidenceTempo {
  where: string;
  bar: number;
  onset: EvidenceBeat;
  bpm: number;
  bpmText: string;
  beatUnit: string;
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

function readMeter(where: string, bar: number, signature: string, beatUnit: string): EvidenceMeter {
  const [, numerator, denominator] = positiveFraction.exec(signature)!;
  const [, beatNumerator, beatDenominator] = positiveFraction.exec(beatUnit)!;
  const barLength = BigInt(numerator) * BigInt(beatDenominator);
  const beatLength = BigInt(denominator) * BigInt(beatNumerator);
  if (barLength % beatLength !== 0n) {
    throw new Error(`${where}: ${signature} does not contain a whole number of ${beatUnit} click beats per bar. Choose a click beat that divides the bar.`);
  }
  return { where, bar, numerator: readInteger(numerator, `${where}: meter numerator`, 1),
    denominator: readInteger(denominator, `${where}: meter denominator`, 1), beatUnit,
    beatsPerBar: safeEvidenceInteger(barLength / beatLength, `${where}: beats per bar`) };
}

function readTempo(where: string, bar: number, onset: EvidenceBeat, bpmText: string, beatUnit: string): EvidenceTempo {
  const bpm = Number(bpmText);
  if (!decimalBpm.test(bpmText) || !Number.isFinite(bpm) || bpm <= 0 || !positiveFraction.test(beatUnit)) {
    throw new Error(`${where}: tempo requires a positive decimal BPM and a beat-unit fraction.`);
  }
  return { where, bar, onset, bpm, bpmText: bpmText.replace(/^0+(?=\d)/, ""), beatUnit };
}

export function equivalentBeatUnits(left: string, right: string): boolean {
  const [leftNumerator, leftDenominator] = left.split("/").map(BigInt);
  const [rightNumerator, rightDenominator] = right.split("/").map(BigInt);
  return leftNumerator * rightDenominator === rightNumerator * leftDenominator;
}

export function metersByBar(meters: EvidenceMeter[], barCount: number): EvidenceMeter[] {
  let index = 0;
  return Array.from({ length: barCount }, (_, barIndex) => {
    if (meters[index + 1]?.bar === barIndex + 1) index++;
    return meters[index];
  });
}

export function readEvidence(source: string): Evidence {
  const [header, ...lines] = source.split(/\r?\n/)
    .map((text, index) => ({ line: index + 1, cols: text.trim().split(/\s+/) }))
    .filter(({ cols }) => cols[0] && !cols[0].startsWith("#"));
  if (header?.cols[0] !== "@tempo") {
    throw new Error(`Start the evidence file with an @tempo header, for example ${tempoExample}.`);
  }

  const where = `evidence line ${header.line}: @tempo`;
  const [, bpmText, tempoBeatUnit, signature, clickBeatUnit = tempoBeatUnit] = header.cols;
  if (header.cols.length < 4 || header.cols.length > 5 || !positiveFraction.test(signature) || !positiveFraction.test(clickBeatUnit)) {
    throw new Error(`${where} requires a positive decimal BPM, a tempo beat, a meter, and optionally a click beat, for example ${tempoExample}.`);
  }
  const tempos = [readTempo(where, 1, readBeat("0", where), bpmText, tempoBeatUnit)];
  const meters = [readMeter(where, 1, signature, clickBeatUnit)];
  const rows: EvidenceRow[] = [];
  const sections: EvidenceMarker[] = [];
  const keys: EvidenceMarker<EvidenceKey | null>[] = [];

  for (const { line, cols } of lines) {
    const where = `evidence line ${line}`;
    if (cols[0] === "@tempo") throw new Error(`${where}: only one @tempo header is allowed.`);
    if (cols[0] === "@meter") {
      const [, barText, signature, beatUnit] = cols;
      if (cols.length !== 4 || !positiveFraction.test(signature) || !positiveFraction.test(beatUnit)) {
        throw new Error(`${where}: use @meter <bar> <time-signature> <click-beat>.`);
      }
      const bar = readInteger(barText, `${where}: meter bar`, 1);
      if (bar <= meters.at(-1)!.bar) throw new Error(`${where}: meter changes must advance to a later bar.`);
      meters.push(readMeter(where, bar, signature, beatUnit));
      continue;
    }
    if (cols[0] === "@tempo-change") {
      const [, barText, offset, bpmText, beatUnit] = cols;
      if (cols.length !== 5) throw new Error(`${where}: use @tempo-change <bar> <offset> <BPM> <tempo-beat>.`);
      const bar = readInteger(barText, `${where}: tempo bar`, 1);
      const onset = readBeat(offset, where);
      const previous = tempos.at(-1)!;
      if (bar < previous.bar || (bar === previous.bar && onset.numerator * previous.onset.denominator <= previous.onset.numerator * onset.denominator)) {
        throw new Error(`${where}: tempo changes must advance to a later position.`);
      }
      tempos.push(readTempo(where, bar, onset, bpmText, beatUnit));
      continue;
    }
    const marker = cols[0];
    if (marker === "@section" || marker === "@key") {
      const [, bar, onset, ...label] = cols;
      if (!bar || !onset || !label.length) throw new Error(`${where}: ${marker} needs a bar, an offset in beats, and a label.`);
      const name = label.join(" ");
      const position = { where, bar: readInteger(bar, `${where}: ${marker} bar`, 1), onset: readBeat(onset, where) };
      if (marker === "@section") sections.push({ ...position, label: name });
      else if (name === "-") keys.push({ ...position, label: null });
      else {
        // "@key 1 0 E♭ blues": the tonic, then any mode in the JSON's words. The Parser checks the names.
        const [tonic, ...mode] = label;
        keys.push({ ...position, label: mode.length ? { tonic, mode: mode.join(" ") } : { tonic } });
      }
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

  return { meters, tempos, rows, sections, keys };
}
