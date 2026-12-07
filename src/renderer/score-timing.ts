export interface ScoreMeter {
  bar: number;
  beatsPerBar: number;
  numerator?: number;
  denominator?: number;
  beatUnit?: string;
}

export interface ScoreTempo {
  startTick: number;
  bpm: number;
  beatUnit?: string;
}

export interface TimedBar extends Omit<ScoreMeter, "bar"> {
  startTick: number;
  endTick: number;
  startSeconds: number;
  endSeconds: number;
}

export interface ScoreTiming {
  bars: readonly TimedBar[];
  tempos: readonly ScoreTempo[];
  totalTicks: number;
  duration: number;
  secondsAtTick(tick: number): number;
  tickAtSeconds(seconds: number): number;
  barIndexAtTick(tick: number): number;
  bpmAtTick(tick: number): ScoreTempo;
}

interface TimeSpan {
  startTick: number;
  startSeconds: number;
  secondsPerTick: number;
}

export function readBeatUnit(value: unknown, field: string): [number, number] {
  const match = typeof value === "string" && /^([1-9]\d*)\/([1-9]\d*)$/.exec(value);
  if (match) {
    const numerator = Number(match[1]);
    const denominator = Number(match[2]);
    if (Number.isSafeInteger(numerator) && Number.isSafeInteger(denominator)) return [numerator, denominator];
  }
  throw new Error(`${field} must be a fraction of a whole note, using positive safe integers such as "1/4" or "3/8".`);
}

function beatRatio(bar: string | undefined, tempo: string | undefined): number {
  if (!bar || !tempo) return 1; // Legacy scores use the same unspecified beat for both.
  const [barNumerator, barDenominator] = readBeatUnit(bar, "Meter beat unit");
  const [tempoNumerator, tempoDenominator] = readBeatUnit(tempo, "Tempo beat unit");
  return (barNumerator * tempoDenominator) / (barDenominator * tempoNumerator);
}

function indexAt<T>(items: readonly T[], target: number, position: (item: T) => number): number {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (position(items[mid]) <= target) low = mid + 1;
    else high = mid;
  }
  return Math.max(0, low - 1);
}

export function createScoreTiming(
  barCount: number, ticksPerBeat: number, meters: readonly ScoreMeter[], tempos: readonly ScoreTempo[],
): ScoreTiming {
  const bars: TimedBar[] = [];
  let meterIndex = 0;
  let totalTicks = 0;
  for (let bar = 1; bar <= barCount; bar++) {
    if (meters[meterIndex + 1]?.bar === bar) meterIndex++;
    const { beatsPerBar, numerator, denominator, beatUnit } = meters[meterIndex];
    const barTicks = beatsPerBar * ticksPerBeat;
    if (!Number.isSafeInteger(barTicks)) throw new Error(`The tick count in measure ${bar} exceeds the safe integer range.`);
    const endTick = totalTicks + barTicks;
    if (!Number.isSafeInteger(endTick)) throw new Error("The total tick count exceeds the safe integer range.");
    bars.push({ startTick: totalTicks, endTick, startSeconds: 0, endSeconds: 0, beatsPerBar, numerator, denominator, beatUnit });
    totalTicks = endTick;
  }
  if (tempos[tempos.length - 1].startTick >= totalTicks) {
    throw new Error(`A tempo startTick must be inside the passage, from 0 through ${totalTicks - 1}.`);
  }

  const spans: TimeSpan[] = [];
  let tempoIndex = 0;
  const elapsed = (tick: number, span: TimeSpan) => span.startSeconds + (tick - span.startTick) * span.secondsPerTick;
  function checkSpanEnd(span: TimeSpan, endTick: number): number {
    const end = elapsed(endTick, span);
    if (!Number.isFinite(end) || !(end > elapsed(endTick - 1, span))) {
      throw new Error(`The timing near tick ${endTick} cannot represent distinct finite tick boundaries.`);
    }
    return end;
  }
  function changeRate(tick: number, meterUnit: string | undefined): void {
    const tempo = tempos[tempoIndex];
    const secondsPerTick = 60 / tempo.bpm / ticksPerBeat * beatRatio(meterUnit, tempo.beatUnit);
    if (!(secondsPerTick > 0) || !Number.isFinite(secondsPerTick)) {
      throw new Error(`The tempo at tick ${tempo.startTick} does not produce a finite positive tick duration.`);
    }
    const prior = spans.at(-1);
    if (prior?.secondsPerTick !== secondsPerTick) {
      const startSeconds = prior ? checkSpanEnd(prior, tick) : 0;
      if (!(startSeconds + secondsPerTick > startSeconds)) {
        throw new Error(`The timing at tick ${tick} cannot represent distinct tick boundaries.`);
      }
      spans.push({ startTick: tick, startSeconds, secondsPerTick });
    }
  }

  for (const bar of bars) {
    if (tempos[tempoIndex + 1]?.startTick === bar.startTick) tempoIndex++;
    changeRate(bar.startTick, bar.beatUnit);
    bar.startSeconds = elapsed(bar.startTick, spans[spans.length - 1]);
    while (tempoIndex + 1 < tempos.length && tempos[tempoIndex + 1].startTick < bar.endTick) {
      tempoIndex++;
      changeRate(tempos[tempoIndex].startTick, bar.beatUnit);
    }
    bar.endSeconds = elapsed(bar.endTick, spans[spans.length - 1]);
    if (!Number.isFinite(bar.endSeconds) || !(bar.endSeconds > bar.startSeconds)) {
      throw new Error("The calculated animation duration must have finite, increasing bar boundaries.");
    }
  }

  // Retain the original endpoint arithmetic for saved v1/v2 scores.
  const lastBar = bars[bars.length - 1];
  const duration = meters[0].beatUnit
    ? checkSpanEnd(spans[spans.length - 1], totalTicks)
    : barCount * bars[0].endSeconds;
  if (!Number.isFinite(duration)) throw new Error("The calculated animation duration must be finite.");
  lastBar.endSeconds = duration;
  return {
    bars, tempos, totalTicks, duration,
    secondsAtTick: (tick) => {
      if (tick <= 0) return 0;
      if (tick >= totalTicks) return duration;
      return elapsed(tick, spans[indexAt(spans, tick, (span) => span.startTick)]);
    },
    tickAtSeconds: (seconds) => {
      if (seconds <= 0) return 0;
      if (seconds >= duration) return totalTicks;
      const span = spans[indexAt(spans, seconds, (entry) => entry.startSeconds)];
      const tick = span.startTick + (seconds - span.startSeconds) / span.secondsPerTick;
      const nearest = Math.round(tick);
      return elapsed(nearest, span) === seconds ? nearest : tick;
    },
    barIndexAtTick: (tick) => indexAt(bars, tick, (bar) => bar.startTick),
    bpmAtTick: (tick) => tempos[indexAt(tempos, tick, (tempo) => tempo.startTick)],
  };
}
